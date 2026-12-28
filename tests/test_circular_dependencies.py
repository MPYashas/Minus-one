"""Phase 2.5 tests for Tarjan SCC circular dependency detection in Code Health."""

import time
from pathlib import Path

from app.models.schemas import Edge, Node
from app.services.analyzer import analyze_repository
from app.services.code_health import _detect_circular_dependencies, compute_advanced_health_report


def _file_node(fid: str) -> Node:
    return Node(id=fid, label=fid, type="file", metadata={})


def _pkg_node(pid: str) -> Node:
    return Node(id=pid, label=pid, type="package", metadata={"external": True})


def _imp(src: str, tgt: str) -> Edge:
    return Edge(source=src, target=tgt, type="imports")


def test_empty_and_no_cycles():
    assert _detect_circular_dependencies([], []) == {
        "total_cycles": 0,
        "affected_file_count": 0,
        "cycles": [],
        "truncated": False,
    }
    nodes = [_file_node("a.py"), _file_node("b.py"), _file_node("c.py")]
    edges = [_imp("a.py", "b.py"), _imp("b.py", "c.py")]
    res = _detect_circular_dependencies(nodes, edges)
    assert res["total_cycles"] == 0
    assert res["affected_file_count"] == 0
    assert res["cycles"] == []


def test_two_file_cycle():
    nodes = [_file_node("a.py"), _file_node("b.py")]
    edges = [_imp("a.py", "b.py"), _imp("b.py", "a.py")]
    res = _detect_circular_dependencies(nodes, edges)
    assert res["total_cycles"] == 1
    assert res["affected_file_count"] == 2
    cycle = res["cycles"][0]
    assert cycle["files"] == ["a.py", "b.py"]
    assert cycle["file_count"] == 2
    assert cycle["edge_count"] == 2
    assert "a.py" in cycle["explanation"] and "b.py" in cycle["explanation"]
    assert cycle["suggestion"]


def test_three_file_cycle_and_unrelated_nodes():
    nodes = [
        _file_node("a.py"),
        _file_node("b.py"),
        _file_node("c.py"),
        _file_node("entry.py"),
        _file_node("leaf.py"),
    ]
    edges = [
        _imp("entry.py", "a.py"),
        _imp("a.py", "b.py"),
        _imp("b.py", "c.py"),
        _imp("c.py", "a.py"),
        _imp("c.py", "leaf.py"),
    ]
    res = _detect_circular_dependencies(nodes, edges)
    assert res["total_cycles"] == 1
    assert res["affected_file_count"] == 3
    assert res["cycles"][0]["files"] == ["a.py", "b.py", "c.py"]


def test_multiple_independent_cycles():
    nodes = [_file_node(f) for f in ("a.py", "b.py", "x.py", "y.py", "z.py", "util.py")]
    edges = [
        _imp("a.py", "b.py"),
        _imp("b.py", "a.py"),
        _imp("x.py", "y.py"),
        _imp("y.py", "z.py"),
        _imp("z.py", "x.py"),
        _imp("a.py", "util.py"),
        _imp("x.py", "util.py"),
    ]
    res = _detect_circular_dependencies(nodes, edges)
    assert res["total_cycles"] == 2
    assert res["affected_file_count"] == 5
    assert [c["files"] for c in res["cycles"]] == [
        ["x.py", "y.py", "z.py"],
        ["a.py", "b.py"],
    ]


def test_package_nodes_and_self_loops_excluded():
    nodes = [
        _file_node("a.py"),
        _file_node("b.py"),
        _pkg_node("pkg:requests"),
        Node(id="pkg:weird", label="weird", type="file", metadata={}),
    ]
    edges = [
        _imp("a.py", "a.py"),  # self-loop must not be reported as a multi-file cycle
        _imp("a.py", "pkg:requests"),
        _imp("pkg:requests", "a.py"),
        _imp("b.py", "pkg:weird"),
        _imp("pkg:weird", "b.py"),
    ]
    res = _detect_circular_dependencies(nodes, edges)
    assert res["total_cycles"] == 0
    assert res["cycles"] == []


def test_deterministic_output_regardless_of_input_order():
    nodes_a = [_file_node(f) for f in ("z.py", "a.py", "m.py", "b.py")]
    edges_a = [_imp("z.py", "a.py"), _imp("a.py", "z.py"), _imp("m.py", "b.py"), _imp("b.py", "m.py")]
    nodes_b = list(reversed(nodes_a))
    edges_b = list(reversed(edges_a))
    assert _detect_circular_dependencies(nodes_a, edges_a) == _detect_circular_dependencies(nodes_b, edges_b)


def test_large_graph_iterative_tarjan_no_recursion_error():
    """1500-node deep chain + 3-file cycle completes quickly without RecursionError."""
    n = 1500
    nodes = [_file_node(f"m_{i:04d}.py") for i in range(n)]
    edges = [_imp(f"m_{i:04d}.py", f"m_{i + 1:04d}.py") for i in range(n - 1)]
    # Add a cycle at the tail
    edges.append(_imp(f"m_{n - 1:04d}.py", f"m_{n - 3:04d}.py"))

    t0 = time.perf_counter()
    res = _detect_circular_dependencies(nodes, edges)
    elapsed = time.perf_counter() - t0

    assert elapsed < 2.0
    assert res["total_cycles"] == 1
    assert res["cycles"][0]["files"] == [f"m_{n - 3:04d}.py", f"m_{n - 2:04d}.py", f"m_{n - 1:04d}.py"]


def test_code_health_integration_reports_circular_dependencies(tmp_path: Path):
    repo = tmp_path / "repo"
    repo.mkdir()
    (repo / "a.py").write_text("import b\n\ndef fa():\n    return 1\n", encoding="utf-8")
    (repo / "b.py").write_text("import a\n\ndef fb():\n    return 2\n", encoding="utf-8")
    (repo / "c.py").write_text("import a\n\ndef fc():\n    return 3\n", encoding="utf-8")

    analysis, parsed = analyze_repository(repo)
    report = compute_advanced_health_report(analysis, parsed_repo=parsed)

    assert "circular_dependencies" in report
    circ = report["circular_dependencies"]
    assert circ["total_cycles"] == 1
    assert circ["affected_file_count"] == 2
    assert circ["cycles"][0]["files"] == ["a.py", "b.py"]
    assert "health_score" in report
    assert "circular_dependencies" in report["methodology"]
