"""Tests for Upgrade 04: Advanced Code Health & Maintainability Intelligence."""

import ast
import time
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from app import source_store, store
from app.main import app
from app.services.analyzer import analyze
from app.services.code_health import compute_advanced_health_report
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

    measured_or_approx = set(report["complexity"]["approximate_languages"]) | set(
        report["complexity"].get("measured_languages", [])
    )
    assert "javascript" in measured_or_approx
    fns = report["complexity"]["high_complexity_functions"]
    assert len(fns) == 1
    assert fns[0]["confidence"] in ("confirmed", "approximate")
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
    from app.services.session_persistence import hash_owner_token
    tok = "test-code-health-token-12345"
    store.save_session(sid, result, owner_token_hash=hash_owner_token(tok))
    source_store.save_sources(sid, sources, file_index)

    client = TestClient(app, headers={"X-MinusOne-Client-Token": tok})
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
        "test_metrics",
    ):
        assert key in data


def test_jsx_and_tsx_approximate_complexity_measured(tmp_path: Path):
    (tmp_path / "Panel.jsx").write_text(
        "export function Panel({ items, active }) {\n"
        "  if (!active || items.length === 0) return null;\n"
        "  return <div>{items.length > 5 ? 'many' : 'few'}</div>;\n"
        "}\n",
        encoding="utf-8",
    )
    (tmp_path / "Toolbar.tsx").write_text(
        "export const Toolbar = (ready: boolean, count: number) => {\n"
        "  if (ready && count > 0) {\n"
        "    return <span>{count}</span>;\n"
        "  }\n"
        "  return null;\n"
        "};\n",
        encoding="utf-8",
    )
    from app.services.analyzer import analyze_repository

    result, parsed_repo = analyze_repository(tmp_path, repo_name="react-cc")
    report = compute_advanced_health_report(result, parsed_repo=parsed_repo)

    approx = set(report["complexity"]["approximate_languages"])
    unmeasured = set(report["complexity"]["unmeasured_languages"])
    measured = set(report["complexity"].get("measured_languages", []))
    assert {"jsx", "tsx"}.issubset(approx | measured)
    assert "jsx" not in unmeasured
    assert "tsx" not in unmeasured

    fns = {f["name"]: f for f in report["complexity"]["high_complexity_functions"]}
    assert "Panel" in fns and fns["Panel"]["confidence"] in ("confirmed", "approximate")
    assert fns["Panel"]["complexity"] >= 3
    assert "Toolbar" in fns and fns["Toolbar"]["confidence"] in ("confirmed", "approximate")
    assert fns["Toolbar"]["complexity"] >= 3


def test_dead_code_closure_and_nonlocal_variables_not_false_positives(tmp_path: Path):
    (tmp_path / "closures.py").write_text(
        "def outer_nonlocal():\n"
        "    received = 0\n"
        "    def inner():\n"
        "        nonlocal received\n"
        "        received += 1\n"
        "        return received\n"
        "    return inner\n\n"
        "def outer_stream():\n"
        "    replay = [1, 2]\n"
        "    queue = []\n"
        "    def gen():\n"
        "        return replay, queue\n"
        "    return gen\n\n"
        "def outer_class_capture():\n"
        "    module_name = 'demo'\n"
        "    class Visitor:\n"
        "        def visit(self):\n"
        "            return module_name\n"
        "    return Visitor\n\n"
        "def outer_real_unused():\n"
        "    dead_outer = 99\n"
        "    def inner_shadow():\n"
        "        dead_outer = 1\n"
        "        return dead_outer\n"
        "    return inner_shadow\n",
        encoding="utf-8",
    )
    result, sources, _ = analyze(tmp_path, repo_name="closure-dead")
    report = compute_advanced_health_report(result, sources=sources)

    unused_vars = {
        f["symbol"]
        for f in report["dead_code"]["findings"]
        if f["kind"] == "unused_variable"
    }
    assert "outer_nonlocal.received" not in unused_vars
    assert "outer_stream.replay" not in unused_vars
    assert "outer_stream.queue" not in unused_vars
    assert "outer_class_capture.module_name" not in unused_vars
    assert "outer_real_unused.dead_outer" in unused_vars


