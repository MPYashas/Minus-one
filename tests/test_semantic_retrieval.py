import tempfile
import unittest
from pathlib import Path

from app import source_store
from app.services.ai_intelligence import retrieve_relevant_context
from app.services.intelligence_events import create_job
from app.services.intelligence_orchestrator import run_intelligence_pipeline
from app.services.semantic_retriever import (
    EMBEDDING_DIM,
    MAX_SEMANTIC_FILES,
    SemanticCodeIndex,
    clear_semantic_index,
    retrieve_semantic_context,
)


class SemanticRetrievalTests(unittest.TestCase):
    def test_paraphrase_retrieval_when_identifiers_differ_lexically(self):
        idx = SemanticCodeIndex({
            "services/auth_service.py": (
                "class AuthService:\n"
                "    def verify_jwt_token(self, token: str) -> bool:\n"
                "        return token.startswith('jwt_')\n"
            ),
            "utils/rate_limiter.py": (
                "class SlidingWindowLimiter:\n"
                "    def check_quota_exceeded(self, hits: int) -> bool:\n"
                "        return hits > 100\n"
            ),
            "config/settings.py": "DATABASE_POOL_SIZE = 16\nTOKEN_EXPIRY_SECONDS = 3600\n",
        })
        self.assertEqual(len(idx.docs[0]["vec"]), EMBEDDING_DIM)

        # Natural-language paraphrase without 'check_quota_exceeded' or 'SlidingWindowLimiter'
        rate_hits = idx.search("Where are API throttling and burst allowance checked?", top_k=2)
        self.assertGreaterEqual(len(rate_hits), 1)
        self.assertEqual(rate_hits[0]["file"], "utils/rate_limiter.py")

        # Natural-language paraphrase without 'verify_jwt_token'
        auth_hits = idx.search("How are user login credentials and bearer identity validated?", top_k=2)
        self.assertEqual(auth_hits[0]["file"], "services/auth_service.py")

    def test_empty_malformed_and_large_repo_bounds(self):
        empty_idx = SemanticCodeIndex({"empty.py": "", "ws.py": "   \n"})
        self.assertEqual(empty_idx.num_docs, 0)
        self.assertEqual(empty_idx.search("anything"), [])
        self.assertEqual(empty_idx.search("   "), [])

        sources = {
            f"pkg/mod_{i:03d}.py": f"def fn_{i}(x):\n    return x + {i}\n"
            for i in range(MAX_SEMANTIC_FILES + 30)
        }
        bounded_idx = SemanticCodeIndex(sources)
        self.assertEqual(bounded_idx.num_docs, MAX_SEMANTIC_FILES)
        self.assertLessEqual(len(bounded_idx.search("fn_12", top_k=4)), 4)

    def test_session_isolation_and_separate_channel_in_retrieve_relevant_context(self):
        with tempfile.TemporaryDirectory() as tmp1, tempfile.TemporaryDirectory() as tmp2:
            r1 = Path(tmp1) / "one"
            r1.mkdir()
            (r1 / "auth.py").write_text(
                "def verify_jwt_token(token: str) -> bool:\n"
                "    return token.startswith('jwt_')\n",
                encoding="utf-8",
            )

            r2 = Path(tmp2) / "two"
            r2.mkdir()
            (r2 / "billing.py").write_text(
                "def process_invoice_charge(amount: float) -> bool:\n"
                "    return amount > 0\n",
                encoding="utf-8",
            )

            j1 = create_job("one")
            j2 = create_job("two")
            b1 = run_intelligence_pipeline(j1, r1, "one", cleanup_after=False)
            run_intelligence_pipeline(j2, r2, "two", cleanup_after=False)

            try:
                s1 = retrieve_semantic_context(j1.session_id, "How are billing charges processed?")
                self.assertTrue(all(h["file"] == "auth.py" for h in s1))

                s2 = retrieve_semantic_context(j2.session_id, "How are billing charges processed?")
                self.assertEqual([h["file"] for h in s2], ["billing.py"])

                self.assertEqual(retrieve_semantic_context("unknown-session", "billing"), [])

                ctx = retrieve_relevant_context(
                    j1.session_id,
                    "How are login credentials verified?",
                    b1["analysis_result"],
                )
                self.assertIn("semantic_results", ctx)
                self.assertIn("semantic_references", ctx)
                self.assertEqual(ctx["semantic_references"][0]["file"], "auth.py")
                total_lines = len(b1["sources"]["auth.py"].splitlines())
                self.assertGreaterEqual(ctx["semantic_references"][0]["line_start"], 1)
                self.assertLessEqual(ctx["semantic_references"][0]["line_end"], total_lines)

                source_store.save_sources(j2.session_id, {}, [])
                clear_semantic_index(j2.session_id)
                self.assertEqual(retrieve_semantic_context(j2.session_id, "billing"), [])
            finally:
                clear_semantic_index(j1.session_id)
                clear_semantic_index(j2.session_id)


if __name__ == "__main__":
    unittest.main()
