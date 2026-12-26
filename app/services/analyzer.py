import os
from pathlib import Path

from app.models.schemas import AnalysisResult, MAX_GRAPH_EDGES, MAX_GRAPH_NODES
from app.services import graph_builder
from app.services.parsed_repository import ParsedFileRecord, ParsedRepository
from app.services.parsers.project_metadata import (
    empty_project_metadata,
    parse_cargo_toml,
    parse_csproj,
    parse_go_mod,
    parse_sln,
)
from app.services.parsers.registry import default_registry


SKIP_DIRS = {
    ".git", "node_modules", "__pycache__", ".venv", "venv", "env",
    ".env", "dist", "build", ".next", ".nuxt", "vendor", ".tox",
    ".mypy_cache", ".pytest_cache", ".ruff_cache", "egg-info",
    ".idea", ".vscode", "coverage", ".nyc_output",
    ".gradle", ".mvn", "target",
}
PYTHON_EXTS = {".py"}
JS_EXTS = {".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs"}
JAVA_EXTS = {".java"}
C_EXTS = {".c", ".h"}
CPP_EXTS = {".cpp", ".cc", ".cxx", ".hpp", ".hh", ".hxx"}
GO_EXTS = {".go"}
RUST_EXTS = {".rs"}
CSHARP_EXTS = {".cs"}
CODE_EXTS = (
    default_registry.supported_extensions()
    | PYTHON_EXTS
    | JS_EXTS
    | JAVA_EXTS
    | C_EXTS
    | CPP_EXTS
    | GO_EXTS
    | RUST_EXTS
    | CSHARP_EXTS
)
# Extensions retained for the source viewer (beyond code files)
TEXT_EXTS = {
    ".json", ".yml", ".yaml", ".toml", ".ini", ".cfg", ".conf",
    ".md", ".txt", ".css", ".scss", ".less", ".html", ".htm",
    ".xml", ".svg", ".sh", ".bat", ".ps1", ".sql", ".env",
    ".properties", ".gradle", ".mod", ".sum", ".csproj", ".sln",
    ".props", ".targets",
}
MARKER_FILES = {
    ".gitignore", ".dockerignore", ".editorconfig", ".npmrc",
    ".eslintrc", ".prettierrc", "Dockerfile", "Makefile", "pom.xml",
    "go.mod", "go.sum", "Cargo.toml", "Cargo.lock",
    "Directory.Build.props", "Directory.Build.targets",
}

MAX_FILES = 5000
MAX_SOURCE_FILE_BYTES = 2 * 1024 * 1024
MAX_TOTAL_SOURCE_BYTES = 50 * 1024 * 1024
MAX_VIEW_FILE_BYTES = 512 * 1024
MAX_TOTAL_VIEW_BYTES = 24 * 1024 * 1024
MAX_PATH_DEPTH = 30
MAX_ANALYZED_PATH_CHARS = 1024
MAX_WALK_ENTRIES = 25_000

EXT_LANGUAGE = {
    ".py": "python", ".js": "javascript", ".mjs": "javascript", ".cjs": "javascript",
    ".jsx": "jsx", ".ts": "typescript", ".tsx": "tsx", ".java": "java",
    ".c": "c", ".h": "c",
    ".cpp": "cpp", ".cc": "cpp", ".cxx": "cpp",
    ".hpp": "cpp", ".hh": "cpp", ".hxx": "cpp",
    ".go": "go", ".mod": "go", ".sum": "text",
    ".rs": "rust",
    ".cs": "csharp", ".csproj": "xml", ".sln": "text",
    ".cob": "cobol", ".cbl": "cobol", ".cpy": "cobol", ".pco": "cobol", ".cobol": "cobol",
    ".f": "fortran", ".for": "fortran", ".f77": "fortran", ".f90": "fortran",
    ".f95": "fortran", ".f03": "fortran", ".f08": "fortran", ".pf": "fortran",
    ".props": "xml", ".targets": "xml",
    ".json": "json", ".css": "css", ".scss": "scss", ".less": "less",
    ".html": "html", ".htm": "html", ".md": "markdown", ".yml": "yaml",
    ".yaml": "yaml", ".toml": "toml", ".ini": "ini", ".cfg": "ini",
    ".conf": "ini", ".xml": "xml", ".svg": "xml", ".sql": "sql",
    ".sh": "bash", ".bat": "batch", ".ps1": "powershell",
    ".env": "env", ".txt": "text", ".properties": "ini", ".gradle": "text",
}


def _decode_source_bytes(content: bytes) -> str:
    for encoding in ("utf-8-sig", "utf-8", "cp1252", "latin-1"):
        try:
            return content.decode(encoding)
        except UnicodeDecodeError:
            continue
    return content.decode("utf-8", errors="replace")


def _is_viewable(name: str, extension: str) -> bool:
    return (
        extension in CODE_EXTS
        or extension in TEXT_EXTS
        or name in MARKER_FILES
    )


