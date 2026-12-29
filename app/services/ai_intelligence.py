"""Repository-aware source retrieval, citation validation, and session conversation memory."""

from __future__ import annotations

import re
import threading
import time
from collections import OrderedDict
from typing import Any

from app import dataflow_store, insights_store, source_store, store, workflow_store
from app.models.schemas import AnalysisResult
from app.services.bm25_retriever import (
    classify_snippet_polarity,
    is_doc_file,
    is_negative_doc_line,
    retrieve_bm25_context,
)
from app.services.semantic_retriever import retrieve_semantic_context
from app.services.session_persistence import (
    clear_persisted_ai_history,
    load_ai_history,
    save_ai_turn,
)
from app.store import MAX_SESSIONS, SESSION_TTL_SECONDS

MAX_HISTORY_TURNS = 6  # 6 Q&A pairs = 12 messages
MAX_HISTORY_CHARS = 4_000
MAX_RETRIEVED_SNIPPETS = 6
MAX_SNIPPET_LINES = 40
MAX_CONTEXT_CHARS = 14_000
MAX_LEXICAL_FILES = 150
DEFAULT_RRF_K = 60

_STOPWORDS = {
    "a", "an", "and", "are", "as", "at", "be", "been", "being", "between",
    "by", "can", "could", "did", "do", "does", "explain", "file", "files",
    "find", "for", "from", "function", "functions", "how", "i", "if", "in",
    "inspect", "is", "it", "its", "me", "method", "module", "modules", "of",
    "on", "or", "should", "show", "tell", "that", "the", "their", "them",
    "there", "these", "this", "to", "use", "used", "using", "what", "when",
    "where", "which", "who", "why", "with", "would",
}

_TOKEN_RE = re.compile(r"[A-Za-z_][A-Za-z0-9_./:-]{1,64}")
_CAMEL_SPLIT_RE = re.compile(r"(?<=[a-z0-9])(?=[A-Z])")

_conversations: OrderedDict[str, dict[str, Any]] = OrderedDict()
_conv_lock = threading.RLock()


def _prune_conversations(now: float) -> None:
    expired = [
        sid
        for sid, entry in _conversations.items()
        if now - entry["updated_at"] > SESSION_TTL_SECONDS
    ]
    for sid in expired:
        _conversations.pop(sid, None)


def get_conversation_history(session_id: str) -> list[dict[str, str]]:
    """Return bounded conversation turns for `session_id` (only if session is active)."""
    if not session_id or store.get_session(session_id) is None:
        with _conv_lock:
            _conversations.pop(session_id, None)
        return []
    now = time.monotonic()
    with _conv_lock:
        _prune_conversations(now)
        entry = _conversations.get(session_id)
        if entry is None:
            persisted = load_ai_history(session_id)
            if persisted:
                _conversations[session_id] = {"updated_at": now, "turns": list(persisted)}
                return list(persisted)
            return []
        _conversations.move_to_end(session_id)
        return list(entry["turns"])


def append_conversation_turn(session_id: str, question: str, answer: str) -> None:
    """Append a Q&A turn to `session_id` with strict per-session and global bounds."""
    if not session_id:
        return
    now = time.monotonic()
    with _conv_lock:
        _prune_conversations(now)
        entry = _conversations.pop(session_id, None)
        turns = list(entry["turns"]) if entry else []
        turns.append({"role": "user", "content": question[:1500]})
        turns.append({"role": "assistant", "content": answer[:2500]})
        max_msgs = MAX_HISTORY_TURNS * 2
        if len(turns) > max_msgs:
            turns = turns[-max_msgs:]

        while len(_conversations) >= MAX_SESSIONS:
            _conversations.popitem(last=False)
        _conversations[session_id] = {"updated_at": now, "turns": turns}
    save_ai_turn(session_id, question, answer)


def clear_conversation(session_id: str) -> None:
    with _conv_lock:
        _conversations.pop(session_id, None)
    clear_persisted_ai_history(session_id)


def _tokenize_query(text: str) -> list[str]:
    raw_tokens = _TOKEN_RE.findall(text or "")
    out: list[str] = []
    seen: set[str] = set()
    for tok in raw_tokens:
        parts = [tok]
        if "/" in tok or "." in tok or ":" in tok:
            parts.extend(re.split(r"[./:_-]+", tok))
        else:
            parts.extend(_CAMEL_SPLIT_RE.sub("_", tok).split("_"))
        for part in parts:
            clean = part.strip().lower()
            if len(clean) >= 2 and clean not in _STOPWORDS and clean not in seen:
                seen.add(clean)
                out.append(clean)
    return out[:24]


_IMPORT_LINE_RE = re.compile(
    r"^\s*(?:from\s+\S+\s+import\b|import\s+\S+|#include\b|using\s+\S+|(?:const|let|var)\s+.*=\s*require\()",
)


def _extract_top_imports(content: str, before_line: int, max_lines: int = 12) -> str:
    """Return numbered top-of-file import lines occurring before `before_line`."""
    if before_line <= 1 or not content:
        return ""
    lines = content.splitlines()
    limit = min(len(lines), before_line - 1, 50)
    imports: list[str] = []
    for ln in range(1, limit + 1):
        text = lines[ln - 1]
        if _IMPORT_LINE_RE.match(text):
            imports.append(f"{ln:>4} | {text}")
            if len(imports) >= max_lines:
                break
    return "\n".join(imports)


def _extract_snippet(
    content: str,
    line_start: int,
    line_end: int | None = None,
) -> tuple[int, int, str]:
    lines = content.splitlines()
    if not lines:
        return 1, 1, ""
    total = len(lines)
    start = max(1, min(line_start, total))
    raw_end = line_end if line_end and line_end >= start else start + 14
    end = min(total, raw_end + 2, start + MAX_SNIPPET_LINES - 1)
    ctx_start = max(1, start - 2)
    numbered = [f"{ln:>4} | {lines[ln - 1]}" for ln in range(ctx_start, end + 1)]
    return ctx_start, end, "\n".join(numbered)


