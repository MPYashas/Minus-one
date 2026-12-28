"""Bounded, session-scoped Okapi BM25 lexical retriever for repository source code."""

from __future__ import annotations

import math
import re
import threading
import time
from collections import Counter, OrderedDict
from typing import Any

from app import source_store, store
from app.store import MAX_SESSIONS, SESSION_TTL_SECONDS

MAX_BM25_FILES = 250
MAX_BM25_CHARS_PER_FILE = 40_000
MAX_BM25_TOKENS_PER_FILE = 2_500
MAX_BM25_SNIPPET_LINES = 24
MAX_BM25_SCAN_LINES = 800

_RAW_TOKEN_RE = re.compile(r"[A-Za-z0-9_./:-]{2,96}")
_CAMEL_WORD_RE = re.compile(r"[A-Z]+(?=[A-Z][a-z])|[A-Z]?[a-z]+|[0-9]+|[A-Z]+")
_DOC_EXTENSIONS = (".md", ".mdx", ".rst", ".txt", ".adoc")
_NEGATION_RE = re.compile(
    r"\b(?:does\s+not|do\s+not|doesn't|don't|not\s+include|not\s+support(?:ed)?|"
    r"no\s+support|unsupported|without\s+support)\b",
    re.IGNORECASE,
)


def is_doc_file(fpath: str) -> bool:
    return str(fpath or "").lower().endswith(_DOC_EXTENSIONS)


def is_negative_doc_line(line: str) -> bool:
    return bool(_NEGATION_RE.search(line or ""))


def strip_negative_doc_lines(fpath: str, content: str) -> str:
    """Exclude explicit negative statements from documentation files."""
    if not is_doc_file(fpath):
        return content
    return "\n".join(ln for ln in content.splitlines() if not is_negative_doc_line(ln))


def classify_snippet_polarity(fpath: str, snippet: str, query_tokens: list[str]) -> str:
    """Return 'negative_doc' if all query-matching lines in a doc file are explicit negations."""
    if not is_doc_file(fpath) or not snippet or not query_tokens:
        return "positive"
    q_set = set(query_tokens)
    pos_hits = 0
    neg_hits = 0
    for line in snippet.splitlines():
        line_tokens = set(tokenize_code(line, max_tokens=64))
        if not (q_set & line_tokens):
            continue
        if is_negative_doc_line(line):
            neg_hits += 1
        else:
            pos_hits += 1
    if neg_hits > 0 and pos_hits == 0:
        return "negative_doc"
    return "positive"

_STOPWORDS = frozenset({
    "a", "an", "and", "are", "as", "at", "be", "been", "being", "between",
    "by", "can", "could", "did", "do", "does", "explain", "file", "files",
    "find", "for", "from", "function", "functions", "how", "if", "in",
    "inspect", "is", "it", "its", "me", "method", "module", "modules", "of",
    "on", "or", "should", "show", "tell", "that", "the", "their", "them",
    "there", "these", "this", "to", "use", "used", "using", "what", "when",
    "where", "which", "who", "why", "with", "would",
})


def tokenize_code(text: str, *, max_tokens: int = MAX_BM25_TOKENS_PER_FILE) -> list[str]:
    """Tokenize code/queries preserving full identifiers alongside snake_case, camelCase, and path parts."""
    if not text:
        return []
    tokens: list[str] = []
    for raw in _RAW_TOKEN_RE.findall(text):
        full = raw.lower()
        if len(full) >= 2 and full not in _STOPWORDS:
            tokens.append(full)
            if len(tokens) >= max_tokens:
                return tokens

        # Split paths, dotted names, and snake_case/kebab-case
        segments = re.split(r"[./:_-]+", raw)
        for seg in segments:
            if not seg:
                continue
            seg_l = seg.lower()
            if len(seg_l) >= 2 and seg_l != full and seg_l not in _STOPWORDS:
                tokens.append(seg_l)
                if len(tokens) >= max_tokens:
                    return tokens

            # Split camelCase / PascalCase / acronyms
            camel_parts = _CAMEL_WORD_RE.findall(seg)
            if len(camel_parts) > 1:
                for cp in camel_parts:
                    cp_l = cp.lower()
                    if len(cp_l) >= 2 and cp_l not in _STOPWORDS:
                        tokens.append(cp_l)
                        if len(tokens) >= max_tokens:
                            return tokens
    return tokens


def _find_best_line(content: str, query_tokens: list[str]) -> int:
    """Return the 1-indexed line with the highest concentration of query tokens."""
    if not content or not query_tokens:
        return 1
    q_set = set(query_tokens)
    best_line = 1
    best_hits = 0
    for idx, line in enumerate(content.splitlines()[:MAX_BM25_SCAN_LINES], start=1):
        if not line.strip():
            continue
        line_tokens = set(tokenize_code(line, max_tokens=64))
        hits = len(q_set & line_tokens)
        if hits > best_hits:
            best_hits = hits
            best_line = idx
            if hits >= len(q_set):
                break
    return best_line


def _extract_bm25_snippet(content: str, line_start: int) -> tuple[int, int, str]:
    lines = content.splitlines()
    if not lines:
        return 1, 1, ""
    total = len(lines)
    start = max(1, min(line_start, total))
    ctx_start = max(1, start - 2)
    end = min(total, start + 14, ctx_start + MAX_BM25_SNIPPET_LINES - 1)
    numbered = [f"{ln:>4} | {lines[ln - 1]}" for ln in range(ctx_start, end + 1)]
    return ctx_start, end, "\n".join(numbered)


