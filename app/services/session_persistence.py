"""Persistent session metadata, artifact snapshots, and AI conversation storage (Upgrade 05).

Uses Python's built-in SQLite (WAL mode) for structured session metadata and
session-scoped AI conversation history, paired with atomic JSON artifact files
for full workspace restoration without re-running analysis.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import logging
import os
import re
import sqlite3
import tempfile
import threading
import time
import uuid
from contextlib import contextmanager
from pathlib import Path
from typing import Any

from app.models.schemas import AnalysisResult, Node
from app.services.analysis_cache import ANALYZER_VERSION

ARTIFACT_SCHEMA_VERSION = "1.0.0"
_VALID_SESSION_ID_RE = re.compile(r"^[A-Za-z0-9_-]{4,100}$")
_SAFE_TOKEN_RE = re.compile(r"^[A-Za-z0-9_.-]{8,128}$")

def _int_env(name: str, default: int, *, minimum: int = 1) -> int:
    raw = os.getenv(name, "").strip()
    if not raw:
        return max(minimum, default)
    try:
        value = int(raw)
    except (TypeError, ValueError):
        return max(minimum, default)
    return max(minimum, value)


MAX_PERSISTED_SESSIONS = _int_env("MINUSONE_MAX_PERSISTED_SESSIONS", 24, minimum=1)
SESSION_TTL_SECONDS = max(3600, _int_env("MINUSONE_SESSION_TTL_DAYS", 14, minimum=1) * 86400)
MAX_STORAGE_BYTES = _int_env("MINUSONE_MAX_STORAGE_MB", 512, minimum=32) * 1024 * 1024
GLOBAL_MAX_PERSISTED_SESSIONS = _int_env(
    "MINUSONE_GLOBAL_MAX_PERSISTED_SESSIONS",
    MAX_PERSISTED_SESSIONS * 4,
    minimum=MAX_PERSISTED_SESSIONS,
)
GLOBAL_MAX_STORAGE_BYTES = (
    _int_env(
        "MINUSONE_GLOBAL_MAX_STORAGE_MB",
        (MAX_STORAGE_BYTES // (1024 * 1024)) * 4,
        minimum=MAX_STORAGE_BYTES // (1024 * 1024),
    )
    * 1024
    * 1024
)
MAX_AI_MESSAGES_PER_SESSION = 12  # 6 Q&A turns
LEASE_TTL_SECONDS = 120.0

_ORPHAN_JSON_RE = re.compile(r"^([A-Za-z0-9_-]{4,100})\.json$")
_ORPHAN_STAGED_RE = re.compile(r"^\.([A-Za-z0-9_-]{4,100})\.[A-Za-z0-9]{6,32}\.staged$")

logger = logging.getLogger(__name__)
_reconciled_dbs: set[str] = set()


class PersistenceCapacityError(ValueError):
    """Raised when per-owner or global persisted storage limits prevent saving."""

_db_lock = threading.RLock()


def _resolve_data_dir() -> Path:
    configured = os.getenv("MINUSONE_DATA_DIR", "").strip()
    if configured:
        base = Path(configured).expanduser().resolve()
    else:
        base = (Path(__file__).resolve().parent.parent.parent / ".minusone_data").resolve()
    try:
        base.mkdir(parents=True, exist_ok=True)
        (base / "artifacts").mkdir(parents=True, exist_ok=True)
        return base
    except OSError:
        fallback = Path(tempfile.gettempdir()) / "minusone_data"
        fallback.mkdir(parents=True, exist_ok=True)
        (fallback / "artifacts").mkdir(parents=True, exist_ok=True)
        return fallback


DATA_DIR = _resolve_data_dir()
DB_PATH = DATA_DIR / "sessions.db"
ARTIFACTS_DIR = DATA_DIR / "artifacts"


def validate_session_id(session_id: str) -> str:
    if not session_id or not _VALID_SESSION_ID_RE.match(session_id):
        raise ValueError("Invalid session identifier.")
    return session_id


def hash_owner_token(raw_token: str | None) -> str:
    """Hash caller ownership token with SHA-256; never store or log raw tokens."""
    token = (raw_token or "").strip()
    if not token or not _SAFE_TOKEN_RE.match(token):
        return ""
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def _safe_artifact_path(session_id: str, data_dir: Path | None = None) -> Path:
    sid = validate_session_id(session_id)
    art_dir = ((data_dir or DATA_DIR) / "artifacts").resolve()
    art_dir.mkdir(parents=True, exist_ok=True)
    candidate = (art_dir / f"{sid}.json").resolve()
    if not candidate.is_relative_to(art_dir):
        raise ValueError("Unsafe artifact path.")
    return candidate


def _connect(db_path: Path | None = None) -> sqlite3.Connection:
    target = db_path or DB_PATH
    target.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(target), timeout=10.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA busy_timeout=10000")
    conn.execute("PRAGMA foreign_keys=ON")
    return conn


@contextmanager
def _transaction(db_path: Path | None = None, *, immediate: bool = False):
    conn = _connect(db_path)
    try:
        if immediate:
            conn.execute("BEGIN IMMEDIATE")
        yield conn
        conn.commit()
    except Exception:
        try:
            conn.rollback()
        except sqlite3.Error:
            pass
        raise
    finally:
        conn.close()


def init_db(db_path: Path | None = None) -> None:
    with _db_lock:
        with _transaction(db_path, immediate=True) as conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS sessions (
                    session_id TEXT PRIMARY KEY,
                    owner_token_hash TEXT NOT NULL,
                    repo_name TEXT NOT NULL,
                    source_type TEXT NOT NULL DEFAULT 'zip',
                    source_label TEXT NOT NULL DEFAULT '',
                    fingerprint TEXT NOT NULL DEFAULT '',
                    created_at REAL NOT NULL,
                    last_accessed_at REAL NOT NULL,
                    expires_at REAL NOT NULL,
                    status TEXT NOT NULL DEFAULT 'COMPLETE',
                    analyzer_version TEXT NOT NULL,
                    schema_version TEXT NOT NULL,
                    languages_json TEXT NOT NULL DEFAULT '[]',
                    file_count INTEGER NOT NULL DEFAULT 0,
                    function_count INTEGER NOT NULL DEFAULT 0,
                    artifact_path TEXT NOT NULL DEFAULT '',
                    artifact_bytes INTEGER NOT NULL DEFAULT 0,
                    staged_artifact_path TEXT NOT NULL DEFAULT '',
                    staged_sha256 TEXT NOT NULL DEFAULT ''
                );
                CREATE INDEX IF NOT EXISTS idx_sessions_owner_access
                    ON sessions (owner_token_hash, last_accessed_at DESC);

                CREATE TABLE IF NOT EXISTS ai_conversations (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    session_id TEXT NOT NULL,
                    role TEXT NOT NULL,
                    content TEXT NOT NULL,
                    created_at REAL NOT NULL,
                    FOREIGN KEY (session_id) REFERENCES sessions(session_id) ON DELETE CASCADE
                );
                CREATE INDEX IF NOT EXISTS idx_ai_conv_session
                    ON ai_conversations (session_id, id ASC);

                CREATE TABLE IF NOT EXISTS artifact_leases (
                    lease_path TEXT PRIMARY KEY,
                    session_id TEXT NOT NULL,
                    pid INTEGER NOT NULL,
                    acquired_at REAL NOT NULL,
                    expires_at REAL NOT NULL
                );
                """
            )
            cols = {
                r["name"]
                for r in conn.execute("PRAGMA table_info(sessions)").fetchall()
            }
            if "staged_artifact_path" not in cols:
                conn.execute(
                    "ALTER TABLE sessions ADD COLUMN staged_artifact_path TEXT NOT NULL DEFAULT ''"
                )
            if "staged_sha256" not in cols:
                conn.execute(
                    "ALTER TABLE sessions ADD COLUMN staged_sha256 TEXT NOT NULL DEFAULT ''"
                )

            db_key = str((db_path or DB_PATH).resolve())
            if db_key not in _reconciled_dbs:
                art_dir = (
                    (db_path.parent / "artifacts").resolve()
                    if db_path is not None
                    else ARTIFACTS_DIR.resolve()
                )
                _reconcile_artifacts_in_tx(conn, art_dir, time.time())
                _reconciled_dbs.add(db_key)


