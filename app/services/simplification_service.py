"""Intelligent component grouping, connectivity scoring, and 5-level progressive abstraction.

Reuses MinusOne's existing AnalysisResult graphs, source_store, and workflow_analyzer
to organize complex repositories progressively:
  Application -> Module -> File -> Function -> Code
"""

from __future__ import annotations

from pathlib import PurePosixPath
from typing import Any

from app import source_store, workflow_store
from app.models.schemas import AnalysisResult
from app.services.workflow_analyzer import (
    ANALYSIS_NOTE as WORKFLOW_NOTE,
    _RepoSymbolTable,
    _WorkflowBuilder,
    analyze_workflows,
)

METRIC_NOTE = (
    "Connectivity tiers (High / Moderate / Low Connectivity) are calculated from static "
    "reference density (incoming dependencies, outgoing dependencies, caller count, connected "
    "files, and entry-point status) and do not claim business criticality."
)

_CONTAINER_DIRS = {"src", "app", "lib", "pkg", "packages", "services", "modules", "backend", "frontend"}

_DOMAIN_LABELS: dict[tuple[str, ...], str] = {
    ("auth", "authentication", "login", "oauth", "permissions", "rbac", "session"): "Authentication",
    ("payment", "payments", "billing", "pricing", "refund", "refunds", "stripe", "checkout"): "Payments & Billing",
    ("order", "orders", "cart", "receipt", "receipts", "invoice"): "Orders",
    ("user", "users", "account", "accounts", "profile"): "Users & Accounts",
    ("api", "router", "routers", "routes", "endpoint", "endpoints", "controller", "controllers"): "API Layer",
    ("service", "services", "logic", "domain", "usecase", "use_cases"): "Business Services",
    ("model", "models", "schema", "schemas", "entity", "entities", "db", "database", "orm"): "Data & Models",
    ("util", "utils", "helper", "helpers", "common", "shared"): "Utilities",
    ("ui", "component", "components", "view", "views", "page", "pages", "screen", "screens"): "UI & Views",
    ("test", "tests", "spec", "specs", "__tests__"): "Tests",
    ("config", "settings", "conf", "env"): "Configuration",
}


def _module_dir_for_file(file_path: str) -> str:
    parts = PurePosixPath(file_path).parts
    if len(parts) <= 1:
        return "."
    if len(parts) >= 3 and parts[0].lower() in _CONTAINER_DIRS:
        return f"{parts[0]}/{parts[1]}"
    return parts[0]


def _classify_connectivity(score: int, in_deg: int, is_entry: bool) -> str:
    if score >= 8 or in_deg >= 4 or (is_entry and score >= 4):
        return "High Connectivity"
    if score >= 3 or in_deg >= 1:
        return "Moderate Connectivity"
    return "Low Connectivity"


def _infer_module_label(
    raw_dir: str,
    file_paths: list[str],
    symbol_names: list[str],
    layers: list[str],
) -> tuple[str, str, str]:
    """Return (display_name, responsibility_note, confidence) without inventing low-confidence names."""
    if raw_dir == ".":
        return "root", "Top-level repository entry & root files", "low"

    leaf = PurePosixPath(raw_dir).name
    dir_tokens = {tok for tok in raw_dir.lower().replace("-", "_").replace("/", "_").split("_") if tok}
    sym_tokens = set()
    for name in file_paths + symbol_names:
        stem = PurePosixPath(name).stem.lower()
        for tok in stem.replace("-", "_").replace(".", "_").split("_"):
            if len(tok) >= 3:
                sym_tokens.add(tok)

    for keywords, label in _DOMAIN_LABELS.items():
        dir_hit = bool(dir_tokens.intersection(keywords))
        sym_hit = bool(sym_tokens.intersection(keywords))
        if dir_hit and sym_hit:
            return label, f"Inferred from `{raw_dir}` structure and member symbols", "high"
        if dir_hit:
            return label, f"Inferred from directory `{raw_dir}`", "medium"

    # Low confidence -> preserve original directory name cleanly
    dominant_layer = max(set(layers), key=layers.count) if layers else None
    if dominant_layer and dominant_layer != "Core":
        return raw_dir, f"Directory `{raw_dir}` ({dominant_layer})", "low"
    return leaf if "/" not in raw_dir else raw_dir, f"Directory `{raw_dir}`", "low"


