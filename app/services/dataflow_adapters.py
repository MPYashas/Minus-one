"""Cross-language data-flow adapters for MinusOne (Upgrade 03).

Provides a unified, language-independent extraction interface for:
- JavaScript / TypeScript (.js, .jsx, .mjs, .cjs, .ts, .tsx)
- Java (.java)
- Go (.go), Rust (.rs), C# (.cs), C (.c, .h), C++ (.cpp, .cc, .cxx, .hpp)

Reuses ParsedRepository ``parse_info`` when available and falls back to
lightweight, comment-aware lexical scanning so extraction never crashes when
optional native parsers (e.g. tree-sitter) are unavailable.
"""

from __future__ import annotations

import re
from pathlib import Path
from typing import Any

# Extension -> canonical language_id mapping
EXT_TO_LANGUAGE_ID: dict[str, str] = {
    ".js": "javascript",
    ".jsx": "javascript",
    ".mjs": "javascript",
    ".cjs": "javascript",
    ".ts": "typescript",
    ".tsx": "typescript",
    ".java": "java",
    ".go": "go",
    ".rs": "rust",
    ".cs": "csharp",
    ".c": "c",
    ".h": "c",
    ".cpp": "cpp",
    ".cc": "cpp",
    ".cxx": "cpp",
    ".hpp": "cpp",
    ".cob": "cobol",
    ".cbl": "cobol",
    ".cpy": "cobol",
    ".pco": "cobol",
    ".cobol": "cobol",
    ".f": "fortran",
    ".for": "fortran",
    ".f77": "fortran",
    ".f90": "fortran",
    ".f95": "fortran",
    ".f03": "fortran",
    ".f08": "fortran",
    ".pf": "fortran",
}

LANGUAGE_CONFIDENCE: dict[str, str] = {
    "python": "confirmed",
    "javascript": "approximate",
    "typescript": "approximate",
    "java": "approximate",
    "go": "approximate",
    "rust": "approximate",
    "csharp": "approximate",
    "c": "approximate",
    "cpp": "approximate",
    "cobol": "approximate",
    "fortran": "approximate",
}

_KEYWORDS: frozenset[str] = frozenset({
    "if", "else", "for", "while", "do", "switch", "case", "break", "continue",
    "return", "throw", "try", "catch", "finally", "new", "delete", "typeof",
    "instanceof", "void", "await", "async", "yield", "import", "export", "from",
    "default", "const", "let", "var", "function", "class", "extends", "implements",
    "interface", "type", "enum", "public", "private", "protected", "static",
    "final", "abstract", "override", "virtual", "func", "fn", "mut", "pub",
    "struct", "impl", "trait", "match", "use", "mod", "package", "this", "self",
    "super", "true", "false", "null", "nil", "None", "undefined", "int", "float",
    "double", "boolean", "bool", "string", "String", "char", "byte", "short",
    "long", "auto", "sizeof", "namespace", "using", "def", "in", "of", "as",
})

_IDENT_RE = re.compile(r"\b([A-Za-z_][A-Za-z0-9_]*)\b")
_CALL_RE = re.compile(r"\b([A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*)\s*\(([^()]*)\)")
_STRING_LIT_RE = re.compile(r'(["\'`])(?:\\.|(?!\1).)*\1')

# Function header patterns for fallback when parse_info is absent
_JS_FN_RE = re.compile(
    r"^\s*(?:export\s+(?:default\s+)?)?(?:async\s+)?function\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*\(([^)]*)\)"
)
_JS_ARROW_RE = re.compile(
    r"^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*=\s*(?:async\s+)?\(([^)]*)\)\s*(?::\s*[^=]+)?=>"
)
_JS_METHOD_RE = re.compile(
    r"^\s*(?:async\s+)?([A-Za-z_$][A-Za-z0-9_$]*)\s*\(([^)]*)\)\s*(?::\s*[^{]+)?\{"
)
_JAVA_METHOD_RE = re.compile(
    r"^\s*(?:(?:public|private|protected|static|final|synchronized|abstract|native)\s+)+"
    r"(?:<[^>]+>\s+)?[\w<>\[\],\s]+\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]*)\)\s*(?:throws\s+[\w,\s]+)?\{"
)
_GO_FN_RE = re.compile(
    r"^\s*func\s+(?:\([^)]+\)\s*)?([A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]*)\)"
)
_RUST_FN_RE = re.compile(
    r"^\s*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?fn\s+([A-Za-z_][A-Za-z0-9_]*)\s*(?:<[^>]*>)?\s*\(([^)]*)\)"
)
_CS_C_FN_RE = re.compile(
    r"^\s*(?:(?:public|private|protected|internal|static|virtual|override|async|inline|extern|const)\s+)*"
    r"[\w:<>\[\]*&\s]+\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]*)\)\s*(?:\{|const\s*\{)"
)