def _json_default(obj: Any) -> Any:
    if hasattr(obj, "model_dump"):
        return obj.model_dump(mode="json")
    return str(obj)


def _restore_insights_bundle(
    raw_insights: Any,
    analysis_result: AnalysisResult,
) -> dict[str, Any]:
    """Rehydrate serialized Node objects in impact_index, with fallback for legacy artifacts."""
    if not isinstance(raw_insights, dict):
        return {}
    insights = dict(raw_insights)
    impact_index = insights.get("impact_index")
    if not isinstance(impact_index, dict):
        return insights

    rebuilt = dict(impact_index)
    raw_nodes = rebuilt.get("all_nodes")
    restored_nodes: dict[str, Node] = {}
    needs_rebuild = not isinstance(raw_nodes, dict)

    if isinstance(raw_nodes, dict):
        for nid, val in raw_nodes.items():
            if isinstance(val, Node):
                restored_nodes[nid] = val
            elif isinstance(val, dict):
                try:
                    restored_nodes[nid] = Node.model_validate(val)
                except Exception:
                    needs_rebuild = True
                    break
            else:
                # Legacy artifacts serialized Pydantic Node objects with default=str
                needs_rebuild = True
                break

    if needs_rebuild:
        restored_nodes = {
            **{n.id: n for n in analysis_result.knowledge_graph.nodes},
            **{n.id: n for n in analysis_result.dependency_graph.nodes},
        }

    rebuilt["all_nodes"] = restored_nodes
    insights["impact_index"] = rebuilt
    return insights


