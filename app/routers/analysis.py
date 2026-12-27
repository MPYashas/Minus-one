from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException

from app import store
from app.models.schemas import AnalysisResult
from app.services.session_auth import require_client_token, verify_session_ownership


router = APIRouter()


@router.get("/analysis/{session_id}", response_model=AnalysisResult)
def get_analysis(
    session_id: UUID,
    client_token: str = Depends(require_client_token),
):
    sid = str(session_id)
    verify_session_ownership(sid, client_token)
    result = store.get_session(sid)
    if result is None:
        raise HTTPException(status_code=404, detail="Session not found or expired.")
    return result
