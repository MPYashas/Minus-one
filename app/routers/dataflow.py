"""Data Flow Visualization API endpoints for MinusOne.

  GET /api/dataflow/{session_id}          – summary of functions, files & data-flow counts
  GET /api/dataflow/{session_id}/graph    – bounded data-flow graph by scope (function/file/cross_function)
  GET /api/dataflow/{session_id}/journey  – full upstream/downstream journey & snippet for a node
"""

from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query
from starlette.concurrency import run_in_threadpool

from app import dataflow_store, source_store, store
from app.services.session_auth import require_client_token, verify_session_ownership
from app.models.schemas import (
    AnalysisResult,
    DataFlowGraphResponse,
    DataFlowSummaryResponse,
)
from app.services.dataflow_analyzer import analyze_dataflow, trace_data_journey

router = APIRouter()


def _get_or_compute_bundle(session_id: str) -> dict[str, Any]:
    result: AnalysisResult | None = store.get_session(session_id)
    if result is None:
        raise HTTPException(status_code=404, detail="Session not found or expired.")

    cached = dataflow_store.get_dataflow(session_id)
    if cached is not None:
        return cached

    sources = source_store.get_all_sources(session_id) or {}
    bundle = analyze_dataflow(sources, result)
    dataflow_store.save_dataflow(session_id, bundle)
    return bundle


def _select_graph_scope(
    bundle: dict[str, Any],
    scope: str,
    function_id: str | None,
    file_id: str | None,
) -> tuple[str, str | None, list[dict[str, Any]], list[dict[str, Any]]]:
    if scope == "cross_file":
        cfl = bundle.get("cross_file_lineage") or {"nodes": [], "edges": []}
        return "cross_file", "repository", cfl["nodes"], cfl["edges"]

    if scope == "cross_function":
        cf = bundle["cross_function"]
        return "cross_function", "repository", cf["nodes"], cf["edges"]

    if scope == "file":
        target_file = file_id
        if not target_file and bundle["files"]:
            target_file = bundle["files"][0]["file"]
        fb = bundle["by_file"].get(target_file or "")
        if fb is None:
            return "file", target_file, [], []
        return "file", target_file, fb["nodes"], fb["edges"]

    # Default: function scope
    target_fn = function_id
    if not target_fn and bundle["functions"]:
        target_fn = bundle["functions"][0]["fqn"]
    fn_b = bundle["by_function"].get(target_fn or "")
    if fn_b is None:
        return "function", target_fn, [], []
    return "function", target_fn, fn_b["nodes"], fn_b["edges"]


@router.get("/dataflow/{session_id}", response_model=DataFlowSummaryResponse)
async def get_dataflow_summary(
    session_id: str,
    client_token: str = Depends(require_client_token),
) -> dict[str, Any]:
    verify_session_ownership(session_id, client_token)
    bundle = await run_in_threadpool(_get_or_compute_bundle, session_id)
    return {
        "session_id": session_id,
        "repo_name": bundle["repo_name"],
        "total_nodes": bundle["total_nodes"],
        "total_edges": bundle["total_edges"],
        "cross_function_edges": len(bundle["cross_function"]["edges"]),
        "functions": bundle["functions"],
        "files": bundle["files"],
        "diagnostics": bundle["diagnostics"],
    }


@router.get("/dataflow/{session_id}/graph", response_model=DataFlowGraphResponse)
async def get_dataflow_graph(
    session_id: str,
    scope: str = Query(default="function"),
    function_id: str | None = Query(default=None, max_length=1024),
    file_id: str | None = Query(default=None, max_length=1024),
    client_token: str = Depends(require_client_token),
) -> dict[str, Any]:
    verify_session_ownership(session_id, client_token)
    if scope not in {"function", "file", "cross_function", "cross_file"}:
        raise HTTPException(status_code=400, detail="Invalid scope. Use function, file, cross_function, or cross_file.")

    bundle = await run_in_threadpool(_get_or_compute_bundle, session_id)
    resolved_scope, target, nodes, edges = _select_graph_scope(bundle, scope, function_id, file_id)
    return {
        "scope": resolved_scope,
        "target": target,
        "nodes": nodes,
        "edges": edges,
    }


@router.get("/dataflow/{session_id}/journey")
async def get_dataflow_journey(
    session_id: str,
    node_id: str = Query(min_length=1, max_length=512),
    scope: str = Query(default="function"),
    function_id: str | None = Query(default=None, max_length=1024),
    file_id: str | None = Query(default=None, max_length=1024),
    client_token: str = Depends(require_client_token),
) -> dict[str, Any]:
    verify_session_ownership(session_id, client_token)
    bundle = await run_in_threadpool(_get_or_compute_bundle, session_id)
    node = bundle["node_lookup"].get(node_id)
    if node is None:
        raise HTTPException(status_code=404, detail="Data-flow node not found.")

    _s, _t, nodes, edges = _select_graph_scope(
        bundle,
        scope,
        function_id or node.get("function"),
        file_id or node.get("file"),
    )
    journey = trace_data_journey(nodes, edges, node_id)

    snippet: list[dict[str, Any]] = []
    file_path = node.get("file")
    line_start = node.get("line_start")
    line_end = node.get("line_end") or line_start
    if file_path and line_start:
        content = source_store.get_source(session_id, file_path)
        if content is not None:
            lines = content.splitlines()
            ctx_start = max(1, line_start - 3)
            ctx_end = min(len(lines), line_end + 3)
            for ln in range(ctx_start, ctx_end + 1):
                snippet.append({
                    "line": ln,
                    "text": lines[ln - 1],
                    "highlighted": line_start <= ln <= line_end,
                })

    return {
        "node": node,
        "upstream_ids": journey["upstream_ids"],
        "downstream_ids": journey["downstream_ids"],
        "journey_edge_ids": journey["journey_edge_ids"],
        "snippet": snippet,
    }
