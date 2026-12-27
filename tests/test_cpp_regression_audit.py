"""Focused C/C++ Parser Regression and Full-Platform Integration Audit Tests."""

from pathlib import Path

from fastapi.testclient import TestClient

from app import source_store, store
from app.main import app
from app.routers.insights import build_impact_index
from app.services.ai_intelligence import retrieve_relevant_context
from app.services.analyzer import analyze_repository
from app.services.code_health import compute_advanced_health_report
from app.services.dataflow_analyzer import analyze_dataflow
from app.services.symbol_navigator import locate_by_source, resolve_symbol
from app.services.workflow_analyzer import analyze_workflows


def test_cpp_regression_namespaces_macros_and_full_pipeline_integration(tmp_path: Path):
    hdr = tmp_path / "include" / "engine.hpp"
    hdr.parent.mkdir(parents=True)
    hdr_text = (
        "#pragma once\n"
        "#define NS_BEGIN namespace core { namespace v2 {\n"
        "#define NS_END } }\n"
        "#define LOG_MSG(tag, msg) do { (void)(tag); (void)(msg); } while(0)\n"
        "#define MULTI_HELPER(x) \\\n"
        "    ((x) + 1)\n"
        "NS_BEGIN\n"
        "class BaseService {\n"
        "public:\n"
        "    virtual int execute(int input) = 0;\n"
        "};\n"
        "template <typename T>\n"
        "class TypedService : public BaseService {\n"
        "public:\n"
        "    int execute(int input) override;\n"
        "};\n"
        "NS_END\n"
    )
    hdr.write_text(hdr_text, encoding="utf-8", newline="\n")

    src = tmp_path / "src" / "engine.cpp"
    src.parent.mkdir(parents=True)
    src_text = (
        '#include "engine.hpp"\n'
        "NS_BEGIN\n"
        "int helper_calc(int v) {\n"
        "    int res = v * 2;\n"
        "    return res;\n"
        "}\n"
        "template <typename T>\n"
        "int TypedService<T>::execute(int input) {\n"
        '    LOG_MSG("exec", input);\n'
        "    int doubled = helper_calc(input);\n"
        "    return doubled;\n"
        "}\n"
        "NS_END\n"
        "int main() {\n"
        "    core::v2::TypedService<int> svc;\n"
        "    return svc.execute(5);\n"
        "}\n"
    )
    src.write_text(src_text, encoding="utf-8", newline="\n")

    res, pr = analyze_repository(tmp_path, "cpp-audit-repo")

    # 1. Original source integrity preserved verbatim
    assert pr.sources["include/engine.hpp"] == hdr_text
    assert pr.sources["src/engine.cpp"] == src_text
    assert pr.files["include/engine.hpp"].parse_error is None
    assert pr.files["src/engine.cpp"].parse_error is None

    # 2. Symbols & line numbers map accurately, no false macro declarations
    hdr_classes = {c["name"]: c for c in pr.files["include/engine.hpp"].parse_info["classes"]}
    assert "BaseService" in hdr_classes
    assert hdr_classes["BaseService"]["line"] == 8
    assert "TypedService" in hdr_classes
    assert "BaseService" in hdr_classes["TypedService"]["bases"]
    fn_names = {f["name"] for f in pr.files["src/engine.cpp"].parse_info["functions"]}
    assert "helper_calc" in fn_names
    assert "main" in fn_names
    assert "LOG_MSG" not in fn_names
    assert "MULTI_HELPER" not in fn_names

    # 3. Dependency Graph resolves local header include
    dep_edges = {(e.source, e.target) for e in res.dependency_graph.edges}
    assert ("src/engine.cpp", "include/engine.hpp") in dep_edges

    # 4. Workflow Visualization
    wf = analyze_workflows(pr.sources, res, parsed_repo=pr)
    assert wf["total_workflows"] >= 1

    # 5. Data Flow Explorer
    df = analyze_dataflow(pr.sources, res, parsed_repo=pr)
    assert df["total_nodes"] > 0

    # 6. Code Health
    health = compute_advanced_health_report(res, sources=pr.sources, parsed_repo=pr)
    assert 0 <= health["health_score"] <= 100
    assert health["complexity"]["total_functions_measured"] >= 2

    # 7. Change Impact & Source Navigation & Repository-Aware AI
    sid = f"audit-{tmp_path.name}"
    from app.services.session_persistence import hash_owner_token
    tok = "test-cpp-audit-token-123456"
    store.save_session(sid, res, owner_token_hash=hash_owner_token(tok))
    source_store.save_sources(sid, pr.sources, pr.file_index)
    impact = build_impact_index(res)
    assert isinstance(impact, dict)

    client = TestClient(app, headers={"X-MinusOne-Client-Token": tok})
    imp_res = client.post(f"/api/insights/{sid}/impact", json={"node_id": "include/engine.hpp"})
    assert imp_res.status_code == 200
    assert any(item["id"] == "src/engine.cpp" for item in imp_res.json()["affected_by_change"])

    located = locate_by_source(sid, "src/engine.cpp", 4, res)
    assert located is not None
    assert located["symbol"]["name"] == "helper_calc"
    resolved = resolve_symbol(sid, located["symbol"]["id"], res)
    assert resolved is not None

    ai_ctx = retrieve_relevant_context(sid, "How does helper_calc work in engine.cpp?", res)
    assert len(ai_ctx["references"]) >= 1
    assert any(r["file"] == "src/engine.cpp" for r in ai_ctx["references"])


def test_cpp_genuine_error_vs_parser_limitation_classification():
    bad_src = (
        "#ifdef FEATURE_X\n"
        "void conditional_fn( {\n"
        "#endif\n"
        "int broken_fn(int a {\n"
        "    return a;\n"
        "}\n"
    )
    from app.services.parsers.cpp_parser import parse_cpp_source

    info = parse_cpp_source(bad_src, "broken.cpp")
    assert info["parse_error"] is not None
    cats = {d["category"] for d in info["parse_diagnostics"]}
    assert "genuine_syntax_error" in cats
    # Note: if an ERROR spans out of #ifdef into broken_fn, genuine_syntax_error is reported;
    # if #ifdef is parsed separately, conditional_compilation_uncertainty is also reported.
    assert cats.issubset({
        "genuine_syntax_error",
        "conditional_compilation_uncertainty",
        "likely_parser_limitation",
        "unsupported_construct",
    })
