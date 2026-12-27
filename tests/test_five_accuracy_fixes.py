"""Regression tests for the five targeted backend language accuracy fixes."""

from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

from app.services.analyzer import analyze_repository
from app.services.dataflow_analyzer import analyze_dataflow
from app.services.workflow_analyzer import analyze_workflows


def _build_and_analyze(files: dict[str, str], name: str = "test_repo"):
    with tempfile.TemporaryDirectory(prefix=f"minusone_{name}_") as tmp:
        root = Path(tmp)
        for rel, content in files.items():
            fp = root / rel
            fp.parent.mkdir(parents=True, exist_ok=True)
            fp.write_text(content.lstrip("\n"), encoding="utf-8")
        analysis, parsed = analyze_repository(root, repo_name=name)
        wf = analyze_workflows(parsed.sources, analysis, parsed_repo=parsed)
        df = analyze_dataflow(parsed.sources, analysis, parsed_repo=parsed)
        return analysis, parsed, wf, df


class TestFix1JsTsWorkflows(unittest.TestCase):
    def test_single_line_and_long_and_try_catch_and_multiple_returns(self):
        long_body = "\n".join(f"  const v{i} = x + {i};" for i in range(34))
        _, _, wf, _ = _build_and_analyze({
            "src/ops.js": f"""
export function compact(x) {{ if (x > 0) {{ return 1; }} for (let i = 0; i < 3; i++) {{ ping(i); }} return 0; }}

export function nestedAndTry(a, b) {{
  if (a > 0) {{
    if (b > 0) {{
      return a + b;
    }} else {{
      return a - b;
    }}
  }}
  try {{
    risky(a);
  }} catch (err) {{
    throw new Error("boom");
  }} finally {{
    cleanup();
  }}
  return 0;
}}

export function longFn(x) {{
{long_body}
  if (v33 > 10) {{
    return v33;
  }}
  return 0;
}}
"""
        }, "js_wf")

        by_name = {w["name"]: wf["workflows_by_id"][w["id"]] for w in wf["workflows"]}
        self.assertIn("compact", by_name)
        compact_types = {n["type"] for n in by_name["compact"]["nodes"]}
        self.assertTrue({"start", "condition", "loop", "function_call", "return", "end"} <= compact_types)

        self.assertIn("nestedAndTry", by_name)
        nt_types = {n["type"] for n in by_name["nestedAndTry"]["nodes"]}
        self.assertTrue({"start", "condition", "try", "exception", "function_call", "return", "end"} <= nt_types)
        self.assertGreaterEqual(sum(1 for n in by_name["nestedAndTry"]["nodes"] if n["type"] == "return"), 3)

        self.assertIn("longFn", by_name)
        long_types = {n["type"] for n in by_name["longFn"]["nodes"]}
        self.assertIn("condition", long_types)
        self.assertGreaterEqual(sum(1 for n in by_name["longFn"]["nodes"] if n["type"] == "return"), 2)
        self.assertEqual(by_name["longFn"]["confidence"], "approximate")

    def test_classes_constructors_ts_and_jsx_tsx_handlers(self):
        _, _, wf, _ = _build_and_analyze({
            "src/calc.ts": """
export class Calculator {
  private factor: number;
  constructor(factor: number) {
    this.factor = factor;
  }
  scale(x: number): number {
    if (x < 0) {
      return 0;
    }
    return x * this.factor;
  }
  reset(): void {
    this.factor = 1;
  }
}
""",
            "src/Panel.tsx": """
import React from "react";
export function Panel({ onSave }: { onSave: (v: string) => void }) {
  const handlePress = (val: string) => {
    if (val) {
      onSave(val);
    }
  };
  return <button onClick={() => handlePress("ok")}>Save</button>;
}
""",
        }, "ts_tsx_wf")

        names = [w["name"] for w in wf["workflows"]]
        self.assertEqual(len(names), len(set(names)), f"Duplicate workflow names: {names}")
        self.assertIn("Calculator.constructor", names)
        self.assertIn("Calculator.scale", names)
        self.assertIn("Calculator.reset", names)
        self.assertIn("Panel", names)
        self.assertIn("handlePress", names)

        by_name = {w["name"]: wf["workflows_by_id"][w["id"]] for w in wf["workflows"]}
        scale_types = {n["type"] for n in by_name["Calculator.scale"]["nodes"]}
        self.assertTrue({"start", "condition", "return", "end"} <= scale_types)
        hp_types = {n["type"] for n in by_name["handlePress"]["nodes"]}
        self.assertTrue({"start", "condition", "function_call", "end"} <= hp_types)


