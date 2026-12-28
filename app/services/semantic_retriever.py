"""Bounded, session-scoped local semantic retrieval channel.

Uses deterministic fixed-dimension (256-d) L2-normalized feature hashing over:
1. Code-aware lexical tokens,
2. Character 3/4-grams (for morphological/subword matching such as tokens<->token), and
3. Curated software-engineering concept groups (for natural-language paraphrases).

No external embedding API calls or third-party ML dependencies are used.
"""

from __future__ import annotations

import hashlib
import math
import threading
import time
from collections import OrderedDict
from typing import Any

from app import source_store, store
from app.services.bm25_retriever import (
    _extract_bm25_snippet,
    _find_best_line,
    strip_negative_doc_lines,
    tokenize_code,
)
from app.store import MAX_SESSIONS, SESSION_TTL_SECONDS

EMBEDDING_DIM = 512
MAX_SEMANTIC_FILES = 250
MAX_SEMANTIC_CHARS_PER_FILE = 40_000
MAX_SEMANTIC_TOKENS_PER_FILE = 2_000
MAX_SEMANTIC_NGRAMS = 600
DEFAULT_MIN_SIMILARITY = 0.08

# Deterministic software-engineering concept clusters for paraphrase bridging
_CONCEPT_CLUSTERS: tuple[tuple[str, frozenset[str]], ...] = (
    ("concept:auth", frozenset({
        "auth", "authenticate", "authentication", "authorize", "authorization",
        "login", "logout", "credential", "credentials", "jwt", "token", "tokens",
        "bearer", "session", "identity", "verify", "validate", "secret", "password",
    })),
    ("concept:ratelimit", frozenset({
        "rate", "limit", "limiter", "limiting", "quota", "throttle", "throttling",
        "burst", "window", "sliding", "allowance", "exceeded", "429",
    })),
    ("concept:payment", frozenset({
        "payment", "pay", "refund", "refunds", "billing", "invoice", "charge",
        "transaction", "checkout", "fee", "price", "amount", "gateway", "order",
    })),
    ("concept:database", frozenset({
        "database", "db", "pool", "connection", "sql", "sqlite", "persist",
        "persistence", "storage", "store", "repository", "query", "schema",
    })),
    ("concept:api", frozenset({
        "api", "route", "routes", "router", "endpoint", "endpoints", "handler",
        "controller", "http", "request", "requests", "response", "webhook",
    })),
    ("concept:config", frozenset({
        "config", "configuration", "settings", "env", "environment", "timeout",
        "expiry", "ttl", "threshold", "constant", "defaults",
    })),
    ("concept:error", frozenset({
        "error", "errors", "exception", "fail", "failure", "fallback", "retry",
        "invalid", "reject", "broken", "guard",
    })),
    ("concept:graph", frozenset({
        "graph", "node", "edge", "dependency", "dependencies", "import", "imports",
        "caller", "callers", "callee", "callees", "impact", "lineage",
    })),
)

_TOKEN_TO_CONCEPTS: dict[str, list[str]] = {}
for _cid, _words in _CONCEPT_CLUSTERS:
    for _w in _words:
        _TOKEN_TO_CONCEPTS.setdefault(_w, []).append(_cid)


def _hash_bucket_and_sign(feature: str) -> tuple[int, float]:
    digest = hashlib.blake2b(feature.encode("utf-8", "ignore"), digest_size=8).digest()
    val = int.from_bytes(digest, "little")
    bucket = val % EMBEDDING_DIM
    sign = 1.0 if ((val >> 8) & 1) == 0 else -1.0
    return bucket, sign


def _embed_text(text: str, *, path: str = "") -> tuple[list[float], list[str], set[str]]:
    """Build a bounded 512-d L2-normalized semantic vector for `text`."""
    vec = [0.0] * EMBEDDING_DIM
    tokens = tokenize_code(text, max_tokens=MAX_SEMANTIC_TOKENS_PER_FILE)
    path_tokens = tokenize_code(path, max_tokens=48) if path else []

    if not tokens and not path_tokens:
        return vec, [], set()

    concepts_hit: list[str] = []
    seen_concepts: set[str] = set()
    token_set: set[str] = set(tokens) | set(path_tokens)

    # 1. Path & exact code tokens (high weight to preserve rare technical identifiers)
    for tok in path_tokens:
        b, s = _hash_bucket_and_sign(f"tok:{tok}")
        vec[b] += s * 1.8
    for tok in tokens:
        b, s = _hash_bucket_and_sign(f"tok:{tok}")
        vec[b] += s * 1.6

    # 2. Subword character 3-grams & 4-grams (gentle weight for morphological variants)
    ngram_budget = MAX_SEMANTIC_NGRAMS
    for tok in dict.fromkeys(tokens):
        if len(tok) < 4 or ngram_budget <= 0:
            continue
        for n in (3, 4):
            if len(tok) < n:
                continue
            for i in range(len(tok) - n + 1):
                if ngram_budget <= 0:
                    break
                ng = tok[i : i + n]
                b, s = _hash_bucket_and_sign(f"ng:{ng}")
                vec[b] += s * 0.15
                ngram_budget -= 1

    # 3. Software-engineering concept projections (bridges paraphrases)
    for tok in tokens + path_tokens:
        for cid in _TOKEN_TO_CONCEPTS.get(tok, ()):
            b, s = _hash_bucket_and_sign(cid)
            vec[b] += s * 2.0
            if cid not in seen_concepts:
                seen_concepts.add(cid)
                concepts_hit.append(cid)

    # L2 normalize
    norm_sq = sum(x * x for x in vec)
    if norm_sq > 0.0:
        inv_norm = 1.0 / math.sqrt(norm_sq)
        vec = [x * inv_norm for x in vec]

    return vec, concepts_hit, token_set


