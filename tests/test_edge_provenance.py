"""Phase 3.1 tests for Edge evidence provenance and confidence classification."""

from pathlib import Path

import pytest
from pydantic import ValidationError

from app.models.schemas import Edge
from app.services.analyzer import analyze_repository
from tests.test_phase2_symbol_resolution import _write_repo


def _edge_by(edges: list[Edge], source: str, target: str, edge_type: str) -> Edge:
    for edge in edges:
        if edge.source == source and edge.target == target and edge.type == edge_type:
            return edge
    raise AssertionError(f"Missing edge ({source}, {target}, {edge_type}) in {[(e.source, e.target, e.type) for e in edges]}")


def test_edge_metadata_defaults_to_empty_and_extra_forbidden():
    e = Edge(source="a", target="b", type="calls")
    assert e.metadata == {}
    dumped = e.model_dump()
    assert dumped["source"] == "a"
    assert dumped["target"] == "b"
    assert dumped["type"] == "calls"
    assert dumped["weight"] == 1
    assert dumped["metadata"] == {}

    with pytest.raises(ValidationError):
        Edge(source="a", target="b", type="calls", unexpected_field=123)


def test_same_file_and_explicit_import_provenance_with_source_lines(tmp_path: Path):
    repo = _write_repo(
        tmp_path,
        {
            "a.py": "def process(x):\n    return x + 1\n",
            "b.py": "def process(x):\n    return x * 2\n",
            "routes.py": (
                "from a import process\n\n"
                "def local_helper():\n"
                "    return 1\n\n"
                "def handle():\n"
                "    return process(10) + local_helper()\n"
            ),
        },
    )
    analysis, _ = analyze_repository(repo)
    kg_edges = analysis.knowledge_graph.edges
    dep_edges = analysis.dependency_graph.edges

    local_edge = _edge_by(kg_edges, "routes.handle", "routes.local_helper", "calls")
    assert local_edge.metadata["resolution_tier"] == "local"
    assert local_edge.metadata["confidence"] == "verified"
    assert local_edge.metadata["evidence_file"] == "routes.py"
    assert local_edge.metadata["evidence_line"] == 6

    imp_edge = _edge_by(kg_edges, "routes.handle", "a.process", "calls")
    assert imp_edge.metadata["resolution_tier"] == "explicit_import"
    assert imp_edge.metadata["confidence"] == "verified"
    assert imp_edge.metadata["evidence_file"] == "routes.py"
    assert imp_edge.metadata["evidence_line"] == 6
    assert "from a import process" in imp_edge.metadata["via"]

    dep_edge = _edge_by(dep_edges, "routes.py", "a.py", "imports")
    assert dep_edge.metadata["confidence"] == "verified"
    assert dep_edge.metadata["evidence_file"] == "routes.py"
    assert dep_edge.metadata["via"] == "from_import:a"

    # Existing graph contract serializes cleanly
    dumped = analysis.model_dump()
    assert "knowledge_graph" in dumped and "dependency_graph" in dumped


def test_wildcard_imported_scope_is_inferred_and_ambiguous_unresolved(tmp_path: Path):
    repo = _write_repo(
        tmp_path,
        {
            "com/alpha/Worker.java": "package com.alpha;\npublic class Worker { public static void run() {} }\n",
            "com/alpha/OnlyA.java": "package com.alpha;\npublic class OnlyA {}\n",
            "com/beta/Worker.java": "package com.beta;\npublic class Worker { public static void run() {} }\n",
            "com/app/Main.java": (
                "package com.app;\n"
                "import com.alpha.*;\n"
                "import com.beta.*;\n\n"
                "public class Main extends OnlyA {\n"
                "    public void start() { Worker.run(); }\n"
                "}\n"
            ),
        },
    )
    analysis, _ = analyze_repository(repo)
    kg_edges = analysis.knowledge_graph.edges
    dep_edges = analysis.dependency_graph.edges

    # Wildcard inheritance to OnlyA is inferred
    inh_edge = _edge_by(kg_edges, "com.app.Main", "com.alpha.OnlyA", "inherits")
    assert inh_edge.metadata["resolution_tier"] == "imported_file_scope"
    assert inh_edge.metadata["confidence"] == "inferred"
    assert inh_edge.metadata["evidence_file"] == "com/app/Main.java"

    # Wildcard dependency edge is inferred
    dep_edge = _edge_by(dep_edges, "com/app/Main.java", "com/alpha/OnlyA.java", "imports")
    assert dep_edge.metadata["resolution_tier"] == "wildcard_package"
    assert dep_edge.metadata["confidence"] == "inferred"

    # Ambiguous Worker.run() across alpha.* and beta.* remains unresolved
    assert [e for e in kg_edges if e.source == "com.app.Main.start" and e.type == "calls"] == []


def test_unique_global_fallback_is_approximate(tmp_path: Path):
    repo = _write_repo(
        tmp_path,
        {
            "helpers.py": "def unique_helper():\n    return 42\n",
            "caller.py": "def run():\n    return unique_helper()\n",
        },
    )
    analysis, _ = analyze_repository(repo)
    edge = _edge_by(analysis.knowledge_graph.edges, "caller.run", "helpers.unique_helper", "calls")
    assert edge.metadata["resolution_tier"] == "unique_global_fallback"
    assert edge.metadata["confidence"] == "approximate"
    assert edge.metadata["evidence_file"] == "caller.py"
    assert edge.metadata["evidence_line"] == 1


def test_fortran_retains_honest_approximate_classification(tmp_path: Path):
    repo = _write_repo(
        tmp_path,
        {
            "m.f90": "module fmod\ncontains\n  subroutine f_sub()\n  end subroutine\nend module\n",
            "p.f90": "module caller_mod\n  use fmod\ncontains\n  subroutine run_call()\n    call f_sub()\n  end subroutine\nend module\n",
        },
    )
    analysis, _ = analyze_repository(repo)
    dep_edge = _edge_by(analysis.dependency_graph.edges, "p.f90", "m.f90", "imports")
    assert dep_edge.metadata["confidence"] == "approximate"

    call_edges = [e for e in analysis.knowledge_graph.edges if e.type == "calls" and "f_sub" in e.target.lower()]
    assert call_edges != []
    assert call_edges[0].metadata["confidence"] == "approximate"


def test_go_explicit_import_records_import_line_provenance(tmp_path: Path):
    repo = _write_repo(
        tmp_path,
        {
            "go.mod": "module example.com/app\n\ngo 1.21\n",
            "pkg/a/service.go": "package a\n\nfunc Process(x int) int {\n\treturn x + 1\n}\n",
            "cmd/main.go": (
                "package main\n\n"
                'import "example.com/app/pkg/a"\n\n'
                "func main() {\n"
                "\t_ = a.Process(10)\n"
                "}\n"
            ),
        },
    )
    analysis, _ = analyze_repository(repo)
    call_edge = _edge_by(analysis.knowledge_graph.edges, "cmd.main.main", "pkg.a.service.Process", "calls")
    assert call_edge.metadata["resolution_tier"] == "namespace_binding"
    assert call_edge.metadata["confidence"] == "verified"
    assert call_edge.metadata["evidence_file"] == "cmd/main.go"
    assert call_edge.metadata["evidence_line"] == 3
    assert "import example.com/app/pkg/a" in call_edge.metadata["via"]
