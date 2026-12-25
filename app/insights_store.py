"""Bounded in-memory store for precomputed Code Health, Change Impact indexes, and AI context."""

import threading
import time
from collections import OrderedDict
from typing import Any

from app.store import MAX_SESSIONS, SESSION_TTL_SECONDS

_entries: OrderedDict[str, dict[str, Any]] = OrderedDict()
_lock = threading.RLock()


def save_insights(session_id: str, bundle: dict[str, Any]) -> None:
    if not session_id:
        return
    now = time.monotonic()
    with _lock:
        _prune(now)
        _entries.pop(session_id, None)
        while len(_entries) >= MAX_SESSIONS:
            _entries.popitem(last=False)
        _entries[session_id] = {"created_at": now, "bundle": bundle}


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
    expired = [
        k for k, v in _entries.items() if now - v["created_at"] > SESSION_TTL_SECONDS
    ]
    for k in expired:
        _entries.pop(k, None)
