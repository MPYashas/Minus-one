"""Phase 3.3.1 tests for architectural coupling metrics and layer-violation detection."""

from app.models.schemas import AnalysisResult, Edge, Graph, Node
from app.services.code_health import (
    MAX_LAYER_VIOLATIONS_REPORTED,
    _analyze_architecture,
    compute_advanced_health_report,
)


def _fnode(fid: str, layer: str | None = None) -> Node:
    meta = {"layer": layer} if layer is not None else {}
    return Node(id=fid, label=fid.rsplit("/", 1)[-1], type="file", metadata=meta)


def _imp(src: str, tgt: str, meta: dict | None = None) -> Edge:
    return Edge(source=src, target=tgt, type="imports", metadata=meta or {})


def test_coupling_metrics_ca_ce_instability_and_exclusions():
    nodes = [
        _fnode("api/routes.py", "API"),        # pure consumer: Ca=0, Ce=2 -> I=1.0
        _fnode("services/svc.py", "Business Logic"),  # Ca=1, Ce=1 -> I=0.5
        _fnode("models/user.py", "Data"),     # pure provider: Ca=2, Ce=0 -> I=0.0
        _fnode("utils/isolated.py", "Utility"),  # isolated: Ca=0, Ce=0 -> I=0.0
        Node(id="pkg:fastapi", label="fastapi", type="package", metadata={"external": True}),
    ]
    edges = [
        _imp("api/routes.py", "services/svc.py"),
        _imp("api/routes.py", "models/user.py"),
        _imp("services/svc.py", "models/user.py"),
        # Duplicate edge must not inflate Ca/Ce
        _imp("api/routes.py", "models/user.py"),
        # Self-loop and pkg:* must be excluded
        _imp("api/routes.py", "api/routes.py"),
        _imp("api/routes.py", "pkg:fastapi"),
        _imp("pkg:fastapi", "models/user.py"),
    ]
    arch = _analyze_architecture(nodes, edges)
    coupling = arch["coupling"]
    assert coupling["total_modules"] == 4
    by_id = {m["id"]: m for m in coupling["modules"]}

    assert by_id["api/routes.py"] == {"id": "api/routes.py", "layer": "API", "ca": 0, "ce": 2, "instability": 1.0}
    assert by_id["services/svc.py"] == {"id": "services/svc.py", "layer": "Business Logic", "ca": 1, "ce": 1, "instability": 0.5}
    assert by_id["models/user.py"] == {"id": "models/user.py", "layer": "Data", "ca": 2, "ce": 0, "instability": 0.0}
    assert by_id["utils/isolated.py"] == {"id": "utils/isolated.py", "layer": "Utility", "ca": 0, "ce": 0, "instability": 0.0}
    assert arch["layer_distribution"] == {"API": 1, "Business Logic": 1, "Data": 1, "Utility": 1}


