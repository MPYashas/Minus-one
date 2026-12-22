"""Bidirectional symbol & source-location resolution across MinusOne visualizations.

Connects parsed symbols (functions, methods, classes, variables, files, directories)
across Source Code, Function Map (Knowledge Graph), Dependency Graph, Layer
Architecture, and Workflow Explorer using stable fully-qualified identifiers.
"""

from __future__ import annotations

from pathlib import PurePosixPath
from typing import Any

from app import source_store, workflow_store
from app.models.schemas import AnalysisResult
from app.services.workflow_analyzer import analyze_workflows


def _get_workflow_bundle(session_id: str, result: AnalysisResult) -> dict[str, Any]:
    cached = workflow_store.get_workflows(session_id)
    if cached is not None:
        return cached
    sources = source_store.get_all_sources(session_id) or {}
    bundle = analyze_workflows(sources, result)
    workflow_store.save_workflows(session_id, bundle)
    return bundle


def _collect_symbols(result: AnalysisResult) -> tuple[dict[str, dict[str, Any]], dict[str, list[dict[str, Any]]]]:
    """Index all identifiable symbols from knowledge, dependency, and architecture graphs."""
    symbols: dict[str, dict[str, Any]] = {}
    by_file: dict[str, list[dict[str, Any]]] = {}

    def register(sym: dict[str, Any]) -> None:
        sid = sym["id"]
        if sid not in symbols:
            symbols[sid] = sym
            if sym.get("file"):
                by_file.setdefault(sym["file"], []).append(sym)

    for node in result.dependency_graph.nodes:
        if node.type == "file":
            register({
                "id": node.id,
                "name": node.label,
                "type": "file",
                "file": node.id,
                "line_start": 1,
                "line_end": None,
                "module": node.metadata.get("module") or node.id.replace("/", "."),
                "parent_class": None,
                "signature": None,
                "is_async": False,
                "is_entry_point": bool(node.metadata.get("is_entry_point")),
                "layer": node.metadata.get("layer"),
                "kg_node_id": f"file:{node.id}",
                "dep_node_id": node.id,
                "arch_node_id": str(PurePosixPath(node.id).parent) if "/" in node.id else ".",
            })
        elif node.type == "package":
            register({
                "id": node.id,
                "name": node.label,
                "type": "package",
                "file": None,
                "line_start": None,
                "line_end": None,
                "module": None,
                "parent_class": None,
                "signature": None,
                "is_async": False,
                "is_entry_point": False,
                "layer": None,
                "kg_node_id": None,
                "dep_node_id": node.id,
                "arch_node_id": None,
            })

    for node in result.architecture_map.nodes:
        register({
            "id": f"dir:{node.id}" if node.id not in symbols else node.id,
            "raw_arch_id": node.id,
            "name": node.label,
            "type": "directory",
            "file": None,
            "line_start": None,
            "line_end": None,
            "module": node.id,
            "parent_class": None,
            "signature": None,
            "is_async": False,
            "is_entry_point": bool(node.metadata.get("has_entry_point")),
            "layer": node.metadata.get("layer"),
            "kg_node_id": None,
            "dep_node_id": None,
            "arch_node_id": node.id,
        })

    for node in result.knowledge_graph.nodes:
        meta = node.metadata or {}
        if node.type == "file":
            f_path = meta.get("path") or node.id.removeprefix("file:")
            if f_path in symbols:
                symbols[f_path]["kg_node_id"] = node.id
            else:
                register({
                    "id": f_path,
                    "name": node.label,
                    "type": "file",
                    "file": f_path,
                    "line_start": 1,
                    "line_end": None,
                    "module": f_path.replace("/", "."),
                    "parent_class": None,
                    "signature": None,
                    "is_async": False,
                    "is_entry_point": False,
                    "layer": None,
                    "kg_node_id": node.id,
                    "dep_node_id": f_path,
                    "arch_node_id": str(PurePosixPath(f_path).parent) if "/" in f_path else ".",
                })
            continue

        f_path = meta.get("file")
        line_start = meta.get("line")
        line_end = meta.get("end_line") or line_start
        arch_dir = (str(PurePosixPath(f_path).parent) if "/" in f_path else ".") if f_path else None

        params = meta.get("params") or []
        returns = meta.get("returns")
        sig = None
        if node.type == "function":
            sig = f"{'async ' if meta.get('is_async') else ''}{node.label}({', '.join(params)})"
            if returns:
                sig += f" -> {returns}"

        register({
            "id": node.id,
            "name": node.label,
            "type": node.type,
            "file": f_path,
            "line_start": line_start,
            "line_end": line_end,
            "module": meta.get("module") or (node.id.rsplit(".", 1)[0] if "." in node.id else None),
            "parent_class": meta.get("parent_class"),
            "signature": sig,
            "language": meta.get("language"),
            "visibility": meta.get("visibility"),
            "namespace": meta.get("namespace"),
            "kind": meta.get("kind"),
            "is_async": bool(meta.get("is_async")),
            "is_entry_point": False,
            "layer": None,
            "kg_node_id": node.id,
            "dep_node_id": f_path,
            "arch_node_id": arch_dir,
        })

        # Also index class methods with exact FQN & line spans
        if node.type == "class":
            for m in meta.get("methods") or []:
                if not isinstance(m, dict):
                    continue
                m_name = m.get("name")
                if not m_name:
                    continue
                m_fqn = m.get("fqn") or f"{node.id}.{m_name}"
                m_params = m.get("params") or []
                m_line = m.get("line")
                m_end = m.get("end_line") or m_line
                register({
                    "id": m_fqn,
                    "name": f"{node.label}.{m_name}",
                    "short_name": m_name,
                    "type": "method",
                    "file": f_path,
                    "line_start": m_line,
                    "line_end": m_end,
                    "module": meta.get("module") or (node.id.rsplit(".", 1)[0] if "." in node.id else None),
                    "parent_class": node.id,
                    "signature": f"{'async ' if m.get('is_async') else ''}{m_name}({', '.join(m_params)})",
                    "is_async": bool(m.get("is_async")),
                    "is_entry_point": False,
                    "layer": None,
                    "kg_node_id": node.id,  # Class node represents its methods in Function Map
                    "dep_node_id": f_path,
                    "arch_node_id": arch_dir,
                })

    for file_syms in by_file.values():
        file_syms.sort(key=lambda s: (s.get("line_start") or 0, s["type"] == "file"))

    return symbols, by_file


