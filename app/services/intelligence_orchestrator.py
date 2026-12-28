"""Centralized repository intelligence orchestrator and workspace preloader."""

from __future__ import annotations

import logging
import re
import shutil
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

from app import (
    dataflow_store,
    insights_store,
    simplification_store,
    source_store,
    store,
    workflow_store,
)
from app.models.schemas import AnalysisResult
from app.routers.ai import _build_context as build_ai_context
from app.routers.insights import build_impact_index, compute_health_report
from app.services import analysis_cache
from app.services.analyzer import analyze_repository
from app.services.dataflow_analyzer import analyze_dataflow
from app.services.intelligence_events import AnalysisJob, emit_event
from app.services.repo_loader import cleanup_repository
from app.services.session_persistence import save_persisted_session
from app.services.simplification_service import build_simplification_index
from app.services.workflow_analyzer import analyze_workflows

logger = logging.getLogger(__name__)

_SAFE_ERROR_PREFIXES = (
    "Archive contains ",
    "ZIP ",
    "Uploaded file is not a valid supported ZIP archive.",
    "Encrypted ZIP entries are not supported.",
    "Only public https://github.com/",
    "Invalid GitHub owner or repository name.",
    "GitHub repository clone timed out.",
    "GitHub repository could not be cloned.",
    "Analysis result is too large to retain.",
    "No supported source files",
)

_SENSITIVE_ERROR_RE = re.compile(
    r"(?:[A-Za-z]:[/\\]|/(?:tmp|var|etc|home|Users|app|usr|opt|mnt|proc|sys|root)/"
    r"|\\|codeatlas_|sessions\.db|rate_limits\.db|\.minusone_data|artifacts"
    r"|sqlite|traceback|api[_-]?key|secret|password|authorization|x-minusone-client-token)",
    re.IGNORECASE,
)


def sanitize_client_error(
    exc: BaseException,
    *,
    fallback: str = "Repository intelligence analysis failed.",
    operation: str = "repository_analysis",
) -> str:
    """Return a safe client-facing error message, stripping internal paths and secrets."""
    if isinstance(exc, (ValueError, TimeoutError, store.SessionCapacityError)):
        msg = str(exc).strip()
        is_repo_size_msg = msg.startswith("Repository '") and "is too large (" in msg
        if (
            msg
            and len(msg) <= 400
            and "\n" not in msg
            and "\r" not in msg
            and not _SENSITIVE_ERROR_RE.search(msg)
            and (msg.startswith(_SAFE_ERROR_PREFIXES) or is_repo_size_msg)
        ):
            return msg

    logger.warning("%s failed (%s)", operation, type(exc).__name__)
    return fallback


def _restore_all_stores(
    session_id: str,
    bundle: dict[str, Any],
    *,
    owner_token_hash: str | None = None,
) -> None:
    store.save_session(session_id, bundle["analysis_result"], owner_token_hash=owner_token_hash)
    source_store.save_sources(session_id, bundle["sources"], bundle["file_index"])
    workflow_store.save_workflows(session_id, bundle["workflows"])
    dataflow_store.save_dataflow(session_id, bundle["dataflow"])
    simplification_store.save_simplification(session_id, bundle["simplification"])
    insights_store.save_insights(session_id, bundle["insights"])


