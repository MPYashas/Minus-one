import tempfile
import unittest
from pathlib import Path

from app import source_store
from app.services.ai_intelligence import (
    DEFAULT_RRF_K,
    reciprocal_rank_fusion,
    retrieve_relevant_context,
)
from app.services.bm25_retriever import (
    MAX_BM25_FILES,
    BM25CodeIndex,
    clear_bm25_index,
    retrieve_bm25_context,
    tokenize_code,
)
from app.services.intelligence_events import create_job
from app.services.intelligence_orchestrator import run_intelligence_pipeline


class BM25TokenizationTests(unittest.TestCase):
    def test_snake_case_camel_case_and_path_tokenization(self):
        tokens = tokenize_code("services/payment_gateway.py processRefundRequest calculate_platform_fee")
        self.assertIn("services/payment_gateway.py", tokens)
        self.assertIn("payment", tokens)
        self.assertIn("gateway", tokens)
        self.assertIn("processrefundrequest", tokens)
        self.assertIn("process", tokens)
        self.assertIn("refund", tokens)
        self.assertIn("request", tokens)
        self.assertIn("calculate_platform_fee", tokens)
        self.assertIn("calculate", tokens)
        self.assertIn("platform", tokens)
        self.assertIn("fee", tokens)

    def test_empty_and_malformed_inputs(self):
        self.assertEqual(tokenize_code(""), [])
        self.assertEqual(tokenize_code("   \n\t  "), [])

        idx = BM25CodeIndex({
            "empty.py": "",
            "whitespace.py": "   \n\t",
            "broken.py": "def broken(:\n    pass\n",
        })
        self.assertEqual(idx.num_docs, 1)
        hits = idx.search("broken")
        self.assertEqual(len(hits), 1)
        self.assertEqual(hits[0]["file"], "broken.py")
        self.assertEqual(idx.search(""), [])
        self.assertEqual(idx.search("   "), [])


class BM25RankingAndBoundsTests(unittest.TestCase):
    def test_bm25_term_frequency_and_relevant_vs_irrelevant_files(self):
        idx = BM25CodeIndex({
            "services/auth_service.py": (
                "def verify_jwt_token(token: str) -> bool:\n"
                "    # verify_jwt_token validates signature\n"
                "    return token.startswith('jwt_')\n"
            ),
            "api/routes.py": "from services.auth_service import verify_jwt_token\n",
            "README.md": "This repository has authentication and tokens.\n",
        })
        hits = idx.search("verify_jwt_token", top_k=3)
        self.assertGreaterEqual(len(hits), 2)
        self.assertEqual(hits[0]["file"], "services/auth_service.py")
        self.assertGreater(hits[0]["score"], hits[1]["score"])
        self.assertNotIn("README.md", [h["file"] for h in hits[:2]])

    def test_exact_partial_and_file_path_matching(self):
        idx = BM25CodeIndex({
            "services/payment_gateway.py": (
                "class PaymentGateway:\n"
                "    def processRefundRequest(self, amount: float) -> bool:\n"
                "        return amount > 0\n"
            ),
            "utils/rate_limiter.py": (
                "class SlidingWindowLimiter:\n"
                "    def check_quota_exceeded(self, hits: int) -> bool:\n"
                "        return hits > 100\n"
            ),
        })
        # Partial camelCase match
        refund_hits = idx.search("RefundRequest", top_k=2)
        self.assertEqual(refund_hits[0]["file"], "services/payment_gateway.py")
        self.assertEqual(refund_hits[0]["line_start"], 1)

        # File path match
        path_hits = idx.search("utils/rate_limiter.py", top_k=2)
        self.assertEqual(path_hits[0]["file"], "utils/rate_limiter.py")

    def test_large_repository_bounds(self):
        sources = {
            f"pkg/mod_{i:03d}.py": f"def fn_{i}(x):\n    return x + {i}\n"
            for i in range(MAX_BM25_FILES + 40)
        }
        idx = BM25CodeIndex(sources)
        self.assertEqual(idx.num_docs, MAX_BM25_FILES)
        hits = idx.search("fn_10", top_k=4)
        self.assertLessEqual(len(hits), 4)


