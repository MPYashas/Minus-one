"""Tests for Upgrade 04: Advanced Code Health & Maintainability Intelligence."""

import ast
import time
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from app import source_store, store
from app.main import app
from app.services.analyzer import analyze
from app.services.code_health import HealthThresholds, compute_advanced_health_report
from app.services.parsed_repository import ParsedFileRecord, ParsedRepository


def test_cyclomatic_complexity_branches_loops_and_comments_ignored(tmp_path: Path):
    py_code = (
        "def complex_fn(items, flag):\n"
        "    # if while for and or inside comment must not count\n"
        "    s = 'if x and y or z for i in range(10)'\n"
        "    total = 0\n"
        "    for x in items:\n"
        "        if x > 0 and flag:\n"
        "            try:\n"
        "                total += x if x < 10 else 10\n"
        "            except ValueError:\n"
        "                total -= 1\n"
        "    return total\n"
    )
    (tmp_path / "mod.py").write_text(py_code, encoding="utf-8")
    result, sources, _ = analyze(tmp_path, repo_name="cc-repo")
    report = compute_advanced_health_report(result, sources=sources)

    fns = report["complexity"]["high_complexity_functions"]
    assert len(fns) == 1
    fn = fns[0]
    assert fn["name"] == "complex_fn"
    # Base 1 + 1 for + 1 if + 1 and + 1 IfExp + 1 except = 6
    assert fn["complexity"] == 6
    assert fn["max_nesting"] >= 3
    assert fn["line_start"] == 1
    assert fn["confidence"] == "confirmed"


def test_non_python_approximate_complexity_ignores_comments_and_strings(tmp_path: Path):
    js_code = (
        "export function evaluate(a, b) {\n"
        "  // if (a && b) while (true) {}\n"
        '  const msg = "if (x || y) for (;;) {}";\n'
        "  if (a > 0 && b > 0) {\n"
        "    for (let i = 0; i < a; i++) {\n"
        "      if (i === b) return i;\n"
        "    }\n"
        "  }\n"
        "  return 0;\n"
        "}\n"
    )
    (tmp_path / "eval.js").write_text(js_code, encoding="utf-8")
    result, sources, _ = analyze(tmp_path, repo_name="js-cc")
    report = compute_advanced_health_report(result, sources=sources)

    assert "javascript" in report["complexity"]["approximate_languages"]
    fns = report["complexity"]["high_complexity_functions"]
    assert len(fns) == 1
    assert fns[0]["confidence"] == "approximate"
    # Base 1 + if + && + for + if = 5
    assert fns[0]["complexity"] == 5


def test_dead_code_confidence_and_protected_symbols(tmp_path: Path):
    py_code = (
        "import os\n"
        "import json\n\n"
        "def app():\n"
        "    return os.getcwd()\n\n"
        "def test_smoke():\n"
        "    return True\n\n"
        "def _internal_helper(x):\n"
        "    unused_local = 42\n"
        "    return x + 1\n"
        "    dead_after_return = 99\n"
    )
    (tmp_path / "service.py").write_text(py_code, encoding="utf-8")
    result, sources, _ = analyze(tmp_path, repo_name="dead-repo")
    report = compute_advanced_health_report(result, sources=sources)

    findings = report["dead_code"]["findings"]
    kinds = {(f["kind"], f["confidence"]): f for f in findings}
    assert ("unreachable_code", "confirmed") in kinds
    assert ("unused_import", "likely") in kinds
    assert kinds[("unused_import", "likely")]["symbol"] == "json"
    assert ("unused_variable", "likely") in kinds
    # Entry points & test_* must NOT be flagged as dead code
    flagged_symbols = {f["symbol"] for f in findings}
    assert "app" not in flagged_symbols
    assert "test_smoke" not in flagged_symbols
    # Unreferenced internal function is only ever 'potential', never 'confirmed'
    for f in findings:
        if f["kind"] == "unreferenced_function":
            assert f["confidence"] == "potential"


