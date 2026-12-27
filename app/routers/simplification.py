"""Intelligent simplification and progressive 5-level drill-down endpoints.

  GET /api/simplification/{session_id}       – module groups, connectivity metrics & Application view
  GET /api/simplification/{session_id}/view  – progressive abstraction view (Application..Code)
"""

from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query
from starlette.concurrency import run_in_threadpool

from app import simplification_store, store
from app.services.session_auth import require_client_token, verify_session_ownership
from app.models.schemas import AnalysisResult
from app.services.simplification_service import build_simplification_index, get_abstraction_view

router = APIRouter()


def _get_or_compute_index(session_id: str) -> tuple[AnalysisResult, dict[str, Any]]:
    result: AnalysisResult | None = store.get_session(session_id)
    if result is None:
        raise HTTPException(status_code=404, detail="Session not found or expired.")

    cached = simplification_store.get_simplification(session_id)
    if cached is not None:
        return result, cached

    index = build_simplification_index(session_id, result)
    simplification_store.save_simplification(session_id, index)
    return result, index


@router.get("/simplification/{session_id}")
async def get_simplification_overview(
    session_id: str,
    client_token: str = Depends(require_client_token),
) -> dict[str, Any]:
    verify_session_ownership(session_id, client_token)
    def _compute():
        result, index = _get_or_compute_index(session_id)
        view = get_abstraction_view(session_id, result, index, level="application")
        return {
            "session_id": session_id,
            "repo_name": result.summary.get("repo_name", "Repository"),
            "total_modules": len(index["modules"]),
            "modules": index["modules"],
            "file_connectivity": index["file_connectivity"],
            "symbol_connectivity": index["symbol_connectivity"],
            "view": view,
            "metric_note": index["metric_note"],
        }

    return await run_in_threadpool(_compute)


@router.get("/simplification/{session_id}/view")
async def get_simplification_level(
    session_id: str,
    level: str = Query(default="application"),
    module_id: str | None = Query(default=None, max_length=512),
    file_id: str | None = Query(default=None, max_length=1024),
    function_id: str | None = Query(default=None, max_length=1024),
    expand: str | None = Query(default=None, max_length=4096),
    client_token: str = Depends(require_client_token),
) -> dict[str, Any]:
    verify_session_ownership(session_id, client_token)
    def _compute():
        result, index = _get_or_compute_index(session_id)
        expand_list = [e.strip() for e in (expand or "").split(",") if e.strip()]
        return get_abstraction_view(
            session_id,
            result,
            index,
            level=level,
            module_id=module_id,
            file_id=file_id,
            function_id=function_id,
            expand=expand_list,
        )

    return await run_in_threadpool(_compute)
