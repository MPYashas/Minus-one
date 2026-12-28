from pathlib import PurePosixPath
from typing import Any

from app.models.schemas import (
    Edge,
    Graph,
    MAX_GRAPH_EDGES,
    MAX_GRAPH_NODES,
    Node,
)


LAYER_KEYWORDS = {
    "API": ["api", "routes", "routers", "endpoints", "views", "controllers", "handlers"],
    "Business Logic": ["services", "logic", "core", "domain", "use_cases", "usecases"],
    "Data": ["models", "schemas", "entities", "database", "db", "migrations", "orm"],
    "Utility": ["utils", "helpers", "lib", "common", "shared", "tools"],
    "Config": ["config", "settings", "conf", "env"],
    "Tests": ["tests", "test", "spec", "specs", "__tests__"],
    "UI": ["components", "pages", "views", "templates", "layouts", "screens"],
}


def classify_layer(path: str) -> str:
    parts = set(PurePosixPath(path).parts)
    for layer, keywords in LAYER_KEYWORDS.items():
        if parts.intersection(keywords):
            return layer
    return "Core"


def _compact_edge_meta(
    resolution_tier: str,
    confidence: str,
    evidence_file: str | None = None,
    evidence_line: int | None = None,
    via: str | None = None,
) -> dict[str, Any]:
    meta: dict[str, Any] = {
        "resolution_tier": resolution_tier,
        "confidence": confidence,
    }
    if evidence_file:
        meta["evidence_file"] = evidence_file
    if isinstance(evidence_line, int) and evidence_line > 0:
        meta["evidence_line"] = evidence_line
    if via:
        meta["via"] = via[:160]
    return meta


def build_graphs(
    file_infos: list[dict],
    project_metadata: dict | None = None,
) -> tuple[Graph, Graph, Graph]:
    arch_graph = _build_architecture_map(file_infos, project_metadata)
    dep_graph = _build_dependency_graph(file_infos, project_metadata)
    imported_files_by_source: dict[str, set[str]] = {}
    for edge in dep_graph.edges:
        if edge.type == "imports" and not edge.target.startswith("pkg:"):
            imported_files_by_source.setdefault(edge.source, set()).add(edge.target)
    knowledge_graph = _build_knowledge_graph(
        file_infos,
        imported_files_by_source,
        project_metadata,
    )
    return (arch_graph, dep_graph, knowledge_graph)


_JS_LIKE_LANGS = frozenset({"javascript", "jsx", "typescript", "tsx"})
_JS_RESOLVE_EXTS = (".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs")


def _resolve_js_import_to_file(
    source_file: str,
    specifier: str,
    file_set: set[str],
) -> str | None:
    """Resolve a relative JS/JSX/TS/TSX import specifier within the repository root."""
    raw = (specifier or "").strip().replace("\\", "/")
    if not raw.startswith(("./", "../")):
        return None

    src_parts = PurePosixPath(source_file).parent.parts
    if src_parts == (".",):
        src_parts = ()

    stack: list[str] = list(src_parts)
    for part in PurePosixPath(raw).parts:
        if part in ("", "."):
            continue
        if part == "..":
            if not stack:
                # Never resolve outside repository root
                return None
            stack.pop()
        else:
            stack.append(part)

    if not stack:
        return None
    norm = "/".join(stack)

    # 1. Exact path match
    if norm in file_set:
        return norm

    # 2. TypeScript ESM-style `.js` / `.jsx` specifier pointing to `.ts` / `.tsx`
    for src_ext, ts_alts in ((".js", (".ts", ".tsx")), (".jsx", (".tsx", ".ts")), (".mjs", (".mts", ".ts")), (".cjs", (".cts", ".ts"))):
        if norm.endswith(src_ext):
            stem = norm[: -len(src_ext)]
            for alt in ts_alts:
                cand = f"{stem}{alt}"
                if cand in file_set:
                    return cand

    # 3. Extensionless file import
    for ext in _JS_RESOLVE_EXTS:
        cand = f"{norm}{ext}"
        if cand in file_set:
            return cand

    # 4. Directory import with index file
    for ext in _JS_RESOLVE_EXTS:
        cand = f"{norm}/index{ext}"
        if cand in file_set:
            return cand

    return None


def _go_module_prefixes(project_metadata: dict | None) -> list[tuple[str, str]]:
    if not project_metadata:
        return []
    out: list[tuple[str, str]] = []
    for gm in project_metadata.get("go_modules") or []:
        mod = (gm.get("module") or "").strip().rstrip("/")
        mod_dir = (gm.get("dir") or "").strip("/")
        if mod:
            out.append((mod, mod_dir))
    out.sort(key=lambda item: -len(item[0]))
    return out


def _resolve_go_import_to_files(
    module: str,
    go_prefixes: list[tuple[str, str]],
    dir_to_go_files: dict[str, list[str]],
) -> list[str]:
    clean = module.strip().rstrip("/")
    for mod_prefix, mod_dir in go_prefixes:
        if clean == mod_prefix or clean.startswith(mod_prefix + "/"):
            suffix = clean[len(mod_prefix) :].lstrip("/")
            rel_dir = f"{mod_dir}/{suffix}".strip("/") if mod_dir else suffix
            return list(dir_to_go_files.get(rel_dir, []))
    return []


def _resolve_rust_mod_to_file(source_file: str, mod_name: str, file_set: set[str]) -> str | None:
    src_path = PurePosixPath(source_file)
    parent = src_path.parent
    parent_str = "" if str(parent) == "." else str(parent)
    stem = src_path.stem
    candidates: list[str] = []
    # Sibling file/folder
    prefix = f"{parent_str}/" if parent_str else ""
    candidates.append(f"{prefix}{mod_name}.rs")
    candidates.append(f"{prefix}{mod_name}/mod.rs")
    # Submodule under stem/ when not in lib.rs/main.rs/mod.rs
    if stem not in ("lib", "main", "mod"):
        candidates.append(f"{prefix}{stem}/{mod_name}.rs")
        candidates.append(f"{prefix}{stem}/{mod_name}/mod.rs")
    for cand in candidates:
        if cand in file_set:
            return cand
    return None


def _resolve_rust_use_to_files(source_file: str, use_path: str, file_set: set[str]) -> list[str]:
    """Resolve `crate::`, `self::`, and `super::` Rust `use` paths (including simple `{a, b}` groups)."""
    raw = use_path.split(" as ", 1)[0].strip()
    if not raw:
        return []

    expanded_paths: list[str] = []
    if "{" in raw and "}" in raw:
        prefix, rest_part = raw.split("{", 1)
        inner = rest_part.rsplit("}", 1)[0]
        prefix = prefix.strip().rstrip("::")
        for item in inner.split(","):
            leaf = item.split(" as ", 1)[0].strip()
            if not leaf or leaf == "self":
                if prefix:
                    expanded_paths.append(prefix)
            elif leaf != "*":
                expanded_paths.append(f"{prefix}::{leaf}" if prefix else leaf)
    else:
        expanded_paths.append(raw)

    src_dir = PurePosixPath(source_file).parent
    src_dir_str = "" if str(src_dir) == "." else str(src_dir)
    resolved: list[str] = []
    seen: set[str] = set()

    for path_expr in expanded_paths[:16]:
        clean = path_expr.strip().rstrip("::")
        parts = [p for p in clean.split("::") if p and p != "*"]
        if not parts:
            continue

        roots: list[str] = []
        rest: list[str] = []
        if parts[0] == "crate":
            rest = parts[1:]
            if "src/" in source_file:
                roots.append(source_file.split("src/", 1)[0] + "src")
            roots.extend([src_dir_str, ""])
        elif parts[0] == "self":
            rest = parts[1:]
            roots = [src_dir_str]
        elif parts[0] == "super":
            cur = src_dir
            idx = 0
            while idx < len(parts) and parts[idx] == "super":
                cur = cur.parent
                idx += 1
            cur_str = "" if str(cur) == "." else str(cur)
            roots = [cur_str]
            rest = parts[idx:]
        else:
            continue

        found: str | None = None
        for root in roots:
            for length in range(len(rest), 0, -1):
                sub = "/".join(rest[:length])
                base = f"{root}/{sub}" if root else sub
                for cand in (f"{base}.rs", f"{base}/mod.rs"):
                    if cand in file_set:
                        found = cand
                        break
                if found:
                    break
            if found:
                break
        if found and found not in seen:
            seen.add(found)
            resolved.append(found)
    return resolved