def build_simplification_index(
    session_id: str,
    result: AnalysisResult,
) -> dict[str, Any]:
    """Compute automatic module grouping and connectivity metrics from AnalysisResult."""
    dep_nodes = result.dependency_graph.nodes
    dep_edges = result.dependency_graph.edges
    kg_nodes = result.knowledge_graph.nodes
    kg_edges = result.knowledge_graph.edges

    file_nodes = {n.id: n for n in dep_nodes if n.type == "file"}
    pkg_nodes = {n.id: n for n in dep_nodes if n.type == "package"}

    # Degree & caller calculations
    dep_in: dict[str, int] = {}
    dep_out: dict[str, int] = {}
    connected_files_map: dict[str, set[str]] = {}
    for edge in dep_edges:
        dep_out[edge.source] = dep_out.get(edge.source, 0) + 1
        dep_in[edge.target] = dep_in.get(edge.target, 0) + 1
        if edge.source in file_nodes and edge.target in file_nodes:
            connected_files_map.setdefault(edge.source, set()).add(edge.target)
            connected_files_map.setdefault(edge.target, set()).add(edge.source)

    call_in: dict[str, int] = {}
    call_out: dict[str, int] = {}
    for edge in kg_edges:
        if edge.type == "calls":
            call_out[edge.source] = call_out.get(edge.source, 0) + 1
            call_in[edge.target] = call_in.get(edge.target, 0) + 1

    # Map files -> classes/functions/variables
    file_symbols: dict[str, dict[str, list[dict[str, Any]]]] = {
        fid: {"classes": [], "functions": [], "variables": []}
        for fid in file_nodes
    }
    symbol_connectivity: dict[str, dict[str, Any]] = {}

    for node in kg_nodes:
        if node.type == "file":
            continue
        meta = node.metadata or {}
        f_path = meta.get("file")
        c_in = call_in.get(node.id, 0)
        c_out = call_out.get(node.id, 0)
        f_in = dep_in.get(f_path, 0) if f_path else 0
        score = c_in * 2 + c_out + f_in
        tier = _classify_connectivity(score, c_in, False)
        symbol_connectivity[node.id] = {
            "in_degree": c_in,
            "out_degree": c_out,
            "callers_count": c_in,
            "score": score,
            "tier": tier,
        }
        if f_path and f_path in file_symbols:
            bucket = f"{node.type}s"
            if bucket in file_symbols[f_path]:
                file_symbols[f_path][bucket].append({
                    "id": node.id,
                    "label": node.label,
                    "type": node.type,
                    "line": meta.get("line"),
                    "end_line": meta.get("end_line") or meta.get("line"),
                    "params": meta.get("params", []),
                    "returns": meta.get("returns"),
                    "methods": meta.get("methods", []),
                    "is_async": bool(meta.get("is_async")),
                    "connectivity": symbol_connectivity[node.id],
                })

    # File-level connectivity
    file_connectivity: dict[str, dict[str, Any]] = {}
    for fid, fnode in file_nodes.items():
        in_d = dep_in.get(fid, 0)
        out_d = dep_out.get(fid, 0)
        c_files = len(connected_files_map.get(fid, set()))
        is_entry = bool(fnode.metadata.get("is_entry_point"))
        fn_callers = sum(
            s["connectivity"]["callers_count"]
            for s in file_symbols.get(fid, {}).get("functions", [])
        )
        score = in_d * 2 + out_d + fn_callers + c_files + (4 if is_entry else 0)
        file_connectivity[fid] = {
            "in_degree": in_d,
            "out_degree": out_d,
            "callers_count": fn_callers,
            "connected_files": c_files,
            "is_entry_point": is_entry,
            "score": score,
            "tier": _classify_connectivity(score, in_d, is_entry),
        }

    # Initial grouping by directory/package
    dir_groups: dict[str, list[str]] = {}
    for fid in sorted(file_nodes.keys()):
        mdir = _module_dir_for_file(fid)
        dir_groups.setdefault(mdir, []).append(fid)

    # Re-cluster standalone root files if they strongly depend on a single non-root module
    # and are not entry points themselves (using actual dependency/call affinity)
    non_root_dirs = {d for d in dir_groups if d != "."}
    if "." in dir_groups and non_root_dirs:
        kept_root: list[str] = []
        for fid in dir_groups["."]:
            is_entry = bool(file_nodes[fid].metadata.get("is_entry_point"))
            if is_entry:
                kept_root.append(fid)
                continue
            target_counts: dict[str, int] = {}
            total_internal = 0
            for edge in dep_edges:
                if edge.source == fid and edge.target in file_nodes:
                    tdir = _module_dir_for_file(edge.target)
                    if tdir != ".":
                        target_counts[tdir] = target_counts.get(tdir, 0) + edge.weight
                        total_internal += edge.weight
                elif edge.target == fid and edge.source in file_nodes:
                    sdir = _module_dir_for_file(edge.source)
                    if sdir != ".":
                        target_counts[sdir] = target_counts.get(sdir, 0) + edge.weight
                        total_internal += edge.weight
            if total_internal > 0 and target_counts:
                best_dir, best_w = max(target_counts.items(), key=lambda kv: kv[1])
                if best_w / total_internal >= 0.75:
                    dir_groups[best_dir].append(fid)
                    continue
            kept_root.append(fid)
        if kept_root:
            dir_groups["."] = kept_root
        else:
            dir_groups.pop(".", None)

    file_to_module: dict[str, str] = {}
    modules: list[dict[str, Any]] = []
    modules_by_id: dict[str, dict[str, Any]] = {}

    for raw_dir, fids in sorted(dir_groups.items()):
        mod_id = f"mod:{raw_dir}"
        for fid in fids:
            file_to_module[fid] = mod_id

    for raw_dir, fids in sorted(dir_groups.items()):
        mod_id = f"mod:{raw_dir}"
        sym_names: list[str] = []
        layers: list[str] = []
        fn_count = 0
        cls_count = 0
        entry_count = 0
        ext_pkgs: set[str] = set()
        in_mod_edges: set[str] = set()
        out_mod_edges: set[str] = set()

        for fid in fids:
            fn = file_nodes[fid]
            layer = fn.metadata.get("layer")
            if layer:
                layers.append(layer)
            if fn.metadata.get("is_entry_point"):
                entry_count += 1
            syms = file_symbols.get(fid, {})
            fn_count += len(syms.get("functions", []))
            cls_count += len(syms.get("classes", []))
            for s in syms.get("functions", []) + syms.get("classes", []):
                sym_names.append(s["label"])

        for edge in dep_edges:
            if edge.source in fids:
                if edge.target in pkg_nodes:
                    ext_pkgs.add(edge.target)
                elif edge.target in file_to_module:
                    tmod = file_to_module[edge.target]
                    if tmod != mod_id:
                        out_mod_edges.add(tmod)
            if edge.target in fids and edge.source in file_to_module:
                smod = file_to_module[edge.source]
                if smod != mod_id:
                    in_mod_edges.add(smod)

        display_name, resp_note, confidence = _infer_module_label(
            raw_dir, fids, sym_names, layers
        )
        m_in = len(in_mod_edges)
        m_out = len(out_mod_edges) + len(ext_pkgs)
        m_score = m_in * 2 + m_out + entry_count * 3 + len(fids)
        mod_info = {
            "id": mod_id,
            "name": display_name,
            "raw_directory": raw_dir,
            "responsibility": resp_note,
            "grouping_confidence": confidence,
            "file_count": len(fids),
            "function_count": fn_count,
            "class_count": cls_count,
            "entry_points_count": entry_count,
            "files": sorted(fids),
            "external_packages": sorted(ext_pkgs),
            "connectivity": {
                "in_degree": m_in,
                "out_degree": m_out,
                "connected_modules": len(in_mod_edges | out_mod_edges),
                "is_entry_point": entry_count > 0,
                "score": m_score,
                "tier": _classify_connectivity(m_score, m_in, entry_count > 0),
            },
        }
        modules.append(mod_info)
        modules_by_id[mod_id] = mod_info

    modules.sort(key=lambda m: (-m["connectivity"]["score"], m["raw_directory"]))

    return {
        "modules": modules,
        "modules_by_id": modules_by_id,
        "file_to_module": file_to_module,
        "file_connectivity": file_connectivity,
        "symbol_connectivity": symbol_connectivity,
        "file_symbols": file_symbols,
        "metric_note": METRIC_NOTE,
    }


