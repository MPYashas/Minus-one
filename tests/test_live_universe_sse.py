"""Tests for live codebase universe SSE payloads in intelligence_orchestrator."""

import tempfile
from pathlib import Path

from app.services.intelligence_events import create_job
from app.services.intelligence_orchestrator import run_intelligence_pipeline


def test_sse_events_include_real_universe_nodes_edges_and_highlights():
    with tempfile.TemporaryDirectory() as tmp:
        repo = Path(tmp) / "sample"
        repo.mkdir()
        (repo / "app.py").write_text(
            "from helper import compute\n"
            "def main():\n"
            "    return compute(5)\n",
            encoding="utf-8",
            newline="\n",
        )
        (repo / "helper.py").write_text(
            "class Engine:\n"
            "    def run(self, x):\n"
            "        return x + 1\n"
            "def compute(x):\n"
            "    return Engine().run(x)\n",
            encoding="utf-8",
            newline="\n",
        )

        job = create_job("sample")
        bundle = run_intelligence_pipeline(job, repo, "sample", cleanup_after=False)
        fn_events = [e for e in job.events if e["event_type"] == "function_extracted"]
        assert len(fn_events) == 1
        data = fn_events[0]["data"]
        assert len(data["universe_nodes"]) >= 2
        assert len(data["universe_edges"]) >= 1
        assert "highlights" in data
        assert bundle["analysis_result"].summary["file_count"] == 2
