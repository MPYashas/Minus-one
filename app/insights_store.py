"""Bounded in-memory store for precomputed Code Health, Change Impact indexes, and AI context."""

import json
import threading
import time
from collections import OrderedDict
from typing import Any

from app.store import MAX_SESSIONS, SESSION_TTL_SECONDS

MAX_TOTAL_BYTES = 16 * 1024 * 1024

_entries: OrderedDict[str, dict[str, Any]] = OrderedDict()
_lock = threading.RLock()
_total_bytes = 0


def _estimate_size(payload: Any) -> int:
    try:
        raw = json.dumps(payload, separators=(",", ":"), default=str)
        return len(raw.encode("utf-8", "replace"))
    except (TypeError, ValueError):
        return 1024


def save_insights(session_id: str, bundle: dict[str, Any]) -> None:
    global _total_bytes
    if not session_id:
        return

    size = _estimate_size(bundle)
    now = time.monotonic()
    with _lock:
        _prune(now)
        previous = _entries.pop(session_id, None)
        if previous:
            _total_bytes = max(0, _total_bytes - previous.get("size", 0))

        if size > MAX_TOTAL_BYTES:
            return

        while _entries and (
            len(_entries) >= MAX_SESSIONS
            or _total_bytes + size > MAX_TOTAL_BYTES
        ):
            _oldest_id, oldest = _entries.popitem(last=False)
            _total_bytes = max(0, _total_bytes - oldest.get("size", 0))

        _entries[session_id] = {"created_at": now, "bundle": bundle, "size": size}
        _total_bytes += size


def get_insights(session_id: str) -> dict[str, Any] | None:
    now = time.monotonic()
    with _lock:
        _prune(now)
        item = _entries.get(session_id)
        if item is None:
            return None
        _entries.move_to_end(session_id)
        return item["bundle"]


def _prune(now: float) -> None:
    global _total_bytes
    expired = [
        k for k, v in _entries.items() if now - v["created_at"] > SESSION_TTL_SECONDS
    ]
    for k in expired:
        item = _entries.pop(k, None)
        if item:
            _total_bytes -= item.get("size", 0)
    _total_bytes = max(0, _total_bytes)