def _build_application_graph(
    index: dict[str, Any],
    result: AnalysisResult,
    expanded_modules: set[str],
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    nodes: list[dict[str, Any]] = []
    edges: list[dict[str, Any]] = []

    dep_edges = result.dependency_graph.edges
    file_nodes = {n.id: n for n in result.dependency_graph.nodes if n.type == "file"}
    pkg_nodes = {n.id: n for n in result.dependency_graph.nodes if n.type == "package"}
    file_to_mod = index["file_to_module"]
    modules_by_id = index["modules_by_id"]

    # Track which entities are shown directly (expanded files vs collapsed module groups)
    expanded_files: set[str] = set()
    for mod in index["modules"]:
        if mod["id"] in expanded_modules:
            for fid in mod["files"]:
                expanded_files.add(fid)
                fnode = file_nodes[fid]
                fconn = index["file_connectivity"][fid]
                nodes.append({
                    "id": fid,
                    "label": fnode.label,
                    "type": "file",
                    "group_id": mod["id"],
                    "metadata": {
                        **fnode.metadata,
                        "file": fid,
                        "module_group": mod["name"],
                        "connectivity": fconn,
                    },
                })
        else:
            nodes.append({
                "id": mod["id"],
                "label": mod["name"],
                "type": "module_group",
                "metadata": {
                    "raw_directory": mod["raw_directory"],
                    "responsibility": mod["responsibility"],
                    "grouping_confidence": mod["grouping_confidence"],
                    "file_count": mod["file_count"],
                    "function_count": mod["function_count"],
                    "class_count": mod["class_count"],
                    "is_entry_point": mod["entry_points_count"] > 0,
                    "connectivity": mod["connectivity"],
                    "files": mod["files"],
                },
            })

    # Include top external packages (bounded for readability)
    pkg_usage: dict[str, int] = {}
    for e in dep_edges:
        if e.target in pkg_nodes:
            pkg_usage[e.target] = pkg_usage.get(e.target, 0) + 1

    top_pkgs = sorted(pkg_usage.keys(), key=lambda p: -pkg_usage[p])[:25]
    top_pkg_set = set(top_pkgs)
    for pid in top_pkgs:
        pnode = pkg_nodes[pid]
        nodes.append({
            "id": pid,
            "label": pnode.label,
            "type": "package",
            "metadata": {
                **pnode.metadata,
                "connectivity": {
                    "in_degree": pkg_usage[pid],
                    "out_degree": 0,
                    "score": pkg_usage[pid] * 2,
                    "tier": _classify_connectivity(pkg_usage[pid] * 2, pkg_usage[pid], False),
                },
            },
        })

    # Aggregate edges between visible entities
    edge_weights: dict[tuple[str, str, str], int] = {}
    for e in dep_edges:
        src = e.source if e.source in expanded_files else file_to_mod.get(e.source)
        if e.target in top_pkg_set:
            tgt = e.target
        elif e.target in expanded_files:
            tgt = e.target
        else:
            tgt = file_to_mod.get(e.target)

        if not src or not tgt or src == tgt:
            continue
        etype = "imports"
        key = (src, tgt, etype)
        edge_weights[key] = edge_weights.get(key, 0) + e.weight

    # Also aggregate cross-module function calls if no import edge exists
    kg_node_file = {
        n.id: n.metadata.get("file")
        for n in result.knowledge_graph.nodes
        if n.metadata.get("file")
    }
    for e in result.knowledge_graph.edges:
        if e.type != "calls":
            continue
        sf = kg_node_file.get(e.source)
        tf = kg_node_file.get(e.target)
        if not sf or not tf or sf == tf:
            continue
        src = sf if sf in expanded_files else file_to_mod.get(sf)
        tgt = tf if tf in expanded_files else file_to_mod.get(tf)
        if not src or not tgt or src == tgt:
            continue
        key = (src, tgt, "calls")
        edge_weights[key] = edge_weights.get(key, 0) + 1

    valid_ids = {n["id"] for n in nodes}
    for (src, tgt, etype), weight in sorted(edge_weights.items()):
        if src in valid_ids and tgt in valid_ids:
            edges.append({
                "source": src,
                "target": tgt,
                "type": etype,
                "weight": weight,
            })

    # Ensure expanded modules also remain linked if modules_by_id is referenced
    _ = modules_by_id
    return nodes, edges


def _build_module_graph(
    index: dict[str, Any],
    result: AnalysisResult,
    module_id: str,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], dict[str, Any] | None]:
    mod = index["modules_by_id"].get(module_id)
    if mod is None and index["modules"]:
        mod = index["modules"][0]
    if mod is None:
        return [], [], None

    mod_files = set(mod["files"])
    file_nodes = {n.id: n for n in result.dependency_graph.nodes if n.type == "file"}
    pkg_nodes = {n.id: n for n in result.dependency_graph.nodes if n.type == "package"}
    file_to_mod = index["file_to_module"]

    nodes: list[dict[str, Any]] = []
    neighbor_mods: set[str] = set()
    neighbor_pkgs: set[str] = set()
    edge_weights: dict[tuple[str, str, str], int] = {}

    for fid in mod["files"]:
        fnode = file_nodes[fid]
        nodes.append({
            "id": fid,
            "label": fnode.label,
            "type": "file",
            "metadata": {
                **fnode.metadata,
                "file": fid,
                "module_id": mod["id"],
                "module_name": mod["name"],
                "connectivity": index["file_connectivity"].get(fid, {}),
                "symbol_count": (
                    len(index["file_symbols"].get(fid, {}).get("functions", []))
                    + len(index["file_symbols"].get(fid, {}).get("classes", []))
                ),
            },
        })

    for e in result.dependency_graph.edges:
        s_in = e.source in mod_files
        t_in = e.target in mod_files
        if not (s_in or t_in):
            continue

        if s_in and t_in:
            key = (e.source, e.target, "imports")
            edge_weights[key] = edge_weights.get(key, 0) + e.weight
        elif s_in and e.target in pkg_nodes:
            neighbor_pkgs.add(e.target)
            key = (e.source, e.target, "imports")
            edge_weights[key] = edge_weights.get(key, 0) + e.weight
        elif s_in and e.target in file_to_mod:
            tmod = file_to_mod[e.target]
            neighbor_mods.add(tmod)
            key = (e.source, tmod, "imports")
            edge_weights[key] = edge_weights.get(key, 0) + e.weight
        elif t_in and e.source in file_to_mod:
            smod = file_to_mod[e.source]
            neighbor_mods.add(smod)
            key = (smod, e.target, "imports")
            edge_weights[key] = edge_weights.get(key, 0) + e.weight

    for nm_id in sorted(neighbor_mods):
        nm = index["modules_by_id"].get(nm_id)
        if nm:
            nodes.append({
                "id": nm_id,
                "label": nm["name"],
                "type": "module_group",
                "metadata": {
                    "external_bridge": True,
                    "raw_directory": nm["raw_directory"],
                    "file_count": nm["file_count"],
                    "connectivity": nm["connectivity"],
                },
            })

    for pid in sorted(neighbor_pkgs)[:15]:
        pnode = pkg_nodes[pid]
        nodes.append({
            "id": pid,
            "label": pnode.label,
            "type": "package",
            "metadata": {**pnode.metadata},
        })

    valid_ids = {n["id"] for n in nodes}
    edges = [
        {"source": s, "target": t, "type": et, "weight": w}
        for (s, t, et), w in sorted(edge_weights.items())
        if s in valid_ids and t in valid_ids
    ]
    return nodes, edges, mod


