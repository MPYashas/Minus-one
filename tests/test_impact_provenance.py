"""Phase 3.2 tests for path-aware, evidence-backed Change Impact."""

from fastapi.testclient import TestClient

from app import insights_store, store
from app.main import app
from app.models.schemas import AnalysisResult, Edge, Graph, Node
from app.routers.insights import (
    MAX_IMPACT_PATHS_PER_NODE,
    _trace_impact_paths,
    build_impact_index,
)
from app.services.session_persistence import hash_owner_token


def _node(nid: str, ntype: str = "function", label: str | None = None) -> Node:
    return Node(id=nid, label=label or nid.split(".")[-1], type=ntype, metadata={})


def _setup_session(session_id: str, result: AnalysisResult, impact_index: dict | None = None) -> dict[str, str]:
    token = f"test_token_{session_id}_123456"
    store.save_session(session_id, result, owner_token_hash=hash_owner_token(token))
    insights_store.save_insights(
        session_id,
        {"impact_index": impact_index if impact_index is not None else build_impact_index(result)},
    )
    return {"X-MinusOne-Client-Token": token}


def _make_result(kg_nodes: list[Node], kg_edges: list[Edge], dep_nodes: list[Node] | None = None, dep_edges: list[Edge] | None = None) -> AnalysisResult:
    return AnalysisResult(
        architecture_map=Graph(nodes=[], edges=[]),
        dependency_graph=Graph(nodes=dep_nodes or [], edges=dep_edges or []),
        knowledge_graph=Graph(nodes=kg_nodes, edges=kg_edges),
        summary={},
    )


def test_direct_and_multihop_verified_impact_and_api_contract():
    kg_nodes = [_node("a.target"), _node("b.mid"), _node("c.top")]
    kg_edges = [
        Edge(
            source="b.mid",
            target="a.target",
            type="calls",
            metadata={"resolution_tier": "explicit_import", "confidence": "verified", "evidence_file": "b.py", "evidence_line": 4, "via": "from a import target"},
        ),
        Edge(
            source="c.top",
            target="b.mid",
            type="calls",
            metadata={"resolution_tier": "local", "confidence": "verified", "evidence_file": "c.py", "evidence_line": 9},
        ),
    ]
    res = _make_result(kg_nodes, kg_edges)
    headers = _setup_session("p32_direct_multi", res)
    client = TestClient(app)

    resp = client.post("/api/insights/p32_direct_multi/impact", json={"node_id": "a.target"}, headers=headers)
    assert resp.status_code == 200
    body = resp.json()
    assert body["source"]["id"] == "a.target"
    assert "note" in body and "static analysis" in body["note"].lower()

    affected = {item["id"]: item for item in body["affected_by_change"]}
    assert set(affected) == {"b.mid", "c.top"}

    mid = affected["b.mid"]
    assert mid["depth"] == 1
    assert mid["relationship"] == "calls"
    assert mid["confidence"] == "verified"
    assert mid["path"] == ["a.target", "b.mid"]
    assert mid["evidence"][0]["evidence_file"] == "b.py"
    assert mid["evidence"][0]["evidence_line"] == 4
    assert "b.py:4" in mid["explanation"]

    top = affected["c.top"]
    assert top["depth"] == 2
    assert top["confidence"] == "verified"
    assert top["path"] == ["a.target", "b.mid", "c.top"]
    assert len(top["evidence"]) == 2
    assert "a.target -> b.mid -> c.top" in top["explanation"]

    # Forward depends_on from c.top
    fwd = client.post("/api/insights/p32_direct_multi/impact", json={"node_id": "c.top"}, headers=headers).json()
    deps = {item["id"]: item for item in fwd["depends_on"]}
    assert deps["a.target"]["depth"] == 2
    assert deps["a.target"]["path"] == ["c.top", "b.mid", "a.target"]


def test_confidence_propagation_rules_and_missing_metadata():
    kg_nodes = [_node("t"), _node("v_inf"), _node("v_app"), _node("v_unk"), _node("f_def")]
    kg_edges = [
        Edge(source="v_inf", target="t", type="calls", metadata={"confidence": "inferred", "evidence_file": "x.py"}),
        Edge(source="v_app", target="t", type="calls", metadata={"confidence": "approximate", "evidence_file": "y.py"}),
        Edge(source="v_unk", target="t", type="calls", metadata={}),
        Edge(source="file:t.py", target="t", type="defines", metadata={}),
        Edge(source="f_def", target="file:t.py", type="imports", metadata={"confidence": "verified", "evidence_file": "f.py"}),
    ]
    res = _make_result([*kg_nodes, _node("file:t.py", "file")], kg_edges)
    headers = _setup_session("p32_conf_prop", res)
    client = TestClient(app)

    body = client.post("/api/insights/p32_conf_prop/impact", json={"node_id": "t"}, headers=headers).json()
    affected = {item["id"]: item for item in body["affected_by_change"]}
    assert affected["v_inf"]["confidence"] == "inferred"
    assert affected["v_app"]["confidence"] == "approximate"
    assert affected["v_unk"]["confidence"] == "unknown"
    # Structural `defines` with empty metadata stays verified, so verified + defines = verified
    assert affected["file:t.py"]["confidence"] == "verified"
    assert affected["f_def"]["confidence"] == "verified"


