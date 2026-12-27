"""Focused security tests for Step 06: storage endpoint security & isolation."""

from __future__ import annotations

import io
import json
import tempfile
import time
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


class TestStorageEndpointSecurity(unittest.TestCase):
    OWNER_A = "storage_owner_alpha_token_123456"
    OWNER_B = "storage_owner_beta_token_654321"

    def setUp(self):
        from app.main import _request_buckets

        _request_buckets.clear()
        self.temp_dir = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.data_dir = Path(self.temp_dir.name)
        self.db_path = self.data_dir / "sessions.db"
        self.artifacts_dir = self.data_dir / "artifacts"
        self.artifacts_dir.mkdir(parents=True, exist_ok=True)

        self.patchers = [
            patch.object(sp, "DATA_DIR", self.data_dir),
            patch.object(sp, "DB_PATH", self.db_path),
            patch.object(sp, "ARTIFACTS_DIR", self.artifacts_dir),
        ]
        for p in self.patchers:
            p.start()
        sp.init_db(self.db_path)
        self.client = TestClient(app)

    def tearDown(self):
        for p in reversed(self.patchers):
            p.stop()
        self.temp_dir.cleanup()

    def _upload_for(self, token: str, filename: str = "app.py", content: str = "def hello():\n    return 1\n") -> str:
        zbytes = _make_zip_bytes(filename, content)
        res = self.client.post(
            "/api/upload",
            files={"file": ("repo.zip", zbytes, "application/zip")},
            headers={"X-MinusOne-Client-Token": token},
        )
        self.assertEqual(res.status_code, 200, res.text)
        return res.json()["session_id"]

    def test_storage_endpoints_require_valid_ownership_token(self):
        for method, path in [
            ("GET", "/api/sessions/storage-info"),
            ("GET", "/api/sessions"),
            ("POST", "/api/sessions/nonexistent_session_1234/restore"),
            ("DELETE", "/api/sessions/nonexistent_session_1234"),
        ]:
            res_missing = self.client.request(method, path)
            self.assertEqual(res_missing.status_code, 401, f"{method} {path} without token")

            for bad_token in ["short", "bad token with spaces", "../traversal", "a" * 200]:
                res_bad = self.client.request(
                    method,
                    path,
                    headers={"X-MinusOne-Client-Token": bad_token},
                )
                self.assertEqual(res_bad.status_code, 401, f"{method} {path} with bad token {bad_token!r}")

    def test_storage_info_scopes_metrics_to_owner_and_hides_server_paths(self):
        session_a = self._upload_for(self.OWNER_A)

        res_a = self.client.get(
            "/api/sessions/storage-info",
            headers={"X-MinusOne-Client-Token": self.OWNER_A},
        )
        self.assertEqual(res_a.status_code, 200, res_a.text)
        data_a = res_a.json()

        self.assertEqual(data_a["owner_sessions"], 1)
        self.assertGreater(data_a["owner_storage_bytes"], 0)
        self.assertIn("max_persisted_sessions", data_a)
        self.assertIn("ttl_days", data_a)
        self.assertIn("max_storage_mb", data_a)

        # Ensure sensitive server paths & internal config flags are absent
        for forbidden_key in ("data_dir", "explicitly_configured", "durable_warning", "artifact_path", "owner_token_hash"):
            self.assertNotIn(forbidden_key, data_a)
        serialized_a = json.dumps(data_a)
        self.assertNotIn(str(self.data_dir), serialized_a)
        self.assertNotIn(str(self.artifacts_dir), serialized_a)
        self.assertNotIn(self.OWNER_A, serialized_a)

        # Owner B must not see Owner A's session count or storage bytes
        res_b = self.client.get(
            "/api/sessions/storage-info",
            headers={"X-MinusOne-Client-Token": self.OWNER_B},
        )
        self.assertEqual(res_b.status_code, 200, res_b.text)
        data_b = res_b.json()
        self.assertEqual(data_b["owner_sessions"], 0)
        self.assertEqual(data_b["owner_storage_bytes"], 0)

        # GET /api/sessions must also scope both sessions and storage to Owner B
        list_b = self.client.get(
            "/api/sessions",
            headers={"X-MinusOne-Client-Token": self.OWNER_B},
        )
        self.assertEqual(list_b.status_code, 200, list_b.text)
        body_b = list_b.json()
        self.assertEqual(body_b["sessions"], [])
        self.assertEqual(body_b["storage"]["owner_sessions"], 0)
        self.assertEqual(body_b["storage"]["owner_storage_bytes"], 0)
        self.assertNotIn("data_dir", body_b["storage"])
        self.assertNotIn(session_a, json.dumps(body_b))

    def test_wrong_owner_cannot_restore_or_delete_another_owners_session(self):
        session_a = self._upload_for(self.OWNER_A)
        missing_id = "nonexistent_session_9999"

        res_restore_wrong = self.client.post(
            f"/api/sessions/{session_a}/restore",
            headers={"X-MinusOne-Client-Token": self.OWNER_B},
        )
        res_restore_missing = self.client.post(
            f"/api/sessions/{missing_id}/restore",
            headers={"X-MinusOne-Client-Token": self.OWNER_B},
        )
        self.assertEqual(res_restore_wrong.status_code, 404)
        self.assertEqual(res_restore_missing.status_code, 404)
        self.assertEqual(res_restore_wrong.json(), {"detail": "Saved repository session not found."})
        self.assertEqual(res_restore_wrong.json(), res_restore_missing.json())

        res_delete_wrong = self.client.delete(
            f"/api/sessions/{session_a}",
            headers={"X-MinusOne-Client-Token": self.OWNER_B},
        )
        res_delete_missing = self.client.delete(
            f"/api/sessions/{missing_id}",
            headers={"X-MinusOne-Client-Token": self.OWNER_B},
        )
        self.assertEqual(res_delete_wrong.status_code, 404)
        self.assertEqual(res_delete_missing.status_code, 404)
        self.assertEqual(res_delete_wrong.json(), {"detail": "Saved repository session not found."})
        self.assertEqual(res_delete_wrong.json(), res_delete_missing.json())

        # Owner A's session remains intact
        list_a = self.client.get(
            "/api/sessions",
            headers={"X-MinusOne-Client-Token": self.OWNER_A},
        )
        self.assertEqual(list_a.status_code, 200)
        self.assertEqual(len(list_a.json()["sessions"]), 1)
        self.assertEqual(list_a.json()["sessions"][0]["session_id"], session_a)

    def test_arbitrary_filesystem_path_attempts_are_rejected(self):
        for bad_id in ["../etc/passwd", "..\\..\\secret", "foo/bar", "session;rm", "a" * 200]:
            res_restore = self.client.post(
                f"/api/sessions/{bad_id}/restore",
                headers={"X-MinusOne-Client-Token": self.OWNER_A},
            )
            self.assertIn(res_restore.status_code, (400, 403, 404, 422))

            res_delete = self.client.delete(
                f"/api/sessions/{bad_id}",
                headers={"X-MinusOne-Client-Token": self.OWNER_A},
            )
            self.assertIn(res_delete.status_code, (400, 403, 404, 422))

            with self.assertRaises(ValueError):
                sp.validate_session_id(bad_id)

        with self.assertRaises(ValueError):
            sp._safe_artifact_path(str(self.data_dir.parent / "outside.json"))

    def test_normal_upload_restore_and_expired_cleanup(self):
        session_a = self._upload_for(self.OWNER_A)

        # Clear in-memory store to simulate restart, then restore as Owner A
        store.sessions.pop(session_a, None)
        res_restore = self.client.post(
            f"/api/sessions/{session_a}/restore",
            headers={"X-MinusOne-Client-Token": self.OWNER_A},
        )
        self.assertEqual(res_restore.status_code, 200, res_restore.text)
        self.assertEqual(res_restore.json()["session_id"], session_a)
        self.assertIn(session_a, store.sessions)

        # Force session expiration in SQLite and verify storage-info cleans it up
        past = time.time() - 10
        conn = sp._connect(self.db_path)
        try:
            with conn:
                conn.execute(
                    "UPDATE sessions SET expires_at = ? WHERE session_id = ?",
                    (past, session_a),
                )
        finally:
            conn.close()

        res_after_expiry = self.client.get(
            "/api/sessions/storage-info",
            headers={"X-MinusOne-Client-Token": self.OWNER_A},
        )
        self.assertEqual(res_after_expiry.status_code, 200, res_after_expiry.text)
        self.assertEqual(res_after_expiry.json()["owner_sessions"], 0)
        self.assertEqual(res_after_expiry.json()["owner_storage_bytes"], 0)

    def _persisted_ids(self) -> set[str]:
        conn = sp._connect(self.db_path)
        try:
            return {r["session_id"] for r in conn.execute("SELECT session_id FROM sessions").fetchall()}
        finally:
            conn.close()

    def test_cross_owner_eviction_protection_for_active_and_inactive_sessions(self):
        with (
            patch.object(sp, "MAX_PERSISTED_SESSIONS", 1),
            patch.object(sp, "GLOBAL_MAX_PERSISTED_SESSIONS", 4),
        ):
            session_a = self._upload_for(self.OWNER_A, "a.py", "def a(): return 1\n")

            # Owner B saving + querying must NOT evict Owner A's active session
            session_b1 = self._upload_for(self.OWNER_B, "b1.py", "def b1(): return 2\n")
            self.assertEqual(self.client.get("/api/sessions/storage-info", headers={"X-MinusOne-Client-Token": self.OWNER_B}).status_code, 200)
            self.assertEqual(self.client.get("/api/sessions", headers={"X-MinusOne-Client-Token": self.OWNER_B}).status_code, 200)
            self.assertIn(session_a, self._persisted_ids())

            # Make Owner A's session INACTIVE in memory, and make Owner B's session inactive too
            store.sessions.pop(session_a, None)
            store.sessions.pop(session_b1, None)

            # Owner B saving a second session evicts ONLY Owner B's own inactive session_b1,
            # NEVER Owner A's inactive persisted session_a
            session_b2 = self._upload_for(self.OWNER_B, "b2.py", "def b2(): return 3\n")
            ids = self._persisted_ids()
            self.assertIn(session_a, ids)
            self.assertNotIn(session_b1, ids)
            self.assertIn(session_b2, ids)

    def test_per_owner_and_global_hard_limits_reject_cleanly_without_orphans(self):
        from app.services.analyzer import analyze

        repo_dir = self.data_dir / "sample_repo"
        repo_dir.mkdir(parents=True, exist_ok=True)
        (repo_dir / "mod.py").write_text("def f():\n    return 42\n", encoding="utf-8")
        result, sources, file_index = analyze(repo_dir, repo_name="sample_repo")

        # 1. Per-owner exhaustion when all of Owner A's sessions are active/protected
        with (
            patch.object(sp, "MAX_PERSISTED_SESSIONS", 1),
            patch.object(sp, "GLOBAL_MAX_PERSISTED_SESSIONS", 10),
        ):
            sp.save_persisted_session(
                session_id="sess_a_active_1",
                owner_token=self.OWNER_A,
                repo_name="r1",
                source_type="zip",
                source_label="r1.zip",
                fingerprint="fp1",
                analysis_result=result,
                sources=sources,
                file_index=file_index,
                data_dir=self.data_dir,
                db_path=self.db_path,
            )
            store.save_session("sess_a_active_1", result, owner_token_hash=sp.hash_owner_token(self.OWNER_A))
            try:
                with self.assertRaises(sp.PersistenceCapacityError):
                    sp.save_persisted_session(
                        session_id="sess_a_blocked_2",
                        owner_token=self.OWNER_A,
                        repo_name="r2",
                        source_type="zip",
                        source_label="r2.zip",
                        fingerprint="fp2",
                        analysis_result=result,
                        sources=sources,
                        file_index=file_index,
                        data_dir=self.data_dir,
                        db_path=self.db_path,
                    )
                self.assertNotIn("sess_a_blocked_2", self._persisted_ids())
                self.assertFalse((self.artifacts_dir / "sess_a_blocked_2.json").exists())
            finally:
                store.sessions.pop("sess_a_active_1", None)

        # 2. Global hard limit reached by Owner A -> Owner B cannot evict Owner A and fails safely
        with (
            patch.object(sp, "MAX_PERSISTED_SESSIONS", 1),
            patch.object(sp, "GLOBAL_MAX_PERSISTED_SESSIONS", 1),
        ):
            with self.assertRaises(sp.PersistenceCapacityError):
                sp.save_persisted_session(
                    session_id="sess_b_global_blocked",
                    owner_token=self.OWNER_B,
                    repo_name="rb",
                    source_type="zip",
                    source_label="rb.zip",
                    fingerprint="fpb",
                    analysis_result=result,
                    sources=sources,
                    file_index=file_index,
                    data_dir=self.data_dir,
                    db_path=self.db_path,
                )
            self.assertEqual(self._persisted_ids(), {"sess_a_active_1"})
            self.assertFalse((self.artifacts_dir / "sess_b_global_blocked.json").exists())

            # 3. Once Owner A's session expires, global expired cleanup frees capacity for Owner B
            conn = sp._connect(self.db_path)
            try:
                with conn:
                    conn.execute(
                        "UPDATE sessions SET expires_at = ? WHERE session_id = ?",
                        (time.time() - 10, "sess_a_active_1"),
                    )
            finally:
                conn.close()

            sp.save_persisted_session(
                session_id="sess_b_after_expiry",
                owner_token=self.OWNER_B,
                repo_name="rb2",
                source_type="zip",
                source_label="rb2.zip",
                fingerprint="fpb2",
                analysis_result=result,
                sources=sources,
                file_index=file_index,
                data_dir=self.data_dir,
                db_path=self.db_path,
            )
            self.assertEqual(self._persisted_ids(), {"sess_b_after_expiry"})
            self.assertFalse((self.artifacts_dir / "sess_a_active_1.json").exists())
            self.assertTrue((self.artifacts_dir / "sess_b_after_expiry.json").exists())


