import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.main import app
from app.services.ai_intelligence import clear_conversation, retrieve_relevant_context
from app.services.bm25_retriever import clear_bm25_index
from app.services.intelligence_events import create_job
from app.services.intelligence_orchestrator import run_intelligence_pipeline
from app.services.semantic_retriever import clear_semantic_index
from app.services.session_persistence import hash_owner_token


class Phase1EndToEndValidationTests(unittest.TestCase):
    def test_followup_isolation_abstention_and_architecture_grounding(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / "order_api"
            (root / "api").mkdir(parents=True)
            (root / "services").mkdir(parents=True)
            (root / "services" / "auth_service.py").write_text(
                "def verify_bearer_token(token: str) -> str:\n"
                "    if not token.startswith('tok_'):\n"
                "        raise ValueError('Invalid token')\n"
                "    return token.removeprefix('tok_')\n",
                encoding="utf-8",
            )
            (root / "services" / "order_service.py").write_text(
                "def calculate_order_total(items: list[dict]) -> float:\n"
                "    return round(sum(float(i.get('price', 0)) for i in items), 2)\n",
                encoding="utf-8",
            )
            (root / "api" / "routes.py").write_text(
                "from services.auth_service import verify_bearer_token\n"
                "from services.order_service import calculate_order_total\n\n"
                "def post_order(token: str, items: list[dict]) -> dict:\n"
                "    user = verify_bearer_token(token)\n"
                "    return {'user': user, 'total': calculate_order_total(items)}\n",
                encoding="utf-8",
            )
            (root / "README.md").write_text(
                "# Order API\n"
                "This repository does not support Kubernetes Helm ingress.\n",
                encoding="utf-8",
            )

            job = create_job("order_api")
            tok = "phase1-e2e-token-123456"
            job.owner_token_hash = hash_owner_token(tok)
            bundle = run_intelligence_pipeline(job, root, "order_api", cleanup_after=False)
            res = bundle["analysis_result"]

            captured_contexts: list[str] = []

            def stub_gemini(question: str, context: str):
                captured_contexts.append(context)
                return f"Answer: {question}", "gemini-stub"

            client = TestClient(app, headers={"X-MinusOne-Client-Token": tok})
            try:
                with patch.dict(os.environ, {"GEMINI_API_KEY": "test-key", "OPENAI_API_KEY": ""}, clear=False):
                    with patch("app.routers.ai._call_gemini", side_effect=stub_gemini), patch(
                        "app.routers.ai.ai_rate_limiter.check_and_consume"
                    ):
                        # 1. Architecture / specific implementation
                        r1 = client.post(
                            "/api/ai/ask",
                            json={"session_id": job.session_id, "question": "Explain calculate_order_total using its actual implementation."},
                        )
                        self.assertEqual(r1.status_code, 200)
                        self.assertEqual(r1.json()["references"][0]["file"], "services/order_service.py")

                        # 2. Unrelated out-of-scope question must NOT be contaminated by calculate_order_total history
                        r2 = client.post(
                            "/api/ai/ask",
                            json={"session_id": job.session_id, "question": "How is Kafka consumer lag monitored?"},
                        )
                        self.assertEqual(r2.status_code, 200)
                        self.assertEqual(r2.json()["references"], [])
                        self.assertIn("No direct code-line matches were found", captured_contexts[-1])

                        # 3. Negative doc question surfaces explicit negative notice without positive refs
                        r3 = client.post(
                            "/api/ai/ask",
                            json={"session_id": job.session_id, "question": "How does Kubernetes Helm ingress work?"},
                        )
                        self.assertEqual(r3.status_code, 200)
                        self.assertEqual(r3.json()["references"], [])
                        self.assertIn("Explicit negative documentation notices", captured_contexts[-1])

                        # 4. Explicit contextual follow-up still uses history
                        ret_followup = retrieve_relevant_context(
                            job.session_id,
                            "Where is it called?",
                            res,
                            history=[{"role": "user", "content": "Explain verify_bearer_token"}],
                        )
                        self.assertTrue(
                            any(r["file"] == "services/auth_service.py" for r in ret_followup["hybrid_references"])
                        )
            finally:
                clear_conversation(job.session_id)
                clear_bm25_index(job.session_id)
                clear_semantic_index(job.session_id)


if __name__ == "__main__":
    unittest.main()