class TestFix2JsTsDataFlowMethods(unittest.TestCase):
    def test_js_ts_class_methods_constructors_and_disambiguation(self):
        _, _, _, df = _build_and_analyze({
            "src/formatter.js": """
export class Formatter {
  constructor(prefix) {
    this.prefix = prefix;
  }
  helper(v) {
    const clean = v * 2;
    return clean;
  }
  format(val) {
    const scaled = this.helper(val);
    return scaled;
  }
}

export class Other {
  helper(z) {
    return z + 100;
  }
}

export function topLevel(n) {
  const out = n + 1;
  return out;
}
""",
            "src/ledger.ts": """
import { Formatter } from "./formatter";

export class Ledger {
  compute(amount: number): number {
    const fmt = new Formatter("usd");
    const res = fmt.format(amount);
    return res;
  }
}
""",
        }, "js_ts_df")

        fn_names = [f["name"] for f in df["functions"]]
        self.assertIn("Formatter.constructor", fn_names)
        self.assertIn("Formatter.helper", fn_names)
        self.assertIn("Formatter.format", fn_names)
        self.assertIn("Other.helper", fn_names)
        self.assertIn("topLevel", fn_names)
        self.assertIn("Ledger.compute", fn_names)

        # No duplicate extraction
        self.assertEqual(len(fn_names), len(set(fn_names)))
        # Class itself is not a function
        self.assertNotIn("Formatter", fn_names)
        self.assertNotIn("Ledger", fn_names)

        # Approximate confidence preserved
        for f in df["functions"]:
            self.assertEqual(f["confidence"], "approximate")

        # Constructor assigns parameter to this.prefix
        ctor_fqn = next(f["fqn"] for f in df["functions"] if f["name"] == "Formatter.constructor")
        ctor_vars = {n.get("variable") for n in df["by_function"][ctor_fqn]["nodes"]}
        self.assertIn("prefix", ctor_vars)
        self.assertIn("this.prefix", ctor_vars)

        # Formatter.format -> Formatter.helper (NOT Other.helper)
        fmt_format_fqn = next(f["fqn"] for f in df["functions"] if f["name"] == "Formatter.format")
        fmt_helper_fqn = next(f["fqn"] for f in df["functions"] if f["name"] == "Formatter.helper")
        other_helper_fqn = next(f["fqn"] for f in df["functions"] if f["name"] == "Other.helper")
        cross_edges = df["cross_function"]["edges"]
        self.assertTrue(
            any(e["source"] == f"df_fn:{fmt_format_fqn}" and e["target"] == f"df_fn:{fmt_helper_fqn}" for e in cross_edges)
        )
        self.assertFalse(
            any(e["source"] == f"df_fn:{fmt_format_fqn}" and e["target"] == f"df_fn:{other_helper_fqn}" for e in cross_edges)
        )


class TestFix3PythonAliasedImports(unittest.TestCase):
    def test_python_aliased_module_and_symbol_and_circular(self):
        analysis, _, _, _ = _build_and_analyze({
            "pkg/__init__.py": "",
            "pkg/alpha.py": """
def compute(x):
    return x + 1

def unique_alpha(x):
    return x * 2
""",
            "pkg/beta.py": """
def compute(x):
    return x - 1
""",
            "pkg/cyc_a.py": """
from pkg.cyc_b import b_fn as bf

def a_fn(n):
    return bf(n)
""",
            "pkg/cyc_b.py": """
from pkg.cyc_a import a_fn as af

def b_fn(n):
    if n <= 0:
        return 0
    return af(n - 1)
""",
            "main.py": """
import pkg.alpha as al
from pkg.beta import compute as beta_compute
from pkg.alpha import unique_alpha

def run(v):
    x = al.compute(v)
    y = beta_compute(x)
    return unique_alpha(y)
""",
        }, "py_alias")

        calls = {
            (e.source, e.target)
            for e in analysis.knowledge_graph.edges
            if e.type == "calls"
        }
        # Module alias: al.compute -> pkg.alpha.compute (NOT pkg.beta.compute)
        self.assertIn(("main.run", "pkg.alpha.compute"), calls)
        # Direct symbol alias: beta_compute -> pkg.beta.compute
        self.assertIn(("main.run", "pkg.beta.compute"), calls)
        # Unaliased import still works
        self.assertIn(("main.run", "pkg.alpha.unique_alpha"), calls)
        # Circular aliased imports
        self.assertIn(("pkg.cyc_a.a_fn", "pkg.cyc_b.b_fn"), calls)
        self.assertIn(("pkg.cyc_b.b_fn", "pkg.cyc_a.a_fn"), calls)


