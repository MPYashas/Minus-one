"""Tests for Upgrade 03: Cross-Language & Cross-File Data Flow Intelligence."""

import ast
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.main import app
from app.services.dataflow_analyzer import analyze_dataflow, trace_data_journey
from app.services.parsed_repository import ParsedFileRecord, ParsedRepository


def test_javascript_and_typescript_dataflow_extraction():
    sources = {
        "src/pricing.js": (
            "export function applyDiscount(price, rate) {\n"
            "  const discount = price * rate;\n"
            "  let total = price - discount;\n"
            "  total = total + 5;\n"
            "  return total;\n"
            "}\n"
        ),
        "src/checkout.ts": (
            "import { applyDiscount } from './pricing';\n"
            "export function computeCheckout(basePrice: number, taxRate: number): number {\n"
            "  const discounted = applyDiscount(basePrice, taxRate);\n"
            "  const finalAmount = discounted * 1.1;\n"
            "  return finalAmount;\n"
            "}\n"
        ),
    }
    bundle = analyze_dataflow(sources)
    fn_names = {f["name"]: f for f in bundle["functions"]}
    assert "applyDiscount" in fn_names
    assert "computeCheckout" in fn_names
    assert fn_names["applyDiscount"]["language"] == "javascript"
    assert fn_names["applyDiscount"]["confidence"] == "approximate"
    assert fn_names["computeCheckout"]["language"] == "typescript"
    assert fn_names["computeCheckout"]["confidence"] == "approximate"

    apply_graph = bundle["by_function"][fn_names["applyDiscount"]["fqn"]]
    node_types = {n["type"] for n in apply_graph["nodes"]}
    assert {"parameter", "transform", "return"}.issubset(node_types)
    edge_types = {e["type"] for e in apply_graph["edges"]}
    assert "reassignment" in edge_types
    assert "return_flow" in edge_types

    # Cross-file lineage between computeCheckout (checkout.ts) -> applyDiscount (pricing.js)
    lineage = bundle["cross_file_lineage"]
    assert len(lineage["edges"]) >= 2
    assert any(e["type"] == "passes_argument" and e.get("cross_file") for e in lineage["edges"])
    assert any(e["type"] == "returns_data" and e.get("cross_file") for e in lineage["edges"])


def test_java_dataflow_extraction():
    sources = {
        "src/Calculator.java": (
            "public class Calculator {\n"
            "    public int computeScore(int base, int bonus) {\n"
            "        int raw = base + bonus;\n"
            "        int scaled = raw * 2;\n"
            "        return scaled;\n"
            "    }\n"
            "}\n"
        )
    }
    bundle = analyze_dataflow(sources)
    assert len(bundle["functions"]) == 1
    fn = bundle["functions"][0]
    assert fn["name"] == "computeScore"
    assert fn["language"] == "java"
    assert fn["confidence"] == "approximate"
    g = bundle["by_function"][fn["fqn"]]
    assert any(n["type"] == "parameter" and n["variable"] == "base" for n in g["nodes"])
    assert any(n["type"] == "return" for n in g["nodes"])


def test_go_rust_csharp_c_cpp_approximate_adapters():
    sources = {
        "main.go": (
            "package main\n"
            "func addTax(amount float64, rate float64) float64 {\n"
            "    tax := amount * rate\n"
            "    return amount + tax\n"
            "}\n"
        ),
        "lib.rs": (
            "pub fn scale_val(x: i32, factor: i32) -> i32 {\n"
            "    let scaled = x * factor;\n"
            "    return scaled;\n"
            "}\n"
        ),
        "Service.cs": (
            "public class Service {\n"
            "    public int DoubleIt(int n) {\n"
            "        int res = n * 2;\n"
            "        return res;\n"
            "    }\n"
            "}\n"
        ),
        "math_util.c": (
            "int square(int n) {\n"
            "    int sq = n * n;\n"
            "    return sq;\n"
            "}\n"
        ),
    }
    bundle = analyze_dataflow(sources)
    by_lang = {f["language"]: f for f in bundle["functions"]}
    for lang in ("go", "rust", "csharp", "c"):
        assert lang in by_lang
        assert by_lang[lang]["confidence"] == "approximate"
        assert by_lang[lang]["node_count"] >= 2