class BM25CodeIndex:
    """In-memory Okapi BM25 index over a single session's bounded repository sources."""

    def __init__(
        self,
        sources: dict[str, str],
        *,
        k1: float = 1.5,
        b: float = 0.75,
        max_files: int = MAX_BM25_FILES,
    ) -> None:
        self.k1 = k1
        self.b = b
        self.docs: list[dict[str, Any]] = []
        self.doc_freqs: Counter[str] = Counter()
        self.avg_dl: float = 0.0

        total_len = 0
        for idx, (fpath, content) in enumerate(sources.items()):
            if idx >= max_files:
                break
            if not isinstance(content, str) or not content.strip():
                continue
            bounded_content = content[:MAX_BM25_CHARS_PER_FILE]
            indexable_content = strip_negative_doc_lines(fpath, bounded_content)
            if not indexable_content.strip():
                continue
            path_tokens = tokenize_code(fpath, max_tokens=64)
            body_tokens = tokenize_code(indexable_content, max_tokens=MAX_BM25_TOKENS_PER_FILE)
            # Weight file path tokens slightly so path/module queries rank accurately
            doc_tokens = path_tokens + path_tokens + body_tokens
            if not doc_tokens:
                continue

            tf = Counter(doc_tokens)
            dl = len(doc_tokens)
            total_len += dl
            for term in tf:
                self.doc_freqs[term] += 1

            self.docs.append({
                "file": fpath,
                "tf": tf,
                "dl": dl,
                "content": bounded_content,
            })

        self.num_docs = len(self.docs)
        self.avg_dl = (total_len / self.num_docs) if self.num_docs > 0 else 0.0

    def _idf(self, term: str) -> float:
        df = self.doc_freqs.get(term, 0)
        if df == 0 or self.num_docs == 0:
            return 0.0
        return math.log(1.0 + (self.num_docs - df + 0.5) / (df + 0.5))

    def search(self, query: str, *, top_k: int = 6) -> list[dict[str, Any]]:
        if self.num_docs == 0 or top_k <= 0:
            return []
        q_tokens = tokenize_code(query, max_tokens=48)
        if not q_tokens:
            return []

        unique_q = list(dict.fromkeys(q_tokens))
        scored: list[tuple[float, dict[str, Any], list[str]]] = []

        for doc in self.docs:
            tf_map: Counter[str] = doc["tf"]
            dl = doc["dl"]
            score = 0.0
            matched: list[str] = []
            norm = self.k1 * (1.0 - self.b + self.b * (dl / max(self.avg_dl, 1.0)))

            for term in unique_q:
                tf = tf_map.get(term, 0)
                if tf <= 0:
                    continue
                idf = self._idf(term)
                score += idf * ((tf * (self.k1 + 1.0)) / (tf + norm))
                matched.append(term)

            if score > 0.0:
                scored.append((score, doc, matched))

        scored.sort(key=lambda item: (-item[0], item[1]["file"]))

        results: list[dict[str, Any]] = []
        seen_ranges: list[tuple[str, int, int]] = []
        for score, doc, matched in scored:
            if len(results) >= top_k:
                break
            fpath = doc["file"]
            content = doc["content"]
            best_line = _find_best_line(content, matched)
            c_start, c_end, snippet = _extract_bm25_snippet(content, best_line)
            if any(sf == fpath and not (c_end < ss or c_start > se) for sf, ss, se in seen_ranges):
                continue
            seen_ranges.append((fpath, c_start, c_end))
            results.append({
                "kind": "file",
                "symbol": fpath.rsplit("/", 1)[-1],
                "symbol_id": fpath,
                "file": fpath,
                "line_start": c_start,
                "line_end": c_end,
                "score": round(score, 4),
                "matched_terms": matched[:8],
                "reason": f"BM25 lexical match ({', '.join(matched[:4])})",
                "snippet": snippet,
            })
        return results


_bm25_cache: OrderedDict[str, dict[str, Any]] = OrderedDict()
_bm25_lock = threading.RLock()


def _prune_bm25_cache(now: float) -> None:
    expired = [
        sid
        for sid, entry in _bm25_cache.items()
        if now - entry["updated_at"] > SESSION_TTL_SECONDS
    ]
    for sid in expired:
        _bm25_cache.pop(sid, None)


def clear_bm25_index(session_id: str) -> None:
    if not session_id:
        return
    with _bm25_lock:
        _bm25_cache.pop(session_id, None)


def get_session_bm25_index(session_id: str) -> BM25CodeIndex | None:
    """Return or build the bounded BM25 index scoped strictly to `session_id`."""
    if not session_id or store.get_session(session_id) is None:
        clear_bm25_index(session_id)
        return None

    sources = source_store.get_all_sources(session_id)
    if not sources:
        return None

    fingerprint = (len(sources), sum(len(v) for v in sources.values()))
    now = time.monotonic()

    with _bm25_lock:
        _prune_bm25_cache(now)
        cached = _bm25_cache.get(session_id)
        if cached and cached["fingerprint"] == fingerprint:
            cached["updated_at"] = now
            _bm25_cache.move_to_end(session_id)
            return cached["index"]

        index = BM25CodeIndex(sources)
        while len(_bm25_cache) >= MAX_SESSIONS:
            _bm25_cache.popitem(last=False)
        _bm25_cache[session_id] = {
            "updated_at": now,
            "fingerprint": fingerprint,
            "index": index,
        }
        return index


def retrieve_bm25_context(
    session_id: str,
    question: str,
    *,
    top_k: int = 6,
) -> list[dict[str, Any]]:
    """Query the session-scoped BM25 index and return bounded source evidence."""
    index = get_session_bm25_index(session_id)
    if index is None:
        return []
    return index.search(question, top_k=top_k)
