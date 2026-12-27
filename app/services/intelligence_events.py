"""Ordered, buffered, thread-safe SSE event bus for repository intelligence."""

from __future__ import annotations

import asyncio
import threading
import time
import uuid
from collections import OrderedDict
from dataclasses import dataclass, field
from typing import Any

ANALYSIS_TTL_SECONDS = 60 * 60
MAX_ANALYSES = 48
MAX_EVENTS_PER_ANALYSIS = 200

STAGE_WEIGHTS: dict[str, int] = {
    "UPLOADING": 8,
    "RECEIVING": 12,
    "EXTRACTING": 20,
    "DISCOVERING_FILES": 30,
    "PARSING": 48,
    "ANALYZING": 64,
    "BUILDING_GRAPHS": 76,
    "PREPARING_WORKSPACES": 88,
    "CACHING": 94,
    "VALIDATING": 98,
    "READY": 100,
    "PARTIALLY_READY": 100,
    "FAILED": 0,
}


@dataclass
class AnalysisJob:
    analysis_id: str
    session_id: str
    repo_name: str
    status: str = "RECEIVING"
    progress: int = 10
    created_at: float = field(default_factory=time.monotonic)
    stats: dict[str, Any] = field(default_factory=dict)
    workspace_readiness: dict[str, str] = field(
        default_factory=lambda: {
            "overview": "PENDING",
            "explorer": "PENDING",
            "function_map": "PENDING",
            "workflow_explorer": "PENDING",
            "data_flow": "PENDING",
            "dependency_graph": "PENDING",
            "change_impact": "PENDING",
            "code_health": "PENDING",
            "ai_assistant": "PENDING",
            "simplified_map": "PENDING",
        }
    )
    warnings: list[str] = field(default_factory=list)
    error: str | None = None
    cache_hit: bool = False
    owner_token: str | None = None
    owner_token_hash: str = ""
    source_type: str = "zip"
    source_label: str = ""
    events: list[dict[str, Any]] = field(default_factory=list)
    subscribers: list[tuple[asyncio.AbstractEventLoop, asyncio.Queue]] = field(
        default_factory=list
    )
    seq_counter: int = 0
    done: bool = False
    lock: threading.RLock = field(default_factory=threading.RLock)


_jobs: OrderedDict[str, AnalysisJob] = OrderedDict()
_jobs_lock = threading.RLock()


def _prune_jobs(now: float) -> None:
    expired = [
        k for k, v in _jobs.items() if now - v.created_at > ANALYSIS_TTL_SECONDS
    ]
    for k in expired:
        _jobs.pop(k, None)


def create_job(repo_name: str, session_id: str | None = None) -> AnalysisJob:
    analysis_id = str(uuid.uuid4())
    sid = session_id or str(uuid.uuid4())
    job = AnalysisJob(
        analysis_id=analysis_id,
        session_id=sid,
        repo_name=repo_name or "repository",
    )
    now = time.monotonic()
    with _jobs_lock:
        _prune_jobs(now)
        while len(_jobs) >= MAX_ANALYSES:
            _jobs.popitem(last=False)
        _jobs[analysis_id] = job
    return job


def get_job(analysis_id: str) -> AnalysisJob | None:
    now = time.monotonic()
    with _jobs_lock:
        _prune_jobs(now)
        job = _jobs.get(analysis_id)
        if job is not None:
            _jobs.move_to_end(analysis_id)
        return job


def emit_event(
    job: AnalysisJob,
    event_type: str,
    *,
    stage: str | None = None,
    progress: int | None = None,
    message: str = "",
    data: dict[str, Any] | None = None,
    workspace_updates: dict[str, str] | None = None,
    stats_updates: dict[str, Any] | None = None,
    warning: str | None = None,
    error: str | None = None,
) -> dict[str, Any]:
    with job.lock:
        job.seq_counter += 1
        seq = job.seq_counter

        if stage:
            job.status = stage
            if progress is None and stage in STAGE_WEIGHTS and stage != "FAILED":
                job.progress = max(job.progress, STAGE_WEIGHTS[stage])

        if progress is not None:
            job.progress = max(job.progress, min(100, int(progress)))

        if workspace_updates:
            job.workspace_readiness.update(workspace_updates)

        if stats_updates:
            job.stats.update(stats_updates)

        if warning:
            job.warnings.append(warning)

        if error:
            job.error = error
            job.status = "FAILED"
            job.done = True

        if job.status in {"READY", "PARTIALLY_READY"}:
            job.progress = 100
            job.done = True

        event = {
            "event_id": f"{job.analysis_id}:{seq}",
            "seq": seq,
            "analysis_id": job.analysis_id,
            "session_id": job.session_id,
            "repository": job.repo_name,
            "event_type": event_type,
            "stage": job.status,
            "progress": job.progress,
            "message": message,
            "timestamp": time.time(),
            "stats": dict(job.stats),
            "workspace_readiness": dict(job.workspace_readiness),
            "warnings": list(job.warnings),
            "error": job.error,
            "cache_hit": job.cache_hit,
            "data": data or {},
        }

        job.events.append(event)
        if len(job.events) > MAX_EVENTS_PER_ANALYSIS:
            job.events = job.events[-MAX_EVENTS_PER_ANALYSIS:]

        for loop, queue in list(job.subscribers):
            try:
                loop.call_soon_threadsafe(queue.put_nowait, event)
            except Exception:
                pass

        return event


def subscribe(
    job: AnalysisJob, after_seq: int = 0
) -> tuple[list[dict[str, Any]], asyncio.Queue]:
    loop = asyncio.get_running_loop()
    queue: asyncio.Queue = asyncio.Queue()
    with job.lock:
        replay = [ev for ev in job.events if ev["seq"] > after_seq]
        if not job.done:
            job.subscribers.append((loop, queue))
    return replay, queue


def unsubscribe(job: AnalysisJob, queue: asyncio.Queue) -> None:
    with job.lock:
        job.subscribers = [(lp, q) for (lp, q) in job.subscribers if q is not queue]


def job_snapshot(job: AnalysisJob) -> dict[str, Any]:
    with job.lock:
        return {
            "analysis_id": job.analysis_id,
            "session_id": job.session_id,
            "repository": job.repo_name,
            "status": job.status,
            "progress": job.progress,
            "done": job.done,
            "cache_hit": job.cache_hit,
            "stats": dict(job.stats),
            "workspace_readiness": dict(job.workspace_readiness),
            "warnings": list(job.warnings),
            "error": job.error,
            "last_seq": job.seq_counter,
        }