def test_python_cross_file_lineage_and_journey_with_cycles():
    sources = {
        "transforms.py": (
            "def normalize(raw_val):\n"
            "    cleaned = str(raw_val)\n"
            "    return cleaned\n"
        ),
        "pipeline.py": (
            "from transforms import normalize\n"
            "def run_pipeline(user_input):\n"
            "    normalized = normalize(user_input)\n"
            "    result = normalized.upper()\n"
            "    return result\n"
        ),
    }
    bundle = analyze_dataflow(sources)
    lineage = bundle["cross_file_lineage"]
    assert len(lineage["nodes"]) >= 3
    assert any(e["type"] == "passes_argument" and e["cross_file"] for e in lineage["edges"])
    assert any(e["type"] == "returns_data" and e["cross_file"] for e in lineage["edges"])

    # Journey trace from normalize parameter across cross-file lineage
    target_param = next(
        n for n in lineage["nodes"]
        if n["type"] == "parameter" and n["variable"] == "raw_val"
    )
    journey = trace_data_journey(lineage["nodes"], lineage["edges"], target_param["id"])
    assert len(journey["upstream_ids"]) >= 1
    assert len(journey["downstream_ids"]) >= 1

    # Cycle safety: adding a back-edge must terminate cleanly
    cyclic_edges = list(lineage["edges"]) + [
        {
            "id": "cycle_test",
            "source": journey["downstream_ids"][0],
            "target": target_param["id"],
            "type": "data_flow",
            "label": "cycle",
        }
    ]
    cyclic_journey = trace_data_journey(lineage["nodes"], cyclic_edges, target_param["id"], max_depth=10)
    assert target_param["id"] not in cyclic_journey["upstream_ids"]


def test_malformed_and_unsupported_files_do_not_crash():
    sources = {
        "broken.py": "def broken(:\n    pass\n",
        "broken.js": "function weird( { const x = ; return }\n",
        "notes.txt": "plain text file\n",
    }
    bundle = analyze_dataflow(sources)
    assert isinstance(bundle, dict)
    assert "functions" in bundle
    assert "cross_file_lineage" in bundle


def test_parsed_repository_reuses_python_asts_without_reparsing():
    py_src = "def inc(x):\n    y = x + 1\n    return y\n"
    js_src = "function dec(x) { const y = x - 1; return y; }\n"
    py_tree = ast.parse(py_src)
    parsed_repo = ParsedRepository(
        repo_name="reuse-repo",
        sources={"mod.py": py_src, "helper.js": js_src},
        python_asts={"mod.py": py_tree},
        files={
            "mod.py": ParsedFileRecord(
                path="mod.py",
                language="Python",
                language_id="python",
                ast_tree=py_tree,
            ),
            "helper.js": ParsedFileRecord(
                path="helper.js",
                language="JavaScript",
                language_id="javascript",
            ),
        },
    )
    with patch.object(ast, "parse", side_effect=AssertionError("ast.parse should not be called again")):
        bundle = analyze_dataflow(parsed_repo.sources, parsed_repo=parsed_repo)

    assert len(bundle["functions"]) == 2


def test_api_cross_file_scope_roundtrip(tmp_path: Path):
    from app import source_store, store
    from app.services.analyzer import analyze

    (tmp_path / "a.py").write_text("def make_val(x):\n    y = x + 1\n    return y\n", encoding="utf-8")
    (tmp_path / "b.py").write_text("from a import make_val\ndef use_val(v):\n    out = make_val(v)\n    return out\n", encoding="utf-8")

    result, sources, file_index = analyze(tmp_path, repo_name="upgrade03-repo")
    session_id = f"test-upgrade03-df-{tmp_path.name}"
    from app.services.session_persistence import hash_owner_token
    tok = "test-cross-lang-df-token-1234"
    store.save_session(session_id, result, owner_token_hash=hash_owner_token(tok))
    source_store.save_sources(session_id, sources, file_index)

    client = TestClient(app, headers={"X-MinusOne-Client-Token": tok})
    res_sum = client.get(f"/api/dataflow/{session_id}")
    assert res_sum.status_code == 200
    assert len(res_sum.json()["functions"]) == 2

    res_cf = client.get(f"/api/dataflow/{session_id}/graph?scope=cross_file")
    assert res_cf.status_code == 200
    payload = res_cf.json()
    assert payload["scope"] == "cross_file"
    assert len(payload["edges"]) >= 2