def test_production_and_test_metrics_separated(tmp_path: Path):
    (tmp_path / "app").mkdir()
    (tmp_path / "tests").mkdir()
    (tmp_path / "app" / "core.py").write_text(
        "def compute(x):\n    return x + 1\n",
        encoding="utf-8",
    )
    methods = "\n".join(f"    def test_m{i}(self): pass" for i in range(18))
    (tmp_path / "tests" / "test_core.py").write_text(
        f"class BigTestSuite:\n{methods}\n",
        encoding="utf-8",
    )
    result, sources, _ = analyze(tmp_path, repo_name="prod-test-split")
    report = compute_advanced_health_report(result, sources=sources)

    assert report["summary"]["production_file_count"] == 1
    assert report["summary"]["test_file_count"] == 1
    assert report["test_metrics"]["file_count"] == 1
    assert report["test_metrics"]["function_count"] == 18
    # BigTestSuite (18 methods) must not penalize production modularity
    assert report["score_breakdown"]["modularity"]["score"] == 10
    assert report["complexity"]["total_functions_measured"] == 1


def test_duplicate_detection_ignores_declarative_config_but_catches_logic(tmp_path: Path):
    caps = (
        "supported = True\n"
        "capabilities = {\n"
        '    "architecture": True,\n'
        '    "dependency": True,\n'
        '    "knowledge": True,\n'
        '    "call_graph": True,\n'
        '    "workflow": True,\n'
        '    "dataflow": False,\n'
        "}\n"
    )
    (tmp_path / "adapter_a.py").write_text(caps, encoding="utf-8")
    (tmp_path / "adapter_b.py").write_text(caps, encoding="utf-8")
    result, sources, _ = analyze(tmp_path, repo_name="decl-dup")
    report = compute_advanced_health_report(result, sources=sources)
    assert report["duplicates"]["total_groups"] == 0


def test_js_ast_complexity_isolates_nested_and_excludes_optional_chaining(tmp_path: Path):
    (tmp_path / "Sample.jsx").write_text(
        "export const add = (a, b) => a + b;\n"
        "export const inc = x => {\n"
        "  if (x < 0) return 0;\n"
        "  return x + 1;\n"
        "};\n"
        "export function Widget({ user, items }) {\n"
        "  const label = user?.profile?.name ?? 'Guest';\n"
        "  // if (fake) while (false) && || ?\n"
        "  const note = `if else && || ${label}`;\n"
        "  const helper = (v) => {\n"
        "    if (v > 10) return 'big';\n"
        "    return v > 5 ? 'mid' : 'small';\n"
        "  };\n"
        "  useEffect(() => {\n"
        "    if (items?.length && user?.active) {\n"
        "      helper(items.length);\n"
        "    }\n"
        "  }, [items, user]);\n"
        "  return (\n"
        "    <div>\n"
        "      <p>Are you sure?</p>\n"
        "      {user?.admin && <span>{user?.role ? 'A' : 'B'}</span>}\n"
        "      {note}\n"
        "    </div>\n"
        "  );\n"
        "}\n",
        encoding="utf-8",
    )
    from app.services.analyzer import analyze_repository

    result, parsed_repo = analyze_repository(tmp_path, repo_name="js-ast-cc")
    report = compute_advanced_health_report(result, parsed_repo=parsed_repo)
    fns = {f["name"]: f for f in report["complexity"]["high_complexity_functions"]}

    # Expression-bodied arrow must not absorb `inc`
    assert fns["add"]["line_start"] == 1
    assert fns["add"]["line_end"] == 1
    assert fns["add"]["complexity"] == 1

    # Single-parameter arrow without parens must be measured accurately
    assert fns["inc"]["complexity"] == 2  # 1 + if

    # Widget's own CC:
    # 1 (base) + 1 (??) + 1 (&& in JSX) + 1 (ternary in JSX) = 4
    # Must NOT count `?.`, JSX text `?`, comments, strings, or nested `helper`/`useEffect`.
    assert fns["Widget"]["confidence"] == "confirmed"
    assert fns["Widget"]["complexity"] == 4

    # Nested helper and useEffect callback measured independently
    assert fns["Widget.helper"]["complexity"] == 3  # 1 + if + ternary
    assert any(k.startswith("Widget.useEffect@L") and v["complexity"] == 3 for k, v in fns.items())


