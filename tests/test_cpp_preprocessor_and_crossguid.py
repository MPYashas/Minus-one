"""Regression tests for C++ preprocessor awareness, error classification, and C++17."""

import os
import tempfile
import zipfile
from pathlib import Path

import pytest

from app.services.analyzer import analyze_repository
from app.services.dataflow_analyzer import analyze_dataflow
from app.services.parsers.cpp_parser import parse_cpp_source, parse_file


def test_namespace_macros_and_cpp17_features_preserve_lines_and_symbols(tmp_path: Path):
    hdr = tmp_path / "include" / "crossguid" / "guid.hpp"
    hdr.parent.mkdir(parents=True)
    hdr.write_text(
        "#pragma once\n"
        "#include <array>\n"
        "#include <string_view>\n"
        "#define BEGIN_XG_NAMESPACE namespace xg {\n"
        "#define END_XG_NAMESPACE }\n"
        "BEGIN_XG_NAMESPACE\n"
        "class Guid {\n"
        "public:\n"
        "    Guid(std::array<unsigned char, 16> &&bytes);\n"
        "    Guid(std::string_view fromString);\n"
        "    bool operator==(const Guid &other) const;\n"
        "    template <typename T>\n"
        "    T convert() const { auto fn = [](int x) { return x + 1; }; return T{}; }\n"
        "};\n"
        "END_XG_NAMESPACE\n",
        encoding="utf-8",
    )

    cpp = tmp_path / "src" / "guid.cpp"
    cpp.parent.mkdir(parents=True)
    cpp.write_text(
        '#include "crossguid/guid.hpp"\n'
        "BEGIN_XG_NAMESPACE\n"
        "bool Guid::operator==(const Guid &other) const {\n"
        "    return true;\n"
        "}\n"
        "END_XG_NAMESPACE\n"
        "namespace std {\n"
        "template <> struct hash<xg::Guid> {\n"
        "    size_t operator()(const xg::Guid &g) const { return 0; }\n"
        "};\n"
        "}\n",
        encoding="utf-8",
    )

    hdr_info = parse_file(hdr, tmp_path)
    assert hdr_info["parse_error"] is None
    assert any(c["name"] == "Guid" for c in hdr_info["classes"])
    guid_cls = next(c for c in hdr_info["classes"] if c["name"] == "Guid")
    assert guid_cls["line"] == 7

    cpp_info = parse_file(cpp, tmp_path)
    assert cpp_info["parse_error"] is None
    assert any("operator==" in f["name"] for f in cpp_info["functions"])

    # Original source text in analyzer is never mutated
    res, pr = analyze_repository(tmp_path, "xg-test")
    assert "BEGIN_XG_NAMESPACE" in pr.sources["include/crossguid/guid.hpp"]
    assert "BEGIN_XG_NAMESPACE" in pr.sources["src/guid.cpp"]

    # Data flow extracts C++ functions
    df = analyze_dataflow(pr.sources, res, parsed_repo=pr)
    assert df["total_nodes"] > 0


def test_jnitest_genuine_unclosed_include_still_flagged_while_jni_macros_parse():
    jni_src = (
        "#include <string>\n"
        "#include <crossguid/guid.hpp\n"
        "#include <jni.h>\n"
        'extern "C" {\n'
        "JNIEXPORT jint JNICALL JNI_OnLoad(JavaVM *jvm, void *reserved) {\n"
        "    return 0;\n"
        "}\n"
        "JNIEXPORT jstring JNICALL Java_Main_test(JNIEnv *env, jobject thiz) {\n"
        "    return nullptr;\n"
        "}\n"
        "}\n"
    )
    info = parse_cpp_source(jni_src, "android/jnitest.cpp")
    assert info["parse_error"] is not None
    assert "line 2" in info["parse_error"]
    assert any(d["category"] == "genuine_syntax_error" and d["line"] == 2 for d in info["parse_diagnostics"])
    # Valid JNI functions are still extracted!
    fn_names = {f["name"] for f in info["functions"]}
    assert "JNI_OnLoad" in fn_names
    assert "Java_Main_test" in fn_names


def test_error_classifications_distinguish_macros_and_conditionals():
    src = (
        "#ifdef PLATFORM_ANDROID\n"
        "void android_only();\n"
        "#endif\n"
        "CUSTOM_EXPORT_MACRO int valid_fn(int x) { return x + 1; }\n"
    )
    info = parse_cpp_source(src, "mixed_diag.cpp")
    cats = {d["category"] for d in info["parse_diagnostics"]}
    assert "conditional_compilation_uncertainty" in cats or "likely_parser_limitation" in cats
    assert any(f["name"] == "valid_fn" for f in info["functions"])


def test_real_crossguid_master_zip_if_available():
    zip_path = Path(r"C:\Users\YADUNANDAN\Downloads\crossguid-master.zip")
    if not zip_path.is_file():
        pytest.skip("crossguid-master.zip not present")
    try:
        zf = zipfile.ZipFile(zip_path)
    except PermissionError:
        pytest.skip("crossguid-master.zip not readable in sandbox")

    with tempfile.TemporaryDirectory() as tmp:
        zf.extractall(tmp)
        res, pr = analyze_repository(Path(tmp), "crossguid-master")
        assert pr.files["crossguid-master/include/crossguid/guid.hpp"].parse_error is None
        assert pr.files["crossguid-master/src/guid.cpp"].parse_error is None
        jni_err = pr.files["crossguid-master/android/app/src/main/cpp/jnitest.cpp"].parse_error
        assert jni_err is not None and "line 5" in jni_err