def reciprocal_rank_fusion(
    channels: list[list[dict[str, Any]]],
    *,
    k: int = DEFAULT_RRF_K,
    top_k: int = MAX_RETRIEVED_SNIPPETS,
) -> list[dict[str, Any]]:
    """Fuse multiple ranked reference channels using Reciprocal Rank Fusion: score = sum(1 / (k + rank))."""
    if top_k <= 0 or not channels:
        return []
    k_val = max(1, int(k))

    fused_entries: list[dict[str, Any]] = []
    exact_index: dict[tuple[str, str, int], int] = {}

    for channel_idx, channel in enumerate(channels):
        if not channel:
            continue
        for rank, item in enumerate(channel, start=1):
            fpath = str(item.get("file") or "")
            symbol = str(item.get("symbol") or "")
            line_start = int(item.get("line_start") or 1)
            line_end = int(item.get("line_end") or line_start)
            if not fpath:
                continue

            rrf_delta = 1.0 / (k_val + rank)
            exact_key = (fpath, symbol, line_start)

            match_idx = exact_index.get(exact_key)
            if match_idx is None:
                item_kind = str(item.get("kind") or "file")
                # Merge overlapping line ranges within the same file across channels,
                # but keep distinct named symbols separate so adjacent functions don't swallow each other.
                for idx, existing in enumerate(fused_entries):
                    if existing["file"] != fpath:
                        continue
                    both_named_symbols = (
                        existing["kind"] in {"function", "class", "method"}
                        and item_kind in {"function", "class", "method"}
                        and existing["symbol"] != symbol
                    )
                    if both_named_symbols:
                        continue
                    if not (
                        line_end < existing["line_start"] or line_start > existing["line_end"]
                    ):
                        match_idx = idx
                        break

            if match_idx is None:
                entry = {
                    "file": fpath,
                    "symbol": symbol,
                    "kind": str(item.get("kind") or "file"),
                    "line_start": line_start,
                    "line_end": line_end,
                    "reason": str(item.get("reason") or ""),
                    "rrf_score": rrf_delta,
                    "_seen_channels": {channel_idx},
                }
                match_idx = len(fused_entries)
                fused_entries.append(entry)
                exact_index[exact_key] = match_idx
            else:
                existing = fused_entries[match_idx]
                if channel_idx not in existing["_seen_channels"]:
                    existing["rrf_score"] += rrf_delta
                    existing["_seen_channels"].add(channel_idx)
                    reason = str(item.get("reason") or "")
                    if reason and reason not in existing["reason"]:
                        existing["reason"] = (
                            f"{existing['reason']}; {reason}" if existing["reason"] else reason
                        )
                    # Prefer richer symbol metadata over generic file entry when merging
                    if existing["kind"] == "file" and item.get("kind") not in (None, "file"):
                        existing["symbol"] = symbol
                        existing["kind"] = str(item["kind"])
                    existing["line_start"] = min(existing["line_start"], line_start)
                    existing["line_end"] = max(existing["line_end"], line_end)

    fused_entries.sort(
        key=lambda e: (-e["rrf_score"], e["file"], e["line_start"], e["symbol"])
    )

    results: list[dict[str, Any]] = []
    for entry in fused_entries[:top_k]:
        results.append({
            "file": entry["file"],
            "symbol": entry["symbol"],
            "kind": entry["kind"],
            "line_start": entry["line_start"],
            "line_end": entry["line_end"],
            "reason": entry["reason"],
            "rrf_score": round(entry["rrf_score"], 6),
        })
    return results