def _build_live_universe_snapshot(
    result: AnalysisResult,
    *,
    include_symbols: bool = True,
) -> dict[str, Any]:
    """Build a bounded progressive graph snapshot from real AnalysisResult data."""
    dep_nodes = [n for n in result.dependency_graph.nodes if n.type == "file"]
    dep_edges = result.dependency_graph.edges
    in_deg: dict[str, int] = {}
    out_deg: dict[str, int] = {}
    for e in dep_edges:
        out_deg[e.source] = out_deg.get(e.source, 0) + 1
        in_deg[e.target] = in_deg.get(e.target, 0) + 1

    ranked_files = sorted(
        dep_nodes,
        key=lambda n: (-(in_deg.get(n.id, 0) + out_deg.get(n.id, 0)), n.id),
    )[:18]
    selected_ids = {n.id for n in ranked_files}

    nodes: list[dict[str, Any]] = []
    for n in ranked_files:
        meta = n.metadata or {}
        nodes.append({
            "id": n.id,
            "label": n.label.rsplit("/", 1)[-1],
            "kind": "file",
            "file": n.id,
            "language": meta.get("language", ""),
            "is_entry_point": bool(meta.get("is_entry_point")),
            "degree": in_deg.get(n.id, 0) + out_deg.get(n.id, 0),
        })

    edges: list[dict[str, Any]] = []
    for e in dep_edges:
        if e.source in selected_ids and e.target in selected_ids and len(edges) < 28:
            edges.append({"source": e.source, "target": e.target, "kind": e.type})

    if include_symbols:
        sym_candidates = [
            n for n in result.knowledge_graph.nodes
            if n.type in ("class", "function") and n.metadata.get("file") in selected_ids
        ][:16]
        for sn in sym_candidates:
            meta = sn.metadata or {}
            nodes.append({
                "id": sn.id,
                "label": sn.label,
                "kind": sn.type,
                "file": meta.get("file", ""),
                "line_start": meta.get("line_start"),
                "line_end": meta.get("line_end"),
                "language": meta.get("language", ""),
            })
            f_id = meta.get("file")
            if f_id in selected_ids and len(edges) < 48:
                edges.append({"source": f_id, "target": sn.id, "kind": "defines"})

        sym_ids = {n["id"] for n in nodes}
        for ke in result.knowledge_graph.edges:
            if ke.type == "calls" and ke.source in sym_ids and ke.target in sym_ids and len(edges) < 56:
                edges.append({"source": ke.source, "target": ke.target, "kind": "calls"})

    entry_points = [n.id for n in dep_nodes if (n.metadata or {}).get("is_entry_point")][:5]
    top_hubs = [
        {"file": n.id, "connections": in_deg.get(n.id, 0) + out_deg.get(n.id, 0)}
        for n in ranked_files[:3]
        if (in_deg.get(n.id, 0) + out_deg.get(n.id, 0)) > 0
    ]
    return {
        "universe_nodes": nodes,
        "universe_edges": edges,
        "highlights": {
            "entry_points": entry_points,
            "top_hubs": top_hubs,
        },
    }


