"""Tests for Upgrade 05: Persistent Sessions, Workspace Restoration & AI History."""

import json
import sqlite3
import time
from pathlib import Path
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient

from app import dataflow_store, insights_store, source_store, store, workflow_store
from app.main import app
from app.services import session_persistence as sp
from app.services.ai_intelligence import (
    append_conversation_turn,
    clear_conversation,
    get_conversation_history,
)
from app.services.analyzer import analyze


def _clear_memory_stores(sid: str) -> None:
    for mod in (store, source_store, workflow_store, dataflow_store, insights_store):
        lock = getattr(mod, "_lock", None)
        if lock is None:
            continue
        with lock:
            for attr in ("sessions", "_sessions"):
                mapping = getattr(mod, attr, None)
                if isinstance(mapping, dict):
                    mapping.pop(sid, None)


def test_session_persistence_and_restoration_after_restart(tmp_path: Path):
    data_dir = tmp_path / "persist"
    db_path = data_dir / "sessions.db"
    repo_dir = tmp_path / "repo"
    repo_dir.mkdir()
    (repo_dir / "main.py").write_text("def greet(name):\n    return f'hi {name}'\n", encoding="utf-8")

    result, sources, file_index = analyze(repo_dir, repo_name="demo-app")
    sid = "sess_restore_01"
    owner = "client_token_owner_123456"

    saved = sp.save_persisted_session(
        session_id=sid,
        owner_token=owner,
        repo_name="demo-app",
        source_type="zip",
        source_label="demo-app.zip",
        fingerprint="fp_demo_01",
        analysis_result=result,
        sources=sources,
        file_index=file_index,
        workflows={"total_workflows": 1, "workflows": [{"id": "wf1"}], "diagnostics": []},
        dataflow={"total_nodes": 3, "total_edges": 2, "functions": [], "files": [], "cross_function": {"nodes": [], "edges": []}, "diagnostics": []},
        insights={"health": {"health_score": 95}},
        data_dir=data_dir,
        db_path=db_path,
    )
    assert saved["status"] == "COMPLETE"

    # Simulate restart: clear in-memory stores and load from SQLite + artifact
    _clear_memory_stores(sid)
    restored = sp.load_persisted_session(sid, owner, db_path=db_path)
    assert restored["repo_name"] == "demo-app"
    assert restored["sources"]["main.py"].startswith("def greet")
    assert restored["insights"]["health"]["health_score"] == 95
    assert restored["workflows"]["total_workflows"] == 1


def test_ownership_isolation_and_path_traversal_protection(tmp_path: Path):
    data_dir = tmp_path / "persist"
    db_path = data_dir / "sessions.db"
    repo_dir = tmp_path / "repo"
    repo_dir.mkdir()
    (repo_dir / "a.py").write_text("x = 1\n", encoding="utf-8")
    result, sources, file_index = analyze(repo_dir, repo_name="secret-repo")

    sp.save_persisted_session(
        session_id="sess_owner_a",
        owner_token="token_alice_12345678",
        repo_name="secret-repo",
        source_type="zip",
        source_label="secret.zip",
        fingerprint="fp_a",
        analysis_result=result,
        sources=sources,
        file_index=file_index,
        data_dir=data_dir,
        db_path=db_path,
    )

    # Bob cannot list, restore, or delete Alice's session
    assert sp.list_persisted_sessions("token_bob_87654321", db_path=db_path) == []
    with pytest.raises(PermissionError):
        sp.load_persisted_session("sess_owner_a", "token_bob_87654321", db_path=db_path)
    with pytest.raises(PermissionError):
        sp.delete_persisted_session("sess_owner_a", "token_bob_87654321", db_path=db_path)

    # Path traversal session IDs are rejected
    with pytest.raises(ValueError):
        sp.validate_session_id("../etc/passwd")
    with pytest.raises(ValueError):
        sp.validate_session_id("bad/slash")