def _build_file_graph(
    index: dict[str, Any],
    result: AnalysisResult,
    file_id: str,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], str | None]:
    file_nodes = {n.id: n for n in result.dependency_graph.nodes if n.type == "file"}
    if file_id not in file_nodes:
        file_id = next(iter(file_nodes.keys()), None)
    if file_id is None:
        return [], [], None

    kg_map = {n.id: n for n in result.knowledge_graph.nodes}
    dep_map = {n.id: n for n in result.dependency_graph.nodes}

    keep_ids: set[str] = set()
    file_kg_id = f"file:{file_id}"
    if file_kg_id in kg_map:
        keep_ids.add(file_kg_id)

    for sym_group in ("classes", "functions", "variables"):
        for s in index["file_symbols"].get(file_id, {}).get(sym_group, []):
            keep_ids.add(s["id"])

    edges: list[dict[str, Any]] = []
    for edge in result.knowledge_graph.edges:
        if edge.source in keep_ids or edge.target in keep_ids:
            if edge.source in kg_map and edge.target in kg_map:
                keep_ids.add(edge.source)
                keep_ids.add(edge.target)
                edges.append({
                    "source": edge.source,
                    "target": edge.target,
                    "type": edge.type,
                    "weight": edge.weight,
                })

    nodes: list[dict[str, Any]] = []
    for nid in sorted(keep_ids):
        kn = kg_map.get(nid)
        if not kn:
            continue
        conn = index["symbol_connectivity"].get(nid)
        if kn.type == "file":
            f_path = kn.metadata.get("path") or nid.removeprefix("file:")
            conn = index["file_connectivity"].get(f_path)
        nodes.append({
            "id": kn.id,
            "label": kn.label,
            "type": kn.type,
            "metadata": {
                **kn.metadata,
                "connectivity": conn or {},
            },
        })

    # Include imported external packages / files from dependency graph
    for dedge in result.dependency_graph.edges:
        if dedge.source == file_id and dedge.target in dep_map:
            tnode = dep_map[dedge.target]
            target_id = dedge.target if tnode.type == "package" else f"file:{dedge.target}"
            if target_id not in keep_ids:
                keep_ids.add(target_id)
                nodes.append({
                    "id": target_id,
                    "label": tnode.label,
                    "type": tnode.type,
                    "metadata": {**tnode.metadata},
                })
            if file_kg_id in keep_ids:
                edges.append({
                    "source": file_kg_id,
                    "target": target_id,
                    "type": "imports",
                    "weight": dedge.weight,
                })

    return nodes, edges, file_id


def _build_function_graph(
    index: dict[str, Any],
    result: AnalysisResult,
    function_id: str,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], dict[str, Any] | None]:
    kg_map = {n.id: n for n in result.knowledge_graph.nodes}
    fn_node = kg_map.get(function_id)
    if fn_node is None or fn_node.type not in {"function", "class"}:
        fn_node = next((n for n in result.knowledge_graph.nodes if n.type == "function"), None)
    if fn_node is None:
        return [], [], None

    keep_ids: set[str] = {fn_node.id}
    edges: list[dict[str, Any]] = []
    for edge in result.knowledge_graph.edges:
        if edge.source == fn_node.id or edge.target == fn_node.id:
            if edge.source in kg_map and edge.target in kg_map:
                keep_ids.add(edge.source)
                keep_ids.add(edge.target)
                edges.append({
                    "source": edge.source,
                    "target": edge.target,
                    "type": edge.type,
                    "weight": edge.weight,
                })

    nodes = []
    for nid in sorted(keep_ids):
        kn = kg_map[nid]
        nodes.append({
            "id": kn.id,
            "label": kn.label,
            "type": kn.type,
            "metadata": {
                **kn.metadata,
                "is_focus": kn.id == fn_node.id,
                "connectivity": index["symbol_connectivity"].get(kn.id, {}),
            },
        })

    return nodes, edges, {
        "id": fn_node.id,
        "label": fn_node.label,
        "file": fn_node.metadata.get("file"),
        "line": fn_node.metadata.get("line"),
        "end_line": fn_node.metadata.get("end_line"),
    }