class TestStorageTransactionAndRecovery(unittest.TestCase):
    OWNER_A = "tx_owner_alpha_token_123456"
    OWNER_B = "tx_owner_beta_token_654321"

    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.data_dir = Path(self.temp_dir.name)
        self.db_path = self.data_dir / "sessions.db"
        self.artifacts_dir = self.data_dir / "artifacts"
        self.artifacts_dir.mkdir(parents=True, exist_ok=True)
        self.repo_dir = self.data_dir / "repo"
        self.repo_dir.mkdir(parents=True, exist_ok=True)
        (self.repo_dir / "app.py").write_text("def v1():\n    return 1\n", encoding="utf-8")

        from app.services.analyzer import analyze

        self.result_v1, self.sources_v1, self.index_v1 = analyze(self.repo_dir, repo_name="tx-repo-v1")
        (self.repo_dir / "app.py").write_text("def v2():\n    return 2\n", encoding="utf-8")
        self.result_v2, self.sources_v2, self.index_v2 = analyze(self.repo_dir, repo_name="tx-repo-v2")

        self.patchers = [
            patch.object(sp, "DATA_DIR", self.data_dir),
            patch.object(sp, "DB_PATH", self.db_path),
            patch.object(sp, "ARTIFACTS_DIR", self.artifacts_dir),
        ]
        for p in self.patchers:
            p.start()
        sp.init_db(self.db_path)

    def tearDown(self):
        for p in reversed(self.patchers):
            p.stop()
        self.temp_dir.cleanup()

    def _save(self, sid: str, owner: str, version: int = 1):
        res = self.result_v1 if version == 1 else self.result_v2
        src = self.sources_v1 if version == 1 else self.sources_v2
        idx = self.index_v1 if version == 1 else self.index_v2
        return sp.save_persisted_session(
            session_id=sid,
            owner_token=owner,
            repo_name=f"repo-v{version}",
            source_type="zip",
            source_label=f"v{version}.zip",
            fingerprint=f"fp-v{version}",
            analysis_result=res,
            sources=src,
            file_index=idx,
            data_dir=self.data_dir,
            db_path=self.db_path,
        )

    def _row(self, sid: str):
        with sp._transaction(self.db_path, immediate=False) as conn:
            return conn.execute("SELECT * FROM sessions WHERE session_id = ?", (sid,)).fetchone()

    def test_expired_cleanup_followed_by_capacity_or_write_failure_preserves_expired_files(self):
        self._save("sess_exp_keep", self.OWNER_A, 1)
        exp_art = self.artifacts_dir / "sess_exp_keep.json"
        self.assertTrue(exp_art.is_file())

        with sp._transaction(self.db_path, immediate=True) as conn:
            conn.execute("UPDATE sessions SET expires_at = ? WHERE session_id = ?", (time.time() - 10, "sess_exp_keep"))

        # 1. Capacity failure after _cleanup_expired_sessions -> DB rolls back & file preserved
        with patch.object(sp, "MAX_STORAGE_BYTES", 1):
            with self.assertRaises(sp.PersistenceCapacityError):
                self._save("sess_new_cap_fail", self.OWNER_B, 1)
        self.assertIsNotNone(self._row("sess_exp_keep"))
        self.assertTrue(exp_art.is_file())

        # 2. Artifact write failure after _cleanup_expired_sessions -> DB rolls back & file preserved
        with patch.object(sp, "_stage_artifact_bytes", side_effect=OSError("disk full")):
            with self.assertRaises(OSError):
                self._save("sess_new_disk_fail", self.OWNER_B, 1)
        self.assertIsNotNone(self._row("sess_exp_keep"))
        self.assertTrue(exp_art.is_file())

    def test_existing_artifact_overwrite_followed_by_sql_or_commit_failure_preserves_original(self):
        self._save("sess_overwrite", self.OWNER_A, 1)
        art_path = self.artifacts_dir / "sess_overwrite.json"
        original_bytes = art_path.read_bytes()
        original_row = self._row("sess_overwrite")

        # 1. SQL INSERT failure
        real_connect = sp._connect

        class FailInsertConn:
            def __init__(self, inner):
                self._inner = inner

            def execute(self, sql, params=()):
                if "INSERT INTO sessions" in sql:
                    raise RuntimeError("simulated SQL failure")
                return self._inner.execute(sql, params)

            def __getattr__(self, name):
                return getattr(self._inner, name)

        with patch.object(sp, "_connect", side_effect=lambda *a, **kw: FailInsertConn(real_connect(*a, **kw))):
            with self.assertRaises(RuntimeError):
                self._save("sess_overwrite", self.OWNER_A, 2)

        self.assertEqual(art_path.read_bytes(), original_bytes)
        self.assertEqual(self._row("sess_overwrite")["repo_name"], original_row["repo_name"])
        self.assertEqual(list(self.artifacts_dir.glob("*.staged")), [])

        # 2. SQLite commit failure
        class FailCommitConn:
            def __init__(self, inner):
                self._inner = inner

            def commit(self):
                raise RuntimeError("simulated commit failure")

            def __getattr__(self, name):
                return getattr(self._inner, name)

        with patch.object(sp, "_connect", side_effect=lambda *a, **kw: FailCommitConn(real_connect(*a, **kw))):
            with self.assertRaises(RuntimeError):
                self._save("sess_overwrite", self.OWNER_A, 2)

        self.assertEqual(art_path.read_bytes(), original_bytes)
        self.assertEqual(self._row("sess_overwrite")["repo_name"], original_row["repo_name"])
        self.assertEqual(list(self.artifacts_dir.glob("*.staged")), [])

    def test_successful_create_and_replace_leave_no_staged_files(self):
        self._save("sess_lifecycle", self.OWNER_A, 1)
        row1 = self._row("sess_lifecycle")
        self.assertEqual(row1["staged_artifact_path"], "")
        self.assertEqual(row1["staged_sha256"], "")
        self.assertTrue((self.artifacts_dir / "sess_lifecycle.json").is_file())
        self.assertEqual(list(self.artifacts_dir.glob("*.staged")), [])

        self._save("sess_lifecycle", self.OWNER_A, 2)
        row2 = self._row("sess_lifecycle")
        self.assertEqual(row2["repo_name"], "repo-v2")
        self.assertEqual(row2["staged_artifact_path"], "")
        self.assertEqual(list(self.artifacts_dir.glob("*.staged")), [])

    def test_crash_recovery_between_commit_and_promotion_and_corrupt_staged_handling(self):
        # Simulate crash right after DB commit before os.replace promotes the staged artifact
        with patch.object(sp.os, "replace", side_effect=SystemExit("simulated crash before promotion")):
            with self.assertRaises(SystemExit):
                self._save("sess_crash_new", self.OWNER_A, 1)

        row = self._row("sess_crash_new")
        self.assertTrue(row["staged_artifact_path"])
        self.assertFalse((self.artifacts_dir / "sess_crash_new.json").exists())

        # Listing triggers recovery and promotes the valid staged artifact
        listed = sp.list_persisted_sessions(self.OWNER_A, db_path=self.db_path)
        self.assertEqual(len(listed), 1)
        self.assertTrue(listed[0]["restorable"])
        self.assertTrue((self.artifacts_dir / "sess_crash_new.json").is_file())
        self.assertEqual(self._row("sess_crash_new")["staged_artifact_path"], "")

        restored = sp.load_persisted_session("sess_crash_new", self.OWNER_A, db_path=self.db_path)
        self.assertEqual(restored["repo_name"], "repo-v1")

        # Corrupt staged file -> fail closed, preserve evidence
        with patch.object(sp.os, "replace", side_effect=SystemExit("simulated crash")):
            with self.assertRaises(SystemExit):
                self._save("sess_crash_new", self.OWNER_A, 2)

        staged = Path(self._row("sess_crash_new")["staged_artifact_path"])
        staged.write_bytes(b"corrupted-json-payload")

        listed_corrupt = sp.list_persisted_sessions(self.OWNER_A, db_path=self.db_path)
        self.assertFalse(listed_corrupt[0]["restorable"])
        self.assertEqual(listed_corrupt[0]["status"], "INCOMPLETE")
        self.assertTrue(staged.is_file())  # evidence preserved

        with self.assertRaises(ValueError):
            sp.load_persisted_session("sess_crash_new", self.OWNER_A, db_path=self.db_path)

        # Missing staged file -> fail closed
        staged.unlink()
        with self.assertRaises(ValueError):
            sp.load_persisted_session("sess_crash_new", self.OWNER_A, db_path=self.db_path)

    def test_begin_immediate_and_connection_closure_on_success_and_failure(self):
        real_connect = sp._connect
        opened_conns = []
        seen_sql = []

        class TrackingConn:
            def __init__(self, inner):
                self._inner = inner
                self.closed = False
                opened_conns.append(self)

            def execute(self, sql, params=()):
                seen_sql.append(sql)
                return self._inner.execute(sql, params)

            def close(self):
                self.closed = True
                return self._inner.close()

            def __getattr__(self, name):
                return getattr(self._inner, name)

        with patch.object(sp, "_connect", side_effect=lambda *a, **kw: TrackingConn(real_connect(*a, **kw))):
            self._save("sess_conn_ok", self.OWNER_A, 1)
            self.assertTrue(any("BEGIN IMMEDIATE" in s for s in seen_sql))
            self.assertTrue(all(c.closed for c in opened_conns))

            opened_conns.clear()
            with patch.object(sp, "MAX_STORAGE_BYTES", 1):
                with self.assertRaises(sp.PersistenceCapacityError):
                    self._save("sess_conn_fail", self.OWNER_B, 1)
            self.assertTrue(len(opened_conns) > 0)
            self.assertTrue(all(c.closed for c in opened_conns))

        # Simulated SQLite lock contention on BEGIN IMMEDIATE raises cleanly and closes connection
        class LockedConn:
            def __init__(self, inner):
                self._inner = inner
                self.closed = False
                opened_conns.append(self)

            def execute(self, sql, params=()):
                if "BEGIN IMMEDIATE" in sql:
                    raise sp.sqlite3.OperationalError("database is locked")
                return self._inner.execute(sql, params)

            def close(self):
                self.closed = True
                return self._inner.close()

            def __getattr__(self, name):
                return getattr(self._inner, name)

        opened_conns.clear()
        with patch.object(sp, "_connect", side_effect=lambda *a, **kw: LockedConn(real_connect(*a, **kw))):
            with self.assertRaises(sp.sqlite3.OperationalError):
                self._save("sess_locked", self.OWNER_A, 1)
            self.assertTrue(all(c.closed for c in opened_conns))