def _serialize_artifact(payload: dict[str, Any]) -> bytes:
    serialized = json.dumps(payload, separators=(",", ":"), default=_json_default)
    return serialized.encode("utf-8")


def _atomic_write_bytes(target_path: Path, encoded: bytes) -> int:
    """Write bytes atomically via temp file in same directory + os.replace()."""
    target_path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(
        dir=str(target_path.parent),
        prefix=f".{target_path.stem}.",
        suffix=".tmp",
    )
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(encoded)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp_name, target_path)
    except Exception:
        try:
            os.unlink(tmp_name)
        except OSError:
            pass
        raise
    return len(encoded)


def _atomic_write_json(target_path: Path, payload: dict[str, Any]) -> int:
    """Write JSON atomically via temp file in same directory + os.replace()."""
    return _atomic_write_bytes(target_path, _serialize_artifact(payload))


def _get_active_session_ids() -> set[str]:
    """Return session IDs currently active in memory so LRU eviction never drops them."""
    try:
        from app import store

        with store._lock:
            return set(store.sessions.keys())
    except Exception:
        return set()


def _cleanup_expired_sessions(
    conn: sqlite3.Connection,
    now: float,
    *,
    active_session_ids: set[str] | None = None,
) -> list[str]:
    """Delete expired session rows inside the transaction and return artifact paths
    to unlink ONLY after the SQLite transaction commits.
    """
    protected = active_session_ids or set()
    expired_rows = conn.execute(
        "SELECT session_id, artifact_path, staged_artifact_path FROM sessions WHERE expires_at < ?",
        (now,),
    ).fetchall()
    paths_to_unlink: list[str] = []
    for row in expired_rows:
        if row["session_id"] in protected:
            continue
        conn.execute("DELETE FROM sessions WHERE session_id = ?", (row["session_id"],))
        if row["artifact_path"]:
            paths_to_unlink.append(row["artifact_path"])
        if row["staged_artifact_path"]:
            paths_to_unlink.append(row["staged_artifact_path"])
    return paths_to_unlink


