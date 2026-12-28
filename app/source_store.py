"""In-memory, session-scoped store of repository source file contents.

Kept separate from ``app.store`` (which holds the compact analysis graphs) so
that large text payloads do not crowd out graph sessions. Mirrors the same
TTL / LRU / capacity discipline.
"""

import threading
import time
from collections import OrderedDict


SESSION_TTL_SECONDS = 60 * 60
MAX_SESSIONS = 16
MAX_TOTAL_BYTES = 48 * 1024 * 1024  # 48 MB across all sessions

_sessions: OrderedDict[str, dict] = OrderedDict()
_lock = threading.RLock()
_total_bytes = 0


def _prune(now: float) -> None:
    global _total_bytes
    expired = [
        key
        for key, value in _sessions.items()
        if now - value["created_at"] > SESSION_TTL_SECONDS
    ]
    for key in expired:
        item = _sessions.pop(key, None)
        if item:
            _total_bytes -= item.get("size", 0)
    _total_bytes = max(0, _total_bytes)


def save_sources(session_id: str, sources: dict[str, str], file_index: list[dict]) -> None:
    """Store per-session source contents (POSIX path -> text)."""
    global _total_bytes

    if not session_id or len(session_id) > 100:
        raise ValueError("Invalid session identifier.")

    size = sum(len(content.encode("utf-8", "replace")) for content in sources.values())

    now = time.monotonic()
    with _lock:
        _prune(now)
        previous = _sessions.pop(session_id, None)
        if previous:
            _total_bytes = max(0, _total_bytes - previous.get("size", 0))

        if size > MAX_TOTAL_BYTES:
            return

        while _sessions and (
            len(_sessions) >= MAX_SESSIONS
            or _total_bytes + size > MAX_TOTAL_BYTES
        ):
            _oldest_id, oldest = _sessions.popitem(last=False)
            _total_bytes -= oldest.get("size", 0)

        _sessions[session_id] = {
            "created_at": now,
            "sources": sources,
            "file_index": file_index,
            "size": size,
        }
        _total_bytes += size


def get_file_index(session_id: str) -> list[dict] | None:
    now = time.monotonic()
    with _lock:
        _prune(now)
        item = _sessions.get(session_id)
        if item is None:
            return None
        _sessions.move_to_end(session_id)
        return item["file_index"]


def get_source(session_id: str, path: str) -> str | None:
    now = time.monotonic()
    with _lock:
        _prune(now)
        item = _sessions.get(session_id)
        if item is None:
            return None
        _sessions.move_to_end(session_id)
        return item["sources"].get(path)


def get_all_sources(session_id: str) -> dict[str, str] | None:
    now = time.monotonic()
    with _lock:
        _prune(now)
        item = _sessions.get(session_id)
        if item is None:
            return None
        _sessions.move_to_end(session_id)
        return dict(item["sources"])


def has_session(session_id: str) -> bool:
    now = time.monotonic()
    with _lock:
        _prune(now)
        return session_id in _sessions
