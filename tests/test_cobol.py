"""Comprehensive unit and integration tests for COBOL language support."""

from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

from app.services.analyzer import analyze, analyze_repository
from app.services.parsers.cobol_adapter import CobolLanguageParser
from app.services.parsers.registry import build_default_registry


class CobolRegistryTests(unittest.TestCase):
    def test_cobol_extensions_registered_case_insensitive(self):
        reg = build_default_registry()
        for ext in (".cob", ".cbl", ".cpy", ".pco", ".cobol", ".COB", ".CBL", ".CPY", ".PCO", ".COBOL"):
            path = Path(f"SAMPLE{ext}")
            det = reg.detect_language(path)
            self.assertEqual(det["category"], "supported", f"Expected supported for {ext}")
            self.assertTrue(det["supported"])
            self.assertEqual(det["language_id"], "cobol")
            parser = reg.get_parser(path)
            self.assertIsInstance(parser, CobolLanguageParser)


class CobolParserUnitTests(unittest.TestCase):
    def test_fixed_format_comments_continuations_and_extraction(self):
        src = (
            "000100 IDENTIFICATION DIVISION.                                         SEQ1\n"
            "000200 PROGRAM-ID. PAYROLL1.                                            SEQ2\n"
            "000300* Fixed-format asterisk comment                                   SEQ3\n"
            "000400/ Fixed-format slash comment                                      SEQ4\n"
            "000500 DATA DIVISION.                                                   SEQ5\n"
            "000600 WORKING-STORAGE SECTION.                                         SEQ6\n"
            "000700 01  WS-EMP-RECORD.                                               SEQ7\n"
            "000800     05  WS-EMP-ID        PIC 9(6) COMP-3.                        SEQ8\n"
            "000900     05  WS-EMP-CODE      REDEFINES WS-EMP-ID PIC X(4).           SEQ9\n"
            "001000 77  WS-TITLE             PIC X(20) VALUE 'HELLO                  SEQA\n"
            "001100-                         ' WORLD'.                               SEQB\n"
            "001200 88  WS-IS-ACTIVE         VALUE 'Y'.                              SEQC\n"
            "001300     COPY EMPCPY OF COPYLIB REPLACING ==:TAG:== BY ==WS==.        SEQD\n"
            "001400 PROCEDURE DIVISION.                                              SEQE\n"
            "001500 MAIN-LOGIC SECTION.                                              SEQF\n"
            "001600 INIT-PARA.                                                       SEQG\n"
            "001700     PERFORM                                                      SEQH\n"
            "001800-        CALC-PAY THRU CALC-END.                                  SEQI\n"
            "001900     PERFORM UNTIL WS-EMP-ID > 0                                  SEQJ\n"
            "002000         CONTINUE                                                 SEQK\n"
            "002100     END-PERFORM.                                                 SEQL\n"
            "002200     CALL 'TAXCALC'.                                              SEQM\n"
            "002300     CALL WS-DYNAMIC-PGM.                                         SEQN\n"
            "002400     EXEC SQL INCLUDE SQLCA END-EXEC.                             SEQO\n"
            "002500     EXEC CICS SEND MAP('M1') END-EXEC.                           SEQP\n"
            "002600     STOP RUN.                                                    SEQQ\n"
            "002700 CALC-PAY.                                                        SEQR\n"
            "002800     GO TO CALC-END.                                              SEQS\n"
            "002900 CALC-END.                                                        SEQT\n"
            "003000     EXIT.                                                        SEQU\n"
            "003100 END PROGRAM PAYROLL1.                                            SEQV\n"
        )
        reg = build_default_registry()
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            f = root / "PAYROLL1.cbl"
            f.write_text(src, encoding="utf-8")
            res = reg.parse_file(f, root)

        self.assertIsNotNone(res)
        self.assertIsNone(res["parse_error"])
        self.assertEqual(res["language_id"], "cobol")
        self.assertEqual(res["module"], "PAYROLL1")
        self.assertTrue(res["is_entry_point"])

        # Program identity
        self.assertEqual(len(res["classes"]), 1)
        self.assertEqual(res["classes"][0]["name"], "PAYROLL1")
        self.assertEqual(res["classes"][0]["line"], 2)
        self.assertEqual(res["classes"][0]["end_line"], 31)

        # Procedure section tracked separately from paragraph functions
        self.assertEqual([s["name"] for s in res["sections"]], ["MAIN-LOGIC"])
        self.assertEqual(
            [(fn["name"], fn["line"], fn["end_line"]) for fn in res["functions"]],
            [
                ("INIT-PARA", 16, 26),
                ("CALC-PAY", 27, 28),
                ("CALC-END", 29, 30),
            ],
        )

        # Data items
        vars_by_name = {v["name"]: v for v in res["variables"]}
        self.assertEqual(vars_by_name["WS-EMP-RECORD"]["level"], "01")
        self.assertEqual(vars_by_name["WS-EMP-ID"]["level"], "05")
        self.assertEqual(vars_by_name["WS-EMP-ID"]["pic"], "9(6)")
        self.assertEqual(vars_by_name["WS-EMP-ID"]["usage"], "COMP-3")
        self.assertEqual(vars_by_name["WS-EMP-CODE"]["redefines"], "WS-EMP-ID")
        self.assertEqual(vars_by_name["WS-TITLE"]["level"], "77")
        self.assertEqual(vars_by_name["WS-IS-ACTIVE"]["level"], "88")

        # Imports: COPY, static CALL, dynamic CALL, EXEC SQL INCLUDE
        imp_by_mod = {i["module"]: i for i in res["imports"]}
        self.assertEqual(imp_by_mod["EMPCPY"]["kind"], "copybook")
        self.assertEqual(imp_by_mod["TAXCALC"]["kind"], "call")
        self.assertFalse(imp_by_mod["TAXCALC"].get("is_dynamic", False))
        self.assertEqual(imp_by_mod["WS-DYNAMIC-PGM"]["kind"], "call")
        self.assertTrue(imp_by_mod["WS-DYNAMIC-PGM"].get("is_dynamic"))
        self.assertEqual(imp_by_mod["SQLCA"]["kind"], "sql_include")

        # Calls & PERFORM THRU range preservation
        init_fn = res["functions"][0]
        self.assertIn("CALC-PAY", init_fn["calls"])
        self.assertNotIn("CALC-END", init_fn["calls"])
        self.assertEqual(init_fn["thru_ranges"], [{"from": "CALC-PAY", "to": "CALC-END", "line": 17}])
        self.assertIn("TAXCALC", init_fn["calls"])
        self.assertIn("CICS:SEND", init_fn["calls"])
        self.assertIn("CALC-END", res["functions"][1]["calls"])

    def test_free_format_inline_comments(self):
        src = (
            ">>SOURCE FORMAT FREE\n"
            "IDENTIFICATION DIVISION.\n"
            "PROGRAM-ID. FREEPGM.\n"
            "DATA DIVISION.\n"
            "WORKING-STORAGE SECTION.\n"
            "01 WS-COUNT PIC 9(4). *> counter\n"
            "PROCEDURE DIVISION.\n"
            "START-UP. *> entry paragraph\n"
            "    PERFORM DO-WORK *> inline comment\n"
            "    GOBACK.\n"
            "DO-WORK.\n"
            "    EXIT.\n"
        )
        reg = build_default_registry()
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            f = root / "FREEPGM.cob"
            f.write_text(src, encoding="utf-8")
            res = reg.parse_file(f, root)

        self.assertIsNone(res["parse_error"])
        self.assertEqual(res["module"], "FREEPGM")
        self.assertEqual([fn["name"] for fn in res["functions"]], ["START-UP", "DO-WORK"])
        self.assertEqual(res["functions"][0]["calls"], ["DO-WORK"])
        self.assertEqual(res["variables"][0]["name"], "WS-COUNT")

    def test_resilience_incomplete_and_cp1252_latin1(self):
        incomplete = "       IDENTIFICATION DIVISION.\n       PROGRAM-ID. BROKEN\n       MOVE A TO B\n"
        latin_bytes = (
            "       IDENTIFICATION DIVISION.\n"
            "       PROGRAM-ID. LAT1PGM.\n"
            "      * Café résumé legacy comment \xa3 \xe9\n"
            "       PROCEDURE DIVISION.\n"
            "       MAIN-PARA.\n"
            "           STOP RUN.\n"
        ).encode("cp1252")

        reg = build_default_registry()
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            f_inc = root / "BROKEN.cbl"
            f_inc.write_text(incomplete, encoding="utf-8")
            res_inc = reg.parse_file(f_inc, root)
            self.assertIsNone(res_inc["parse_error"])
            self.assertEqual(res_inc["module"], "BROKEN")

            f_lat = root / "LAT1PGM.cbl"
            f_lat.write_bytes(latin_bytes)
            analysis, sources, _ = analyze(root, repo_name="legacy-enc")
            self.assertIn("LAT1PGM.cbl", sources)
            self.assertIn("Café", sources["LAT1PGM.cbl"])
            self.assertEqual(analysis.summary["file_count"], 2)