def _build_code_level_view(
    session_id: str,
    result: AnalysisResult,
    function_id: str | None,
    file_id: str | None,
) -> dict[str, Any]:
    """Reuse workflow_analyzer to extract statement-level CFG for the selected function or file."""
    bundle = workflow_store.get_workflows(session_id)
    sources = source_store.get_all_sources(session_id) or {}
    if bundle is None:
        bundle = analyze_workflows(sources, result)
        workflow_store.save_workflows(session_id, bundle)

    workflows = bundle.get("workflows_by_id") or {}

    # 1. Exact workflow match for function_id
    if function_id:
        for wf in workflows.values():
            if wf.get("file") == file_id and wf.get("entry_point") == function_id.split(".")[-1]:
                return {"workflow": wf, "source": "workflow", "analysis_note": WORKFLOW_NOTE}
        for wf in workflows.values():
            if any(f.get("fqn") == function_id for f in wf.get("involved_functions", [])):
                return {"workflow": wf, "source": "workflow", "analysis_note": WORKFLOW_NOTE}

    # 2. Direct single-function AST workflow if not an entry workflow
    if function_id and sources:
        table = _RepoSymbolTable(sources)
        fn_info = table.functions.get(function_id)
        if fn_info is not None:
            builder = _WorkflowBuilder("wf_focus", fn_info, table)
            built = builder.build()
            return {
                "workflow": {
                    "id": "wf_focus",
                    "name": fn_info.name,
                    "entry_point": fn_info.name,
                    "entry_kind": "function_focus",
                    "file": fn_info.file,
                    "line_start": fn_info.line_start,
                    "line_end": fn_info.line_end,
                    "language": "Python",
                    "module": fn_info.module,
                    "node_count": len(built["nodes"]),
                    "edge_count": len(built["edges"]),
                    "functions_involved": len(built["involved_functions"]),
                    "calls_count": built["calls_count"],
                    "has_branches": built["has_branches"],
                    "has_loops": built["has_loops"],
                    "has_exceptions": built["has_exceptions"],
                    "truncated": built["truncated"],
                    "description": fn_info.docstring or f"Statement-level flow for {fn_info.name}",
                    "nodes": built["nodes"],
                    "edges": built["edges"],
                    "data_flows": built["data_flows"],
                    "involved_functions": built["involved_functions"],
                    "analysis_note": WORKFLOW_NOTE,
                },
                "source": "ast_focus",
                "analysis_note": WORKFLOW_NOTE,
            }

    # 3. Fallback to any workflow in file_id or first available workflow
    if file_id:
        for wf in workflows.values():
            if wf.get("file") == file_id:
                return {"workflow": wf, "source": "file_workflow", "analysis_note": WORKFLOW_NOTE}

    first_wf = next(iter(workflows.values()), None)
    return {
        "workflow": first_wf,
        "source": "fallback" if first_wf else "none",
        "analysis_note": WORKFLOW_NOTE,
    }