def _resolve_workflow_matches(
    sym: dict[str, Any],
    bundle: dict[str, Any],
) -> dict[str, Any]:
    """Find matching workflow and node representations for a canonical symbol."""
    workflows = bundle.get("workflows_by_id") or {}
    if not workflows:
        return {
            "available": False,
            "workflow_id": None,
            "workflow_name": None,
            "node_id": None,
            "related_workflows": [],
        }

    sid = sym["id"]
    f_path = sym.get("file")
    line_start = sym.get("line_start")
    line_end = sym.get("line_end") or line_start

    matches: list[tuple[int, str, str, str]] = []  # (score, wf_id, wf_name, node_id)

    for wf_id, wf in workflows.items():
        wf_name = wf["name"]
        # 1. Exact entry point match
        if wf.get("file") == f_path and wf.get("entry_point") == sym.get("short_name", sym["name"].split(".")[-1]):
            if line_start is None or wf.get("line_start") == line_start:
                entry_node = next(
                    (n for n in wf["nodes"] if n.get("metadata", {}).get("is_entry")),
                    wf["nodes"][0] if wf["nodes"] else None,
                )
                if entry_node:
                    matches.append((100, wf_id, wf_name, entry_node["id"]))
                    continue

        # 2. Callee / function FQN or line span match inside workflow nodes
        best_node = None
        best_score = -1
        for n in wf.get("nodes") or []:
            if n["type"] in {"start", "end"}:
                continue
            meta = n.get("metadata") or {}
            if sym["type"] in {"function", "method"}:
                if meta.get("callee_fqn") == sid:
                    score = 95
                elif n.get("function") == sid:
                    score = 80
                elif (
                    f_path
                    and n.get("file") == f_path
                    and line_start is not None
                    and n.get("line_start") is not None
                    and line_start <= n["line_start"] <= (line_end or line_start)
                ):
                    score = 70
                else:
                    continue
            elif sym["type"] == "file":
                if n.get("file") == f_path:
                    score = 50
                else:
                    continue
            elif f_path and n.get("file") == f_path and line_start is not None and n.get("line_start") is not None:
                if n["line_start"] >= line_start and n["line_start"] <= (line_end or line_start):
                    score = 65
                else:
                    continue
            else:
                continue

            if score > best_score:
                best_score = score
                best_node = n

        if best_node is not None:
            matches.append((best_score, wf_id, wf_name, best_node["id"]))

    if not matches:
        return {
            "available": False,
            "workflow_id": None,
            "workflow_name": None,
            "node_id": None,
            "related_workflows": [],
        }

    matches.sort(key=lambda m: (-m[0], m[1]))
    top = matches[0]
    related = [
        {"workflow_id": wf_id, "workflow_name": wf_name, "node_id": nid}
        for _score, wf_id, wf_name, nid in matches[:10]
    ]
    return {
        "available": True,
        "workflow_id": top[1],
        "workflow_name": top[2],
        "node_id": top[3],
        "related_workflows": related,
    }