def test_schema_version_and_corrupted_or_missing_artifact_handling(tmp_path: Path):
    data_dir = tmp_path / "persist"
    db_path = data_dir / "sessions.db"
    repo_dir = tmp_path / "repo"
    repo_dir.mkdir()
    (repo_dir / "a.py").write_text("x = 1\n", encoding="utf-8")
    result, sources, file_index = analyze(repo_dir, repo_name="corrupt-repo")
    owner = "token_corrupt_123456"

    sp.save_persisted_session(
        session_id="sess_corrupt",
        owner_token=owner,
        repo_name="corrupt-repo",
        source_type="zip",
        source_label="corrupt.zip",
        fingerprint="fp_c",
        analysis_result=result,
        sources=sources,
        file_index=file_index,
        data_dir=data_dir,
        db_path=db_path,
    )

    art_file = data_dir / "artifacts" / "sess_corrupt.json"
    # 1. Incompatible schema version
    payload = json.loads(art_file.read_text(encoding="utf-8"))
    payload["schema_version"] = "0.0.1"
    art_file.write_text(json.dumps(payload), encoding="utf-8")
    with pytest.raises(ValueError, match="Incompatible artifact schema"):
        sp.load_persisted_session("sess_corrupt", owner, db_path=db_path)

    # 2. Corrupted JSON
    art_file.write_text("{corrupted_json", encoding="utf-8")
    with pytest.raises(ValueError, match="corrupted"):
        sp.load_persisted_session("sess_corrupt", owner, db_path=db_path)

    # 3. Missing artifact
    art_file.unlink()
    with pytest.raises(ValueError, match="missing"):
        sp.load_persisted_session("sess_corrupt", owner, db_path=db_path)


def test_ai_conversation_persistence_isolation_and_clear(tmp_path: Path):
    data_dir = tmp_path / "persist"
    db_path = data_dir / "sessions.db"
    repo_dir = tmp_path / "repo"
    repo_dir.mkdir()
    (repo_dir / "a.py").write_text("x = 1\n", encoding="utf-8")
    result, sources, file_index = analyze(repo_dir, repo_name="ai-repo")
    owner = "token_ai_123456789"

    with patch.object(sp, "DATA_DIR", data_dir), patch.object(sp, "DB_PATH", db_path), patch.object(
        sp, "ARTIFACTS_DIR", data_dir / "artifacts"
    ):
        sp.save_persisted_session(
            session_id="sess_ai_1",
            owner_token=owner,
            repo_name="ai-repo-1",
            source_type="zip",
            source_label="ai1.zip",
            fingerprint="fp1",
            analysis_result=result,
            sources=sources,
            file_index=file_index,
            data_dir=data_dir,
            db_path=db_path,
        )
        sp.save_persisted_session(
            session_id="sess_ai_2",
            owner_token=owner,
            repo_name="ai-repo-2",
            source_type="zip",
            source_label="ai2.zip",
            fingerprint="fp2",
            analysis_result=result,
            sources=sources,
            file_index=file_index,
            data_dir=data_dir,
            db_path=db_path,
        )
        store.save_session("sess_ai_1", result)
        store.save_session("sess_ai_2", result)

        append_conversation_turn("sess_ai_1", "Where is x?", "x is in a.py line 1.")
        append_conversation_turn("sess_ai_2", "Other repo?", "Other answer.")

        # Simulate memory loss -> must reload from SQLite
        from app.services import ai_intelligence as aii
        with aii._conv_lock:
            aii._conversations.clear()

        h1 = get_conversation_history("sess_ai_1")
        h2 = get_conversation_history("sess_ai_2")
        assert len(h1) == 2 and "a.py" in h1[1]["content"]
        assert len(h2) == 2 and "Other answer" in h2[1]["content"]

        # Clearing session 1 removes its DB history without touching session 2
        clear_conversation("sess_ai_1")
        assert get_conversation_history("sess_ai_1") == []
        assert len(get_conversation_history("sess_ai_2")) == 2


