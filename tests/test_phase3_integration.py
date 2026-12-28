"""Phase 3 end-to-end integration regression test covering provenance, impact, architecture, and AI grounding."""

from pathlib import Path

from fastapi.testclient import TestClient

from app import insights_store
from app.main import app
from app.services.ai_intelligence import build_grounded_prompt_context, retrieve_relevant_context
from app.services.intelligence_events import create_job
from app.services.intelligence_orchestrator import run_intelligence_pipeline
from app.services.session_persistence import hash_owner_token


def test_phase3_end_to_end_pipeline_provenance_impact_architecture_and_ai(tmp_path: Path):
    repo = tmp_path / "repo"
    (repo / "api").mkdir(parents=True)
    (repo / "models").mkdir(parents=True)
    (repo / "services").mkdir(parents=True)

    (repo / "api" / "__init__.py").write_text("", encoding="utf-8")
    (repo / "models" / "__init__.py").write_text("", encoding="utf-8")
    (repo / "services" / "__init__.py").write_text("", encoding="utf-8")

    (repo / "api" / "routes.py").write_text(
        "from models.db import load_user\n\n"
        "def format_response(data):\n"
        "    return {'ok': True, 'data': data}\n\n"
        "def handle_request(uid):\n"
        "    return load_user(uid)\n",
        encoding="utf-8",
    )
    (repo / "models" / "db.py").write_text(
        "from api.routes import format_response\n\n"
        "def load_user(uid):\n"
        "    return format_response({'id': uid})\n",
        encoding="utf-8",
    )
    (repo / "services" / "processor.py").write_text(
        "from api.routes import handle_request\n\n"
        "def run_pipeline(uid):\n"
        "    return handle_request(uid)\n",
        encoding="utf-8",
    )

    token = "p3_e2e_owner_token_123456"
    job = create_job("p3_e2e")
    job.owner_token_hash = hash_owner_token(token)
    bundle = run_intelligence_pipeline(
        job,
        repo,
        "p3_e2e",
        cleanup_after=False,
    )
    result = bundle["analysis_result"]
    sid = job.session_id

    # 1. Analysis & parsing produced expected files and symbols
    node_ids = {n.id for n in result.knowledge_graph.nodes}
    assert {"api.routes.handle_request", "models.db.load_user", "services.processor.run_pipeline"} <= node_ids

    # 2. Graph edges preserve Phase 3.1 provenance & confidence
    call_edge = next(
        e for e in result.knowledge_graph.edges
        if e.source == "api.routes.handle_request" and e.target == "models.db.load_user" and e.type == "calls"
    )
    assert call_edge.metadata["confidence"] == "verified"
    assert call_edge.metadata["resolution_tier"] == "explicit_import"
    assert call_edge.metadata["evidence_file"] == "api/routes.py"

    # 3 & 4. Insights storage retains Code Health architecture & circular dependencies + impact_index
    stored_insights = insights_store.get_insights(sid)
    assert stored_insights is not None
    health = stored_insights["health"]
    assert health["circular_dependencies"]["total_cycles"] == 1
    assert health["circular_dependencies"]["cycles"][0]["files"] == ["api/routes.py", "models/db.py"]

    lv = health["architecture"]["layer_violations"]
    assert lv["total_violations"] == 2
    viol = next(v for v in lv["violations"] if v["source"] == "models/db.py")
    assert viol["target"] == "api/routes.py"
    assert viol["rule"] == "Data -> API"
    assert viol["confidence"] == "inferred"

    coupling_by_id = {m["id"]: m for m in health["architecture"]["coupling"]["modules"]}
    assert coupling_by_id["api/routes.py"]["ca"] >= 2  # models/db.py & services/processor.py
    assert coupling_by_id["api/routes.py"]["ce"] >= 1

    # 5. Change Impact endpoint enforces ownership and returns consistent path, evidence, and confidence
    client = TestClient(app)
    assert client.post(f"/api/insights/{sid}/impact", json={"node_id": "models.db.load_user"}).status_code == 401
    imp_resp = client.post(
        f"/api/insights/{sid}/impact",
        json={"node_id": "models.db.load_user"},
        headers={"X-MinusOne-Client-Token": token},
    )
    assert imp_resp.status_code == 200
    affected = {item["id"]: item for item in imp_resp.json()["affected_by_change"]}
    proc_item = affected["services.processor.run_pipeline"]
    assert proc_item["confidence"] == "verified"
    assert proc_item["depth"] == 2
    assert proc_item["path"] == ["models.db.load_user", "api.routes.handle_request", "services.processor.run_pipeline"]
    assert len(proc_item["evidence"]) == 2

    # 6. AI retrieval preserves relationship provenance
    retrieval = retrieve_relevant_context(sid, "load_user", result)
    assert any("[verified: explicit_import" in r for r in retrieval["relationships"])
    assert any(
        d["source"] == "api.routes.handle_request" and d["target"] == "models.db.load_user" and d["confidence"] == "verified"
        for d in retrieval["relationship_details"]
    )

    # 7. Grounded prompt context includes architectural intelligence for architecture queries
    prompt_ctx = build_grounded_prompt_context(
        sid,
        "Explain the architectural layer violations, coupling, and circular dependencies",
        result,
        "base summary",
        retrieval,
        [],
    )
    assert prompt_ctx.startswith("<untrusted_repository_data>")
    assert "Architectural intelligence:" in prompt_ctx
    assert "Data -> API, confidence: inferred [heuristic]" in prompt_ctx
    assert "cycle-1 (2 files, moderate, static graph cycle): api/routes.py -> models/db.py" in prompt_ctx
    assert "do not prove runtime execution" in prompt_ctx

    # 8. Missing insights degrade safely without crashing or fabricating findings
    insights_store.save_insights("p3_e2e_missing_insights", {})
    degraded_ctx = build_grounded_prompt_context(
        "p3_e2e_missing_insights",
        "Explain architectural layer violations",
        result,
        "base summary",
        retrieval,
        [],
    )
    assert "Architectural intelligence:" not in degraded_ctx