def _resolve_csproj_dir_edges(
    project_metadata: dict | None,
    nodes_map: dict[str, Node],
) -> list[tuple[str, str]]:
    """Resolve `.csproj` `ProjectReference` links between repository directories."""
    if not project_metadata:
        return []
    edges: list[tuple[str, str]] = []
    for proj in project_metadata.get("csharp_projects") or []:
        src_dir = (proj.get("dir") or "").strip("/") or "."
        if src_dir not in nodes_map:
            continue
        base_parts = () if src_dir == "." else PurePosixPath(src_dir).parts
        for ref in proj.get("project_references") or []:
            norm = ref.replace("\\", "/")
            # Collapse relative `../Other/Other.csproj` safely
            stack = list(base_parts)
            valid = True
            for part in PurePosixPath(norm).parent.parts:
                if part in ("", "."):
                    continue
                if part == "..":
                    if not stack:
                        valid = False
                        break
                    stack.pop()
                else:
                    stack.append(part)
            if not valid:
                continue
            target_dir = "/".join(stack) if stack else "."
            if target_dir != src_dir and target_dir in nodes_map:
                edges.append((src_dir, target_dir))
    return edges


def _build_cobol_lookup(file_infos: list[dict]) -> dict[str, Any]:
    by_name: dict[str, str] = {}
    by_stem: dict[str, list[str]] = {}
    by_prog: dict[str, str] = {}
    for info in file_infos:
        if info.get("language_id") != "cobol":
            continue
        rel = info["file"]
        p = PurePosixPath(rel)
        by_name.setdefault(p.name.upper(), rel)
        by_stem.setdefault(p.stem.upper(), []).append(rel)
        if info.get("module"):
            by_prog.setdefault(str(info["module"]).upper(), rel)
        for cls in info.get("classes", []):
            if cls.get("name"):
                by_prog.setdefault(str(cls["name"]).upper(), rel)
    return {"by_name": by_name, "by_stem": by_stem, "by_prog": by_prog}


def _resolve_cobol_import_to_file(
    imported: dict[str, Any],
    cobol_lookup: dict[str, Any],
) -> str | None:
    target = str(imported.get("module") or "").strip().upper()
    if not target:
        return None
    kind = imported.get("kind")
    by_name = cobol_lookup["by_name"]
    by_stem = cobol_lookup["by_stem"]
    by_prog = cobol_lookup["by_prog"]

    if kind == "copybook":
        if target in by_name:
            return by_name[target]
        for ext in (".CPY", ".CBL", ".COB", ".PCO", ".COBOL"):
            if f"{target}{ext}" in by_name:
                return by_name[f"{target}{ext}"]
        candidates = by_stem.get(target, [])
        return candidates[0] if candidates else None

    if kind == "call":
        if imported.get("is_dynamic"):
            return by_prog.get(target)
        if target in by_prog:
            return by_prog[target]
        if target in by_name:
            return by_name[target]
        for ext in (".CBL", ".COB", ".PCO", ".COBOL", ".CPY"):
            if f"{target}{ext}" in by_name:
                return by_name[f"{target}{ext}"]
        candidates = by_stem.get(target, [])
        return candidates[0] if candidates else None

    return None


def _build_fortran_lookup(file_infos: list[dict]) -> dict[str, Any]:
    by_name: dict[str, str] = {}
    by_stem: dict[str, list[str]] = {}
    by_mod: dict[str, str] = {}
    by_path_ci: dict[str, str] = {}
    for info in file_infos:
        if info.get("language_id") != "fortran":
            continue
        rel = info["file"]
        p = PurePosixPath(rel)
        by_path_ci[rel.upper()] = rel
        by_name.setdefault(p.name.upper(), rel)
        by_stem.setdefault(p.stem.upper(), []).append(rel)
        if info.get("module"):
            by_mod.setdefault(str(info["module"]).upper(), rel)
        for cls in info.get("classes", []):
            if cls.get("name") and cls.get("kind") in ("module", "submodule", "program", "block_data"):
                by_mod.setdefault(str(cls["name"]).upper(), rel)
    return {"by_name": by_name, "by_stem": by_stem, "by_mod": by_mod, "by_path_ci": by_path_ci}


def _resolve_fortran_import_to_file(
    imported: dict[str, Any],
    source_file: str,
    fortran_lookup: dict[str, Any],
) -> str | None:
    target = str(imported.get("module") or "").strip().replace("\\", "/")
    if not target:
        return None
    norm = target.upper()
    kind = imported.get("kind")
    if kind == "use":
        if norm in fortran_lookup["by_mod"]:
            return fortran_lookup["by_mod"][norm]
        candidates = fortran_lookup["by_stem"].get(norm, [])
        return candidates[0] if candidates else None
    if kind == "include":
        src_parent = PurePosixPath(source_file).parent
        rel_candidate = (src_parent / target).as_posix().upper() if str(src_parent) != "." else norm
        if rel_candidate in fortran_lookup["by_path_ci"]:
            return fortran_lookup["by_path_ci"][rel_candidate]
        if norm in fortran_lookup["by_path_ci"]:
            return fortran_lookup["by_path_ci"][norm]
        base = PurePosixPath(target).name.upper()
        if base in fortran_lookup["by_name"]:
            return fortran_lookup["by_name"][base]
        stem = PurePosixPath(target).stem.upper()
        candidates = fortran_lookup["by_stem"].get(stem, [])
        return candidates[0] if candidates else None
    return None


