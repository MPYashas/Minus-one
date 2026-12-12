"""In-memory, session-scoped cache for statically inferred workflow graphs."""

import json
import threading
import time
from collections import OrderedDict
from typing import Any


SESSION_TTL_SECONDS = 60 * 60
MAX_SESSIONS = 32
MAX_TOTAL_BYTES = 32 * 1024 * 1024

_sessions: OrderedDict[str, dict[str, Any]] = OrderedDict()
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


def _estimate_size(payload: Any) -> int:
    try:
        raw = json.dumps(payload, separators=(",", ":"), default=str)
        return len(raw.encode("utf-8", "replace"))
    except (TypeError, ValueError):
        return 1024


def save_workflows(session_id: str, workflow_bundle: dict[str, Any]) -> None:
    """Cache workflow analysis output for a session with LRU + byte-budget limits."""
    global _total_bytes

    if not session_id or len(session_id) > 100:
        raise ValueError("Invalid session identifier.")

    size = _estimate_size(workflow_bundle)
    if size > MAX_TOTAL_BYTES:
        return

    now = time.monotonic()
    with _lock:
        _prune(now)
        previous = _sessions.pop(session_id, None)
        if previous:
            _total_bytes -= previous.get("size", 0)

        while _sessions and (
            len(_sessions) >= MAX_SESSIONS
            or _total_bytes + size > MAX_TOTAL_BYTES
        ):
            _oldest_id, oldest = _sessions.popitem(last=False)
            _total_bytes -= oldest.get("size", 0)

        _sessions[session_id] = {
            "created_at": now,
            "bundle": workflow_bundle,
            "size": size,
        }
        _total_bytes += size


def get_workflows(session_id: str) -> dict[str, Any] | None:
    now = time.monotonic()
    with _lock:
        _prune(now)
        item = _sessions.get(session_id)
        if item is None:
            return None
        _sessions.move_to_end(session_id)
        return item["bundle"]