def get_abstraction_view(
    session_id: str,
    result: AnalysisResult,
    index: dict[str, Any],
    *,
    level: str = "application",
    module_id: str | None = None,
    file_id: str | None = None,
    function_id: str | None = None,
    expand: list[str] | None = None,
) -> dict[str, Any]:
    """Produce a simplified abstraction view + breadcrumbs for any of the 5 levels."""
    valid_levels = ("application", "module", "file", "function", "code")
    if level not in valid_levels:
        level = "application"

    expanded_set = set(expand or [])
    breadcrumbs: list[dict[str, Any]] = [{"level": "application", "label": "Application", "id": None}]

    if level == "application":
        nodes, edges = _build_application_graph(index, result, expanded_set)
        return {
            "level": "application",
            "breadcrumbs": breadcrumbs,
            "scope": {"module_id": None, "file_id": None, "function_id": None},
            "graph": {"nodes": nodes, "edges": edges},
            "modules": index["modules"],
            "metric_note": METRIC_NOTE,
        }

    # Resolve module context
    resolved_mod_id = module_id
    if not resolved_mod_id and file_id:
        resolved_mod_id = index["file_to_module"].get(file_id)
    if not resolved_mod_id and function_id:
        kg_node = next((n for n in result.knowledge_graph.nodes if n.id == function_id), None)
        if kg_node and kg_node.metadata.get("file"):
            resolved_mod_id = index["file_to_module"].get(kg_node.metadata["file"])

    mod_nodes, mod_edges, resolved_mod = _build_module_graph(
        index, result, resolved_mod_id or ""
    )
    if resolved_mod:
        breadcrumbs.append({
            "level": "module",
            "label": resolved_mod["name"],
            "id": resolved_mod["id"],
        })

    if level == "module":
        return {
            "level": "module",
            "breadcrumbs": breadcrumbs,
            "scope": {
                "module_id": resolved_mod["id"] if resolved_mod else None,
                "module": resolved_mod,
                "file_id": None,
                "function_id": None,
            },
            "graph": {"nodes": mod_nodes, "edges": mod_edges},
            "modules": index["modules"],
            "metric_note": METRIC_NOTE,
        }

    # Resolve file context
    resolved_file = file_id
    if not resolved_file and function_id:
        kg_node = next((n for n in result.knowledge_graph.nodes if n.id == function_id), None)
        if kg_node:
            resolved_file = kg_node.metadata.get("file")
    if not resolved_file and resolved_mod and resolved_mod["files"]:
        resolved_file = resolved_mod["files"][0]

    file_nodes, file_edges, actual_file = _build_file_graph(index, result, resolved_file or "")
    if actual_file:
        # Ensure module breadcrumb reflects actual_file's module
        actual_mod = index["modules_by_id"].get(index["file_to_module"].get(actual_file, ""))
        if actual_mod and len(breadcrumbs) == 1:
            breadcrumbs.append({"level": "module", "label": actual_mod["name"], "id": actual_mod["id"]})
        breadcrumbs.append({
            "level": "file",
            "label": PurePosixPath(actual_file).name,
            "id": actual_file,
        })

    if level == "file":
        return {
            "level": "file",
            "breadcrumbs": breadcrumbs,
            "scope": {
                "module_id": index["file_to_module"].get(actual_file or ""),
                "file_id": actual_file,
                "file_symbols": index["file_symbols"].get(actual_file or "", {}),
                "connectivity": index["file_connectivity"].get(actual_file or "", {}),
                "function_id": None,
            },
            "graph": {"nodes": file_nodes, "edges": file_edges},
            "modules": index["modules"],
            "metric_note": METRIC_NOTE,
        }

    # Resolve function context
    resolved_fn_id = function_id
    if not resolved_fn_id and actual_file:
        fns = index["file_symbols"].get(actual_file, {}).get("functions", [])
        if fns:
            resolved_fn_id = fns[0]["id"]

    fn_nodes, fn_edges, fn_meta = _build_function_graph(index, result, resolved_fn_id or "")
    if fn_meta:
        if fn_meta.get("file") and all(b["level"] != "file" for b in breadcrumbs):
            fmod = index["modules_by_id"].get(index["file_to_module"].get(fn_meta["file"], ""))
            if fmod and len(breadcrumbs) == 1:
                breadcrumbs.append({"level": "module", "label": fmod["name"], "id": fmod["id"]})
            breadcrumbs.append({
                "level": "file",
                "label": PurePosixPath(fn_meta["file"]).name,
                "id": fn_meta["file"],
            })
        breadcrumbs.append({
            "level": "function",
            "label": f"{fn_meta['label']}()",
            "id": fn_meta["id"],
        })

    if level == "function":
        return {
            "level": "function",
            "breadcrumbs": breadcrumbs,
            "scope": {
                "module_id": index["file_to_module"].get((fn_meta or {}).get("file") or actual_file or ""),
                "file_id": (fn_meta or {}).get("file") or actual_file,
                "function_id": fn_meta["id"] if fn_meta else None,
                "function": fn_meta,
            },
            "graph": {"nodes": fn_nodes, "edges": fn_edges},
            "modules": index["modules"],
            "metric_note": METRIC_NOTE,
        }

    # Level 5: Code-level overview
    breadcrumbs.append({"level": "code", "label": "Code Statements", "id": (fn_meta or {}).get("id") or actual_file})
    code_payload = _build_code_level_view(
        session_id,
        result,
        (fn_meta or {}).get("id") or resolved_fn_id,
        (fn_meta or {}).get("file") or actual_file,
    )
    return {
        "level": "code",
        "breadcrumbs": breadcrumbs,
        "scope": {
            "module_id": index["file_to_module"].get((fn_meta or {}).get("file") or actual_file or ""),
            "file_id": (fn_meta or {}).get("file") or actual_file,
            "function_id": (fn_meta or {}).get("id"),
            "function": fn_meta,
        },
        "graph": {"nodes": fn_nodes, "edges": fn_edges},
        "workflow": code_payload["workflow"],
        "code_source": code_payload["source"],
        "analysis_note": code_payload["analysis_note"],
        "modules": index["modules"],
        "metric_note": METRIC_NOTE,
    }
