"""Repository file access endpoints.

  GET /api/analysis/{session_id}/files         – full file index (viewer)
  GET /api/analysis/{session_id}/source?path=  – one file's text content

Paths are validated by exact membership in the session's stored source index,
which inherently prevents directory traversal: only files extracted from the
uploaded repository can ever be returned.
"""

import re
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query

from app import source_store, store
from app.services.analyzer import EXT_LANGUAGE
from app.services.session_auth import require_client_token, verify_session_ownership

router = APIRouter()

MAX_PATH_CHARS = 1024
_FORBIDDEN_CHARS = re.compile(r"[\x00-\x1f]")
_CODE_LANGS = {"python", "javascript", "jsx", "typescript", "tsx", "java", "c", "cpp"}


def _normalize_path(path: str) -> str:
    path = (path or "").strip().replace("\\", "/")
    if not path or len(path) > MAX_PATH_CHARS:
        raise HTTPException(status_code=400, detail="Invalid file path.")
    if _FORBIDDEN_CHARS.search(path):
        raise HTTPException(status_code=400, detail="Invalid file path.")
    if path.startswith("/") or re.match(r"^[A-Za-z]:", path):
        raise HTTPException(status_code=400, detail="Absolute paths are not allowed.")
    parts = path.split("/")
    if any(part in ("", ".", "..") for part in parts):
        raise HTTPException(status_code=400, detail="Invalid file path.")
    return path


def _require_analysis(session_id: str) -> None:
    if store.get_session(session_id) is None:
        raise HTTPException(status_code=404, detail="Session not found or expired.")


@router.get("/analysis/{session_id}/files")
def list_files(
    session_id: str,
    client_token: str = Depends(require_client_token),
) -> dict[str, Any]:
    verify_session_ownership(session_id, client_token)
    _require_analysis(session_id)

    index = source_store.get_file_index(session_id)
    if index is None:
        # Session sources expired or unavailable – fall back to the
        # dependency-graph file nodes so the UI still works.
        result = store.get_session(session_id)
        index = [
            {
                "path": n.id,
                "name": n.label,
                "dir": n.id.rsplit("/", 1)[0] if "/" in n.id else "",
                "ext": "." + n.id.rsplit(".", 1)[-1] if "." in n.id else "",
                "size": 0,
                "language": "text",
                "is_code": True,
                "is_entry_point": bool(n.metadata.get("is_entry_point")),
                "layer": n.metadata.get("layer"),
            }
            for n in result.dependency_graph.nodes
            if n.type == "file"
        ]

    return {"files": index}


@router.get("/analysis/{session_id}/source")
def get_source(
    session_id: str,
    path: str = Query(min_length=1, max_length=MAX_PATH_CHARS),
    client_token: str = Depends(require_client_token),
) -> dict[str, Any]:
    verify_session_ownership(session_id, client_token)
    _require_analysis(session_id)

    normalized = _normalize_path(path)
    content = source_store.get_source(session_id, normalized)
    if content is None:
        raise HTTPException(status_code=404, detail="Source not available for this file.")

    name = normalized.rsplit("/", 1)[-1]
    ext = ("." + name.rsplit(".", 1)[-1].lower()) if "." in name else ""
    language = EXT_LANGUAGE.get(ext, "text")
    index = source_store.get_file_index(session_id)
    if index:
        for entry in index:
            if entry.get("path") == normalized and entry.get("language"):
                language = entry["language"]
                break

    return {
        "path": normalized,
        "name": name,
        "ext": ext,
        "language": language,
        "content": content,
        "size": len(content.encode("utf-8", "replace")),
        "line_count": content.count("\n") + 1,
    }