def _cosine(a: list[float], b: list[float]) -> float:
    return sum(x * y for x, y in zip(a, b, strict=True))


class SemanticCodeIndex:
    """In-memory bounded 256-d semantic index for a single session's sources."""

    def __init__(
        self,
        sources: dict[str, str],
        *,
        max_files: int = MAX_SEMANTIC_FILES,
    ) -> None:
        self.docs: list[dict[str, Any]] = []
        t0 = time.perf_counter()

        for idx, (fpath, content) in enumerate(sources.items()):
            if idx >= max_files:
                break
            if not isinstance(content, str) or not content.strip():
                continue
            bounded = content[:MAX_SEMANTIC_CHARS_PER_FILE]
            indexable = strip_negative_doc_lines(fpath, bounded)
            if not indexable.strip():
                continue
            vec, concepts, token_set = _embed_text(indexable, path=fpath)
            if not any(vec):
                continue
            self.docs.append({
                "file": fpath,
                "vec": vec,
                "concepts": concepts,
                "tokens": token_set,
                "content": bounded,
            })

        self.num_docs = len(self.docs)
        self.index_ms = round((time.perf_counter() - t0) * 1000.0, 3)

    def estimated_vector_bytes(self) -> int:
        # 256 Python floats (~24B each or 8B pointer + 24B float) ~ 256 * 32 bytes per doc
        return self.num_docs * EMBEDDING_DIM * 32

    def search(
        self,
        query: str,
        *,
        top_k: int = 6,
        min_similarity: float = DEFAULT_MIN_SIMILARITY,
    ) -> list[dict[str, Any]]:
        if self.num_docs == 0 or top_k <= 0 or not (query or "").strip():
            return []

        q_vec, q_concepts, q_token_set = _embed_text(query)
        if not any(q_vec):
            return []

        q_tokens = tokenize_code(query, max_tokens=48)
        q_concept_set = set(q_concepts)

        scored: list[tuple[float, dict[str, Any], list[str]]] = []
        for doc in self.docs:
            shared_concepts = [c for c in doc["concepts"] if c in q_concept_set]
            shared_tokens = q_token_set & doc["tokens"]
            # Strict relevance gate: require meaningful lexical or concept overlap
            if not shared_concepts and not shared_tokens:
                continue

            sim = _cosine(q_vec, doc["vec"])
            if sim < min_similarity:
                continue
            scored.append((sim, doc, shared_concepts))

        scored.sort(key=lambda item: (-item[0], item[1]["file"]))

        results: list[dict[str, Any]] = []
        seen_ranges: list[tuple[str, int, int]] = []
        for sim, doc, shared_concepts in scored:
            if len(results) >= top_k:
                break
            fpath = doc["file"]
            content = doc["content"]
            # Expand line search with concept keywords if direct tokens didn't hit
            line_terms = list(q_tokens)
            for cid in shared_concepts[:2]:
                for c_name, c_words in _CONCEPT_CLUSTERS:
                    if c_name == cid:
                        line_terms.extend(sorted(c_words)[:6])
            best_line = _find_best_line(content, line_terms)
            c_start, c_end, snippet = _extract_bm25_snippet(content, best_line)
            if any(sf == fpath and not (c_end < ss or c_start > se) for sf, ss, se in seen_ranges):
                continue
            seen_ranges.append((fpath, c_start, c_end))
            concept_note = (
                f"concepts: {', '.join(c.split(':', 1)[-1] for c in shared_concepts[:3])}"
                if shared_concepts
                else "subword & token similarity"
            )
            results.append({
                "kind": "file",
                "symbol": fpath.rsplit("/", 1)[-1],
                "symbol_id": fpath,
                "file": fpath,
                "line_start": c_start,
                "line_end": c_end,
                "score": round(sim, 4),
                "reason": f"Semantic match ({concept_note})",
                "snippet": snippet,
            })
        return results


_semantic_cache: OrderedDict[str, dict[str, Any]] = OrderedDict()
_semantic_lock = threading.RLock()


def _prune_semantic_cache(now: float) -> None:
    expired = [
        sid
        for sid, entry in _semantic_cache.items()
        if now - entry["updated_at"] > SESSION_TTL_SECONDS
    ]
    for sid in expired:
        _semantic_cache.pop(sid, None)


def clear_semantic_index(session_id: str) -> None:
    if not session_id:
        return
    with _semantic_lock:
        _semantic_cache.pop(session_id, None)


def get_session_semantic_index(session_id: str) -> SemanticCodeIndex | None:
    """Return or build the bounded semantic index scoped strictly to `session_id`."""
    if not session_id or store.get_session(session_id) is None:
        clear_semantic_index(session_id)
        return None

    sources = source_store.get_all_sources(session_id)
    if not sources:
        return None

    fingerprint = (len(sources), sum(len(v) for v in sources.values()))
    now = time.monotonic()

    with _semantic_lock:
        _prune_semantic_cache(now)
        cached = _semantic_cache.get(session_id)
        if cached and cached["fingerprint"] == fingerprint:
            cached["updated_at"] = now
            _semantic_cache.move_to_end(session_id)
            return cached["index"]

        index = SemanticCodeIndex(sources)
        while len(_semantic_cache) >= MAX_SESSIONS:
            _semantic_cache.popitem(last=False)
        _semantic_cache[session_id] = {
            "updated_at": now,
            "fingerprint": fingerprint,
            "index": index,
        }
        return index


def retrieve_semantic_context(
    session_id: str,
    question: str,
    *,
    top_k: int = 6,
) -> list[dict[str, Any]]:
    """Query the session-scoped semantic index and return bounded source evidence."""
    index = get_session_semantic_index(session_id)
    if index is None:
        return []
    return index.search(question, top_k=top_k)