# Assignment patterns per language family
_JS_ASSIGN_RE = re.compile(
    r"^\s*(?:export\s+)?(?:const|let|var)\s+(?:\{([^}]+)\}|\[([^\]]+)\]|([A-Za-z_$][A-Za-z0-9_$]*))"
    r"(?:\s*:\s*[^=]+)?\s*=\s*(.+?);?\s*$"
)
_REASSIGN_RE = re.compile(
    r"^\s*([A-Za-z_][A-Za-z0-9_]*)\s*(\+=|-=|\*=|/=|%=|=)\s*(.+?);?\s*$"
)
_MEMBER_ASSIGN_RE = re.compile(
    r"^\s*(?:this|self)\.([A-Za-z_$][A-Za-z0-9_$]*)\s*(\+=|-=|\*=|/=|%=|=)\s*(.+?);?\s*$"
)
_GO_SHORT_DECL_RE = re.compile(
    r"^\s*([A-Za-z_][A-Za-z0-9_]*(?:\s*,\s*[A-Za-z_][A-Za-z0-9_]*)*)\s*:=\s*(.+?)\s*$"
)
_RUST_LET_RE = re.compile(
    r"^\s*let\s+(?:mut\s+)?([A-Za-z_][A-Za-z0-9_]*)(?:\s*:\s*[^=]+)?\s*=\s*(.+?);?\s*$"
)
_TYPED_DECL_RE = re.compile(
    r"^\s*(?:final\s+|const\s+|var\s+)?[A-Za-z_][A-Za-z0-9_<>\[\]*&\s]*\s+"
    r"([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.+?);?\s*$"
)
_RETURN_RE = re.compile(r"^\s*return(?:\s+(.+?))?;?\s*$")


def detect_language_id(rel_path: str, explicit_lang: str | None = None) -> str:
    """Return canonical lowercase language_id for a file path."""
    if explicit_lang:
        low = explicit_lang.strip().lower()
        if low in LANGUAGE_CONFIDENCE:
            return low
    ext = Path(rel_path).suffix.lower()
    return EXT_TO_LANGUAGE_ID.get(ext, "")


def _strip_comments_and_strings(line: str) -> str:
    """Remove // comments and string literals so identifier scans avoid false positives."""
    no_str = _STRING_LIT_RE.sub('""', line)
    idx = no_str.find("//")
    if idx != -1:
        no_str = no_str[:idx]
    return no_str


def _extract_identifiers(expr: str) -> list[str]:
    """Return ordered unique non-keyword identifiers in an expression."""
    cleaned = _strip_comments_and_strings(expr)
    seen: set[str] = set()
    out: list[str] = []
    for m in _IDENT_RE.finditer(cleaned):
        name = m.group(1)
        if name in _KEYWORDS or name in seen:
            continue
        seen.add(name)
        out.append(name)
    return out


