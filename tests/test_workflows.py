import asyncio
import json
import tempfile
import unittest
from pathlib import Path

from app import source_store, store
from app.main import app
from app.services.analyzer import analyze
from app.services.session_persistence import hash_owner_token
from app.services.workflow_analyzer import analyze_workflows

_TEST_TOKEN = "test-workflows-client-token-1234"


def _asgi_get(path: str) -> tuple[int, dict]:
    """Invoke the FastAPI ASGI app directly for HTTP routing and serialization tests."""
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
            "query_string": b"",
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


class WorkflowAnalyzerTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.repo_dir = Path(tempfile.mkdtemp()) / "order_app"
        (cls.repo_dir / "services").mkdir(parents=True)

        (cls.repo_dir / "main.py").write_text(
            '''from services.orders import place_order

def main():
    sample_order = {"items": [{"price": 10}, {"price": 20}], "valid": True}
    receipt = place_order(sample_order)
    return receipt

if __name__ == "__main__":
    main()
''',
            encoding="utf-8",
        )

        (cls.repo_dir / "services" / "__init__.py").write_text("", encoding="utf-8")

        (cls.repo_dir / "services" / "orders.py").write_text(
            '''from services.payments import process_payment

def _format_cents(amount):
    return int(amount * 100)

def validate_order(order):
    if not order.get("valid"):
        return False
    return True

def calculate_total(items):
    total = 0
    for item in items:
        total += item["price"]
    tax = total * 0.1
    return total + tax

def place_order(order):
    if validate_order(order):
        total = calculate_total(order["items"])
        try:
            tx = process_payment(total)
            return {"status": "ok", "tx": tx, "total": total}
        except ValueError as err:
            return {"status": "failed", "error": str(err)}
    else:
        return {"status": "invalid"}
''',
            encoding="utf-8",
        )

        (cls.repo_dir / "services" / "payments.py").write_text(
            '''def process_payment(amount):
    if amount <= 0:
        raise ValueError("Invalid payment amount")
    charge_id = f"chg_{int(amount)}"
    return charge_id
''',
            encoding="utf-8",
        )

        cls.result, cls.sources, cls.file_index = analyze(cls.repo_dir, repo_name="order_app")
        cls.session_id = "44444444-4444-4444-4444-444444444444"
        store.save_session(cls.session_id, cls.result, owner_token_hash=hash_owner_token(_TEST_TOKEN))
        source_store.save_sources(cls.session_id, cls.sources, cls.file_index)

    def test_detects_entry_workflows_without_promoting_trivial_helpers(self):
        bundle = analyze_workflows(self.sources, self.result)
        self.assertGreaterEqual(bundle["total_workflows"], 1)
        entry_points = {w["entry_point"] for w in bundle["workflows"]}
        self.assertIn("main", entry_points)
        self.assertNotIn("_format_cents", entry_points)

    def test_workflow_captures_calls_branches_loops_exceptions_and_cross_module(self):
        bundle = analyze_workflows(self.sources, self.result)
        main_summary = next(w for w in bundle["workflows"] if w["entry_point"] == "main")
        wf = bundle["workflows_by_id"][main_summary["id"]]

        node_types = {n["type"] for n in wf["nodes"]}
        edge_types = {e["type"] for e in wf["edges"]}

        self.assertIn("start", node_types)
        self.assertIn("end", node_types)
        self.assertIn("function_call", node_types)
        self.assertIn("condition", node_types)
        self.assertIn("loop", node_types)
        self.assertIn("exception", node_types)
        self.assertIn("return", node_types)

        self.assertIn("function_call", edge_types)
        self.assertIn("true_branch", edge_types)
        self.assertIn("false_branch", edge_types)
        self.assertIn("loop", edge_types)
        self.assertIn("exception", edge_types)
        self.assertIn("return", edge_types)

        cross_mod_nodes = [n for n in wf["nodes"] if n["is_cross_module"]]
        self.assertTrue(cross_mod_nodes, "Expected cross-module calls to services/")
        self.assertTrue(wf["data_flows"], "Expected statically inferred data flows")

    def test_workflow_api_endpoints_return_real_data_and_handle_404s(self):
        status_list, list_data = _asgi_get(f"/api/workflows/{self.session_id}")
        self.assertEqual(status_list, 200)
        self.assertEqual(list_data["repo_name"], "order_app")
        self.assertIn("Python", list_data["languages"])
        self.assertGreaterEqual(list_data["total_workflows"], 1)
        self.assertIn("Statically inferred", list_data["analysis_note"])

        wf_id = list_data["workflows"][0]["id"]
        status_detail, detail_data = _asgi_get(f"/api/workflows/{self.session_id}/{wf_id}")
        self.assertEqual(status_detail, 200)
        self.assertGreaterEqual(len(detail_data["nodes"]), 3)
        self.assertGreaterEqual(len(detail_data["edges"]), 2)

        target_node = next(
            n for n in detail_data["nodes"] if n["type"] == "function_call" and n["file"]
        )
        status_node, node_data = _asgi_get(
            f"/api/workflows/{self.session_id}/node/{target_node['id']}"
        )
        self.assertEqual(status_node, 200)
        self.assertEqual(node_data["node"]["id"], target_node["id"])
        self.assertTrue(node_data["snippet"])

        self.assertEqual(
            _asgi_get("/api/workflows/99999999-9999-9999-9999-999999999999")[0],
            404,
        )
        self.assertEqual(
            _asgi_get(f"/api/workflows/{self.session_id}/wf_missing")[0],
            404,
        )
        self.assertEqual(
            _asgi_get(f"/api/workflows/{self.session_id}/node/missing_node")[0],
            404,
        )

    def test_invalid_python_syntax_records_diagnostic_without_crashing(self):
        sources = {
            "broken.py": "def broken(:\n    pass\n",
            "valid.py": "def main():\n    x = 1 + 2\n    return x\n",
        }
        bundle = analyze_workflows(sources)
        self.assertEqual(len(bundle["diagnostics"]), 1)
        self.assertEqual(bundle["diagnostics"][0]["file"], "broken.py")
        self.assertIn("SyntaxError", bundle["diagnostics"][0]["error"])
        self.assertGreaterEqual(bundle["total_workflows"], 1)

        only_broken = analyze_workflows({"broken.py": "def broken(:\n    pass\n"})
        self.assertEqual(only_broken["total_workflows"], 0)
        self.assertEqual(len(only_broken["diagnostics"]), 1)

    def test_mutual_recursion_is_bounded_and_terminates(self):
        sources = {
            "rec.py": (
                "def main():\n    return ping(3)\n\n"
                "def ping(n):\n    if n <= 0:\n        return 0\n    return pong(n - 1)\n\n"
                "def pong(n):\n    return ping(n)\n"
            )
        }
        bundle = analyze_workflows(sources)
        self.assertGreaterEqual(bundle["total_workflows"], 1)
        wf = bundle["workflows_by_id"][bundle["workflows"][0]["id"]]
        self.assertLessEqual(len(wf["nodes"]), 150)

    def test_api_endpoints_detected_as_workflows(self):
        sources = {
            "api.py": (
                "from fastapi import APIRouter\n"
                "router = APIRouter()\n\n"
                "@router.post('/items')\n"
                "async def create_item(item: dict):\n"
                "    if not item:\n"
                "        raise ValueError('empty')\n"
                "    return {'ok': True}\n"
            )
        }
        bundle = analyze_workflows(sources)
        self.assertEqual(bundle["total_workflows"], 1)
        wf = bundle["workflows"][0]
        self.assertEqual(wf["entry_kind"], "api_endpoint")
        self.assertEqual(wf["entry_point"], "create_item")


if __name__ == "__main__":
    unittest.main()
