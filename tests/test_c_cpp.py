"""Comprehensive unit and integration tests for C and C++ language support."""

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
from app.services.parsers.c_cpp_common import is_cpp_header
from app.services.parsers.c_parser import parse_c_source
from app.services.parsers.cpp_parser import parse_cpp_source
from app.services.symbol_navigator import locate_by_source, resolve_symbol
from app.services.workflow_analyzer import analyze_workflows


def _make_zip_bytes(files: dict[str, str], root_name: str = "repo") -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for rel_path, content in files.items():
            zf.writestr(f"{root_name}/{rel_path}", content.encode("utf-8"))
    return buf.getvalue()


class CParserUnitTests(unittest.TestCase):
    def test_registry_supports_c_and_cpp_extensions(self):
        reg = build_default_registry()
        for ext in (".c", ".h"):
            det = reg.detect_language(Path(f"sample{ext}"))
            self.assertTrue(det["supported"], f"{ext} should be supported")
            self.assertEqual(det["language_id"], "c")
        for ext in (".cpp", ".cc", ".cxx", ".hpp", ".hh", ".hxx"):
            det = reg.detect_language(Path(f"sample{ext}"))
            self.assertTrue(det["supported"], f"{ext} should be supported")
            self.assertEqual(det["language_id"], "cpp")

    def test_simple_and_parameterized_functions_and_calls(self):
        src = """
        #include <stdio.h>
        int helper(int x, const char *label) {
            printf("%s=%d\\n", label, x);
            return x * 2;
        }
        int compute(int a, int b) {
            size_t sz = sizeof(int);
            int sum = a + b + (int)sz;
            return helper(sum, "total");
        }
        """
        res = parse_c_source(src, "src/math.c")
        self.assertIsNone(res["parse_error"])
        self.assertEqual(res["language"], "C")
        fn_map = {f["name"]: f for f in res["functions"]}
        self.assertIn("helper", fn_map)
        self.assertIn("compute", fn_map)
        self.assertEqual(fn_map["helper"]["returns"], "int")
        self.assertEqual(fn_map["helper"]["params"], ["x", "label"])
        self.assertEqual(fn_map["helper"]["param_types"], ["int", "const char*"])
        self.assertIn("helper", fn_map["compute"]["calls"])
        # `sizeof` must NOT be classified as a function call
        self.assertNotIn("sizeof", fn_map["compute"]["calls"])

    def test_structs_unions_enums_typedefs_and_function_pointers(self):
        src = """
        typedef struct Point {
            double x;
            double y;
        } Point;

        typedef union DataValue {
            int i;
            float f;
        } DataValue;

        typedef enum ErrorCode {
            ERR_OK = 0,
            ERR_FAIL = 1
        } ErrorCode;

        typedef int (*HandlerFn)(int, const char*);

        static int counter = 0;
        const char *VERSION = "1.0.0";
        int (*global_hook)(int) = 0;

        #define MAX_ITEMS 64
        #define SAMPLE_H

        double point_norm(const Point *p) {
            double tmp = p->x + p->y;
            return tmp;
        }
        """
        res = parse_c_source(src, "include/types.c")
        self.assertIsNone(res["parse_error"])
        cls_map = {c["name"]: c for c in res["classes"]}
        self.assertEqual(cls_map["Point"]["kind"], "struct")
        self.assertEqual(len(cls_map["Point"]["fields"]), 2)
        self.assertEqual(cls_map["DataValue"]["kind"], "union")
        self.assertEqual(cls_map["ErrorCode"]["kind"], "enum")
        self.assertEqual(cls_map["HandlerFn"]["kind"], "typedef")
        self.assertTrue(cls_map["HandlerFn"]["is_function_pointer"])

        var_map = {v["name"]: v for v in res["variables"]}
        self.assertIn("counter", var_map)
        self.assertEqual(var_map["counter"]["scope"], "static")
        self.assertIn("VERSION", var_map)
        self.assertEqual(var_map["VERSION"]["type"], "const char*")
        self.assertIn("global_hook", var_map)
        self.assertTrue(var_map["global_hook"]["is_function_pointer"])
        self.assertIn("MAX_ITEMS", var_map)
        self.assertIn("ERR_OK", var_map)
        # Include guard with empty value must be filtered out
        self.assertNotIn("SAMPLE_H", var_map)

        # Function-to-struct type ref & local variable captured
        fn = next(f for f in res["functions"] if f["name"] == "point_norm")
        self.assertIn("Point", fn["type_references"])
        self.assertTrue(any(v["name"] == "tmp" for v in fn["local_variables"]))

    def test_declarations_vs_definitions_and_includes(self):
        hdr = """
        #ifndef VEC_H
        #define VEC_H
        #include <stdint.h>
        #include "base.h"
        int vec_add(int a, int b);
        #endif
        """
        res = parse_c_source(hdr, "include/vec.h")
        self.assertIsNone(res["parse_error"])
        inc_map = {i["module"]: i["include_kind"] for i in res["imports"]}
        self.assertEqual(inc_map["stdint.h"], "system")
        self.assertEqual(inc_map["base.h"], "local")
        fn = next(f for f in res["functions"] if f["name"] == "vec_add")
        self.assertTrue(fn["is_declaration"])

    def test_malformed_c_recovers_gracefully(self):
        src = """
        int valid_fn(int a) { return a + 1; }
        int broken_fn( {
            return ;
        """
        res = parse_c_source(src, "bad.c")
        self.assertIsNotNone(res["parse_error"])
        self.assertIn("Syntax error", res["parse_error"])
        self.assertIn("valid_fn", [f["name"] for f in res["functions"]])

    def test_empty_c_file(self):
        res = parse_c_source("   \n\t\n", "empty.c")
        self.assertTrue(res["empty_file"])
        self.assertIsNone(res["parse_error"])


