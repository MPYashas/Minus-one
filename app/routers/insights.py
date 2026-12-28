"""
Additional analysis endpoints for MinusOne:
  GET  /api/insights/{session_id}/health      – code health dashboard data
  POST /api/insights/{session_id}/impact      – change-impact analysis for a node
  GET  /api/insights/{session_id}/callgraph   – top-level call-graph edges
"""

from collections import deque
from typing import Any

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app import insights_store, source_store, store
from app.models.schemas import AnalysisResult
from app.services.code_health import compute_advanced_health_report
from app.services.session_auth import require_client_token, verify_session_ownership

router = APIRouter()

MAX_IMPACT_PATHS_PER_NODE = 3
MAX_IMPACT_PATH_EXPANSIONS = 500

_CONFIDENCE_RANK = {
    "verified": 3,
    "inferred": 2,
    "approximate": 1,
    "unknown": 0,
}
_RANK_TO_CONFIDENCE = {v: k for k, v in _CONFIDENCE_RANK.items()}

_RELATIONSHIP_PRIORITY = {
    "calls": 0,
    "inherits": 1,
    "imports": 2,
    "depends_on": 3,
    "defines": 4,
}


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
        meta = dict(edge.metadata or {})
        forward_adj.setdefault(edge.source, []).append(
            {"id": edge.target, "type": edge.type, "metadata": meta}
        )
        reverse_adj.setdefault(edge.target, []).append(
            {"id": edge.source, "type": edge.type, "metadata": meta}
        )

    for edge in dep.edges:
        meta = dict(edge.metadata or {})
        forward_adj.setdefault(edge.source, []).append(
            {"id": edge.target, "type": edge.type, "metadata": meta}
        )
        reverse_adj.setdefault(edge.target, []).append(
            {"id": edge.source, "type": edge.type, "metadata": meta}
        )

    for adj_map in (forward_adj, reverse_adj):
        for _nid, neighbors in adj_map.items():
            neighbors.sort(key=lambda item: (item["id"], item["type"]))

    all_nodes = {**{n.id: n for n in kg.nodes}, **{n.id: n for n in dep.nodes}}
    return {
        "forward_adj": forward_adj,
        "reverse_adj": reverse_adj,
        "all_nodes": all_nodes,
    }


def _edge_confidence(rel_type: str, metadata: dict[str, Any] | None) -> str:
    meta = metadata if isinstance(metadata, dict) else {}
    if rel_type == "defines" and not meta:
        return "verified"
    conf = meta.get("confidence")
    if isinstance(conf, str) and conf in _CONFIDENCE_RANK:
        return conf
    return "unknown"


def _build_edge_record(
    source: str,
    target: str,
    rel_type: str,
    metadata: dict[str, Any] | None,
) -> dict[str, Any]:
    meta = metadata if isinstance(metadata, dict) else {}
    rec: dict[str, Any] = {
        "source": source,
        "target": target,
        "relationship": rel_type,
        "confidence": _edge_confidence(rel_type, meta),
    }
    for key in ("resolution_tier", "evidence_file", "evidence_line", "via"):
        val = meta.get(key)
        if val not in (None, ""):
            rec[key] = val
    return rec


def _path_sort_key(path_rec: dict[str, Any]) -> tuple[int, int, list[str]]:
    """Consistent ordering: highest confidence, shortest depth, lexicographic nodes."""
    return (
        -_CONFIDENCE_RANK.get(path_rec.get("confidence", "unknown"), 0),
        path_rec["depth"],
        path_rec["nodes"],
    )


def _trace_impact_paths(
    start: str,
    adj: dict[str, list[dict[str, Any]]],
    *,
    max_depth: int,
    limit: int,
    reverse: bool,
) -> dict[str, list[dict[str, Any]]]:
    """Bounded BFS reconstructing simple dependency paths and propagating edge confidence."""
    node_paths: dict[str, list[dict[str, Any]]] = {}
    seen_sigs: dict[str, set[tuple[tuple[str, str, str], ...]]] = {}
    queue: deque[tuple[str, list[str], list[dict[str, Any]], int]] = deque(
        [(start, [start], [], _CONFIDENCE_RANK["verified"])]
    )
    expansions = 0

    while queue and expansions < MAX_IMPACT_PATH_EXPANSIONS:
        current, path_nodes, path_edges, path_conf_rank = queue.popleft()
        depth = len(path_edges)
        if depth >= max_depth:
            continue

        neighbors = sorted(
            adj.get(current, []),
            key=lambda item: (item.get("id", ""), item.get("type", "")),
        )
        for neighbor in neighbors:
            if expansions >= MAX_IMPACT_PATH_EXPANSIONS:
                break
            nxt = neighbor.get("id", "")
            if not nxt or nxt in path_nodes:
                continue
            if nxt not in node_paths and len(node_paths) >= limit:
                continue

            expansions += 1
            rel_type = neighbor.get("type", "unknown")
            meta = neighbor.get("metadata") if isinstance(neighbor.get("metadata"), dict) else {}
            true_src, true_tgt = (nxt, current) if reverse else (current, nxt)
            edge_rec = _build_edge_record(true_src, true_tgt, rel_type, meta)
            edge_rank = _CONFIDENCE_RANK.get(edge_rec["confidence"], 0)
            new_conf_rank = min(path_conf_rank, edge_rank)
            new_nodes = [*path_nodes, nxt]
            new_edges = [*path_edges, edge_rec]

            sig = tuple((e["source"], e["target"], e["relationship"]) for e in new_edges)
            sigs = seen_sigs.setdefault(nxt, set())
            if sig not in sigs:
                sigs.add(sig)
                bucket = node_paths.setdefault(nxt, [])
                bucket.append({
                    "nodes": new_nodes,
                    "edges": new_edges,
                    "depth": len(new_edges),
                    "confidence": _RANK_TO_CONFIDENCE[new_conf_rank],
                })
                if len(bucket) > MAX_IMPACT_PATHS_PER_NODE:
                    bucket.sort(key=_path_sort_key)
                    del bucket[MAX_IMPACT_PATHS_PER_NODE:]

            if len(new_edges) < max_depth and expansions < MAX_IMPACT_PATH_EXPANSIONS:
                queue.append((nxt, new_nodes, new_edges, new_conf_rank))

    return node_paths


