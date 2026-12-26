"""Persistent session metadata, artifact snapshots, and AI conversation storage (Upgrade 05).

Uses Python's built-in SQLite (WAL mode) for structured session metadata and
session-scoped AI conversation history, paired with atomic JSON artifact files
for full workspace restoration without re-running analysis.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import sqlite3
import tempfile
import threading
import time
from pathlib import Path
from typing import Any

from app.models.schemas import AnalysisResult, Node
from app.services.analysis_cache import ANALYZER_VERSION

ARTIFACT_SCHEMA_VERSION = "1.0.0"
_VALID_SESSION_ID_RE = re.compile(r"^[A-Za-z0-9_-]{4,100}$")
_SAFE_TOKEN_RE = re.compile(r"^[A-Za-z0-9_.-]{8,128}$")

MAX_PERSISTED_SESSIONS = max(1, int(os.getenv("MINUSONE_MAX_PERSISTED_SESSIONS", "24")))
SESSION_TTL_SECONDS = max(3600, int(os.getenv("MINUSONE_SESSION_TTL_DAYS", "14")) * 86400)
MAX_STORAGE_BYTES = max(32, int(os.getenv("MINUSONE_MAX_STORAGE_MB", "512"))) * 1024 * 1024
MAX_AI_MESSAGES_PER_SESSION = 12  # 6 Q&A turns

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
    conn.execute("PRAGMA foreign_keys=ON")
    return conn


def init_db(db_path: Path | None = None) -> None:
    with _db_lock:
        with _connect(db_path) as conn:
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
                    artifact_bytes INTEGER NOT NULL DEFAULT 0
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
                """
            )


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


def _atomic_write_json(target_path: Path, payload: dict[str, Any]) -> int:
    """Write JSON atomically via temp file in same directory + os.replace()."""
    target_path.parent.mkdir(parents=True, exist_ok=True)
    serialized = json.dumps(payload, separators=(",", ":"), default=_json_default)
    encoded = serialized.encode("utf-8")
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


def _cleanup_expired_and_enforce_limits(
    conn: sqlite3.Connection,
    now: float,
    *,
    active_session_ids: set[str] | None = None,
) -> None:
    protected = active_session_ids or set()
    # 1. Remove expired sessions
    expired_rows = conn.execute(
        "SELECT session_id, artifact_path FROM sessions WHERE expires_at < ?",
        (now,),
    ).fetchall()
    for row in expired_rows:
        if row["session_id"] in protected:
            continue
        _unlink_quietly(row["artifact_path"])
        conn.execute("DELETE FROM sessions WHERE session_id = ?", (row["session_id"],))

    # 2. Enforce MAX_PERSISTED_SESSIONS and MAX_STORAGE_BYTES (LRU by last_accessed_at)
    all_rows = conn.execute(
        "SELECT session_id, artifact_path, artifact_bytes FROM sessions ORDER BY last_accessed_at ASC"
    ).fetchall()
    total_bytes = sum(int(r["artifact_bytes"] or 0) for r in all_rows)
    count = len(all_rows)
    for row in all_rows:
        if count <= MAX_PERSISTED_SESSIONS and total_bytes <= MAX_STORAGE_BYTES:
            break
        if row["session_id"] in protected:
            continue
        _unlink_quietly(row["artifact_path"])
        conn.execute("DELETE FROM sessions WHERE session_id = ?", (row["session_id"],))
        total_bytes -= int(row["artifact_bytes"] or 0)
        count -= 1


def _unlink_quietly(path_str: str | None) -> None:
    if not path_str:
        return
    try:
        p = Path(path_str)
        if p.is_file():
            p.unlink(missing_ok=True)
    except OSError:
        pass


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
    art_bytes = _atomic_write_json(art_path, artifact_payload)

    summary = analysis_result.summary or {}
    languages = summary.get("languages", [])
    file_count = int(summary.get("file_count", len(sources)) or 0)
    fn_count = int(summary.get("function_count", 0) or 0)

    with _db_lock:
        with _connect(db_path) as conn:
            conn.execute(
                """
                INSERT INTO sessions (
                    session_id, owner_token_hash, repo_name, source_type, source_label,
                    fingerprint, created_at, last_accessed_at, expires_at, status,
                    analyzer_version, schema_version, languages_json, file_count,
                    function_count, artifact_path, artifact_bytes
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
                    artifact_bytes = excluded.artifact_bytes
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
                ),
            )
            _cleanup_expired_and_enforce_limits(conn, now, active_session_ids={sid})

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
    with _db_lock:
        with _connect(db_path) as conn:
            _cleanup_expired_and_enforce_limits(conn, now)
            rows = conn.execute(
                """
                SELECT session_id, repo_name, source_type, source_label, fingerprint,
                       created_at, last_accessed_at, expires_at, status,
                       analyzer_version, schema_version, languages_json,
                       file_count, function_count, artifact_path, artifact_bytes
                FROM sessions
                WHERE owner_token_hash = ?
                ORDER BY last_accessed_at DESC
                """,
                (owner_hash,),
            ).fetchall()

    out: list[dict[str, Any]] = []
    for r in rows:
        art_ok = bool(r["artifact_path"]) and Path(r["artifact_path"]).is_file()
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
    with _db_lock:
        with _connect(db_path) as conn:
            row = conn.execute(
                "SELECT * FROM sessions WHERE session_id = ?",
                (sid,),
            ).fetchone()
            if row is None:
                raise FileNotFoundError("Saved repository session not found.")
            if row["owner_token_hash"] != owner_hash:
                raise PermissionError("You do not have access to this repository session.")
            if float(row["expires_at"]) < now:
                _unlink_quietly(row["artifact_path"])
                conn.execute("DELETE FROM sessions WHERE session_id = ?", (sid,))
                raise FileNotFoundError("Saved repository session has expired.")

            art_path = Path(row["artifact_path"])
            if not art_path.is_file():
                raise ValueError("Repository artifact file is missing on disk.")

            try:
                raw = json.loads(art_path.read_text(encoding="utf-8"))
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
    with _db_lock:
        with _connect(db_path) as conn:
            row = conn.execute(
                "SELECT owner_token_hash, artifact_path FROM sessions WHERE session_id = ?",
                (sid,),
            ).fetchone()
            if row is None:
                return False
            if row["owner_token_hash"] != owner_hash:
                raise PermissionError("You do not have access to delete this session.")
            _unlink_quietly(row["artifact_path"])
            conn.execute("DELETE FROM sessions WHERE session_id = ?", (sid,))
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
        with _connect(db_path) as conn:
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
        with _connect(db_path) as conn:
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
        with _connect(db_path) as conn:
            conn.execute("DELETE FROM ai_conversations WHERE session_id = ?", (sid,))


def get_storage_status() -> dict[str, Any]:
    configured = bool(os.getenv("MINUSONE_DATA_DIR", "").strip())
    return {
        "data_dir": str(DATA_DIR),
        "explicitly_configured": configured,
        "durable_warning": (
            None
            if configured
            else "Using default local storage directory. On ephemeral hosts (such as Render free tier), mount a persistent disk and set MINUSONE_DATA_DIR."
        ),
        "max_persisted_sessions": MAX_PERSISTED_SESSIONS,
        "ttl_days": SESSION_TTL_SECONDS // 86400,
        "max_storage_mb": MAX_STORAGE_BYTES // (1024 * 1024),
    }
