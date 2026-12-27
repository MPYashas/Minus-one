"""Focused security tests for Step 01: session ownership & authorization."""

from __future__ import annotations

import io
import json
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from app import store
from app.main import app
from app.services import session_persistence as sp


def _make_zip_bytes(filename: str, content: str) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr(f"repo/{filename}", content)
    return buf.getvalue()


class TestSessionOwnershipAuthorization(unittest.TestCase):
    OWNER_A = "owner_alpha_token_123456"
    OWNER_B = "owner_beta_token_654321"

    def setUp(self):
        from app.main import _request_buckets
        _request_buckets.clear()
        self.client = TestClient(app)

    def _upload_for(self, token: str, filename: str, content: str) -> str:
        zbytes = _make_zip_bytes(filename, content)
        res = self.client.post(
            "/api/upload",
            files={"file": ("repo.zip", zbytes, "application/zip")},
            headers={"X-MinusOne-Client-Token": token},
        )
        self.assertEqual(res.status_code, 200, res.text)
        return res.json()["session_id"]

    def test_upload_requires_valid_client_token(self):
        zbytes = _make_zip_bytes("a.py", "def f(): return 1\n")
        # Missing token -> 401
        r_missing = self.client.post(
            "/api/upload",
            files={"file": ("repo.zip", zbytes, "application/zip")},
        )
        self.assertEqual(r_missing.status_code, 401)

        # Short / invalid token -> 401
        r_short = self.client.post(
            "/api/upload",
            files={"file": ("repo.zip", zbytes, "application/zip")},
            headers={"X-MinusOne-Client-Token": "short"},
        )
        self.assertEqual(r_short.status_code, 401)

        # Intelligence upload missing token -> 401
        r_intel = self.client.post(
            "/api/intelligence/upload",
            files={"file": ("repo.zip", zbytes, "application/zip")},
        )
        self.assertEqual(r_intel.status_code, 401)

    def test_owner_access_and_cross_session_isolation_across_all_endpoints(self):
        sid_a = self._upload_for(self.OWNER_A, "secret_a.py", "SECRET_A = 1\ndef alpha():\n    return SECRET_A\n")
        sid_b = self._upload_for(self.OWNER_B, "secret_b.py", "SECRET_B = 2\ndef beta():\n    return SECRET_B\n")

        # 1. Owner A can access all their endpoints
        h_a = {"X-MinusOne-Client-Token": self.OWNER_A}
        self.assertEqual(self.client.get(f"/api/analysis/{sid_a}", headers=h_a).status_code, 200)
        self.assertEqual(self.client.get(f"/api/analysis/{sid_a}/files", headers=h_a).status_code, 200)
        src_a = self.client.get(f"/api/analysis/{sid_a}/source", params={"path": "secret_a.py"}, headers=h_a)
        self.assertEqual(src_a.status_code, 200)
        self.assertIn("SECRET_A", src_a.json()["content"])
        self.assertEqual(self.client.get(f"/api/workflows/{sid_a}", headers=h_a).status_code, 200)
        self.assertEqual(self.client.get(f"/api/dataflow/{sid_a}", headers=h_a).status_code, 200)
        self.assertEqual(self.client.get(f"/api/insights/{sid_a}/health", headers=h_a).status_code, 200)
        self.assertEqual(self.client.get(f"/api/insights/{sid_a}/callgraph", headers=h_a).status_code, 200)
        self.assertEqual(self.client.post(f"/api/insights/{sid_a}/impact", json={"node_id": "secret_a.alpha"}, headers=h_a).status_code, 200)
        self.assertEqual(self.client.get(f"/api/navigation/{sid_a}/symbols", headers=h_a).status_code, 200)
        self.assertEqual(self.client.get(f"/api/simplification/{sid_a}", headers=h_a).status_code, 200)
        self.assertEqual(self.client.get(f"/api/ai/history/{sid_a}", headers=h_a).status_code, 200)

        # 2. Missing token -> 401 across all session-scoped endpoints
        unauth_gets = [
            f"/api/analysis/{sid_a}",
            f"/api/analysis/{sid_a}/files",
            f"/api/analysis/{sid_a}/source?path=secret_a.py",
            f"/api/workflows/{sid_a}",
            f"/api/dataflow/{sid_a}",
            f"/api/dataflow/{sid_a}/graph",
            f"/api/insights/{sid_a}/health",
            f"/api/insights/{sid_a}/callgraph",
            f"/api/navigation/{sid_a}/symbols",
            f"/api/simplification/{sid_a}",
            f"/api/ai/history/{sid_a}",
            "/api/sessions/storage-info",
        ]
        for path in unauth_gets:
            self.assertEqual(self.client.get(path).status_code, 401, f"Expected 401 for GET {path}")

        self.assertEqual(self.client.post(f"/api/insights/{sid_a}/impact", json={"node_id": "secret_a.alpha"}).status_code, 401)
        self.assertEqual(self.client.post("/api/ai/ask", json={"session_id": sid_a, "question": "hi"}).status_code, 401)
        self.assertEqual(self.client.delete(f"/api/ai/history/{sid_a}").status_code, 401)

        # 3. Owner B cannot access Owner A's session (uniform 404, never leaks existence or content)
        h_b = {"X-MinusOne-Client-Token": self.OWNER_B}
        nonexistent_sid = "99999999-9999-4999-8999-999999999999"
        for path in [
            f"/api/analysis/{sid_a}",
            f"/api/analysis/{sid_a}/files",
            f"/api/analysis/{sid_a}/source?path=secret_a.py",
            f"/api/workflows/{sid_a}",
            f"/api/dataflow/{sid_a}",
            f"/api/insights/{sid_a}/health",
            f"/api/insights/{sid_a}/callgraph",
            f"/api/navigation/{sid_a}/symbols",
            f"/api/simplification/{sid_a}",
            f"/api/ai/history/{sid_a}",
        ]:
            res_other = self.client.get(path, headers=h_b)
            self.assertEqual(res_other.status_code, 404, f"Cross-session leak on GET {path}")
            self.assertNotIn("SECRET_A", res_other.text)

        # Uniform 404 matches nonexistent session
        res_missing = self.client.get(f"/api/analysis/{nonexistent_sid}", headers=h_b)
        self.assertEqual(res_missing.status_code, 404)
        self.assertEqual(
            self.client.get(f"/api/analysis/{sid_a}", headers=h_b).json(),
            res_missing.json(),
        )

        # Owner B cannot mutate/query/delete Owner A's AI or impact
        self.assertEqual(
            self.client.post(f"/api/insights/{sid_a}/impact", json={"node_id": "secret_a.alpha"}, headers=h_b).status_code,
            404,
        )
        self.assertEqual(
            self.client.post("/api/ai/ask", json={"session_id": sid_a, "question": "leak?"}, headers=h_b).status_code,
            404,
        )
        self.assertEqual(self.client.delete(f"/api/ai/history/{sid_a}", headers=h_b).status_code, 404)

        # Raw owner tokens never appear in API responses
        self.assertNotIn(self.OWNER_A, json.dumps(self.client.get(f"/api/analysis/{sid_a}", headers=h_a).json()))
        self.assertNotIn(self.OWNER_B, json.dumps(self.client.get(f"/api/analysis/{sid_b}", headers=h_b).json()))

    def test_intelligence_job_status_and_sse_require_owner(self):
        zbytes = _make_zip_bytes("main.py", "def run():\n    return 42\n")
        h_a = {"X-MinusOne-Client-Token": self.OWNER_A}
        h_b = {"X-MinusOne-Client-Token": self.OWNER_B}
        up = self.client.post(
            "/api/intelligence/upload",
            files={"file": ("repo.zip", zbytes, "application/zip")},
            headers=h_a,
        )
        self.assertEqual(up.status_code, 200)
        aid = up.json()["analysis_id"]

        self.assertEqual(self.client.get(f"/api/intelligence/{aid}/status").status_code, 401)
        self.assertEqual(self.client.get(f"/api/intelligence/{aid}/status", headers=h_b).status_code, 404)
        self.assertEqual(self.client.get(f"/api/intelligence/{aid}/status", headers=h_a).status_code, 200)
        self.assertEqual(self.client.get(f"/api/intelligence/{aid}/events").status_code, 401)
        self.assertEqual(self.client.get(f"/api/intelligence/{aid}/events", headers=h_b).status_code, 404)

    def test_restored_session_preserves_ownership_isolation(self):
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
            data_dir = Path(tmp) / "data"
            with (
                patch.object(sp, "DATA_DIR", data_dir),
                patch.object(sp, "DB_PATH", data_dir / "sessions.db"),
                patch.object(sp, "ARTIFACTS_DIR", data_dir / "artifacts"),
            ):
                sp.init_db()
                repo_dir = Path(tmp) / "repo"
                repo_dir.mkdir()
                (repo_dir / "app.py").write_text("def greet():\n    return 'hi'\n", encoding="utf-8")

                from app.services.analyzer import analyze
                result, sources, file_index = analyze(repo_dir, repo_name="restored_app")
                sid = "12121212-3434-4567-8901-abcdefabcdef"
                sp.save_persisted_session(
                    session_id=sid,
                    owner_token=self.OWNER_A,
                    repo_name="restored_app",
                    source_type="zip",
                    source_label="restored_app.zip",
                    analysis_result=result,
                    sources=sources,
                    file_index=file_index,
                    fingerprint="test-fp-restored",
                )

                # Clear memory store
                store.sessions.pop(sid, None)

                # Owner B cannot restore or delete (uniform 404 to avoid existence disclosure)
                h_b = {"X-MinusOne-Client-Token": self.OWNER_B}
                self.assertEqual(self.client.post(f"/api/sessions/{sid}/restore", headers=h_b).status_code, 404)
                self.assertEqual(self.client.delete(f"/api/sessions/{sid}", headers=h_b).status_code, 404)

                # Owner A restores, and active memory store is bound to Owner A
                h_a = {"X-MinusOne-Client-Token": self.OWNER_A}
                r_ok = self.client.post(f"/api/sessions/{sid}/restore", headers=h_a)
                self.assertEqual(r_ok.status_code, 200)
                self.assertNotIn(self.OWNER_A, json.dumps(r_ok.json()))
                self.assertEqual(self.client.get(f"/api/analysis/{sid}", headers=h_a).status_code, 200)
                self.assertEqual(self.client.get(f"/api/analysis/{sid}", headers=h_b).status_code, 404)

    def test_uncovered_subroutes_and_github_uploads_enforce_ownership(self):
        sid_a = self._upload_for(
            self.OWNER_A,
            "pkg/app.py",
            "def helper(x):\n    return x + 1\n\ndef main(v):\n    return helper(v)\n",
        )
        h_a = {"X-MinusOne-Client-Token": self.OWNER_A}
        h_b = {"X-MinusOne-Client-Token": self.OWNER_B}

        # Discover real workflow_id, workflow node_id, and dataflow node_id for Owner A
        wf_list = self.client.get(f"/api/workflows/{sid_a}", headers=h_a).json()
        wf_id = wf_list["workflows"][0]["id"]
        wf_detail = self.client.get(f"/api/workflows/{sid_a}/{wf_id}", headers=h_a).json()
        wf_node_id = wf_detail["nodes"][0]["id"]

        df_graph = self.client.get(f"/api/dataflow/{sid_a}/graph", params={"scope": "file", "file_id": "pkg/app.py"}, headers=h_a).json()
        df_node_id = df_graph["nodes"][0]["id"]

        protected_gets = [
            (f"/api/workflows/{sid_a}/node/{wf_node_id}", None),
            (f"/api/workflows/{sid_a}/{wf_id}", None),
            (f"/api/dataflow/{sid_a}/graph", {"scope": "file", "file_id": "pkg/app.py"}),
            (f"/api/dataflow/{sid_a}/journey", {"node_id": df_node_id, "scope": "file", "file_id": "pkg/app.py"}),
            (f"/api/navigation/{sid_a}/symbol", {"symbol_id": "pkg.app.main"}),
            (f"/api/navigation/{sid_a}/locate", {"path": "pkg/app.py", "line": 4}),
            (f"/api/simplification/{sid_a}/view", {"level": "application"}),
        ]
        for path, params in protected_gets:
            self.assertEqual(self.client.get(path, params=params).status_code, 401, f"Expected 401 on {path}")
            r_other = self.client.get(path, params=params, headers=h_b)
            self.assertEqual(r_other.status_code, 404, f"Expected 404 for wrong owner on {path}")
            self.assertNotIn("pkg/app.py", r_other.text)
            self.assertEqual(self.client.get(path, params=params, headers=h_a).status_code, 200, f"Expected 200 for owner on {path}")

        # Mocked GitHub upload routes require valid client token
        self.assertEqual(
            self.client.post("/api/upload/github", json={"github_url": "https://github.com/octocat/Hello-World"}).status_code,
            401,
        )
        self.assertEqual(
            self.client.post("/api/intelligence/upload/github", json={"github_url": "https://github.com/octocat/Hello-World"}).status_code,
            401,
        )

        with tempfile.TemporaryDirectory() as tmp:
            repo_dir = Path(tmp) / "gh_repo"
            repo_dir.mkdir()
            (repo_dir / "main.py").write_text("def run():\n    return 1\n", encoding="utf-8")
            with patch("app.routers.upload.load_from_github", return_value=repo_dir), patch("app.routers.upload.cleanup_repository", return_value=None):
                up_gh = self.client.post(
                    "/api/upload/github",
                    json={"github_url": "https://github.com/octocat/Hello-World"},
                    headers=h_a,
                )
                self.assertEqual(up_gh.status_code, 200)
                gh_sid = up_gh.json()["session_id"]
                self.assertEqual(self.client.get(f"/api/analysis/{gh_sid}", headers=h_b).status_code, 404)
                self.assertEqual(self.client.get(f"/api/analysis/{gh_sid}", headers=h_a).status_code, 200)

            with patch("app.routers.intelligence.load_from_github", return_value=repo_dir), patch("app.routers.intelligence.cleanup_repository", return_value=None):
                intel_gh = self.client.post(
                    "/api/intelligence/upload/github",
                    json={"github_url": "https://github.com/octocat/Hello-World"},
                    headers=h_a,
                )
                self.assertEqual(intel_gh.status_code, 200)
                aid = intel_gh.json()["analysis_id"]
                self.assertEqual(self.client.get(f"/api/intelligence/{aid}/status", headers=h_b).status_code, 404)
                self.assertEqual(self.client.get(f"/api/intelligence/{aid}/status", headers=h_a).status_code, 200)

    def test_raw_owner_token_cleared_after_pipeline_success_and_failure(self):
        from app.services.intelligence_events import create_job
        from app.services.intelligence_orchestrator import run_intelligence_pipeline
        from app.services.session_persistence import hash_owner_token

        with tempfile.TemporaryDirectory() as tmp:
            repo_dir = Path(tmp) / "repo"
            repo_dir.mkdir()
            (repo_dir / "x.py").write_text("def x():\n    return 1\n", encoding="utf-8")

            job_ok = create_job("ok_repo")
            job_ok.owner_token = self.OWNER_A
            job_ok.owner_token_hash = hash_owner_token(self.OWNER_A)
            run_intelligence_pipeline(job_ok, repo_dir, "ok_repo", cleanup_after=False)
            self.assertIsNone(job_ok.owner_token)
            self.assertEqual(job_ok.owner_token_hash, hash_owner_token(self.OWNER_A))

            job_err = create_job("err_repo")
            job_err.owner_token = self.OWNER_B
            job_err.owner_token_hash = hash_owner_token(self.OWNER_B)
            with patch("app.services.intelligence_orchestrator.analysis_cache.compute_repo_fingerprint", side_effect=RuntimeError("boom")):
                with self.assertRaises(RuntimeError):
                    run_intelligence_pipeline(job_err, repo_dir, "err_repo", cleanup_after=False)
            self.assertIsNone(job_err.owner_token)


if __name__ == "__main__":
    unittest.main()
