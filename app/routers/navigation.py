"""Bidirectional symbol & source-location navigation endpoints.

  GET /api/navigation/{session_id}/symbols                  – symbol outline for a file or repo
  GET /api/navigation/{session_id}/symbol?symbol_id=...     – source + cross-view mapping for a symbol
  GET /api/navigation/{session_id}/locate?path=...&line=... – resolve source position to symbol + views
"""

from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query
from starlette.concurrency import run_in_threadpool

from app import store
from app.models.schemas import AnalysisResult
from app.routers.files import MAX_PATH_CHARS, _normalize_path
from app.services.session_auth import require_client_token, verify_session_ownership
from app.services.symbol_navigator import list_symbols, locate_by_source, resolve_symbol

router = APIRouter()


def _require_result(session_id: str) -> AnalysisResult:
    result = store.get_session(session_id)
    if result is None:
        raise HTTPException(status_code=404, detail="Session not found or expired.")
    return result


@router.get("/navigation/{session_id}/symbols")
async def get_symbols(
    session_id: str,
    path: str | None = Query(default=None, max_length=MAX_PATH_CHARS),
    client_token: str = Depends(require_client_token),
) -> dict[str, Any]:
    verify_session_ownership(session_id, client_token)
    result = _require_result(session_id)
    normalized = _normalize_path(path) if path is not None else None
    items = await run_in_threadpool(list_symbols, session_id, result, normalized)
    return {"path": normalized, "symbols": items}


@router.get("/navigation/{session_id}/symbol")
async def get_symbol_navigation(
    session_id: str,
    symbol_id: str = Query(min_length=1, max_length=2048),
    client_token: str = Depends(require_client_token),
) -> dict[str, Any]:
    verify_session_ownership(session_id, client_token)
    result = _require_result(session_id)
    resolved = await run_in_threadpool(resolve_symbol, session_id, symbol_id, result)
    if resolved is None:
        raise HTTPException(status_code=404, detail="Symbol not found in analysis.")
    return resolved


@router.get("/navigation/{session_id}/locate")
async def locate_symbol_from_source(
    session_id: str,
    path: str = Query(min_length=1, max_length=MAX_PATH_CHARS),
    line: int | None = Query(default=None),
    client_token: str = Depends(require_client_token),
) -> dict[str, Any]:
    verify_session_ownership(session_id, client_token)
    result = _require_result(session_id)
    normalized = _normalize_path(path)
    located = await run_in_threadpool(locate_by_source, session_id, normalized, line, result)
    if located is None:
        raise HTTPException(status_code=404, detail="Source file not found in analysis.")
    return located
