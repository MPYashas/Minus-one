"""Live repository intelligence & SSE streaming endpoints.

  POST /api/intelligence/upload         – start ZIP analysis job, return analysis_id & session_id
  POST /api/intelligence/upload/github  – start GitHub analysis job, return analysis_id & session_id
  GET  /api/intelligence/{id}/events    – SSE stream of ordered intelligence events
  GET  /api/intelligence/{id}/status    – current status, progress, stats & workspace readiness
"""

from __future__ import annotations

import asyncio
import json
import shutil
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, File, Header, HTTPException, Query, UploadFile
from fastapi.responses import StreamingResponse
from starlette.concurrency import run_in_threadpool

from app.models.schemas import GithubUrlRequest
from app.services.intelligence_events import (
    create_job,
    emit_event,
    get_job,
    job_snapshot,
    subscribe,
    unsubscribe,
)
from app.services.intelligence_orchestrator import (
    run_intelligence_pipeline,
    sanitize_client_error,
)
from app.services.repo_loader import cleanup_repository, load_from_github, load_from_zip
from app.services.session_auth import require_client_token, verify_job_ownership
from app.services.session_persistence import hash_owner_token

router = APIRouter()


def _format_sse(event: dict[str, Any]) -> str:
    payload = json.dumps(event, separators=(",", ":"), default=str)
    return f"id: {event['seq']}\nevent: {event['event_type']}\ndata: {payload}\n\n"


async def _run_job_in_background(job, repo_path: Path, repo_label: str) -> None:
    try:
        await run_in_threadpool(
            run_intelligence_pipeline,
            job,
            repo_path,
            repo_label,
            cleanup_after=True,
        )
    except Exception:
        # Failure event is already emitted by run_intelligence_pipeline
        pass
    finally:
        job.owner_token = None


async def _run_github_job_in_background(job, github_url: str, repo_label: str) -> None:
    repo_path = None
    try:
        emit_event(
            job,
            "extraction_started",
            stage="EXTRACTING",
            message=f"Cloning {repo_label} from GitHub…",
        )
        repo_path = await run_in_threadpool(load_from_github, github_url)
        await run_in_threadpool(
            run_intelligence_pipeline,
            job,
            repo_path,
            repo_label,
            cleanup_after=True,
        )
    except Exception as exc:
        if not job.done:
            safe_msg = sanitize_client_error(
                exc,
                fallback="GitHub repository analysis failed.",
                operation="github_intelligence_job",
            )
            emit_event(
                job,
                "analysis_failed",
                stage="FAILED",
                error=safe_msg,
                message=safe_msg,
            )
        if repo_path is not None:
            owned_root = cleanup_repository(repo_path)
            if owned_root is not None:
                shutil.rmtree(owned_root, ignore_errors=True)
    finally:
        job.owner_token = None


@router.post("/intelligence/upload")
async def start_intelligence_upload(
    file: UploadFile = File(...),
    client_token: str = Depends(require_client_token),
) -> dict[str, Any]:
    repo_path = None
    try:
        repo_label = (file.filename or "repository").removesuffix(".zip")
        repo_path = await load_from_zip(file)
        job = create_job(repo_label)
        job.owner_token = client_token
        job.owner_token_hash = hash_owner_token(client_token)
        job.source_type = "zip"
        job.source_label = file.filename or repo_label
        emit_event(
            job,
            "repository_received",
            stage="RECEIVING",
            message=f"Received {file.filename or repo_label}",
        )
        emit_event(
            job,
            "extraction_completed",
            stage="EXTRACTING",
            message="Archive extracted safely",
        )
        asyncio.create_task(_run_job_in_background(job, repo_path, repo_label))
        return {
            "analysis_id": job.analysis_id,
            "session_id": job.session_id,
            "repository": job.repo_name,
            "status": job.status,
        }
    except HTTPException:
        raise
    except ValueError as exc:
        if repo_path is not None:
            owned_root = cleanup_repository(repo_path)
            if owned_root is not None:
                shutil.rmtree(owned_root, ignore_errors=True)
        safe_msg = sanitize_client_error(
            exc,
            fallback="Repository upload failed.",
            operation="intelligence_upload",
        )
        raise HTTPException(status_code=400, detail=safe_msg) from exc
    except Exception as exc:
        if repo_path is not None:
            owned_root = cleanup_repository(repo_path)
            if owned_root is not None:
                shutil.rmtree(owned_root, ignore_errors=True)
        raise HTTPException(status_code=500, detail="Repository upload failed.") from exc
    finally:
        await file.close()


