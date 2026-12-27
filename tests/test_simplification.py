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

_TEST_TOKEN = "test-simplification-client-token-1234"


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


class IntelligentSimplificationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        d = Path(tempfile.mkdtemp()) / "commerce_platform"
        for sub in ("src/authentication", "src/payments", "src/orders", "src/misc"):
            (d / sub).mkdir(parents=True)

        (d / "main.py").write_text(
            '''from src.orders.checkout import submit_checkout

def main():
    return submit_checkout({"user": "u1", "amount": 100})

if __name__ == "__main__":
    main()
''',
            encoding="utf-8",
        )
        (d / "src/authentication/login.py").write_text(
            '''def authenticate_user(user_id):
    return bool(user_id)
''',
            encoding="utf-8",
        )
        (d / "src/authentication/permissions.py").write_text(
            '''from src.authentication.login import authenticate_user

def check_permission(user_id):
    return authenticate_user(user_id)
''',
            encoding="utf-8",
        )
        (d / "src/payments/pricing.py").write_text(
            '''def calculate_total(amount):
    tax = amount * 0.1
    return amount + tax
''',
            encoding="utf-8",
        )
        (d / "src/payments/payments.py").write_text(
            '''from src.payments.pricing import calculate_total

def process_payment(amount):
    total = calculate_total(amount)
    if total <= 0:
        raise ValueError("Invalid")
    return f"paid_{total}"
''',
            encoding="utf-8",
        )
        (d / "src/orders/checkout.py").write_text(
            '''from src.authentication.permissions import check_permission
from src.payments.payments import process_payment

def submit_checkout(order):
    if not check_permission(order.get("user")):
        return {"error": "unauthorized"}
    return {"tx": process_payment(order["amount"])}
''',
            encoding="utf-8",
        )
        (d / "src/misc/stuff.py").write_text(
            '''def noop_helper(x):
    return x
''',
            encoding="utf-8",
        )

        cls.result, cls.sources, cls.file_index = analyze(d, repo_name="commerce_platform")
        cls.session_id = "66666666-6666-6666-6666-666666666666"
        store.save_session(cls.session_id, cls.result, owner_token_hash=hash_owner_token(_TEST_TOKEN))
        source_store.save_sources(cls.session_id, cls.sources, cls.file_index)

    def test_automatic_grouping_and_confidence_preservation(self):
        status, data = _asgi_get(f"/api/simplification/{self.session_id}")
        self.assertEqual(status, 200)
        self.assertIn("do not claim business criticality", data["metric_note"])

        mods_by_dir = {m["raw_directory"]: m for m in data["modules"]}
        self.assertIn("src/authentication", mods_by_dir)
        self.assertIn("src/payments", mods_by_dir)
        self.assertIn("src/orders", mods_by_dir)
        self.assertIn("src/misc", mods_by_dir)

        self.assertEqual(mods_by_dir["src/authentication"]["name"], "Authentication")
        self.assertEqual(mods_by_dir["src/payments"]["name"], "Payments & Billing")
        self.assertEqual(mods_by_dir["src/orders"]["name"], "Orders")
        # Low-confidence generic folder preserves original directory name
        self.assertEqual(mods_by_dir["src/misc"]["grouping_confidence"], "low")
        self.assertEqual(mods_by_dir["src/misc"]["name"], "src/misc")

        tiers = {m["connectivity"]["tier"] for m in data["modules"]}
        self.assertTrue(tiers.intersection({"High Connectivity", "Moderate Connectivity", "Low Connectivity"}))

    def test_progressive_five_level_drill_down(self):
        # Level 1: Application
        s1, v1 = _asgi_get(
            f"/api/simplification/{self.session_id}/view",
            {"level": "application"},
        )
        self.assertEqual(s1, 200)
        self.assertEqual(v1["level"], "application")
        node_types_1 = {n["type"] for n in v1["graph"]["nodes"]}
        self.assertIn("module_group", node_types_1)
        self.assertNotIn("function", node_types_1)

        # Level 2: Module
        s2, v2 = _asgi_get(
            f"/api/simplification/{self.session_id}/view",
            {"level": "module", "module_id": "mod:src/payments"},
        )
        self.assertEqual(s2, 200)
        self.assertEqual(v2["level"], "module")
        self.assertEqual([b["level"] for b in v2["breadcrumbs"]], ["application", "module"])
        file_ids = {n["id"] for n in v2["graph"]["nodes"] if n["type"] == "file"}
        self.assertIn("src/payments/payments.py", file_ids)
        self.assertIn("src/payments/pricing.py", file_ids)

        # Level 3: File
        s3, v3 = _asgi_get(
            f"/api/simplification/{self.session_id}/view",
            {"level": "file", "file_id": "src/payments/payments.py"},
        )
        self.assertEqual(s3, 200)
        self.assertEqual(v3["level"], "file")
        self.assertEqual([b["level"] for b in v3["breadcrumbs"]], ["application", "module", "file"])
        sym_ids = {n["id"] for n in v3["graph"]["nodes"]}
        self.assertIn("src.payments.payments.process_payment", sym_ids)

        # Level 4: Function
        s4, v4 = _asgi_get(
            f"/api/simplification/{self.session_id}/view",
            {"level": "function", "function_id": "src.payments.payments.process_payment"},
        )
        self.assertEqual(s4, 200)
        self.assertEqual(v4["level"], "function")
        self.assertEqual([b["level"] for b in v4["breadcrumbs"]], ["application", "module", "file", "function"])
        fn_graph_ids = {n["id"] for n in v4["graph"]["nodes"]}
        self.assertIn("src.payments.payments.process_payment", fn_graph_ids)
        self.assertIn("src.payments.pricing.calculate_total", fn_graph_ids)

        # Level 5: Code statements
        s5, v5 = _asgi_get(
            f"/api/simplification/{self.session_id}/view",
            {"level": "code", "function_id": "src.payments.payments.process_payment"},
        )
        self.assertEqual(s5, 200)
        self.assertEqual(v5["level"], "code")
        self.assertEqual(
            [b["level"] for b in v5["breadcrumbs"]],
            ["application", "module", "file", "function", "code"],
        )
        self.assertIsNotNone(v5["workflow"])
        wf_types = {n["type"] for n in v5["workflow"]["nodes"]}
        self.assertIn("condition", wf_types)
        self.assertIn("exception", wf_types)

    def test_lazy_inline_group_expansion_preserves_other_groups(self):
        status, data = _asgi_get(
            f"/api/simplification/{self.session_id}/view",
            {"level": "application", "expand": "mod:src/payments"},
        )
        self.assertEqual(status, 200)
        ids = {n["id"] for n in data["graph"]["nodes"]}
        self.assertIn("src/payments/payments.py", ids)
        self.assertIn("src/payments/pricing.py", ids)
        self.assertNotIn("mod:src/payments", ids)
        self.assertIn("mod:src/authentication", ids)

    def test_missing_session_returns_404(self):
        status, _ = _asgi_get("/api/simplification/99999999-9999-9999-9999-999999999999")
        self.assertEqual(status, 404)


if __name__ == "__main__":
    unittest.main()
