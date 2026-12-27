"""
Additional analysis endpoints for MinusOne:
  GET  /api/insights/{session_id}/health      – code health dashboard data
  POST /api/insights/{session_id}/impact      – change-impact analysis for a node
  GET  /api/insights/{session_id}/callgraph   – top-level call-graph edges
"""

from typing import Any

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app import insights_store, source_store, store
from app.models.schemas import AnalysisResult
from app.services.code_health import compute_advanced_health_report
from app.services.session_auth import require_client_token, verify_session_ownership

router = APIRouter()


# ---------------------------------------------------------------------------
# Health endpoint
# ---------------------------------------------------------------------------

def compute_health_report(
    result: AnalysisResult,
    *,
    sources: dict[str, str] | None = None,
    parsed_repo: Any | None = None,
) -> dict[str, Any]:
    return compute_advanced_health_report(
        result,
        sources=sources,
        parsed_repo=parsed_repo,
    )


@router.get("/insights/{session_id}/health")
def get_health(
    session_id: str,
    client_token: str = Depends(require_client_token),
) -> dict[str, Any]:
    verify_session_ownership(session_id, client_token)
    cached = insights_store.get_insights(session_id)
    if cached and "health" in cached:
        return cached["health"]

    result: AnalysisResult | None = store.get_session(session_id)
    if result is None:
        raise HTTPException(status_code=404, detail="Session not found or expired.")

    sources = source_store.get_all_sources(session_id) or {}
    return compute_health_report(result, sources=sources)


# ---------------------------------------------------------------------------
# Change-impact endpoint
# ---------------------------------------------------------------------------

class ImpactRequest(BaseModel):
    node_id: str = Field(min_length=1, max_length=2048)


def build_impact_index(result: AnalysisResult) -> dict[str, Any]:
    kg = result.knowledge_graph
    dep = result.dependency_graph

    reverse_adj: dict[str, list[dict]] = {}
    forward_adj: dict[str, list[dict]] = {}

    for edge in kg.edges:
        forward_adj.setdefault(edge.source, []).append(
            {"id": edge.target, "type": edge.type}
        )
        reverse_adj.setdefault(edge.target, []).append(
            {"id": edge.source, "type": edge.type}
        )

    for edge in dep.edges:
        forward_adj.setdefault(edge.source, []).append(
            {"id": edge.target, "type": edge.type}
        )
        reverse_adj.setdefault(edge.target, []).append(
            {"id": edge.source, "type": edge.type}
        )

    all_nodes = {**{n.id: n for n in kg.nodes}, **{n.id: n for n in dep.nodes}}
    return {
        "forward_adj": forward_adj,
        "reverse_adj": reverse_adj,
        "all_nodes": all_nodes,
    }