def test_multiple_paths_strongest_confidence_wins_and_alt_paths_preserved():
    kg_nodes = [_node("t"), _node("hop_approx"), _node("hop_ver"), _node("caller")]
    kg_edges = [
        Edge(source="hop_approx", target="t", type="calls", metadata={"confidence": "approximate"}),
        Edge(source="caller", target="hop_approx", type="calls", metadata={"confidence": "verified"}),
        Edge(source="hop_ver", target="t", type="calls", metadata={"confidence": "verified"}),
        Edge(source="caller", target="hop_ver", type="calls", metadata={"confidence": "verified"}),
    ]
    res = _make_result(kg_nodes, kg_edges)
    headers = _setup_session("p32_multi_path", res)
    client = TestClient(app)

    body = client.post("/api/insights/p32_multi_path/impact", json={"node_id": "t"}, headers=headers).json()
    affected = {item["id"]: item for item in body["affected_by_change"]}
    caller = affected["caller"]
    assert caller["confidence"] == "verified"
    assert caller["path"] == ["t", "hop_ver", "caller"]
    assert len(caller["paths"]) == 2
    assert {p["confidence"] for p in caller["paths"]} == {"verified", "approximate"}


def test_cycles_duplicate_edges_and_deterministic_ranking():
    kg_nodes = [_node("t"), _node("a_app", label="a_same"), _node("b_ver", label="b_same"), _node("c_cyc")]
    kg_edges = [
        Edge(source="a_app", target="t", type="calls", metadata={"confidence": "approximate"}),
        Edge(source="b_ver", target="t", type="calls", metadata={"confidence": "verified"}),
        # Cycle b_ver <-> c_cyc -> t
        Edge(source="c_cyc", target="b_ver", type="calls", metadata={"confidence": "verified"}),
        Edge(source="b_ver", target="c_cyc", type="calls", metadata={"confidence": "verified"}),
        # Duplicate identical edge should not inflate supporting path count
        Edge(source="b_ver", target="t", type="calls", metadata={"confidence": "verified"}),
    ]
    res = _make_result(kg_nodes, kg_edges)
    headers = _setup_session("p32_rank_cyc", res)
    client = TestClient(app)

    body = client.post("/api/insights/p32_rank_cyc/impact", json={"node_id": "t"}, headers=headers).json()
    ids = [item["id"] for item in body["affected_by_change"]]
    # b_ver (depth 1, verified) ranks before a_app (depth 1, approximate), which ranks before c_cyc (depth 2)
    assert ids == ["b_ver", "a_app", "c_cyc"]
    b_item = body["affected_by_change"][0]
    assert len(b_item["paths"]) == 1
    # Ensure path to c_cyc never repeats nodes
    c_item = body["affected_by_change"][2]
    assert len(c_item["path"]) == len(set(c_item["path"]))


def test_depth_node_alt_path_and_expansion_limits():
    # Chain of length 5 exceeds max_depth=3; 6 parallel paths exceed MAX_IMPACT_PATHS_PER_NODE=3
    adj: dict[str, list[dict]] = {"start": []}
    for i in range(6):
        mid = f"mid_{i}"
        adj["start"].append({"id": mid, "type": "calls", "metadata": {"confidence": "verified"}})
        adj[mid] = [{"id": "fan_in", "type": "calls", "metadata": {"confidence": "verified"}}]
    adj["fan_in"] = [{"id": "d3", "type": "calls", "metadata": {"confidence": "verified"}}]
    adj["d3"] = [{"id": "d4_too_far", "type": "calls", "metadata": {"confidence": "verified"}}]

    paths = _trace_impact_paths("start", adj, max_depth=3, limit=100, reverse=False)
    assert "d4_too_far" not in paths
    assert len(paths["fan_in"]) == MAX_IMPACT_PATHS_PER_NODE


