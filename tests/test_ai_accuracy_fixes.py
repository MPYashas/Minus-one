"""Focused regression tests for AI intelligence accuracy fixes."""

import io
import json
import secrets

from fastapi.testclient import TestClient

from app import source_store, store
from app.main import app
from app.models.schemas import AnalysisResult, Edge, Graph, Node
from app.routers import ai as ai_router
from app.services.ai_intelligence import build_grounded_prompt_context, retrieve_relevant_context
from app.services.session_persistence import hash_owner_token


ORDER_SERVICE_SRC = """from services.auth import hash_user_id
from storage.order_repo import save_order


def calculate_average_item_price(items: list[dict]) -> float:
    total = sum(float(item.get("price", 0.0)) for item in items)
    return round(total / len(items), 2)


def apply_bulk_discount(subtotal: float, item_count: int) -> float:
    if item_count >= 5:
        return round(subtotal * 0.9, 2)
    return round(subtotal, 2)


def process_order(user_id: str, items: list[dict]) -> dict:
    subtotal = sum(float(item.get("price", 0.0)) * int(item.get("qty", 1)) for item in items)
    avg_price = calculate_average_item_price(items)
    final_total = apply_bulk_discount(subtotal, len(items))
    order = {
        "order_id": f"ord_{hash_user_id(user_id)}_{len(items)}",
        "total": final_total,
        "average_unit_price": avg_price,
    }
    return save_order(order)
"""


def _build_audit_fixture(session_id: str, owner_token: str | None = None) -> AnalysisResult:
    kg = Graph(
        nodes=[
            Node(
                id="api.orders.create_order_endpoint",
                label="create_order_endpoint",
                type="function",
                metadata={"file": "api/orders.py", "line": 4, "end_line": 10},
            ),
            Node(
                id="services.order_service.calculate_average_item_price",
                label="calculate_average_item_price",
                type="function",
                metadata={"file": "services/order_service.py", "line": 5, "end_line": 7},
            ),
            Node(
                id="services.order_service.apply_bulk_discount",
                label="apply_bulk_discount",
                type="function",
                metadata={"file": "services/order_service.py", "line": 10, "end_line": 13},
            ),
            Node(
                id="services.order_service.process_order",
                label="process_order",
                type="function",
                metadata={"file": "services/order_service.py", "line": 16, "end_line": 25},
            ),
            Node(
                id="storage.order_repo.save_order",
                label="save_order",
                type="function",
                metadata={"file": "storage/order_repo.py", "line": 4, "end_line": 8},
            ),
        ],
        edges=[
            Edge(
                source="api.orders.create_order_endpoint",
                target="services.order_service.process_order",
                type="calls",
                metadata={"confidence": "verified", "resolution_tier": "explicit_import"},
            ),
            Edge(
                source="services.order_service.process_order",
                target="services.order_service.apply_bulk_discount",
                type="calls",
                metadata={"confidence": "verified", "resolution_tier": "local"},
            ),
            Edge(
                source="services.order_service.process_order",
                target="storage.order_repo.save_order",
                type="calls",
                metadata={"confidence": "verified", "resolution_tier": "explicit_import"},
            ),
        ],
    )
    dep = Graph(
        nodes=[
            Node(id="api/orders.py", label="orders.py", type="file", metadata={"file": "api/orders.py"}),
            Node(id="services/order_service.py", label="order_service.py", type="file", metadata={"file": "services/order_service.py"}),
            Node(id="storage/order_repo.py", label="order_repo.py", type="file", metadata={"file": "storage/order_repo.py"}),
        ],
        edges=[
            Edge(
                source="services/order_service.py",
                target="storage/order_repo.py",
                type="imports",
                metadata={"confidence": "verified", "resolution_tier": "explicit_import"},
            ),
        ],
    )
    result = AnalysisResult(
        session_id=session_id,
        repository="audit_repo",
        summary={"total_files": 3, "total_functions": 5},
        knowledge_graph=kg,
        dependency_graph=dep,
        architecture_map=Graph(nodes=[], edges=[]),
    )
    store.save_session(
        session_id,
        result,
        owner_token_hash=hash_owner_token(owner_token) if owner_token else None,
    )
    sources_dict = {
        "api/orders.py": "from services.order_service import process_order\n\ndef create_order_endpoint(user_id, items):\n    return process_order(user_id, items)\n",
        "services/order_service.py": ORDER_SERVICE_SRC,
        "storage/order_repo.py": "_ORDER_STORE = {}\n\ndef save_order(order):\n    _ORDER_STORE[order['order_id']] = order\n    return order\n",
    }
    source_store.save_sources(session_id, sources_dict, [{"path": k} for k in sources_dict])
    return result