def _resolve_relationships(
    sym: dict[str, Any],
    result: AnalysisResult,
    symbols: dict[str, dict[str, Any]],
) -> dict[str, list[dict[str, Any]]]:
    sid = sym["id"]
    kg_id = sym.get("kg_node_id") or sid
    dep_id = sym.get("dep_node_id")

    callers: list[dict[str, Any]] = []
    callees: list[dict[str, Any]] = []
    dependencies: list[dict[str, Any]] = []
    dependents: list[dict[str, Any]] = []

    seen_callers: set[str] = set()
    seen_callees: set[str] = set()

    def brief(target_id: str) -> dict[str, Any] | None:
        t = symbols.get(target_id)
        if not t:
            return None
        return {
            "id": t["id"],
            "name": t["name"],
            "type": t["type"],
            "file": t.get("file"),
            "line_start": t.get("line_start"),
            "line_end": t.get("line_end"),
        }

    for edge in result.knowledge_graph.edges:
        if edge.type == "calls":
            if edge.target == kg_id and edge.source not in seen_callers:
                item = brief(edge.source)
                if item:
                    seen_callers.add(edge.source)
                    callers.append(item)
            elif edge.source == kg_id and edge.target not in seen_callees:
                item = brief(edge.target)
                if item:
                    seen_callees.add(edge.target)
                    callees.append(item)

    if dep_id:
        seen_deps: set[str] = set()
        seen_depts: set[str] = set()
        for edge in result.dependency_graph.edges:
            if edge.source == dep_id and edge.target not in seen_deps:
                item = brief(edge.target)
                if item:
                    seen_deps.add(edge.target)
                    dependencies.append(item)
            elif edge.target == dep_id and edge.source not in seen_depts:
                item = brief(edge.source)
                if item:
                    seen_depts.add(edge.source)
                    dependents.append(item)

    return {
        "callers": callers[:30],
        "callees": callees[:30],
        "dependencies": dependencies[:30],
        "dependents": dependents[:30],
    }


