import asyncio
import json
import tempfile
import unittest
from pathlib import Path
from urllib.parse import urlencode

from app import source_store, store
from app.main import app
from app.services.analyzer import analyze
from app.services.dataflow_analyzer import analyze_dataflow
from app.services.session_persistence import hash_owner_token

_TEST_TOKEN = "test-dataflow-client-token-1234"


def _asgi_get(path: str, query: dict | None = None) -> tuple[int, dict]:
    qs = urlencode({k: v for k, v in (query or {}).items() if v is not None}).encode("utf-8")

    async def _call():
        status_code = 500
        body_chunks = []
        scope = {
            "type": "http",
            "asgi": {"version": "3.0"},
            "http_version": "1.1",
            "method": "GET",
            "scheme": "http",
            "path": path,
            "raw_path": path.encode("utf-8"),
            "query_string": qs,
            "headers": [(b"x-minusone-client-token", _TEST_TOKEN.encode("utf-8"))],
            "client": ("127.0.0.1", 12345),
            "server": ("127.0.0.1", 8000),
        }

        async def receive():
            return {"type": "http.request", "body": b"", "more_body": False}

        async def send(message):
            nonlocal status_code
            if message["type"] == "http.response.start":
                status_code = message["status"]
            elif message["type"] == "http.response.body":
                body_chunks.append(message.get("body", b""))

        await app(scope, receive, send)
        payload = json.loads(b"".join(body_chunks).decode("utf-8"))
        return status_code, payload

    return asyncio.run(_call())


class DataFlowAnalyzerTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        d = Path(tempfile.mkdtemp()) / "billing_repo"
        d.mkdir(parents=True)

        (d / "pricing.py").write_text(
            '''def calculate_total(price, quantity):
    subtotal = price * quantity
    tax = subtotal * 0.18
    total = subtotal + tax
    return total

def apply_reassignment(a):
    x = a + 1
    y = x * 2
    x = x + y
    return x

def overwrite_variable():
    z = 10
    z = 20
    return z
''',
            encoding="utf-8",
        )

        (d / "orders.py").write_text(
            '''from pricing import calculate_total

def place_order(unit_price, qty, vip=False):
    amount = calculate_total(unit_price, qty)
    if vip:
        discount = amount * 0.1
    else:
        discount = 0
    final_total = amount - discount
    return final_total
''',
            encoding="utf-8",
        )

        cls.result, cls.sources, cls.file_index = analyze(d, repo_name="billing_repo")
        cls.session_id = "77777777-7777-7777-7777-777777777777"
        store.save_session(cls.session_id, cls.result, owner_token_hash=hash_owner_token(_TEST_TOKEN))
        source_store.save_sources(cls.session_id, cls.sources, cls.file_index)

    def test_exact_calculate_total_data_flow_relationships_and_locations(self):
        bundle = analyze_dataflow(self.sources, self.result)
        fn = bundle["by_function"]["pricing.calculate_total"]
        nodes_by_id = {n["id"]: n for n in fn["nodes"]}
        edge_pairs = {
            (nodes_by_id[e["source"]]["label"], nodes_by_id[e["target"]]["label"])
            for e in fn["edges"]
        }

        expected = {
            ("price", "subtotal"),
            ("quantity", "subtotal"),
            ("subtotal", "tax"),
            ("subtotal", "total"),
            ("tax", "total"),
            ("total", "return total"),
        }
        self.assertEqual(edge_pairs, expected)

        for n in fn["nodes"]:
            self.assertEqual(n["file"], "pricing.py")
            self.assertIsNotNone(n["line_start"])
            self.assertIsNotNone(n["col_start"])

    def test_variable_reassignment_distinguishes_versions(self):
        bundle = analyze_dataflow(self.sources, self.result)
        fn = bundle["by_function"]["pricing.apply_reassignment"]
        nodes_by_id = {n["id"]: n for n in fn["nodes"]}
        x_nodes = [n for n in fn["nodes"] if n["variable"] == "x"]
        self.assertEqual(len(x_nodes), 2)
        self.assertEqual({n["version"] for n in x_nodes}, {1, 2})
        self.assertNotEqual(x_nodes[0]["line_start"], x_nodes[1]["line_start"])

        edge_pairs = {
            (nodes_by_id[e["source"]]["label"], nodes_by_id[e["target"]]["label"])
            for e in fn["edges"]
        }
        self.assertIn(("x", "y"), edge_pairs)
        self.assertIn(("x", "x (v2)"), edge_pairs)
        self.assertIn(("y", "x (v2)"), edge_pairs)
        self.assertIn(("x (v2)", "return x"), edge_pairs)
        self.assertNotIn(("x", "return x"), edge_pairs)

        # Pure overwrite does not link dead v1 into v2 or return
        ow = bundle["by_function"]["pricing.overwrite_variable"]
        ow_nodes = {n["id"]: n for n in ow["nodes"]}
        ow_pairs = {
            (ow_nodes[e["source"]]["label"], ow_nodes[e["target"]]["label"])
            for e in ow["edges"]
        }
        self.assertIn(("z (v2)", "return z"), ow_pairs)
        self.assertNotIn(("z", "return z"), ow_pairs)
        self.assertNotIn(("z", "z (v2)"), ow_pairs)

    def test_conditional_branch_merge_and_interprocedural_links(self):
        bundle = analyze_dataflow(self.sources, self.result)
        po = bundle["by_function"]["orders.place_order"]
        po_nodes = {n["id"]: n for n in po["nodes"]}
        po_pairs = {
            (po_nodes[e["source"]]["label"], po_nodes[e["target"]]["label"])
            for e in po["edges"]
        }
        # Both branches of discount flow into final_total
        self.assertIn(("discount", "final_total"), po_pairs)
        self.assertIn(("discount (v2)", "final_total"), po_pairs)
        self.assertIn(("unit_price", "calculate_total()"), po_pairs)
        self.assertIn(("calculate_total()", "amount"), po_pairs)

        cf = bundle["cross_function"]
        cf_nodes = {n["id"]: n for n in cf["nodes"]}
        cf_types = {
            (cf_nodes[e["source"]]["label"], cf_nodes[e["target"]]["label"], e["type"])
            for e in cf["edges"]
        }
        self.assertIn(("place_order()", "calculate_total()", "passes_argument"), cf_types)
        self.assertIn(("calculate_total()", "place_order()", "returns_data"), cf_types)

    def test_dataflow_api_endpoints_and_journey_trace(self):
        s_sum, summary = _asgi_get(f"/api/dataflow/{self.session_id}")
        self.assertEqual(s_sum, 200)
        self.assertEqual(summary["repo_name"], "billing_repo")
        self.assertGreaterEqual(len(summary["functions"]), 4)

        s_fn, fn_graph = _asgi_get(
            f"/api/dataflow/{self.session_id}/graph",
            {"scope": "function", "function_id": "pricing.calculate_total"},
        )
        self.assertEqual(s_fn, 200)
        self.assertEqual(len(fn_graph["nodes"]), 6)

        subtotal_node = next(n for n in fn_graph["nodes"] if n["label"] == "subtotal")
        s_j, journey = _asgi_get(
            f"/api/dataflow/{self.session_id}/journey",
            {
                "node_id": subtotal_node["id"],
                "scope": "function",
                "function_id": "pricing.calculate_total",
            },
        )
        self.assertEqual(s_j, 200)
        up_labels = {
            n["label"] for n in fn_graph["nodes"] if n["id"] in set(journey["upstream_ids"])
        }
        down_labels = {
            n["label"] for n in fn_graph["nodes"] if n["id"] in set(journey["downstream_ids"])
        }
        self.assertEqual(up_labels, {"price", "quantity"})
        self.assertEqual(down_labels, {"tax", "total", "return total"})
        self.assertTrue(journey["snippet"])

        # File and cross-function scopes
        self.assertEqual(
            _asgi_get(f"/api/dataflow/{self.session_id}/graph", {"scope": "file", "file_id": "pricing.py"})[0],
            200,
        )
        self.assertEqual(
            _asgi_get(f"/api/dataflow/{self.session_id}/graph", {"scope": "cross_function"})[0],
            200,
        )

        # Error handling
        self.assertEqual(
            _asgi_get(f"/api/dataflow/{self.session_id}/graph", {"scope": "invalid"})[0],
            400,
        )
        self.assertEqual(
            _asgi_get(f"/api/dataflow/{self.session_id}/journey", {"node_id": "missing"})[0],
            404,
        )
        self.assertEqual(
            _asgi_get("/api/dataflow/99999999-9999-9999-9999-999999999999")[0],
            404,
        )

    def test_syntax_errors_recorded_without_crashing(self):
        bundle = analyze_dataflow({
            "bad.py": "def broken(:\n    pass\n",
            "ok.py": "def inc(x):\n    y = x + 1\n    return y\n",
        })
        self.assertEqual(len(bundle["diagnostics"]), 1)
        self.assertIn("ok.inc", bundle["by_function"])


if __name__ == "__main__":
    unittest.main()
