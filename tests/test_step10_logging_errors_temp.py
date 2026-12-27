"""Focused regression tests for Step 10: error sanitization, logging & stale temp cleanup."""

from __future__ import annotations

import io
import json
import os
import tempfile
import time
import unittest
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.main import app, create_app
from app.services import intelligence_orchestrator as io_orch
from app.services import repo_loader
from app.services import session_persistence as sp
from app.services.intelligence_events import create_job


def _make_zip_bytes(filename: str = "app.py", content: str = "def f():\n    return 1\n") -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr(f"repo/{filename}", content)
    return buf.getvalue()


class TestStep10ErrorSanitizationAndTempCleanup(unittest.TestCase):
    OWNER_A = "step10_owner_alpha_token_123456"

    def setUp(self):
        from app.main import _request_buckets

        _request_buckets.clear()
        self.client = TestClient(app)

    def test_intelligence_error_sanitization_preserves_safe_and_hides_internal_details(self):
        # 1. Unexpected OSError / RuntimeError / sqlite3.Error with sensitive paths
        for exc in (
            OSError("Permission denied: '/tmp/codeatlas_abc123/repo/secret.py'"),
            RuntimeError("Failed at C:\\Users\\Admin\\.minusone_data\\sessions.db"),
            sp.sqlite3.OperationalError("unable to open database file /var/data/sessions.db"),
            ValueError("Invalid config at /home/user/secret_token=xyz"),
        ):
            msg = io_orch.sanitize_client_error(exc)
            self.assertEqual(msg, "Repository intelligence analysis failed.")
            self.assertNotIn("codeatlas_", msg)
            self.assertNotIn("sessions.db", msg)
            self.assertNotIn("/tmp/", msg)
            self.assertNotIn("secret", msg)

        # 2. Expected safe user-facing validation errors & GitHub clone timeout are preserved
        self.assertEqual(
            io_orch.sanitize_client_error(ValueError("Uploaded file is not a valid supported ZIP archive.")),
            "Uploaded file is not a valid supported ZIP archive.",
        )
        self.assertEqual(
            io_orch.sanitize_client_error(TimeoutError("GitHub repository clone timed out.")),
            "GitHub repository clone timed out.",
        )

    def test_intelligence_status_and_sse_never_expose_internal_paths_on_failure(self):
        job = create_job("secret-repo")
        job.owner_token_hash = sp.hash_owner_token(self.OWNER_A)

        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
            repo_dir = Path(tmp) / "codeatlas_leak_test"
            repo_dir.mkdir()
            (repo_dir / "main.py").write_text("x = 1\n", encoding="utf-8")

            with (
                patch.object(
                    io_orch,
                    "analyze_repository",
                    side_effect=OSError(f"Cannot read {repo_dir / 'main.py'}"),
                ),
                self.assertLogs(io_orch.logger.name, level="WARNING") as logs,
            ):
                with self.assertRaises(OSError):
                    io_orch.run_intelligence_pipeline(job, repo_dir, "secret-repo", cleanup_after=False)

        # Logs contain only operation and exception type, never path or tokens
        joined_logs = "\n".join(logs.output)
        self.assertIn("OSError", joined_logs)
        self.assertNotIn("codeatlas_leak_test", joined_logs)
        self.assertNotIn(self.OWNER_A, joined_logs)

        headers = {"X-MinusOne-Client-Token": self.OWNER_A}
        st = self.client.get(f"/api/intelligence/{job.analysis_id}/status", headers=headers)
        self.assertEqual(st.status_code, 200)
        body = st.json()
        self.assertEqual(body["status"], "FAILED")
        self.assertEqual(body["error"], "Repository intelligence analysis failed.")
        self.assertNotIn("codeatlas_leak_test", json.dumps(body))

        sse = self.client.get(f"/api/intelligence/{job.analysis_id}/events", headers=headers)
        self.assertEqual(sse.status_code, 200)
        self.assertIn("Repository intelligence analysis failed.", sse.text)
        self.assertNotIn("codeatlas_leak_test", sse.text)

    def test_session_restore_and_delete_sanitize_internal_value_errors(self):
        headers = {"X-MinusOne-Client-Token": self.OWNER_A}

        with patch(
            "app.routers.sessions.load_persisted_session",
            side_effect=ValueError("Repository artifact is corrupted: Expecting value at C:\\secret\\sessions.db"),
        ):
            res_restore = self.client.post("/api/sessions/valid_sess_1234/restore", headers=headers)
            self.assertEqual(res_restore.status_code, 422)
            self.assertEqual(res_restore.json(), {"detail": "Repository session could not be restored."})

        with patch(
            "app.routers.sessions.delete_persisted_session",
            side_effect=ValueError("Invalid session identifier at /var/data/artifacts/x.json"),
        ):
            res_delete = self.client.delete("/api/sessions/valid_sess_1234", headers=headers)
            self.assertEqual(res_delete.status_code, 400)
            self.assertEqual(res_delete.json(), {"detail": "Invalid repository session identifier."})

    def test_cleanup_stale_temp_repos_safety_rules_and_concurrency(self):
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
            temp_root = Path(tmp)
            outside_target = temp_root / "outside_precious_dir"
            outside_target.mkdir()
            (outside_target / "keep.txt").write_text("precious", encoding="utf-8")

            old_time = time.time() - 7200

            # 1. Old owned directory with no active lock -> REMOVED
            stale_dir = temp_root / "codeatlas_stale_1"
            stale_dir.mkdir()
            (stale_dir / ".codeatlas-root").touch()
            (stale_dir / "file.py").write_text("x = 1", encoding="utf-8")
            os.utime(stale_dir, (old_time, old_time))

            # 2. Old owned directory with dead PID lock -> REMOVED
            dead_lock_dir = temp_root / "codeatlas_dead_pid"
            dead_lock_dir.mkdir()
            (dead_lock_dir / ".codeatlas-root").touch()
            (dead_lock_dir / ".codeatlas-lock").write_text(
                json.dumps({"pid": 99999999, "created_at": old_time}),
                encoding="utf-8",
            )
            os.utime(dead_lock_dir, (old_time, old_time))

            # 3. Fresh owned directory -> PRESERVED
            fresh_dir = temp_root / "codeatlas_fresh_1"
            fresh_dir.mkdir()
            (fresh_dir / ".codeatlas-root").touch()

            # 4. Old owned directory with active lock (current PID) -> PRESERVED
            active_dir = temp_root / "codeatlas_active_1"
            active_dir.mkdir()
            (active_dir / ".codeatlas-root").touch()
            (active_dir / ".codeatlas-lock").write_text(
                json.dumps({"pid": os.getpid(), "created_at": old_time}),
                encoding="utf-8",
            )
            os.utime(active_dir, (old_time, old_time))

            # 5. Old directory with missing marker (uncertain ownership) -> PRESERVED
            no_marker_dir = temp_root / "codeatlas_no_marker"
            no_marker_dir.mkdir()
            os.utime(no_marker_dir, (old_time, old_time))

            # 6. Old directory with corrupt lock (uncertain lock state) -> PRESERVED
            corrupt_lock_dir = temp_root / "codeatlas_corrupt_lock"
            corrupt_lock_dir.mkdir()
            (corrupt_lock_dir / ".codeatlas-root").touch()
            (corrupt_lock_dir / ".codeatlas-lock").write_text("{corrupt", encoding="utf-8")
            os.utime(corrupt_lock_dir, (old_time, old_time))

            # 7. Unrelated directory -> UNTOUCHED
            unrelated_dir = temp_root / "other_app_tmp"
            unrelated_dir.mkdir()
            os.utime(unrelated_dir, (old_time, old_time))

            # 8. Symlink directory pointing outside -> PRESERVED & target untouched
            symlink_dir = temp_root / "codeatlas_symlink_1"
            try:
                symlink_dir.symlink_to(outside_target, target_is_directory=True)
            except OSError:
                symlink_dir = None

            # Concurrent cleanup attempts across threads
            with ThreadPoolExecutor(max_workers=4) as pool:
                results = list(
                    pool.map(
                        lambda _: repo_loader.cleanup_stale_temp_repos(
                            max_age_seconds=3600.0,
                            temp_root=temp_root,
                        ),
                        range(4),
                    )
                )

            self.assertEqual(sum(r["removed"] for r in results), 2)
            self.assertFalse(stale_dir.exists())
            self.assertFalse(dead_lock_dir.exists())
            self.assertTrue(fresh_dir.is_dir())
            self.assertTrue(active_dir.is_dir())
            self.assertTrue(no_marker_dir.is_dir())
            self.assertTrue(corrupt_lock_dir.is_dir())
            self.assertTrue(unrelated_dir.is_dir())
            self.assertTrue((outside_target / "keep.txt").is_file())
            if symlink_dir is not None:
                self.assertTrue(symlink_dir.is_symlink())

    def test_startup_cleanup_failure_does_not_block_app_creation(self):
        with patch("app.main.cleanup_stale_temp_repos", side_effect=OSError("temp scan failed")):
            created = create_app()
            res = TestClient(created).get("/api/health")
            self.assertEqual(res.status_code, 200)

    def test_normal_upload_still_cleans_temp_directory(self):
        zbytes = _make_zip_bytes()
        created_dirs = []
        orig_mkdtemp = tempfile.mkdtemp

        def tracking_mkdtemp(*args, **kwargs):
            d = orig_mkdtemp(*args, **kwargs)
            created_dirs.append(Path(d))
            return d

        with patch("app.services.repo_loader.tempfile.mkdtemp", side_effect=tracking_mkdtemp):
            res = self.client.post(
                "/api/upload",
                files={"file": ("demo.zip", zbytes, "application/zip")},
                headers={"X-MinusOne-Client-Token": self.OWNER_A},
            )
            self.assertEqual(res.status_code, 200, res.text)

        self.assertTrue(len(created_dirs) >= 1)
        for d in created_dirs:
            self.assertFalse(d.exists())


if __name__ == "__main__":
    unittest.main()