def _build_snippet(
    session_id: str,
    file_path: str | None,
    line_start: int | None,
    line_end: int | None,
) -> tuple[bool, list[dict[str, Any]], str | None, int | None]:
    if not file_path:
        return False, [], None, None

    content = source_store.get_source(session_id, file_path)
    if content is None:
        return False, [], "Source code is unavailable for this file.", None

    lines = content.splitlines()
    total_lines = len(lines)
    if total_lines == 0:
        return True, [], None, 0

    if line_start is None:
        preview_end = min(total_lines, 12)
        return (
            True,
            [{"line": ln, "text": lines[ln - 1], "highlighted": False} for ln in range(1, preview_end + 1)],
            None,
            total_lines,
        )

    if line_start < 1 or line_start > total_lines:
        return (
            True,
            [],
            f"Referenced line {line_start} is outside the file bounds (1–{total_lines}).",
            total_lines,
        )

    clamped_end = min(total_lines, max(line_start, line_end or line_start))
    ctx_start = max(1, line_start - 3)
    ctx_end = min(total_lines, min(line_start + 15, clamped_end + 3))
    snippet = [
        {
            "line": ln,
            "text": lines[ln - 1],
            "highlighted": line_start <= ln <= clamped_end,
        }
        for ln in range(ctx_start, ctx_end + 1)
    ]
    return True, snippet, None, total_lines


def resolve_symbol(
    session_id: str,
    symbol_id: str,
    result: AnalysisResult,
) -> dict[str, Any] | None:
    """Resolve any symbol ID (or `file:` / `dir:` ID) into full cross-view metadata."""
    symbols, _by_file = _collect_symbols(result)
    candidates = [symbol_id]
    if symbol_id.startswith("file:"):
        candidates.append(symbol_id.removeprefix("file:"))
    else:
        candidates.append(f"dir:{symbol_id}")

    sym = None
    for cand in candidates:
        if cand in symbols:
            sym = symbols[cand]
            break
    if sym is None:
        return None

    bundle = _get_workflow_bundle(session_id, result)
    kg_ids = {n.id for n in result.knowledge_graph.nodes}
    dep_ids = {n.id for n in result.dependency_graph.nodes}
    arch_ids = {n.id for n in result.architecture_map.nodes}

    kg_nid = sym.get("kg_node_id")
    dep_nid = sym.get("dep_node_id")
    arch_nid = sym.get("arch_node_id")

    wf_rep = _resolve_workflow_matches(sym, bundle)
    relationships = _resolve_relationships(sym, result, symbols)
    source_available, snippet, source_error, line_count = _build_snippet(
        session_id, sym.get("file"), sym.get("line_start"), sym.get("line_end")
    )

    return {
        "symbol": {
            "id": sym["id"],
            "name": sym["name"],
            "type": sym["type"],
            "file": sym.get("file"),
            "line_start": sym.get("line_start"),
            "line_end": sym.get("line_end"),
            "module": sym.get("module"),
            "parent_class": sym.get("parent_class"),
            "signature": sym.get("signature"),
            "language": sym.get("language"),
            "visibility": sym.get("visibility"),
            "namespace": sym.get("namespace"),
            "kind": sym.get("kind"),
            "is_async": sym.get("is_async", False),
            "is_entry_point": sym.get("is_entry_point", False),
            "layer": sym.get("layer"),
        },
        "source_available": source_available,
        "source_error": source_error,
        "file_line_count": line_count,
        "snippet": snippet,
        "relationships": relationships,
        "representations": {
            "function_map": {
                "available": bool(kg_nid and kg_nid in kg_ids),
                "node_id": kg_nid if (kg_nid and kg_nid in kg_ids) else None,
                "label": sym["name"],
            },
            "dependency_graph": {
                "available": bool(dep_nid and dep_nid in dep_ids),
                "node_id": dep_nid if (dep_nid and dep_nid in dep_ids) else None,
                "label": PurePosixPath(dep_nid).name if dep_nid else sym["name"],
            },
            "architecture_map": {
                "available": bool(arch_nid and arch_nid in arch_ids),
                "node_id": arch_nid if (arch_nid and arch_nid in arch_ids) else None,
                "label": arch_nid,
            },
            "workflow_explorer": wf_rep,
        },
    }


