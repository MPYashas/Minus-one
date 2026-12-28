"""Focused tests for Step 13: Memory & Performance Hardening."""

from __future__ import annotations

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
from app.models.schemas import AnalysisResult, Graph
from app.services import analysis_cache
from app.services import session_persistence as sp
from app.services.analyzer import analyze


def _make_bundle(payload_text: str = "x = 1") -> dict:
    return {
        "analyzer_version": analysis_cache.ANALYZER_VERSION,
        "fingerprint": "fp",
        "analysis_result": AnalysisResult(
            architecture_map=Graph(nodes=[], edges=[]),
            dependency_graph=Graph(nodes=[], edges=[]),
            knowledge_graph=Graph(nodes=[], edges=[]),
            summary={"file_count": 1, "function_count": 0, "class_count": 0, "import_count": 0, "languages": ["python"]},
        ),
        "sources": {"main.py": payload_text},
        "file_index": [{"path": "main.py", "dir": ".", "language": "python"}],
        "workflows": {"total_workflows": 0, "workflows": []},
        "dataflow": {"total_nodes": 0, "total_edges": 0},
        "simplification": {"groups": []},
        "insights": {"health": {"health_score": 100}},
        "workspace_readiness": {"overview": "READY"},
    }


def test_analysis_cache_bounds_entry_count_and_bytes(tmp_path: Path):
    cache_dir = tmp_path / "cache"
    with (
        patch.object(analysis_cache, "CACHE_DIR", cache_dir),
        patch.object(analysis_cache, "MAX_MEMORY_CACHE", 4),
        patch.object(analysis_cache, "MAX_MEMORY_CACHE_BYTES", 2500),
        patch.object(analysis_cache, "MAX_MEMORY_CACHE_ENTRY_BYTES", 1500),
    ):
        analysis_cache.invalidate_cache()
        try:
            # Each bundle is ~700 bytes; 4 fit in count, but byte cap (2500) will evict oldest
            for i in range(5):
                b = _make_bundle("a" * 350)
                assert analysis_cache.save_cached_bundle(f"fp_count_{i}", b) is True

            assert len(analysis_cache._mem_cache) <= 4
            assert analysis_cache._mem_cache_bytes <= 2500
            assert "fp_count_0" not in analysis_cache._mem_cache
            assert "fp_count_4" in analysis_cache._mem_cache
        finally:
            analysis_cache.invalidate_cache()


def test_analysis_cache_skips_oversized_ram_entry_but_preserves_disk_cache(tmp_path: Path):
    cache_dir = tmp_path / "cache"
    with (
        patch.object(analysis_cache, "CACHE_DIR", cache_dir),
        patch.object(analysis_cache, "MAX_MEMORY_CACHE", 8),
        patch.object(analysis_cache, "MAX_MEMORY_CACHE_BYTES", 5000),
        patch.object(analysis_cache, "MAX_MEMORY_CACHE_ENTRY_BYTES", 1200),
        patch.object(analysis_cache, "MAX_DISK_CACHE_BYTES", 50000),
    ):
        analysis_cache.invalidate_cache()
        try:
            oversized = _make_bundle("z" * 2000)
            assert analysis_cache.save_cached_bundle("fp_oversized", oversized) is True

            # Skipped from in-memory cache
            assert "fp_oversized" not in analysis_cache._mem_cache
            assert analysis_cache._mem_cache_bytes == 0

            # Disk cache still exists and get_cached_bundle returns it without populating _mem_cache
            assert (cache_dir / "fp_oversized.json").is_file()
            restored = analysis_cache.get_cached_bundle("fp_oversized")
            assert restored is not None
            assert restored["sources"]["main.py"] == "z" * 2000
            assert "fp_oversized" not in analysis_cache._mem_cache
            assert analysis_cache._mem_cache_bytes == 0
        finally:
            analysis_cache.invalidate_cache()