def _build_architecture_map(
    file_infos: list[dict],
    project_metadata: dict | None = None,
) -> Graph:
    cobol_lookup = _build_cobol_lookup(file_infos)
    fortran_lookup = _build_fortran_lookup(file_infos)
    nodes_map: dict[str, Node] = {}
    edges_set: set[tuple[str, str]] = set()

    for info in file_infos:
        path = PurePosixPath(info["file"])
        for index in range(len(path.parts) - 1):
            directory = str(PurePosixPath(*path.parts[: index + 1]))
            if directory in nodes_map:
                nodes_map[directory].metadata["file_count"] += 1
            elif len(nodes_map) < MAX_GRAPH_NODES:
                nodes_map[directory] = Node(
                    id=directory,
                    label=path.parts[index][:512],
                    type="directory",
                    metadata={
                        "layer": classify_layer(directory),
                        "file_count": 1,
                    },
                )

        if len(path.parts) == 1:
            if "." not in nodes_map and len(nodes_map) < MAX_GRAPH_NODES:
                nodes_map["."] = Node(
                    id=".",
                    label="root",
                    type="directory",
                    metadata={"layer": "Core", "file_count": 0},
                )
            if "." in nodes_map:
                nodes_map["."].metadata["file_count"] += 1

    file_to_dir = {}
    module_to_dir = {}
    package_to_dirs: dict[str, set[str]] = {}
    file_set: set[str] = set()
    basename_to_files: dict[str, list[str]] = {}
    dir_to_go_files: dict[str, list[str]] = {}
    go_prefixes = _go_module_prefixes(project_metadata)
    cobol_lookup = _build_cobol_lookup(file_infos)
    fortran_lookup = _build_fortran_lookup(file_infos)
    for info in file_infos:
        rel = info["file"]
        path = PurePosixPath(rel)
        directory = str(path.parent) if len(path.parts) > 1 else "."
        file_to_dir[rel] = directory
        file_set.add(rel)
        basename_to_files.setdefault(path.name, []).append(rel)
        if info.get("language_id") == "go":
            go_dir = "" if directory == "." else directory
            dir_to_go_files.setdefault(go_dir, []).append(rel)
        module_to_dir[info["module"]] = directory
        for cls in info.get("classes", []):
            if cls.get("fqn"):
                module_to_dir.setdefault(cls["fqn"], directory)
        pkg = info.get("package")
        if pkg:
            package_to_dirs.setdefault(pkg, set()).add(directory)

    for info in file_infos:
        source_file = info["file"]
        source_dir = file_to_dir.get(source_file, ".")
        if source_dir not in nodes_map:
            continue
        for imported in info["imports"]:
            mod = imported["module"]
            itype = imported.get("type")
            target_dirs: list[str] = []
            if info.get("language_id") == "cobol" and imported.get("kind") in ("copybook", "call"):
                cf = _resolve_cobol_import_to_file(imported, cobol_lookup)
                if cf and cf in file_to_dir:
                    target_dirs.append(file_to_dir[cf])
            elif info.get("language_id") == "fortran" and imported.get("kind") in ("use", "include"):
                ff = _resolve_fortran_import_to_file(imported, source_file, fortran_lookup)
                if ff and ff in file_to_dir:
                    target_dirs.append(file_to_dir[ff])
            elif itype == "include":
                inc_file = _resolve_include_to_file(
                    source_file, mod, imported.get("include_kind"), file_set, basename_to_files
                )
                if inc_file and inc_file in file_to_dir:
                    target_dirs.append(file_to_dir[inc_file])
            elif itype == "go_import":
                for gf in _resolve_go_import_to_files(mod, go_prefixes, dir_to_go_files):
                    if gf in file_to_dir:
                        target_dirs.append(file_to_dir[gf])
            elif itype == "rust_mod":
                rm = _resolve_rust_mod_to_file(source_file, mod, file_set)
                if rm and rm in file_to_dir:
                    target_dirs.append(file_to_dir[rm])
            elif itype == "rust_use":
                for ru in _resolve_rust_use_to_files(source_file, mod, file_set):
                    if ru in file_to_dir:
                        target_dirs.append(file_to_dir[ru])
            elif info.get("language_id") in _JS_LIKE_LANGS and mod.startswith(("./", "../")):
                jf = _resolve_js_import_to_file(source_file, mod, file_set)
                if jf and jf in file_set and jf in file_to_dir:
                    target_dirs.append(file_to_dir[jf])
            elif imported.get("wildcard") and mod in package_to_dirs:
                target_dirs.extend(sorted(package_to_dirs[mod]))
            else:
                td = _resolve_import_to_dir(mod, module_to_dir)
                if td:
                    target_dirs.append(td)
            for target_dir in target_dirs:
                if (
                    target_dir != source_dir
                    and target_dir in nodes_map
                    and len(edges_set) < MAX_GRAPH_EDGES
                ):
                    edges_set.add((source_dir, target_dir))

        if info.get("is_entry_point"):
            nodes_map[source_dir].metadata["has_entry_point"] = True

    for src_dir, target_dir in _resolve_csproj_dir_edges(project_metadata, nodes_map):
        if len(edges_set) < MAX_GRAPH_EDGES:
            edges_set.add((src_dir, target_dir))

    edges = [
        Edge(source=source, target=target, type="depends_on")
        for source, target in edges_set
    ]
    return Graph(nodes=list(nodes_map.values()), edges=edges)


def _build_dependency_graph(
    file_infos: list[dict],
    project_metadata: dict | None = None,
) -> Graph:
    nodes_map: dict[str, Node] = {}
    edges_map: dict[tuple[str, str], int] = {}
    edge_meta_map: dict[tuple[str, str], dict[str, Any]] = {}
    external_packages: set[str] = set()
    module_to_file = {}
    package_to_files: dict[str, list[str]] = {}
    file_set: set[str] = set()
    basename_to_files: dict[str, list[str]] = {}
    dir_to_go_files: dict[str, list[str]] = {}
    go_prefixes = _go_module_prefixes(project_metadata)
    cobol_lookup = _build_cobol_lookup(file_infos)
    fortran_lookup = _build_fortran_lookup(file_infos)

    for info in file_infos:
        if len(nodes_map) >= MAX_GRAPH_NODES:
            break
        rel = info["file"]
        file_set.add(rel)
        basename_to_files.setdefault(PurePosixPath(rel).name, []).append(rel)
        if info.get("language_id") == "go":
            parent = PurePosixPath(rel).parent
            go_dir = "" if str(parent) == "." else str(parent)
            dir_to_go_files.setdefault(go_dir, []).append(rel)
        module_to_file[info["module"]] = rel
        for cls in info.get("classes", []):
            if cls.get("fqn"):
                module_to_file.setdefault(cls["fqn"], rel)
        pkg = info.get("package")
        if pkg:
            package_to_files.setdefault(pkg, []).append(rel)
        nodes_map[rel] = Node(
            id=rel,
            label=PurePosixPath(rel).name[:512],
            type="file",
            metadata={
                "layer": classify_layer(rel),
                "is_entry_point": info.get("is_entry_point", False),
                "module": info["module"][:1024],
                "language": info.get("language"),
            },
        )

    for info in file_infos:
        source_file = info["file"]
        if source_file not in nodes_map:
            continue
        for imported in info["imports"]:
            module = imported["module"]
            itype = imported.get("type")
            target_files: list[str] = []
            dep_tier = "explicit_import"
            dep_conf = "verified"
            if info.get("language_id") == "cobol" and imported.get("kind") in ("copybook", "call"):
                cf = _resolve_cobol_import_to_file(imported, cobol_lookup)
                if cf:
                    target_files.append(cf)
                    dep_tier = f"cobol_{imported.get('kind')}"
                    dep_conf = "approximate"
            elif info.get("language_id") == "fortran" and imported.get("kind") in ("use", "include"):
                ff = _resolve_fortran_import_to_file(imported, source_file, fortran_lookup)
                if ff:
                    target_files.append(ff)
                    dep_tier = f"fortran_{imported.get('kind')}"
                    dep_conf = "approximate"
            elif itype == "include":
                inc_file = _resolve_include_to_file(
                    source_file, module, imported.get("include_kind"), file_set, basename_to_files
                )
                if inc_file:
                    target_files.append(inc_file)
                    dep_tier = "include"
            elif itype == "go_import":
                target_files.extend(_resolve_go_import_to_files(module, go_prefixes, dir_to_go_files))
                dep_tier = "go_import"
            elif itype == "rust_mod":
                rm = _resolve_rust_mod_to_file(source_file, module, file_set)
                if rm:
                    target_files.append(rm)
                    dep_tier = "rust_mod"
            elif itype == "rust_use":
                target_files.extend(_resolve_rust_use_to_files(source_file, module, file_set))
                dep_tier = "rust_use"
            elif info.get("language_id") in _JS_LIKE_LANGS and module.startswith(("./", "../")):
                jf = _resolve_js_import_to_file(source_file, module, file_set)
                if jf:
                    target_files.append(jf)
                    dep_tier = "relative_import"
            elif imported.get("wildcard") and module in package_to_files:
                target_files.extend(package_to_files[module])
                dep_tier = "wildcard_package"
                dep_conf = "inferred"
            else:
                tf = _resolve_import_to_file(module, module_to_file)
                if tf:
                    target_files.append(tf)
                    dep_tier = "wildcard_package" if imported.get("wildcard") else "explicit_import"
                    dep_conf = "inferred" if imported.get("wildcard") else "verified"
                elif itype == "static_import" and "." in module:
                    tf = _resolve_import_to_file(module.rsplit(".", 1)[0], module_to_file)
                    if tf:
                        target_files.append(tf)
                        dep_tier = "static_import"

            if target_files:
                for tf in target_files:
                    if tf != source_file:
                        edge_key = (source_file, tf)
                        if edge_key in edges_map:
                            edges_map[edge_key] += 1
                        elif len(edges_map) < MAX_GRAPH_EDGES:
                            edges_map[edge_key] = 1
                            edge_meta_map[edge_key] = _compact_edge_meta(
                                dep_tier,
                                dep_conf,
                                evidence_file=source_file,
                                evidence_line=imported.get("line"),
                                via=f"{itype or 'import'}:{module[:128]}",
                            )
                continue

            if itype == "include":
                # Keep full header name for C/C++ includes (e.g. `stdio.h`, `sys/types.h`, `vector`)
                package = module[:256]
            elif itype == "go_import":
                # Keep full import path for Go packages (e.g. `fmt`, `net/http`, `github.com/gin-gonic/gin`)
                package = module[:256]
            elif itype == "rust_use":
                crate_root = module.split("::", 1)[0].split("{", 1)[0].strip()
                if crate_root in ("crate", "self", "super", ""):
                    continue
                package = crate_root[:256]
            elif itype == "rust_mod":
                continue
            else:
                package = module.split(".")[0].split("/")[0][:256]
            if not package or package.startswith("."):
                continue
            if len(external_packages) >= MAX_GRAPH_NODES:
                continue
            external_packages.add(package)
            edge_key = (source_file, f"pkg:{package}")

            if edge_key in edges_map:
                edges_map[edge_key] += 1
            elif len(edges_map) < MAX_GRAPH_EDGES:
                edges_map[edge_key] = 1
                edge_meta_map[edge_key] = _compact_edge_meta(
                    "external_package",
                    "verified",
                    evidence_file=source_file,
                    evidence_line=imported.get("line"),
                    via=f"{itype or 'import'}:{package}",
                )

    for package in sorted(external_packages):
        package_id = f"pkg:{package}"
        if len(nodes_map) >= MAX_GRAPH_NODES:
            break
        if package_id not in nodes_map:
            nodes_map[package_id] = Node(
                id=package_id,
                label=package,
                type="package",
                metadata={"external": True},
            )

    edges = [
        Edge(
            source=source,
            target=target,
            type="imports",
            weight=weight,
            metadata=edge_meta_map.get((source, target), {}),
        )
        for (source, target), weight in edges_map.items()
        if source in nodes_map and target in nodes_map
    ]
    return Graph(nodes=list(nodes_map.values()), edges=edges)


