"""Repository-aware source retrieval, citation validation, and session conversation memory."""

from __future__ import annotations

import re
import threading
import time
from collections import OrderedDict
from typing import Any

from app import dataflow_store, insights_store, source_store, store, workflow_store
from app.models.schemas import AnalysisResult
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


def retrieve_relevant_context(
    session_id: str,
    question: str,
    result: AnalysisResult,
    history: list[dict[str, str]] | None = None,
) -> dict[str, Any]:
    """Retrieve ranked symbols, cross-file neighbors, and exact line-numbered snippets."""
    sources = source_store.get_all_sources(session_id) or {}
    q_tokens = _tokenize_query(question)

    # Include recent turn tokens for follow-up questions ("Explain that function", "Where is it called?")
    followup_tokens: list[str] = []
    if history:
        recent_text = " ".join(t["content"] for t in history[-2:])
        followup_tokens = [t for t in _tokenize_query(recent_text) if t not in q_tokens][:10]

    all_tokens = q_tokens + followup_tokens

    kg_nodes = result.knowledge_graph.nodes
    kg_edges = result.knowledge_graph.edges
    dep_nodes = result.dependency_graph.nodes
    dep_edges = result.dependency_graph.edges

    # Build lightweight adjacency for 1-hop relationship expansion
    callers_of: dict[str, list[str]] = {}
    callees_of: dict[str, list[str]] = {}
    for edge in kg_edges:
        if edge.type == "calls":
            callees_of.setdefault(edge.source, []).append(edge.target)
            callers_of.setdefault(edge.target, []).append(edge.source)

    importers_of: dict[str, list[str]] = {}
    imports_of: dict[str, list[str]] = {}
    for edge in dep_edges:
        if edge.type == "imports":
            imports_of.setdefault(edge.source, []).append(edge.target)
            importers_of.setdefault(edge.target, []).append(edge.source)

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

        if label_l in q_lower or id_l in q_lower:
            score += 12.0
            matched_reasons.append(f"direct match on `{node.label}`")

        for tok in q_tokens:
            if tok == label_l:
                score += 8.0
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
    for idx, (fpath, content) in enumerate(sources.items()):
        if idx >= MAX_LEXICAL_FILES:
            break
        if not all_tokens:
            break
        lines = content.splitlines()
        best_line = 1
        best_hits = 0
        for ln_idx, line_text in enumerate(lines[:600], start=1):
            ll = line_text.lower()
            hits = sum(1 for tok in q_tokens if tok in ll)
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
    for sid in top_symbol_ids[:4]:
        cs = callers_of.get(sid, [])[:5]
        ce = callees_of.get(sid, [])[:5]
        if cs:
            rel_notes.append(f"Callers of `{sid}`: {', '.join(cs)}")
        if ce:
            rel_notes.append(f"Callees of `{sid}`: {', '.join(ce)}")
    for fp in top_files[:4]:
        imps = imports_of.get(fp, [])[:5]
        imp_by = importers_of.get(fp, [])[:5]
        if imps:
            rel_notes.append(f"`{fp}` imports: {', '.join(imps)}")
        if imp_by:
            rel_notes.append(f"`{fp}` imported by: {', '.join(imp_by)}")

    # 4. Pull relevant precomputed workflow / dataflow / insights summaries if matched
    wf_bundle = workflow_store.get_workflows(session_id)
    if wf_bundle and top_files:
        matching_wfs = [
            f"{w['name']} ({w['file']}:{w['line_start']})"
            for w in (wf_bundle.get("workflows") or [])
            if w.get("file") in top_files
        ][:4]
        if matching_wfs:
            rel_notes.append(f"Related execution workflows: {', '.join(matching_wfs)}")

    df_bundle = dataflow_store.get_dataflow(session_id)
    if df_bundle and top_files:
        matching_df = [
            f"{f['fqn']} ({f['node_count']} data nodes, {f['edge_count']} edges)"
            for f in (df_bundle.get("functions") or [])
            if f.get("file") in top_files
        ][:4]
        if matching_df:
            rel_notes.append(f"Related Python data-flow functions: {', '.join(matching_df)}")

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

    return {
        "snippets": selected,
        "references": references,
        "relationships": rel_notes,
        "matched_tokens": q_tokens,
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

    if retrieval.get("relationships"):
        sections.append(
            "Cross-file & call relationships:\n"
            + "\n".join(f"- {_inline_meta(r, 320)}" for r in retrieval["relationships"][:12])
        )

    snippets = retrieval.get("snippets") or []
    if snippets:
        snippet_blocks = []
        for item in snippets:
            fpath = _inline_meta(str(item["file"]))
            sym = _inline_meta(str(item["symbol"]))
            reason = _inline_meta(str(item["reason"]))
            header = f"[{fpath}:{item['line_start']}-{item['line_end']}] ({item['kind']} `{sym}` — {reason})"
            snippet_body = _neutralize_delimiters(str(item["snippet"]))
            snippet_blocks.append(f"{header}\n```\n{snippet_body}\n```")
        sections.append("Retrieved source code evidence:\n\n" + "\n\n".join(snippet_blocks))
    else:
        sections.append(
            "Retrieved source code evidence: No direct code-line matches were found for this query. "
            "State clearly if the repository lacks enough information to answer."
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
