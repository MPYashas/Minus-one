"""
Additional analysis endpoints for MinusOne:
  GET  /api/insights/{session_id}/health      – code health dashboard data
  POST /api/insights/{session_id}/impact      – change-impact analysis for a node
  GET  /api/insights/{session_id}/callgraph   – top-level call-graph edges
"""

from typing import Any

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from app import store
from app.models.schemas import AnalysisResult

router = APIRouter()


# ---------------------------------------------------------------------------
# Health endpoint
# ---------------------------------------------------------------------------

@router.get("/insights/{session_id}/health")
def get_health(session_id: str) -> dict[str, Any]:
    result: AnalysisResult | None = store.get_session(session_id)
    if result is None:
        raise HTTPException(status_code=404, detail="Session not found or expired.")

    dep_nodes = result.dependency_graph.nodes
    dep_edges = result.dependency_graph.edges
    kg_nodes = result.knowledge_graph.nodes
    kg_edges = result.knowledge_graph.edges

    # --- Degree centrality in dependency graph ----------------------------
    in_degree: dict[str, int] = {}
    out_degree: dict[str, int] = {}
    for edge in dep_edges:
        out_degree[edge.source] = out_degree.get(edge.source, 0) + 1
        in_degree[edge.target] = in_degree.get(edge.target, 0) + 1

    # Top 10 most-imported files (highest in-degree, internal only)
    internal_files = [n for n in dep_nodes if n.type == "file"]
    top_imported = sorted(
        internal_files,
        key=lambda n: in_degree.get(n.id, 0),
        reverse=True,
    )[:10]

    # Top 10 files with most dependencies (highest out-degree)
    top_dependent = sorted(
        internal_files,
        key=lambda n: out_degree.get(n.id, 0),
        reverse=True,
    )[:10]

    # --- Knowledge-graph metrics ------------------------------------------
    # Functions with the most callers (high fan-in in calls edges)
    call_edges = [e for e in kg_edges if e.type == "calls"]
    call_fan_in: dict[str, int] = {}
    for edge in call_edges:
        call_fan_in[edge.target] = call_fan_in.get(edge.target, 0) + 1

    fn_nodes = {n.id: n for n in kg_nodes if n.type == "function"}
    top_called = sorted(
        fn_nodes.values(),
        key=lambda n: call_fan_in.get(n.id, 0),
        reverse=True,
    )[:10]

    # Classes with many methods
    class_nodes = [n for n in kg_nodes if n.type == "class"]
    complex_classes = sorted(
        class_nodes,
        key=lambda n: len(n.metadata.get("methods", [])),
        reverse=True,
    )[:10]

    # External package count
    ext_packages = [n for n in dep_nodes if n.type == "package"]

    s = result.summary

    return {
        "summary": {
            "file_count": s.get("file_count", 0),
            "class_count": s.get("class_count", 0),
            "function_count": s.get("function_count", 0),
            "variable_count": s.get("variable_count", 0),
            "import_count": s.get("import_count", 0),
            "external_package_count": len(ext_packages),
            "dependency_edge_count": len(dep_edges),
            "knowledge_edge_count": len(kg_edges),
            "languages": s.get("languages", []),
            "truncated": s.get("truncated", False),
        },
        "top_imported_files": [
            {
                "id": n.id,
                "label": n.label,
                "layer": n.metadata.get("layer", ""),
                "imported_by": in_degree.get(n.id, 0),
            }
            for n in top_imported
            if in_degree.get(n.id, 0) > 0
        ],
        "top_dependent_files": [
            {
                "id": n.id,
                "label": n.label,
                "layer": n.metadata.get("layer", ""),
                "depends_on": out_degree.get(n.id, 0),
            }
            for n in top_dependent
            if out_degree.get(n.id, 0) > 0
        ],
        "top_called_functions": [
            {
                "id": n.id,
                "label": n.label,
                "callers": call_fan_in.get(n.id, 0),
                "is_async": n.metadata.get("is_async", False),
            }
            for n in top_called
            if call_fan_in.get(n.id, 0) > 0
        ],
        "complex_classes": [
            {
                "id": n.id,
                "label": n.label,
                "method_count": len(n.metadata.get("methods", [])),
                "bases": n.metadata.get("bases", []),
            }
            for n in complex_classes
        ],
        "external_packages": [
            {"id": n.id, "label": n.label}
            for n in ext_packages[:20]
        ],
    }


# ---------------------------------------------------------------------------
# Change-impact endpoint
# ---------------------------------------------------------------------------

class ImpactRequest(BaseModel):
    node_id: str = Field(min_length=1, max_length=2048)


@router.post("/insights/{session_id}/impact")
def get_impact(session_id: str, request: ImpactRequest) -> dict[str, Any]:
    result: AnalysisResult | None = store.get_session(session_id)
    if result is None:
        raise HTTPException(status_code=404, detail="Session not found or expired.")

    node_id = request.node_id
    kg = result.knowledge_graph
    dep = result.dependency_graph

    # Build adjacency from knowledge graph (both directions)
    kg_node_map = {n.id: n for n in kg.nodes}
    if node_id not in kg_node_map:
        # Also check dependency graph
        dep_node_map = {n.id: n for n in dep.nodes}
        if node_id not in dep_node_map:
            raise HTTPException(status_code=404, detail="Node not found in analysis.")

    # Reverse adjacency: who calls/uses this node?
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

    # Enrich with node metadata
    all_nodes = {**{n.id: n for n in kg.nodes}, **{n.id: n for n in dep.nodes}}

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
def get_callgraph(session_id: str) -> dict[str, Any]:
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