def _extract_rust_use_items(use_path: str) -> list[tuple[str, str | None, bool]]:
    """Expand a Rust `use` expression into `(path_expr, alias, is_wildcard)` tuples."""
    raw = use_path.strip()
    if not raw:
        return []
    out: list[tuple[str, str | None, bool]] = []
    if "{" in raw and "}" in raw:
        prefix, rest_part = raw.split("{", 1)
        inner = rest_part.rsplit("}", 1)[0]
        prefix = prefix.strip().rstrip("::")
        for item in inner.split(","):
            part = item.strip()
            if not part:
                continue
            path_part, alias = (p.strip() for p in part.split(" as ", 1)) if " as " in part else (part, None)
            if path_part == "self":
                if prefix:
                    out.append((prefix, alias, False))
            elif path_part == "*":
                if prefix:
                    out.append((f"{prefix}::*", None, True))
            else:
                full = f"{prefix}::{path_part}" if prefix else path_part
                out.append((full, alias, False))
        return out

    path_part, alias = (p.strip() for p in raw.split(" as ", 1)) if " as " in raw else (raw, None)
    is_wild = path_part.endswith("::*") or path_part == "*"
    out.append((path_part, None if is_wild else alias, is_wild))
    return out


def _build_knowledge_graph(
    file_infos: list[dict],
    imported_files_by_source: dict[str, set[str]] | None = None,
    project_metadata: dict | None = None,
) -> Graph:
    nodes_map: dict[str, Node] = {}
    edge_keys: set[tuple[str, str, str]] = set()
    all_symbols: dict[str, list[str]] = {}
    local_symbols: dict[tuple[str, str], list[str]] = {}
    method_owner_symbols: dict[str, list[str]] = {}
    file_import_bindings: dict[tuple[str, str], list[tuple[str, str]]] = {}
    file_namespace_bindings: dict[tuple[str, str], list[str]] = {}
    wildcard_import_files: dict[str, set[str]] = {}
    same_package_files: dict[str, set[str]] = {}
    binding_evidence: dict[tuple[str, str], tuple[str, int | None]] = {}
    c_cpp_impl_targets: dict[str, set[str]] = {}
    imported_files_map = imported_files_by_source or {}

    def _add_candidate(mapping: dict[Any, list[str]], key: Any, fqn: str) -> None:
        bucket = mapping.setdefault(key, [])
        if fqn not in bucket:
            bucket.append(fqn)

    def _add_import_binding(
        src_file: str,
        local_name: str,
        tgt_file: str,
        imp_name: str,
        via: str | None = None,
        line: int | None = None,
    ) -> None:
        bucket = file_import_bindings.setdefault((src_file, local_name), [])
        entry = (tgt_file, imp_name)
        if entry not in bucket:
            bucket.append(entry)
        if via and (src_file, local_name) not in binding_evidence:
            binding_evidence[(src_file, local_name)] = (via, line)

    def _add_namespace_binding(
        src_file: str,
        ns_name: str,
        tgt_files: list[str],
        via: str | None = None,
        line: int | None = None,
    ) -> None:
        if not ns_name or not tgt_files:
            return
        bucket = file_namespace_bindings.setdefault((src_file, ns_name), [])
        for tf in tgt_files:
            if tf not in bucket:
                bucket.append(tf)
        if via and (src_file, ns_name) not in binding_evidence:
            binding_evidence[(src_file, ns_name)] = (via, line)

    file_set_kg = {info["file"] for info in file_infos}
    file_lang_map = {info["file"]: info.get("language_id") for info in file_infos}
    py_module_to_file = {
        info["module"]: info["file"]
        for info in file_infos
        if info.get("language_id") == "python" and info.get("module")
    }
    go_prefixes = _go_module_prefixes(project_metadata)
    dir_to_go_files: dict[str, list[str]] = {}
    go_file_meta: dict[str, tuple[str, str | None]] = {}
    for info in file_infos:
        if info.get("language_id") == "go":
            rel = info["file"]
            p = PurePosixPath(rel)
            go_dir = "" if len(p.parts) <= 1 else str(p.parent)
            dir_to_go_files.setdefault(go_dir, []).append(rel)
            go_file_meta[rel] = (go_dir, info.get("go_package"))

    for src_f, (go_dir, src_pkg) in go_file_meta.items():
        peers = {
            peer for peer in dir_to_go_files.get(go_dir, [])
            if peer != src_f and (not src_pkg or go_file_meta[peer][1] == src_pkg)
        }
        if peers:
            same_package_files[src_f] = peers

    # Java package & class FQN lookups
    java_pkg_to_files: dict[str, list[str]] = {}
    java_class_to_file: dict[str, str] = {}
    for info in file_infos:
        if info.get("language_id") != "java":
            continue
        rel = info["file"]
        pkg = info.get("package")
        if pkg:
            java_pkg_to_files.setdefault(pkg, []).append(rel)
        for cls in info.get("classes", []):
            if cls.get("fqn"):
                java_class_to_file.setdefault(cls["fqn"], rel)

    for info in file_infos:
        if info.get("language_id") == "java" and info.get("package"):
            rel = info["file"]
            peers = {p for p in java_pkg_to_files.get(info["package"], []) if p != rel}
            if peers:
                same_package_files[rel] = peers

    # C# namespace, type FQN, and .csproj ProjectReference lookups
    cs_ns_to_files: dict[str, list[str]] = {}
    cs_type_to_files: dict[str, list[str]] = {}
    for info in file_infos:
        if info.get("language_id") != "csharp":
            continue
        rel = info["file"]
        ns = info.get("package")
        if ns:
            cs_ns_to_files.setdefault(ns, []).append(rel)
        for cls in info.get("classes", []):
            c_ns = cls.get("namespace") or ns
            if c_ns:
                bucket = cs_ns_to_files.setdefault(c_ns, [])
                if rel not in bucket:
                    bucket.append(rel)
            if cls.get("fqn"):
                cs_type_to_files.setdefault(cls["fqn"], []).append(rel)

    cs_proj_dirs: list[str] = []
    cs_proj_allowed_dirs: dict[str, set[str]] = {}
    if project_metadata and project_metadata.get("csharp_projects"):
        known_proj_dirs = {
            (p.get("dir") or "").strip("/") or "."
            for p in project_metadata["csharp_projects"]
        }
        cs_proj_dirs = sorted(known_proj_dirs, key=lambda d: (0 if d == "." else -len(d), d))
        for proj in project_metadata["csharp_projects"]:
            s_dir = (proj.get("dir") or "").strip("/") or "."
            allowed = {s_dir}
            base_parts = () if s_dir == "." else PurePosixPath(s_dir).parts
            for ref in proj.get("project_references") or []:
                norm = ref.replace("\\", "/")
                stack = list(base_parts)
                valid = True
                for part in PurePosixPath(norm).parent.parts:
                    if part in ("", "."):
                        continue
                    if part == "..":
                        if not stack:
                            valid = False
                            break
                        stack.pop()
                    else:
                        stack.append(part)
                if valid:
                    t_dir = "/".join(stack) if stack else "."
                    if t_dir in known_proj_dirs:
                        allowed.add(t_dir)
            cs_proj_allowed_dirs[s_dir] = allowed

    def _cs_file_proj_dir(rel_path: str) -> str | None:
        if not cs_proj_dirs:
            return None
        file_dir = str(PurePosixPath(rel_path).parent) if "/" in rel_path else "."
        for pdir in cs_proj_dirs:
            if pdir == "." or file_dir == pdir or file_dir.startswith(pdir + "/"):
                return pdir
        return None

    def _filter_cs_by_project(src_file: str, candidates: list[str]) -> list[str]:
        src_pdir = _cs_file_proj_dir(src_file)
        if not src_pdir or src_pdir not in cs_proj_allowed_dirs:
            return candidates
        allowed = cs_proj_allowed_dirs[src_pdir]
        return [c for c in candidates if _cs_file_proj_dir(c) in allowed]

    for info in file_infos:
        if info.get("language_id") == "csharp" and info.get("package"):
            rel = info["file"]
            peers = [p for p in cs_ns_to_files.get(info["package"], []) if p != rel]
            peers = _filter_cs_by_project(rel, peers)
            if peers:
                same_package_files[rel] = set(peers)

    # C/C++ #include bindings and header -> implementation file mapping
    _C_CPP_HEADER_EXTS = {".h", ".hpp", ".hh", ".hxx"}
    _C_CPP_IMPL_EXTS = {".c", ".cpp", ".cc", ".cxx", ".c++"}
    c_cpp_basename_to_files: dict[str, list[str]] = {}
    for info in file_infos:
        c_cpp_basename_to_files.setdefault(PurePosixPath(info["file"]).name, []).append(info["file"])
    c_cpp_included_headers: dict[str, set[str]] = {}
    header_to_impls: dict[str, set[str]] = {}
    for info in file_infos:
        if info.get("language_id") not in ("c", "cpp"):
            continue
        src_f = info["file"]
        src_ext = PurePosixPath(src_f).suffix.lower()
        for imp in info.get("imports", []):
            if imp.get("type") != "include":
                continue
            inc_file = _resolve_include_to_file(
                src_f,
                imp.get("module", ""),
                imp.get("include_kind"),
                file_set_kg,
                c_cpp_basename_to_files,
            )
            if not inc_file:
                continue
            c_cpp_included_headers.setdefault(src_f, set()).add(inc_file)
            inc_ext = PurePosixPath(inc_file).suffix.lower()
            if src_ext in _C_CPP_IMPL_EXTS and inc_ext in _C_CPP_HEADER_EXTS:
                header_to_impls.setdefault(inc_file, set()).add(src_f)

    for src_f, hdrs in c_cpp_included_headers.items():
        scope = wildcard_import_files.setdefault(src_f, set())
        scope.update(hdrs)
        impls_for_src = c_cpp_impl_targets.setdefault(src_f, set())
        for hdr in hdrs:
            impls = header_to_impls.get(hdr, set())
            scope.update(impls)
            impls_for_src.update(impls)

    for info in file_infos:
        src_f = info["file"]
        lang_id = info.get("language_id")
        if lang_id == "python":
            for imp in info.get("imports", []):
                mod = imp.get("module", "")
                imp_type = imp.get("type")
                imp_name = imp.get("name", "")
                asname = imp.get("asname")
                target_f = py_module_to_file.get(mod)
                if target_f is None and imp_type == "from_import" and imp_name:
                    sub_mod = f"{mod}.{imp_name}" if mod else imp_name
                    target_f = py_module_to_file.get(sub_mod)
                    if target_f:
                        local_name = asname or imp_name
                        _add_import_binding(src_f, local_name, target_f, "*")
                        continue
                if not target_f:
                    continue
                if imp_type == "import":
                    if imp_name:
                        _add_import_binding(
                            src_f, imp_name, target_f, "*",
                            via=f"import {mod}", line=imp.get("line"),
                        )
                elif imp_type == "from_import" and imp_name:
                    local_name = asname or imp_name
                    _add_import_binding(
                        src_f, local_name, target_f, imp_name,
                        via=f"from {mod} import {imp_name}", line=imp.get("line"),
                    )
            continue

        if lang_id == "go":
            for imp in info.get("imports", []):
                if imp.get("type") != "go_import":
                    continue
                mod = imp.get("module", "")
                alias = imp.get("alias")
                if alias == "_":
                    continue
                target_files = _resolve_go_import_to_files(mod, go_prefixes, dir_to_go_files)
                if not target_files:
                    continue
                if imp.get("wildcard") or alias == ".":
                    wildcard_import_files.setdefault(src_f, set()).update(target_files)
                    continue
                if alias:
                    local_pkg = alias
                else:
                    pkg_names = {go_file_meta[tf][1] for tf in target_files if go_file_meta.get(tf, (None, None))[1]}
                    local_pkg = next(iter(pkg_names)) if len(pkg_names) == 1 else (imp.get("name") or mod.rsplit("/", 1)[-1])
                _add_namespace_binding(
                    src_f, local_pkg, target_files,
                    via=f"import {mod}", line=imp.get("line"),
                )
            continue

        if lang_id == "rust":
            for imp in info.get("imports", []):
                itype = imp.get("type")
                mod = imp.get("module", "")
                if itype == "rust_mod":
                    tgt = _resolve_rust_mod_to_file(src_f, mod, file_set_kg)
                    if tgt:
                        _add_namespace_binding(
                            src_f, mod, [tgt],
                            via=f"mod {mod}", line=imp.get("line"),
                        )
                elif itype == "rust_use":
                    for path_expr, alias, is_wild in _extract_rust_use_items(mod):
                        target_files = _resolve_rust_use_to_files(src_f, path_expr, file_set_kg)
                        if not target_files:
                            continue
                        if is_wild:
                            wildcard_import_files.setdefault(src_f, set()).update(target_files)
                            continue
                        parts = [p for p in path_expr.strip().rstrip("::").split("::") if p and p != "*"]
                        if not parts:
                            continue
                        leaf = parts[-1]
                        local_name = alias or leaf
                        # Bind as namespace if target file's module stem (or mod.rs parent) matches leaf
                        ns_targets = [
                            tf for tf in target_files
                            if PurePosixPath(tf).stem == leaf
                            or (PurePosixPath(tf).name == "mod.rs" and PurePosixPath(tf).parent.name == leaf)
                        ]
                        if ns_targets:
                            _add_namespace_binding(
                                src_f, local_name, ns_targets,
                                via=f"use {path_expr}", line=imp.get("line"),
                            )
                        for tf in target_files:
                            _add_import_binding(
                                src_f, local_name, tf, leaf,
                                via=f"use {path_expr}", line=imp.get("line"),
                            )
            continue

        if lang_id == "java":
            for imp in info.get("imports", []):
                itype = imp.get("type")
                mod = imp.get("module", "")
                imp_name = imp.get("name", "")
                is_wild = bool(imp.get("wildcard"))
                if not mod:
                    continue
                if itype == "import":
                    if is_wild:
                        target_files = java_pkg_to_files.get(mod, [])
                        if target_files:
                            wildcard_import_files.setdefault(src_f, set()).update(target_files)
                    else:
                        target_f = java_class_to_file.get(mod)
                        if target_f and imp_name:
                            _add_import_binding(src_f, imp_name, target_f, imp_name)
                            _add_namespace_binding(src_f, imp_name, [target_f])
                elif itype == "static_import":
                    if is_wild:
                        target_f = java_class_to_file.get(mod)
                        if target_f:
                            wildcard_import_files.setdefault(src_f, set()).add(target_f)
                    elif "." in mod and imp_name:
                        cls_fqn = mod.rsplit(".", 1)[0]
                        target_f = java_class_to_file.get(cls_fqn)
                        if target_f:
                            _add_import_binding(src_f, imp_name, target_f, imp_name)
            continue

        if lang_id == "csharp":
            for imp in info.get("imports", []):
                itype = imp.get("type")
                mod = imp.get("module", "")
                alias = imp.get("alias")
                if not mod:
                    continue
                if itype == "cs_using":
                    if alias:
                        type_targets = _filter_cs_by_project(src_f, cs_type_to_files.get(mod, []))
                        if type_targets:
                            short_t = mod.rsplit(".", 1)[-1]
                            for tf in type_targets:
                                _add_import_binding(src_f, alias, tf, short_t)
                            _add_namespace_binding(src_f, alias, type_targets)
                        else:
                            ns_targets = _filter_cs_by_project(src_f, cs_ns_to_files.get(mod, []))
                            if ns_targets:
                                _add_namespace_binding(src_f, alias, ns_targets)
                    else:
                        ns_targets = _filter_cs_by_project(src_f, cs_ns_to_files.get(mod, []))
                        if ns_targets:
                            wildcard_import_files.setdefault(src_f, set()).update(ns_targets)
                elif itype == "cs_using_static":
                    type_targets = _filter_cs_by_project(src_f, cs_type_to_files.get(mod, []))
                    if type_targets:
                        wildcard_import_files.setdefault(src_f, set()).update(type_targets)
            continue

        if lang_id not in _JS_LIKE_LANGS:
            continue
        for imp in info.get("imports", []):
            mod = imp.get("module", "")
            if not mod.startswith(("./", "../")):
                continue
            target_f = _resolve_js_import_to_file(src_f, mod, file_set_kg)
            if not target_f:
                continue
            for b in imp.get("bindings") or []:
                local_name = b.get("local")
                imported_name = b.get("imported")
                if local_name and imported_name:
                    _add_import_binding(src_f, local_name, target_f, imported_name)

    def add_node(node: Node) -> bool:
        if node.id in nodes_map:
            return True
        if len(nodes_map) >= MAX_GRAPH_NODES:
            return False
        nodes_map[node.id] = node
        return True

    def add_edge(source: str, target: str, edge_type: str) -> None:
        if len(edge_keys) >= MAX_GRAPH_EDGES:
            return
        key = (source, target, edge_type)
        if key not in edge_keys:
            edge_keys.add(key)

    for info in file_infos:
        file_id = f"file:{info['file']}"
        if not add_node(Node(
            id=file_id,
            label=PurePosixPath(info["file"]).name[:512],
            type="file",
            metadata={"path": info["file"]},
        )):
            break

        file_fn_fqns = {
            fn.get("fqn") for fn in info.get("functions", []) if fn.get("fqn")
        }
        for cls in info["classes"]:
            fqn = cls["fqn"]
            cls_meta: dict = {
                "file": info["file"],
                "module": info["module"][:1024],
                "line": cls.get("line"),
                "end_line": cls.get("end_line") or cls.get("line"),
                "bases": cls.get("bases", [])[:32],
                "methods": [
                    {
                        "name": method["name"][:256],
                        "fqn": method.get("fqn") or f"{fqn}.{method['name'][:256]}",
                        "params": [p[:64] for p in method.get("params", [])[:32]],
                        "line": method.get("line"),
                        "end_line": method.get("end_line") or method.get("line"),
                        "is_async": method.get("is_async", False),
                        "visibility": method.get("visibility"),
                        "is_virtual": method.get("is_virtual"),
                        "is_static": method.get("is_static"),
                        "is_declaration": method.get("is_declaration"),
                    }
                    for method in cls.get("methods", [])[:32]
                ],
                "decorators": cls.get("decorators", [])[:32],
            }
            for opt_key in (
                "kind", "language", "namespace", "visibility", "is_template",
                "template_params", "is_abstract", "is_static", "is_sealed",
                "is_partial", "fields",
            ):
                if cls.get(opt_key) not in (None, "", []):
                    cls_meta[opt_key] = cls[opt_key][:32] if opt_key == "fields" else cls[opt_key]
            if not add_node(Node(
                id=fqn,
                label=cls["name"][:512],
                type="class",
                metadata=cls_meta,
            )):
                break
            _add_candidate(all_symbols, cls["name"][:512], fqn)
            _add_candidate(local_symbols, (info["file"], cls["name"][:512]), fqn)
            if cls.get("namespace"):
                _add_candidate(all_symbols, f"{cls['namespace']}::{cls['name']}"[:512], fqn)
            add_edge(file_id, fqn, "defines")
            for base in cls.get("bases", [])[:32]:
                add_edge(fqn, f"ref:{base[:512]}", "inherits")
            for call in cls.get("calls", [])[:32]:
                add_edge(fqn, f"ref:{call[:512]}", "calls")
            for method in cls.get("methods", [])[:32]:
                mname = method["name"][:256]
                if mname != "constructor":
                    _add_candidate(method_owner_symbols, mname, fqn)
                    _add_candidate(all_symbols, f"{cls['name']}.{mname}"[:512], fqn)
                method_fqn = method.get("fqn") or f"{fqn}.{mname}"
                if info.get("language_id") not in ("java", "csharp") and method_fqn not in file_fn_fqns:
                    for call in method.get("calls", [])[:32]:
                        add_edge(fqn, f"ref:{call[:512]}", "calls")
                if len(edge_keys) >= MAX_GRAPH_EDGES:
                    break
            if len(nodes_map) >= MAX_GRAPH_NODES or len(edge_keys) >= MAX_GRAPH_EDGES:
                break
        if len(nodes_map) >= MAX_GRAPH_NODES or len(edge_keys) >= MAX_GRAPH_EDGES:
            break

        for function in info["functions"]:
            fqn = function["fqn"]
            fn_meta: dict = {
                "file": info["file"],
                "module": info["module"][:1024],
                "line": function.get("line"),
                "end_line": function.get("end_line") or function.get("line"),
                "params": function.get("params", [])[:32],
                "returns": function.get("returns"),
                "decorators": function.get("decorators", [])[:32],
                "is_async": function.get("is_async", False),
            }
            for opt_key in (
                "language", "namespace", "class_name", "parent_class", "visibility",
                "param_types", "is_static", "is_virtual", "is_pure_virtual",
                "is_constructor", "is_destructor", "is_operator", "is_template",
                "template_params", "is_declaration", "type_references",
                "receiver", "trait_impl", "is_unsafe", "is_test", "is_proc_macro",
                "is_extension_method", "concurrency", "rust_metadata", "cs_metadata",
            ):
                if function.get(opt_key) not in (None, "", []):
                    fn_meta[opt_key] = function[opt_key]
            if not add_node(Node(
                id=fqn,
                label=function["name"][:512],
                type="function",
                metadata=fn_meta,
            )):
                break
            short_key = function["name"][:512]
            _add_candidate(all_symbols, short_key, fqn)
            _add_candidate(local_symbols, (info["file"], short_key), fqn)
            if function.get("raw_name"):
                _add_candidate(all_symbols, function["raw_name"][:512], fqn)
            if function.get("namespace"):
                qual_key = f"{function['namespace']}::{function['name']}"[:512]
                _add_candidate(all_symbols, qual_key, fqn)
                dot_key = f"{function['namespace']}.{function['name']}"[:512]
                _add_candidate(all_symbols, dot_key, fqn)
            add_edge(file_id, fqn, "defines")
            for call in function.get("calls", [])[:32]:
                add_edge(fqn, f"ref:{call[:512]}", "calls")
            if len(nodes_map) >= MAX_GRAPH_NODES or len(edge_keys) >= MAX_GRAPH_EDGES:
                break
        if len(nodes_map) >= MAX_GRAPH_NODES or len(edge_keys) >= MAX_GRAPH_EDGES:
            break

        for variable in info["variables"]:
            fqn = variable["fqn"]
            if not add_node(Node(
                id=fqn,
                label=variable["name"][:512],
                type="variable",
                metadata={
                    "file": info["file"],
                    "module": info["module"][:1024],
                    "line": variable.get("line"),
                    "end_line": variable.get("end_line") or variable.get("line"),
                    "scope": variable.get("scope", "module"),
                    "type": variable.get("type"),
                },
            )):
                break
            _add_candidate(all_symbols, variable["name"][:512], fqn)
            add_edge(file_id, fqn, "defines")
            if len(nodes_map) >= MAX_GRAPH_NODES or len(edge_keys) >= MAX_GRAPH_EDGES:
                break
        if len(nodes_map) >= MAX_GRAPH_NODES or len(edge_keys) >= MAX_GRAPH_EDGES:
            break

    def _filter_candidates(candidates: list[str], edge_type: str) -> list[str]:
        valid: list[str] = []
        for c in candidates:
            if c in nodes_map and c not in valid:
                valid.append(c)
        if edge_type == "inherits":
            valid = [c for c in valid if nodes_map[c].type == "class"]
        if len(valid) > 1:
            # Prefer real definitions over header declarations before checking ambiguity
            definitions = [c for c in valid if not nodes_map[c].metadata.get("is_declaration")]
            if definitions:
                valid = definitions
        return valid

    def _select_unambiguous_candidate(candidates: list[str], edge_type: str) -> tuple[str | None, bool]:
        """Return `(resolved_fqn, is_ambiguous)` without picking arbitrarily among >1 candidates."""
        valid = _filter_candidates(candidates, edge_type)
        if len(valid) == 1:
            return valid[0], False
        return None, len(valid) > 1

    _CONF_RANK = {"verified": 3, "inferred": 2, "approximate": 1, "unknown": 0}
    resolved_edges: list[Edge] = []
    seen_resolved: dict[tuple[str, str, str], int] = {}
    for source, target, edge_type in sorted(edge_keys):
        edge_meta: dict[str, Any] = {}
        if target.startswith("ref:"):
            ref_name = target[4:]
            source_file = nodes_map[source].metadata.get("file") if source in nodes_map else None
            source_line = nodes_map[source].metadata.get("line") if source in nodes_map else None
            source_lang = file_lang_map.get(source_file, "") if source_file else ""
            resolved_target: str | None = None
            ambiguous = False

            # 1. Same-file / local symbol resolution
            if source_file:
                local_cands = local_symbols.get((source_file, ref_name), [])
                if local_cands:
                    resolved_target, ambiguous = _select_unambiguous_candidate(local_cands, edge_type)
                    if resolved_target:
                        edge_meta = _compact_edge_meta(
                            "local", "verified", source_file, source_line,
                            f"same-file symbol '{ref_name}'",
                        )

            # 2. Same-package scope (e.g. Go/Java/C# sibling files)
            if resolved_target is None and not ambiguous and source_file:
                pkg_peers = same_package_files.get(source_file, set())
                if pkg_peers:
                    peer_cands = [
                        c for c in all_symbols.get(ref_name, [])
                        if c in nodes_map and nodes_map[c].metadata.get("file") in pkg_peers
                    ]
                    resolved_target, ambiguous = _select_unambiguous_candidate(peer_cands, edge_type)
                    if resolved_target:
                        edge_meta = _compact_edge_meta(
                            "same_package", "verified", source_file, source_line,
                            f"same-package peer '{ref_name}'",
                        )

            # 3. Explicit import / namespace binding resolution
            if resolved_target is None and not ambiguous and source_file:
                bindings = file_import_bindings.get((source_file, ref_name))
                if bindings:
                    bind_cands: list[str] = []
                    for tgt_file, imp_name in bindings:
                        imp_cands = (
                            local_symbols.get((tgt_file, imp_name), [])
                            if imp_name not in ("default", "*")
                            else []
                        )
                        if imp_cands:
                            bind_cands.extend(imp_cands)
                        else:
                            allowed_types = ("class",) if edge_type == "inherits" else ("function", "class")
                            for (f_key, _sym_name), sym_fqns in local_symbols.items():
                                if f_key == tgt_file:
                                    for sym_fqn in sym_fqns:
                                        if sym_fqn in nodes_map and nodes_map[sym_fqn].type in allowed_types:
                                            bind_cands.append(sym_fqn)
                                            break
                    resolved_target, ambiguous = _select_unambiguous_candidate(bind_cands, edge_type)
                    if resolved_target:
                        via_desc, imp_line = binding_evidence.get(
                            (source_file, ref_name),
                            (f"explicit import '{ref_name}'", None),
                        )
                        edge_meta = _compact_edge_meta(
                            "explicit_import", "verified", source_file, imp_line or source_line, via_desc,
                        )
                elif "." in ref_name or "::" in ref_name:
                    sep = "::" if "::" in ref_name else "."
                    ns_alias, member_sym = ref_name.split(sep, 1)
                    ns_cands: list[str] = []
                    # 3a. Namespace bindings (Go package/alias, Rust mod/use, Java/C# class/alias)
                    ns_files = file_namespace_bindings.get((source_file, ns_alias), [])
                    if ns_files:
                        ns_file_set = set(ns_files)
                        qual_cands = [
                            c for c in all_symbols.get(ref_name, [])
                            if c in nodes_map and nodes_map[c].metadata.get("file") in ns_file_set
                        ]
                        if qual_cands:
                            ns_cands.extend(qual_cands)
                        else:
                            for c in all_symbols.get(member_sym, []):
                                if c in nodes_map and nodes_map[c].metadata.get("file") in ns_file_set:
                                    ns_cands.append(c)
                    # 3b. Rust direct crate::/self::/super:: qualified paths
                    elif sep == "::" and ns_alias in ("crate", "self", "super") and "::" in ref_name:
                        mod_path, leaf_sym = ref_name.rsplit("::", 1)
                        rust_targets = set(_resolve_rust_use_to_files(source_file, mod_path, file_set_kg))
                        if rust_targets:
                            for c in all_symbols.get(leaf_sym, []):
                                if c in nodes_map and nodes_map[c].metadata.get("file") in rust_targets:
                                    ns_cands.append(c)
                    # 3c. Star/symbol import bindings (`mod_alias.member` or `Type::method`)
                    else:
                        for tgt_file, imp_name in file_import_bindings.get((source_file, ns_alias), []):
                            if imp_name == "*":
                                ns_cands.extend(local_symbols.get((tgt_file, member_sym), []))
                            elif sep == "::":
                                for cand_key in (f"{imp_name}.{member_sym}", member_sym):
                                    imp_cands = local_symbols.get((tgt_file, cand_key), [])
                                    if imp_cands:
                                        ns_cands.extend(imp_cands)
                                        break
                    if ns_cands:
                        resolved_target, ambiguous = _select_unambiguous_candidate(ns_cands, edge_type)
                        if resolved_target:
                            via_desc, imp_line = binding_evidence.get(
                                (source_file, ns_alias),
                                (f"qualified reference '{ref_name}'", None),
                            )
                            edge_meta = _compact_edge_meta(
                                "namespace_binding", "verified", source_file, imp_line or source_line, via_desc,
                            )

            # 4. Imported-file scope (correct edge direction: source_file -> imported_file)
            imported_files = (
                (imported_files_map.get(source_file, set()) | wildcard_import_files.get(source_file, set()))
                if source_file
                else set()
            )
            if source_file and imported_files and _cs_file_proj_dir(source_file) is not None:
                imported_files = set(_filter_cs_by_project(source_file, list(imported_files)))
            if resolved_target is None and not ambiguous and imported_files:
                scoped_cands = [
                    c for c in all_symbols.get(ref_name, [])
                    if c in nodes_map and nodes_map[c].metadata.get("file") in imported_files
                ]
                resolved_target, ambiguous = _select_unambiguous_candidate(scoped_cands, edge_type)
                if resolved_target:
                    tgt_file = nodes_map[resolved_target].metadata.get("file")
                    if source_lang in ("c", "cpp") and tgt_file in c_cpp_impl_targets.get(source_file, set()):
                        edge_meta = _compact_edge_meta(
                            "include_to_impl", "verified", source_file, source_line,
                            f"#include -> implementation '{ref_name}'",
                        )
                    elif source_lang in ("fortran", "cobol"):
                        edge_meta = _compact_edge_meta(
                            "imported_file_scope", "approximate", source_file, source_line,
                            f"module/copybook scope for '{ref_name}'",
                        )
                    else:
                        edge_meta = _compact_edge_meta(
                            "imported_file_scope", "inferred", source_file, source_line,
                            f"imported/wildcard scope for '{ref_name}'",
                        )

            # 5. Global fallback only when exactly one valid candidate exists
            def _cs_filter_symbols(cands: list[str]) -> list[str]:
                if source_file and _cs_file_proj_dir(source_file) is not None:
                    return [
                        c for c in cands
                        if c in nodes_map and _filter_cs_by_project(source_file, [nodes_map[c].metadata.get("file", "")])
                    ]
                return cands

            if resolved_target is None and not ambiguous:
                resolved_target, ambiguous = _select_unambiguous_candidate(
                    _cs_filter_symbols(all_symbols.get(ref_name, [])),
                    edge_type,
                )
                if resolved_target:
                    edge_meta = _compact_edge_meta(
                        "unique_global_fallback", "approximate", source_file, source_line,
                        f"unique repository candidate for '{ref_name}'",
                    )

            # Member call fallback: `obj.method` -> `method` (local -> imported scope -> unique global)
            if resolved_target is None and not ambiguous and "." in ref_name:
                member_name = ref_name.rsplit(".", 1)[-1]
                if source_file:
                    local_members = local_symbols.get((source_file, member_name), [])
                    if local_members:
                        resolved_target, ambiguous = _select_unambiguous_candidate(local_members, edge_type)
                if resolved_target is None and not ambiguous and imported_files:
                    scoped_member = [
                        c for c in all_symbols.get(member_name, []) + method_owner_symbols.get(member_name, [])
                        if c in nodes_map and nodes_map[c].metadata.get("file") in imported_files
                    ]
                    resolved_target, ambiguous = _select_unambiguous_candidate(scoped_member, edge_type)
                if resolved_target is None and not ambiguous:
                    resolved_target, ambiguous = _select_unambiguous_candidate(
                        _cs_filter_symbols(all_symbols.get(member_name, [])),
                        edge_type,
                    )
                if resolved_target is None and not ambiguous:
                    resolved_target, ambiguous = _select_unambiguous_candidate(
                        _cs_filter_symbols(method_owner_symbols.get(member_name, [])),
                        edge_type,
                    )
                if resolved_target:
                    edge_meta = _compact_edge_meta(
                        "member_fallback", "approximate", source_file, source_line,
                        f"member fallback '{ref_name}' -> '{member_name}'",
                    )

            if resolved_target is None:
                continue
            target = resolved_target
        if source in nodes_map and target in nodes_map:
            rkey = (source, target, edge_type)
            new_rank = _CONF_RANK.get(edge_meta.get("confidence", "unknown"), 0)
            if rkey not in seen_resolved:
                seen_resolved[rkey] = len(resolved_edges)
                resolved_edges.append(Edge(source=source, target=target, type=edge_type, metadata=edge_meta))
            elif new_rank > _CONF_RANK.get(resolved_edges[seen_resolved[rkey]].metadata.get("confidence", "unknown"), 0):
                resolved_edges[seen_resolved[rkey]] = Edge(
                    source=source, target=target, type=edge_type, metadata=edge_meta,
                )

    return Graph(nodes=list(nodes_map.values()), edges=resolved_edges)