def test_gemini_config_prevents_1024_truncation_and_joins_parts(monkeypatch):
    """Reproduces Tests C/D/H truncation: verifies maxOutputTokens=4096 and multi-part text joining."""
    captured = {}

    class _FakeResp(io.BytesIO):
        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

    def _fake_urlopen(req, timeout=30):
        captured["payload"] = json.loads(req.data.decode("utf-8"))
        body = json.dumps({
            "candidates": [{
                "finishReason": "STOP",
                "content": {
                    "parts": [
                        {"text": "hidden thought", "thought": True},
                        {"text": "Part 1 complete."},
                        {"text": "Part 2 complete."},
                    ]
                },
            }]
        }).encode("utf-8")
        return _FakeResp(body)

    monkeypatch.setenv("GEMINI_API_KEY", "test-key")
    monkeypatch.setattr("urllib.request.urlopen", _fake_urlopen)

    answer, _model = ai_router._call_gemini("Explain architecture", "context")
    assert captured["payload"]["generationConfig"]["maxOutputTokens"] == 4096
    assert answer == "Part 1 complete.\nPart 2 complete."
    assert "hidden thought" not in answer


def test_gemini_handles_empty_candidates_and_thought_only_parts_safely(monkeypatch):
    """Empty candidates or thought-only parts must raise a clean ValueError without leaking thoughts."""
    import pytest

    class _FakeResp(io.BytesIO):
        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

    monkeypatch.setenv("GEMINI_API_KEY", "test-key")

    for payload_obj in (
        {"candidates": []},
        {"candidates": [{"content": {"parts": [{"text": "secret thought", "thought": True}]}}]},
    ):
        monkeypatch.setattr(
            "urllib.request.urlopen",
            lambda req, timeout=30, obj=payload_obj: _FakeResp(json.dumps(obj).encode("utf-8")),
        )
        with pytest.raises(ValueError):
            ai_router._call_gemini("hi", "ctx")


def test_exact_target_symbol_guaranteed_in_retrieval():
    """Reproduces Test A miss: asking for `process_order` must keep it even near `apply_bulk_discount`."""
    sid = f"test-exact-{secrets.token_hex(4)}"
    result = _build_audit_fixture(sid)

    retrieval = retrieve_relevant_context(
        sid,
        "Explain the function `process_order` in `services/order_service.py` including edge cases and `apply_bulk_discount`.",
        result,
    )
    hybrid_refs = retrieval.get("hybrid_references") or []
    hybrid_results = retrieval.get("hybrid_results") or []

    assert any(r["symbol"] == "process_order" and r["file"] == "services/order_service.py" for r in hybrid_refs)
    proc_snippets = [r["snippet"] for r in hybrid_results if r["symbol"] == "process_order"]
    assert proc_snippets and "def process_order(" in proc_snippets[0]


def test_partial_snippet_preserves_top_of_file_imports():
    """Reproduces prompt-injection false NameError: mid-file snippet must include top-of-file imports."""
    sid = f"test-imports-{secrets.token_hex(4)}"
    result = _build_audit_fixture(sid)

    retrieval = {
        "hybrid_results": [
            {
                "file": "services/order_service.py",
                "symbol": "process_order",
                "kind": "function",
                "line_start": 16,
                "line_end": 25,
                "reason": "direct match on `process_order`",
                "snippet": "  16 | def process_order(user_id: str, items: list[dict]) -> dict:\n  25 |     return save_order(order)",
            }
        ],
        "relationships": [],
        "execution_paths": [],
    }
    ctx = build_grounded_prompt_context(sid, "Inspect services/order_service.py", result, "Repo", retrieval, [])
    assert "# Top-of-file imports:" in ctx
    assert "from storage.order_repo import save_order" in ctx
    assert "from services.auth import hash_user_id" in ctx
    assert "Never claim an import or symbol is missing" in ai_router.SYSTEM_PROMPT


def test_impact_endpoint_normalizes_canonical_and_file_qualified_node_ids():
    """Reproduces Test F 404: both FQN and `path/file.py::symbol` must resolve cleanly."""
    sid = f"test-impact-{secrets.token_hex(4)}"
    token = secrets.token_hex(16)
    _build_audit_fixture(sid, owner_token=token)

    client = TestClient(app)
    headers = {"X-MinusOne-Client-Token": token}

    r_fqn = client.post(
        f"/api/insights/{sid}/impact",
        headers=headers,
        json={"node_id": "services.order_service.process_order"},
    )
    assert r_fqn.status_code == 200
    assert r_fqn.json()["source"]["id"] == "services.order_service.process_order"

    r_file_qualified = client.post(
        f"/api/insights/{sid}/impact",
        headers=headers,
        json={"node_id": "services/order_service.py::process_order"},
    )
    assert r_file_qualified.status_code == 200
    assert r_file_qualified.json()["source"]["id"] == "services.order_service.process_order"

    r_unknown = client.post(
        f"/api/insights/{sid}/impact",
        headers=headers,
        json={"node_id": "services/missing.py::nonexistent"},
    )
    assert r_unknown.status_code == 404
    assert "services/missing.py::nonexistent" in r_unknown.json()["detail"]
