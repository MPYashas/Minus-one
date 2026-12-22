from pathlib import PurePosixPath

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


def build_graphs(file_infos: list[dict]) -> tuple[Graph, Graph, Graph]:
    return (
        _build_architecture_map(file_infos),
        _build_dependency_graph(file_infos),
        _build_knowledge_graph(file_infos),
    )


def _build_architecture_map(file_infos: list[dict]) -> Graph:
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
    for info in file_infos:
        rel = info["file"]
        path = PurePosixPath(rel)
        directory = str(path.parent) if len(path.parts) > 1 else "."
        file_to_dir[rel] = directory
        file_set.add(rel)
        basename_to_files.setdefault(path.name, []).append(rel)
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
            target_dirs: list[str] = []
            if imported.get("type") == "include":
                inc_file = _resolve_include_to_file(
                    source_file, mod, imported.get("include_kind"), file_set, basename_to_files
                )
                if inc_file and inc_file in file_to_dir:
                    target_dirs.append(file_to_dir[inc_file])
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

    edges = [
        Edge(source=source, target=target, type="depends_on")
        for source, target in edges_set
    ]
    return Graph(nodes=list(nodes_map.values()), edges=edges)


def _build_dependency_graph(file_infos: list[dict]) -> Graph:
    nodes_map: dict[str, Node] = {}
    edges_map: dict[tuple[str, str], int] = {}
    external_packages: set[str] = set()
    module_to_file = {}
    package_to_files: dict[str, list[str]] = {}
    file_set: set[str] = set()
    basename_to_files: dict[str, list[str]] = {}

    for info in file_infos:
        if len(nodes_map) >= MAX_GRAPH_NODES:
            break
        rel = info["file"]
        file_set.add(rel)
        basename_to_files.setdefault(PurePosixPath(rel).name, []).append(rel)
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
            target_files: list[str] = []
            if imported.get("type") == "include":
                inc_file = _resolve_include_to_file(
                    source_file, module, imported.get("include_kind"), file_set, basename_to_files
                )
                if inc_file:
                    target_files.append(inc_file)
            elif imported.get("wildcard") and module in package_to_files:
                target_files.extend(package_to_files[module])
            else:
                tf = _resolve_import_to_file(module, module_to_file)
                if tf:
                    target_files.append(tf)
                elif imported.get("type") == "static_import" and "." in module:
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

            if imported.get("type") == "include":
                # Keep full header name for C/C++ includes (e.g. `stdio.h`, `sys/types.h`, `vector`)
                package = module[:256]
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
            for opt_key in ("kind", "language", "namespace", "visibility", "is_template", "template_params", "is_abstract", "fields"):
                if cls.get(opt_key) not in (None, "", []):
                    cls_meta[opt_key] = cls[opt_key][:32] if opt_key == "fields" else cls[opt_key]
            if not add_node(Node(
                id=fqn,
                label=cls["name"][:512],
                type="class",
                metadata=cls_meta,
            )):
                break
            all_symbols[cls["name"][:512]] = fqn
            if cls.get("namespace"):
                all_symbols[f"{cls['namespace']}::{cls['name']}"[:512]] = fqn
            add_edge(file_id, fqn, "defines")
            for base in cls.get("bases", [])[:32]:
                add_edge(fqn, f"ref:{base[:512]}", "inherits")
            for method in cls.get("methods", [])[:32]:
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
            if function.get("raw_name") and (
                function["raw_name"][:512] not in all_symbols or not function.get("is_declaration")
            ):
                all_symbols[function["raw_name"][:512]] = fqn
            if function.get("namespace"):
                qual_key = f"{function['namespace']}::{function['name']}"[:512]
                if qual_key not in all_symbols or not function.get("is_declaration"):
                    all_symbols[qual_key] = fqn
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
    for source, target, edge_type in sorted(edge_keys):
        if target.startswith("ref:"):
            resolved_target = all_symbols.get(target[4:])
            if resolved_target is None:
                continue
            target = resolved_target
        if source in nodes_map and target in nodes_map:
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