def test_layer_violation_rules_reverse_safe_and_exclusions():
    nodes = [
        _fnode("api/routes.py", "API"),
        _fnode("components/App.jsx", "UI"),
        _fnode("services/biz.py", "Business Logic"),
        _fnode("models/db.py", "Data"),
        _fnode("utils/helpers.py", "Utility"),
        _fnode("main.py", "Core"),
        _fnode("tests/test_app.py", "Tests"),
    ]
    edges = [
        # Allowed directions (must NOT trigger violations)
        _imp("api/routes.py", "services/biz.py", {"confidence": "verified"}),
        _imp("api/routes.py", "models/db.py", {"confidence": "verified"}),
        _imp("services/biz.py", "models/db.py", {"confidence": "verified"}),
        _imp("services/biz.py", "utils/helpers.py", {"confidence": "verified"}),
        # Excluded Core / Tests endpoints (must NOT trigger violations)
        _imp("models/db.py", "main.py", {"confidence": "verified"}),
        _imp("main.py", "api/routes.py", {"confidence": "verified"}),
        _imp("models/db.py", "tests/test_app.py", {"confidence": "verified"}),
        _imp("tests/test_app.py", "api/routes.py", {"confidence": "verified"}),
        # Approved violation rules
        _imp("models/db.py", "api/routes.py", {"confidence": "verified", "evidence_file": "models/db.py", "evidence_line": 3, "via": "import:api.routes", "resolution_tier": "explicit_import"}),
        _imp("models/db.py", "components/App.jsx", {"confidence": "inferred"}),
        _imp("utils/helpers.py", "api/routes.py", {"confidence": "approximate"}),
        _imp("utils/helpers.py", "services/biz.py", {}),  # missing metadata -> unknown -> approximate
        _imp("utils/helpers.py", "components/App.jsx", {"confidence": "verified"}),
        _imp("services/biz.py", "api/routes.py", {"confidence": "verified"}),
        _imp("services/biz.py", "components/App.jsx", {"confidence": "verified"}),
    ]
    arch = _analyze_architecture(nodes, edges)
    lv = arch["layer_violations"]
    assert lv["total_violations"] == 7

    by_pair = {(v["source"], v["target"]): v for v in lv["violations"]}
    assert by_pair[("models/db.py", "api/routes.py")]["confidence"] == "inferred"
    assert by_pair[("models/db.py", "api/routes.py")]["evidence_line"] == 3
    assert by_pair[("models/db.py", "api/routes.py")]["resolution_tier"] == "explicit_import"
    assert "path-based and heuristic" in by_pair[("models/db.py", "api/routes.py")]["explanation"]

    # Verified never emitted for layer violations; inferred/approximate/unknown -> approximate
    assert all(v["confidence"] in ("inferred", "approximate") for v in lv["violations"])
    assert by_pair[("models/db.py", "components/App.jsx")]["confidence"] == "approximate"
    assert by_pair[("utils/helpers.py", "api/routes.py")]["confidence"] == "approximate"
    assert by_pair[("utils/helpers.py", "services/biz.py")]["confidence"] == "approximate"
    assert by_pair[("utils/helpers.py", "services/biz.py")]["edge_confidence"] == "unknown"


def test_deterministic_ordering_and_violation_bounds():
    nodes = [_fnode("models/db.py", "Data")] + [_fnode(f"api/r_{i:02d}.py", "API") for i in range(40)]
    edges = [_imp("models/db.py", f"api/r_{i:02d}.py", {"confidence": "verified"}) for i in range(40)]

    arch_a = _analyze_architecture(nodes, edges)
    arch_b = _analyze_architecture(list(reversed(nodes)), list(reversed(edges)))
    assert arch_a == arch_b
    assert arch_a["layer_violations"]["total_violations"] == 40
    assert len(arch_a["layer_violations"]["violations"]) == MAX_LAYER_VIOLATIONS_REPORTED
    assert arch_a["layer_violations"]["truncated"] is True


def test_health_report_backward_compatibility_with_architecture():
    nodes = [_fnode("api/routes.py", "API"), _fnode("models/db.py", "Data")]
    edges = [_imp("models/db.py", "api/routes.py", {"confidence": "verified"})]
    res = AnalysisResult(
        architecture_map=Graph(nodes=[], edges=[]),
        dependency_graph=Graph(nodes=nodes, edges=edges),
        knowledge_graph=Graph(nodes=[], edges=[]),
        summary={"file_count": 2, "class_count": 0, "function_count": 0, "variable_count": 0, "import_count": 1, "languages": ["Python"]},
    )
    report = compute_advanced_health_report(res, sources={"api/routes.py": "x = 1\n", "models/db.py": "y = 2\n"})
    assert "health_score" in report
    assert "top_imported_files" in report
    assert "top_dependent_files" in report
    assert "circular_dependencies" in report
    assert "architecture" in report
    assert report["architecture"]["layer_violations"]["total_violations"] == 1
    assert "architecture" in report["methodology"]
