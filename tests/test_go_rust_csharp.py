"""Comprehensive unit and integration tests for Go, Rust, and C# language support."""

from __future__ import annotations

import io
import tempfile
import unittest
import zipfile
from pathlib import Path

from fastapi.testclient import TestClient

from app import source_store, store
from app.main import app
from app.routers.ai import _build_context
from app.services.analyzer import analyze
from app.services.dataflow_analyzer import analyze_dataflow
from app.services.parsers import build_default_registry
from app.services.parsers.csharp_parser import parse_csharp_source
from app.services.parsers.go_parser import parse_go_source
from app.services.parsers.rust_parser import parse_rust_source
from app.services.symbol_navigator import locate_by_source, resolve_symbol
from app.services.workflow_analyzer import analyze_workflows


def _make_zip_bytes(files: dict[str, str], root_name: str = "repo") -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for rel_path, content in files.items():
            zf.writestr(f"{root_name}/{rel_path}", content.encode("utf-8"))
    return buf.getvalue()


class RegistryPhase2Tests(unittest.TestCase):
    def test_registry_supports_go_rust_csharp(self):
        reg = build_default_registry()
        for ext, expected_id in (
            (".go", "go"),
            (".rs", "rust"),
            (".cs", "csharp"),
        ):
            det = reg.detect_language(Path(f"sample{ext}"))
            self.assertTrue(det["supported"], f"{ext} should be supported")
            self.assertEqual(det["language_id"], expected_id)

        for meta_file in ("go.mod", "Cargo.toml", "App.csproj", "App.sln"):
            det = reg.detect_language(Path(meta_file))
            self.assertEqual(det["category"], "config_or_asset")


class GoParserUnitTests(unittest.TestCase):
    def test_go_structs_interfaces_methods_generics_and_concurrency(self):
        src = '''package main

import (
    "fmt"
    h "net/http"
    . "strings"
)

const MaxWorkers = 8
var DefaultPort int = 8080

type Reader interface {
    Read(buf []byte) (int, error)
}

type Closer interface {
    Close() error
}

type ReadCloser interface {
    Reader
    Closer
}

type Base struct {
    ID string
}

type Server[T any] struct {
    Base
    Addr string
    item T
}

type HandlerFunc = func(w h.ResponseWriter)

func (s *Server[T]) Start(opts ...string) (bool, error) {
    ch := make(chan string, 1)
    defer s.cleanup()
    go func() {
        ch <- ToUpper("ready")
    }()
    select {
    case msg := <-ch:
        fmt.Println(msg)
    }
    return true, nil
}

func (s *Server[T]) cleanup() {
    if false {
        panic("boom")
    }
}

func main() {
    srv := &Server[int]{Addr: ":8080"}
    srv.Start("fast")
}
'''
        res = parse_go_source(src, "cmd/server/main.go")
        self.assertIsNone(res["parse_error"])
        self.assertEqual(res["language"], "Go")
        self.assertTrue(res["is_entry_point"])
        self.assertEqual(res["go_package"], "main")

        # Imports (standard, aliased, dot)
        imp_mods = {i["module"]: i for i in res["imports"]}
        self.assertIn("fmt", imp_mods)
        self.assertEqual(imp_mods["net/http"]["alias"], "h")
        self.assertTrue(imp_mods["strings"].get("wildcard"))

        # Structs, interfaces, embedded types, type alias, generics
        cls_map = {c["name"]: c for c in res["classes"]}
        self.assertEqual(cls_map["Server"]["kind"], "struct")
        self.assertTrue(cls_map["Server"].get("is_template"))
        self.assertIn("Base", cls_map["Server"]["bases"])
        self.assertEqual(cls_map["ReadCloser"]["kind"], "interface")
        self.assertIn("Reader", cls_map["ReadCloser"]["bases"])
        self.assertEqual(cls_map["HandlerFunc"]["kind"], "type_alias")

        # Methods & receiver relationship
        fn_map = {f["name"]: f for f in res["functions"]}
        self.assertIn("Start", fn_map)
        self.assertEqual(fn_map["Start"]["parent_class"], "Server")
        self.assertEqual(fn_map["Start"]["receiver"], "*Server")
        self.assertTrue(fn_map["Start"]["returns"].startswith("(bool"))
        conc = fn_map["Start"]["concurrency"]
        self.assertEqual(conc["goroutines"], 1)
        self.assertEqual(conc["defers"], 1)
        self.assertTrue(conc["has_select"])
        self.assertTrue(conc["has_closures"])
        self.assertTrue(fn_map["cleanup"]["concurrency"]["has_panic_recover"])

        # Vars & consts
        var_names = {v["name"] for v in res["variables"]}
        self.assertIn("MaxWorkers", var_names)
        self.assertIn("DefaultPort", var_names)

    def test_go_malformed_file_reports_error_without_crashing(self):
        res = parse_go_source("package broken\nfunc bad( { return", "broken.go")
        self.assertIsNotNone(res["parse_error"])