def test_insights_store_enforces_byte_budget():
    with insights_store._lock:
        insights_store._entries.clear()
        insights_store._total_bytes = 0

    try:
        with patch.object(insights_store, "MAX_TOTAL_BYTES", 1500):
            insights_store.save_insights("s1", {"health": {"data": "x" * 600}})
            insights_store.save_insights("s2", {"health": {"data": "y" * 600}})
            assert insights_store._total_bytes <= 1500

            # Adding s3 should evict s1 to stay within byte budget
            insights_store.save_insights("s3", {"health": {"data": "z" * 600}})
            assert insights_store._total_bytes <= 1500
            assert insights_store.get_insights("s1") is None
            assert insights_store.get_insights("s3") is not None

            # Oversized single entry is skipped and does not blow budget
            insights_store.save_insights("s_huge", {"health": {"data": "w" * 3000}})
            assert insights_store.get_insights("s_huge") is None
            assert insights_store._total_bytes <= 1500
    finally:
        with insights_store._lock:
            insights_store._entries.clear()
            insights_store._total_bytes = 0


def test_conservative_store_budgets_configured():
    assert store.MAX_SESSIONS == 16
    assert store.MAX_TOTAL_BYTES <= 32 * 1024 * 1024
    assert source_store.MAX_TOTAL_BYTES <= 48 * 1024 * 1024
    assert dataflow_store.MAX_TOTAL_BYTES <= 16 * 1024 * 1024
    assert workflow_store.MAX_TOTAL_BYTES <= 16 * 1024 * 1024
    assert simplification_store.MAX_TOTAL_BYTES <= 12 * 1024 * 1024
    assert insights_store.MAX_TOTAL_BYTES <= 16 * 1024 * 1024
    assert analysis_cache.MAX_MEMORY_CACHE <= 8
    assert analysis_cache.MAX_MEMORY_CACHE_BYTES <= 24 * 1024 * 1024


def test_persisted_session_restores_when_bundle_skips_ram_cache(tmp_path: Path):
    data_dir = tmp_path / "persist"
    db_path = data_dir / "sessions.db"
    artifacts_dir = data_dir / "artifacts"
    artifacts_dir.mkdir(parents=True, exist_ok=True)
    cache_dir = tmp_path / "cache"

    repo_dir = tmp_path / "repo"
    repo_dir.mkdir()
    (repo_dir / "app.py").write_text("def compute(x):\n    return x + 1\n", encoding="utf-8")

    result, sources, file_index = analyze(repo_dir, repo_name="oversized-ram-skip")
    sid = "sess_mem_hardening_01"
    owner = "owner_mem_hardening_123456"

    with (
        patch.object(sp, "DATA_DIR", data_dir),
        patch.object(sp, "DB_PATH", db_path),
        patch.object(sp, "ARTIFACTS_DIR", artifacts_dir),
        patch.object(analysis_cache, "CACHE_DIR", cache_dir),
        patch.object(analysis_cache, "MAX_MEMORY_CACHE_ENTRY_BYTES", 100),
    ):
        analysis_cache.invalidate_cache()
        try:
            bundle = _make_bundle(sources["app.py"])
            bundle["analysis_result"] = result
            bundle["sources"] = sources
            bundle["file_index"] = file_index
            assert analysis_cache.save_cached_bundle("fp_skip_ram", bundle) is True
            assert "fp_skip_ram" not in analysis_cache._mem_cache

            sp.save_persisted_session(
                session_id=sid,
                owner_token=owner,
                repo_name="oversized-ram-skip",
                source_type="zip",
                source_label="oversized.zip",
                fingerprint="fp_skip_ram",
                analysis_result=result,
                sources=sources,
                file_index=file_index,
                workflows={"total_workflows": 0, "workflows": [], "diagnostics": []},
                dataflow={"total_nodes": 0, "total_edges": 0, "functions": [], "files": [], "cross_function": {"nodes": [], "edges": []}, "diagnostics": []},
                insights={"health": {"health_score": 98}},
                simplification={"groups": []},
                data_dir=data_dir,
                db_path=db_path,
            )

            client = TestClient(app)
            # Wrong owner must still be rejected
            denied = client.post(
                f"/api/sessions/{sid}/restore",
                headers={"X-MinusOne-Client-Token": "wrong_owner_token_999999"},
            )
            assert denied.status_code == 404

            # Valid owner restores cleanly
            ok = client.post(
                f"/api/sessions/{sid}/restore",
                headers={"X-MinusOne-Client-Token": owner},
            )
            assert ok.status_code == 200, ok.text
            body = ok.json()
            assert body["session_id"] == sid
            assert body["health"]["health_score"] == 98
        finally:
            analysis_cache.invalidate_cache()
