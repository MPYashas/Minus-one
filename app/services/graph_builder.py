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


def build_graphs(
    file_infos: list[dict],
    project_metadata: dict | None = None,
) -> tuple[Graph, Graph, Graph]:
    return (
        _build_architecture_map(file_infos, project_metadata),
        _build_dependency_graph(file_infos, project_metadata),
        _build_knowledge_graph(file_infos),
    )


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
            if info.get("language_id") == "cobol" and imported.get("kind") in ("copybook", "call"):
                cf = _resolve_cobol_import_to_file(imported, cobol_lookup)
                if cf:
                    target_files.append(cf)
            elif info.get("language_id") == "fortran" and imported.get("kind") in ("use", "include"):
                ff = _resolve_fortran_import_to_file(imported, source_file, fortran_lookup)
                if ff:
                    target_files.append(ff)
            elif itype == "include":
                inc_file = _resolve_include_to_file(
                    source_file, module, imported.get("include_kind"), file_set, basename_to_files
                )
                if inc_file:
                    target_files.append(inc_file)
            elif itype == "go_import":
                target_files.extend(_resolve_go_import_to_files(module, go_prefixes, dir_to_go_files))
            elif itype == "rust_mod":
                rm = _resolve_rust_mod_to_file(source_file, module, file_set)
                if rm:
                    target_files.append(rm)
            elif itype == "rust_use":
                target_files.extend(_resolve_rust_use_to_files(source_file, module, file_set))
            elif info.get("language_id") in _JS_LIKE_LANGS and module.startswith(("./", "../")):
                jf = _resolve_js_import_to_file(source_file, module, file_set)
                if jf:
                    target_files.append(jf)
            elif imported.get("wildcard") and module in package_to_files:
                target_files.extend(package_to_files[module])
            else:
                tf = _resolve_import_to_file(module, module_to_file)
                if tf:
                    target_files.append(tf)
                elif itype == "static_import" and "." in module:
                    tf = _resolve_import_to_file(module.rsplit(".", 1)[0], module_to_file)
                    if tf:
                        target_files.append(tf)

            if target_files:
                for tf in target_files:
                    if tf != source_file:
                        edge_key = (source_file, tf)
                        if edge_key in edges_map:
                            edges_map[edge_key] += 1
                        elif len(edges_map) < MAX_GRAPH_EDGES:
                            edges_map[edge_key] = 1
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
        Edge(source=source, target=target, type="imports", weight=weight)
        for (source, target), weight in edges_map.items()
        if source in nodes_map and target in nodes_map
    ]
    return Graph(nodes=list(nodes_map.values()), edges=edges)