class TestFix4JavaCSharpDuplicateCalls(unittest.TestCase):
    def test_java_and_csharp_calls_originate_from_methods_only(self):
        analysis, _, _, _ = _build_and_analyze({
            "src/Base.java": "package app;\npublic class Base {}\n",
            "src/Helper.java": """
package app;
public class Helper {
    public int scale(int x) { return x * 2; }
}
""",
            "src/Main.java": """
package app;
public class Main extends Base {
    private Helper h;
    public Main() {
        this.h = new Helper();
        init();
    }
    public void init() {
        h.scale(1);
    }
    public int run(int n) {
        return h.scale(n);
    }
}
""",
            "Services/Calc.cs": """
namespace Demo.Services {
    public class CalcBase {}
    public class Calc : CalcBase {
        public int Scale(int x) { return x * 2; }
    }
}
""",
            "Program.cs": """
using Demo.Services;
namespace Demo {
    public class Program {
        public Program() { Init(); }
        public void Init() { new Calc().Scale(1); }
        public static void Main(string[] args) {
            new Calc().Scale(2);
        }
    }
}
""",
        }, "java_cs_calls")

        kg_edges = [(e.source, e.target, e.type) for e in analysis.knowledge_graph.edges]
        call_edges = [(s, t) for s, t, tp in kg_edges if tp == "calls"]

        # Java: method nodes emit calls, class node does NOT
        self.assertIn(("app.Main.run", "app.Helper.scale"), call_edges)
        self.assertIn(("app.Main.init", "app.Helper.scale"), call_edges)
        self.assertIn(("app.Main.Main", "app.Main.init"), call_edges)
        self.assertNotIn(("app.Main", "app.Helper.scale"), call_edges)
        # Java inheritance preserved
        self.assertTrue(any(s == "app.Main" and tp == "inherits" for s, _, tp in kg_edges))

        # C#: method nodes emit calls, class node does NOT
        self.assertIn(("Demo.Program.Main(string[])", "Demo.Services.Calc.Scale(int)"), call_edges)
        self.assertIn(("Demo.Program.Init()", "Demo.Services.Calc.Scale(int)"), call_edges)
        self.assertNotIn(("Demo.Program", "Demo.Services.Calc.Scale(int)"), call_edges)
        # C# inheritance preserved
        self.assertTrue(any(s == "Demo.Services.Calc" and tp == "inherits" for s, _, tp in kg_edges))


class TestFix5FortranDuplicatePrograms(unittest.TestCase):
    def test_single_program_and_two_programs_and_module_procedures(self):
        _, _, wf1, _ = _build_and_analyze({
            "mod.f90": """
module m
contains
  subroutine s1()
  end subroutine s1
  function f1(x) result(y)
    integer, intent(in) :: x
    integer :: y
    y = x + 1
  end function f1
end module m
""",
            "main.f90": """
program main
  use m
  call s1()
  stop
end program main
""",
        }, "fort_single")

        main_wfs = [w for w in wf1["workflows"] if w["name"].upper() == "MAIN"]
        self.assertEqual(len(main_wfs), 1)
        wf_ids = [w["id"] for w in wf1["workflows"]]
        self.assertEqual(len(wf_ids), len(set(wf_ids)))
        detail = wf1["workflows_by_id"][main_wfs[0]["id"]]
        self.assertTrue(any(n["type"] == "function_call" for n in detail["nodes"]))

        # Two separate PROGRAM units remain distinct
        _, _, wf2, _ = _build_and_analyze({
            "prog_a.f90": "program alpha\n  call work_a()\n  stop\nend program alpha\n",
            "prog_b.f90": "program beta\n  call work_b()\n  stop\nend program beta\n",
        }, "fort_two")
        names2 = [w["name"].upper() for w in wf2["workflows"]]
        self.assertEqual(sorted(names2), ["ALPHA", "BETA"])


if __name__ == "__main__":
    unittest.main()
