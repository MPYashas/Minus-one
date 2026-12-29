"""Focused regression tests for Phase 1 deep repository intelligence and grounded AI."""

from app import insights_store, source_store, store
from app.models.schemas import AnalysisResult, Edge, Graph, Node
from app.services.ai_intelligence import (
    build_grounded_prompt_context,
    retrieve_relevant_context,
)


def _make_multi_file_result() -> AnalysisResult:
    kg_nodes = [
        Node(
            id="api/routes.py::create_order",
            type="function",
            label="create_order",
            metadata={"file": "api/routes.py", "line": 10, "end_line": 18},
        ),
        Node(
            id="services/orders.py::process_order",
            type="function",
            label="process_order",
            metadata={"file": "services/orders.py", "line": 5, "end_line": 16},
        ),
        Node(
            id="services/auth.py::validate_token",
            type="function",
            label="validate_token",
            metadata={"file": "services/auth.py", "line": 3, "end_line": 9},
        ),
        Node(
            id="storage/order_repo.py::save_order",
            type="function",
            label="save_order",
            metadata={"file": "storage/order_repo.py", "line": 4, "end_line": 12},
        ),
    ]
    kg_edges = [
        Edge(
            source="api/routes.py::create_order",
            target="services/orders.py::process_order",
            type="calls",
            metadata={"confidence": "verified", "resolution_tier": "direct_import"},
        ),
        Edge(
            source="services/orders.py::process_order",
            target="services/auth.py::validate_token",
            type="calls",
            metadata={"confidence": "verified", "resolution_tier": "direct_import"},
        ),
        Edge(
            source="services/orders.py::process_order",
            target="storage/order_repo.py::save_order",
            type="calls",
            metadata={"confidence": "inferred", "resolution_tier": "name_match"},
        ),
        Edge(
            source="storage/order_repo.py::save_order",
            target="external_db.commit",
            type="calls",
            metadata={"confidence": "unknown"},
        ),
    ]
    dep_nodes = [
        Node(id="api/routes.py", type="file", label="routes.py", metadata={"layer": "API"}),
        Node(id="services/orders.py", type="file", label="orders.py", metadata={"layer": "Service"}),
        Node(id="services/auth.py", type="file", label="auth.py", metadata={"layer": "Service"}),
        Node(id="storage/order_repo.py", type="file", label="order_repo.py", metadata={"layer": "Storage"}),
    ]
    dep_edges = [
        Edge(source="api/routes.py", target="services/orders.py", type="imports", metadata={"confidence": "verified"}),
        Edge(source="services/orders.py", target="storage/order_repo.py", type="imports", metadata={"confidence": "verified"}),
    ]
    return AnalysisResult(
        summary={"file_count": 4, "function_count": 4, "languages": ["Python"]},
        architecture_map=Graph(nodes=[], edges=[]),
        dependency_graph=Graph(nodes=dep_nodes, edges=dep_edges),
        knowledge_graph=Graph(nodes=kg_nodes, edges=kg_edges),
    )


def _seed_sources(sid: str) -> None:
    sources_dict = {
        "api/routes.py": "from services.orders import process_order\n\ndef create_order(req):\n    return process_order(req)\n",
        "services/orders.py": "from services.auth import validate_token\nfrom storage.order_repo import save_order\n\ndef process_order(req):\n    validate_token(req)\n    return save_order(req)\n",
        "services/auth.py": "def validate_token(req):\n    return bool(req.get('token'))\n",
        "storage/order_repo.py": "def save_order(req):\n    external_db.commit(req)\n    return {'ok': True}\n",
    }
    source_store.save_sources(sid, sources_dict, [{"path": k} for k in sources_dict])


def test_multihop_execution_path_and_provenance():
    sid = "test-phase1-exec-path"
    result = _make_multi_file_result()
    store.save_session(sid, result)
    _seed_sources(sid)

    retrieval = retrieve_relevant_context(sid, "Trace create_order execution flow", result)
    paths = retrieval["execution_paths"]
    assert len(paths) >= 1

    # Should include multi-hop chains with verified/inferred/unresolved classifications
    all_labels = [s["node"]["label"] for p in paths for s in p["steps"]]
    assert "create_order" in all_labels
    assert "process_order" in all_labels
    assert any(p["has_unresolved"] and p["overall_confidence"] == "unresolved" for p in paths)
    assert any(p["branching"] for p in paths)

    # 1-hop cross-file neighbor boost surfaces connected services/orders.py
    retrieved_files = {item["file"] for item in (retrieval.get("hybrid_results") or retrieval["snippets"])}
    assert "api/routes.py" in retrieved_files
    assert "services/orders.py" in retrieved_files

    prompt_ctx = build_grounded_prompt_context(
        sid, "Trace create_order execution flow", result, "Summary", retrieval, []
    )
    assert "Execution paths (multi-hop static call chains):" in prompt_ctx
    assert "[verified]" in prompt_ctx
    assert "<untrusted_repository_data>" in prompt_ctx


def test_architecture_cross_layer_interactions():
    sid = "test-phase1-arch-layers"
    result = _make_multi_file_result()
    store.save_session(sid, result)
    _seed_sources(sid)
    insights_store.save_insights(sid, {
        "health": {
            "summary": {"external_package_count": 0, "dependency_edge_count": 2, "knowledge_edge_count": 4},
            "architecture": {
                "layer_distribution": {"API": 1, "Service": 2, "Storage": 1},
                "coupling": {"modules": []},
                "layer_violations": {"total_violations": 0, "violations": []},
            },
            "circular_dependencies": {"total_cycles": 0, "cycles": []},
        }
    })

    retrieval = retrieve_relevant_context(sid, "Explain the architecture layers and dependencies", result)
    prompt_ctx = build_grounded_prompt_context(
        sid, "Explain the architecture layers and dependencies", result, "Summary", retrieval, []
    )
    assert "Cross-layer interactions [static import graph]:" in prompt_ctx
    assert "API -> Service (1)" in prompt_ctx
    assert "Service -> Storage (1)" in prompt_ctx