def test_stale_index_without_metadata_and_ownership_preserved():
    res = _make_result([_node("a"), _node("b")], [Edge(source="b", target="a", type="calls")])
    # Simulate legacy persisted impact_index lacking "metadata" keys
    legacy_index = {
        "forward_adj": {"b": [{"id": "a", "type": "calls"}]},
        "reverse_adj": {"a": [{"id": "b", "type": "calls"}]},
        "all_nodes": {"a": _node("a"), "b": _node("b")},
    }
    headers = _setup_session("p32_legacy", res, impact_index=legacy_index)
    client = TestClient(app)

    # Unauthenticated request still rejected (401)
    assert client.post("/api/insights/p32_legacy/impact", json={"node_id": "a"}).status_code == 401

    resp = client.post("/api/insights/p32_legacy/impact", json={"node_id": "a"}, headers=headers)
    assert resp.status_code == 200
    item = resp.json()["affected_by_change"][0]
    assert item["id"] == "b"
    assert item["confidence"] == "unknown"
    assert item["path"] == ["a", "b"]


def test_a_depth_consistency_with_shorter_approximate_and_longer_verified():
    """Test A: depth, path, evidence, and explanation all match the selected strongest path."""
    kg_nodes = [_node("t"), _node("mid"), _node("caller")]
    kg_edges = [
        Edge(source="caller", target="t", type="calls", metadata={"confidence": "approximate", "evidence_file": "c.py"}),
        Edge(source="mid", target="t", type="calls", metadata={"confidence": "verified", "evidence_file": "m.py", "evidence_line": 2}),
        Edge(source="caller", target="mid", type="calls", metadata={"confidence": "verified", "evidence_file": "c.py", "evidence_line": 7}),
    ]
    res = _make_result(kg_nodes, kg_edges)
    headers = _setup_session("p32_depth_cons", res)
    client = TestClient(app)

    body = client.post("/api/insights/p32_depth_cons/impact", json={"node_id": "t"}, headers=headers).json()
    caller = next(i for i in body["affected_by_change"] if i["id"] == "caller")
    assert caller["confidence"] == "verified"
    assert caller["depth"] == 2
    assert caller["path"] == ["t", "mid", "caller"]
    assert len(caller["evidence"]) == 2
    assert [e["source"] for e in caller["evidence"]] == ["mid", "caller"]
    assert "affected directly" not in caller["explanation"]
    assert "indirectly (depth 2)" in caller["explanation"]


def test_b_strongest_path_retained_among_more_than_three_paths():
    """Test B: a depth-2 verified path is retained even when >3 depth-1 approximate paths exist."""
    kg_nodes = [_node("t"), _node("mid"), _node("caller")]
    kg_edges = [
        # 4 distinct depth-1 approximate edges (different relationship types/duplicates)
        Edge(source="caller", target="t", type="calls", metadata={"confidence": "approximate"}),
        Edge(source="caller", target="t", type="imports", metadata={"confidence": "approximate"}),
        Edge(source="caller", target="t", type="depends_on", metadata={"confidence": "approximate"}),
        Edge(source="caller", target="t", type="inherits", metadata={"confidence": "approximate"}),
        # Duplicate identical edge must not inflate supporting count
        Edge(source="caller", target="t", type="calls", metadata={"confidence": "approximate"}),
        # Depth-2 verified path
        Edge(source="mid", target="t", type="calls", metadata={"confidence": "verified"}),
        Edge(source="caller", target="mid", type="calls", metadata={"confidence": "verified"}),
    ]
    res = _make_result(kg_nodes, kg_edges)
    headers = _setup_session("p32_retain_best", res)
    client = TestClient(app)

    body = client.post("/api/insights/p32_retain_best/impact", json={"node_id": "t"}, headers=headers).json()
    caller = next(i for i in body["affected_by_change"] if i["id"] == "caller")
    assert len(caller["paths"]) == MAX_IMPACT_PATHS_PER_NODE
    assert caller["confidence"] == "verified"
    assert caller["depth"] == 2
    assert caller["paths"][0]["confidence"] == "verified"
    # Remaining retained paths are approximate at depth 1 in deterministic order
    assert all(p["confidence"] == "approximate" for p in caller["paths"][1:])


def test_c_multihop_reverse_explanation_uses_final_edge_relationship():
    """Test C: multi-hop affected_by_change uses the affected node's own outgoing edge without reversing."""
    kg_nodes = [_node("a.target"), _node("b.mid"), _node("c.Child")]
    kg_edges = [
        Edge(source="b.mid", target="a.target", type="calls", metadata={"confidence": "verified"}),
        Edge(source="c.Child", target="b.mid", type="inherits", metadata={"confidence": "verified"}),
    ]
    res = _make_result(kg_nodes, kg_edges)
    headers = _setup_session("p32_multihop_rel", res)
    client = TestClient(app)

    body = client.post("/api/insights/p32_multihop_rel/impact", json={"node_id": "a.target"}, headers=headers).json()
    child = next(i for i in body["affected_by_change"] if i["id"] == "c.Child")
    assert child["relationship"] == "inherits"
    assert "inherits from mid" in child["explanation"]
    assert "by target" in child["explanation"]
    assert "Child calls target" not in child["explanation"]

