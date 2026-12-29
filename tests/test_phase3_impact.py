"""Focused regression tests for Phase 3 Change Impact Intelligence and Risk Analysis."""

from app import dataflow_store, source_store, store, workflow_store
from app.models.schemas import AnalysisResult, Edge, Graph, Node
from app.routers.insights import (
    _trace_impact_paths,
    build_impact_index,
    classify_impact_risk,
    get_impact,
    ImpactRequest,
)
from app.services.ai_intelligence import (
    build_grounded_prompt_context,
    retrieve_relevant_context,
)


def _make_impact_result() -> AnalysisResult:
    kg_nodes = [
        Node(
            id="api/orders.py::create_order",
            type="function",
            label="create_order",
            metadata={"file": "api/orders.py", "line": 12, "layer": "API", "is_entry_point": True},
        ),
        Node(
            id="services/order_svc.py::submit_order",
            type="function",
            label="submit_order",
            metadata={"file": "services/order_svc.py", "line": 8, "layer": "Service"},
        ),
        Node(
            id="utils/validator.py::validate_order",
            type="function",
            label="validate_order",
            metadata={"file": "utils/validator.py", "line": 4, "layer": "Core"},
        ),
        Node(
            id="utils/isolated.py::unused_helper",
            type="function",
            label="unused_helper",
            metadata={"file": "utils/isolated.py", "line": 2, "layer": "Core"},
        ),
    ]
    kg_edges = [
        Edge(
            source="api/orders.py::create_order",
            target="services/order_svc.py::submit_order",
            type="calls",
            metadata={"confidence": "verified", "resolution_tier": "direct_import"},
        ),
        Edge(
            source="services/order_svc.py::submit_order",
            target="utils/validator.py::validate_order",
            type="calls",
            metadata={"confidence": "inferred", "resolution_tier": "name_match"},
        ),
        # Cycle edge + duplicate edge
        Edge(
            source="utils/validator.py::validate_order",
            target="services/order_svc.py::submit_order",
            type="calls",
            metadata={"confidence": "approximate"},
        ),
        Edge(
            source="services/order_svc.py::submit_order",
            target="utils/validator.py::validate_order",
            type="calls",
            metadata={"confidence": "inferred", "resolution_tier": "name_match"},
        ),
    ]
    dep_nodes = [
        Node(id="api/orders.py", type="file", label="orders.py", metadata={"layer": "API", "is_entry_point": True}),
        Node(id="services/order_svc.py", type="file", label="order_svc.py", metadata={"layer": "Service"}),
        Node(id="utils/validator.py", type="file", label="validator.py", metadata={"layer": "Core"}),
        Node(id="utils/isolated.py", type="file", label="isolated.py", metadata={"layer": "Core"}),
    ]
    dep_edges = [
        Edge(source="api/orders.py", target="services/order_svc.py", type="imports", metadata={"confidence": "verified"}),
        Edge(source="services/order_svc.py", target="utils/validator.py", type="imports", metadata={"confidence": "verified"}),
    ]
    return AnalysisResult(
        summary={"file_count": 4, "function_count": 4, "languages": ["Python"]},
        architecture_map=Graph(nodes=[], edges=[]),
        dependency_graph=Graph(nodes=dep_nodes, edges=dep_edges),
        knowledge_graph=Graph(nodes=kg_nodes, edges=kg_edges),
    )


def test_multihop_impact_cycles_dedup_and_confidence_propagation():
    result = _make_impact_result()
    index = build_impact_index(result)
    paths = _trace_impact_paths(
        "utils/validator.py::validate_order",
        index["reverse_adj"],
        max_depth=3,
        limit=50,
        reverse=True,
    )
    # Direct caller submit_order (depth 1, inferred) and indirect caller create_order (depth 2, inferred)
    assert "services/order_svc.py::submit_order" in paths
    assert "api/orders.py::create_order" in paths
    assert paths["services/order_svc.py::submit_order"][0]["depth"] == 1
    assert paths["services/order_svc.py::submit_order"][0]["confidence"] == "inferred"
    # Propagates min confidence (verified + inferred => inferred) across depth 2
    assert paths["api/orders.py::create_order"][0]["depth"] == 2
    assert paths["api/orders.py::create_order"][0]["confidence"] == "inferred"


def test_risk_classification_levels():
    unknown_risk = classify_impact_risk({"layer": "Core", "is_entry_point": False}, [], [])
    assert unknown_risk["level"] == "unknown"

    low_risk = classify_impact_risk(
        {"layer": "Core", "is_entry_point": False},
        [{"depth": 1, "confidence": "verified", "layer": "Core"}],
        [],
    )
    assert low_risk["level"] == "low"

    high_risk = classify_impact_risk(
        {"layer": "Core", "is_entry_point": False},
        [
            {"depth": 1, "confidence": "verified", "layer": "Service"},
            {"depth": 2, "confidence": "verified", "layer": "API"},
            {"depth": 2, "confidence": "inferred", "layer": "API"},
        ],
        [],
        related_workflows=[{"name": "order_flow"}],
        affected_entry_points=[{"id": "api/orders.py::create_order"}],
    )
    assert high_risk["level"] == "high"
    assert "does not guarantee runtime breakage" in high_risk["summary"]


def test_get_impact_and_ai_impact_integration(monkeypatch):
    sid = "test-phase3-impact"
    result = _make_impact_result()
    store.save_session(sid, result)
    sources_dict = {
        "api/orders.py": "def create_order():\n    return submit_order()\n",
        "services/order_svc.py": "def submit_order():\n    return validate_order()\n",
        "utils/validator.py": "def validate_order():\n    return True\n",
        "utils/isolated.py": "def unused_helper():\n    return None\n",
    }
    source_store.save_sources(sid, sources_dict, [{"path": k} for k in sources_dict])
    workflow_store.save_workflows(sid, {
        "workflows": [{"id": "wf1", "name": "order_workflow", "file": "api/orders.py", "line_start": 1}]
    })
    dataflow_store.save_dataflow(sid, {
        "functions": [{"fqn": "utils/validator.py::validate_order", "file": "utils/validator.py", "node_count": 2, "edge_count": 1}]
    })

    # Bypass session ownership check for direct unit call
    monkeypatch.setattr("app.routers.insights.verify_session_ownership", lambda s, t: None)

    resp = get_impact(sid, ImpactRequest(node_id="utils/validator.py::validate_order"), client_token="tok")
    assert resp["source"]["file"] == "utils/validator.py"
    assert resp["source"]["line"] == 4
    assert resp["risk_assessment"]["level"] in {"medium", "high"}
    assert len(resp["affected_entry_points"]) == 1
    assert resp["related_workflows"][0]["name"] == "order_workflow"
    assert resp["related_dataflow"][0]["fqn"] == "utils/validator.py::validate_order"

    # AI prompt context automatically includes bounded impact analysis for refactoring questions
    retrieval = retrieve_relevant_context(sid, "What happens if I modify validate_order?", result)
    prompt_ctx = build_grounded_prompt_context(
        sid, "What happens if I modify validate_order?", result, "Summary", retrieval, []
    )
    assert "Potential change impact for `utils/validator.py::validate_order`" in prompt_ctx
    assert "does not prove guaranteed runtime breakage" in prompt_ctx