def _build_knowledge_graph(file_infos: list[dict]) -> Graph:
    nodes_map: dict[str, Node] = {}
    edge_keys: set[tuple[str, str, str]] = set()
    all_symbols: dict[str, str] = {}
    local_symbols: dict[tuple[str, str], str] = {}
    method_owner_symbols: dict[str, str] = {}
    file_import_bindings: dict[tuple[str, str], tuple[str, str]] = {}
    file_set_kg = {info["file"] for info in file_infos}
    py_module_to_file = {
        info["module"]: info["file"]
        for info in file_infos
        if info.get("language_id") == "python" and info.get("module")
    }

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
                        file_import_bindings[(src_f, local_name)] = (target_f, "*")
                        continue
                if not target_f:
                    continue
                if imp_type == "import":
                    if imp_name:
                        file_import_bindings[(src_f, imp_name)] = (target_f, "*")
                elif imp_type == "from_import" and imp_name:
                    local_name = asname or imp_name
                    file_import_bindings[(src_f, local_name)] = (target_f, imp_name)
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
                    file_import_bindings[(src_f, local_name)] = (target_f, imported_name)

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
            all_symbols.setdefault(cls["name"][:512], fqn)
            local_symbols[(info["file"], cls["name"][:512])] = fqn
            if cls.get("namespace"):
                all_symbols[f"{cls['namespace']}::{cls['name']}"[:512]] = fqn
            add_edge(file_id, fqn, "defines")
            for base in cls.get("bases", [])[:32]:
                add_edge(fqn, f"ref:{base[:512]}", "inherits")
            for call in cls.get("calls", [])[:32]:
                add_edge(fqn, f"ref:{call[:512]}", "calls")
            for method in cls.get("methods", [])[:32]:
                mname = method["name"][:256]
                if mname != "constructor":
                    method_owner_symbols.setdefault(mname, fqn)
                    all_symbols.setdefault(f"{cls['name']}.{mname}"[:512], fqn)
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
            # Prefer real definitions over header declarations when indexing symbol targets
            if short_key not in all_symbols or not function.get("is_declaration"):
                all_symbols[short_key] = fqn
            local_symbols.setdefault((info["file"], short_key), fqn)
            if function.get("raw_name") and (
                function["raw_name"][:512] not in all_symbols or not function.get("is_declaration")
            ):
                all_symbols[function["raw_name"][:512]] = fqn
            if function.get("namespace"):
                qual_key = f"{function['namespace']}::{function['name']}"[:512]
                if qual_key not in all_symbols or not function.get("is_declaration"):
                    all_symbols[qual_key] = fqn
                dot_key = f"{function['namespace']}.{function['name']}"[:512]
                if dot_key not in all_symbols or not function.get("is_declaration"):
                    all_symbols[dot_key] = fqn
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
            all_symbols[variable["name"][:512]] = fqn
            add_edge(file_id, fqn, "defines")
            if len(nodes_map) >= MAX_GRAPH_NODES or len(edge_keys) >= MAX_GRAPH_EDGES:
                break
        if len(nodes_map) >= MAX_GRAPH_NODES or len(edge_keys) >= MAX_GRAPH_EDGES:
            break

    resolved_edges = []
    seen_resolved: set[tuple[str, str, str]] = set()
    for source, target, edge_type in sorted(edge_keys):
        if target.startswith("ref:"):
            ref_name = target[4:]
            source_file = nodes_map[source].metadata.get("file") if source in nodes_map else None
            resolved_target = (
                local_symbols.get((source_file, ref_name)) if source_file else None
            )
            if resolved_target is None and source_file:
                binding = file_import_bindings.get((source_file, ref_name))
                if binding:
                    tgt_file, imp_name = binding
                    if imp_name not in ("default", "*"):
                        resolved_target = local_symbols.get((tgt_file, imp_name))
                    if resolved_target is None:
                        # Fallback to first matching class/function in target file for default imports
                        for (f_key, _sym_name), sym_fqn in local_symbols.items():
                            if f_key == tgt_file and sym_fqn in nodes_map and nodes_map[sym_fqn].type in ("function", "class"):
                                resolved_target = sym_fqn
                                break
                elif "." in ref_name:
                    mod_alias, member_sym = ref_name.split(".", 1)
                    mod_binding = file_import_bindings.get((source_file, mod_alias))
                    if mod_binding and mod_binding[1] == "*":
                        resolved_target = local_symbols.get((mod_binding[0], member_sym))
            if resolved_target is None:
                resolved_target = all_symbols.get(ref_name)
            if resolved_target is None and "." in ref_name:
                # Member call fallback: `obj.method` -> `method` if unambiguous class method or function
                member_name = ref_name.rsplit(".", 1)[-1]
                resolved_target = (
                    (local_symbols.get((source_file, member_name)) if source_file else None)
                    or all_symbols.get(member_name)
                    or method_owner_symbols.get(member_name)
                )
            if resolved_target is None:
                continue
            target = resolved_target
        if source in nodes_map and target in nodes_map:
            rkey = (source, target, edge_type)
            if rkey not in seen_resolved:
                seen_resolved.add(rkey)
                resolved_edges.append(Edge(source=source, target=target, type=edge_type))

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
