import asyncio
import shutil
import tempfile
import time
import unittest
import zipfile
from pathlib import Path

from fastapi import UploadFile

from app import store
from app.services.repo_loader import (
    MAX_EXTRACTED_BYTES,
    MAX_EXTRACTED_FILES,
    _safe_relative_path,
    load_from_github,
    load_from_zip,
)


class SecurityTests(unittest.TestCase):
    def test_archive_path_traversal_is_rejected(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / "repo"
            root.mkdir()
            for name in (
                "../../outside.txt",
                "..\\..\\outside.txt",
                "C:\\tmp\\outside.txt",
            ):
                with self.subTest(name=name):
                    with self.assertRaises(ValueError):
                        _safe_relative_path(root, name)

    def test_github_url_must_be_public_github_https(self):
        for url in (
            "http://github.com/octocat/Hello-World",
            "https://example.com/repo",
            "https://github.com/user/repo/issues/1",
            "https://github.com/user/repo?x=1",
            "https://github.com/../repo",
            "https://github.com/user/..",
        ):
            with self.subTest(url=url):
                with self.assertRaises(ValueError):
                    load_from_github(url)

    def test_zip_limits_are_defined(self):
        self.assertLessEqual(MAX_EXTRACTED_FILES, 5000)
        self.assertLessEqual(MAX_EXTRACTED_BYTES, 250 * 1024 * 1024)

    def test_zip_upload_extracts_and_closes(self):
        async def run():
            with tempfile.TemporaryDirectory() as tmp:
                archive = Path(tmp) / "repo.zip"
                with zipfile.ZipFile(archive, "w") as zf:
                    zf.writestr("project/main.py", "print('ok')")

                with archive.open("rb") as fp:
                    upload = UploadFile(filename="repo.zip", file=fp)
                    repo_path = await load_from_zip(upload)
                    try:
                        self.assertTrue((repo_path / "main.py").is_file())
                    finally:
                        shutil.rmtree(store_path(repo_path), ignore_errors=True)

        asyncio.run(run())

    def test_session_store_is_bounded_and_expiring(self):
        with store._lock:
            original = dict(store.sessions)
            original_total = store._total_bytes
            store.sessions.clear()
            store._total_bytes = 0
        try:
            store.save_session("a", {"ok": True})
            self.assertEqual(store.get_session("a"), {"ok": True})
            with store._lock:
                store.sessions["expired"] = {
                    "created_at": time.monotonic() - store.SESSION_TTL_SECONDS - 1,
                    "result": {"old": True},
                    "size": 0,
                }
            self.assertIsNone(store.get_session("expired"))
        finally:
            with store._lock:
                store.sessions.clear()
                store.sessions.update(original)
                store._total_bytes = original_total


def store_path(repo_path: Path) -> Path:
    path = repo_path.resolve()
    for candidate in (path, *path.parents):
        if (candidate / ".codeatlas-root").is_file():
            return candidate
    return path


class SecurityHeadersTests(unittest.TestCase):
    def test_api_security_headers_and_hsts_behavior(self):
        import os
        from unittest.mock import patch
        from fastapi.testclient import TestClient
        from app.main import create_app

        # 1. Production HTTP -> security headers present, HSTS absent
        with patch.dict(os.environ, {"MINUSONE_ENV": "production"}, clear=False):
            client = TestClient(create_app())
            res_http = client.get("/api/health")
            self.assertEqual(res_http.status_code, 200)
            self.assertEqual(res_http.headers.get("X-Content-Type-Options"), "nosniff")
            self.assertEqual(res_http.headers.get("X-Frame-Options"), "DENY")
            self.assertEqual(res_http.headers.get("Referrer-Policy"), "strict-origin-when-cross-origin")
            self.assertEqual(res_http.headers.get("Permissions-Policy"), "camera=(), microphone=(), geolocation=()")
            self.assertEqual(res_http.headers.get("Cache-Control"), "no-store")
            self.assertEqual(res_http.headers.get("Cross-Origin-Opener-Policy"), "same-origin")
            self.assertEqual(res_http.headers.get("Cross-Origin-Resource-Policy"), "cross-origin")
            self.assertEqual(
                res_http.headers.get("Content-Security-Policy"),
                "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
            )
            self.assertNotIn("Strict-Transport-Security", res_http.headers)

            # 2. Production HTTPS (via X-Forwarded-Proto) -> HSTS present without includeSubDomains/preload
            res_https = client.get("/api/health", headers={"X-Forwarded-Proto": "https"})
            self.assertEqual(res_https.status_code, 200)
            self.assertEqual(res_https.headers.get("Strict-Transport-Security"), "max-age=31536000")

            # 3. CORS preflight preserves X-MinusOne-Client-Token for allowed origins
            with patch.dict(os.environ, {"MINUSONE_CORS_ORIGINS": "https://minus-one-web.onrender.com"}, clear=False):
                cors_client = TestClient(create_app())
                res_cors = cors_client.options(
                    "/api/sessions",
                    headers={
                        "Origin": "https://minus-one-web.onrender.com",
                        "Access-Control-Request-Method": "GET",
                        "Access-Control-Request-Headers": "X-MinusOne-Client-Token",
                    },
                )
                self.assertEqual(res_cors.status_code, 200)
                self.assertIn("X-MinusOne-Client-Token", res_cors.headers.get("Access-Control-Allow-Headers", ""))

    def test_development_docs_exempt_from_restrictive_api_csp_and_hsts(self):
        import os
        from unittest.mock import patch
        from fastapi.testclient import TestClient
        from app.main import create_app

        with patch.dict(os.environ, {"MINUSONE_ENV": "development"}, clear=False):
            client = TestClient(create_app())
            res_docs = client.get("/docs", headers={"X-Forwarded-Proto": "https"})
            self.assertEqual(res_docs.status_code, 200)
            self.assertNotIn("Content-Security-Policy", res_docs.headers)
            self.assertNotIn("Strict-Transport-Security", res_docs.headers)

            res_api = client.get("/api/health", headers={"X-Forwarded-Proto": "https"})
            self.assertEqual(res_api.status_code, 200)
            self.assertIn("Content-Security-Policy", res_api.headers)
            self.assertNotIn("Strict-Transport-Security", res_api.headers)


class Step11DependencyAndConfigHardeningTests(unittest.TestCase):
    def test_production_cors_rejects_localhost_when_origins_unset(self):
        import os
        from unittest.mock import patch
        from fastapi.testclient import TestClient
        from app.main import create_app

        env_clean = {k: v for k, v in os.environ.items() if k not in ("MINUSONE_CORS_ORIGINS", "CODEATLAS_CORS_ORIGINS")}
        env_clean["MINUSONE_ENV"] = "production"
        with patch.dict(os.environ, env_clean, clear=True):
            client = TestClient(create_app())
            res = client.options(
                "/api/sessions",
                headers={
                    "Origin": "http://localhost:5173",
                    "Access-Control-Request-Method": "GET",
                },
            )
            self.assertEqual(res.status_code, 400)
            self.assertNotIn("Access-Control-Allow-Origin", res.headers)

    def test_development_cors_allows_localhost_and_explicit_origins_work(self):
        import os
        from unittest.mock import patch
        from fastapi.testclient import TestClient
        from app.main import create_app

        env_dev = {k: v for k, v in os.environ.items() if k not in ("MINUSONE_CORS_ORIGINS", "CODEATLAS_CORS_ORIGINS")}
        env_dev["MINUSONE_ENV"] = "development"
        with patch.dict(os.environ, env_dev, clear=True):
            dev_client = TestClient(create_app())
            res_dev = dev_client.options(
                "/api/sessions",
                headers={
                    "Origin": "http://localhost:5173",
                    "Access-Control-Request-Method": "GET",
                },
            )
            self.assertEqual(res_dev.status_code, 200)
            self.assertEqual(res_dev.headers.get("Access-Control-Allow-Origin"), "http://localhost:5173")

        with patch.dict(
            os.environ,
            {
                "MINUSONE_ENV": "production",
                "MINUSONE_CORS_ORIGINS": "https://app.example.com",
            },
            clear=False,
        ):
            prod_client = TestClient(create_app())
            res_explicit = prod_client.options(
                "/api/sessions",
                headers={
                    "Origin": "https://app.example.com",
                    "Access-Control-Request-Method": "GET",
                },
            )
            self.assertEqual(res_explicit.status_code, 200)
            self.assertEqual(res_explicit.headers.get("Access-Control-Allow-Origin"), "https://app.example.com")

    def test_session_persistence_int_env_handles_malformed_empty_and_valid_values(self):
        import os
        from unittest.mock import patch
        from app.services import session_persistence as sp

        with patch.dict(
            os.environ,
            {
                "MINUSONE_MAX_PERSISTED_SESSIONS": "",
                "MINUSONE_SESSION_TTL_DAYS": "not-an-int",
                "MINUSONE_MAX_STORAGE_MB": "5",  # below minimum 32
                "MINUSONE_GLOBAL_MAX_PERSISTED_SESSIONS": "100",
            },
            clear=False,
        ):
            self.assertEqual(sp._int_env("MINUSONE_MAX_PERSISTED_SESSIONS", 24, minimum=1), 24)
            self.assertEqual(sp._int_env("MINUSONE_SESSION_TTL_DAYS", 14, minimum=1), 14)
            self.assertEqual(sp._int_env("MINUSONE_MAX_STORAGE_MB", 512, minimum=32), 32)
            self.assertEqual(sp._int_env("MINUSONE_GLOBAL_MAX_PERSISTED_SESSIONS", 96, minimum=24), 100)

    def test_render_yaml_uses_npm_ci_and_retains_python_version(self):
        render_text = (Path(__file__).resolve().parent.parent / "render.yaml").read_text(encoding="utf-8")
        self.assertIn("buildCommand: npm ci && npm run build", render_text)
        self.assertNotIn("npm install && npm run build", render_text)
        self.assertIn('value: "3.12.8"', render_text)
        self.assertTrue((Path(__file__).resolve().parent.parent / "package-lock.json").is_file())


if __name__ == "__main__":
    unittest.main()
