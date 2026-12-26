import re
from pathlib import Path


MAX_EXTRACTED_ITEMS = 500
MAX_IDENTIFIER_CHARS = 256

IMPORT_FROM_RE = re.compile(
    r"""import\s+(?:\{[^}]*\}|\*\s+as\s+\w+|\w+(?:\s*,\s*\{[^}]*\})?)\s+from\s+['"]([^'"]+)['"]""",
    re.MULTILINE,
)
REQUIRE_RE = re.compile(r"""require\(\s*['"]([^'"]+)['"]\s*\)""")
DYNAMIC_IMPORT_RE = re.compile(r"""import\(\s*['"]([^'"]+)['"]\s*\)""")
CLASS_RE = re.compile(r"""(?:export\s+(?:default\s+)?)?class\s+(\w+)(?:\s+extends\s+(\w+))?""")
FUNC_RE = re.compile(r"""(?:export\s+(?:default\s+)?)?(?:async\s+)?function\s+(\w+)""")
ARROW_RE = re.compile(
    r"""(?:export\s+(?:default\s+)?)?(?:const|let|var)\s+(\w+)\s*=\s*(?:async\s+)?(?:\(|[A-Za-z_$][\w$]*\s*=>)"""
)
CONST_RE = re.compile(r"""(?:export\s+(?:default\s+)?)?(?:const|let|var)\s+(\w+)\s*=""")
COMMENT_RE = re.compile(r"//.*?$|/\*.*?\*/", re.MULTILINE | re.DOTALL)


def _empty_result(rel_path: str, module_path: str) -> dict:
    return {
        "file": rel_path,
        "module": module_path,
        "imports": [],
        "classes": [],
        "functions": [],
        "variables": [],
        "is_entry_point": False,
    }


def _find_bounded(pattern, source: str, limit: int = MAX_EXTRACTED_ITEMS):
    for index, match in enumerate(pattern.finditer(source)):
        if index >= limit:
            break
        yield match


def _line_of(source: str, offset: int) -> int:
    return source.count("\n", 0, offset) + 1


def _skip_quoted(source: str, idx: int, limit: int) -> int:
    """Advance past a single/double-quoted string or template literal."""
    quote = source[idx]
    i = idx + 1
    while i < limit:
        ch = source[i]
        if ch == "\\":
            i += 2
            continue
        if ch == quote:
            return i
        i += 1
    return limit - 1


def _estimate_block_end_line(source: str, start_offset: int, max_scan: int = 20_000) -> int:
    """Estimate closing brace line for a JS/TS declaration with bounded scan."""
    start_line = _line_of(source, start_offset)
    limit = min(len(source), start_offset + max_scan)
    scan_from = start_offset
    paren_pos = source.find("(", start_offset, limit)
    first_brace = source.find("{", start_offset, limit)
    if paren_pos != -1 and (first_brace == -1 or paren_pos < first_brace):
        pdepth = 0
        idx = paren_pos
        while idx < limit:
            ch = source[idx]
            if ch in ("'", '"', "`"):
                idx = _skip_quoted(source, idx, limit) + 1
                continue
            if ch == "(":
                pdepth += 1
            elif ch == ")":
                pdepth -= 1
                if pdepth == 0:
                    scan_from = idx + 1
                    break
            idx += 1

    # Detect expression-bodied arrow functions (e.g. `const add = (a, b) => a + b;`)
    # so they do not scan forward and absorb the next function's `{ ... }`.
    arrow_pos = source.find("=>", scan_from, limit)
    next_brace = source.find("{", scan_from, limit)
    if arrow_pos != -1 and (next_brace == -1 or arrow_pos < next_brace):
        after = arrow_pos + 2
        while after < limit and source[after] in (" ", "\t", "\r", "\n"):
            after += 1
        if after < limit and source[after] != "{":
            pdepth = 0
            bdepth = 0
            idx = after
            while idx < limit:
                ch = source[idx]
                if ch in ("'", '"', "`"):
                    idx = _skip_quoted(source, idx, limit) + 1
                    continue
                if ch == "(":
                    pdepth += 1
                elif ch == ")":
                    pdepth = max(0, pdepth - 1)
                elif ch == "[":
                    bdepth += 1
                elif ch == "]":
                    bdepth = max(0, bdepth - 1)
                elif pdepth == 0 and bdepth == 0 and ch in (";", "\n"):
                    return _line_of(source, idx)
                idx += 1
            return start_line

    brace_pos = next_brace
    if brace_pos == -1:
        return start_line
    depth = 0
    idx = brace_pos
    while idx < limit:
        ch = source[idx]
        if ch in ("'", '"', "`"):
            idx = _skip_quoted(source, idx, limit) + 1
            continue
        if ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
            if depth == 0:
                return _line_of(source, idx)
        idx += 1
    return start_line


