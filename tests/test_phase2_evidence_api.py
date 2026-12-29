"""Focused tests for Phase 2 AskResponse structured evidence serialization and bounds."""

from app.routers.ai import AskResponse, _build_structured_evidence


def test_ask_response_backwards_compatible_defaults():
    resp = AskResponse(answer="Hello", model="gemini", source="gemini")
    assert resp.references == []
    assert resp.execution_paths == []
    assert resp.workflow_evidence == []
    assert resp.dataflow_evidence == []
    assert resp.relationship_evidence == []


def test_build_structured_evidence_bounds_and_serializes_ask_response():
    many_steps = [
        {"node": {"id": f"fn_{i}", "label": f"fn_{i}", "file": "a.py", "line": i + 1, "resolved": True}, "confidence": "verified"}
        for i in range(10)
    ]
    retrieval = {
        "execution_paths": [
            {
                "entry": "fn_0",
                "steps": many_steps,
                "branching": True,
                "has_unresolved": False,
                "overall_confidence": "verified",
            }
            for _ in range(8)
        ],
        "workflow_evidence": [
            {"name": f"wf_{i}", "file": "a.py", "line_start": i + 1, "node_count": 3, "edge_count": 2}
            for i in range(8)
        ],
        "dataflow_evidence": [
            {"fqn": f"a.fn_{i}", "file": "a.py", "node_count": 4, "edge_count": 3}
            for i in range(8)
        ],
        "relationship_details": [
            {"direction": "imports", "source": "a.py", "target": f"b_{i}.py", "relationship": "imports", "confidence": "verified"}
            for i in range(15)
        ],
    }
    ev = _build_structured_evidence(retrieval)
    assert len(ev["execution_paths"]) == 4
    assert len(ev["execution_paths"][0]["steps"]) == 5
    assert len(ev["workflow_evidence"]) == 4
    assert len(ev["dataflow_evidence"]) == 4
    assert len(ev["relationship_evidence"]) == 8

    resp = AskResponse(answer="Grounded", model="gemini", source="gemini", **ev)
    assert len(resp.execution_paths) == 4
    assert resp.execution_paths[0].overall_confidence == "verified"
    assert resp.workflow_evidence[0].name == "wf_0"
    assert resp.dataflow_evidence[0].fqn == "a.fn_0"
    assert resp.relationship_evidence[0].confidence == "verified"
