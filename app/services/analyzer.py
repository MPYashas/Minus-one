import os
from pathlib import Path

from app.models.schemas import AnalysisResult, MAX_GRAPH_EDGES, MAX_GRAPH_NODES
from app.services import graph_builder, js_parser, python_parser
from app.services.graph_builder import build_graphs


SKIP_DIRS = {
    ".git", "node_modules", "__pycache__", ".venv", "venv", "env",
    ".env", "dist", "build", ".next", ".nuxt", "vendor", ".tox",
    ".mypy_cache", ".pytest_cache", ".ruff_cache", "egg-info",
    ".idea", ".vscode", "coverage", ".nyc_output",
}
PYTHON_EXTS = {".py"}
JS_EXTS = {".js", ".jsx", ".ts", ".tsx", ".mjs"}
CODE_EXTS = PYTHON_EXTS | JS_EXTS
# Extensions retained for the source viewer (beyond code files)
TEXT_EXTS = {
    ".json", ".yml", ".yaml", ".toml", ".ini", ".cfg", ".conf",
    ".md", ".txt", ".css", ".scss", ".less", ".html", ".htm",
    ".xml", ".svg", ".sh", ".bat", ".ps1", ".sql", ".env",
}
MARKER_FILES = {
    ".gitignore", ".dockerignore", ".editorconfig", ".npmrc",
    ".eslintrc", ".prettierrc", "Dockerfile", "Makefile",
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
    ".py": "python", ".js": "javascript", ".mjs": "javascript",
    ".jsx": "jsx", ".ts": "typescript", ".tsx": "tsx",
    ".json": "json", ".css": "css", ".scss": "scss", ".less": "less",
    ".html": "html", ".htm": "html", ".md": "markdown", ".yml": "yaml",
    ".yaml": "yaml", ".toml": "toml", ".ini": "ini", ".cfg": "ini",
    ".conf": "ini", ".xml": "xml", ".svg": "xml", ".sql": "sql",
    ".sh": "bash", ".bat": "batch", ".ps1": "powershell",
    ".env": "env", ".txt": "text",
}


def _is_viewable(name: str, extension: str) -> bool:
    return (
        extension in CODE_EXTS
        or extension in TEXT_EXTS
        or name in MARKER_FILES
    )


def analyze(repo_path: Path) -> tuple[AnalysisResult, dict, list]:
    """Analyze a repository with explicit file, byte, and graph limits.

    Returns ``(analysis_result, source_files, file_index)`` where
    ``source_files`` maps POSIX relative paths to text content (for the
    source viewer) and ``file_index`` describes every viewable file.
    """
    try:
        repo_path = repo_path.resolve(strict=True)
    except OSError:
        pass

    file_infos = []
    source_files: dict[str, str] = {}
    file_index: list[dict] = []
    file_count = 0
    source_bytes = 0
    view_bytes = 0
    languages = set()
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

        try:
            if extension in PYTHON_EXTS:
                info = python_parser.parse_file(filepath, repo_path)
                languages.add("Python")
            elif extension in JS_EXTS:
                info = js_parser.parse_file(filepath, repo_path)
                languages.add("JavaScript/TypeScript")
            else:
                info = None
        except (OSError, ValueError, RecursionError, UnicodeError):
            truncated = True
            continue

        if info is not None:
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
                    text = content.decode("utf-8", errors="replace")
                    source_files[rel_posix] = text
                    view_bytes += len(content)
            except (OSError, ValueError):
                pass

        if info is not None or viewable:
            parent = relative_path.parent.as_posix() if len(relative_path.parts) > 1 else ""
            file_index.append({
                "path": rel_posix,
                "name": relative_path.name,
                "dir": parent,
                "ext": extension or "",
                "size": file_size,
                "language": EXT_LANGUAGE.get(extension, "text"),
                "is_code": extension in CODE_EXTS,
                "is_entry_point": bool(info and info.get("is_entry_point")),
                "layer": graph_builder.classify_layer(rel_posix) if info else None,
            })

    architecture_map, dependency_graph, knowledge_graph = build_graphs(file_infos)

    total_classes = sum(len(info["classes"]) for info in file_infos)
    total_functions = sum(len(info["functions"]) for info in file_infos)
    total_variables = sum(len(info["variables"]) for info in file_infos)
    total_imports = sum(len(info["imports"]) for info in file_infos)

    graphs = (architecture_map, dependency_graph, knowledge_graph)
    graph_limited = any(
        len(graph.nodes) >= MAX_GRAPH_NODES or len(graph.edges) >= MAX_GRAPH_EDGES
        for graph in graphs
    )

    summary = {
        "file_count": file_count,
        "class_count": total_classes,
        "function_count": total_functions,
        "variable_count": total_variables,
        "import_count": total_imports,
        "languages": sorted(languages),
        "architecture_nodes": len(architecture_map.nodes),
        "dependency_nodes": len(dependency_graph.nodes),
        "knowledge_nodes": len(knowledge_graph.nodes),
        "truncated": truncated or graph_limited or walk_limited,
        "graph_limited": graph_limited,
        "walk_limited": walk_limited,
        "source_bytes": source_bytes,
    }

    return (
        AnalysisResult(
            architecture_map=architecture_map,
            dependency_graph=dependency_graph,
            knowledge_graph=knowledge_graph,
            summary=summary,
        ),
        source_files,
        file_index,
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