def test_expiration_cleanup_and_session_deletion(tmp_path: Path):
    data_dir = tmp_path / "persist"
    db_path = data_dir / "sessions.db"
    repo_dir = tmp_path / "repo"
    repo_dir.mkdir()
    (repo_dir / "a.py").write_text("x = 1\n", encoding="utf-8")
    result, sources, file_index = analyze(repo_dir, repo_name="exp-repo")
    owner = "token_exp_123456789"

    sp.save_persisted_session(
        session_id="sess_exp_1",
        owner_token=owner,
        repo_name="exp-repo",
        source_type="zip",
        source_label="exp.zip",
        fingerprint="fp_e",
        analysis_result=result,
        sources=sources,
        file_index=file_index,
        data_dir=data_dir,
        db_path=db_path,
    )
    # Force expiration in SQLite
    with sqlite3.connect(str(db_path)) as conn:
        conn.execute("UPDATE sessions SET expires_at = ? WHERE session_id = ?", (time.time() - 10, "sess_exp_1"))

    assert sp.list_persisted_sessions(owner, db_path=db_path) == []
    assert not (data_dir / "artifacts" / "sess_exp_1.json").exists()


def test_sessions_api_roundtrip_and_unauthorized_rejection(tmp_path: Path):
    data_dir = tmp_path / "persist_api"
    db_path = data_dir / "sessions.db"
    repo_dir = tmp_path / "repo"
    repo_dir.mkdir()
    (repo_dir / "app.py").write_text("def run():\n    return 1\n", encoding="utf-8")
    result, sources, file_index = analyze(repo_dir, repo_name="api-persist-repo")
    owner = "token_api_client_9999"
    sid = "sess_api_roundtrip"

    with patch.object(sp, "DATA_DIR", data_dir), patch.object(sp, "DB_PATH", db_path), patch.object(
        sp, "ARTIFACTS_DIR", data_dir / "artifacts"
    ):
        sp.save_persisted_session(
            session_id=sid,
            owner_token=owner,
            repo_name="api-persist-repo",
            source_type="zip",
            source_label="api.zip",
            fingerprint="fp_api",
            analysis_result=result,
            sources=sources,
            file_index=file_index,
            data_dir=data_dir,
            db_path=db_path,
        )
        _clear_memory_stores(sid)

        client = TestClient(app)
        # Missing token -> 401
        assert client.get("/api/sessions").status_code == 401

        # Valid token lists & restores without re-running analysis
        res_list = client.get("/api/sessions", headers={"X-MinusOne-Client-Token": owner})
        assert res_list.status_code == 200
        assert len(res_list.json()["sessions"]) == 1

        res_restore = client.post(
            f"/api/sessions/{sid}/restore",
            headers={"X-MinusOne-Client-Token": owner},
        )
        assert res_restore.status_code == 200
        body = res_restore.json()
        assert body["repo_name"] == "api-persist-repo"
        assert store.get_session(sid) is not None
        assert body["workflows"]["total_workflows"] >= 0
        assert "total_functions_involved" in body["workflows"]
        assert isinstance(body["workflows"]["total_functions_involved"], int)
        assert "languages" in body["workflows"]
        assert "analysis_note" in body["workflows"]

        # Wrong token cannot delete -> 404 (uniform non-disclosure)
        res_forbidden = client.delete(
            f"/api/sessions/{sid}",
            headers={"X-MinusOne-Client-Token": "wrong_owner_token_12345"},
        )
        assert res_forbidden.status_code == 404

        # Owner deletes cleanly
        res_del = client.delete(
            f"/api/sessions/{sid}",
            headers={"X-MinusOne-Client-Token": owner},
        )
        assert res_del.status_code == 200
        assert store.get_session(sid) is None


