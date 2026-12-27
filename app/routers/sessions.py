"""Persistent Session Management & Workspace Restoration API routes (Upgrade 05)."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Header, HTTPException

from app import (
    dataflow_store,
    insights_store,
    simplification_store,
    source_store,
    store,
    workflow_store,
)
from app.services.ai_intelligence import clear_conversation, get_conversation_history
from app.services.dataflow_analyzer import analyze_dataflow
from app.services.session_persistence import (
    delete_persisted_session,
    get_storage_status,
    hash_owner_token,
    list_persisted_sessions,
    load_ai_history,
    load_persisted_session,
)
from app.services.simplification_service import build_simplification_index
from app.services.workflow_analyzer import analyze_workflows
from app.routers.insights import build_impact_index, compute_health_report

router = APIRouter()


def _require_client_token(token: str | None) -> str:
    clean = (token or "").strip()
    if not clean or not hash_owner_token(clean):
        raise HTTPException(
            status_code=401,
            detail="Missing or invalid client ownership token.",
        )
    return clean


@router.get("/sessions/storage-info")
def session_storage_info(
    x_minusone_client_token: str | None = Header(default=None),
) -> dict[str, Any]:
    token = _require_client_token(x_minusone_client_token)
    return get_storage_status(token)


@router.get("/sessions")
def get_saved_sessions(
    x_minusone_client_token: str | None = Header(default=None),
) -> dict[str, Any]:
    token = _require_client_token(x_minusone_client_token)
    items = list_persisted_sessions(token)
    return {"sessions": items, "storage": get_storage_status(token)}


@router.post("/sessions/{session_id}/restore")
def restore_saved_session(
    session_id: str,
    x_minusone_client_token: str | None = Header(default=None),
) -> dict[str, Any]:
    token = _require_client_token(x_minusone_client_token)
    try:
        restored = load_persisted_session(session_id, token)
    except PermissionError as exc:
        raise HTTPException(status_code=404, detail="Saved repository session not found.") from exc
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail="Saved repository session not found.") from exc
    except ValueError as exc:
        raise HTTPException(
            status_code=422,
            detail="Repository session could not be restored.",
        ) from exc

    sid = restored["session_id"]
    result = restored["analysis_result"]
    sources = restored["sources"]
    file_index = restored["file_index"]

    # Hydrate in-memory stores only if not already active (avoid duplicate work)
    if store.get_session(sid) is None:
        store.save_session(sid, result, owner_token_hash=hash_owner_token(token))
    if source_store.get_all_sources(sid) is None:
        source_store.save_sources(sid, sources, file_index)

    workflows = restored.get("workflows") or {}
    if not workflows and sources:
        workflows = analyze_workflows(sources, result)
    if workflow_store.get_workflows(sid) is None and workflows:
        workflow_store.save_workflows(sid, workflows)

    dataflow = restored.get("dataflow") or {}
    if not dataflow and sources:
        dataflow = analyze_dataflow(sources, result)
    if dataflow_store.get_dataflow(sid) is None and dataflow:
        dataflow_store.save_dataflow(sid, dataflow)

    insights = restored.get("insights") or {}
    if not insights:
        insights = {
            "health": compute_health_report(result, sources=sources),
            "impact_index": build_impact_index(result),
        }
    if insights_store.get_insights(sid) is None and insights:
        insights_store.save_insights(sid, insights)

    simplification = restored.get("simplification") or {}
    if not simplification:
        simplification = build_simplification_index(sid, result)
    if simplification_store.get_simplification(sid) is None and simplification:
        simplification_store.save_simplification(sid, simplification)

    ai_history = load_ai_history(sid) or get_conversation_history(sid)

    df_summary = None
    if dataflow:
        df_summary = {
            "session_id": sid,
            "repo_name": dataflow.get("repo_name", restored["repo_name"]),
            "total_nodes": dataflow.get("total_nodes", 0),
            "total_edges": dataflow.get("total_edges", 0),
            "cross_function_edges": len((dataflow.get("cross_function") or {}).get("edges", [])),
            "functions": dataflow.get("functions", []),
            "files": dataflow.get("files", []),
            "diagnostics": dataflow.get("diagnostics", []),
        }

    wf_payload = None
    if workflows:
        wf_payload = {
            "session_id": sid,
            "repo_name": workflows.get("repo_name", restored["repo_name"]),
            "languages": workflows.get("languages", []),
            "total_workflows": workflows.get("total_workflows", 0),
            "total_functions_involved": workflows.get("total_functions_involved", 0),
            "workflows": workflows.get("workflows", []),
            "analysis_note": workflows.get("analysis_note", ""),
            "diagnostics": workflows.get("diagnostics", []),
        }

    return {
        "session_id": sid,
        "repo_name": restored["repo_name"],
        "source_type": restored["source_type"],
        "source_label": restored["source_label"],
        "status": restored["status"],
        "analysis": result.model_dump(mode="json"),
        "file_index": file_index,
        "workflows": wf_payload,
        "dataflow": df_summary,
        "health": insights.get("health") if isinstance(insights, dict) else None,
        "ai_history": ai_history,
    }


@router.delete("/sessions/{session_id}")
def remove_saved_session(
    session_id: str,
    x_minusone_client_token: str | None = Header(default=None),
) -> dict[str, Any]:
    token = _require_client_token(x_minusone_client_token)
    try:
        deleted = delete_persisted_session(session_id, token)
    except PermissionError as exc:
        raise HTTPException(status_code=404, detail="Saved repository session not found.") from exc
    except ValueError as exc:
        raise HTTPException(
            status_code=400,
            detail="Invalid repository session identifier.",
        ) from exc

    if not deleted:
        raise HTTPException(status_code=404, detail="Saved repository session not found.")

    # Evict from in-memory stores as well
    clear_conversation(session_id)
    with store._lock:
        removed = store.sessions.pop(session_id, None)
        if removed:
            store._total_bytes = max(0, store._total_bytes - removed.get("size", 0))
    return {"status": "deleted", "session_id": session_id}