def _resolve_include_to_file(
    source_file: str,
    header: str,
    include_kind: str | None,
    file_set: set[str],
    basename_to_files: dict[str, list[str]],
) -> str | None:
    """Resolve a C/C++ `#include` header to an in-repo POSIX path without recursion."""
    norm_header = header.replace("\\", "/").lstrip("/")
    if not norm_header:
        return None

    # Normalize `.` and `..` relative to the including file's directory
    src_parts = PurePosixPath(source_file).parent.parts
    if src_parts == (".",):
        src_parts = ()

    def _collapse(parts: tuple[str, ...]) -> str | None:
        stack: list[str] = []
        for p in parts:
            if p in ("", "."):
                continue
            if p == "..":
                if not stack:
                    return None
                stack.pop()
            else:
                stack.append(p)
        return "/".join(stack) if stack else None

    candidates: list[str] = []
    rel_cand = _collapse((*src_parts, *PurePosixPath(norm_header).parts))
    if rel_cand:
        candidates.append(rel_cand)
    norm_cand = _collapse(PurePosixPath(norm_header).parts)
    if norm_cand and norm_cand not in candidates:
        candidates.append(norm_cand)
    for prefix in ("include", "src", "inc", "headers"):
        prefixed = f"{prefix}/{norm_cand}" if norm_cand else None
        if prefixed and prefixed not in candidates:
            candidates.append(prefixed)

    for cand in candidates:
        if cand in file_set:
            return cand

    # Suffix match for nested include dirs (e.g. `#include "math/vec.h"` -> `lib/include/math/vec.h`)
    if norm_cand and "/" in norm_cand:
        suffix_matches = [f for f in file_set if f.endswith("/" + norm_cand)]
        if len(suffix_matches) == 1:
            return suffix_matches[0]

    # For quoted local includes, allow an unambiguous basename match
    if include_kind == "local" and norm_cand:
        leaf = norm_cand.rsplit("/", 1)[-1]
        matches = basename_to_files.get(leaf, [])
        if len(matches) == 1:
            return matches[0]

    return None


def _resolve_import_to_file(module: str, module_to_file: dict) -> str | None:
    if module in module_to_file:
        return module_to_file[module]
    parts = module.split(".")
    for index in range(len(parts), 0, -1):
        candidate = ".".join(parts[:index])
        if candidate in module_to_file:
            return module_to_file[candidate]
    return None


def _resolve_import_to_dir(module: str, module_to_dir: dict) -> str | None:
    if module in module_to_dir:
        return module_to_dir[module]
    parts = module.split(".")
    for index in range(len(parts), 0, -1):
        candidate = ".".join(parts[:index])
        if candidate in module_to_dir:
            return module_to_dir[candidate]
    return None
