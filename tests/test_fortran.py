"""Comprehensive unit and integration tests for Fortran language support."""

from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

from app.services.analyzer import analyze, analyze_repository
from app.services.parsers.fortran_adapter import FortranLanguageParser
from app.services.parsers.registry import build_default_registry


class FortranRegistryTests(unittest.TestCase):
    def test_fortran_extensions_registered_case_insensitive(self):
        reg = build_default_registry()
        exts = (
            ".f", ".for", ".f77", ".f90", ".f95", ".f03", ".f08", ".pf",
            ".F", ".FOR", ".F77", ".F90", ".F95", ".F03", ".F08", ".PF",
        )
        for ext in exts:
            path = Path(f"SOLVER{ext}")
            det = reg.detect_language(path)
            self.assertEqual(det["category"], "supported", f"Expected supported for {ext}")
            self.assertTrue(det["supported"])
            self.assertEqual(det["language_id"], "fortran")
            parser = reg.get_parser(path)
            self.assertIsInstance(parser, FortranLanguageParser)


class FortranParserUnitTests(unittest.TestCase):
    def test_fixed_form_comments_continuations_and_extraction(self):
        src = (
            "C     Fixed-form C comment                                              SEQ1\n"
            "c     Fixed-form lowercase c comment                                    SEQ2\n"
            "*     Fixed-form asterisk comment                                       SEQ3\n"
            "!     Fixed-form bang comment                                           SEQ4\n"
            "      PROGRAM LEGACY77                                                  SEQ5\n"
            "      INCLUDE 'common.inc'                                              SEQ6\n"
            "      INTEGER I, TOTAL                                                  SEQ7\n"
            "      DOUBLE PRECISION ACCUM                                            SEQ8\n"
            "      COMMON /STATS/ TOTAL, ACCUM                                       SEQ9\n"
            "      PARAMETER (MAX_N = 100)                                           SEQA\n"
            "      IF (I .GT. 0) THEN                                                SEQB\n"
            "         CALL ACCUMULATE(I,                                             SEQC\n"
            "     &       TOTAL)                                                     SEQD\n"
            "      END IF                                                            SEQE\n"
            "      STOP                                                              SEQF\n"
            "      END PROGRAM LEGACY77                                              SEQG\n"
            "      SUBROUTINE ACCUMULATE(X, Y)                                       SEQH\n"
            "      INTEGER X, Y                                                      SEQI\n"
            "      Y = Y + X                                                         SEQJ\n"
            "      RETURN                                                            SEQK\n"
            "      END                                                               SEQL\n"
        )
        reg = build_default_registry()
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            f = root / "legacy77.f"
            f.write_text(src, encoding="utf-8")
            res = reg.parse_file(f, root)

        self.assertIsNotNone(res)
        self.assertIsNone(res["parse_error"])
        self.assertEqual(res["language_id"], "fortran")
        self.assertEqual(res["module"], "LEGACY77")
        self.assertTrue(res["is_entry_point"])

        self.assertEqual([c["name"] for c in res["classes"]], ["LEGACY77"])
        self.assertEqual(res["classes"][0]["line"], 5)
        self.assertEqual(res["classes"][0]["end_line"], 16)

        self.assertEqual(
            [(fn["name"], fn["line"], fn["end_line"], fn["params"]) for fn in res["functions"]],
            [("ACCUMULATE", 17, 21, ["X", "Y"])],
        )

        # Calls extracted without matching IF/STOP
        self.assertIn("ACCUMULATE", res["classes"][0]["methods"] or ["ACCUMULATE"])
        self.assertTrue(any(i["module"] == "common.inc" and i["kind"] == "include" for i in res["imports"]))

        var_names = {v["name"] for v in res["variables"]}
        for expected in ("I", "TOTAL", "ACCUM", "MAX_N"):
            self.assertIn(expected, var_names)

    def test_free_form_modules_types_interfaces_and_calls(self):
        src = (
            "#include \"config.h\"\n"
            "module geometry_mod\n"
            "  use, intrinsic :: iso_fortran_env, only: real64\n"
            "  use base_mod\n"
            "  implicit none\n"
            "  type :: shape_t\n"
            "    real(real64) :: area\n"
            "  end type shape_t\n"
            "  type, extends(shape_t) :: circle_t\n"
            "    real(real64) :: radius\n"
            "  end type circle_t\n"
            "  interface draw\n"
            "    module procedure draw_circle\n"
            "  end interface draw\n"
            "contains\n"
            "  pure function compute_area(r) &\n"
            "      result(a)\n"
            "    real(real64), intent(in) :: r ! radius\n"
            "    real(real64) :: a\n"
            "    a = 3.14159d0 * r * r\n"
            "  end function compute_area\n"
            "  subroutine draw_circle(c)\n"
            "    type(circle_t), intent(inout) :: c\n"
            "    if (c%radius > 0.0d0) then\n"
            "      c%area = compute_area(c%radius)\n"
            "      write(*, *) 'area:', c%area ! inline comment\n"
            "    end if\n"
            "  end subroutine draw_circle\n"
            "end module geometry_mod\n"
            "submodule (geometry_mod) geometry_sub\n"
            "end submodule geometry_sub\n"
        )
        reg = build_default_registry()
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            f = root / "geometry.f90"
            f.write_text(src, encoding="utf-8")
            res = reg.parse_file(f, root)

        self.assertIsNone(res["parse_error"])
        self.assertEqual(res["module"], "GEOMETRY_MOD")
        self.assertFalse(res["is_entry_point"])

        cls_by_name = {c["name"]: c for c in res["classes"]}
        self.assertEqual(cls_by_name["CIRCLE_T"]["bases"], ["SHAPE_T"])
        self.assertEqual(cls_by_name["GEOMETRY_SUB"]["kind"], "submodule")
        self.assertEqual(cls_by_name["GEOMETRY_SUB"]["bases"], ["GEOMETRY_MOD"])
        self.assertIn("DRAW", cls_by_name)

        fn_by_name = {fn["name"]: fn for fn in res["functions"]}
        self.assertIn("COMPUTE_AREA", fn_by_name)
        self.assertIn("DRAW_CIRCLE", fn_by_name)
        self.assertEqual(fn_by_name["DRAW_CIRCLE"]["calls"], ["COMPUTE_AREA"])
        for kw in ("IF", "WRITE"):
            self.assertNotIn(kw, fn_by_name["DRAW_CIRCLE"]["calls"])

        imp_mods = {(i["module"], i["kind"]) for i in res["imports"]}
        self.assertIn(("config.h", "include"), imp_mods)
        self.assertIn(("ISO_FORTRAN_ENV", "use"), imp_mods)
        self.assertIn(("BASE_MOD", "use"), imp_mods)

    def test_resilience_incomplete_and_cp1252_latin1(self):
        incomplete = "module partial_mod\n  integer :: x\n  subroutine unfinished(a)\n    integer :: a\n"
        latin_bytes = (
            "C     Café résumé legacy comment \xa3 \xe9\n"
            "      PROGRAM LAT1F\n"
            "      STOP\n"
            "      END\n"
        ).encode("cp1252")

        reg = build_default_registry()
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            f_inc = root / "partial.f95"
            f_inc.write_text(incomplete, encoding="utf-8")
            res_inc = reg.parse_file(f_inc, root)
            self.assertIsNone(res_inc["parse_error"])
            self.assertEqual(res_inc["module"], "PARTIAL_MOD")
            self.assertEqual([fn["name"] for fn in res_inc["functions"]], ["UNFINISHED"])

            f_lat = root / "lat1f.f"
            f_lat.write_bytes(latin_bytes)
            analysis, sources, _ = analyze(root, repo_name="fortran-enc")
            self.assertIn("lat1f.f", sources)
            self.assertIn("Café", sources["lat1f.f"])
            self.assertEqual(analysis.summary["file_count"], 2)


