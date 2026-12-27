"""Execution workflow analysis endpoints for MinusOne.

  GET /api/workflows/{session_id}                 – list detected application workflows
  GET /api/workflows/{session_id}/node/{node_id}  – node details + source snippet
  GET /api/workflows/{session_id}/{workflow_id}   – full execution graph for a workflow
"""

from typing import Any

from fastapi import APIRouter, Depends, HTTPException
from starlette.concurrency import run_in_threadpool

from app import source_store, store, workflow_store
from app.services.session_auth import require_client_token, verify_session_ownership
from app.models.schemas import (
    AnalysisResult,
    WorkflowDetail,
    WorkflowListResponse,
    WorkflowNodeDetailResponse,
)
from app.services.workflow_analyzer import ANALYSIS_NOTE, analyze_workflows

router = APIRouter()


def _get_or_compute_bundle(session_id: str) -> dict[str, Any]:
    result: AnalysisResult | None = store.get_session(session_id)
    if result is None:
        raise HTTPException(status_code=404, detail="Session not found or expired.")

    cached = workflow_store.get_workflows(session_id)
    if cached is not None:
        return cached

    sources = source_store.get_all_sources(session_id) or {}
    bundle = analyze_workflows(sources, result)
    workflow_store.save_workflows(session_id, bundle)
    return bundle


@router.get("/workflows/{session_id}", response_model=WorkflowListResponse)
async def list_workflows(
    session_id: str,
    client_token: str = Depends(require_client_token),
) -> dict[str, Any]:
    verify_session_ownership(session_id, client_token)
    bundle = await run_in_threadpool(_get_or_compute_bundle, session_id)
    return {
        "session_id": session_id,
        "repo_name": bundle["repo_name"],
        "languages": bundle["languages"],
        "total_workflows": bundle["total_workflows"],
        "total_functions_involved": bundle["total_functions_involved"],
        "workflows": bundle["workflows"],
        "analysis_note": bundle["analysis_note"],
        "diagnostics": bundle["diagnostics"],
    }


@router.get(
    "/workflows/{session_id}/node/{node_id}",
    response_model=WorkflowNodeDetailResponse,
)
async def get_workflow_node(
    session_id: str,
    node_id: str,
    client_token: str = Depends(require_client_token),
) -> dict[str, Any]:
    verify_session_ownership(session_id, client_token)
    bundle = await run_in_threadpool(_get_or_compute_bundle, session_id)
    found = bundle["node_lookup"].get(node_id)
    if found is None:
        raise HTTPException(status_code=404, detail="Workflow node not found.")

    wf_id, node = found
    workflow = bundle["workflows_by_id"][wf_id]

    incoming = [e for e in workflow["edges"] if e["target"] == node_id]
    outgoing = [e for e in workflow["edges"] if e["source"] == node_id]

    snippet: list[dict[str, Any]] = []
    file_path = node.get("file")
    line_start = node.get("line_start")
    line_end = node.get("line_end")
    if file_path and line_start:
        content = source_store.get_source(session_id, file_path)
        if content is not None:
            lines = content.splitlines()
            ctx_start = max(1, line_start - 3)
            ctx_end = min(len(lines), (line_end or line_start) + 3)
            for ln in range(ctx_start, ctx_end + 1):
                snippet.append({
                    "line": ln,
                    "text": lines[ln - 1],
                    "highlighted": line_start <= ln <= (line_end or line_start),
                })

    fn_fqn = node.get("function")
    callee_fqn = (node.get("metadata") or {}).get("callee_fqn")
    related_workflows: list[dict[str, str]] = []
    for other in bundle["workflows_by_id"].values():
        if other["id"] == wf_id:
            continue
        involved_fqns = {f["fqn"] for f in other.get("involved_functions", [])}
        if (callee_fqn and callee_fqn in involved_fqns) or (fn_fqn and fn_fqn in involved_fqns):
            related_workflows.append({
                "id": other["id"],
                "name": other["name"],
                "file": other["file"],
            })

    return {
        "node": node,
        "workflow_id": wf_id,
        "workflow_name": workflow["name"],
        "snippet": snippet,
        "incoming_edges": incoming,
        "outgoing_edges": outgoing,
        "related_workflows": related_workflows[:10],
        "analysis_note": ANALYSIS_NOTE,
    }


@router.get("/workflows/{session_id}/{workflow_id}", response_model=WorkflowDetail)
async def get_workflow_detail(
    session_id: str,
    workflow_id: str,
    client_token: str = Depends(require_client_token),
) -> dict[str, Any]:
    verify_session_ownership(session_id, client_token)
    bundle = await run_in_threadpool(_get_or_compute_bundle, session_id)
    workflow = bundle["workflows_by_id"].get(workflow_id)
    if workflow is None:
        raise HTTPException(status_code=404, detail="Workflow not found.")
    return workflow