class RustParserUnitTests(unittest.TestCase):
    def test_rust_structs_enums_traits_impls_macros_and_async(self):
        src = '''use std::collections::HashMap;
mod helper;

pub const MAX_SIZE: usize = 1024;
static COUNTER: u32 = 0;

pub trait Processor: Clone {
    type Output;
    fn process(&self, input: &str) -> Self::Output;
}

#[derive(Debug, Clone)]
pub struct Engine<T> {
    pub data: T,
}

pub enum State {
    Idle,
    Running,
}

pub union RawValue {
    i: i32,
    f: f32,
}

pub type EngineMap = HashMap<String, Engine<i32>>;

impl<T: Clone> Processor for Engine<T> {
    type Output = String;

    fn process(&self, input: &str) -> Self::Output {
        match input.len() {
            0 => String::from("empty"),
            _ => helper_fmt(input),
        }
    }
}

impl<T> Engine<T> {
    pub async fn run_async(&mut self) -> bool {
        let _ok = unsafe { true };
        let f = |x: i32| x + 1;
        f(1) > 1
    }
}

fn helper_fmt(s: &str) -> String {
    println!("{}", s);
    s.to_string()
}

macro_rules! say_hi {
    () => { println!("hi"); };
}

#[test]
fn test_engine() {
    assert_eq!(1, 1);
}

fn main() {
    let _e = Engine { data: 1 };
    helper_fmt("start");
}
'''
        res = parse_rust_source(src, "src/main.rs")
        self.assertIsNone(res["parse_error"])
        self.assertEqual(res["language"], "Rust")
        self.assertTrue(res["is_entry_point"])

        imp_types = {i["type"] for i in res["imports"]}
        self.assertIn("rust_use", imp_types)
        self.assertIn("rust_mod", imp_types)

        cls_map = {c["name"]: c for c in res["classes"]}
        self.assertEqual(cls_map["Engine"]["kind"], "struct")
        self.assertIn("Processor", cls_map["Engine"]["bases"])
        self.assertEqual(cls_map["State"]["kind"], "enum")
        self.assertEqual(cls_map["RawValue"]["kind"], "union")
        self.assertEqual(cls_map["Processor"]["kind"], "trait")
        self.assertEqual(cls_map["EngineMap"]["kind"], "type_alias")

        fn_map = {f["name"]: f for f in res["functions"]}
        self.assertIn("process", fn_map)
        self.assertEqual(fn_map["process"]["trait_impl"], "Processor")
        self.assertTrue(fn_map["process"]["rust_metadata"]["has_match"])
        self.assertTrue(fn_map["run_async"]["is_async"])
        self.assertTrue(fn_map["run_async"]["rust_metadata"]["has_unsafe_block"])
        self.assertTrue(fn_map["run_async"]["rust_metadata"]["has_closures"])
        self.assertTrue(fn_map["test_engine"].get("is_test"))
        self.assertIn("say_hi!", fn_map)

        var_names = {v["name"] for v in res["variables"]}
        self.assertIn("MAX_SIZE", var_names)
        self.assertIn("COUNTER", var_names)