class CobolIntegrationTests(unittest.TestCase):
    def test_multifile_cobol_repo_graphs_and_stats(self):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            (root / "COPYBOOK.cpy").write_text(
                "       01  WS-SHARED-REC.\n"
                "           05  WS-EMP-ID        PIC 9(6).\n",
                encoding="utf-8",
            )
            (root / "SUBPROG.cbl").write_text(
                "       IDENTIFICATION DIVISION.\n"
                "       PROGRAM-ID. SUBPROG.\n"
                "       PROCEDURE DIVISION USING WS-EMP-ID.\n"
                "       CALC-TAX.\n"
                "           GOBACK.\n",
                encoding="utf-8",
            )
            (root / "MAIN.cbl").write_text(
                "       IDENTIFICATION DIVISION.\n"
                "       PROGRAM-ID. MAINPROG.\n"
                "       DATA DIVISION.\n"
                "       WORKING-STORAGE SECTION.\n"
                "           COPY COPYBOOK.\n"
                "       77  WS-TOTAL             PIC 9(7)V99.\n"
                "       PROCEDURE DIVISION.\n"
                "       MAIN-SEC SECTION.\n"
                "       INIT-PARA.\n"
                "           PERFORM PROCESS-PARA.\n"
                "           CALL 'SUBPROG'.\n"
                "           STOP RUN.\n"
                "       PROCESS-PARA.\n"
                "           GO TO DONE-PARA.\n"
                "       DONE-PARA.\n"
                "           EXIT.\n",
                encoding="utf-8",
            )

            analysis, _ = analyze_repository(root, repo_name="cobol-repo")

        dep_edges = {(e.source, e.target, e.type) for e in analysis.dependency_graph.edges}
        self.assertIn(("MAIN.cbl", "COPYBOOK.cpy", "imports"), dep_edges)
        self.assertIn(("MAIN.cbl", "SUBPROG.cbl", "imports"), dep_edges)

        know_edges = {(e.source, e.target, e.type) for e in analysis.knowledge_graph.edges}
        self.assertIn(("MAIN.cbl::INIT-PARA", "MAIN.cbl::PROCESS-PARA", "calls"), know_edges)
        self.assertIn(("MAIN.cbl::PROCESS-PARA", "MAIN.cbl::DONE-PARA", "calls"), know_edges)
        self.assertIn(("MAIN.cbl::INIT-PARA", "SUBPROG.cbl::SUBPROG", "calls"), know_edges)

        # Stats: 2 programs, 4 paragraphs (MAIN-SEC not double-counted as a function), 3 vars
        self.assertIn("COBOL", analysis.summary["languages"])
        self.assertEqual(analysis.summary["class_count"], 2)
        self.assertEqual(analysis.summary["function_count"], 4)
        self.assertEqual(analysis.summary["variable_count"], 3)
        self.assertEqual(analysis.summary["import_count"], 2)

    def test_mixed_cobol_and_python_repo(self):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            (root / "BATCH.cob").write_text(
                "       IDENTIFICATION DIVISION.\n"
                "       PROGRAM-ID. BATCH1.\n"
                "       PROCEDURE DIVISION.\n"
                "       RUN-STEP.\n"
                "           STOP RUN.\n",
                encoding="utf-8",
            )
            (root / "bridge.py").write_text(
                "def trigger_batch():\n"
                "    return 'ok'\n",
                encoding="utf-8",
            )
            analysis, _ = analyze_repository(root, repo_name="mixed-repo")

        self.assertEqual(set(analysis.summary["languages"]), {"COBOL", "Python"})
        self.assertEqual(analysis.summary["file_count"], 2)
        self.assertEqual(analysis.summary["function_count"], 2)