def _stage_artifact_bytes(art_path: Path, encoded: bytes) -> tuple[Path, str]:
    """Write encoded artifact bytes to a durable staged file in the same directory."""
    art_path.parent.mkdir(parents=True, exist_ok=True)
    staged_name = f".{art_path.stem}.{uuid.uuid4().hex[:12]}.staged"
    staged_path = art_path.parent / staged_name
    fd = os.open(str(staged_path), os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(encoded)
            f.flush()
            os.fsync(f.fileno())
    except Exception:
        _unlink_quietly(str(staged_path))
        raise
    digest = hashlib.sha256(encoded).hexdigest()
    return staged_path, digest


def _recover_pending_artifact(conn: sqlite3.Connection, row: sqlite3.Row) -> bool:
    """Recover a pending staged artifact write after a crash between DB commit and promotion.

    Returns True if the artifact is consistent (recovered or already promoted),
    False if recovery failed closed (preserving evidence on disk).
    """
    staged_raw = (row["staged_artifact_path"] or "").strip()
    staged_sha = (row["staged_sha256"] or "").strip()
    if not staged_raw:
        return True

    try:
        sid = validate_session_id(row["session_id"])
    except ValueError:
        return False

    owner_hash = (row["owner_token_hash"] or "").strip()
    if len(owner_hash) != 64:
        return False

    art_path = Path(row["artifact_path"]).resolve()
    art_dir = art_path.parent.resolve()
    if art_path.name != f"{sid}.json":
        return False

    staged_path = Path(staged_raw).resolve()
    if (
        not staged_path.is_relative_to(art_dir)
        or not staged_path.name.startswith(f".{sid}.")
        or not staged_path.name.endswith(".staged")
    ):
        return False

    expected_bytes = int(row["artifact_bytes"] or 0)

    if not staged_path.is_file():
        # Check whether promotion already completed right before crash
        if art_path.is_file() and staged_sha:
            try:
                existing_data = art_path.read_bytes()
                if (
                    len(existing_data) == expected_bytes
                    and hmac.compare_digest(hashlib.sha256(existing_data).hexdigest(), staged_sha)
                ):
                    conn.execute(
                        "UPDATE sessions SET staged_artifact_path = '', staged_sha256 = '' WHERE session_id = ?",
                        (sid,),
                    )
                    return True
            except OSError:
                return False
        # Missing staged file and target does not match committed hash: fail closed, preserve evidence
        return False

    # Validate staged file integrity, size, SHA-256, and JSON schema before promoting
    try:
        data = staged_path.read_bytes()
    except OSError:
        return False

    if not staged_sha or len(data) != expected_bytes:
        return False
    if not hmac.compare_digest(hashlib.sha256(data).hexdigest(), staged_sha):
        return False

    try:
        parsed = json.loads(data.decode("utf-8"))
    except Exception:
        return False

    if (
        not isinstance(parsed, dict)
        or parsed.get("schema_version") != ARTIFACT_SCHEMA_VERSION
        or parsed.get("session_id") != sid
        or "analysis_result" not in parsed
    ):
        return False

    os.replace(staged_path, art_path)
    conn.execute(
        "UPDATE sessions SET staged_artifact_path = '', staged_sha256 = '' WHERE session_id = ?",
        (sid,),
    )
    return True


def _artifacts_dir_bytes(art_dir: Path) -> int:
    """Measure actual physical bytes occupied by all files in `art_dir`."""
    if not art_dir.is_dir():
        return 0
    total = 0
    try:
        with os.scandir(art_dir) as it:
            for entry in it:
                try:
                    if entry.is_file(follow_symlinks=False):
                        total += entry.stat(follow_symlinks=False).st_size
                except OSError as exc:
                    logger.warning("Failed to stat artifact entry %s: %s", entry.name, type(exc).__name__)
                    raise PersistenceCapacityError(
                        "Unable to verify physical artifact storage usage."
                    ) from exc
    except OSError as exc:
        logger.warning("Failed to scan artifacts directory: %s", type(exc).__name__)
        raise PersistenceCapacityError("Unable to verify physical artifact storage usage.") from exc
    return total


def _reconcile_artifacts_in_tx(
    conn: sqlite3.Connection,
    art_dir: Path,
    now: float,
) -> dict[str, int]:
    """Reconcile `art_dir` against committed SQLite rows and active multi-process leases."""
    if not art_dir.is_dir():
        return {"removed": 0, "preserved_ambiguous": 0, "failed": 0, "physical_bytes": 0}

    resolved_dir = art_dir.resolve()
    conn.execute("DELETE FROM artifact_leases WHERE expires_at < ?", (now,))

    referenced: set[Path] = set()
    for row in conn.execute(
        "SELECT artifact_path, staged_artifact_path FROM sessions"
    ).fetchall():
        for col in ("artifact_path", "staged_artifact_path"):
            raw = (row[col] or "").strip()
            if raw:
                try:
                    p = Path(raw).resolve()
                    if p.is_relative_to(resolved_dir):
                        referenced.add(p)
                except OSError:
                    pass

    for row in conn.execute(
        "SELECT lease_path FROM artifact_leases WHERE expires_at >= ?",
        (now,),
    ).fetchall():
        raw = (row["lease_path"] or "").strip()
        if raw:
            try:
                p = Path(raw).resolve()
                if p.is_relative_to(resolved_dir):
                    referenced.add(p)
            except OSError:
                pass

    removed = 0
    preserved_ambiguous = 0
    failed = 0
    physical_bytes = 0

    with os.scandir(resolved_dir) as it:
        entries = list(it)

    for entry in entries:
        try:
            if not entry.is_file(follow_symlinks=False):
                preserved_ambiguous += 1
                continue
            resolved = Path(entry.path).resolve()
            if not resolved.is_relative_to(resolved_dir):
                preserved_ambiguous += 1
                continue
            size = entry.stat(follow_symlinks=False).st_size
        except OSError as exc:
            logger.warning("Skipping unreadable artifact entry %s: %s", entry.name, type(exc).__name__)
            preserved_ambiguous += 1
            continue

        if resolved in referenced:
            physical_bytes += size
            continue

        is_orphan = bool(
            _ORPHAN_JSON_RE.match(entry.name) or _ORPHAN_STAGED_RE.match(entry.name)
        )
        if not is_orphan:
            preserved_ambiguous += 1
            physical_bytes += size
            continue

        if _unlink_quietly(str(resolved)):
            removed += 1
        else:
            failed += 1
            physical_bytes += size

    if removed or failed or preserved_ambiguous:
        logger.info(
            "Artifact reconciliation complete: removed=%d failed=%d preserved_ambiguous=%d physical_bytes=%d",
            removed,
            failed,
            preserved_ambiguous,
            physical_bytes,
        )

    return {
        "removed": removed,
        "preserved_ambiguous": preserved_ambiguous,
        "failed": failed,
        "physical_bytes": physical_bytes,
    }


def reconcile_artifacts(
    *,
    data_dir: Path | None = None,
    db_path: Path | None = None,
) -> dict[str, int]:
    """Public entry point for safe startup/periodic artifact reconciliation."""
    art_dir = (
        ((data_dir or DATA_DIR) / "artifacts").resolve()
        if data_dir is not None or db_path is None
        else (db_path.parent / "artifacts").resolve()
    )
    init_db(db_path)
    with _db_lock:
        with _transaction(db_path, immediate=True) as conn:
            return _reconcile_artifacts_in_tx(conn, art_dir, time.time())


def _plan_owner_evictions_and_check_capacity(
    conn: sqlite3.Connection,
    *,
    owner_hash: str,
    incoming_session_id: str,
    incoming_bytes: int,
    protected: set[str],
    art_dir: Path,
    now: float,
) -> list[tuple[str, str]]:
    """Enforce per-owner quotas (evicting only same-owner non-protected rows)
    and verify global hard limits against ACTUAL physical disk usage in `art_dir`.
    """
    existing = conn.execute(
        "SELECT owner_token_hash FROM sessions WHERE session_id = ?",
        (incoming_session_id,),
    ).fetchone()
    if existing is not None and not hmac.compare_digest(existing["owner_token_hash"], owner_hash):
        raise ValueError("Session identifier is already bound to another owner.")

    owner_rows = conn.execute(
        """
        SELECT session_id, artifact_path, artifact_bytes
        FROM sessions
        WHERE owner_token_hash = ? AND session_id != ?
        ORDER BY last_accessed_at ASC
        """,
        (owner_hash, incoming_session_id),
    ).fetchall()

    owner_count = len(owner_rows) + 1
    owner_bytes = sum(int(r["artifact_bytes"] or 0) for r in owner_rows) + incoming_bytes

    evict_ids: set[str] = set()
    evictions: list[tuple[str, str]] = []

    for row in owner_rows:
        if owner_count <= MAX_PERSISTED_SESSIONS and owner_bytes <= MAX_STORAGE_BYTES:
            break
        if row["session_id"] in protected:
            continue
        evict_ids.add(row["session_id"])
        evictions.append((row["session_id"], row["artifact_path"]))
        owner_count -= 1
        owner_bytes -= int(row["artifact_bytes"] or 0)

    if owner_count > MAX_PERSISTED_SESSIONS or owner_bytes > MAX_STORAGE_BYTES:
        raise PersistenceCapacityError(
            "Per-owner persisted storage capacity reached. Delete old sessions before saving."
        )

    global_row = conn.execute(
        """
        SELECT COUNT(*) AS cnt
        FROM sessions
        WHERE session_id != ?
        """,
        (incoming_session_id,),
    ).fetchone()
    evicted_bytes = sum(
        int(r["artifact_bytes"] or 0) for r in owner_rows if r["session_id"] in evict_ids
    )
    global_count = int(global_row["cnt"] or 0) - len(evict_ids) + 1

    # Measure actual physical disk usage in artifacts/ (includes staged, orphaned, and failed-unlink files)
    physical_bytes = _artifacts_dir_bytes(art_dir)
    if (
        physical_bytes - evicted_bytes + incoming_bytes > GLOBAL_MAX_STORAGE_BYTES
        or physical_bytes >= int(GLOBAL_MAX_STORAGE_BYTES * 0.85)
    ):
        _reconcile_artifacts_in_tx(conn, art_dir, now)
        physical_bytes = _artifacts_dir_bytes(art_dir)

    projected_physical = physical_bytes - evicted_bytes + incoming_bytes

    # If global hard limit is tight, allow additional same-owner non-protected evictions,
    # but NEVER evict another owner's persisted session.
    if global_count > GLOBAL_MAX_PERSISTED_SESSIONS or projected_physical > GLOBAL_MAX_STORAGE_BYTES:
        for row in owner_rows:
            if global_count <= GLOBAL_MAX_PERSISTED_SESSIONS and projected_physical <= GLOBAL_MAX_STORAGE_BYTES:
                break
            if row["session_id"] in evict_ids or row["session_id"] in protected:
                continue
            evict_ids.add(row["session_id"])
            evictions.append((row["session_id"], row["artifact_path"]))
            global_count -= 1
            projected_physical -= int(row["artifact_bytes"] or 0)

    if global_count > GLOBAL_MAX_PERSISTED_SESSIONS or projected_physical > GLOBAL_MAX_STORAGE_BYTES:
        raise PersistenceCapacityError(
            "Global persisted storage capacity reached. Delete old sessions or try again later."
        )

    return evictions


def _unlink_quietly(path_str: str | None) -> bool:
    if not path_str:
        return True
    try:
        p = Path(path_str)
        if p.is_file():
            p.unlink(missing_ok=True)
        return True
    except OSError as exc:
        logger.warning(
            "Failed to remove artifact file %s: %s",
            Path(path_str).name,
            exc.strerror or type(exc).__name__,
        )
        return False


def save_persisted_session(
    *,
    session_id: str,
    owner_token: str | None,
    repo_name: str,
    source_type: str,
    source_label: str,
    fingerprint: str,
    analysis_result: AnalysisResult,
    sources: dict[str, str],
    file_index: list[dict[str, Any]],
    workflows: dict[str, Any] | None = None,
    dataflow: dict[str, Any] | None = None,
    insights: dict[str, Any] | None = None,
    simplification: dict[str, Any] | None = None,
    status: str = "COMPLETE",
    data_dir: Path | None = None,
    db_path: Path | None = None,
) -> dict[str, Any]:
    """Persist session metadata and atomic workspace artifact snapshot."""
    sid = validate_session_id(session_id)
    owner_hash = hash_owner_token(owner_token)
    if not owner_hash:
        raise ValueError("Missing or invalid client ownership token.")

    init_db(db_path)
    now = time.time()
    expires_at = now + SESSION_TTL_SECONDS
    art_path = _safe_artifact_path(sid, data_dir=data_dir)

    artifact_payload = {
        "schema_version": ARTIFACT_SCHEMA_VERSION,
        "analyzer_version": ANALYZER_VERSION,
        "session_id": sid,
        "analysis_result": analysis_result.model_dump(mode="json"),
        "sources": sources,
        "file_index": file_index,
        "workflows": workflows or {},
        "dataflow": dataflow or {},
        "insights": insights or {},
        "simplification": simplification or {},
    }
    encoded = _serialize_artifact(artifact_payload)
    del artifact_payload
    art_bytes = len(encoded)

    summary = analysis_result.summary or {}
    languages = summary.get("languages", [])
    file_count = int(summary.get("file_count", len(sources)) or 0)
    fn_count = int(summary.get("function_count", 0) or 0)

    protected = {sid} | _get_active_session_ids()
    evictions: list[tuple[str, str]] = []
    expired_paths: list[str] = []
    staged_path: Path | None = None

    with _db_lock:
        try:
            with _transaction(db_path, immediate=True) as conn:
                expired_paths = _cleanup_expired_sessions(
                    conn, now, active_session_ids=protected
                )
                evictions = _plan_owner_evictions_and_check_capacity(
                    conn,
                    owner_hash=owner_hash,
                    incoming_session_id=sid,
                    incoming_bytes=art_bytes,
                    protected=protected,
                    art_dir=art_path.parent,
                    now=now,
                )
                for evict_sid, _ in evictions:
                    conn.execute("DELETE FROM sessions WHERE session_id = ?", (evict_sid,))

                staged_path, staged_sha256 = _stage_artifact_bytes(art_path, encoded)
                del encoded
                conn.execute(
                    """
                    INSERT OR REPLACE INTO artifact_leases (lease_path, session_id, pid, acquired_at, expires_at)
                    VALUES (?, ?, ?, ?, ?)
                    """,
                    (str(staged_path), sid, os.getpid(), now, now + LEASE_TTL_SECONDS),
                )

                conn.execute(
                    """
                    INSERT INTO sessions (
                        session_id, owner_token_hash, repo_name, source_type, source_label,
                        fingerprint, created_at, last_accessed_at, expires_at, status,
                        analyzer_version, schema_version, languages_json, file_count,
                        function_count, artifact_path, artifact_bytes,
                        staged_artifact_path, staged_sha256
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(session_id) DO UPDATE SET
                        repo_name = excluded.repo_name,
                        source_type = excluded.source_type,
                        source_label = excluded.source_label,
                        fingerprint = excluded.fingerprint,
                        last_accessed_at = excluded.last_accessed_at,
                        expires_at = excluded.expires_at,
                        status = excluded.status,
                        analyzer_version = excluded.analyzer_version,
                        schema_version = excluded.schema_version,
                        languages_json = excluded.languages_json,
                        file_count = excluded.file_count,
                        function_count = excluded.function_count,
                        artifact_path = excluded.artifact_path,
                        artifact_bytes = excluded.artifact_bytes,
                        staged_artifact_path = excluded.staged_artifact_path,
                        staged_sha256 = excluded.staged_sha256
                    """,
                    (
                        sid,
                        owner_hash,
                        repo_name[:180],
                        source_type[:32],
                        source_label[:260],
                        fingerprint[:128],
                        now,
                        now,
                        expires_at,
                        status,
                        ANALYZER_VERSION,
                        ARTIFACT_SCHEMA_VERSION,
                        json.dumps(languages),
                        file_count,
                        fn_count,
                        str(art_path),
                        art_bytes,
                        str(staged_path),
                        staged_sha256,
                    ),
                )
        except Exception:
            if staged_path is not None:
                _unlink_quietly(str(staged_path))
            raise

        # Transaction committed: atomically promote staged artifact to target path
        os.replace(staged_path, art_path)
        with _transaction(db_path, immediate=True) as conn:
            conn.execute(
                """
                UPDATE sessions
                SET staged_artifact_path = '', staged_sha256 = ''
                WHERE session_id = ? AND staged_artifact_path = ?
                """,
                (sid, str(staged_path)),
            )
            conn.execute(
                "DELETE FROM artifact_leases WHERE lease_path = ?",
                (str(staged_path),),
            )

    for exp_path in expired_paths:
        _unlink_quietly(exp_path)
    for _, evict_path in evictions:
        _unlink_quietly(evict_path)

    return {
        "session_id": sid,
        "repo_name": repo_name,
        "status": status,
        "artifact_bytes": art_bytes,
    }


def list_persisted_sessions(
    owner_token: str | None,
    *,
    db_path: Path | None = None,
) -> list[dict[str, Any]]:
    """List non-expired persisted sessions belonging strictly to `owner_token`."""
    owner_hash = hash_owner_token(owner_token)
    if not owner_hash:
        return []
    init_db(db_path)
    now = time.time()
    expired_paths: list[str] = []
    recovery_ok: dict[str, bool] = {}
    with _db_lock:
        with _transaction(db_path, immediate=True) as conn:
            expired_paths = _cleanup_expired_sessions(conn, now)
            rows = conn.execute(
                """
                SELECT session_id, owner_token_hash, repo_name, source_type, source_label,
                       fingerprint, created_at, last_accessed_at, expires_at, status,
                       analyzer_version, schema_version, languages_json,
                       file_count, function_count, artifact_path, artifact_bytes,
                       staged_artifact_path, staged_sha256
                FROM sessions
                WHERE owner_token_hash = ?
                ORDER BY last_accessed_at DESC
                """,
                (owner_hash,),
            ).fetchall()
            for r in rows:
                if r["staged_artifact_path"]:
                    recovery_ok[r["session_id"]] = _recover_pending_artifact(conn, r)

    for exp_path in expired_paths:
        _unlink_quietly(exp_path)

    out: list[dict[str, Any]] = []
    for r in rows:
        recovered = recovery_ok.get(r["session_id"], True)
        art_ok = recovered and bool(r["artifact_path"]) and Path(r["artifact_path"]).is_file()
        out.append({
            "session_id": r["session_id"],
            "repo_name": r["repo_name"],
            "source_type": r["source_type"],
            "source_label": r["source_label"],
            "fingerprint": r["fingerprint"],
            "created_at": r["created_at"],
            "last_accessed_at": r["last_accessed_at"],
            "expires_at": r["expires_at"],
            "status": r["status"] if art_ok else "INCOMPLETE",
            "analyzer_version": r["analyzer_version"],
            "schema_version": r["schema_version"],
            "languages": json.loads(r["languages_json"] or "[]"),
            "file_count": r["file_count"],
            "function_count": r["function_count"],
            "artifact_bytes": r["artifact_bytes"],
            "restorable": art_ok and r["schema_version"] == ARTIFACT_SCHEMA_VERSION,
        })
    return out


def load_persisted_session(
    session_id: str,
    owner_token: str | None,
    *,
    db_path: Path | None = None,
) -> dict[str, Any]:
    """Validate ownership, schema, and artifact integrity and return restored bundle.

    Raises PermissionError if caller does not own the session, FileNotFoundError
    if missing/expired, and ValueError if corrupted or schema-incompatible.
    """
    sid = validate_session_id(session_id)
    owner_hash = hash_owner_token(owner_token)
    if not owner_hash:
        raise PermissionError("Missing or invalid client ownership token.")

    init_db(db_path)
    now = time.time()
    expired_to_unlink: list[str] = []
    with _db_lock:
        with _transaction(db_path, immediate=True) as conn:
            row = conn.execute(
                "SELECT * FROM sessions WHERE session_id = ?",
                (sid,),
            ).fetchone()
            if row is None:
                raise FileNotFoundError("Saved repository session not found.")
            if not hmac.compare_digest(row["owner_token_hash"], owner_hash):
                raise PermissionError("You do not have access to this repository session.")
            if float(row["expires_at"]) < now:
                conn.execute("DELETE FROM sessions WHERE session_id = ?", (sid,))
                if row["artifact_path"]:
                    expired_to_unlink.append(row["artifact_path"])
                if row["staged_artifact_path"]:
                    expired_to_unlink.append(row["staged_artifact_path"])
                row = None
            else:
                if row["staged_artifact_path"] and not _recover_pending_artifact(conn, row):
                    raise ValueError("Repository artifact recovery failed; staged artifact is missing or corrupted.")

                art_path = Path(row["artifact_path"])
                if not art_path.is_file():
                    raise ValueError("Repository artifact file is missing on disk.")

                try:
                    with art_path.open("rb") as f:
                        raw = json.load(f)
                except Exception as exc:
                    raise ValueError(f"Repository artifact is corrupted: {exc}") from exc

                if not isinstance(raw, dict) or raw.get("schema_version") != ARTIFACT_SCHEMA_VERSION:
                    raise ValueError("Incompatible artifact schema version; please re-analyze repository.")
                if "analysis_result" not in raw:
                    raise ValueError("Artifact missing analysis_result.")

                analysis_result = AnalysisResult.model_validate(raw["analysis_result"])
                conn.execute(
                    "UPDATE sessions SET last_accessed_at = ?, expires_at = ? WHERE session_id = ?",
                    (now, now + SESSION_TTL_SECONDS, sid),
                )

    for exp_path in expired_to_unlink:
        _unlink_quietly(exp_path)

    if row is None:
        raise FileNotFoundError("Saved repository session has expired.")

    return {
        "session_id": sid,
        "repo_name": row["repo_name"],
        "source_type": row["source_type"],
        "source_label": row["source_label"],
        "status": row["status"],
        "analysis_result": analysis_result,
        "sources": raw.get("sources") or {},
        "file_index": raw.get("file_index") or [],
        "workflows": raw.get("workflows") or {},
        "dataflow": raw.get("dataflow") or {},
        "insights": _restore_insights_bundle(raw.get("insights"), analysis_result),
        "simplification": raw.get("simplification") or {},
    }


def delete_persisted_session(
    session_id: str,
    owner_token: str | None,
    *,
    db_path: Path | None = None,
) -> bool:
    """Delete a persisted session, its artifact file, and cascading AI history."""
    sid = validate_session_id(session_id)
    owner_hash = hash_owner_token(owner_token)
    if not owner_hash:
        raise PermissionError("Missing or invalid client ownership token.")

    init_db(db_path)
    paths_to_unlink: list[str] = []
    with _db_lock:
        with _transaction(db_path, immediate=True) as conn:
            row = conn.execute(
                "SELECT owner_token_hash, artifact_path, staged_artifact_path FROM sessions WHERE session_id = ?",
                (sid,),
            ).fetchone()
            if row is None:
                return False
            if not hmac.compare_digest(row["owner_token_hash"], owner_hash):
                raise PermissionError("You do not have access to delete this session.")
            conn.execute("DELETE FROM sessions WHERE session_id = ?", (sid,))
            if row["artifact_path"]:
                paths_to_unlink.append(row["artifact_path"])
            if row["staged_artifact_path"]:
                paths_to_unlink.append(row["staged_artifact_path"])

    for p in paths_to_unlink:
        _unlink_quietly(p)
    return True


# ── AI Conversation Persistence ──────────────────────────────────────────────

def save_ai_turn(
    session_id: str,
    question: str,
    answer: str,
    *,
    db_path: Path | None = None,
) -> None:
    try:
        sid = validate_session_id(session_id)
    except ValueError:
        return
    init_db(db_path)
    now = time.time()
    with _db_lock:
        with _transaction(db_path, immediate=True) as conn:
            exists = conn.execute(
                "SELECT 1 FROM sessions WHERE session_id = ?",
                (sid,),
            ).fetchone()
            if not exists:
                return
            conn.execute(
                "INSERT INTO ai_conversations (session_id, role, content, created_at) VALUES (?, ?, ?, ?)",
                (sid, "user", question[:1500], now),
            )
            conn.execute(
                "INSERT INTO ai_conversations (session_id, role, content, created_at) VALUES (?, ?, ?, ?)",
                (sid, "assistant", answer[:2500], now + 0.001),
            )
            rows = conn.execute(
                "SELECT id FROM ai_conversations WHERE session_id = ? ORDER BY id DESC LIMIT -1 OFFSET ?",
                (sid, MAX_AI_MESSAGES_PER_SESSION),
            ).fetchall()
            if rows:
                ids = [(r["id"],) for r in rows]
                conn.executemany("DELETE FROM ai_conversations WHERE id = ?", ids)


def load_ai_history(session_id: str, *, db_path: Path | None = None) -> list[dict[str, str]]:
    try:
        sid = validate_session_id(session_id)
    except ValueError:
        return []
    init_db(db_path)
    with _db_lock:
        with _transaction(db_path, immediate=False) as conn:
            rows = conn.execute(
                "SELECT role, content FROM ai_conversations WHERE session_id = ? ORDER BY id ASC",
                (sid,),
            ).fetchall()
    return [{"role": r["role"], "content": r["content"]} for r in rows]


def clear_persisted_ai_history(session_id: str, *, db_path: Path | None = None) -> None:
    try:
        sid = validate_session_id(session_id)
    except ValueError:
        return
    init_db(db_path)
    with _db_lock:
        with _transaction(db_path, immediate=True) as conn:
            conn.execute("DELETE FROM ai_conversations WHERE session_id = ?", (sid,))


def get_storage_status(
    owner_token: str | None = None,
    *,
    db_path: Path | None = None,
) -> dict[str, Any]:
    token_hash = hash_owner_token(owner_token)
    owner_sessions = 0
    owner_storage_bytes = 0

    if token_hash:
        init_db(db_path)
        now = time.time()
        expired_paths: list[str] = []
        with _db_lock:
            with _transaction(db_path, immediate=True) as conn:
                expired_paths = _cleanup_expired_sessions(conn, now)
                row = conn.execute(
                    """
                    SELECT
                        COUNT(*) AS session_count,
                        COALESCE(SUM(artifact_bytes), 0) AS total_bytes
                    FROM sessions
                    WHERE owner_token_hash = ? AND expires_at > ?
                    """,
                    (token_hash, now),
                ).fetchone()
                if row is not None:
                    owner_sessions = int(row["session_count"] or 0)
                    owner_storage_bytes = int(row["total_bytes"] or 0)
        for exp_path in expired_paths:
            _unlink_quietly(exp_path)

    return {
        "owner_sessions": owner_sessions,
        "owner_storage_bytes": owner_storage_bytes,
        "max_persisted_sessions": MAX_PERSISTED_SESSIONS,
        "ttl_days": SESSION_TTL_SECONDS // 86400,
        "max_storage_mb": MAX_STORAGE_BYTES // (1024 * 1024),
    }