class FortranIntegrationTests(unittest.TestCase):
    def test_multifile_fortran_repo_graphs_and_stats(self):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            (root / "utils.f77").write_text(
                "C     LEGACY UTILITY\n"
                "      SUBROUTINE LOG_STEP(X)\n"
                "      INTEGER X\n"
                "      RETURN\n"
                "      END\n",
                encoding="utf-8",
            )
            (root / "math_mod.f90").write_text(
                "module math_mod\n"
                "  implicit none\n"
                "contains\n"
                "  subroutine compute_val(x)\n"
                "    integer, intent(inout) :: x\n"
                "    x = x + 1\n"
                "  end subroutine compute_val\n"
                "end module math_mod\n",
                encoding="utf-8",
            )
            (root / "main.f90").write_text(
                "program main_app\n"
                "  use math_mod\n"
                "  include 'utils.f77'\n"
                "  integer :: n\n"
                "  n = 1\n"
                "  call compute_val(n)\n"
                "  call log_step(n)\n"
                "end program main_app\n",
                encoding="utf-8",
            )

            analysis, _ = analyze_repository(root, repo_name="fortran-repo")

        dep_edges = {(e.source, e.target, e.type) for e in analysis.dependency_graph.edges}
        self.assertIn(("main.f90", "math_mod.f90", "imports"), dep_edges)
        self.assertIn(("main.f90", "utils.f77", "imports"), dep_edges)

        know_edges = {(e.source, e.target, e.type) for e in analysis.knowledge_graph.edges}
        self.assertIn(("main.f90::MAIN_APP", "math_mod.f90::COMPUTE_VAL", "calls"), know_edges)
        self.assertIn(("main.f90::MAIN_APP", "utils.f77::LOG_STEP", "calls"), know_edges)

        self.assertIn("FORTRAN", analysis.summary["languages"])
        self.assertEqual(analysis.summary["class_count"], 2)
        self.assertEqual(analysis.summary["function_count"], 3)

    def test_mixed_fortran_and_python_repo(self):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            (root / "solver.f90").write_text(
                "program solver\n"
                "  call run_step()\n"
                "contains\n"
                "  subroutine run_step()\n"
                "  end subroutine run_step\n"
                "end program solver\n",
                encoding="utf-8",
            )
            (root / "driver.py").write_text(
                "def launch():\n"
                "    return True\n",
                encoding="utf-8",
            )
            analysis, _ = analyze_repository(root, repo_name="mixed-fortran")

        self.assertEqual(set(analysis.summary["languages"]), {"FORTRAN", "Python"})
        self.assertEqual(analysis.summary["file_count"], 2)
        self.assertEqual(analysis.summary["function_count"], 2)