def run_intelligence_pipeline(
    job: AnalysisJob,
    repo_path: Path,
    repo_name: str | None = None,
    *,
    cleanup_after: bool = True,
) -> dict[str, Any]:
    """Execute the complete unified repository intelligence pipeline for a job."""
    resolved_name = repo_name or job.repo_name or "repository"
    try:
        emit_event(
            job,
            "repository_started",
            stage="DISCOVERING_FILES",
            message=f"Scanning {resolved_name} structure and fingerprinting repository…",
        )

        fingerprint = analysis_cache.compute_repo_fingerprint(repo_path, resolved_name)
        cached_bundle = analysis_cache.get_cached_bundle(fingerprint)

        if cached_bundle is not None:
            job.cache_hit = True
            result: AnalysisResult = cached_bundle["analysis_result"]
            summary = result.summary or {}
            stats = {
                "file_count": summary.get("file_count", 0),
                "directory_count": len(
                    {
                        f.get("dir", "")
                        for f in (cached_bundle.get("file_index") or [])
                        if f.get("dir")
                    }
                ),
                "function_count": summary.get("function_count", 0),
                "class_count": summary.get("class_count", 0),
                "import_count": summary.get("import_count", 0),
                "dependency_edges": len(result.dependency_graph.edges),
                "languages": summary.get("languages", []),
                "workflows_count": cached_bundle["workflows"].get("total_workflows", 0),
                "dataflow_nodes": cached_bundle["dataflow"].get("total_nodes", 0),
            }
            emit_event(
                job,
                "structure_scanned",
                stage="PARSING",
                progress=45,
                message=f"Matched cached fingerprint ({stats['file_count']} files)",
                stats_updates=stats,
            )
            _restore_all_stores(job.session_id, cached_bundle, owner_token_hash=job.owner_token_hash)
            readiness = dict(cached_bundle["workspace_readiness"])
            if job.owner_token:
                try:
                    save_persisted_session(
                        session_id=job.session_id,
                        owner_token=job.owner_token,
                        repo_name=resolved_name,
                        source_type=job.source_type or "zip",
                        source_label=job.source_label or resolved_name,
                        fingerprint=fingerprint,
                        analysis_result=result,
                        sources=cached_bundle["sources"],
                        file_index=cached_bundle["file_index"],
                        workflows=cached_bundle["workflows"],
                        dataflow=cached_bundle["dataflow"],
                        insights=cached_bundle["insights"],
                        simplification=cached_bundle["simplification"],
                        status="PARTIALLY_READY" if any(v == "WARNING" for v in readiness.values()) else "COMPLETE",
                    )
                except Exception:
                    pass
            emit_event(
                job,
                "cache_saved",
                stage="VALIDATING",
                progress=96,
                message="Restored precomputed workspace intelligence from cache",
                workspace_updates=readiness,
            )
            final_stage = (
                "PARTIALLY_READY"
                if any(v == "WARNING" for v in readiness.values())
                else "READY"
            )
            emit_event(
                job,
                "analysis_completed",
                stage=final_stage,
                progress=100,
                message="All workspaces restored and ready",
                data=_build_live_universe_snapshot(result, include_symbols=True),
                workspace_updates=readiness,
                stats_updates=stats,
            )
            return cached_bundle

        # ── Stage 2 & 3: Shared single-pass AST & graph analysis ─────────
        emit_event(
            job,
            "parsing_started",
            stage="PARSING",
            message="Parsing source files and generating shared AST representations…",
        )

        result, parsed_repo = analyze_repository(repo_path, resolved_name)
        sources = parsed_repo.sources
        file_index = parsed_repo.file_index
        summary = result.summary or {}
        dir_count = len({f.get("dir", "") for f in file_index if f.get("dir")})
        languages = summary.get("languages", [])

        base_stats = {
            "file_count": summary.get("file_count", 0),
            "directory_count": dir_count,
            "function_count": summary.get("function_count", 0),
            "class_count": summary.get("class_count", 0),
            "import_count": summary.get("import_count", 0),
            "dependency_edges": len(result.dependency_graph.edges),
            "languages": languages,
        }

        emit_event(
            job,
            "language_detected",
            stage="ANALYZING",
            progress=52,
            message=(
                f"Detected {', '.join(languages) if languages else 'source files'} "
                f"across {base_stats['file_count']} files"
            ),
            data=_build_live_universe_snapshot(result, include_symbols=False),
            stats_updates=base_stats,
            workspace_updates={
                "overview": "READY",
                "explorer": "READY",
            },
        )

        emit_event(
            job,
            "function_extracted",
            stage="BUILDING_GRAPHS",
            progress=68,
            message=(
                f"Extracted {base_stats['function_count']} functions, "
                f"{base_stats['class_count']} classes, and "
                f"{base_stats['dependency_edges']} dependency edges"
            ),
            data=_build_live_universe_snapshot(result, include_symbols=True),
            workspace_updates={
                "function_map": "READY",
                "dependency_graph": "READY",
            },
        )

        # Save core session & sources before concurrent workspace preloading
        store.save_session(job.session_id, result, owner_token_hash=job.owner_token_hash)
        source_store.save_sources(job.session_id, sources, file_index)

        # ── Stage 4: Concurrent precomputation of all remaining workspaces ─
        emit_event(
            job,
            "parsing_completed",
            stage="PREPARING_WORKSPACES",
            progress=74,
            message="Precomputing Workflow Explorer, Data Flow, Change Impact, Code Health, and AI Context…",
        )

        readiness: dict[str, str] = {
            "overview": "READY",
            "explorer": "READY",
            "function_map": "READY",
            "dependency_graph": "READY",
        }

        def _precompute_workflows():
            return analyze_workflows(sources, result, parsed_repo=parsed_repo)

        def _precompute_dataflow():
            return analyze_dataflow(sources, result, parsed_repo=parsed_repo)

        def _precompute_simplification():
            return build_simplification_index(job.session_id, result)

        def _precompute_insights():
            return {
                "health": compute_health_report(result, sources=sources, parsed_repo=parsed_repo),
                "impact_index": build_impact_index(result),
                "ai_context": build_ai_context(result),
            }

        workflows_bundle: dict[str, Any] = {}
        dataflow_bundle: dict[str, Any] = {}
        simplification_bundle: dict[str, Any] = {}
        insights_bundle: dict[str, Any] = {}

        with ThreadPoolExecutor(max_workers=4) as pool:
            fut_wf = pool.submit(_precompute_workflows)
            fut_df = pool.submit(_precompute_dataflow)
            fut_simp = pool.submit(_precompute_simplification)
            fut_ins = pool.submit(_precompute_insights)

            try:
                workflows_bundle = fut_wf.result()
                workflow_store.save_workflows(job.session_id, workflows_bundle)
                readiness["workflow_explorer"] = "READY"
                wf_count = workflows_bundle.get("total_workflows", 0)
                emit_event(
                    job,
                    "workflow_generated",
                    stage="PREPARING_WORKSPACES",
                    progress=80,
                    message=f"Workflow Explorer prepared ({wf_count} execution paths)",
                    stats_updates={"workflows_count": wf_count},
                    workspace_updates={"workflow_explorer": "READY"},
                )
            except Exception as exc:
                readiness["workflow_explorer"] = "WARNING"
                emit_event(
                    job,
                    "analysis_warning",
                    stage="PREPARING_WORKSPACES",
                    warning=f"Workflow preloading partial: {exc}",
                    workspace_updates={"workflow_explorer": "WARNING"},
                )

            try:
                dataflow_bundle = fut_df.result()
                dataflow_store.save_dataflow(job.session_id, dataflow_bundle)
                readiness["data_flow"] = "READY"
                df_nodes = dataflow_bundle.get("total_nodes", 0)
                emit_event(
                    job,
                    "data_flow_generated",
                    stage="PREPARING_WORKSPACES",
                    progress=85,
                    message=f"Data Flow prepared ({df_nodes} data nodes)",
                    stats_updates={"dataflow_nodes": df_nodes},
                    workspace_updates={"data_flow": "READY"},
                )
            except Exception as exc:
                readiness["data_flow"] = "WARNING"
                emit_event(
                    job,
                    "analysis_warning",
                    stage="PREPARING_WORKSPACES",
                    warning=f"Data Flow preloading partial: {exc}",
                    workspace_updates={"data_flow": "WARNING"},
                )

            try:
                simplification_bundle = fut_simp.result()
                simplification_store.save_simplification(
                    job.session_id, simplification_bundle
                )
                readiness["simplified_map"] = "READY"
                emit_event(
                    job,
                    "graph_generated",
                    stage="PREPARING_WORKSPACES",
                    progress=89,
                    message="Simplified Map hierarchy prepared",
                    workspace_updates={"simplified_map": "READY"},
                )
            except Exception as exc:
                readiness["simplified_map"] = "WARNING"
                emit_event(
                    job,
                    "analysis_warning",
                    stage="PREPARING_WORKSPACES",
                    warning=f"Simplified Map partial: {exc}",
                    workspace_updates={"simplified_map": "WARNING"},
                )

            try:
                insights_bundle = fut_ins.result()
                insights_store.save_insights(job.session_id, insights_bundle)
                readiness["code_health"] = "READY"
                readiness["change_impact"] = "READY"
                readiness["ai_assistant"] = "READY"
                emit_event(
                    job,
                    "workspace_prepared",
                    stage="CACHING",
                    progress=93,
                    message="Code Health, Change Impact indexes, and AI context prepared",
                    workspace_updates={
                        "code_health": "READY",
                        "change_impact": "READY",
                        "ai_assistant": "READY",
                    },
                )
            except Exception as exc:
                for k in ("code_health", "change_impact", "ai_assistant"):
                    readiness[k] = "WARNING"
                emit_event(
                    job,
                    "analysis_warning",
                    stage="CACHING",
                    warning=f"Insights preloading partial: {exc}",
                    workspace_updates={
                        "code_health": "WARNING",
                        "change_impact": "WARNING",
                        "ai_assistant": "WARNING",
                    },
                )

        # Release ASTs and per-file parse records immediately after precomputation
        parsed_repo.python_asts.clear()
        parsed_repo.files.clear()
        del (
            _precompute_workflows,
            _precompute_dataflow,
            _precompute_simplification,
            _precompute_insights,
            fut_wf,
            fut_df,
            fut_simp,
            fut_ins,
        )

        # ── Stage 5 & 6: Cache & validate ────────────────────────────────
        full_bundle = {
            "analyzer_version": analysis_cache.ANALYZER_VERSION,
            "fingerprint": fingerprint,
            "analysis_result": result,
            "sources": sources,
            "file_index": file_index,
            "workflows": workflows_bundle,
            "dataflow": dataflow_bundle,
            "simplification": simplification_bundle,
            "insights": insights_bundle,
            "workspace_readiness": readiness,
        }

        analysis_cache.save_cached_bundle(fingerprint, full_bundle)
        if job.owner_token:
            try:
                save_persisted_session(
                    session_id=job.session_id,
                    owner_token=job.owner_token,
                    repo_name=resolved_name,
                    source_type=job.source_type or "zip",
                    source_label=job.source_label or resolved_name,
                    fingerprint=fingerprint,
                    analysis_result=result,
                    sources=sources,
                    file_index=file_index,
                    workflows=workflows_bundle,
                    dataflow=dataflow_bundle,
                    insights=insights_bundle,
                    simplification=simplification_bundle,
                    status="PARTIALLY_READY" if any(v == "WARNING" for v in readiness.values()) else "COMPLETE",
                )
            except Exception:
                pass
        emit_event(
            job,
            "cache_saved",
            stage="VALIDATING",
            progress=98,
            message="Workspace datasets cached and validated",
        )

        final_stage = (
            "PARTIALLY_READY"
            if any(v == "WARNING" for v in readiness.values())
            else "READY"
        )
        emit_event(
            job,
            "analysis_completed",
            stage=final_stage,
            progress=100,
            message="Repository intelligence ready across all workspaces",
            workspace_updates=readiness,
        )
        return full_bundle

    except Exception as exc:
        safe_msg = sanitize_client_error(
            exc,
            fallback="Repository intelligence analysis failed.",
            operation="intelligence_pipeline",
        )
        emit_event(
            job,
            "analysis_failed",
            stage="FAILED",
            error=safe_msg,
            message=safe_msg,
        )
        raise
    finally:
        job.owner_token = None
        if cleanup_after and repo_path is not None:
            owned_root = cleanup_repository(repo_path)
            if owned_root is not None:
                shutil.rmtree(owned_root, ignore_errors=True)