def _clean_param_names(raw_params: str | list[Any], language_id: str) -> list[str]:
    """Normalize parameter lists from either parse_info or raw header string."""
    if isinstance(raw_params, list):
        names: list[str] = []
        for p in raw_params:
            if isinstance(p, dict):
                n = str(p.get("name") or "").strip()
            else:
                n = str(p).strip()
            if n and n not in ("self", "cls", "this"):
                names.append(n)
        return names

    raw = (raw_params or "").strip()
    if not raw:
        return []
    out: list[str] = []
    for part in raw.split(","):
        p = part.strip()
        if not p or p in ("...", "void"):
            continue
        p = p.split("=")[0].strip()
        if language_id in ("typescript", "rust", "go"):
            # TypeScript/Rust: `name: Type`; Go: `name Type`
            if ":" in p:
                p = p.split(":", 1)[0].strip()
            else:
                tokens = p.split()
                p = tokens[0] if tokens else p
        else:
            # Java/C#/C/C++: `Type name` -> last identifier; JS: `name`
            tokens = re.findall(r"[A-Za-z_$][A-Za-z0-9_$]*", p)
            p = tokens[-1] if tokens else ""
        p = p.lstrip("*&")
        if p and p not in _KEYWORDS and p not in ("self", "cls", "this") and p not in out:
            out.append(p)
    return out


def _find_block_end(lines: list[str], start_idx: int) -> int:
    """Find closing brace line index (0-based) starting from start_idx."""
    depth = 0
    opened = False
    for idx in range(start_idx, min(len(lines), start_idx + 400)):
        cleaned = _strip_comments_and_strings(lines[idx])
        for ch in cleaned:
            if ch == "{":
                depth += 1
                opened = True
            elif ch == "}":
                depth -= 1
                if opened and depth <= 0:
                    return idx
    return min(len(lines) - 1, start_idx + 40)


def _discover_functions_fallback(
    rel_path: str,
    lines: list[str],
    language_id: str,
) -> list[dict[str, Any]]:
    """Fallback function discovery when parse_info is unavailable."""
    module_name = Path(rel_path).with_suffix("").as_posix().replace("/", ".")
    discovered: list[dict[str, Any]] = []
    seen_lines: set[int] = set()

    for idx, raw in enumerate(lines):
        if idx in seen_lines:
            continue
        stripped = raw.strip()
        if not stripped or stripped.startswith("//") or stripped.startswith("/*"):
            continue

        fn_name = ""
        params_raw = ""
        if language_id in ("javascript", "jsx", "typescript", "tsx"):
            m = _JS_FN_RE.match(raw) or _JS_ARROW_RE.match(raw)
            if not m:
                m = _JS_METHOD_RE.match(raw)
                if m and m.group(1) in _KEYWORDS:
                    m = None
            if m:
                fn_name, params_raw = m.group(1), m.group(2)
        elif language_id == "java":
            m = _JAVA_METHOD_RE.match(raw)
            if m and m.group(1) not in _KEYWORDS:
                fn_name, params_raw = m.group(1), m.group(2)
        elif language_id == "go":
            m = _GO_FN_RE.match(raw)
            if m:
                fn_name, params_raw = m.group(1), m.group(2)
        elif language_id == "rust":
            m = _RUST_FN_RE.match(raw)
            if m:
                fn_name, params_raw = m.group(1), m.group(2)
        elif language_id in ("csharp", "c", "cpp"):
            m = _CS_C_FN_RE.match(raw)
            if m and m.group(1) not in _KEYWORDS:
                fn_name, params_raw = m.group(1), m.group(2)

        if not fn_name:
            continue

        end_idx = _find_block_end(lines, idx)
        seen_lines.add(idx)
        discovered.append({
            "name": fn_name,
            "fqn": f"{module_name}.{fn_name}",
            "line_start": idx + 1,
            "line_end": end_idx + 1,
            "params": _clean_param_names(params_raw, language_id),
        })
    return discovered