def locate_by_source(
    session_id: str,
    file_path: str,
    line: int | None,
    result: AnalysisResult,
) -> dict[str, Any] | None:
    """Resolve a file path and optional line number to the innermost symbol and all views."""
    symbols, by_file = _collect_symbols(result)
    file_syms = by_file.get(file_path, [])

    content = source_store.get_source(session_id, file_path)
    file_index = source_store.get_file_index(session_id) or []
    known_paths = {f["path"] for f in file_index}

    if file_path not in symbols and content is None and file_path not in known_paths:
        return None

    line_warning: str | None = None
    line_count = len(content.splitlines()) if content is not None else None
    if line is not None and line_count is not None and (line < 1 or line > max(1, line_count)):
        line_warning = f"Line {line} is outside {file_path} (1–{line_count}). Showing file-level navigation."

    non_file_syms = [s for s in file_syms if s["type"] != "file"]
    chosen = None
    match_kind = "file_fallback"

    if line is not None and not line_warning:
        spanning = [
            s
            for s in non_file_syms
            if s.get("line_start") is not None
            and s["line_start"] <= line <= (s.get("line_end") or s["line_start"])
        ]
        if spanning:
            type_priority = {"method": 0, "function": 1, "variable": 2, "class": 3}
            spanning.sort(
                key=lambda s: (
                    (s.get("line_end") or s["line_start"]) - s["line_start"],
                    type_priority.get(s["type"], 9),
                )
            )
            chosen = spanning[0]
            match_kind = "exact_span"

    if chosen is None:
        chosen = symbols.get(file_path) or {
            "id": file_path,
            "name": PurePosixPath(file_path).name,
            "type": "file",
            "file": file_path,
            "line_start": 1,
            "line_end": line_count,
            "module": file_path.replace("/", "."),
            "parent_class": None,
            "signature": None,
            "is_async": False,
            "is_entry_point": False,
            "layer": None,
            "kg_node_id": f"file:{file_path}",
            "dep_node_id": file_path,
            "arch_node_id": str(PurePosixPath(file_path).parent) if "/" in file_path else ".",
        }

    resolved = resolve_symbol(session_id, chosen["id"], result)
    if resolved is None:
        resolved = {
            "symbol": {
                "id": chosen["id"],
                "name": chosen["name"],
                "type": chosen["type"],
                "file": file_path,
                "line_start": chosen.get("line_start"),
                "line_end": chosen.get("line_end"),
                "module": chosen.get("module"),
                "parent_class": None,
                "signature": None,
                "is_async": False,
                "is_entry_point": False,
                "layer": None,
            },
            "source_available": content is not None,
            "source_error": None if content is not None else "Source code is unavailable for this file.",
            "file_line_count": line_count,
            "snippet": [],
            "relationships": {"callers": [], "callees": [], "dependencies": [], "dependents": []},
            "representations": {
                "function_map": {"available": False, "node_id": None, "label": None},
                "dependency_graph": {"available": False, "node_id": None, "label": None},
                "architecture_map": {"available": False, "node_id": None, "label": None},
                "workflow_explorer": {
                    "available": False,
                    "workflow_id": None,
                    "workflow_name": None,
                    "node_id": None,
                    "related_workflows": [],
                },
            },
        }

    resolved["match_kind"] = match_kind
    resolved["line_warning"] = line_warning
    resolved["file_symbols"] = [
        {
            "id": s["id"],
            "name": s["name"],
            "type": s["type"],
            "line_start": s.get("line_start"),
            "line_end": s.get("line_end"),
            "parent_class": s.get("parent_class"),
            "signature": s.get("signature"),
        }
        for s in non_file_syms
    ]
    return resolved


def list_symbols(session_id: str, result: AnalysisResult, file_path: str | None = None) -> list[dict[str, Any]]:
    symbols, by_file = _collect_symbols(result)
    if file_path is not None:
        source_list = [s for s in by_file.get(file_path, []) if s["type"] != "file"]
    else:
        source_list = [s for s in symbols.values() if s["type"] in {"function", "method", "class", "variable"}]

    return [
        {
            "id": s["id"],
            "name": s["name"],
            "type": s["type"],
            "file": s.get("file"),
            "line_start": s.get("line_start"),
            "line_end": s.get("line_end"),
            "module": s.get("module"),
            "parent_class": s.get("parent_class"),
            "signature": s.get("signature"),
        }
        for s in source_list[:500]
    ]