class TestArtifactReconciliationAndPhysicalAccounting(unittest.TestCase):
    OWNER_A = "recon_owner_alpha_token_123456"
    OWNER_B = "recon_owner_beta_token_654321"

    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.data_dir = Path(self.temp_dir.name)
        self.db_path = self.data_dir / "sessions.db"
        self.artifacts_dir = self.data_dir / "artifacts"
        self.artifacts_dir.mkdir(parents=True, exist_ok=True)
        self.repo_dir = self.data_dir / "repo"
        self.repo_dir.mkdir(parents=True, exist_ok=True)
        (self.repo_dir / "app.py").write_text("def x():\n    return 1\n", encoding="utf-8")

        from app.services.analyzer import analyze

        self.result, self.sources, self.index = analyze(self.repo_dir, repo_name="recon-repo")
        self.patchers = [
            patch.object(sp, "DATA_DIR", self.data_dir),
            patch.object(sp, "DB_PATH", self.db_path),
            patch.object(sp, "ARTIFACTS_DIR", self.artifacts_dir),
        ]
        for p in self.patchers:
            p.start()
        sp.init_db(self.db_path)

    def tearDown(self):
        for p in reversed(self.patchers):
            p.stop()
        self.temp_dir.cleanup()

    def _save(self, sid: str, owner: str):
        return sp.save_persisted_session(
            session_id=sid,
            owner_token=owner,
            repo_name="recon-repo",
            source_type="zip",
            source_label="recon.zip",
            fingerprint="fp-recon",
            analysis_result=self.result,
            sources=self.sources,
            file_index=self.index,
            data_dir=self.data_dir,
            db_path=self.db_path,
        )

    def test_reconcile_removes_orphaned_staged_and_json_while_preserving_ambiguous_and_leased(self):
        self._save("sess_valid", self.OWNER_A)

        # Orphaned .staged from uncommitted transaction
        orphan_staged = self.artifacts_dir / ".sess_uncommitted.deadbeef1234.staged"
        orphan_staged.write_bytes(b"uncommitted-staged-data")

        # Orphaned .json from post-commit eviction/cleanup crash
        orphan_json = self.artifacts_dir / "sess_evicted_orphan.json"
        orphan_json.write_bytes(b'{"orphan": true}')

        # Ambiguous unexpected file -> must be preserved
        ambiguous = self.artifacts_dir / "diagnostic_notes.txt"
        ambiguous.write_bytes(b"keep-me-for-diagnosis")

        # Actively leased .staged file -> must be preserved until lease expires
        leased_staged = self.artifacts_dir / ".sess_in_flight.abcdef123456.staged"
        leased_staged.write_bytes(b"in-flight-staged")
        with sp._transaction(self.db_path, immediate=True) as conn:
            now = time.time()
            conn.execute(
                "INSERT INTO artifact_leases (lease_path, session_id, pid, acquired_at, expires_at) VALUES (?, ?, ?, ?, ?)",
                (str(leased_staged), "sess_in_flight", 1234, now, now + 60.0),
            )

        summary = sp.reconcile_artifacts(data_dir=self.data_dir, db_path=self.db_path)
        self.assertEqual(summary["removed"], 2)
        self.assertEqual(summary["preserved_ambiguous"], 1)
        self.assertEqual(summary["failed"], 0)
        self.assertFalse(orphan_staged.exists())
        self.assertFalse(orphan_json.exists())
        self.assertTrue(ambiguous.is_file())
        self.assertTrue(leased_staged.is_file())
        self.assertTrue((self.artifacts_dir / "sess_valid.json").is_file())

    def test_reconcile_preserves_pending_staged_recovery_record(self):
        with patch.object(sp.os, "replace", side_effect=SystemExit("crash before promotion")):
            with self.assertRaises(SystemExit):
                self._save("sess_pending_rec", self.OWNER_A)

        with sp._transaction(self.db_path, immediate=False) as conn:
            staged_path = Path(
                conn.execute(
                    "SELECT staged_artifact_path FROM sessions WHERE session_id = ?",
                    ("sess_pending_rec",),
                ).fetchone()["staged_artifact_path"]
            )
        self.assertTrue(staged_path.is_file())

        summary = sp.reconcile_artifacts(data_dir=self.data_dir, db_path=self.db_path)
        self.assertEqual(summary["removed"], 0)
        self.assertTrue(staged_path.is_file())

    def test_failed_unlink_logs_warning_counts_physical_bytes_and_retries(self):
        orphan_json = self.artifacts_dir / "sess_locked_orphan.json"
        orphan_json.write_bytes(b"X" * 4096)

        with (
            patch.object(Path, "unlink", side_effect=PermissionError(13, "locked")),
            self.assertLogs(sp.logger.name, level="WARNING") as logs,
        ):
            summary = sp.reconcile_artifacts(data_dir=self.data_dir, db_path=self.db_path)

        self.assertEqual(summary["failed"], 1)
        self.assertGreaterEqual(summary["physical_bytes"], 4096)
        self.assertTrue(orphan_json.is_file())
        self.assertTrue(any("sess_locked_orphan.json" in m for m in logs.output))
        self.assertFalse(any(str(self.data_dir) in m for m in logs.output))

        # Retry once lock clears
        retry = sp.reconcile_artifacts(data_dir=self.data_dir, db_path=self.db_path)
        self.assertEqual(retry["removed"], 1)
        self.assertEqual(retry["failed"], 0)
        self.assertFalse(orphan_json.exists())

    def test_physical_disk_accounting_enforces_global_limit_including_ambiguous_files(self):
        # Ambiguous file cannot be deleted by reconciliation, so it occupies real physical quota
        ambiguous = self.artifacts_dir / "preserved_blob.bin"
        ambiguous.write_bytes(b"B" * 8192)

        with (
            patch.object(sp, "MAX_STORAGE_BYTES", 100_000),
            patch.object(sp, "GLOBAL_MAX_STORAGE_BYTES", 9000),
        ):
            with self.assertRaises(sp.PersistenceCapacityError):
                self._save("sess_phys_blocked", self.OWNER_A)
            self.assertFalse((self.artifacts_dir / "sess_phys_blocked.json").exists())
            self.assertEqual(list(self.artifacts_dir.glob("*.staged")), [])
            self.assertTrue(ambiguous.is_file())

    def test_startup_init_db_reconciles_orphans(self):
        orphan = self.artifacts_dir / "sess_startup_orphan.json"
        orphan.write_bytes(b"stale")
        sp._reconciled_dbs.discard(str(self.db_path.resolve()))
        sp.init_db(self.db_path)
        self.assertFalse(orphan.exists())

    def test_concurrent_save_and_reconcile_across_processes(self):
        import subprocess
        import sys

        self._save("sess_proc_seed", self.OWNER_A)
        script = (
            "from pathlib import Path; "
            "from app.services import session_persistence as sp; "
            f"res = sp.reconcile_artifacts(data_dir=Path({str(self.data_dir)!r}), db_path=Path({str(self.db_path)!r})); "
            "assert res['failed'] == 0"
        )
        proc = subprocess.Popen(
            [sys.executable, "-c", script],
            cwd=str(Path(__file__).resolve().parent.parent),
        )
        self._save("sess_proc_main", self.OWNER_B)
        rc = proc.wait(timeout=15)
        self.assertEqual(rc, 0)
        self.assertTrue((self.artifacts_dir / "sess_proc_seed.json").is_file())
        self.assertTrue((self.artifacts_dir / "sess_proc_main.json").is_file())


if __name__ == "__main__":
    unittest.main()