@router.post("/insights/{session_id}/impact")
def get_impact(
    session_id: str,
    request: ImpactRequest,
    client_token: str = Depends(require_client_token),
) -> dict[str, Any]:
    verify_session_ownership(session_id, client_token)
    cached = insights_store.get_insights(session_id)
    index = cached.get("impact_index") if cached else None

    if index is None:
        result: AnalysisResult | None = store.get_session(session_id)
        if result is None:
            raise HTTPException(status_code=404, detail="Session not found or expired.")
        index = build_impact_index(result)

    node_id = request.node_id
    all_nodes = index["all_nodes"]
    sample_node = all_nodes.get(node_id)
    if isinstance(sample_node, str):
        result = store.get_session(session_id)
        if result is not None:
            index = build_impact_index(result)
            all_nodes = index["all_nodes"]
            if cached is not None:
                cached["impact_index"] = index
    if node_id not in all_nodes:
        raise HTTPException(status_code=404, detail="Node not found in analysis.")

    reverse_adj = index["reverse_adj"]
    forward_adj = index["forward_adj"]

    # BFS: direct and indirect dependents (what would break if this node changes)
    def bfs(start: str, adj: dict, max_depth: int = 3, limit: int = 100):
        visited = {}
        queue = [(start, 0, None)]
        while queue:
            current, depth, edge_type = queue.pop(0)
            if current == start:
                for neighbor in adj.get(current, []):
                    if neighbor["id"] not in visited and len(visited) < limit:
                        visited[neighbor["id"]] = {
                            "depth": 1,
                            "via": edge_type or neighbor["type"],
                        }
                        if 1 < max_depth:
                            queue.append((neighbor["id"], 1, neighbor["type"]))
            elif depth < max_depth and len(visited) < limit:
                for neighbor in adj.get(current, []):
                    if neighbor["id"] not in visited and neighbor["id"] != start:
                        visited[neighbor["id"]] = {
                            "depth": depth + 1,
                            "via": neighbor["type"],
                        }
                        if depth + 1 < max_depth:
                            queue.append((neighbor["id"], depth + 1, neighbor["type"]))
        return visited

    affected = bfs(node_id, reverse_adj)
    dependencies = bfs(node_id, forward_adj, max_depth=2, limit=50)

    def enrich(entries: dict) -> list[dict]:
        result_list = []
        for nid, info in entries.items():
            node = all_nodes.get(nid)
            result_list.append({
                "id": nid,
                "label": node.label if node else nid.split(".")[-1],
                "type": node.type if node else "unknown",
                "depth": info["depth"],
                "relationship": info["via"],
                "explanation": _impact_explanation(
                    node_id, nid, info["via"], info["depth"]
                ),
            })
        return sorted(result_list, key=lambda x: (x["depth"], x["label"]))

    source_node = all_nodes.get(node_id)

    return {
        "source": {
            "id": node_id,
            "label": source_node.label if source_node else node_id.split(".")[-1],
            "type": source_node.type if source_node else "unknown",
        },
        "affected_by_change": enrich(affected),
        "depends_on": enrich(dependencies),
        "note": (
            "Impact analysis is based on static analysis only. "
            "Runtime-only dependencies (e.g. dynamic imports, reflection) are not captured."
        ),
    }


def _impact_explanation(source: str, target: str, rel_type: str, depth: int) -> str:
    src_name = source.split(".")[-1]
    tgt_name = target.split(".")[-1]
    depth_str = "directly" if depth == 1 else f"indirectly (depth {depth})"

    explanations = {
        "calls": f"{tgt_name} calls {src_name} and may be affected {depth_str}.",
        "imports": f"{tgt_name} imports from {src_name}'s file {depth_str}.",
        "defines": f"{tgt_name} is defined in a file that depends on {src_name} {depth_str}.",
        "inherits": f"{tgt_name} inherits from {src_name} and would be affected {depth_str}.",
        "depends_on": f"{tgt_name} depends on {src_name}'s module {depth_str}.",
    }
    return explanations.get(
        rel_type,
        f"{tgt_name} has a '{rel_type}' relationship with {src_name} {depth_str}.",
    )


# ---------------------------------------------------------------------------
# Call-graph endpoint
# ---------------------------------------------------------------------------

@router.get("/insights/{session_id}/callgraph")
def get_callgraph(
    session_id: str,
    client_token: str = Depends(require_client_token),
) -> dict[str, Any]:
    verify_session_ownership(session_id, client_token)
    result: AnalysisResult | None = store.get_session(session_id)
    if result is None:
        raise HTTPException(status_code=404, detail="Session not found or expired.")

    kg = result.knowledge_graph

    # Return function/class/file nodes prioritized by actual calls & inheritance edges
    fn_and_class_ids = {
        n.id for n in kg.nodes if n.type in {"function", "class", "file"}
    }
    edge_priority = {"calls": 0, "inherits": 1, "defines": 2}
    call_edges = sorted(
        (
            e for e in kg.edges
            if e.type in edge_priority
            and e.source in fn_and_class_ids
            and e.target in fn_and_class_ids
        ),
        key=lambda e: (edge_priority[e.type], e.source, e.target),
    )

    # Cap at 500 nodes and 1000 edges while keeping call/inherit edges and their endpoints intact
    kept_edges = []
    kept_node_ids: set[str] = set()
    for edge in call_edges:
        if len(kept_edges) >= 1000:
            break
        needed = (0 if edge.source in kept_node_ids else 1) + (
            0 if edge.target in kept_node_ids or edge.target == edge.source else 1
        )
        if len(kept_node_ids) + needed > 500:
            continue
        kept_edges.append(edge)
        kept_node_ids.add(edge.source)
        kept_node_ids.add(edge.target)

    nodes = [n for n in kg.nodes if n.id in kept_node_ids]

    return {
        "nodes": [n.model_dump() for n in nodes],
        "edges": [e.model_dump() for e in kept_edges],
    }