@router.post("/intelligence/upload/github")
async def start_intelligence_github(
    request: GithubUrlRequest,
    client_token: str = Depends(require_client_token),
) -> dict[str, Any]:
    github_url = str(request.github_url).strip()
    repo_label = (
        github_url.rstrip("/")
        .removeprefix("https://github.com/")
        .removesuffix(".git")
    )
    job = create_job(repo_label)
    job.owner_token = client_token
    job.owner_token_hash = hash_owner_token(client_token)
    job.source_type = "github"
    job.source_label = github_url
    emit_event(
        job,
        "repository_received",
        stage="RECEIVING",
        message=f"Queued GitHub repository {repo_label}",
    )
    asyncio.create_task(_run_github_job_in_background(job, github_url, repo_label))
    return {
        "analysis_id": job.analysis_id,
        "session_id": job.session_id,
        "repository": job.repo_name,
        "status": job.status,
    }


@router.get("/intelligence/{analysis_id}/status")
async def get_intelligence_status(
    analysis_id: str,
    client_token: str = Depends(require_client_token),
) -> dict[str, Any]:
    job = get_job(analysis_id)
    verify_job_ownership(job, client_token)
    return job_snapshot(job)


@router.get("/intelligence/{analysis_id}/events")
async def stream_intelligence_events(
    analysis_id: str,
    after: int = Query(default=0, ge=0),
    last_event_id: str | None = Header(default=None, alias="Last-Event-ID"),
    client_token: str = Depends(require_client_token),
):
    job = get_job(analysis_id)
    verify_job_ownership(job, client_token)

    effective_after = after
    if last_event_id and ":" in last_event_id:
        try:
            effective_after = max(effective_after, int(last_event_id.rsplit(":", 1)[-1]))
        except ValueError:
            pass
    elif last_event_id and last_event_id.isdigit():
        effective_after = max(effective_after, int(last_event_id))

    replay, queue = subscribe(job, after_seq=effective_after)

    async def event_generator():
        try:
            for ev in replay:
                yield _format_sse(ev)
                if ev.get("event_type") in {"analysis_completed", "analysis_failed"}:
                    return

            if job.done and not replay:
                # Reconnect after completion: send final snapshot event
                snap = job_snapshot(job)
                final_ev = {
                    "event_id": f"{job.analysis_id}:{snap['last_seq']}",
                    "seq": snap["last_seq"],
                    "analysis_id": job.analysis_id,
                    "session_id": job.session_id,
                    "repository": job.repo_name,
                    "event_type": (
                        "analysis_failed"
                        if snap["status"] == "FAILED"
                        else "analysis_completed"
                    ),
                    "stage": snap["status"],
                    "progress": snap["progress"],
                    "message": snap.get("error") or "Repository intelligence ready",
                    "stats": snap["stats"],
                    "workspace_readiness": snap["workspace_readiness"],
                    "warnings": snap["warnings"],
                    "error": snap["error"],
                    "cache_hit": snap["cache_hit"],
                    "data": {},
                }
                yield _format_sse(final_ev)
                return

            while True:
                try:
                    ev = await asyncio.wait_for(queue.get(), timeout=15.0)
                    yield _format_sse(ev)
                    if ev.get("event_type") in {"analysis_completed", "analysis_failed"}:
                        break
                except asyncio.TimeoutError:
                    yield ": keepalive\n\n"
                    if job.done:
                        break
        finally:
            unsubscribe(job, queue)

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )
