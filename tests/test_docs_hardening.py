"""Tests for Step 05: Production API documentation hardening."""

from __future__ import annotations

import os
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.main import app, create_app


class TestDocsHardening(unittest.TestCase):
    def test_default_production_and_invalid_env_disable_docs(self):
        for env_overrides in (
            {"MINUSONE_ENV": "", "ENVIRONMENT": ""},
            {"MINUSONE_ENV": "production"},
            {"MINUSONE_ENV": "invalid-env-value"},
            {"MINUSONE_ENV": "development", "MINUSONE_ENABLE_DOCS": "false"},
        ):
            with patch.dict(os.environ, env_overrides, clear=False):
                client = TestClient(create_app())
                self.assertEqual(client.get("/docs").status_code, 404)
                self.assertEqual(client.get("/redoc").status_code, 404)
                self.assertEqual(client.get("/openapi.json").status_code, 404)
                # Normal API endpoints still work in production mode
                self.assertEqual(client.get("/api/health").status_code, 200)
                self.assertEqual(
                    client.get("/api/sessions", headers={"X-MinusOne-Client-Token": "docs_test_token_1234"}).status_code,
                    200,
                )

    def test_default_module_app_disables_docs_when_env_unset(self):
        # Module-level app initialized without MINUSONE_ENV=development must not expose docs
        if (os.getenv("MINUSONE_ENV") or "").lower() not in {"development", "dev", "local"}:
            client = TestClient(app)
            self.assertEqual(client.get("/docs").status_code, 404)
            self.assertEqual(client.get("/redoc").status_code, 404)
            self.assertEqual(client.get("/openapi.json").status_code, 404)

    def test_development_env_exposes_docs(self):
        with patch.dict(os.environ, {"MINUSONE_ENV": "development", "MINUSONE_ENABLE_DOCS": ""}, clear=False):
            client = TestClient(create_app())
            self.assertEqual(client.get("/docs").status_code, 200)
            self.assertEqual(client.get("/redoc").status_code, 200)
            openapi_res = client.get("/openapi.json")
            self.assertEqual(openapi_res.status_code, 200)
            self.assertIn("/api/health", openapi_res.json().get("paths", {}))


if __name__ == "__main__":
    unittest.main()