class BM25SessionIsolationAndIntegrationTests(unittest.TestCase):
    def test_session_isolation_and_line_number_correctness(self):
        with tempfile.TemporaryDirectory() as tmp1, tempfile.TemporaryDirectory() as tmp2:
            r1 = Path(tmp1) / "repo_one"
            r1.mkdir()
            (r1 / "alpha_auth.py").write_text(
                "def verify_alpha_secret(key: str) -> bool:\n"
                "    return key == 'alpha'\n",
                encoding="utf-8",
            )

            r2 = Path(tmp2) / "repo_two"
            r2.mkdir()
            (r2 / "beta_billing.py").write_text(
                "def compute_beta_invoice(total: int) -> int:\n"
                "    return total + 10\n",
                encoding="utf-8",
            )

            j1 = create_job("repo_one")
            j2 = create_job("repo_two")
            b1 = run_intelligence_pipeline(j1, r1, "repo_one", cleanup_after=False)
            b2 = run_intelligence_pipeline(j2, r2, "repo_two", cleanup_after=False)

            try:
                # Session 1 must only see alpha_auth.py
                s1_hits = retrieve_bm25_context(j1.session_id, "verify_alpha_secret compute_beta_invoice")
                self.assertEqual([h["file"] for h in s1_hits], ["alpha_auth.py"])

                # Session 2 must only see beta_billing.py
                s2_hits = retrieve_bm25_context(j2.session_id, "verify_alpha_secret compute_beta_invoice")
                self.assertEqual([h["file"] for h in s2_hits], ["beta_billing.py"])

                # Unknown session returns empty
                self.assertEqual(retrieve_bm25_context("missing-session-id", "alpha"), [])

                # Integrated retrieve_relevant_context exposes bm25_results & bm25_references separately
                ctx = retrieve_relevant_context(j1.session_id, "verify_alpha_secret", b1["analysis_result"])
                self.assertIn("bm25_results", ctx)
                self.assertIn("bm25_references", ctx)
                self.assertEqual(ctx["bm25_references"][0]["file"], "alpha_auth.py")
                total_lines = len(b1["sources"]["alpha_auth.py"].splitlines())
                self.assertGreaterEqual(ctx["bm25_references"][0]["line_start"], 1)
                self.assertLessEqual(ctx["bm25_references"][0]["line_end"], total_lines)
                self.assertIn("verify_alpha_secret", ctx["bm25_results"][0]["snippet"])

                # Empty source store handled gracefully
                source_store.save_sources(j2.session_id, {}, [])
                clear_bm25_index(j2.session_id)
                self.assertEqual(retrieve_bm25_context(j2.session_id, "compute_beta_invoice"), [])
                _ = b2
            finally:
                clear_bm25_index(j1.session_id)
                clear_bm25_index(j2.session_id)


class ReciprocalRankFusionTests(unittest.TestCase):
    def test_rrf_ranking_fusion_and_duplicate_evidence(self):
        ch1 = [
            {"file": "a.py", "symbol": "fn_a", "kind": "function", "line_start": 10, "line_end": 20, "reason": "symbol match"},
            {"file": "b.py", "symbol": "fn_b", "kind": "function", "line_start": 1, "line_end": 8, "reason": "symbol match"},
        ]
        ch2 = [
            {"file": "b.py", "symbol": "b.py", "kind": "file", "line_start": 1, "line_end": 12, "reason": "BM25 match"},
            {"file": "c.py", "symbol": "c.py", "kind": "file", "line_start": 5, "line_end": 15, "reason": "BM25 match"},
        ]
        fused = reciprocal_rank_fusion([ch1, ch2], k=60, top_k=5)
        self.assertEqual([r["file"] for r in fused], ["b.py", "a.py", "c.py"])
        # b.py appeared in both channels (rank 2 + rank 1) and kept richer symbol metadata
        self.assertEqual(fused[0]["symbol"], "fn_b")
        self.assertEqual(fused[0]["kind"], "function")
        self.assertIn("symbol match", fused[0]["reason"])
        self.assertIn("BM25 match", fused[0]["reason"])
        expected_score = round(1.0 / (60 + 2) + 1.0 / (60 + 1), 6)
        self.assertEqual(fused[0]["rrf_score"], expected_score)

    def test_rrf_empty_channels_and_tied_stable_ordering(self):
        self.assertEqual(reciprocal_rank_fusion([]), [])
        self.assertEqual(reciprocal_rank_fusion([[], []]), [])

        ch1 = [{"file": "z.py", "symbol": "fn_z", "kind": "function", "line_start": 1, "line_end": 5, "reason": "r1"}]
        ch2 = [{"file": "a.py", "symbol": "fn_a", "kind": "function", "line_start": 1, "line_end": 5, "reason": "r2"}]
        fused_1 = reciprocal_rank_fusion([ch1, ch2], k=DEFAULT_RRF_K)
        fused_2 = reciprocal_rank_fusion([ch1, ch2], k=DEFAULT_RRF_K)
        self.assertEqual(fused_1, fused_2)
        # Tied RRF scores (both rank 1 in 1 channel) break ties deterministically by file name
        self.assertEqual([r["file"] for r in fused_1], ["a.py", "z.py"])

    def test_rrf_integrated_session_isolation(self):
        with tempfile.TemporaryDirectory() as tmp1, tempfile.TemporaryDirectory() as tmp2:
            r1 = Path(tmp1) / "one"
            r1.mkdir()
            (r1 / "only_one.py").write_text("def alpha_fn():\n    return 1\n", encoding="utf-8")

            r2 = Path(tmp2) / "two"
            r2.mkdir()
            (r2 / "only_two.py").write_text("def beta_fn():\n    return 2\n", encoding="utf-8")

            j1 = create_job("one")
            j2 = create_job("two")
            b1 = run_intelligence_pipeline(j1, r1, "one", cleanup_after=False)
            run_intelligence_pipeline(j2, r2, "two", cleanup_after=False)
            try:
                ctx = retrieve_relevant_context(j1.session_id, "alpha_fn beta_fn", b1["analysis_result"])
                self.assertIn("rrf_references", ctx)
                self.assertEqual([r["file"] for r in ctx["rrf_references"]], ["only_one.py"])
            finally:
                clear_bm25_index(j1.session_id)
                clear_bm25_index(j2.session_id)


if __name__ == "__main__":
    unittest.main()
