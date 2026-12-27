"""Tests for Step 04: Gemini API key URL-to-header migration."""

from __future__ import annotations

import io
import json
import os
import sys
import tempfile
import types
import unittest
import urllib.error
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.main import app
from app.services.intelligence_events import create_job
from app.services.intelligence_orchestrator import run_intelligence_pipeline
from app.services.rate_limiter import ai_rate_limiter
from app.services.session_persistence import hash_owner_token


class _FakeHTTPResponse:
    def __init__(self, payload: dict):
        self._data = json.dumps(payload).encode("utf-8")

    def read(self) -> bytes:
        return self._data

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False


class TestGeminiHeaderAuth(unittest.TestCase):
    OWNER_TOKEN = "gemini_hdr_owner_token_12345"

    def setUp(self):
        ai_rate_limiter.clear()
        self.tmp = tempfile.TemporaryDirectory()
        repo = Path(self.tmp.name) / "repo"
        repo.mkdir()
        (repo / "app.py").write_text("def greet():\n    return 'hello'\n", encoding="utf-8")

        self.job = create_job("repo")
        self.job.owner_token_hash = hash_owner_token(self.OWNER_TOKEN)
        run_intelligence_pipeline(self.job, repo, "repo", cleanup_after=False)
        self.client = TestClient(app, headers={"X-MinusOne-Client-Token": self.OWNER_TOKEN})

    def tearDown(self):
        ai_rate_limiter.clear()
        self.tmp.cleanup()

    def test_gemini_uses_header_and_never_puts_key_in_url(self):
        captured_reqs = []
        fake_key = "test-gemini-secret-xyz-987"

        def fake_urlopen(req, timeout=30):
            captured_reqs.append(req)
            return _FakeHTTPResponse(
                {"candidates": [{"content": {"parts": [{"text": "greet returns hello."}]}}]}
            )

        with (
            patch.dict(os.environ, {"GEMINI_API_KEY": fake_key, "OPENAI_API_KEY": ""}, clear=False),
            patch("urllib.request.urlopen", side_effect=fake_urlopen),
        ):
            res = self.client.post(
                "/api/ai/ask",
                json={"session_id": self.job.session_id, "question": "What does greet do?"},
            )
            self.assertEqual(res.status_code, 200, res.text)
            self.assertEqual(res.json()["source"], "gemini")

        self.assertEqual(len(captured_reqs), 1)
        req = captured_reqs[0]
        self.assertNotIn("?key=", req.full_url)
        self.assertNotIn(fake_key, req.full_url)
        self.assertEqual(req.get_header("X-goog-api-key"), fake_key)
        self.assertEqual(req.get_header("Content-type"), "application/json")

    def test_gemini_errors_and_timeouts_never_leak_api_key(self):
        fake_key = "test-gemini-leak-check-456"

        # 1. HTTP 500 with key echoed in upstream body
        def fake_http_500(req, timeout=30):
            raise urllib.error.HTTPError(
                req.full_url,
                500,
                "Internal Error",
                hdrs=None,
                fp=io.BytesIO(f"error with key {fake_key}".encode()),
            )

        with (
            patch.dict(os.environ, {"GEMINI_API_KEY": fake_key, "OPENAI_API_KEY": ""}, clear=False),
            patch("urllib.request.urlopen", side_effect=fake_http_500),
        ):
            res_500 = self.client.post(
                "/api/ai/ask",
                json={"session_id": self.job.session_id, "question": "Explain greet"},
            )
            self.assertEqual(res_500.status_code, 502)
            self.assertNotIn(fake_key, res_500.text)

        # 2. TimeoutError
        with (
            patch.dict(os.environ, {"GEMINI_API_KEY": fake_key, "OPENAI_API_KEY": ""}, clear=False),
            patch("urllib.request.urlopen", side_effect=TimeoutError(f"timed out {fake_key}")),
        ):
            res_to = self.client.post(
                "/api/ai/ask",
                json={"session_id": self.job.session_id, "question": "Explain greet"},
            )
            self.assertEqual(res_to.status_code, 502)
            self.assertNotIn(fake_key, res_to.text)

        # 3. Generic URLError
        with (
            patch.dict(os.environ, {"GEMINI_API_KEY": fake_key, "OPENAI_API_KEY": ""}, clear=False),
            patch("urllib.request.urlopen", side_effect=urllib.error.URLError(f"conn refused {fake_key}")),
        ):
            res_url = self.client.post(
                "/api/ai/ask",
                json={"session_id": self.job.session_id, "question": "Explain greet"},
            )
            self.assertEqual(res_url.status_code, 502)
            self.assertNotIn(fake_key, res_url.text)

    def test_missing_keys_fail_safely_and_openai_unchanged(self):
        with patch.dict(os.environ, {"GEMINI_API_KEY": "", "OPENAI_API_KEY": ""}, clear=False):
            res_503 = self.client.post(
                "/api/ai/ask",
                json={"session_id": self.job.session_id, "question": "Explain greet"},
            )
            self.assertEqual(res_503.status_code, 503)

        class _FakeCompletions:
            def create(self, *, model, messages, max_tokens, temperature):
                choice = types.SimpleNamespace(message=types.SimpleNamespace(content="OpenAI ok."))
                return types.SimpleNamespace(choices=[choice])

        class _FakeOpenAI:
            def __init__(self, api_key=None, base_url=None):
                self.api_key = api_key
                self.chat = types.SimpleNamespace(completions=_FakeCompletions())

        fake_openai_mod = types.SimpleNamespace(
            OpenAI=_FakeOpenAI,
            AuthenticationError=type("AuthenticationError", (Exception,), {}),
            RateLimitError=type("RateLimitError", (Exception,), {}),
            APIError=type("APIError", (Exception,), {}),
        )
        with (
            patch.dict(os.environ, {"GEMINI_API_KEY": "", "OPENAI_API_KEY": "fake-openai-key"}, clear=False),
            patch.dict(sys.modules, {"openai": fake_openai_mod}),
        ):
            res_oa = self.client.post(
                "/api/ai/ask",
                json={"session_id": self.job.session_id, "question": "Explain greet"},
            )
            self.assertEqual(res_oa.status_code, 200)
            self.assertEqual(res_oa.json()["source"], "openai")


if __name__ == "__main__":
    unittest.main()
