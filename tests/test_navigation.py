import asyncio
import json
import tempfile
import unittest
from pathlib import Path
from urllib.parse import urlencode

from app import source_store, store
from app.main import app
from app.services.analyzer import analyze
from app.services.session_persistence import hash_owner_token

_TEST_TOKEN = "test-navigation-client-token-1234"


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


class BidirectionalNavigationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.repo_dir = Path(tempfile.mkdtemp()) / "shop_repo"
        cls.repo_dir.mkdir(parents=True)

        (cls.repo_dir / "pricing.py").write_text(
            '''def calculate_tax(subtotal):
    rate = 0.08
    return subtotal * rate

def calculate_total(items):
    subtotal = sum(item["price"] for item in items)
    tax = calculate_tax(subtotal)
    return subtotal + tax
''',
            encoding="utf-8",
        )

        (cls.repo_dir / "billing.py").write_text(
            '''def calculate_total(invoice_lines):
    # Deliberately identical function name in another module
    return sum(invoice_lines)
''',
            encoding="utf-8",
        )

        (cls.repo_dir / "payments.py").write_text(
            '''from pricing import calculate_total

class PaymentGateway:
    def charge(self, amount):
        if amount <= 0:
            raise ValueError("Amount must be positive")
        return f"tx_{int(amount)}"

def process_payment(order):
    total = calculate_total(order["items"])
    gateway = PaymentGateway()
    return gateway.charge(total)
''',
            encoding="utf-8",
        )

        (cls.repo_dir / "receipts.py").write_text(
            '''from payments import process_payment

def create_receipt(order):
    tx = process_payment(order)
    return {"receipt": tx}
''',
            encoding="utf-8",
        )

        cls.result, cls.sources, cls.file_index = analyze(cls.repo_dir, repo_name="shop_repo")
        cls.session_id = "55555555-5555-5555-5555-555555555555"
        store.save_session(cls.session_id, cls.result, owner_token_hash=hash_owner_token(_TEST_TOKEN))
        source_store.save_sources(cls.session_id, cls.sources, cls.file_index)

    def test_1_function_map_symbol_resolves_to_exact_source_and_views(self):
        status, data = _asgi_get(
            f"/api/navigation/{self.session_id}/symbol",
            {"symbol_id": "pricing.calculate_total"},
        )
        self.assertEqual(status, 200)
        sym = data["symbol"]
        self.assertEqual(sym["name"], "calculate_total")
        self.assertEqual(sym["file"], "pricing.py")
        self.assertEqual(sym["line_start"], 5)
        self.assertEqual(sym["line_end"], 8)
        self.assertTrue(data["source_available"])
        self.assertTrue(any(ln["highlighted"] and "calculate_total" in ln["text"] for ln in data["snippet"]))

        reps = data["representations"]
        self.assertTrue(reps["function_map"]["available"])
        self.assertEqual(reps["function_map"]["node_id"], "pricing.calculate_total")
        self.assertTrue(reps["dependency_graph"]["available"])
        self.assertEqual(reps["dependency_graph"]["node_id"], "pricing.py")
        self.assertTrue(reps["workflow_explorer"]["available"])

        callee_names = {c["name"] for c in data["relationships"]["callees"]}
        self.assertIn("calculate_tax", callee_names)

    def test_2_dependency_graph_file_resolves_to_source_and_dependencies(self):
        status, data = _asgi_get(
            f"/api/navigation/{self.session_id}/symbol",
            {"symbol_id": "payments.py"},
        )
        self.assertEqual(status, 200)
        self.assertEqual(data["symbol"]["file"], "payments.py")
        self.assertEqual(data["symbol"]["type"], "file")
        self.assertTrue(data["source_available"])

        dep_files = {d["id"] for d in data["relationships"]["dependencies"]}
        dependent_files = {d["id"] for d in data["relationships"]["dependents"]}
        self.assertIn("pricing.py", dep_files)
        self.assertIn("receipts.py", dependent_files)

    def test_3_source_code_line_locates_symbol_and_visualization_nodes(self):
        # Line 2 is inside `calculate_tax` (lines 1-3) in pricing.py
        status, data = _asgi_get(
            f"/api/navigation/{self.session_id}/locate",
            {"path": "pricing.py", "line": 2},
        )
        self.assertEqual(status, 200)
        self.assertEqual(data["match_kind"], "exact_span")
        self.assertEqual(data["symbol"]["id"], "pricing.calculate_tax")
        self.assertEqual(data["symbol"]["line_start"], 1)
        self.assertEqual(data["symbol"]["line_end"], 3)
        self.assertTrue(data["representations"]["function_map"]["available"])
        self.assertTrue(data["representations"]["dependency_graph"]["available"])
        self.assertTrue(data["representations"]["workflow_explorer"]["available"])
        self.assertGreaterEqual(len(data["file_symbols"]), 2)

    def test_4_class_method_source_location_and_parent_class(self):
        # Line 5 is inside `PaymentGateway.charge` in payments.py
        status, data = _asgi_get(
            f"/api/navigation/{self.session_id}/locate",
            {"path": "payments.py", "line": 5},
        )
        self.assertEqual(status, 200)
        self.assertEqual(data["symbol"]["type"], "method")
        self.assertEqual(data["symbol"]["id"], "payments.PaymentGateway.charge")
        self.assertEqual(data["symbol"]["parent_class"], "payments.PaymentGateway")
        self.assertEqual(data["representations"]["function_map"]["node_id"], "payments.PaymentGateway")

    def test_5_duplicate_function_names_in_different_files_stay_distinct(self):
        s1, d1 = _asgi_get(
            f"/api/navigation/{self.session_id}/locate",
            {"path": "pricing.py", "line": 6},
        )
        s2, d2 = _asgi_get(
            f"/api/navigation/{self.session_id}/locate",
            {"path": "billing.py", "line": 2},
        )
        self.assertEqual(s1, 200)
        self.assertEqual(s2, 200)
        self.assertEqual(d1["symbol"]["id"], "pricing.calculate_total")
        self.assertEqual(d1["symbol"]["file"], "pricing.py")
        self.assertEqual(d2["symbol"]["id"], "billing.calculate_total")
        self.assertEqual(d2["symbol"]["file"], "billing.py")

    def test_6_invalid_and_missing_locations_handled_safely(self):
        # Out-of-bounds line falls back safely with warning
        status_oob, oob = _asgi_get(
            f"/api/navigation/{self.session_id}/locate",
            {"path": "pricing.py", "line": 9999},
        )
        self.assertEqual(status_oob, 200)
        self.assertEqual(oob["match_kind"], "file_fallback")
        self.assertIsNotNone(oob["line_warning"])

        # Missing file -> 404
        self.assertEqual(
            _asgi_get(f"/api/navigation/{self.session_id}/locate", {"path": "missing.py"})[0],
            404,
        )
        # Traversal path -> 400
        self.assertEqual(
            _asgi_get(f"/api/navigation/{self.session_id}/locate", {"path": "../secret.py"})[0],
            400,
        )
        # Missing symbol -> 404
        self.assertEqual(
            _asgi_get(f"/api/navigation/{self.session_id}/symbol", {"symbol_id": "no.such.fn"})[0],
            404,
        )
        # Missing session -> 404
        self.assertEqual(
            _asgi_get(
                "/api/navigation/99999999-9999-9999-9999-999999999999/symbol",
                {"symbol_id": "pricing.calculate_total"},
            )[0],
            404,
        )

    def test_7_symbols_outline_endpoint(self):
        status, data = _asgi_get(
            f"/api/navigation/{self.session_id}/symbols",
            {"path": "payments.py"},
        )
        self.assertEqual(status, 200)
        ids = {s["id"] for s in data["symbols"]}
        self.assertIn("payments.PaymentGateway", ids)
        self.assertIn("payments.PaymentGateway.charge", ids)
        self.assertIn("payments.process_payment", ids)


if __name__ == "__main__":
    unittest.main()