def test_persisted_session_restores_impact_nodes_and_handles_legacy_strings(tmp_path: Path):
    import json

    from app.models.schemas import Node
    from app.routers.insights import build_impact_index, compute_health_report

    data_dir = tmp_path / "persist_impact"
    db_path = data_dir / "sessions.db"
    repo_dir = tmp_path / "repo"
    repo_dir.mkdir()
    (repo_dir / "validator.py").write_text(
        "def validate_tx(amount: int) -> bool:\n    return amount > 0\n",
        encoding="utf-8",
    )
    (repo_dir / "service.py").write_text(
        "from validator import validate_tx\n\ndef submit_tx(amount: int) -> bool:\n    return validate_tx(amount)\n",
        encoding="utf-8",
    )
    result, sources, file_index = analyze(repo_dir, repo_name="impact-persist-repo")
    impact_index = build_impact_index(result)
    insights_bundle = {
        "health": compute_health_report(result, sources=sources),
        "impact_index": impact_index,
    }
    owner = "token_impact_client_123"
    sid = "sess_impact_restore"

    with patch.object(sp, "DATA_DIR", data_dir), patch.object(sp, "DB_PATH", db_path), patch.object(
        sp, "ARTIFACTS_DIR", data_dir / "artifacts"
    ):
        sp.save_persisted_session(
            session_id=sid,
            owner_token=owner,
            repo_name="impact-persist-repo",
            source_type="zip",
            source_label="impact.zip",
            fingerprint="fp_impact",
            analysis_result=result,
            sources=sources,
            file_index=file_index,
            insights=insights_bundle,
            data_dir=data_dir,
            db_path=db_path,
        )

        # Verify artifact stored structured Node dicts, not stringified Pydantic objects
        art_file = data_dir / "artifacts" / f"{sid}.json"
        raw_art = json.loads(art_file.read_text(encoding="utf-8"))
        saved_nodes = raw_art["insights"]["impact_index"]["all_nodes"]
        assert "validator.validate_tx" in saved_nodes
        assert isinstance(saved_nodes["validator.validate_tx"], dict)
        assert saved_nodes["validator.validate_tx"]["label"] == "validate_tx"

        # Restore into clean memory and run Change Impact
        _clear_memory_stores(sid)
        client = TestClient(app)
        res_restore = client.post(
            f"/api/sessions/{sid}/restore",
            headers={"X-MinusOne-Client-Token": owner},
        )
        assert res_restore.status_code == 200

        restored_cached = insights_store.get_insights(sid)
        assert isinstance(restored_cached["impact_index"]["all_nodes"]["validator.validate_tx"], Node)

        res_impact = client.post(
            f"/api/insights/{sid}/impact",
            json={"node_id": "validator.validate_tx"},
            headers={"X-MinusOne-Client-Token": owner},
        )
        assert res_impact.status_code == 200
        imp_body = res_impact.json()
        assert imp_body["source"]["label"] == "validate_tx"
        assert any(item["id"] == "service.submit_tx" for item in imp_body["affected_by_change"])

        # Backward compatibility: simulate an older persisted artifact with stringified Node values
        raw_art["insights"]["impact_index"]["all_nodes"] = {
            k: f"id='{k}' label='stale' type='function'" for k in saved_nodes
        }
        art_file.write_text(json.dumps(raw_art), encoding="utf-8")
        _clear_memory_stores(sid)

        res_legacy_restore = client.post(
            f"/api/sessions/{sid}/restore",
            headers={"X-MinusOne-Client-Token": owner},
        )
        assert res_legacy_restore.status_code == 200

        res_legacy_impact = client.post(
            f"/api/insights/{sid}/impact",
            json={"node_id": "validator.validate_tx"},
            headers={"X-MinusOne-Client-Token": owner},
        )
        assert res_legacy_impact.status_code == 200
        assert res_legacy_impact.json()["source"]["label"] == "validate_tx"
