"""SQLite-backed shared rate limiter for AI endpoints.

Provides atomic per-owner rate limiting across threads and multiple worker
processes on the same host using SQLite WAL mode and ``BEGIN IMMEDIATE``
transactions. Never falls back to process-local memory when the shared store
is unavailable (fails closed with HTTP 503).

Clock-rollback strategy:
    Each bucket stores ``last_seen_at`` alongside ``reset_at``. On every
    request, ``effective_now = max(now, last_seen_at)`` so a backward wall-clock
    adjustment cannot move time backward to reset a window or grant additional
    requests.
"""

from __future__ import annotations

import logging
import math
import os
import sqlite3
import threading
import time
from pathlib import Path

from fastapi import HTTPException

from app.services import session_persistence as sp

MAX_BUCKETS = 4096
logger = logging.getLogger(__name__)


def _positive_int_env(name: str, default: int, *, maximum: int) -> int:
    try:
        value = int(os.getenv(name, str(default)))
    except (TypeError, ValueError):
        return default
    return min(maximum, max(1, value))


def get_ai_rate_limit() -> int:
    return _positive_int_env("MINUSONE_AI_REQUESTS_PER_MINUTE", 12, maximum=1000)


def get_ai_rate_window_seconds() -> float:
    return float(_positive_int_env("MINUSONE_AI_RATE_WINDOW_SECONDS", 60, maximum=3600))


def _resolve_rate_limit_db_path(explicit_path: Path | str | None = None) -> Path:
    if explicit_path is not None:
        return Path(explicit_path)
    env_override = os.getenv("MINUSONE_RATE_LIMIT_DB_PATH", "").strip()
    if env_override:
        return Path(env_override).expanduser()
    return sp.DATA_DIR / "rate_limits.db"


_MODULE_LOCK = threading.RLock()


class SlidingWindowRateLimiter:
    """SQLite-backed bounded fixed-window rate limiter keyed by hashed owner identity."""

    def __init__(
        self,
        *,
        max_buckets: int = MAX_BUCKETS,
        db_path: Path | str | None = None,
    ) -> None:
        self._max_buckets = max_buckets
        self._explicit_db_path = Path(db_path) if db_path is not None else None
        self._lock = _MODULE_LOCK
        self._initialized_paths: set[str] = set()

    def _db_path(self) -> Path:
        return _resolve_rate_limit_db_path(self._explicit_db_path)

    def _connect(self, target: Path) -> sqlite3.Connection:
        target.parent.mkdir(parents=True, exist_ok=True)
        conn = sqlite3.connect(str(target), timeout=10.0)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA busy_timeout=10000")
        conn.execute("PRAGMA journal_mode=WAL")
        return conn

    def _ensure_schema(self, conn: sqlite3.Connection, target: Path) -> None:
        key = str(target)
        if key in self._initialized_paths:
            return
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS ai_rate_limits (
                owner_hash TEXT PRIMARY KEY,
                request_count INTEGER NOT NULL,
                reset_at REAL NOT NULL,
                last_seen_at REAL NOT NULL
            )
            """
        )
        self._initialized_paths.add(key)

    def clear(self) -> None:
        target = self._db_path()
        with self._lock:
            if not target.exists():
                self._initialized_paths.discard(str(target))
                return
            conn = None
            try:
                conn = self._connect(target)
                conn.execute("BEGIN IMMEDIATE")
                self._ensure_schema(conn, target)
                conn.execute("DELETE FROM ai_rate_limits")
                conn.commit()
            except (sqlite3.Error, OSError) as exc:
                if conn is not None:
                    try:
                        conn.rollback()
                    except sqlite3.Error:
                        pass
                logger.warning("Failed to clear rate-limit store: %s", type(exc).__name__)
            finally:
                if conn is not None:
                    conn.close()

    def check_and_consume(
        self,
        key: str,
        *,
        limit: int | None = None,
        window_seconds: float | None = None,
    ) -> None:
        effective_limit = get_ai_rate_limit() if limit is None else max(1, limit)
        effective_window = (
            get_ai_rate_window_seconds()
            if window_seconds is None
            else max(1.0, float(window_seconds))
        )
        now = time.time()
        target = self._db_path()

        with self._lock:
            conn = None
            try:
                conn = self._connect(target)
                conn.execute("BEGIN IMMEDIATE")
                self._ensure_schema(conn, target)

                row = conn.execute(
                    "SELECT request_count, reset_at, last_seen_at FROM ai_rate_limits WHERE owner_hash = ?",
                    (key,),
                ).fetchone()

                if row is not None:
                    count = int(row["request_count"])
                    reset_at = float(row["reset_at"])
                    last_seen_at = float(row["last_seen_at"])
                    # Conservative clock-rollback guard: never let time move backward for a bucket
                    effective_now = max(now, last_seen_at)

                    if effective_now >= reset_at:
                        count = 0
                        reset_at = effective_now + effective_window

                    if count >= effective_limit:
                        conn.execute(
                            "UPDATE ai_rate_limits SET last_seen_at = ? WHERE owner_hash = ?",
                            (effective_now, key),
                        )
                        conn.commit()
                        retry_after = max(1, int(math.ceil(reset_at - effective_now)))
                        raise HTTPException(
                            status_code=429,
                            detail="AI request rate limit exceeded. Try again shortly.",
                            headers={"Retry-After": str(retry_after)},
                        )

                    conn.execute(
                        """
                        UPDATE ai_rate_limits
                        SET request_count = ?, reset_at = ?, last_seen_at = ?
                        WHERE owner_hash = ?
                        """,
                        (count + 1, reset_at, effective_now, key),
                    )
                    conn.commit()
                    return

                bucket_count = int(
                    conn.execute("SELECT COUNT(*) AS cnt FROM ai_rate_limits").fetchone()["cnt"]
                )
                if bucket_count >= self._max_buckets:
                    conn.execute(
                        "DELETE FROM ai_rate_limits WHERE reset_at <= ?",
                        (now,),
                    )
                    bucket_count = int(
                        conn.execute("SELECT COUNT(*) AS cnt FROM ai_rate_limits").fetchone()["cnt"]
                    )

                if bucket_count >= self._max_buckets:
                    soonest_row = conn.execute(
                        "SELECT MIN(reset_at) AS min_reset FROM ai_rate_limits"
                    ).fetchone()
                    soonest_reset = float(soonest_row["min_reset"]) if soonest_row and soonest_row["min_reset"] is not None else (now + effective_window)
                    retry_after = max(1, int(math.ceil(soonest_reset - now)))
                    conn.rollback()
                    raise HTTPException(
                        status_code=429,
                        detail="AI rate limiter capacity reached. Try again shortly.",
                        headers={"Retry-After": str(retry_after)},
                    )

                conn.execute(
                    """
                    INSERT INTO ai_rate_limits (owner_hash, request_count, reset_at, last_seen_at)
                    VALUES (?, ?, ?, ?)
                    """,
                    (key, 1, now + effective_window, now),
                )
                conn.commit()
            except HTTPException:
                raise
            except (sqlite3.Error, OSError) as exc:
                if conn is not None:
                    try:
                        conn.rollback()
                    except sqlite3.Error:
                        pass
                logger.warning("AI rate limiter storage unavailable: %s", type(exc).__name__)
                raise HTTPException(
                    status_code=503,
                    detail="AI rate limiter unavailable. Try again shortly.",
                ) from exc
            finally:
                if conn is not None:
                    conn.close()


ai_rate_limiter = SlidingWindowRateLimiter()