class CSharpParserUnitTests(unittest.TestCase):
    def test_csharp_oop_records_async_extensions_and_main(self):
        src = '''using System;
using System.Threading.Tasks;

namespace Acme.Shop;

public interface IPayable
{
    Task<bool> PayAsync(decimal amount);
}

public record OrderRecord(int Id, decimal Total);

public abstract class BaseService
{
    public string Name { get; set; } = "base";
    public event EventHandler? Changed;
}

public sealed partial class PaymentService : BaseService, IPayable
{
    private readonly string _provider = "stripe";

    public PaymentService() {}

    public async Task<bool> PayAsync(decimal amount)
    {
        if (amount <= 0)
        {
            throw new ArgumentException("invalid");
        }
        return await ChargeAsync(amount);
    }

    public bool Pay(int cents)
    {
        return cents > 0;
    }

    private async Task<bool> ChargeAsync(decimal amount)
    {
        await Task.Delay(1);
        return true;
    }

    public class Receipt
    {
        public string TxId { get; init; } = "tx_1";
    }
}

public static class StringExtensions
{
    public static string Shout(this string value)
    {
        return value.ToUpper();
    }
}

public class Program
{
    public static void Main(string[] args)
    {
        var svc = new PaymentService();
        svc.Pay(100);
    }
}
'''
        res = parse_csharp_source(src, "src/Program.cs")
        self.assertIsNone(res["parse_error"])
        self.assertEqual(res["language"], "C#")
        self.assertTrue(res["is_entry_point"])
        self.assertEqual(res["package"], "Acme.Shop")

        cls_map = {c["name"]: c for c in res["classes"]}
        self.assertEqual(cls_map["IPayable"]["kind"], "interface")
        self.assertEqual(cls_map["OrderRecord"]["kind"], "record")
        self.assertTrue(cls_map["BaseService"]["is_abstract"])
        self.assertTrue(cls_map["PaymentService"]["is_sealed"])
        self.assertTrue(cls_map["PaymentService"]["is_partial"])
        self.assertIn("BaseService", cls_map["PaymentService"]["bases"])
        self.assertIn("IPayable", cls_map["PaymentService"]["bases"])
        self.assertIn("Receipt", cls_map)

        fn_map = {f["name"]: f for f in res["functions"]}
        self.assertTrue(fn_map["PayAsync"]["is_async"])
        self.assertIn("ChargeAsync", fn_map["PayAsync"]["calls"])
        self.assertTrue(fn_map["Shout"].get("is_extension_method"))
        self.assertTrue(fn_map["Main"]["is_static"])