def build_hybrid_evidence(
    session_id: str,
    sources: dict[str, str],
    baseline_snippets: list[dict[str, Any]],
    bm25_results: list[dict[str, Any]],
    semantic_results: list[dict[str, Any]],
    *,
    k: int = DEFAULT_RRF_K,
    top_k: int = MAX_RETRIEVED_SNIPPETS,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Combine symbol/graph, BM25, and semantic channels via RRF and attach bounded snippets."""
    if not session_id or store.get_session(session_id) is None or not sources:
        return [], []

    exact_keys = {
        (str(c.get("file") or ""), str(c.get("symbol") or ""))
        for c in baseline_snippets
        if c.get("exact_match")
    }

    fused = reciprocal_rank_fusion(
        [baseline_snippets, bm25_results, semantic_results],
        k=k,
        top_k=max(top_k * 2, 12),
    )

    # Guarantee any exact-matched symbol from baseline_snippets is present in fused
    fused_keys = {(e["file"], e["symbol"]) for e in fused}
    for cand in baseline_snippets:
        if cand.get("exact_match") and (cand["file"], cand["symbol"]) not in fused_keys:
            fused.append({
                "file": cand["file"],
                "symbol": cand["symbol"],
                "kind": cand.get("kind", "function"),
                "line_start": int(cand.get("line_start") or 1),
                "line_end": int(cand.get("line_end") or 1),
                "reason": cand.get("reason", ""),
                "rrf_score": round(1.0 / (max(1, int(k)) + 1), 6),
            })

    # Apply principled evidence-type weighting: exact symbol matches > extracted symbols > code files > doc prose
    for entry in fused:
        kind = entry.get("kind", "file")
        fpath = entry.get("file", "")
        is_exact = (fpath, entry.get("symbol", "")) in exact_keys
        if is_exact:
            entry["rrf_score"] = round(entry["rrf_score"] * 2.5, 6)
        elif kind in {"function", "class", "method"}:
            entry["rrf_score"] = round(entry["rrf_score"] * 1.2, 6)
        elif is_doc_file(fpath):
            entry["rrf_score"] = round(entry["rrf_score"] * 0.6, 6)
    fused.sort(key=lambda e: (-e["rrf_score"], e["file"], e["line_start"], e["symbol"]))
    fused = fused[:top_k]

    snippet_pool = baseline_snippets + bm25_results + semantic_results
    hybrid_results: list[dict[str, Any]] = []
    hybrid_references: list[dict[str, Any]] = []
    seen_ranges: list[tuple[str, int, int]] = []

    for item in fused:
        fpath = item["file"]
        content = sources.get(fpath)
        if not content:
            continue
        is_exact = (fpath, item.get("symbol", "")) in exact_keys

        # Reuse pre-extracted snippet when overlapping, otherwise extract bounded window
        matched_snippet = None
        for cand in snippet_pool:
            if cand.get("file") == fpath and cand.get("snippet") and not (
                int(cand.get("line_end") or 1) < item["line_start"]
                or int(cand.get("line_start") or 1) > item["line_end"]
            ):
                if is_exact and cand.get("symbol") and cand.get("symbol") != item["symbol"]:
                    continue
                matched_snippet = cand["snippet"]
                c_start = int(cand.get("line_start") or item["line_start"])
                c_end = int(cand.get("line_end") or item["line_end"])
                break

        if matched_snippet is None:
            c_start, c_end, matched_snippet = _extract_snippet(
                content, item["line_start"], item["line_end"]
            )

        if is_exact:
            if any(sf == fpath and c_start >= ss and c_end <= se for sf, ss, se in seen_ranges):
                continue
        elif any(sf == fpath and not (c_end < ss or c_start > se) for sf, ss, se in seen_ranges):
            continue
        seen_ranges.append((fpath, c_start, c_end))

        ref_entry = {
            "file": fpath,
            "symbol": item["symbol"],
            "kind": item["kind"],
            "line_start": c_start,
            "line_end": c_end,
            "reason": item["reason"],
            "rrf_score": item["rrf_score"],
        }
        hybrid_references.append(ref_entry)
        hybrid_results.append({**ref_entry, "snippet": matched_snippet})

    return hybrid_results, hybrid_references


_FOLLOWUP_CUE_RE = re.compile(
    r"\b(?:it|its|this|that|these|those|they|them|above|previous|same|"
    r"the\s+(?:function|method|class|file|module|service|endpoint|handler))\b",
    re.IGNORECASE,
)


def _is_contextual_followup(question: str, q_tokens: list[str]) -> bool:
    """Return True when `question` relies on prior conversation context."""
    if _FOLLOWUP_CUE_RE.search(question or ""):
        return True
    return len(q_tokens) <= 1


def retrieve_relevant_context(
    session_id: str,
    question: str,
    result: AnalysisResult,
    history: list[dict[str, str]] | None = None,
) -> dict[str, Any]:
    """Retrieve ranked symbols, cross-file neighbors, and exact line-numbered snippets."""
    sources = source_store.get_all_sources(session_id) or {}
    q_tokens = _tokenize_query(question)

    # Include recent turn tokens only when the question is a contextual follow-up
    followup_tokens: list[str] = []
    if history and _is_contextual_followup(question, q_tokens):
        recent_text = " ".join(t["content"] for t in history[-2:])
        followup_tokens = [t for t in _tokenize_query(recent_text) if t not in q_tokens][:10]

    all_tokens = q_tokens + followup_tokens

    kg_nodes = result.knowledge_graph.nodes
    kg_edges = result.knowledge_graph.edges
    dep_nodes = result.dependency_graph.nodes
    dep_edges = result.dependency_graph.edges

    _VALID_CONFIDENCES = {"verified", "inferred", "approximate", "unknown"}

    def _extract_edge_provenance(edge: Any) -> dict[str, Any]:
        meta = getattr(edge, "metadata", None)
        meta_dict = meta if isinstance(meta, dict) else {}
        raw_conf = meta_dict.get("confidence")
        confidence = raw_conf if isinstance(raw_conf, str) and raw_conf in _VALID_CONFIDENCES else "unknown"
        prov: dict[str, Any] = {"confidence": confidence}
        tier = meta_dict.get("resolution_tier")
        if isinstance(tier, str) and tier:
            prov["resolution_tier"] = _inline_meta(tier, 64)
        ev_file = meta_dict.get("evidence_file")
        if isinstance(ev_file, str) and ev_file:
            prov["evidence_file"] = _inline_meta(ev_file, 160)
        ev_line = meta_dict.get("evidence_line")
        if isinstance(ev_line, int) and ev_line > 0:
            prov["evidence_line"] = ev_line
        via = meta_dict.get("via")
        if isinstance(via, str) and via:
            prov["via"] = _inline_meta(via, 160)
        return prov

    def _format_rel_target(target_id: str, prov: dict[str, Any]) -> str:
        safe_id = _inline_meta(target_id, 160)
        conf = prov.get("confidence", "unknown")
        tier = prov.get("resolution_tier")
        ev_file = prov.get("evidence_file")
        ev_line = prov.get("evidence_line")
        tag = f"{conf}: {tier}" if tier else conf
        if ev_file and ev_line:
            tag = f"{tag} @ {ev_file}:{ev_line}"
        elif ev_file:
            tag = f"{tag} @ {ev_file}"
        return f"{safe_id} [{tag}]"

    # Build lightweight adjacency for 1-hop relationship expansion with edge provenance
    callers_of: dict[str, list[tuple[str, dict[str, Any]]]] = {}
    callees_of: dict[str, list[tuple[str, dict[str, Any]]]] = {}
    for edge in kg_edges:
        if edge.type == "calls":
            prov = _extract_edge_provenance(edge)
            callees_of.setdefault(edge.source, []).append((edge.target, prov))
            callers_of.setdefault(edge.target, []).append((edge.source, prov))

    importers_of: dict[str, list[tuple[str, dict[str, Any]]]] = {}
    imports_of: dict[str, list[tuple[str, dict[str, Any]]]] = {}
    for edge in dep_edges:
        if edge.type == "imports":
            prov = _extract_edge_provenance(edge)
            imports_of.setdefault(edge.source, []).append((edge.target, prov))
            importers_of.setdefault(edge.target, []).append((edge.source, prov))

    scored_candidates: list[tuple[float, dict[str, Any]]] = []
    q_lower = (question or "").lower()

    # 1. Score symbol nodes (functions, classes, methods)
    for node in kg_nodes:
        if node.type not in {"function", "class", "method"}:
            continue
        meta = node.metadata or {}
        fpath = meta.get("file")
        if not fpath or fpath not in sources:
            continue

        label_l = node.label.lower()
        id_l = node.id.lower()
        file_l = fpath.lower()
        params_l = " ".join(str(p) for p in (meta.get("params") or [])).lower()

        score = 0.0
        matched_reasons: list[str] = []
        exact_match = False

        if label_l in q_lower or id_l in q_lower:
            score += 12.0
            exact_match = True
            matched_reasons.append(f"direct match on `{node.label}`")

        for tok in q_tokens:
            if tok == label_l:
                score += 8.0
                exact_match = True
            elif tok in label_l:
                score += 4.5
            elif tok in id_l:
                score += 3.0
            elif tok in file_l:
                score += 2.0
            elif tok in params_l:
                score += 1.5

        for tok in followup_tokens:
            if tok == label_l or tok in id_l:
                score += 2.0

        if score > 0:
            line = int(meta.get("line") or 1)
            end_line = int(meta.get("end_line") or line)
            in_calls = len(callers_of.get(node.id, []))
            out_calls = len(callees_of.get(node.id, []))
            score += min(2.0, (in_calls + out_calls) * 0.25)
            reason = matched_reasons[0] if matched_reasons else f"symbol `{node.label}` matches query"
            if in_calls or out_calls:
                reason += f" ({in_calls} callers, {out_calls} callees)"
            scored_candidates.append((
                score,
                {
                    "kind": node.type,
                    "symbol": node.label,
                    "symbol_id": node.id,
                    "file": fpath,
                    "line_start": line,
                    "line_end": end_line,
                    "reason": reason,
                    "exact_match": exact_match,
                },
            ))

    # 2. Score file nodes & lexical hits inside source files
    file_scores: dict[str, tuple[float, int, str]] = {}
    for node in dep_nodes:
        if node.type != "file" or node.id not in sources:
            continue
        fl = node.id.lower()
        fscore = 0.0
        if node.id.lower() in q_lower or node.label.lower() in q_lower:
            fscore += 10.0
        for tok in q_tokens:
            if tok in fl:
                fscore += 3.5
        if fscore > 0:
            file_scores[node.id] = (fscore, 1, f"file path `{node.id}` matches query")

    # Bounded lexical scan across stored source files for code-level matches
    negative_evidence: list[dict[str, Any]] = []
    for idx, (fpath, content) in enumerate(sources.items()):
        if idx >= MAX_LEXICAL_FILES:
            break
        if not all_tokens:
            break
        lines = content.splitlines()
        best_line = 1
        best_hits = 0
        best_neg_line = 0
        best_neg_hits = 0
        doc_flag = is_doc_file(fpath)
        for ln_idx, line_text in enumerate(lines[:600], start=1):
            ll = line_text.lower()
            hits = sum(1 for tok in q_tokens if tok in ll)
            if hits <= 0:
                continue
            if doc_flag and is_negative_doc_line(line_text):
                if hits > best_neg_hits:
                    best_neg_hits = hits
                    best_neg_line = ln_idx
                continue
            if hits > best_hits:
                best_hits = hits
                best_line = ln_idx
                if best_hits >= len(q_tokens) and best_hits >= 2:
                    break
        if best_hits > 0:
            lex_score = best_hits * 2.8
            prev = file_scores.get(fpath)
            if prev is None or lex_score > prev[0]:
                file_scores[fpath] = (
                    (prev[0] if prev else 0.0) + lex_score,
                    best_line,
                    f"source match around line {best_line}",
                )
        elif best_neg_hits > 0 and len(negative_evidence) < 3:
            n_start, n_end, n_snippet = _extract_snippet(content, best_neg_line, best_neg_line)
            if classify_snippet_polarity(fpath, n_snippet, q_tokens) == "negative_doc":
                negative_evidence.append({
                    "kind": "doc_notice",
                    "symbol": fpath.rsplit("/", 1)[-1],
                    "file": fpath,
                    "line_start": n_start,
                    "line_end": n_end,
                    "polarity": "negative_doc",
                    "reason": f"negative documentation statement around line {best_neg_line}",
                    "snippet": n_snippet,
                })

    for fpath, (fscore, line_no, reason) in file_scores.items():
        scored_candidates.append((
            fscore,
            {
                "kind": "file",
                "symbol": fpath.rsplit("/", 1)[-1],
                "symbol_id": fpath,
                "file": fpath,
                "line_start": line_no,
                "line_end": line_no + 16,
                "reason": reason,
            },
        ))

    # 2b. Boost 1-hop cross-file callers/callees of top directly-matched symbols
    # so hybrid retrieval surfaces connected implementation snippets.
    symbol_node_map = {
        n.id: n for n in kg_nodes if n.type in {"function", "class", "method"}
    }
    direct_symbol_hits = sorted(
        (
            (sc, c["symbol_id"])
            for sc, c in scored_candidates
            if c.get("kind") != "file" and sc >= 4.0
        ),
        key=lambda x: -x[0],
    )
    already_scored_ids = {c.get("symbol_id") for _, c in scored_candidates}
    for _sc, seed_sid in direct_symbol_hits[:2]:
        neighbors = [
            ("callee", nbr, prov) for nbr, prov in callees_of.get(seed_sid, [])[:4]
        ] + [
            ("caller", nbr, prov) for nbr, prov in callers_of.get(seed_sid, [])[:3]
        ]
        for rel_dir, nbr_id, prov in neighbors:
            if nbr_id in already_scored_ids:
                continue
            nbr_node = symbol_node_map.get(nbr_id)
            if not nbr_node:
                continue
            nbr_meta = nbr_node.metadata or {}
            nbr_file = nbr_meta.get("file")
            if not nbr_file or nbr_file not in sources:
                continue
            conf = prov.get("confidence", "unknown")
            if conf not in {"verified", "inferred"}:
                continue
            already_scored_ids.add(nbr_id)
            nbr_line = int(nbr_meta.get("line") or 1)
            nbr_end = int(nbr_meta.get("end_line") or nbr_line)
            nbr_score = 4.2 if conf == "verified" else 2.6
            seed_label = symbol_node_map.get(seed_sid).label if seed_sid in symbol_node_map else seed_sid
            scored_candidates.append((
                nbr_score,
                {
                    "kind": nbr_node.type,
                    "symbol": nbr_node.label,
                    "symbol_id": nbr_node.id,
                    "file": nbr_file,
                    "line_start": nbr_line,
                    "line_end": nbr_end,
                    "reason": f"{conf} {rel_dir} of `{seed_label}`",
                },
            ))

    # Sort descending by score, deduplicate overlapping (file, line_start)
    scored_candidates.sort(key=lambda item: (-item[0], item[1]["file"], item[1]["line_start"]))

    selected: list[dict[str, Any]] = []
    seen_ranges: list[tuple[str, int, int]] = []
    top_symbol_ids: list[str] = []
    top_files: list[str] = []

    for _score, cand in scored_candidates:
        if len(selected) >= MAX_RETRIEVED_SNIPPETS:
            break
        fpath = cand["file"]
        content = sources.get(fpath)
        if not content:
            continue
        c_start, c_end, snippet = _extract_snippet(content, cand["line_start"], cand["line_end"])
        if cand.get("exact_match"):
            overlap = any(
                sf == fpath and c_start >= ss and c_end <= se
                for sf, ss, se in seen_ranges
            )
        else:
            overlap = any(
                sf == fpath and not (c_end < ss or c_start > se)
                for sf, ss, se in seen_ranges
            )
        if overlap:
            continue
        seen_ranges.append((fpath, c_start, c_end))
        selected.append({
            **cand,
            "line_start": c_start,
            "line_end": c_end,
            "snippet": snippet,
        })
        if cand["kind"] != "file":
            top_symbol_ids.append(cand["symbol_id"])
        if fpath not in top_files:
            top_files.append(fpath)

    # 3. Cross-file relationship context for top matched symbols/files
    rel_notes: list[str] = []
    relationship_details: list[dict[str, Any]] = []
    for sid in top_symbol_ids[:4]:
        cs = callers_of.get(sid, [])[:5]
        ce = callees_of.get(sid, [])[:5]
        if cs:
            rel_notes.append(
                f"Callers of `{_inline_meta(sid, 160)}`: "
                + ", ".join(_format_rel_target(nbr, prov) for nbr, prov in cs)
            )
            for nbr, prov in cs:
                relationship_details.append({
                    "direction": "caller",
                    "source": _inline_meta(nbr, 160),
                    "target": _inline_meta(sid, 160),
                    "relationship": "calls",
                    **prov,
                })
        if ce:
            rel_notes.append(
                f"Callees of `{_inline_meta(sid, 160)}`: "
                + ", ".join(_format_rel_target(nbr, prov) for nbr, prov in ce)
            )
            for nbr, prov in ce:
                relationship_details.append({
                    "direction": "callee",
                    "source": _inline_meta(sid, 160),
                    "target": _inline_meta(nbr, 160),
                    "relationship": "calls",
                    **prov,
                })
    for fp in top_files[:4]:
        imps = imports_of.get(fp, [])[:5]
        imp_by = importers_of.get(fp, [])[:5]
        if imps:
            rel_notes.append(
                f"`{_inline_meta(fp, 160)}` imports: "
                + ", ".join(_format_rel_target(nbr, prov) for nbr, prov in imps)
            )
            for nbr, prov in imps:
                relationship_details.append({
                    "direction": "imports",
                    "source": _inline_meta(fp, 160),
                    "target": _inline_meta(nbr, 160),
                    "relationship": "imports",
                    **prov,
                })
        if imp_by:
            rel_notes.append(
                f"`{_inline_meta(fp, 160)}` imported by: "
                + ", ".join(_format_rel_target(nbr, prov) for nbr, prov in imp_by)
            )
            for nbr, prov in imp_by:
                relationship_details.append({
                    "direction": "imported_by",
                    "source": _inline_meta(nbr, 160),
                    "target": _inline_meta(fp, 160),
                    "relationship": "imports",
                    **prov,
                })

    # 4. Pull relevant precomputed workflow / dataflow / insights summaries if matched
    workflow_evidence: list[dict[str, Any]] = []
    wf_bundle = workflow_store.get_workflows(session_id)
    if wf_bundle and top_files:
        for w in (wf_bundle.get("workflows") or []):
            if w.get("file") not in top_files:
                continue
            workflow_evidence.append({
                "name": _inline_meta(str(w.get("name", "")), 120),
                "file": _inline_meta(str(w.get("file", "")), 160),
                "line_start": int(w.get("line_start") or 1),
                "node_count": int(w.get("node_count") or 0),
                "edge_count": int(w.get("edge_count") or 0),
            })
            if len(workflow_evidence) >= 4:
                break
        if workflow_evidence:
            rel_notes.append(
                "Related execution workflows: "
                + ", ".join(f"{w['name']} ({w['file']}:{w['line_start']})" for w in workflow_evidence)
            )

    dataflow_evidence: list[dict[str, Any]] = []
    df_bundle = dataflow_store.get_dataflow(session_id)
    if df_bundle and top_files:
        for f in (df_bundle.get("functions") or []):
            if f.get("file") not in top_files:
                continue
            dataflow_evidence.append({
                "fqn": _inline_meta(str(f.get("fqn", "")), 160),
                "file": _inline_meta(str(f.get("file", "")), 160),
                "node_count": int(f.get("node_count") or 0),
                "edge_count": int(f.get("edge_count") or 0),
            })
            if len(dataflow_evidence) >= 4:
                break
        if dataflow_evidence:
            rel_notes.append(
                "Related Python data-flow functions: "
                + ", ".join(f"{f['fqn']} ({f['node_count']} data nodes, {f['edge_count']} edges)" for f in dataflow_evidence)
            )

    # 4b. Multi-hop execution path reconstruction with explicit per-hop provenance
    def _node_loc(nid: str) -> dict[str, Any]:
        node = symbol_node_map.get(nid)
        if not node:
            return {"id": _inline_meta(nid, 160), "label": _inline_meta(nid, 80), "file": None, "line": None, "resolved": False}
        m = node.metadata or {}
        return {
            "id": _inline_meta(node.id, 160),
            "label": _inline_meta(node.label, 80),
            "file": _inline_meta(str(m.get("file") or ""), 160) or None,
            "line": int(m["line"]) if isinstance(m.get("line"), int) else None,
            "resolved": True,
        }

    execution_paths: list[dict[str, Any]] = []
    seen_paths: set[tuple[str, ...]] = set()
    seed_ids = list(top_symbol_ids[:3])

    def _trace_forward(start_id: str, max_depth: int = 4) -> None:
        stack: list[tuple[str, list[dict[str, Any]], set[str], bool]] = [
            (start_id, [{"node": _node_loc(start_id), "confidence": "root"}], {start_id}, False)
        ]
        while stack and len(execution_paths) < 6:
            curr_id, steps, visited, has_branch = stack.pop()
            outgoing = callees_of.get(curr_id, [])
            if not outgoing or len(steps) >= max_depth:
                if len(steps) >= 2:
                    sig = tuple(s["node"]["id"] for s in steps)
                    if sig not in seen_paths:
                        seen_paths.add(sig)
                        has_unresolved = any(not s["node"]["resolved"] for s in steps)
                        has_inferred = any(s.get("confidence") in {"inferred", "approximate", "unknown"} for s in steps[1:])
                        execution_paths.append({
                            "entry": steps[0]["node"]["id"],
                            "steps": steps,
                            "branching": has_branch,
                            "has_unresolved": has_unresolved,
                            "overall_confidence": "unresolved" if has_unresolved else ("inferred" if has_inferred else "verified"),
                        })
                continue
            node_branches = has_branch or len(outgoing) > 1
            for nbr_id, prov in outgoing[:3]:
                if nbr_id in visited:
                    continue
                nbr_info = _node_loc(nbr_id)
                hop_conf = prov.get("confidence", "unknown") if nbr_info["resolved"] else "unresolved"
                next_steps = steps + [{
                    "node": nbr_info,
                    "confidence": hop_conf,
                    "resolution_tier": prov.get("resolution_tier"),
                    "evidence_file": prov.get("evidence_file"),
                    "evidence_line": prov.get("evidence_line"),
                }]
                if not nbr_info["resolved"]:
                    sig = tuple(s["node"]["id"] for s in next_steps)
                    if sig not in seen_paths:
                        seen_paths.add(sig)
                        execution_paths.append({
                            "entry": next_steps[0]["node"]["id"],
                            "steps": next_steps,
                            "branching": node_branches,
                            "has_unresolved": True,
                            "overall_confidence": "unresolved",
                        })
                else:
                    stack.append((nbr_id, next_steps, visited | {nbr_id}, node_branches))

    for sid in seed_ids:
        # Also trace from an upstream caller if one exists so API -> Service -> Store chains appear
        upstream = callers_of.get(sid, [])
        if upstream:
            _trace_forward(upstream[0][0], max_depth=4)
        _trace_forward(sid, max_depth=4)

    references = [
        {
            "file": item["file"],
            "symbol": item["symbol"],
            "kind": item["kind"],
            "line_start": item["line_start"],
            "line_end": item["line_end"],
            "reason": item["reason"],
        }
        for item in selected
    ]

    bm25_query = question if not followup_tokens else f"{question} {' '.join(followup_tokens[:4])}"
    bm25_results = retrieve_bm25_context(session_id, bm25_query, top_k=MAX_RETRIEVED_SNIPPETS)
    bm25_references = [
        {
            "file": item["file"],
            "symbol": item["symbol"],
            "kind": item["kind"],
            "line_start": item["line_start"],
            "line_end": item["line_end"],
            "score": item["score"],
            "reason": item["reason"],
        }
        for item in bm25_results
    ]

    rrf_references = reciprocal_rank_fusion(
        [references, bm25_references],
        k=DEFAULT_RRF_K,
        top_k=MAX_RETRIEVED_SNIPPETS,
    )

    semantic_results = retrieve_semantic_context(
        session_id,
        bm25_query,
        top_k=MAX_RETRIEVED_SNIPPETS,
    )
    semantic_references = [
        {
            "file": item["file"],
            "symbol": item["symbol"],
            "kind": item["kind"],
            "line_start": item["line_start"],
            "line_end": item["line_end"],
            "score": item["score"],
            "reason": item["reason"],
        }
        for item in semantic_results
    ]

    hybrid_results, hybrid_references = build_hybrid_evidence(
        session_id,
        sources,
        selected,
        bm25_results,
        semantic_results,
        k=DEFAULT_RRF_K,
        top_k=MAX_RETRIEVED_SNIPPETS,
    )

    return {
        "snippets": selected,
        "references": references,
        "relationships": rel_notes,
        "relationship_details": relationship_details,
        "execution_paths": execution_paths,
        "workflow_evidence": workflow_evidence,
        "dataflow_evidence": dataflow_evidence,
        "matched_tokens": q_tokens,
        "bm25_results": bm25_results,
        "bm25_references": bm25_references,
        "rrf_references": rrf_references,
        "semantic_results": semantic_results,
        "semantic_references": semantic_references,
        "hybrid_results": hybrid_results,
        "hybrid_references": hybrid_references,
        "negative_evidence": negative_evidence,
    }


_UNTRUSTED_TAG_RE = re.compile(
    r"<\s*(/?)\s*(untrusted_repository_data|user_question)\b([^>]*)>",
    re.IGNORECASE,
)


def _neutralize_delimiters(text: str) -> str:
    """Prevent repository text from breaking out of untrusted data or code fences."""
    cleaned = _UNTRUSTED_TAG_RE.sub(r"<\\\1\2\3>", text or "")
    return cleaned.replace("```", "`\u200b``")


def _inline_meta(text: str, limit: int = 240) -> str:
    """Collapse newlines/control chars in filenames or symbol names used in headers."""
    single = " ".join((text or "").splitlines()).strip()[:limit]
    return _neutralize_delimiters(single)


_ARCH_QUERY_KEYWORDS = {
    "architect", "architecture", "layer", "layers", "violation", "violations",
    "coupling", "afferent", "efferent", "instability", "circular", "cycle", "cycles",
    "dependency", "dependencies", "module", "modules", "structure",
}

_IMPACT_QUERY_KEYWORDS = {
    "impact", "affect", "affected", "break", "breaks", "breaking", "modify",
    "modifying", "change", "changing", "refactor", "refactoring", "blast",
    "depend", "dependents", "callers", "risk",
}


def _build_impact_context_section(
    question: str,
    retrieval: dict[str, Any],
    result: AnalysisResult,
) -> str:
    """Build bounded static change-impact summary for impact/refactoring queries."""
    q_tokens = set(_tokenize_query(question))
    if not (q_tokens & _IMPACT_QUERY_KEYWORDS):
        return ""

    seed_items = retrieval.get("hybrid_results") or retrieval.get("snippets") or []
    seed_id: str | None = None
    for item in seed_items:
        if item.get("kind") in {"function", "class", "method"} and item.get("symbol"):
            for n in result.knowledge_graph.nodes:
                if n.label == item["symbol"] and (n.metadata or {}).get("file") == item.get("file"):
                    seed_id = n.id
                    break
        if seed_id:
            break
    if not seed_id and seed_items:
        seed_id = seed_items[0].get("file")
    if not seed_id:
        return ""

    from app.routers.insights import (
        _node_source_location,
        _path_sort_key,
        _trace_impact_paths,
        build_impact_index,
        classify_impact_risk,
    )

    index = build_impact_index(result)
    all_nodes = index["all_nodes"]
    if seed_id not in all_nodes:
        return ""

    affected_paths = _trace_impact_paths(
        seed_id, index["reverse_adj"], max_depth=2, limit=12, reverse=True
    )
    dep_paths = _trace_impact_paths(
        seed_id, index["forward_adj"], max_depth=1, limit=8, reverse=False
    )

    affected_brief: list[dict[str, Any]] = []
    for nid, paths in list(affected_paths.items())[:8]:
        best = sorted(paths, key=_path_sort_key)[0]
        node = all_nodes.get(nid)
        loc = _node_source_location(node, nid)
        affected_brief.append({
            "id": nid,
            "label": node.label if node else nid,
            "depth": best["depth"],
            "confidence": best["confidence"],
            "relationship": best["edges"][-1]["relationship"] if best["edges"] else "related",
            "file": loc["file"],
            "line": loc["line"],
            "layer": loc["layer"],
            "is_entry_point": loc["is_entry_point"],
        })

    src_loc = _node_source_location(all_nodes.get(seed_id), seed_id)
    risk = classify_impact_risk(src_loc, affected_brief, list(dep_paths.keys()))

    lines = [
        f"Potential change impact for `{_inline_meta(seed_id, 140)}` ({risk['label']}):"
    ]
    for f in risk.get("factors", [])[:4]:
        lines.append(f"- Factor: {_inline_meta(f, 180)}")
    for ab in affected_brief[:6]:
        loc_str = f" @ {ab['file']}:{ab['line']}" if ab.get("file") and ab.get("line") else (f" @ {ab['file']}" if ab.get("file") else "")
        lines.append(
            f"- `{_inline_meta(ab['label'], 100)}` (depth {ab['depth']}, {ab['relationship']}, {ab['confidence']}){loc_str}"
        )
    lines.append("Note: Static dependency impact only; does not prove guaranteed runtime breakage.")
    return "\n".join(lines)[:1600]


def _build_architecture_context_section(
    question: str,
    retrieval: dict[str, Any],
    health: dict[str, Any],
    result: AnalysisResult | None = None,
) -> str:
    """Build a bounded, sanitized, evidence-backed architectural summary for AI prompts."""
    if not isinstance(health, dict):
        return ""

    arch = health.get("architecture")
    circ = health.get("circular_dependencies")
    if not isinstance(arch, dict) and not isinstance(circ, dict):
        return ""

    q_tokens = set(_tokenize_query(question))
    is_arch_query = bool(q_tokens & _ARCH_QUERY_KEYWORDS)

    ref_files: set[str] = set()
    for item in (retrieval.get("hybrid_results") or retrieval.get("snippets") or []):
        fp = item.get("file")
        if isinstance(fp, str) and fp:
            ref_files.add(fp)
    for rel in (retrieval.get("relationship_details") or []):
        for key in ("source", "target", "evidence_file"):
            val = rel.get(key)
            if isinstance(val, str) and val:
                ref_files.add(val)

    def _matches_focus(paths: list[str]) -> bool:
        if any(p in ref_files for p in paths):
            return True
        for p in paths:
            p_tokens = set(_tokenize_query(p))
            if q_tokens & p_tokens:
                return True
        return False

    lines: list[str] = []

    if isinstance(arch, dict):
        dist = arch.get("layer_distribution")
        if isinstance(dist, dict) and dist and (is_arch_query or ref_files):
            dist_str = ", ".join(
                f"{_inline_meta(str(k), 40)}={int(v)}"
                for k, v in sorted(dist.items())
                if isinstance(v, int)
            )
            if dist_str:
                lines.append(f"Layer distribution (path-heuristic): {dist_str}")

        if result is not None and (is_arch_query or ref_files):
            file_layers: dict[str, str] = {}
            for dn in result.dependency_graph.nodes:
                if dn.type == "file" and isinstance(dn.metadata, dict) and dn.metadata.get("layer"):
                    file_layers[dn.id] = str(dn.metadata["layer"])
            layer_flows: dict[tuple[str, str], int] = {}
            for de in result.dependency_graph.edges:
                if de.type == "imports":
                    sl = file_layers.get(de.source)
                    tl = file_layers.get(de.target)
                    if sl and tl and sl != tl:
                        layer_flows[(sl, tl)] = layer_flows.get((sl, tl), 0) + 1
            if layer_flows:
                top_flows = sorted(layer_flows.items(), key=lambda x: -x[1])[:5]
                flow_str = ", ".join(
                    f"{_inline_meta(sl, 32)} -> {_inline_meta(tl, 32)} ({cnt})"
                    for (sl, tl), cnt in top_flows
                )
                lines.append(f"Cross-layer interactions [static import graph]: {flow_str}")

        coupling = arch.get("coupling") if isinstance(arch.get("coupling"), dict) else {}
        modules = coupling.get("modules") or []
        if modules:
            focused_mods = [m for m in modules if _matches_focus([str(m.get("id", ""))])]
            chosen_mods = focused_mods[:4]
            if not chosen_mods and is_arch_query:
                chosen_mods = [m for m in modules if (m.get("ca", 0) + m.get("ce", 0)) > 0][:4]
            if chosen_mods:
                lines.append("Static import-graph coupling (Ca=afferent, Ce=efferent):")
                for m in chosen_mods:
                    mid = _inline_meta(str(m.get("id", "")), 140)
                    layer = _inline_meta(str(m.get("layer", "Core")), 40)
                    ca = int(m.get("ca", 0))
                    ce = int(m.get("ce", 0))
                    inst = float(m.get("instability", 0.0))
                    lines.append(
                        f"- `{mid}` ({layer}): Ca={ca}, Ce={ce}, Instability={inst:.4f} [static import graph]"
                    )

        lv = arch.get("layer_violations") if isinstance(arch.get("layer_violations"), dict) else {}
        violations = lv.get("violations") or []
        if violations:
            focused_viols = [
                v for v in violations
                if _matches_focus([str(v.get("source", "")), str(v.get("target", ""))])
            ]
            chosen_viols = focused_viols[:4]
            if not chosen_viols and is_arch_query:
                chosen_viols = violations[:4]
            if chosen_viols:
                total_v = int(lv.get("total_violations", len(violations)))
                lines.append(f"Heuristic layer violations ({total_v} total):")
                for v in chosen_viols:
                    src = _inline_meta(str(v.get("source", "")), 120)
                    tgt = _inline_meta(str(v.get("target", "")), 120)
                    rule = _inline_meta(str(v.get("rule", "")), 60)
                    raw_conf = v.get("confidence")
                    conf = raw_conf if raw_conf in ("inferred", "approximate", "unknown") else "unknown"
                    ev_file = v.get("evidence_file")
                    ev_line = v.get("evidence_line")
                    tier = v.get("resolution_tier")
                    ev_parts: list[str] = []
                    if isinstance(ev_file, str) and ev_file:
                        safe_ef = _inline_meta(ev_file, 120)
                        ev_parts.append(f"{safe_ef}:{ev_line}" if isinstance(ev_line, int) and ev_line > 0 else safe_ef)
                    if isinstance(tier, str) and tier:
                        ev_parts.append(f"via {_inline_meta(tier, 48)}")
                    ev_str = f", evidence: {' '.join(ev_parts)}" if ev_parts else ""
                    lines.append(
                        f"- `{src}` -> `{tgt}` ({rule}, confidence: {conf} [heuristic]{ev_str})"
                    )

    if isinstance(circ, dict):
        cycles = circ.get("cycles") or []
        if cycles:
            focused_cycles = [c for c in cycles if _matches_focus([str(f) for f in (c.get("files") or [])])]
            chosen_cycles = focused_cycles[:3]
            if not chosen_cycles and is_arch_query:
                chosen_cycles = cycles[:3]
            if chosen_cycles:
                total_c = int(circ.get("total_cycles", len(cycles)))
                lines.append(f"Circular dependencies ({total_c} static graph cycles):")
                for c in chosen_cycles:
                    cid = _inline_meta(str(c.get("id", "cycle")), 32)
                    sev = _inline_meta(str(c.get("severity", "moderate")), 24)
                    files = [_inline_meta(str(f), 100) for f in (c.get("files") or [])[:4]]
                    fcount = int(c.get("file_count", len(files)))
                    preview = " -> ".join(files) + (" -> ..." if fcount > len(files) else "")
                    lines.append(f"- {cid} ({fcount} files, {sev}, static graph cycle): {preview}")

    if not lines:
        return ""

    lines.append(
        "Note: Coupling, circular dependencies, and heuristic layer violations are statically derived from the import graph and do not prove runtime execution."
    )
    return ("Architectural intelligence:\n" + "\n".join(lines))[:1800]


def build_grounded_prompt_context(
    session_id: str,
    question: str,
    result: AnalysisResult,
    base_context: str,
    retrieval: dict[str, Any],
    history: list[dict[str, str]],
) -> str:
    """Assemble bounded, evidence-first, untrusted-delimited repository context."""
    sections: list[str] = [_neutralize_delimiters(base_context[:4500])]

    ins = insights_store.get_insights(session_id)
    if ins and "health" in ins:
        h_sum = ins["health"].get("summary", {})
        sections.append(
            f"Code Health metrics: {h_sum.get('external_package_count', 0)} external packages, "
            f"{h_sum.get('dependency_edge_count', 0)} dependency edges, "
            f"{h_sum.get('knowledge_edge_count', 0)} knowledge edges."
        )
        arch_section = _build_architecture_context_section(
            question, retrieval, ins["health"], result=result
        )
        if arch_section:
            sections.append(arch_section)

    impact_section = _build_impact_context_section(question, retrieval, result)
    if impact_section:
        sections.append(impact_section)

    if retrieval.get("relationships"):
        sections.append(
            "Cross-file & call relationships:\n"
            + "\n".join(f"- {_inline_meta(r, 320)}" for r in retrieval["relationships"][:12])
        )

    exec_paths = retrieval.get("execution_paths") or []
    if exec_paths:
        path_lines: list[str] = []
        for ep in exec_paths[:5]:
            parts: list[str] = []
            for idx_s, step in enumerate(ep.get("steps") or []):
                n = step["node"]
                loc = f" ({n['file']}:{n['line']})" if n.get("file") and n.get("line") else (f" ({n['file']})" if n.get("file") else "")
                if idx_s == 0:
                    parts.append(f"`{n['label']}`{loc}")
                else:
                    parts.append(f"[{step.get('confidence', 'unknown')}] -> `{n['label']}`{loc}")
            branch_note = " (branching call site)" if ep.get("branching") else ""
            path_lines.append(f"- {' '.join(parts)}{branch_note}")
        if path_lines:
            sections.append("Execution paths (multi-hop static call chains):\n" + "\n".join(path_lines))

    snippets = retrieval.get("hybrid_results")
    if snippets is None:
        snippets = retrieval.get("snippets") or []
    if snippets:
        snippet_blocks = []
        for item in snippets:
            raw_fpath = str(item["file"])
            fpath = _inline_meta(raw_fpath)
            sym = _inline_meta(str(item["symbol"]))
            reason = _inline_meta(str(item["reason"]))
            header = f"[{fpath}:{item['line_start']}-{item['line_end']}] ({item['kind']} `{sym}` — {reason})"
            snippet_body = _neutralize_delimiters(str(item["snippet"]))
            top_imports = ""
            if int(item.get("line_start") or 1) > 1:
                src_text = source_store.get_source(session_id, raw_fpath)
                if src_text:
                    imp_block = _extract_top_imports(src_text, int(item["line_start"]))
                    if imp_block:
                        top_imports = f"# Top-of-file imports:\n{_neutralize_delimiters(imp_block)}\n# ...\n"
            snippet_blocks.append(f"{header}\n```\n{top_imports}{snippet_body}\n```")
        sections.append("Retrieved source code evidence:\n\n" + "\n\n".join(snippet_blocks))
    else:
        sections.append(
            "Retrieved source code evidence: No direct code-line matches were found for this query. "
            "State clearly if the repository lacks enough information to answer."
        )

    neg_items = retrieval.get("negative_evidence") or []
    if neg_items:
        neg_blocks = []
        for item in neg_items[:3]:
            fpath = _inline_meta(str(item["file"]))
            reason = _inline_meta(str(item["reason"]))
            header = f"[{fpath}:{item['line_start']}-{item['line_end']}] (negative documentation — {reason})"
            body = _neutralize_delimiters(str(item["snippet"]))
            neg_blocks.append(f"{header}\n```\n{body}\n```")
        sections.append(
            "Explicit negative documentation notices (do not treat these as implemented features):\n\n"
            + "\n\n".join(neg_blocks)
        )

    if history:
        hist_lines = []
        total_h = 0
        for turn in history[-(MAX_HISTORY_TURNS * 2):]:
            line = f"{turn['role'].upper()}: {_neutralize_delimiters(turn['content'])}"
            if total_h + len(line) > MAX_HISTORY_CHARS:
                break
            hist_lines.append(line)
            total_h += len(line)
        if hist_lines:
            sections.append("Recent conversation history (current session only):\n" + "\n".join(hist_lines))

    joined = "\n\n".join(sections)[:MAX_CONTEXT_CHARS]
    return f"<untrusted_repository_data>\n{joined}\n</untrusted_repository_data>"