def test_js_parser_and_approx_fallback_spans_and_tokens(tmp_path: Path):
    from app.services.code_health import _approx_fn_complexity
    from app.services.js_parser import parse_file

    code = (
        "export const add = (a, b) => a + b;\n"
        "export const inc = x => {\n"
        "  if (x > 0) return x + 1;\n"
        "  return 0;\n"
        "};\n"
        "export function check(a, b) {\n"
        "  const v = a?.b?.c ?? d;\n"
        "  return v ? 1 : 0;\n"
        "}\n"
    )
    p = tmp_path / "fallback.js"
    p.write_text(code, encoding="utf-8")
    parsed = parse_file(p, tmp_path)
    fns = {f["name"]: f for f in parsed["functions"]}
    assert fns["add"]["end_line"] == 1
    assert fns["inc"]["line"] == 2 and fns["inc"]["end_line"] == 5
    assert fns["check"]["line"] == 6 and fns["check"]["end_line"] == 9

    lines = code.splitlines()
    # check: 1 (base) + 1 (??) + 1 (ternary ?) = 3; `?.` must not count
    metrics = _approx_fn_complexity(lines, 6, 9)
    assert metrics["complexity"] == 3
    assert metrics["breakdown"]["boolean_ops"] == 1
    assert metrics["breakdown"]["branches"] == 1


def test_python_native_treesitter_all_js_ts_modes_without_node(tmp_path: Path, monkeypatch):
    import shutil

    monkeypatch.setattr(shutil, "which", lambda *_a, **_kw: None)

    (tmp_path / "mod.js").write_text(
        "export function dispatch(kind, items) {\n"
        "  let total = 0;\n"
        "  switch (kind) {\n"
        "    case 'a': total += 1; break;\n"
        "    case 'b': total += 2; break;\n"
        "    default: break;\n"
        "  }\n"
        "  for (const item of items) { total += item; }\n"
        "  while (total < 0) { total++; }\n"
        "  do { total--; } while (total > 10);\n"
        "  try { return total; } catch (e) { return -1; }\n"
        "}\n",
        encoding="utf-8",
    )
    (tmp_path / "view.jsx").write_text(
        "export function View({ flag, text }) {\n"
        "  return <div>{flag && <span>{text ? 'yes' : 'no'}</span>}</div>;\n"
        "}\n",
        encoding="utf-8",
    )
    (tmp_path / "typed.ts").write_text(
        "interface Opts { label?: string; count?: number; }\n"
        "export const pick = (opts?: Opts): string => opts?.label ?? 'none';\n",
        encoding="utf-8",
    )
    (tmp_path / "comp.tsx").write_text(
        "export const Badge = ({ count }: { count?: number }) => (\n"
        "  <span>{count && count > 0 ? count : 0}</span>\n"
        ");\n",
        encoding="utf-8",
    )

    from app.services.analyzer import analyze_repository

    result, parsed_repo = analyze_repository(tmp_path, repo_name="ts-native")
    report = compute_advanced_health_report(result, parsed_repo=parsed_repo)

    measured = set(report["complexity"].get("measured_languages", []))
    assert {"javascript", "jsx", "typescript", "tsx"}.issubset(measured)
    assert report["complexity"]["approximate_languages"] == []

    fns = {f["name"]: f for f in report["complexity"]["high_complexity_functions"]}
    # dispatch: 1 + 2 switch_case + 3 loops (for-of, while, do) + 1 catch = 7
    assert fns["dispatch"]["confidence"] == "confirmed"
    assert fns["dispatch"]["complexity"] == 7
    # View: 1 + && + ternary = 3
    assert fns["View"]["confidence"] == "confirmed"
    assert fns["View"]["complexity"] == 3
    # pick: 1 + ?? = 2 (TS optional param/prop and ?. must not count)
    assert fns["pick"]["confidence"] == "confirmed"
    assert fns["pick"]["complexity"] == 2
    # Badge: 1 + && + ternary = 3
    assert fns["Badge"]["confidence"] == "confirmed"
    assert fns["Badge"]["complexity"] == 3


def test_malformed_js_falls_back_to_approximate(tmp_path: Path):
    (tmp_path / "broken.js").write_text(
        "export function broken(a) {\n"
        "  if (a && ) {\n"
        "    return 1;\n"
        "  }\n"
        "}\n",
        encoding="utf-8",
    )
    from app.services.analyzer import analyze_repository

    result, parsed_repo = analyze_repository(tmp_path, repo_name="broken-js")
    report = compute_advanced_health_report(result, parsed_repo=parsed_repo)

    assert "javascript" in report["complexity"]["approximate_languages"]
    assert "javascript" not in set(report["complexity"].get("measured_languages", []))
    fns = {f["name"]: f for f in report["complexity"]["high_complexity_functions"]}
    assert fns["broken"]["confidence"] == "approximate"