def _normalize_functions_from_parse_info(
    rel_path: str,
    lines: list[str],
    parse_info: dict[str, Any] | None,
    language_id: str,
) -> list[dict[str, Any]]:
    """Collect normalized function and class-method descriptors from parse_info or fallback scanner."""
    module_name = Path(rel_path).with_suffix("").as_posix().replace("/", ".")
    if parse_info and (
        (isinstance(parse_info.get("functions"), list) and parse_info["functions"])
        or (isinstance(parse_info.get("classes"), list) and parse_info["classes"])
    ):
        out: list[dict[str, Any]] = []
        seen_keys: set[tuple[str, int]] = set()
        seen_short_lines: set[tuple[str, int]] = set()

        for f in parse_info.get("functions") or []:
            name = str(f.get("name") or "").strip()
            if not name:
                continue
            ls = int(f.get("line_start") or f.get("line") or 1)
            le = int(f.get("line_end") or ls)
            if le <= ls and ls - 1 < len(lines):
                le = _find_block_end(lines, ls - 1) + 1
            cls_name = str(f.get("class_name") or f.get("parent_class") or "").strip() or None
            fqn = str(f.get("fqn") or f"{module_name}.{name}")
            if (fqn, ls) in seen_keys:
                continue
            seen_keys.add((fqn, ls))
            seen_short_lines.add((name, ls))
            params = _clean_param_names(f.get("params") or [], language_id)
            out.append({
                "name": name,
                "method_name": name.split(".")[-1],
                "class_name": cls_name,
                "fqn": fqn,
                "line_start": ls,
                "line_end": max(ls, le),
                "params": params,
            })

        for cls in parse_info.get("classes") or []:
            cls_name = str(cls.get("name") or "").strip()
            for m in cls.get("methods") or []:
                m_name = str(m.get("name") or "").strip()
                if not m_name:
                    continue
                ls = int(m.get("line_start") or m.get("line") or 1)
                le = int(m.get("line_end") or ls)
                if le <= ls and ls - 1 < len(lines):
                    le = _find_block_end(lines, ls - 1) + 1
                display_name = f"{cls_name}.{m_name}" if cls_name else m_name
                fqn = str(
                    m.get("fqn")
                    or (f"{module_name}.{cls_name}.{m_name}" if cls_name else f"{module_name}.{m_name}")
                )
                if (fqn, ls) in seen_keys or (m_name, ls) in seen_short_lines or (display_name, ls) in seen_short_lines:
                    continue
                seen_keys.add((fqn, ls))
                seen_short_lines.add((m_name, ls))
                seen_short_lines.add((display_name, ls))
                params = _clean_param_names(m.get("params") or [], language_id)
                out.append({
                    "name": display_name,
                    "method_name": m_name,
                    "class_name": cls_name or None,
                    "fqn": fqn,
                    "line_start": ls,
                    "line_end": max(ls, le),
                    "params": params,
                })

        if out:
            return out
    return _discover_functions_fallback(rel_path, lines, language_id)


def _classify_rhs_kind(rhs: str, read_vars: list[str]) -> tuple[str, str]:
    """Classify RHS expression into (transform_kind, edge_type)."""
    has_call = "(" in rhs and ")" in rhs
    has_op = any(op in rhs for op in ("+", "-", "*", "/", "%", "=>", "?", "`", "${", ".map", ".filter", ".reduce"))
    if has_call:
        return "call_result", "transformation"
    if has_op and read_vars:
        return "expression", "transformation"
    if read_vars:
        return "copy", "data_flow"
    return "literal", "data_flow"