def _rank_impact_item(item: dict[str, Any]) -> tuple[int, int, int, int, str, str]:
    """Deterministic lexicographic ranking: depth, confidence, supporting paths, rel priority, label, id."""
    return (
        item["depth"],
        -_CONFIDENCE_RANK.get(item.get("confidence", "unknown"), 0),
        -len(item.get("paths", [])),
        _RELATIONSHIP_PRIORITY.get(item.get("relationship", ""), 99),
        str(item.get("label", "")).lower(),
        str(item.get("id", "")),
    )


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

    affected_paths = _trace_impact_paths(
        node_id, reverse_adj, max_depth=3, limit=100, reverse=True
    )
    dependency_paths = _trace_impact_paths(
        node_id, forward_adj, max_depth=2, limit=50, reverse=False
    )

    def enrich(entries: dict[str, list[dict[str, Any]]], *, is_reverse: bool) -> list[dict[str, Any]]:
        result_list: list[dict[str, Any]] = []
        for nid, paths in entries.items():
            ordered_paths = sorted(paths, key=_path_sort_key)
            best_path = ordered_paths[0]
            selected_depth = best_path["depth"]
            overall_conf = best_path["confidence"]
            primary_edge = best_path["edges"][-1] if is_reverse else best_path["edges"][0]
            primary_rel = primary_edge["relationship"]
            node = all_nodes.get(nid)
            result_list.append({
                "id": nid,
                "label": node.label if node else nid.split(".")[-1],
                "type": node.type if node else "unknown",
                "depth": selected_depth,
                "relationship": primary_rel,
                "confidence": overall_conf,
                "path": best_path["nodes"],
                "paths": ordered_paths,
                "evidence": list(best_path["edges"]),
                "explanation": _impact_explanation(
                    node_id,
                    nid,
                    primary_rel,
                    selected_depth,
                    best_path,
                    overall_conf,
                    is_reverse=is_reverse,
                ),
            })
        return sorted(result_list, key=_rank_impact_item)

    source_node = all_nodes.get(node_id)

    return {
        "source": {
            "id": node_id,
            "label": source_node.label if source_node else node_id.split(".")[-1],
            "type": source_node.type if source_node else "unknown",
        },
        "affected_by_change": enrich(affected_paths, is_reverse=True),
        "depends_on": enrich(dependency_paths, is_reverse=False),
        "note": (
            "Impact analysis is based on static analysis only. "
            "Runtime-only dependencies (e.g. dynamic imports, reflection) are not captured."
        ),
    }


def _impact_explanation(
    source: str,
    target: str,
    rel_type: str,
    depth: int,
    best_path: dict[str, Any] | None = None,
    confidence: str = "unknown",
    *,
    is_reverse: bool = True,
) -> str:
    src_name = source.split(".")[-1]
    tgt_name = target.split(".")[-1]
    depth_str = "directly" if depth == 1 else f"indirectly (depth {depth})"

    if is_reverse and depth >= 2 and best_path and best_path.get("edges"):
        via_name = best_path["edges"][-1]["target"].split(".")[-1]
        multi_explanations = {
            "calls": f"{tgt_name} calls {via_name} and may be affected {depth_str} by {src_name}.",
            "imports": f"{tgt_name} imports {via_name} and may be affected {depth_str} by {src_name}.",
            "defines": f"{tgt_name} defines {via_name} and may be affected {depth_str} by {src_name}.",
            "inherits": f"{tgt_name} inherits from {via_name} and may be affected {depth_str} by {src_name}.",
            "depends_on": f"{tgt_name} depends on {via_name} and may be affected {depth_str} by {src_name}.",
        }
        base = multi_explanations.get(
            rel_type,
            f"{tgt_name} has a '{rel_type}' relationship with {via_name} and may be affected {depth_str} by {src_name}.",
        )
    else:
        explanations = {
            "calls": f"{tgt_name} calls {src_name} and may be affected {depth_str}.",
            "imports": f"{tgt_name} imports from {src_name}'s file {depth_str}.",
            "defines": f"{tgt_name} is defined in a file that depends on {src_name} {depth_str}.",
            "inherits": f"{tgt_name} inherits from {src_name} and would be affected {depth_str}.",
            "depends_on": f"{tgt_name} depends on {src_name}'s module {depth_str}.",
        }
        base = explanations.get(
            rel_type,
            f"{tgt_name} has a '{rel_type}' relationship with {src_name} {depth_str}.",
        )
    if not best_path:
        return base

    details: list[str] = []
    if len(best_path.get("nodes", [])) > 2:
        details.append("path: " + " -> ".join(best_path["nodes"]))
    ev_parts: list[str] = []
    for edge in best_path.get("edges", []):
        ef = edge.get("evidence_file")
        el = edge.get("evidence_line")
        if ef and el:
            ev_parts.append(f"{ef}:{el}")
        elif ef:
            ev_parts.append(ef)
    if ev_parts:
        details.append("evidence: " + ", ".join(dict.fromkeys(ev_parts)))
    if confidence in ("approximate", "unknown"):
        details.append(f"confidence: {confidence} static link")
    if details:
        return f"{base} ({'; '.join(details)})"
    return base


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
