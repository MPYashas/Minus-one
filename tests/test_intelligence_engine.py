import ast
import io
import json
import tempfile
import time
import unittest
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from app import (
    dataflow_store,
    insights_store,
    simplification_store,
    source_store,
    store,
    workflow_store,
)
from app.main import app
from app.services import analysis_cache
from app.services.intelligence_events import create_job
from app.services.intelligence_orchestrator import run_intelligence_pipeline


def _make_sample_repo_dir(root: Path, extra_body: str = "") -> Path:
    pkg = root / "sample_pkg"
    pkg.mkdir(parents=True, exist_ok=True)
    (pkg / "__init__.py").write_text("", encoding="utf-8")
    (pkg / "math_ops.py").write_text(
        "def add(a, b):\n"
        "    total = a + b\n"
        "    return total\n\n"
        "def compute(x):\n"
        "    doubled = add(x, x)\n"
        "    return doubled\n"
        + extra_body,
        encoding="utf-8",
    )
    (pkg / "runner.py").write_text(
        "from sample_pkg.math_ops import compute\n\n"
        "def main():\n"
        "    res = compute(21)\n"
        "    return res\n",
        encoding="utf-8",
    )
    return root


def _make_zip_bytes() -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr(
            "demo/main.py",
            "def greet(name):\n"
            "    msg = f'hello {name}'\n"
            "    return msg\n\n"
            "def run():\n"
            "    return greet('world')\n",
        )
    return buf.getvalue()