class CppParserUnitTests(unittest.TestCase):
    def test_classes_inheritance_constructors_destructors_and_access(self):
        src = """
        #include <string>
        #include "entity.hpp"

        namespace engine::render {

        class Printable {
        public:
            virtual ~Printable() = default;
            virtual std::string render() const = 0;
        };

        class BaseNode {
        protected:
            int id;
        public:
            static int total_nodes;
        };

        class Sprite : public BaseNode, public Printable {
        private:
            std::string texture;
        public:
            Sprite(const std::string& tex) : texture(tex) {}
            ~Sprite() {}
            std::string render() const override {
                return format(texture);
            }
            void draw();
            void draw(int layer);
            Sprite operator+(const Sprite& other) const {
                return Sprite(texture);
            }
        private:
            std::string format(const std::string& t) const { return t; }
        };

        template <typename T>
        class Pool {
        public:
            T acquire();
        };

        template <typename T>
        T clamp_val(T v, T lo, T hi) {
            return v;
        }

        } // namespace engine::render

        int engine::render::BaseNode::total_nodes = 0;

        void engine::render::Sprite::draw() {
            render();
        }
        """
        res = parse_cpp_source(src, "src/sprite.cpp")
        self.assertIsNone(res["parse_error"])
        self.assertEqual(res["language"], "C++")
        self.assertIn("engine::render", res["namespaces"])

        cls_map = {c["name"]: c for c in res["classes"]}
        self.assertTrue(cls_map["Printable"]["is_abstract"])
        self.assertEqual(cls_map["Sprite"]["bases"], ["BaseNode", "Printable"])
        self.assertTrue(cls_map["Pool"]["is_template"])

        sprite_methods = {m["raw_name"]: m for m in cls_map["Sprite"]["methods"]}
        self.assertTrue(sprite_methods["Sprite"]["is_constructor"])
        self.assertTrue(sprite_methods["~Sprite"]["is_destructor"])
        self.assertTrue(sprite_methods["operator+"]["is_operator"])
        self.assertTrue(sprite_methods["render"]["is_virtual"])
        self.assertEqual(sprite_methods["format"]["visibility"], "private")

        # Overloaded methods disambiguated with distinct FQNs
        draw_methods = [m for m in cls_map["Sprite"]["methods"] if m["raw_name"] == "draw"]
        self.assertEqual(len(draw_methods), 2)
        self.assertNotEqual(draw_methods[0]["fqn"], draw_methods[1]["fqn"])

        # Out-of-line method preserves namespace
        ool = [f for f in res["functions"] if "Sprite::draw" in f["name"]]
        self.assertEqual(len(ool), 1)
        self.assertEqual(ool[0]["fqn"], "src.sprite.engine.render.Sprite.draw")
        self.assertIn("render", ool[0]["calls"])

        # Template function
        tmpl_fn = next(f for f in res["functions"] if f["name"] == "clamp_val")
        self.assertTrue(tmpl_fn["is_template"])

        # Static member variable
        var_names = {v["name"] for v in res["variables"]}
        self.assertIn("BaseNode::total_nodes", var_names)

    def test_cpp_header_disambiguation(self):
        c_hdr = "#ifndef FOO_H\n#define FOO_H\nstruct Foo { int a; };\nint foo_init(struct Foo *f);\n#endif\n"
        c_extern_hdr = (
            "#ifndef CJSON_H\n#define CJSON_H\n"
            '#ifdef __cplusplus\nextern "C" {\n#endif\n'
            "typedef struct cJSON { int type; } cJSON;\n"
            "cJSON *cJSON_Parse(const char *value);\n"
            '#ifdef __cplusplus\n}\n#endif\n#endif\n'
        )
        cpp_hdr = "#pragma once\n#include <vector>\nnamespace app { class Widget { public: void run(); }; }\n"
        cpp_constexpr_hdr = "#pragma once\nconstexpr int MAX_BUF = 256;\n"
        cpp_std_hdr = "#pragma once\nvoid log_msg(const std::string &s);\n"
        self.assertFalse(is_cpp_header(c_hdr))
        self.assertFalse(is_cpp_header(c_extern_hdr))
        self.assertTrue(is_cpp_header(cpp_hdr))
        self.assertTrue(is_cpp_header(cpp_constexpr_hdr))
        self.assertTrue(is_cpp_header(cpp_std_hdr))

    def test_deeply_nested_control_flow_does_not_recurse_overflow(self):
        # 250 nested if statements would exceed small recursion depths if unguarded
        opening = " ".join(f"if (x > {i}) {{" for i in range(250))
        closing = " ".join("}" for _ in range(250))
        src = f"int deep(int x) {{ {opening} return x; {closing} return 0; }}\n"
        res = parse_c_source(src, "deep.c")
        self.assertEqual(len(res["functions"]), 1)
        self.assertLessEqual(len(res["functions"][0]["control_flow"]), 120)

    def test_callgraph_endpoint_prioritizes_calls_and_inherits_over_defines(self):
        from app.models.schemas import Edge, Graph, Node, AnalysisResult

        nodes = [Node(id=f"file:f{i}.cpp", label=f"f{i}.cpp", type="file") for i in range(10)]
        fns = [Node(id=f"m.fn{i}", label=f"fn{i}", type="function") for i in range(10)]
        # Over 1000 defines edges alphabetically before calls
        edges = [
            Edge(source=f"file:f{i % 10}.cpp", target=f"m.fn{j % 10}", type="defines")
            for i in range(100) for j in range(12)
        ][:1100]
        # Add real call and inherit edges that would otherwise be dropped by [:1000]
        edges.append(Edge(source="m.fn0", target="m.fn1", type="calls"))
        edges.append(Edge(source="m.fn1", target="m.fn2", type="inherits"))

        result = AnalysisResult(
            architecture_map=Graph(nodes=[], edges=[]),
            dependency_graph=Graph(nodes=[], edges=[]),
            knowledge_graph=Graph(nodes=nodes + fns, edges=edges),
            summary={"repo_name": "big_cpp"},
        )
        sid = "c0ffee00-0000-4000-8000-000000000002"
        from app.services.session_persistence import hash_owner_token
        tok = "test-c-cpp-client-token-12345"
        store.save_session(sid, result, owner_token_hash=hash_owner_token(tok))
        client = TestClient(app, headers={"X-MinusOne-Client-Token": tok})
        resp = client.get(f"/api/insights/{sid}/callgraph")
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        edge_types = {e["type"] for e in body["edges"]}
        self.assertIn("calls", edge_types)
        self.assertIn("inherits", edge_types)
        node_ids = {n["id"] for n in body["nodes"]}
        for e in body["edges"]:
            self.assertIn(e["source"], node_ids)
            self.assertIn(e["target"], node_ids)

    def test_malformed_cpp_recovers_gracefully(self):
        src = """
        class Good { public: void ok() {} };
        class Broken { public: void fail( ;
        """
        res = parse_cpp_source(src, "bad.cpp")
        self.assertIsNotNone(res["parse_error"])
        self.assertIn("Good", [c["name"] for c in res["classes"]])


class FullPipelineCCppIntegrationTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app, headers={"X-MinusOne-Client-Token": "test-c-cpp-client-token-12345"})

    def test_c_repo_end_to_end_pipeline(self):
        c_files = {
            "include/math_ops.h": (
                '#ifndef MATH_OPS_H\n#define MATH_OPS_H\n'
                'typedef struct Vec2 { float x; float y; } Vec2;\n'
                'float vec_dot(const Vec2 *a, const Vec2 *b);\n'
                'float vec_scale(const Vec2 *a, float s);\n'
                '#endif\n'
            ),
            "include/a.h": '#ifndef A_H\n#define A_H\n#include "b.h"\n#endif\n',
            "include/b.h": '#ifndef B_H\n#define B_H\n#include "a.h"\n#endif\n',  # circular include!
            "src/math_ops.c": (
                '#include <math.h>\n'
                '#include "math_ops.h"\n'
                'float vec_dot(const Vec2 *a, const Vec2 *b) {\n'
                '    return a->x * b->x + a->y * b->y;\n'
                '}\n'
                'float vec_scale(const Vec2 *a, float s) {\n'
                '    if (s == 0.0f) return 0.0f;\n'
                '    return vec_dot(a, a) * s;\n'
                '}\n'
            ),
            "src/main.c": (
                '#include <stdio.h>\n'
                '#include "math_ops.h"\n'
                '#include "missing_optional.h"\n'
                'int main(void) {\n'
                '    Vec2 v = {1.0f, 2.0f};\n'
                '    float r = vec_scale(&v, 3.0f);\n'
                '    printf("%f\\n", r);\n'
                '    return 0;\n'
                '}\n'
            ),
        }

        zip_bytes = _make_zip_bytes(c_files, root_name="c_math_app")
        up = self.client.post(
            "/api/upload",
            files={"file": ("c_math_app.zip", zip_bytes, "application/zip")},
        )
        self.assertEqual(up.status_code, 200, up.text)
        sid = up.json()["session_id"]

        analysis_resp = self.client.get(f"/api/analysis/{sid}")
        self.assertEqual(analysis_resp.status_code, 200)
        data = analysis_resp.json()
        self.assertEqual(data["summary"]["languages"], ["C"])
        self.assertEqual(data["summary"]["file_count"], 5)
        self.assertGreaterEqual(data["summary"]["class_count"], 1)  # Vec2
        self.assertGreaterEqual(data["summary"]["function_count"], 4)

        # Header/source dependencies resolved without infinite loop on circular a.h <-> b.h
        dep_edges = {(e["source"], e["target"]) for e in data["dependency_graph"]["edges"]}
        self.assertIn(("src/main.c", "include/math_ops.h"), dep_edges)
        self.assertIn(("src/math_ops.c", "include/math_ops.h"), dep_edges)
        self.assertIn(("include/a.h", "include/b.h"), dep_edges)
        self.assertIn(("include/b.h", "include/a.h"), dep_edges)
        self.assertIn(("src/main.c", "pkg:stdio.h"), dep_edges)

        # Call graph API includes main -> vec_scale -> vec_dot
        cg = self.client.get(f"/api/insights/{sid}/callgraph")
        self.assertEqual(cg.status_code, 200)
        call_edges = [e for e in cg.json()["edges"] if e["type"] == "calls"]
        self.assertGreaterEqual(len(call_edges), 2)

        # Files & Source API
        files_resp = self.client.get(f"/api/analysis/{sid}/files")
        self.assertEqual(files_resp.status_code, 200)
        paths = {f["path"] for f in files_resp.json()["files"]}
        self.assertIn("src/main.c", paths)
        self.assertIn("include/math_ops.h", paths)

        src_resp = self.client.get(f"/api/analysis/{sid}/source", params={"path": "src/main.c"})
        self.assertEqual(src_resp.status_code, 200)
        self.assertEqual(src_resp.json()["language"], "c")
        self.assertIn("vec_scale", src_resp.json()["content"])

        # Impact analysis works on include/math_ops.h
        imp = self.client.post(f"/api/insights/{sid}/impact", json={"node_id": "include/math_ops.h"})
        self.assertEqual(imp.status_code, 200)
        affected_ids = {item["id"] for item in imp.json()["affected_by_change"]}
        self.assertIn("src/main.c", affected_ids)
        self.assertIn("src/math_ops.c", affected_ids)

        # Workflows generated for C main()
        wf = self.client.get(f"/api/workflows/{sid}")
        self.assertEqual(wf.status_code, 200)
        self.assertGreaterEqual(wf.json()["total_workflows"], 1)
        self.assertIn("C", wf.json()["languages"])

        # Source-to-symbol navigation
        nav = self.client.get(f"/api/navigation/{sid}/locate", params={"path": "src/math_ops.c", "line": 4})
        self.assertEqual(nav.status_code, 200)
        self.assertEqual(nav.json()["symbol"]["name"], "vec_dot")

        # Data flow extracts C function/variable nodes via cross-language adapter
        df = self.client.get(f"/api/dataflow/{sid}")
        self.assertEqual(df.status_code, 200)
        self.assertGreater(df.json()["total_nodes"], 0)
        self.assertEqual(df.json()["diagnostics"], [])

        # AI context includes C structs, functions & header dependencies
        result_obj = store.get_session(sid)
        ctx = _build_context(result_obj)
        self.assertIn("Languages detected: C", ctx)
        self.assertIn("Vec2", ctx)
        self.assertIn("src/main.c → include/math_ops.h [imports]", ctx)

    def test_cpp_repo_and_mixed_language_repo_end_to_end(self):
        repo = Path(tempfile.mkdtemp()) / "mixed_engine"
        (repo / "include").mkdir(parents=True)
        (repo / "src").mkdir(parents=True)
        (repo / "py").mkdir(parents=True)
        (repo / "web").mkdir(parents=True)

        # C++ header using `.h` extension should be detected & parsed as C++
        (repo / "include" / "shape.h").write_text(
            "#pragma once\n"
            "#include <string>\n"
            "namespace gfx {\n"
            "class Shape {\n"
            "public:\n"
            "    virtual ~Shape() = default;\n"
            "    virtual double area() const = 0;\n"
            "};\n"
            "}\n",
            encoding="utf-8",
        )
        (repo / "include" / "rect.hpp").write_text(
            '#pragma once\n'
            '#include "shape.h"\n'
            "namespace gfx {\n"
            "class Rect : public Shape {\n"
            "public:\n"
            "    Rect(double w, double h) : w_(w), h_(h) {}\n"
            "    double area() const override { return w_ * h_; }\n"
            "private:\n"
            "    double w_, h_;\n"
            "};\n"
            "}\n",
            encoding="utf-8",
        )
        (repo / "src" / "main.cpp").write_text(
            '#include <iostream>\n'
            '#include "rect.hpp"\n'
            "int main() {\n"
            "    gfx::Rect r(3.0, 4.0);\n"
            "    return (int)r.area();\n"
            "}\n",
            encoding="utf-8",
        )
        (repo / "src" / "util.c").write_text(
            "int c_add(int a, int b) { return a + b; }\n",
            encoding="utf-8",
        )
        (repo / "py" / "bridge.py").write_text(
            "def call_engine(x):\n    return x * 2\n",
            encoding="utf-8",
        )
        (repo / "web" / "app.js").write_text(
            "export function renderDashboard() { return true; }\n",
            encoding="utf-8",
        )
        (repo / "src" / "Broken.cxx").write_text(
            "class Partial { public: void ok() {} };\nclass Oops { void f( ;\n",
            encoding="utf-8",
        )

        result, sources, file_index = analyze(repo, repo_name="mixed_engine")
        sid = "c0ffee00-0000-4000-8000-000000000001"
        store.save_session(sid, result)
        source_store.save_sources(sid, sources, file_index)

        s = result.summary
        self.assertEqual(s["analysis_status"], "partial")  # Broken.cxx parse error
        for lang in ("C", "C++", "Python", "JavaScript"):
            self.assertIn(lang, s["languages"])

        # `.h` header with C++ content tagged as `cpp` in file index
        idx_map = {f["path"]: f for f in file_index}
        self.assertEqual(idx_map["include/shape.h"]["language"], "cpp")
        self.assertEqual(idx_map["src/util.c"]["language"], "c")

        # Inheritance edge Rect -> Shape exists
        inherit_edges = [
            e for e in result.knowledge_graph.edges if e.type == "inherits"
        ]
        self.assertTrue(
            any("Rect" in e.source and "Shape" in e.target for e in inherit_edges),
            f"Expected Rect inherits Shape in {inherit_edges}",
        )

        # Navigation & workflows work in mixed repo
        wf_bundle = analyze_workflows(sources, result)
        self.assertGreaterEqual(wf_bundle["total_workflows"], 1)
        loc = locate_by_source(sid, "src/main.cpp", 4, result)
        self.assertIsNotNone(loc)
        self.assertEqual(loc["symbol"]["name"], "main")
        rect_res = resolve_symbol(sid, "include.rect.gfx.Rect", result)
        self.assertIsNotNone(rect_res)
        self.assertEqual(rect_res["symbol"]["language"], "C++")

        # Data flow still extracts Python data flow without failing on C/C++
        df_bundle = analyze_dataflow(sources, result)
        self.assertGreater(df_bundle["total_nodes"], 0)


if __name__ == "__main__":
    unittest.main()