def analyze(repo_path: Path, repo_name: str | None = None) -> tuple[AnalysisResult, dict, list]:
    """Analyze a repository with explicit file, byte, and graph limits.

    Returns ``(analysis_result, source_files, file_index)`` for backward compatibility.
    """
    result, parsed_repo = analyze_repository(repo_path, repo_name)
    return result, parsed_repo.sources, parsed_repo.file_index


def analyze_repository(
    repo_path: Path,
    repo_name: str | None = None,
) -> tuple[AnalysisResult, ParsedRepository]:
    """Single-pass repository discovery, parsing, and graph generation.

    Returns ``(analysis_result, parsed_repo)`` where ``parsed_repo`` carries
    shared source text, language-neutral parser metadata, and read-only Python
    ``ast.Module`` trees for downstream analyzers.
    """
    try:
        repo_path = repo_path.resolve(strict=True)
    except OSError:
        pass

    resolved_name = (repo_name or "").strip() or repo_path.name or "Repository"

    file_infos = []
    source_files: dict[str, str] = {}
    file_index: list[dict] = []
    parsed_files: dict[str, ParsedFileRecord] = {}
    python_asts: dict[str, object] = {}
    project_metadata = empty_project_metadata()
    file_count = 0
    source_bytes = 0
    view_bytes = 0
    languages = set()
    language_stats: dict[str, dict] = {}
    parse_errors: list[dict[str, str]] = []
    truncated = False

    walk_limited = False
    for filepath in _walk_files(repo_path):
        if filepath is None:
            walk_limited = True
            break
        if file_count >= MAX_FILES:
            truncated = True
            break

        try:
            relative_path = filepath.relative_to(repo_path)
            file_size = filepath.stat(follow_symlinks=False).st_size
        except (OSError, ValueError):
            continue

        if len(relative_path.parts) > MAX_PATH_DEPTH or len(str(relative_path)) > MAX_ANALYZED_PATH_CHARS:
            truncated = True
            continue
        if file_size > MAX_SOURCE_FILE_BYTES:
            truncated = True
            continue
        if source_bytes + file_size > MAX_TOTAL_SOURCE_BYTES:
            truncated = True
            break

        rel_posix = relative_path.as_posix()
        extension = filepath.suffix.lower()
        lower_name = filepath.name.lower()
        if lower_name == "go.mod":
            parsed_mod = parse_go_mod(filepath, repo_path)
            if parsed_mod:
                project_metadata["go_modules"].append(parsed_mod)
        elif lower_name == "cargo.toml":
            parsed_cargo = parse_cargo_toml(filepath, repo_path)
            if parsed_cargo:
                project_metadata["cargo_packages"].append(parsed_cargo)
        elif extension == ".csproj":
            parsed_cs = parse_csproj(filepath, repo_path)
            if parsed_cs:
                project_metadata["csharp_projects"].append(parsed_cs)
        elif extension == ".sln":
            parsed_sln = parse_sln(filepath, repo_path)
            if parsed_sln:
                project_metadata["csharp_solutions"].append(parsed_sln)

        detected = default_registry.detect_language(filepath)

        try:
            info = default_registry.parse_file(filepath, repo_path)
        except (OSError, ValueError, RecursionError, UnicodeError) as exc:
            truncated = True
            if len(parse_errors) < 100:
                parse_errors.append({
                    "file": rel_posix,
                    "language": detected["name"],
                    "error": str(exc),
                })
            info = None

        if detected["category"] in ("supported", "planned_unsupported", "unsupported_code"):
            stat_key = (info.get("language_id") if info is not None else None) or detected["language_id"]
            stat_name = (info.get("language") if info is not None else None) or detected["name"]
            if stat_key not in language_stats:
                parser_obj = default_registry.get_parser(filepath)
                language_stats[stat_key] = {
                    "id": stat_key,
                    "name": stat_name,
                    "files": 0,
                    "supported": detected["supported"],
                    "status": "supported" if detected["supported"] else (
                        "planned" if detected["category"] == "planned_unsupported" else "unsupported"
                    ),
                    "parse_errors": 0,
                    "capabilities": dict(parser_obj.capabilities) if parser_obj else {},
                }
            language_stats[stat_key]["files"] += 1
            if info is not None and info.get("parse_error"):
                language_stats[stat_key]["parse_errors"] += 1
                if len(parse_errors) < 100:
                    parse_errors.append({
                        "file": rel_posix,
                        "language": stat_name,
                        "error": info["parse_error"],
                    })

        if info is not None:
            ast_tree = info.pop("_ast_tree", None)
            if ast_tree is not None:
                python_asts[rel_posix] = ast_tree
            parsed_files[rel_posix] = ParsedFileRecord(
                path=rel_posix,
                language=info.get("language") or detected["name"],
                language_id=info.get("language_id") or detected["language_id"],
                ast_tree=ast_tree,
                parse_info=info,
                parse_error=info.get("parse_error"),
                empty_file=bool(info.get("empty_file")),
            )
            languages.add(info.get("language") or detected["name"])
            file_infos.append(info)
            file_count += 1
            source_bytes += file_size

        # Retain text content for the source viewer
        viewable = _is_viewable(filepath.name, extension)
        if (
            rel_posix not in source_files
            and viewable
            and file_size <= MAX_VIEW_FILE_BYTES
            and view_bytes < MAX_TOTAL_VIEW_BYTES
        ):
            try:
                content = filepath.read_bytes()
                if b"\x00" not in content:  # skip binary files
                    text = _decode_source_bytes(content)
                    source_files[rel_posix] = text
                    view_bytes += len(content)
            except (OSError, ValueError):
                pass

        if info is not None or viewable:
            parent = relative_path.parent.as_posix() if len(relative_path.parts) > 1 else ""
            resolved_lang = (
                info.get("language_id")
                if (info is not None and info.get("language_id"))
                else EXT_LANGUAGE.get(extension, "text")
            )
            file_index.append({
                "path": rel_posix,
                "name": relative_path.name,
                "dir": parent,
                "ext": extension or "",
                "size": file_size,
                "language": resolved_lang,
                "is_code": extension in CODE_EXTS,
                "is_entry_point": bool(info and info.get("is_entry_point")),
                "layer": graph_builder.classify_layer(rel_posix) if info else None,
            })

    architecture_map, dependency_graph, knowledge_graph = graph_builder.build_graphs(
        file_infos, project_metadata=project_metadata
    )

    total_classes = sum(len(info["classes"]) for info in file_infos)
    total_functions = sum(len(info["functions"]) for info in file_infos)
    total_variables = sum(len(info["variables"]) for info in file_infos)
    total_imports = sum(len(info["imports"]) for info in file_infos)

    graphs = (architecture_map, dependency_graph, knowledge_graph)
    graph_limited = any(
        len(graph.nodes) >= MAX_GRAPH_NODES or len(graph.edges) >= MAX_GRAPH_EDGES
        for graph in graphs
    )

    language_breakdown = sorted(
        language_stats.values(),
        key=lambda item: (-int(item["supported"]), -item["files"], item["name"]),
    )
    has_supported = any(item["supported"] for item in language_breakdown)
    has_unsupported = any(not item["supported"] for item in language_breakdown)
    if not has_supported and has_unsupported:
        analysis_status = "unsupported_only"
    elif parse_errors or truncated or has_unsupported:
        analysis_status = "partial"
    else:
        analysis_status = "complete"

    summary = {
        "repo_name": resolved_name[:256],
        "file_count": file_count,
        "class_count": total_classes,
        "function_count": total_functions,
        "variable_count": total_variables,
        "import_count": total_imports,
        "languages": sorted(languages),
        "language_breakdown": language_breakdown,
        "parse_errors": parse_errors,
        "analysis_status": analysis_status,
        "parser_registry": default_registry.describe_registry(),
        "architecture_nodes": len(architecture_map.nodes),
        "dependency_nodes": len(dependency_graph.nodes),
        "knowledge_nodes": len(knowledge_graph.nodes),
        "truncated": truncated or graph_limited or walk_limited,
        "graph_limited": graph_limited,
        "walk_limited": walk_limited,
        "source_bytes": source_bytes,
        "project_metadata": project_metadata,
    }

    parsed_repo = ParsedRepository(
        repo_name=resolved_name[:256],
        files=parsed_files,
        sources=source_files,
        file_index=file_index,
        project_metadata=project_metadata,
        python_asts=python_asts,
    )

    return (
        AnalysisResult(
            architecture_map=architecture_map,
            dependency_graph=dependency_graph,
            knowledge_graph=knowledge_graph,
            summary=summary,
        ),
        parsed_repo,
    )


def _walk_files(root: Path):
    """Iteratively walk regular files without following symlinks."""
    try:
        root_resolved = root.resolve(strict=True)
        pending = [(root_resolved, 0)]
    except OSError:
        return

    visited_entries = 0
    while pending:
        directory, depth = pending.pop()
        try:
            with os.scandir(directory) as iterator:
                entries = []
                for entry in iterator:
                    visited_entries += 1
                    if visited_entries > MAX_WALK_ENTRIES:
                        yield None
                        return
                    entries.append(entry)
            entries.sort(key=lambda entry: entry.name, reverse=True)
        except OSError:
            continue

        for entry in entries:
            if entry.name in SKIP_DIRS:
                continue
            try:
                if entry.is_symlink():
                    continue
                if entry.is_dir(follow_symlinks=False):
                    if entry.name.startswith(".") or depth >= MAX_PATH_DEPTH:
                        continue
                    pending.append((Path(entry.path), depth + 1))
                elif entry.is_file(follow_symlinks=False):
                    yield Path(entry.path)
            except OSError:
                continue