class IntelligenceEngineTests(unittest.TestCase):
    def setUp(self) -> None:
        analysis_cache.invalidate_cache()

    def test_orchestrator_preloads_all_workspaces_and_uses_fingerprint_cache(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo_dir = _make_sample_repo_dir(Path(tmp))

            # Run 1: Cold analysis
            job1 = create_job("sample_pkg")
            bundle1 = run_intelligence_pipeline(
                job1, repo_dir, "sample_pkg", cleanup_after=False
            )
            self.assertFalse(job1.cache_hit)
            self.assertEqual(job1.status, "READY")
            self.assertEqual(job1.progress, 100)

            # Verify every workspace store is preloaded immediately
            self.assertIsNotNone(store.get_session(job1.session_id))
            self.assertIsNotNone(source_store.get_file_index(job1.session_id))
            self.assertIsNotNone(workflow_store.get_workflows(job1.session_id))
            self.assertIsNotNone(dataflow_store.get_dataflow(job1.session_id))
            self.assertIsNotNone(simplification_store.get_simplification(job1.session_id))
            ins = insights_store.get_insights(job1.session_id)
            self.assertIsNotNone(ins)
            self.assertIn("health", ins)
            self.assertIn("impact_index", ins)
            self.assertIn("ai_context", ins)

            # Verify ordered event sequence
            event_types = [ev["event_type"] for ev in job1.events]
            self.assertIn("repository_started", event_types)
            self.assertIn("language_detected", event_types)
            self.assertIn("function_extracted", event_types)
            self.assertIn("workflow_generated", event_types)
            self.assertIn("data_flow_generated", event_types)
            self.assertIn("cache_saved", event_types)
            self.assertEqual(event_types[-1], "analysis_completed")

            # Run 2: Identical repo hits cache
            job2 = create_job("sample_pkg")
            bundle2 = run_intelligence_pipeline(
                job2, repo_dir, "sample_pkg", cleanup_after=False
            )
            self.assertTrue(job2.cache_hit)
            self.assertEqual(job2.status, "READY")
            self.assertEqual(bundle1["fingerprint"], bundle2["fingerprint"])

            # Run 3: Modifying a file invalidates cache fingerprint
            _make_sample_repo_dir(Path(tmp), extra_body="\ndef extra_fn():\n    return 1\n")
            job3 = create_job("sample_pkg")
            bundle3 = run_intelligence_pipeline(
                job3, repo_dir, "sample_pkg", cleanup_after=False
            )
            self.assertFalse(job3.cache_hit)
            self.assertNotEqual(bundle1["fingerprint"], bundle3["fingerprint"])

    def test_intelligence_upload_and_sse_endpoints(self):
        client = TestClient(app, headers={"X-MinusOne-Client-Token": "test-intel-engine-token-1234"})
        zip_bytes = _make_zip_bytes()
        resp = client.post(
            "/api/intelligence/upload",
            files={"file": ("demo.zip", zip_bytes, "application/zip")},
        )
        self.assertEqual(resp.status_code, 200)
        payload = resp.json()
        analysis_id = payload["analysis_id"]
        session_id = payload["session_id"]

        # Poll status until READY
        deadline = time.monotonic() + 10.0
        status_data = None
        while time.monotonic() < deadline:
            st = client.get(f"/api/intelligence/{analysis_id}/status")
            self.assertEqual(st.status_code, 200)
            status_data = st.json()
            if status_data["done"]:
                break
            time.sleep(0.05)

        self.assertIsNotNone(status_data)
        self.assertEqual(status_data["status"], "READY")
        self.assertEqual(status_data["progress"], 100)

        # Verify SSE stream replays ordered events cleanly
        with client.stream("GET", f"/api/intelligence/{analysis_id}/events") as sse_resp:
            self.assertEqual(sse_resp.status_code, 200)
            lines = [line for line in sse_resp.iter_lines() if line.startswith("data: ")]
            self.assertGreaterEqual(len(lines), 1)
            last_ev = json.loads(lines[-1].removeprefix("data: "))
            self.assertEqual(last_ev["event_type"], "analysis_completed")

        # Verify preloaded workspaces respond immediately
        self.assertEqual(client.get(f"/api/analysis/{session_id}").status_code, 200)
        self.assertEqual(client.get(f"/api/workflows/{session_id}").status_code, 200)
        self.assertEqual(client.get(f"/api/dataflow/{session_id}").status_code, 200)
        self.assertEqual(client.get(f"/api/insights/{session_id}/health").status_code, 200)

    def test_python_files_parsed_only_once_across_pipeline(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo_dir = _make_sample_repo_dir(Path(tmp))
            real_parse = ast.parse
            parse_calls: list[str] = []

            def counting_parse(source, filename="<unknown>", *args, **kwargs):
                parse_calls.append(str(filename))
                return real_parse(source, filename=filename, *args, **kwargs)

            job = create_job("sample_pkg")
            with patch("ast.parse", side_effect=counting_parse):
                run_intelligence_pipeline(
                    job, repo_dir, "sample_pkg", cleanup_after=False
                )

            # __init__.py is empty (skipped before ast.parse); math_ops.py & runner.py
            # must each be parsed exactly once across analyzer + workflow + dataflow.
            self.assertEqual(len(parse_calls), 2, f"Unexpected ast.parse calls: {parse_calls}")
            wf_bundle = workflow_store.get_workflows(job.session_id)
            df_bundle = dataflow_store.get_dataflow(job.session_id)
            self.assertGreater(wf_bundle["total_workflows"], 0)
            self.assertGreater(df_bundle["total_nodes"], 0)

    def test_malformed_python_file_isolated_and_not_reparsed(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo_dir = _make_sample_repo_dir(Path(tmp))
            (repo_dir / "sample_pkg" / "broken.py").write_text(
                "def bad(:\n    pass\n", encoding="utf-8"
            )
            real_parse = ast.parse
            broken_calls = 0

            def counting_parse(source, filename="<unknown>", *args, **kwargs):
                nonlocal broken_calls
                if "broken.py" in str(filename):
                    broken_calls += 1
                return real_parse(source, filename=filename, *args, **kwargs)

            job = create_job("sample_pkg")
            with patch("ast.parse", side_effect=counting_parse):
                bundle = run_intelligence_pipeline(
                    job, repo_dir, "sample_pkg", cleanup_after=False
                )

            self.assertEqual(broken_calls, 1)
            self.assertIn(job.status, {"READY", "PARTIALLY_READY"})
            parse_errors = bundle["analysis_result"].summary.get("parse_errors", [])
            self.assertTrue(any("broken.py" in e.get("file", "") for e in parse_errors))
            self.assertGreater(workflow_store.get_workflows(job.session_id)["total_workflows"], 0)
            self.assertGreater(dataflow_store.get_dataflow(job.session_id)["total_nodes"], 0)

    def test_concurrent_repositories_remain_isolated(self):
        with tempfile.TemporaryDirectory() as tmp1, tempfile.TemporaryDirectory() as tmp2:
            repo1 = Path(tmp1) / "alpha"
            repo1.mkdir()
            (repo1 / "alpha_mod.py").write_text(
                "def alpha_entry(v):\n    out = v + 1\n    return out\n",
                encoding="utf-8",
            )
            repo2 = Path(tmp2) / "beta"
            repo2.mkdir()
            (repo2 / "beta_mod.py").write_text(
                "def beta_entry(v):\n    out = v * 2\n    return out\n",
                encoding="utf-8",
            )

            job1 = create_job("alpha")
            job2 = create_job("beta")
            with ThreadPoolExecutor(max_workers=2) as pool:
                f1 = pool.submit(run_intelligence_pipeline, job1, repo1, "alpha", cleanup_after=False)
                f2 = pool.submit(run_intelligence_pipeline, job2, repo2, "beta", cleanup_after=False)
                b1 = f1.result()
                b2 = f2.result()

            self.assertEqual(b1["analysis_result"].summary["repo_name"], "alpha")
            self.assertEqual(b2["analysis_result"].summary["repo_name"], "beta")
            wf1_names = {w["entry_point"] for w in workflow_store.get_workflows(job1.session_id)["workflows"]}
            wf2_names = {w["entry_point"] for w in workflow_store.get_workflows(job2.session_id)["workflows"]}
            self.assertIn("alpha_entry", wf1_names)
            self.assertNotIn("beta_entry", wf1_names)
            self.assertIn("beta_entry", wf2_names)
            self.assertNotIn("alpha_entry", wf2_names)


if __name__ == "__main__":
    unittest.main()