def parse_file(filepath: Path, repo_root: Path) -> dict:
    """Extract a bounded set of JS/TS declarations from a source file."""
    rel_path = filepath.relative_to(repo_root).as_posix()
    module_path = (
        rel_path.replace("/", ".")
        .removesuffix(".js")
        .removesuffix(".mjs")
        .removesuffix(".cjs")
        .removesuffix(".ts")
        .removesuffix(".jsx")
        .removesuffix(".tsx")
    )

    try:
        source = filepath.read_text(encoding="utf-8", errors="ignore")
        clean_source = COMMENT_RE.sub("", source)
    except (OSError, ValueError, RecursionError):
        return _empty_result(rel_path, module_path)

    imports = []
    for pattern, import_type in (
        (IMPORT_FROM_RE, "import"),
        (REQUIRE_RE, "require"),
        (DYNAMIC_IMPORT_RE, "dynamic_import"),
    ):
        for match in _find_bounded(pattern, clean_source):
            imports.append({
                "module": match.group(1)[:512],
                "name": "*",
                "type": import_type,
            })
            if len(imports) >= MAX_EXTRACTED_ITEMS:
                break
        if len(imports) >= MAX_EXTRACTED_ITEMS:
            break

    classes = []
    for match in _find_bounded(CLASS_RE, clean_source):
        name = match.group(1)[:MAX_IDENTIFIER_CHARS]
        parent = match.group(2)[:MAX_IDENTIFIER_CHARS] if match.group(2) else None
        start_ln = _line_of(clean_source, match.start())
        classes.append({
            "name": name,
            "fqn": f"{module_path}.{name}",
            "line": start_ln,
            "end_line": _estimate_block_end_line(clean_source, match.start()),
            "bases": [parent] if parent else [],
            "methods": [],
            "decorators": [],
        })

    functions = []
    seen_names = set()
    for pattern in (FUNC_RE, ARROW_RE):
        for match in _find_bounded(pattern, clean_source):
            name = match.group(1)[:MAX_IDENTIFIER_CHARS]
            if name in seen_names:
                continue
            seen_names.add(name)
            start_ln = _line_of(clean_source, match.start())
            functions.append({
                "name": name,
                "fqn": f"{module_path}.{name}",
                "line": start_ln,
                "end_line": _estimate_block_end_line(clean_source, match.start()),
                "params": [],
                "returns": None,
                "calls": [],
                "decorators": [],
                "is_async": "async" in match.group(0),
            })
            if len(functions) >= MAX_EXTRACTED_ITEMS:
                break
        if len(functions) >= MAX_EXTRACTED_ITEMS:
            break

    variables = []
    for match in _find_bounded(CONST_RE, clean_source):
        name = match.group(1)[:MAX_IDENTIFIER_CHARS]
        if name not in seen_names:
            start_ln = _line_of(clean_source, match.start())
            variables.append({
                "name": name,
                "fqn": f"{module_path}.{name}",
                "line": start_ln,
                "end_line": start_ln,
                "scope": "module",
                "type": None,
            })
        if len(variables) >= MAX_EXTRACTED_ITEMS:
            break

    return {
        "file": rel_path,
        "module": module_path,
        "imports": imports,
        "classes": classes[:MAX_EXTRACTED_ITEMS],
        "functions": functions,
        "variables": variables,
        "is_entry_point": "index" in filepath.stem or "main" in filepath.stem,
    }
