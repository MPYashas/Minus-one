"""Regression tests for Upgrade 08: Tree-sitter JS/JSX/TS/TSX AST parsing,
relative import resolution, call graphs, JSX/TSX Data Flow, and capabilities.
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
from app.services.dataflow_analyzer import analyze_dataflow
from app.services.graph_builder import _resolve_js_import_to_file
from app.services.parsers.registry import build_default_registry


def _make_zip(files: dict[str, str]) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for path, content in files.items():
            zf.writestr(path, content)
    return buf.getvalue()


class JsTsAstUpgradeTests(unittest.TestCase):
    def test_relative_import_resolution_and_root_boundary(self):
        file_set = {
            "src/index.js",
            "src/math.js",
            "src/utils/index.ts",
            "src/components/Panel.tsx",
            "src/services/user.ts",
        }
        self.assertEqual(_resolve_js_import_to_file("src/index.js", "./math.js", file_set), "src/math.js")
        self.assertEqual(_resolve_js_import_to_file("src/index.js", "./math", file_set), "src/math.js")
        self.assertEqual(_resolve_js_import_to_file("src/index.js", "./utils", file_set), "src/utils/index.ts")
        self.assertEqual(_resolve_js_import_to_file("src/utils/index.ts", "../services/user.js", file_set), "src/services/user.ts")
        self.assertEqual(_resolve_js_import_to_file("src/index.js", "./components/Panel", file_set), "src/components/Panel.tsx")
        self.assertIsNone(_resolve_js_import_to_file("src/index.js", "./missing", file_set))
        # Must never resolve outside repository root
        self.assertIsNone(_resolve_js_import_to_file("src/index.js", "../../etc/passwd", file_set))

    def test_javascript_multifile_imports_calls_classes_and_arrows(self):
        repo = Path(tempfile.mkdtemp()) / "js_app"
        (repo / "src" / "utils").mkdir(parents=True)
        (repo / "src" / "utils" / "index.js").write_text(
            "export const doubleIt = (x) => x * 2;\n",
            encoding="utf-8",
        )
        (repo / "src" / "math.js").write_text(
            "import { doubleIt } from './utils';\n"
            "export class Accumulator {\n"
            "  constructor(seed) { this.total = seed; }\n"
            "  add(val) {\n"
            "    this.total += doubleIt(val);\n"
            "    return this.total;\n"
            "  }\n"
            "}\n"
            "export function computeList(items) {\n"
            "  const acc = new Accumulator(0);\n"
            "  for (const n of items) { acc.add(n); }\n"
            "  return acc.total;\n"
            "}\n",
            encoding="utf-8",
        )
        (repo / "src" / "main.js").write_text(
            "import { computeList as runCalc } from './math.js';\n"
            "import './missing_optional';\n"
            "export function main(input) {\n"
            "  return runCalc(input);\n"
            "}\n",
            encoding="utf-8",
        )

        result, parsed = analyze_repository(repo, "js_app")
        dep_edges = {(e.source, e.target) for e in result.dependency_graph.edges}
        self.assertIn(("src/main.js", "src/math.js"), dep_edges)
        self.assertIn(("src/math.js", "src/utils/index.js"), dep_edges)
        # Missing relative import must not create external pkg node
        self.assertFalse(any(n.id.startswith("pkg:.") for n in result.dependency_graph.nodes))

        call_edges = {(e.source, e.target) for e in result.knowledge_graph.edges if e.type == "calls"}
        self.assertIn(("src.main.main", "src.math.computeList"), call_edges)
        self.assertIn(("src.math.computeList", "src.math.Accumulator"), call_edges)
        self.assertIn(("src.math.Accumulator", "src.utils.index.doubleIt"), call_edges)
        # No duplicate edges
        raw_kg_edges = [(e.source, e.target, e.type) for e in result.knowledge_graph.edges]
        self.assertEqual(len(raw_kg_edges), len(set(raw_kg_edges)))

        # Verify source locations & call_details confidence
        math_info = parsed.files["src/math.js"].parse_info
        fn_map = {f["name"]: f for f in math_info["functions"]}
        self.assertGreater(fn_map["computeList"]["line"], 1)
        self.assertEqual(fn_map["computeList"]["params"], ["items"])
        kinds = {d["target"]: d["confidence"] for d in fn_map["computeList"]["call_details"]}
        self.assertEqual(kinds.get("Accumulator"), "confirmed")
        self.assertEqual(kinds.get("acc.add"), "approximate")

    def test_typescript_multifile_services_classes_and_calls(self):
        repo = Path(tempfile.mkdtemp()) / "ts_app"
        (repo / "src").mkdir(parents=True)
        (repo / "src" / "service.ts").write_text(
            "export class UserService {\n"
            "  findScore(id: number): number {\n"
            "    if (id <= 0) throw new Error('bad id');\n"
            "    return id * 10;\n"
            "  }\n"
            "}\n"
            "export const processUsers = (ids: number[]): number => {\n"
            "  const svc = new UserService();\n"
            "  let sum = 0;\n"
            "  for (const id of ids) { sum += svc.findScore(id); }\n"
            "  return sum;\n"
            "};\n",
            encoding="utf-8",
        )
        (repo / "src" / "main.ts").write_text(
            "import { processUsers } from './service';\n"
            "export function main(ids: number[]): number {\n"
            "  return processUsers(ids);\n"
            "}\n",
            encoding="utf-8",
        )

        result, _ = analyze_repository(repo, "ts_app")
        dep_edges = {(e.source, e.target) for e in result.dependency_graph.edges}
        self.assertIn(("src/main.ts", "src/service.ts"), dep_edges)

        call_edges = {(e.source, e.target) for e in result.knowledge_graph.edges if e.type == "calls"}
        self.assertIn(("src.main.main", "src.service.processUsers"), call_edges)
        self.assertIn(("src.service.processUsers", "src.service.UserService"), call_edges)

    def test_jsx_and_tsx_components_and_dataflow(self):
        repo = Path(tempfile.mkdtemp()) / "react_app"
        (repo / "src").mkdir(parents=True)
        (repo / "src" / "Button.jsx").write_text(
            "import React from 'react';\n"
            "export function ActionButton({ label, onClick }) {\n"
            "  const text = label.trim();\n"
            "  return <button onClick={onClick}>{text}</button>;\n"
            "}\n",
            encoding="utf-8",
        )
        (repo / "src" / "App.jsx").write_text(
            "import { ActionButton } from './Button.jsx';\n"
            "export const App = ({ items }) => {\n"
            "  const count = items.length;\n"
            "  return <ActionButton label={String(count)} onClick={() => {}} />;\n"
            "};\n",
            encoding="utf-8",
        )
        (repo / "src" / "Panel.tsx").write_text(
            "import React from 'react';\n"
            "export interface PanelProps { title: string }\n"
            "export function Panel({ title }: PanelProps) {\n"
            "  const upper = title.toUpperCase();\n"
            "  return <section>{upper}</section>;\n"
            "}\n",
            encoding="utf-8",
        )
        (repo / "src" / "Root.tsx").write_text(
            "import { Panel } from './Panel';\n"
            "export function Root({ name }: { name: string }) {\n"
            "  const heading = name.trim();\n"
            "  return <Panel title={heading} />;\n"
            "}\n",
            encoding="utf-8",
        )

        result, parsed = analyze_repository(repo, "react_app")
        dep_edges = {(e.source, e.target) for e in result.dependency_graph.edges}
        self.assertIn(("src/App.jsx", "src/Button.jsx"), dep_edges)
        self.assertIn(("src/Root.tsx", "src/Panel.tsx"), dep_edges)
        self.assertIn(("src/Button.jsx", "pkg:react"), dep_edges)

        call_edges = {(e.source, e.target) for e in result.knowledge_graph.edges if e.type == "calls"}
        self.assertIn(("src.App.App", "src.Button.ActionButton"), call_edges)
        self.assertIn(("src.Root.Root", "src.Panel.Panel"), call_edges)

        df = analyze_dataflow(parsed.sources, result, parsed_repo=parsed)
        df_names = {f["name"]: f for f in df["functions"]}
        self.assertIn("ActionButton", df_names)
        self.assertIn("App", df_names)
        self.assertIn("Panel", df_names)
        self.assertIn("Root", df_names)
        self.assertEqual(df_names["Panel"]["confidence"], "approximate")
        self.assertGreater(df["total_nodes"], 0)

    def test_capability_metadata_and_fastapi_integration(self):
        reg = build_default_registry().describe_registry()
        by_id = {entry["id"]: entry for entry in reg["supported"]}
        for lang_id in ("javascript", "jsx", "typescript", "tsx"):
            caps = by_id[lang_id]["capabilities"]
            levels = by_id[lang_id]["capability_levels"]
            self.assertTrue(caps["call_graph"])
            self.assertTrue(caps["dataflow"])
            self.assertEqual(levels["call_graph"], "native_ast")
            self.assertEqual(levels["dataflow"], "approximate")

        _request_buckets.clear()
        client = TestClient(app, headers={"X-MinusOne-Client-Token": "test-js-ts-ast-token-123456"})
        zbytes = _make_zip({
            "package.json": "{\"name\": \"ts-app\"}\n",
            "src/helper.ts": "export function formatName(s: string): string { return s.trim(); }\n",
            "src/index.ts": (
                "import { formatName } from './helper';\n"
                "export function greet(name: string): string { return formatName(name); }\n"
            ),
        })
        up = client.post("/api/upload", files={"file": ("ts.zip", zbytes, "application/zip")})
        self.assertEqual(up.status_code, 200)
        sid = up.json()["session_id"]

        analysis = client.get(f"/api/analysis/{sid}").json()
        self.assertIn(["src/index.ts", "src/helper.ts"], [[e["source"], e["target"]] for e in analysis["dependency_graph"]["edges"]])
        self.assertIn(["src.index.greet", "src.helper.formatName"], [[e["source"], e["target"]] for e in analysis["knowledge_graph"]["edges"] if e["type"] == "calls"])

        imp = client.post(f"/api/insights/{sid}/impact", json={"node_id": "src.helper.formatName"})
        self.assertEqual(imp.status_code, 200)
        affected_ids = {item["id"] for item in imp.json()["affected_by_change"]}
        self.assertIn("src.index.greet", affected_ids)
