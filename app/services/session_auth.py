"""Centralized client ownership token validation and session authorization."""

from __future__ import annotations

import hmac
from typing import Any

from fastapi import Header, HTTPException

from app import store
from app.services.session_persistence import hash_owner_token


def require_client_token(
    x_minusone_client_token: str | None = Header(default=None),
) -> str:
    """Validate and return the caller's client ownership token."""
    clean = (x_minusone_client_token or "").strip()
    if not hash_owner_token(clean):
        raise HTTPException(
            status_code=401,
            detail="Missing or invalid client ownership token.",
        )
    return clean


def verify_session_ownership(session_id: str, client_token: str) -> None:
    """Verify the caller owns ``session_id`` without revealing existence on mismatch."""
    caller_hash = hash_owner_token(client_token)
    owner_hash = store.get_session_owner_hash(session_id)
    if not owner_hash or not caller_hash or not hmac.compare_digest(owner_hash, caller_hash):
        raise HTTPException(
            status_code=404,
            detail="Session not found or expired.",
        )


def verify_job_ownership(job: Any, client_token: str) -> None:
    """Verify the caller owns an active intelligence job without revealing existence."""
    caller_hash = hash_owner_token(client_token)
    owner_hash = getattr(job, "owner_token_hash", "") if job is not None else ""
    if job is None or not owner_hash or not caller_hash or not hmac.compare_digest(owner_hash, caller_hash):
        raise HTTPException(
            status_code=404,
            detail="Analysis job not found or expired.",
        )