def extract_non_python_dataflow(
    rel_path: str,
    source: str,
    parse_info: dict[str, Any] | None = None,
    language_id: str | None = None,
) -> dict[str, Any]:
    """Extract unified data-flow nodes, edges, and call links for non-Python files.

    Returns a dict with:
      - ``language_id``: canonical language identifier
      - ``confidence``: ``"confirmed"`` or ``"approximate"``
      - ``functions``: list of per-function dicts with ``fqn``, ``name``, ``module``,
        ``line_start``, ``line_end``, ``nodes``, ``edges``, ``param_node_ids``,
        ``return_node_ids``, ``call_links``
    """
    lang = detect_language_id(rel_path, language_id)
    if not lang or lang == "python":
        return {"language_id": lang, "confidence": "approximate", "functions": []}

    confidence = LANGUAGE_CONFIDENCE.get(lang, "approximate")
    lines = source.splitlines()
    module_name = Path(rel_path).with_suffix("").as_posix().replace("/", ".")
    fn_specs = _normalize_functions_from_parse_info(rel_path, lines, parse_info, lang)
    results: list[dict[str, Any]] = []

    for spec in fn_specs:
        fqn = spec["fqn"]
        ls = max(1, spec["line_start"])
        le = min(len(lines), max(ls, spec["line_end"]))
        nodes: list[dict[str, Any]] = []
        edges: list[dict[str, Any]] = []
        edge_keys: set[tuple[str, str, str, str]] = set()
        versions: dict[str, int] = {}
        env: dict[str, set[str]] = {}
        param_node_ids: list[tuple[str, str]] = []
        return_node_ids: list[str] = []
        call_links: list[dict[str, Any]] = []
        node_seq = 0
        edge_seq = 0

        def add_node(
            *,
            node_type: str,
            label: str,
            line_no: int,
            variable: str | None = None,
            version: int = 1,
            operation: str | None = None,
            transform_kind: str | None = None,
            metadata: dict[str, Any] | None = None,
        ) -> str:
            nonlocal node_seq
            node_seq += 1
            nid = f"df:{fqn}:{node_type[:2]}{node_seq}"
            meta = {"language": lang, "confidence": confidence}
            if metadata:
                meta.update(metadata)
            nodes.append({
                "id": nid,
                "type": node_type,
                "label": label[:96],
                "variable": variable,
                "version": version,
                "operation": operation,
                "transform_kind": transform_kind,
                "file": rel_path,
                "line_start": line_no,
                "line_end": line_no,
                "col_start": 0,
                "col_end": 0,
                "function": fqn,
                "module": module_name,
                "symbol_id": fqn,
                "metadata": meta,
            })
            return nid

        def add_edge(
            source_id: str,
            target_id: str,
            edge_type: str,
            label: str = "",
            line_no: int | None = None,
            edge_conf: str | None = None,
        ) -> None:
            nonlocal edge_seq
            if not source_id or not target_id or source_id == target_id:
                return
            key = (source_id, target_id, edge_type, label)
            if key in edge_keys:
                return
            edge_keys.add(key)
            edge_seq += 1
            edges.append({
                "id": f"dfe:{fqn}:{edge_seq}",
                "source": source_id,
                "target": target_id,
                "type": edge_type,
                "label": label[:64],
                "file": rel_path,
                "line": line_no,
                "confidence": edge_conf or confidence,
            })

        def record_calls_in_expr(expr: str, line_no: int, target_ids: list[str] | None) -> None:
            for cm in _CALL_RE.finditer(_strip_comments_and_strings(expr)):
                callee_raw = cm.group(1)
                callee_base = callee_raw.split(".")[-1]
                if callee_base in _KEYWORDS:
                    continue
                args_str = cm.group(2)
                arg_groups: list[list[str]] = []
                if args_str.strip():
                    for arg in args_str.split(","):
                        ids_for_arg: list[str] = []
                        for ident in _extract_identifiers(arg):
                            ids_for_arg.extend(sorted(env.get(ident, set())))
                        arg_groups.append(ids_for_arg)
                call_links.append({
                    "caller_fqn": fqn,
                    "caller_file": rel_path,
                    "callee_name": callee_raw,
                    "callee_short": callee_base,
                    "arg_groups": arg_groups,
                    "target_ids": list(target_ids or []),
                    "line": line_no,
                    "confidence": confidence,
                })

        for pname in spec["params"]:
            versions[pname] = 1
            pid = add_node(
                node_type="parameter",
                label=f"{pname} (param)",
                line_no=ls,
                variable=pname,
                version=1,
                operation="parameter",
                metadata={"role": "parameter"},
            )
            env[pname] = {pid}
            param_node_ids.append((pname, pid))

        # Scan function body lines (skip signature line if body starts after it)
        for line_idx in range(ls, le):
            line_no = line_idx + 1
            raw_line = lines[line_idx]
            cleaned = _strip_comments_and_strings(raw_line).strip()
            if not cleaned or cleaned in ("{", "}"):
                continue

            # 1. Return statement
            rm = _RETURN_RE.match(cleaned)
            if rm:
                ret_expr = (rm.group(1) or "").strip()
                ret_id = add_node(
                    node_type="return",
                    label=f"return {ret_expr[:36]}" if ret_expr else "return",
                    line_no=line_no,
                    variable="__return__",
                    version=len(return_node_ids) + 1,
                    operation=f"return {ret_expr[:40]}" if ret_expr else "return",
                    metadata={"role": "return"},
                )
                return_node_ids.append(ret_id)
                if ret_expr:
                    for rvar in _extract_identifiers(ret_expr):
                        for src_id in sorted(env.get(rvar, set())):
                            add_edge(src_id, ret_id, "return_flow", "return", line_no)
                    record_calls_in_expr(ret_expr, line_no, [ret_id])
                continue

            # 2. Assignment / Variable declaration
            targets: list[str] = []
            rhs = ""
            is_reassignment = False

            if lang in ("javascript", "typescript"):
                jm = _JS_ASSIGN_RE.match(cleaned)
                if jm:
                    if jm.group(1):
                        targets = _extract_identifiers(jm.group(1))
                    elif jm.group(2):
                        targets = _extract_identifiers(jm.group(2))
                    elif jm.group(3):
                        targets = [jm.group(3)]
                    rhs = jm.group(4).strip()
            elif lang == "go":
                gm = _GO_SHORT_DECL_RE.match(cleaned)
                if gm:
                    targets = [t.strip() for t in gm.group(1).split(",") if t.strip() and t.strip() != "_"]
                    rhs = gm.group(2).strip()
            elif lang == "rust":
                lum = _RUST_LET_RE.match(cleaned)
                if lum:
                    targets = [lum.group(1)]
                    rhs = lum.group(2).strip()
            elif lang in ("java", "csharp", "c", "cpp"):
                tm = _TYPED_DECL_RE.match(cleaned)
                if tm and tm.group(1) not in _KEYWORDS:
                    targets = [tm.group(1)]
                    rhs = tm.group(2).strip()

            if not targets:
                ram = _REASSIGN_RE.match(cleaned)
                if ram and ram.group(1) not in _KEYWORDS:
                    targets = [ram.group(1)]
                    rhs = ram.group(3).strip()
                    is_reassignment = ram.group(1) in env
                else:
                    mm_assign = _MEMBER_ASSIGN_RE.match(cleaned)
                    if mm_assign and mm_assign.group(1) not in _KEYWORDS:
                        targets = [f"this.{mm_assign.group(1)}"]
                        rhs = mm_assign.group(3).strip()
                        is_reassignment = f"this.{mm_assign.group(1)}" in env

            if targets and rhs:
                read_vars = _extract_identifiers(rhs)
                tkind, default_edge = _classify_rhs_kind(rhs, read_vars)
                created_ids: list[str] = []
                for tname in targets:
                    prev_ids = env.get(tname, set())
                    ver = versions.get(tname, 0) + 1
                    versions[tname] = ver
                    is_transform = tkind in ("call_result", "expression")
                    nid = add_node(
                        node_type="transform" if is_transform else "variable",
                        label=f"{tname}_v{ver} = {rhs[:30]}",
                        line_no=line_no,
                        variable=tname,
                        version=ver,
                        operation=f"{tname} = {rhs[:40]}",
                        transform_kind=tkind if is_transform else None,
                    )
                    created_ids.append(nid)
                    if is_reassignment or prev_ids:
                        for pid in sorted(prev_ids):
                            add_edge(pid, nid, "reassignment", f"reassign {tname}", line_no)
                    for rvar in read_vars:
                        if rvar == tname and prev_ids:
                            continue
                        for src_id in sorted(env.get(rvar, set())):
                            add_edge(src_id, nid, default_edge, rvar, line_no)
                    env[tname] = {nid}
                record_calls_in_expr(rhs, line_no, created_ids)
                continue

            # 3. Standalone call statement
            if "(" in cleaned and ")" in cleaned:
                record_calls_in_expr(cleaned, line_no, None)

        if nodes:
            results.append({
                "fqn": fqn,
                "name": spec["name"],
                "method_name": spec.get("method_name") or spec["name"],
                "class_name": spec.get("class_name"),
                "file": rel_path,
                "module": module_name,
                "line_start": ls,
                "line_end": le,
                "language": lang,
                "confidence": confidence,
                "nodes": nodes,
                "edges": edges,
                "param_node_ids": param_node_ids,
                "return_node_ids": return_node_ids,
                "call_links": call_links,
            })

    return {
        "language_id": lang,
        "confidence": confidence,
        "functions": results,
    }