class Phase2IntegrationTests(unittest.TestCase):
    def test_mixed_repo_go_rust_csharp_python_full_pipeline(self):
        repo = Path(tempfile.mkdtemp()) / "phase2_polyglot"
        (repo / "cmd").mkdir(parents=True)
        (repo / "internal" / "store").mkdir(parents=True)
        (repo / "src").mkdir(parents=True)
        (repo / "dotnet" / "Api").mkdir(parents=True)

        # Go module + internal import + external import
        (repo / "go.mod").write_text(
            "module github.com/acme/demo\n\ngo 1.22\n\nrequire (\n    github.com/gin-gonic/gin v1.9.1\n)\n",
            encoding="utf-8",
        )
        (repo / "internal" / "store" / "db.go").write_text(
            'package store\n\nfunc Save(item string) bool { return len(item) > 0 }\n',
            encoding="utf-8",
        )
        (repo / "cmd" / "main.go").write_text(
            'package main\n\nimport (\n    "fmt"\n    "github.com/acme/demo/internal/store"\n)\n\nfunc main() {\n    store.Save("ok")\n    fmt.Println("done")\n}\n',
            encoding="utf-8",
        )

        # Rust Cargo.toml + mod resolution
        (repo / "Cargo.toml").write_text(
            '[package]\nname = "demo_rs"\nversion = "0.1.0"\nedition = "2021"\n\n[dependencies]\nserde = "1.0"\n',
            encoding="utf-8",
        )
        (repo / "src" / "util.rs").write_text(
            "pub fn greet(name: &str) -> bool { !name.is_empty() }\n",
            encoding="utf-8",
        )
        (repo / "src" / "main.rs").write_text(
            'mod util;\nuse serde::Serialize;\n\nfn main() {\n    util::greet("minus");\n}\n',
            encoding="utf-8",
        )

        # C# .csproj + files
        (repo / "dotnet" / "Api" / "Api.csproj").write_text(
            '<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFramework>net8.0</TargetFramework>\n  </PropertyGroup>\n  <ItemGroup>\n    <PackageReference Include="Newtonsoft.Json" Version="13.0.3" />\n  </ItemGroup>\n</Project>\n',
            encoding="utf-8",
        )
        (repo / "dotnet" / "Api" / "Program.cs").write_text(
            'using System;\nnamespace Acme.Api;\npublic class Program { public static void Main() { Console.WriteLine("hi"); } }\n',
            encoding="utf-8",
        )

        # Python file
        (repo / "script.py").write_text("def run():\n    return 42\n", encoding="utf-8")

        result, sources, file_index = analyze(repo, repo_name="phase2_polyglot")
        sid = "99999999-9999-9999-9999-999999999999"
        store.save_session(sid, result)
        source_store.save_sources(sid, sources, file_index)

        s = result.summary
        self.assertEqual(s["analysis_status"], "complete")
        for lang in ("Go", "Rust", "C#", "Python"):
            self.assertIn(lang, s["languages"])

        # Project metadata extracted
        meta = s["project_metadata"]
        self.assertEqual(meta["go_modules"][0]["module"], "github.com/acme/demo")
        self.assertEqual(meta["cargo_packages"][0]["name"], "demo_rs")
        self.assertIn("serde", meta["cargo_packages"][0]["dependencies"])
        self.assertEqual(meta["csharp_projects"][0]["name"], "Api")
        self.assertEqual(meta["csharp_projects"][0]["target_frameworks"], ["net8.0"])

        # Internal Go and Rust dependency edges resolved
        dep_edges = {(e.source, e.target) for e in result.dependency_graph.edges}
        self.assertIn(("cmd/main.go", "internal/store/db.go"), dep_edges)
        self.assertIn(("cmd/main.go", "pkg:fmt"), dep_edges)
        self.assertIn(("src/main.rs", "src/util.rs"), dep_edges)
        self.assertIn(("src/main.rs", "pkg:serde"), dep_edges)

        # Workflows generated for Go, Rust, C#, and Python
        wf_bundle = analyze_workflows(sources, result)
        wf_langs = {w["language"] for w in wf_bundle["workflows"]}
        self.assertIn("Go", wf_langs)
        self.assertIn("Rust", wf_langs)
        self.assertIn("C#", wf_langs)

        # AI context includes project metadata
        ctx = _build_context(result)
        self.assertIn("github.com/acme/demo", ctx)
        self.assertIn("demo_rs", ctx)
        self.assertIn("Api (net8.0", ctx)

        # Navigation resolves Go, Rust, C# symbols
        located_go = locate_by_source(sid, "internal/store/db.go", 3, result)
        self.assertIsNotNone(located_go)
        resolved_cs = resolve_symbol(sid, "Acme.Api.Program", result)
        self.assertIsNotNone(resolved_cs)

        # Data flow reports honest limitation without crashing
        df_bundle = analyze_dataflow(sources, result)
        self.assertIsInstance(df_bundle["total_nodes"], int)

    def test_upload_zip_api_with_go_rust_csharp(self):
        client = TestClient(app, headers={"X-MinusOne-Client-Token": "test-go-rust-cs-token-12345"})
        data = _make_zip_bytes({
            "go.mod": "module example.com/app\ngo 1.22\n",
            "main.go": "package main\nfunc main() {}\n",
            "lib.rs": "pub fn add(a: i32, b: i32) -> i32 { a + b }\n",
            "App.cs": "public class App { public static void Main() {} }\n",
        })
        resp = client.post(
            "/api/upload",
            files={"file": ("phase2.zip", data, "application/zip")},
        )
        self.assertEqual(resp.status_code, 200, resp.text)
        sid = resp.json()["session_id"]
        res = client.get(f"/api/analysis/{sid}")
        self.assertEqual(res.status_code, 200)
        summary = res.json()["summary"]
        for lang in ("Go", "Rust", "C#"):
            self.assertIn(lang, summary["languages"])

    def test_rust_grouped_and_super_use_and_csproj_project_references(self):
        repo = Path(tempfile.mkdtemp()) / "phase25_refs"
        (repo / "src" / "sub").mkdir(parents=True)
        (repo / "Core").mkdir(parents=True)
        (repo / "Api").mkdir(parents=True)

        # Rust crate with grouped use & super::
        (repo / "Cargo.toml").write_text(
            '[package]\nname = "refs_demo"\nversion = "0.1.0"\n',
            encoding="utf-8",
        )
        (repo / "src" / "config.rs").write_text("pub fn load() -> bool { true }\n", encoding="utf-8")
        (repo / "src" / "util.rs").write_text("pub fn fmt_ok() -> bool { true }\n", encoding="utf-8")
        (repo / "src" / "lib.rs").write_text(
            "mod config;\nmod util;\nmod sub;\nuse crate::{config, util};\n",
            encoding="utf-8",
        )
        (repo / "src" / "sub" / "mod.rs").write_text(
            "use super::util;\npub fn run() { util::fmt_ok(); }\n",
            encoding="utf-8",
        )

        # C# solution with ProjectReference + expression-bodied method
        (repo / "Core" / "Core.csproj").write_text(
            '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>net8.0</TargetFramework></PropertyGroup></Project>',
            encoding="utf-8",
        )
        (repo / "Core" / "MathUtil.cs").write_text(
            "namespace Demo.Core;\npublic static class MathUtil { public static int Double(int x) => Add(x, x); public static int Add(int a, int b) => a + b; }\n",
            encoding="utf-8",
        )
        (repo / "Api" / "Api.csproj").write_text(
            '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>net8.0</TargetFramework></PropertyGroup><ItemGroup><ProjectReference Include="..\\Core\\Core.csproj" /></ItemGroup></Project>',
            encoding="utf-8",
        )
        (repo / "Api" / "Program.cs").write_text(
            "using Demo.Core;\nnamespace Demo.Api;\npublic class Program { public static void Main() { MathUtil.Double(2); } }\n",
            encoding="utf-8",
        )

        result, _sources, _index = analyze(repo, repo_name="phase25_refs")
        dep_edges = {(e.source, e.target) for e in result.dependency_graph.edges}
        self.assertIn(("src/lib.rs", "src/config.rs"), dep_edges)
        self.assertIn(("src/lib.rs", "src/util.rs"), dep_edges)
        self.assertIn(("src/sub/mod.rs", "src/util.rs"), dep_edges)

        arch_edges = {(e.source, e.target) for e in result.architecture_map.edges}
        self.assertIn(("Api", "Core"), arch_edges)

        # Expression-bodied method in C# should NOT be marked as declaration-only
        double_node = next(n for n in result.knowledge_graph.nodes if n.label == "Double")
        self.assertFalse(double_node.metadata.get("is_declaration", False))

    def test_all_eight_languages_mixed_with_isolated_errors(self):
        repo = Path(tempfile.mkdtemp()) / "all_langs"
        repo.mkdir(parents=True)

        (repo / "app.py").write_text("def py_main():\n    return 1\n", encoding="utf-8")
        (repo / "util.js").write_text("export function jsHelper() { return 2; }\n", encoding="utf-8")
        (repo / "types.ts").write_text("export class TsModel {}\n", encoding="utf-8")
        (repo / "Main.java").write_text("public class Main { public static void main(String[] a) {} }\n", encoding="utf-8")
        (repo / "calc.c").write_text("int c_add(int a, int b) { return a + b; }\n", encoding="utf-8")
        (repo / "vec.cpp").write_text("class Vec { public: int len() const { return 3; } };\n", encoding="utf-8")
        (repo / "svc.go").write_text("package main\nfunc GoMain() int { return 4 }\n", encoding="utf-8")
        (repo / "bad.go").write_text("package bad\nfunc broken( {\n", encoding="utf-8")
        (repo / "lib.rs").write_text("pub fn rs_fn() -> i32 { 5 }\n", encoding="utf-8")
        (repo / "bad.rs").write_text("pub fn broken( { \n", encoding="utf-8")
        (repo / "App.cs").write_text("public class App { public static void Main() {} }\n", encoding="utf-8")
        (repo / "Bad.cs").write_text("public class Bad { void f( {\n", encoding="utf-8")

        result, sources, _index = analyze(repo, repo_name="all_langs")
        s = result.summary
        self.assertEqual(s["analysis_status"], "partial")
        for lang in ("Python", "JavaScript", "TypeScript", "Java", "C", "C++", "Go", "Rust", "C#"):
            self.assertIn(lang, s["languages"])

        err_files = {e["file"] for e in s["parse_errors"]}
        self.assertEqual(err_files, {"bad.go", "bad.rs", "Bad.cs"})

        # Pure Go/Rust/C# repo emits honest Data Flow capability diagnostic
        go_only_sources = {"main.go": "package main\nfunc main() {}\n"}
        df_go = analyze_dataflow(go_only_sources, None)
        self.assertEqual(df_go["total_nodes"], 0)
        self.assertTrue(any("Go, Rust, C#" in d["error"] for d in df_go["diagnostics"]))

        # Mixed repo with Python analyzes Python Data Flow without error
        df_mixed = analyze_dataflow(sources, result)
        self.assertIsInstance(df_mixed["total_nodes"], int)


if __name__ == "__main__":
    unittest.main()