def test_duplicate_code_within_and_across_files(tmp_path: Path):
    block = (
        "    total = 0\n"
        "    for item in items:\n"
        "        if item > 0:\n"
        "            total += item * 2\n"
        "        else:\n"
        "            total -= 1\n"
        "    return total\n"
    )
    (tmp_path / "a.py").write_text(
        f"def calc_a(items):\n{block}\ndef calc_a2(items):\n{block}",
        encoding="utf-8",
    )
    (tmp_path / "b.py").write_text(
        f"def calc_b(items):\n{block}",
        encoding="utf-8",
    )
    result, sources, _ = analyze(tmp_path, repo_name="dup-repo")
    report = compute_advanced_health_report(result, sources=sources)

    assert report["duplicates"]["total_groups"] >= 1
    assert report["duplicates"]["cross_file_groups"] >= 1
    grp = report["duplicates"]["groups"][0]
    assert grp["occurrences_count"] >= 3
    assert grp["cross_file"] is True


def test_parsed_repository_reused_without_reparsing(tmp_path: Path):
    src = "def f(x):\n    if x > 0:\n        return x\n    return 0\n"
    tree = ast.parse(src)
    (tmp_path / "m.py").write_text(src, encoding="utf-8")
    result, sources, _ = analyze(tmp_path, repo_name="reuse-health")

    parsed_repo = ParsedRepository(
        repo_name="reuse-health",
        sources=sources,
        python_asts={"m.py": tree},
        files={
            "m.py": ParsedFileRecord(
                path="m.py", language="Python", language_id="python", ast_tree=tree
            )
        },
    )
    with patch.object(ast, "parse", side_effect=AssertionError("ast.parse should not run")):
        report = compute_advanced_health_report(result, sources=sources, parsed_repo=parsed_repo)

    assert report["complexity"]["total_functions_measured"] == 1


def test_malformed_and_unsupported_files_and_score_consistency(tmp_path: Path):
    (tmp_path / "broken.py").write_text("def bad(:\n    pass\n", encoding="utf-8")
    (tmp_path / "readme.md").write_text("# Hello\nDocs only\n", encoding="utf-8")
    result, sources, _ = analyze(tmp_path, repo_name="edge-repo")
    report = compute_advanced_health_report(result, sources=sources)

    assert 0 <= report["health_score"] <= 100
    # Unmeasurable files should not artificially tank the health score
    assert report["health_score"] >= 80


def test_large_repo_performance_bounded(tmp_path: Path):
    sources = {}
    for i in range(120):
        sources[f"mod_{i}.py"] = (
            f"def fn_{i}(x):\n"
            f"    if x > {i}:\n"
            f"        return x + {i}\n"
            f"    return 0\n"
        )
    (tmp_path / "mod_0.py").write_text(sources["mod_0.py"], encoding="utf-8")
    result, _, _ = analyze(tmp_path, repo_name="perf-repo")

    t0 = time.perf_counter()
    report = compute_advanced_health_report(result, sources=sources)
    elapsed = time.perf_counter() - t0
    assert elapsed < 2.5
    assert report["complexity"]["total_functions_measured"] == 120


def test_health_api_backward_compatibility_and_new_fields(tmp_path: Path):
    (tmp_path / "app.py").write_text(
        "def run(x):\n    if x > 1:\n        return x * 2\n    return 0\n",
        encoding="utf-8",
    )
    result, sources, file_index = analyze(tmp_path, repo_name="api-health-repo")
    sid = f"test-health-{tmp_path.name}"
    store.save_session(sid, result)
    source_store.save_sources(sid, sources, file_index)

    client = TestClient(app)
    res = client.get(f"/api/insights/{sid}/health")
    assert res.status_code == 200
    data = res.json()

    # Legacy keys preserved
    for key in (
        "summary",
        "top_imported_files",
        "top_dependent_files",
        "top_called_functions",
        "complex_classes",
        "external_packages",
    ):
        assert key in data

    # New Upgrade 04 keys present
    for key in (
        "health_score",
        "health_label",
        "score_breakdown",
        "complexity",
        "dead_code",
        "duplicates",
        "hotspots",
        "methodology",
    ):
        assert key in data
