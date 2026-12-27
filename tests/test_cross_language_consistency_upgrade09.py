"""Regression tests for Upgrade 09: capability metadata accuracy, Go/Rust/C# workflow
start/end normalization, Fortran workflow & call extraction, and COBOL documentation.
"""

from __future__ import annotations

import io
import tempfile
import unittest
import zipfile
from pathlib import Path

from fastapi.testclient import TestClient

from app.main import _request_buckets, app
from app.services.analyzer import analyze_repository
from app.services.parsers.registry import build_default_registry
from app.services.workflow_analyzer import analyze_workflows


def _make_zip(files: dict[str, str]) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for path, content in files.items():
            zf.writestr(path, content)
    return buf.getvalue()


class CrossLanguageConsistencyUpgrade09Tests(unittest.TestCase):
    def test_capability_metadata_across_all_registered_adapters(self):
        reg = build_default_registry().describe_registry()
        by_id = {entry["id"]: entry for entry in reg["supported"]}
        expected_ids = {
            "python", "javascript", "jsx", "typescript", "tsx",
            "java", "c", "cpp", "go", "rust", "csharp", "fortran", "cobol",
        }
        self.assertTrue(expected_ids.issubset(set(by_id.keys())))

        # Python is fully native AST
        self.assertEqual(by_id["python"]["capability_levels"]["dataflow"], "native_ast")
        self.assertEqual(by_id["python"]["capability_levels"]["workflow"], "native_ast")

        # Tree-sitter languages: native_ast structural/call_graph, approximate workflow/dataflow
        for lid in ("javascript", "jsx", "typescript", "tsx", "c", "cpp", "go", "rust", "csharp"):
            self.assertTrue(by_id[lid]["capabilities"]["dataflow"], f"{lid} dataflow should be True")
            self.assertEqual(by_id[lid]["capability_levels"]["call_graph"], "native_ast")
            self.assertEqual(by_id[lid]["capability_levels"]["dataflow"], "approximate")
            self.assertEqual(by_id[lid]["capability_levels"]["workflow"], "approximate")

        # Java & Fortran: approximate across all supported capabilities
        for lid in ("java", "fortran"):
            self.assertTrue(by_id[lid]["capabilities"]["workflow"])
            self.assertTrue(by_id[lid]["capabilities"]["dataflow"])
            self.assertEqual(by_id[lid]["capability_levels"]["call_graph"], "approximate")
            self.assertEqual(by_id[lid]["capability_levels"]["dataflow"], "approximate")

        # COBOL: workflow & dataflow explicitly unsupported
        self.assertFalse(by_id["cobol"]["capabilities"]["workflow"])
        self.assertFalse(by_id["cobol"]["capabilities"]["dataflow"])
        self.assertEqual(by_id["cobol"]["capability_levels"]["workflow"], "unsupported")
        self.assertEqual(by_id["cobol"]["capability_levels"]["dataflow"], "unsupported")

    def test_go_rust_csharp_workflows_have_start_and_end_terminals(self):
        repo = Path(tempfile.mkdtemp()) / "systems_repo"
        repo.mkdir(parents=True)
        (repo / "main.go").write_text(
            "package main\n"
            "func helper(x int) int {\n"
            "    if x > 0 { return x + 1 }\n"
            "    return 0\n"
            "}\n"
            "func main() {\n"
            "    for i := 0; i < 3; i++ {\n"
            "        if i > 0 { helper(i) }\n"
            "    }\n"
            "}\n",
            encoding="utf-8",
        )
        (repo / "main.rs").write_text(
            "fn step(v: i32) -> i32 { if v > 0 { v } else { 0 } }\n"
            "fn main() {\n"
            "    for i in 0..3 {\n"
            "        if i > 0 { step(i); }\n"
            "    }\n"
            "}\n",
            encoding="utf-8",
        )
        (repo / "Program.cs").write_text(
            "using System;\n"
            "class Program {\n"
            "    static int Calc(int x) { return x * 2; }\n"
            "    static void Main(string[] args) {\n"
            "        foreach (var a in args) {\n"
            "            try { if (a.Length > 0) Calc(a.Length); } catch (Exception) { }\n"
            "        }\n"
            "    }\n"
            "}\n",
            encoding="utf-8",
        )

        result, parsed = analyze_repository(repo, "systems_repo")
        wf_bundle = analyze_workflows(parsed.sources, result, parsed_repo=parsed)
        by_lang = {w["language"]: w for w in wf_bundle["workflows"]}
        for lang in ("Go", "Rust", "C#"):
            self.assertIn(lang, by_lang, f"Missing workflow for {lang}")
            detail = wf_bundle["workflows_by_id"][by_lang[lang]["id"]]
            node_types = [n["type"] for n in detail["nodes"]]
            self.assertEqual(node_types.count("start"), 1, f"{lang} should have 1 start node")
            self.assertEqual(node_types.count("end"), 1, f"{lang} should have 1 end node")
            self.assertNotIn("entry", node_types)
            self.assertTrue(detail["has_branches"])
            self.assertTrue(detail["has_loops"])
            # Start has outgoing edge; end has incoming edge
            start_id = next(n["id"] for n in detail["nodes"] if n["type"] == "start")
            end_id = next(n["id"] for n in detail["nodes"] if n["type"] == "end")
            self.assertTrue(any(e["source"] == start_id for e in detail["edges"]))
            self.assertTrue(any(e["target"] == end_id for e in detail["edges"]))

        self.assertTrue(wf_bundle["workflows_by_id"][by_lang["C#"]["id"]]["has_exceptions"])

    def test_fortran_free_and_fixed_form_calls_and_workflows(self):
        repo = Path(tempfile.mkdtemp()) / "fortran_app"
        repo.mkdir(parents=True)
        (repo / "math_mod.f90").write_text(
            "module math_mod\n"
            "  implicit none\n"
            "contains\n"
            "  subroutine scale_step(x)\n"
            "    integer, intent(inout) :: x\n"
            "    if (x > 0) then\n"
            "      x = x * 2\n"
            "    else\n"
            "      x = 0\n"
            "    end if\n"
            "    return\n"
            "  end subroutine scale_step\n"
            "end module math_mod\n",
            encoding="utf-8",
        )
        (repo / "main.f90").write_text(
            "program main_prog\n"
            "  use math_mod\n"
            "  implicit none\n"
            "  integer :: i, val\n"
            "  do i = 1, 3\n"
            "    val = i\n"
            "    call scale_step(val)\n"
            "  end do\n"
            "  stop\n"
            "end program main_prog\n",
            encoding="utf-8",
        )
        # Fixed-form .f example
        (repo / "legacy.f").write_text(
            "C     FIXED FORM LEGACY SUBROUTINE\n"
            "      SUBROUTINE LEGACY_RUN(N)\n"
            "      INTEGER N, I\n"
            "      DO 10 I = 1, N\n"
            "        IF (I .GT. 1) THEN\n"
            "          CALL SCALE_STEP(I)\n"
            "        END IF\n"
            "   10 CONTINUE\n"
            "      RETURN\n"
            "      END\n",
            encoding="utf-8",
        )

        result, parsed = analyze_repository(repo, "fortran_app")
        dep_edges = {(e.source, e.target) for e in result.dependency_graph.edges}
        self.assertIn(("main.f90", "math_mod.f90"), dep_edges)

        call_edges = {(e.source, e.target) for e in result.knowledge_graph.edges if e.type == "calls"}
        self.assertIn(("main.f90::MAIN_PROG", "math_mod.f90::SCALE_STEP"), call_edges)
        self.assertIn(("legacy.f::LEGACY_RUN", "math_mod.f90::SCALE_STEP"), call_edges)

        wf_bundle = analyze_workflows(parsed.sources, result, parsed_repo=parsed)
        self.assertGreaterEqual(wf_bundle["total_workflows"], 1)
        main_wf = wf_bundle["workflows_by_id"][wf_bundle["workflows"][0]["id"]]
        self.assertEqual(main_wf["language"], "FORTRAN")
        ntypes = {n["type"] for n in main_wf["nodes"]}
        self.assertIn("start", ntypes)
        self.assertIn("end", ntypes)
        self.assertIn("loop", ntypes)
        self.assertIn("condition", ntypes)
        self.assertIn("function_call", ntypes)
        self.assertIn("return", ntypes)

    def test_cobol_honest_unsupported_reporting_and_parsing_preserved(self):
        _request_buckets.clear()
        client = TestClient(app, headers={"X-MinusOne-Client-Token": "test-upgrade09-token-123456"})
        zbytes = _make_zip({
            "pkg.json": "{}\n",
            "PAYROLL.cbl": (
                "       IDENTIFICATION DIVISION.\n"
                "       PROGRAM-ID. PAYROLL.\n"
                "       DATA DIVISION.\n"
                "       WORKING-STORAGE SECTION.\n"
                "       COPY EMPREC.\n"
                "       PROCEDURE DIVISION.\n"
                "       MAIN-LOGIC.\n"
                "           CALL 'AUDITLOG' USING EMP-ID.\n"
                "           STOP RUN.\n"
            ),
            "AUDITLOG.cbl": (
                "       IDENTIFICATION DIVISION.\n"
                "       PROGRAM-ID. AUDITLOG.\n"
                "       PROCEDURE DIVISION.\n"
                "       LOG-ENTRY.\n"
                "           GOBACK.\n"
            ),
            "EMPREC.cpy": (
                "       01 EMP-RECORD.\n"
                "          05 EMP-ID PIC 9(5).\n"
            ),
        })
        up = client.post("/api/upload", files={"file": ("cobol.zip", zbytes, "application/zip")})
        self.assertEqual(up.status_code, 200)
        sid = up.json()["session_id"]

        an = client.get(f"/api/analysis/{sid}").json()
        dep_edges = {(e["source"], e["target"]) for e in an["dependency_graph"]["edges"]}
        self.assertIn(("PAYROLL.cbl", "EMPREC.cpy"), dep_edges)
        self.assertIn(("PAYROLL.cbl", "AUDITLOG.cbl"), dep_edges)

        wf = client.get(f"/api/workflows/{sid}").json()
        self.assertEqual(wf["total_workflows"], 0)
        self.assertTrue(any("COBOL workflow" in d.get("error", "") for d in wf["diagnostics"]))

        df = client.get(f"/api/dataflow/{sid}").json()
        self.assertEqual(len(df["functions"]), 0)
        self.assertTrue(any("COBOL data-flow" in d.get("error", "") for d in df["diagnostics"]))
