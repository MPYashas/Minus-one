"""Automated tests for Step 02: AI request rate limiting."""

from __future__ import annotations

import os
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.main import app
from app.services.intelligence_events import create_job
from app.services.intelligence_orchestrator import run_intelligence_pipeline
from app.services.rate_limiter import ai_rate_limiter
from app.services.session_persistence import hash_owner_token


class TestAIRateLimiting(unittest.TestCase):
    OWNER_A = "ai_rl_owner_alpha_123456"
    OWNER_B = "ai_rl_owner_beta_654321"

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.rl_db_path = Path(self.tmp.name) / "rate_limits.db"
        self._env_patch = patch.dict(
            os.environ,
            {"MINUSONE_RATE_LIMIT_DB_PATH": str(self.rl_db_path)},
            clear=False,
        )
        self._env_patch.start()
        ai_rate_limiter.clear()
        repo_dir = Path(self.tmp.name) / "repo"
        repo_dir.mkdir()
        (repo_dir / "service.py").write_text(
            "def process_order(amount: int) -> int:\n    return amount * 2\n",
            encoding="utf-8",
        )

        self.job_a = create_job("repo_a")
        self.job_a.owner_token_hash = hash_owner_token(self.OWNER_A)
        run_intelligence_pipeline(self.job_a, repo_dir, "repo_a", cleanup_after=False)

        self.job_b = create_job("repo_b")
        self.job_b.owner_token_hash = hash_owner_token(self.OWNER_B)
        run_intelligence_pipeline(self.job_b, repo_dir, "repo_b", cleanup_after=False)

        self.client = TestClient(app)

    def tearDown(self):
        ai_rate_limiter.clear()
        self._env_patch.stop()
        self.tmp.cleanup()

    def _ask(self, session_id: str, token: str | None, question: str = "Explain process_order"):
        headers = {"X-MinusOne-Client-Token": token} if token is not None else {}
        return self.client.post(
            "/api/ai/ask",
            json={"session_id": session_id, "question": question},
            headers=headers,
        )

    def test_below_at_and_above_limit_and_retry_after_and_reset(self):
        fake_now = [1000.0]

        def monotonic_fn():
            return fake_now[0]

        with (
            patch.dict(
                os.environ,
                {
                    "GEMINI_API_KEY": "secret-gemini-key",
                    "OPENAI_API_KEY": "",
                    "MINUSONE_AI_REQUESTS_PER_MINUTE": "3",
                    "MINUSONE_AI_RATE_WINDOW_SECONDS": "60",
                },
                clear=False,
            ),
            patch("app.routers.ai._call_gemini", return_value=("Grounded answer", "gemini-mock")),
            patch("app.services.rate_limiter.time.time", side_effect=monotonic_fn),
        ):
            # Requests 1, 2, 3 (below and at limit) succeed
            for i in range(3):
                res = self._ask(self.job_a.session_id, self.OWNER_A, f"Q{i}")
                self.assertEqual(res.status_code, 200, res.text)

            # Request 4 (exceeding limit) returns 429 with Retry-After and no secrets
            res4 = self._ask(self.job_a.session_id, self.OWNER_A, "Q3")
            self.assertEqual(res4.status_code, 429)
            retry_after = int(res4.headers.get("Retry-After", "0"))
            self.assertGreaterEqual(retry_after, 1)
            self.assertLessEqual(retry_after, 60)
            self.assertNotIn(self.OWNER_A, res4.text)
            self.assertNotIn("secret-gemini-key", res4.text)

            # Advance time past window -> quota resets
            fake_now[0] += 61.0
            res_after_reset = self._ask(self.job_a.session_id, self.OWNER_A, "Q4")
            self.assertEqual(res_after_reset.status_code, 200)

    def test_independent_owner_limits_and_invalid_token_cannot_bypass(self):
        with (
            patch.dict(
                os.environ,
                {
                    "GEMINI_API_KEY": "secret-gemini-key",
                    "OPENAI_API_KEY": "",
                    "MINUSONE_AI_REQUESTS_PER_MINUTE": "2",
                },
                clear=False,
            ),
            patch("app.routers.ai._call_gemini", return_value=("Grounded answer", "gemini-mock")),
        ):
            # Exhaust Owner A
            self.assertEqual(self._ask(self.job_a.session_id, self.OWNER_A).status_code, 200)
            self.assertEqual(self._ask(self.job_a.session_id, self.OWNER_A).status_code, 200)
            self.assertEqual(self._ask(self.job_a.session_id, self.OWNER_A).status_code, 429)

            # Missing or invalid tokens are rejected with 401 before rate limiter / AI
            self.assertEqual(self._ask(self.job_a.session_id, None).status_code, 401)
            self.assertEqual(self._ask(self.job_a.session_id, "bad").status_code, 401)

            # Owner B has an independent bucket and still succeeds
            self.assertEqual(self._ask(self.job_b.session_id, self.OWNER_B).status_code, 200)
            self.assertEqual(self._ask(self.job_b.session_id, self.OWNER_B).status_code, 200)
            self.assertEqual(self._ask(self.job_b.session_id, self.OWNER_B).status_code, 429)

    def test_openai_and_fallback_paths_respect_rate_limit(self):
        with (
            patch.dict(
                os.environ,
                {
                    "GEMINI_API_KEY": "",
                    "OPENAI_API_KEY": "secret-openai-key",
                    "MINUSONE_AI_REQUESTS_PER_MINUTE": "1",
                },
                clear=False,
            ),
            patch("app.routers.ai._call_openai", return_value=("OpenAI answer", "gpt-4o-mini")),
        ):
            self.assertEqual(self._ask(self.job_a.session_id, self.OWNER_A).status_code, 200)
            res2 = self._ask(self.job_a.session_id, self.OWNER_A)
            self.assertEqual(res2.status_code, 429)
            self.assertNotIn("secret-openai-key", res2.text)

    def test_concurrent_requests_cannot_exceed_limit(self):
        with (
            patch.dict(
                os.environ,
                {
                    "GEMINI_API_KEY": "secret-gemini-key",
                    "OPENAI_API_KEY": "",
                    "MINUSONE_AI_REQUESTS_PER_MINUTE": "3",
                },
                clear=False,
            ),
            patch("app.routers.ai._call_gemini", return_value=("Concurrent ok", "gemini-mock")),
        ):
            def _worker(idx: int) -> int:
                return self._ask(self.job_a.session_id, self.OWNER_A, f"QC{idx}").status_code

            with ThreadPoolExecutor(max_workers=8) as pool:
                statuses = list(pool.map(_worker, range(10)))

            self.assertEqual(statuses.count(200), 3, f"Unexpected 200 count: {statuses}")
            self.assertEqual(statuses.count(429), 7, f"Unexpected 429 count: {statuses}")

    def test_active_buckets_never_evicted_and_expired_reclaimed(self):
        from fastapi import HTTPException
        from app.services.rate_limiter import SlidingWindowRateLimiter

        fake_now = [2000.0]
        limiter = SlidingWindowRateLimiter(max_buckets=3, db_path=self.rl_db_path)

        with patch("app.services.rate_limiter.time.time", side_effect=lambda: fake_now[0]):
            # Exhaust owner_1 (limit=2)
            limiter.check_and_consume("owner_1", limit=2, window_seconds=60)
            limiter.check_and_consume("owner_1", limit=2, window_seconds=60)
            with self.assertRaises(HTTPException) as ctx_ex:
                limiter.check_and_consume("owner_1", limit=2, window_seconds=60)
            self.assertEqual(ctx_ex.exception.status_code, 429)

            # Fill remaining capacity with active owner_2 and owner_3
            limiter.check_and_consume("owner_2", limit=2, window_seconds=60)
            limiter.check_and_consume("owner_3", limit=2, window_seconds=60)

            # New owner_4 must fail closed (429) with Retry-After, NOT evict owner_1
            with self.assertRaises(HTTPException) as ctx_full:
                limiter.check_and_consume("owner_4", limit=2, window_seconds=60)
            self.assertEqual(ctx_full.exception.status_code, 429)
            self.assertGreaterEqual(int(ctx_full.exception.headers["Retry-After"]), 1)

            # owner_1's exhausted quota is STILL exhausted (never evicted!)
            with self.assertRaises(HTTPException) as ctx_still:
                limiter.check_and_consume("owner_1", limit=2, window_seconds=60)
            self.assertEqual(ctx_still.exception.status_code, 429)

            # Advance time past window -> expired buckets are reclaimed for owner_4
            fake_now[0] += 61.0
            limiter.check_and_consume("owner_4", limit=2, window_seconds=60)

    def test_restart_persistence_and_clock_rollback_guard(self):
        from fastapi import HTTPException
        from app.services.rate_limiter import SlidingWindowRateLimiter

        db_file = Path(self.tmp.name) / "restart_rl.db"
        fake_now = [5000.0]

        with patch("app.services.rate_limiter.time.time", side_effect=lambda: fake_now[0]):
            limiter1 = SlidingWindowRateLimiter(db_path=db_file)
            limiter1.check_and_consume("owner_restart", limit=2, window_seconds=60)
            limiter1.check_and_consume("owner_restart", limit=2, window_seconds=60)

            # Simulate worker restart: brand-new limiter instance reading same SQLite DB
            limiter2 = SlidingWindowRateLimiter(db_path=db_file)
            with self.assertRaises(HTTPException) as ctx_restart:
                limiter2.check_and_consume("owner_restart", limit=2, window_seconds=60)
            self.assertEqual(ctx_restart.exception.status_code, 429)

            # Simulate backward clock jump (5000 -> 1000): must NOT reset or grant extra requests
            fake_now[0] = 1000.0
            with self.assertRaises(HTTPException) as ctx_rollback:
                limiter2.check_and_consume("owner_restart", limit=2, window_seconds=60)
            self.assertEqual(ctx_rollback.exception.status_code, 429)

    def test_database_unavailable_fails_closed_with_503(self):
        import sqlite3

        with (
            patch.dict(
                os.environ,
                {
                    "GEMINI_API_KEY": "secret-gemini-key",
                    "OPENAI_API_KEY": "",
                    "MINUSONE_AI_REQUESTS_PER_MINUTE": "5",
                },
                clear=False,
            ),
            patch("app.routers.ai._call_gemini", return_value=("Should not run", "gemini-mock")),
            patch.object(ai_rate_limiter, "_connect", side_effect=sqlite3.OperationalError("disk I/O error")),
        ):
            res = self._ask(self.job_a.session_id, self.OWNER_A)
            self.assertEqual(res.status_code, 503)
            self.assertNotIn(self.OWNER_A, res.text)
            self.assertNotIn("secret-gemini-key", res.text)

    def test_concurrent_initialization_and_multiprocess_enforcement(self):
        import subprocess
        import sys
        from fastapi import HTTPException
        from app.services.rate_limiter import SlidingWindowRateLimiter

        mp_db = Path(self.tmp.name) / "multiprocess_rl.db"

        # 1. Concurrent initialization across fresh limiter instances
        def _init_and_hit(idx: int) -> int:
            lim = SlidingWindowRateLimiter(db_path=mp_db)
            try:
                lim.check_and_consume("concurrent_init_owner", limit=3, window_seconds=60)
                return 200
            except HTTPException as exc:
                return exc.status_code

        with ThreadPoolExecutor(max_workers=6) as pool:
            init_statuses = list(pool.map(_init_and_hit, range(6)))
        self.assertEqual(init_statuses.count(200), 3)
        self.assertEqual(init_statuses.count(429), 3)

        # 2. Simultaneous requests across separate OS processes
        worker_code = (
            "from fastapi import HTTPException; "
            "from app.services.rate_limiter import SlidingWindowRateLimiter; "
            f"lim = SlidingWindowRateLimiter(db_path={str(mp_db)!r}); "
            "ok = 0; limited = 0\n"
            "for _ in range(4):\n"
            "    try:\n"
            "        lim.check_and_consume('mp_owner', limit=5, window_seconds=60)\n"
            "        ok += 1\n"
            "    except HTTPException as e:\n"
            "        assert e.status_code == 429\n"
            "        limited += 1\n"
            "print(f'{ok},{limited}')"
        )
        repo_root = str(Path(__file__).resolve().parent.parent)
        procs = [
            subprocess.Popen(
                [sys.executable, "-c", worker_code],
                cwd=repo_root,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
            )
            for _ in range(4)
        ]
        total_ok = 0
        total_limited = 0
        for p in procs:
            out, err = p.communicate(timeout=20)
            self.assertEqual(p.returncode, 0, err)
            ok_s, lim_s = out.strip().splitlines()[-1].split(",")
            total_ok += int(ok_s)
            total_limited += int(lim_s)

        self.assertEqual(total_ok, 5)
        self.assertEqual(total_limited, 11)


if __name__ == "__main__":
    unittest.main()
