"""Resilient pure-Python Fortran parser (fixed-form & free-form)."""

from __future__ import annotations

import re
from pathlib import Path
from typing import Any

from app.services.parsers.base import empty_parse_result

FORTRAN_FIXED_EXTS = (".f", ".for", ".f77")
FORTRAN_FREE_EXTS = (".f90", ".f95", ".f03", ".f08", ".pf")
FORTRAN_EXTS = FORTRAN_FIXED_EXTS + FORTRAN_FREE_EXTS

_NON_CALL_KEYWORDS = frozenset({
    "ALLOCATE", "ASSOCIATE", "BACKSPACE", "BLOCK", "CALL", "CASE", "CHARACTER",
    "CLASS", "CLOSE", "COMMON", "COMPLEX", "CONTAINS", "CONTINUE", "CYCLE",
    "DATA", "DEALLOCATE", "DIMENSION", "DO", "DOUBLE", "ELSE", "ELSEIF",
    "ELSEWHERE", "END", "ENDDO", "ENDIF", "ENDFILE", "ENTRY", "EQUIVALENCE",
    "EXIT", "EXTERNAL", "FORALL", "FORMAT", "FUNCTION", "GO", "GOTO", "IF",
    "IMPLICIT", "INCLUDE", "INQUIRE", "INTEGER", "INTENT", "INTERFACE",
    "INTRINSIC", "KIND", "LEN", "LOGICAL", "MODULE", "NAMELIST", "NULLIFY",
    "ONLY", "OPEN", "PARAMETER", "PAUSE", "POINTER", "PRINT", "PRIVATE",
    "PROCEDURE", "PROGRAM", "PUBLIC", "READ", "REAL", "RECURSIVE", "RETURN",
    "REWIND", "SAVE", "SELECT", "STOP", "SUBMODULE", "SUBROUTINE", "TARGET",
    "THEN", "TYPE", "USE", "WHERE", "WHILE", "WRITE",
})

_PROGRAM_UNIT_RE = re.compile(
    r"^\s*(PROGRAM|MODULE|BLOCK\s+DATA)\s+([A-Z_][A-Z0-9_]*)\b",
    re.IGNORECASE,
)
_SUBMODULE_RE = re.compile(
    r"^\s*SUBMODULE\s*\(\s*([A-Z_][A-Z0-9_:]*)\s*\)\s*([A-Z_][A-Z0-9_]*)\b",
    re.IGNORECASE,
)
_SUBROUTINE_RE = re.compile(
    r"^\s*(?:(?:PURE|IMPURE|ELEMENTAL|RECURSIVE)\s+)*SUBROUTINE\s+([A-Z_][A-Z0-9_]*)\s*(?:\(([^)]*)\))?",
    re.IGNORECASE,
)
_FUNCTION_RE = re.compile(
    r"^\s*(?:(?:PURE|IMPURE|ELEMENTAL|RECURSIVE|(?:INTEGER|REAL|DOUBLE\s+PRECISION|COMPLEX|LOGICAL|CHARACTER|TYPE\s*\([^)]+\)|CLASS\s*\([^)]+\))(?:\s*\([^)]+\)|\s*\*\s*\d+)?)\s+)*FUNCTION\s+([A-Z_][A-Z0-9_]*)\s*\(([^)]*)\)",
    re.IGNORECASE,
)
_MODULE_PROC_RE = re.compile(
    r"^\s*MODULE\s+PROCEDURE\s+([A-Z_][A-Z0-9_]*)\b",
    re.IGNORECASE,
)
_TYPE_DEF_RE = re.compile(
    r"^\s*TYPE\b(?!\s*\()(?:\s*,\s*([^:]+))?(?:\s*::\s*|\s+)([A-Z_][A-Z0-9_]*)\b",
    re.IGNORECASE,
)
_EXTENDS_RE = re.compile(r"\bEXTENDS\s*\(\s*([A-Z_][A-Z0-9_]*)\s*\)", re.IGNORECASE)
_INTERFACE_RE = re.compile(
    r"^\s*(?:ABSTRACT\s+)?INTERFACE(?:\s+([A-Z_][A-Z0-9_]*))?\b",
    re.IGNORECASE,
)
_END_STMT_RE = re.compile(
    r"^\s*END(?:\s+(PROGRAM|MODULE|SUBMODULE|BLOCK\s+DATA|SUBROUTINE|FUNCTION|TYPE|INTERFACE))?(?:\s+([A-Z_][A-Z0-9_]*))?\s*$",
    re.IGNORECASE,
)
_USE_RE = re.compile(
    r"^\s*USE(?:\s*,\s*(?:INTRINSIC|NON_INTRINSIC))?(?:\s*::\s*|\s+)([A-Z_][A-Z0-9_]*)\b",
    re.IGNORECASE,
)
_INCLUDE_RE = re.compile(
    r"^\s*(?:#\s*include|INCLUDE)\s+[\"'<]([^\"'>]+)[\"' >]",
    re.IGNORECASE,
)
_DECL_RE = re.compile(
    r"^\s*(DOUBLE\s+PRECISION|INTEGER|REAL|COMPLEX|LOGICAL|CHARACTER|TYPE\s*\(\s*([A-Z_][A-Z0-9_]*)\s*\)|CLASS\s*\(\s*([A-Z_][A-Z0-9_]*)\s*\)|PARAMETER|COMMON)\b(.*)$",
    re.IGNORECASE,
)
_COMMON_RE = re.compile(
    r"^\s*COMMON\s*/\s*([A-Z_][A-Z0-9_]*)\s*/\s*(.*)$",
    re.IGNORECASE,
)
_CALL_STMT_RE = re.compile(
    r"\bCALL\s+([A-Z_][A-Z0-9_]*)\b",
    re.IGNORECASE,
)
_FN_CALL_RE = re.compile(
    r"\b([A-Z_][A-Z0-9_]*)\s*\(",
    re.IGNORECASE,
)


def _read_fortran_text(filepath: Path) -> str:
    raw = filepath.read_bytes()
    for encoding in ("utf-8-sig", "utf-8", "cp1252", "latin-1"):
        try:
            return raw.decode(encoding)
        except UnicodeDecodeError:
            continue
    return raw.decode("latin-1", errors="replace")


def _strip_free_comment(line: str) -> str:
    in_quote: str | None = None
    i = 0
    n = len(line)
    while i < n:
        ch = line[i]
        if in_quote:
            if ch == in_quote:
                if i + 1 < n and line[i + 1] == in_quote:
                    i += 2
                    continue
                in_quote = None
        else:
            if ch in ("'", '"'):
                in_quote = ch
            elif ch == "!":
                return line[:i]
        i += 1
    return line


def _ends_with_continuation(line: str) -> bool:
    stripped = line.rstrip()
    return stripped.endswith("&")


def _preprocess_fixed(text: str) -> list[tuple[int, str]]:
    logical: list[tuple[int, str]] = []
    for idx, raw in enumerate(text.splitlines(), start=1):
        if not raw.strip():
            continue
        if raw[0] in ("C", "c", "*", "!"):
            continue
        if raw.lstrip().startswith("#"):
            logical.append((idx, raw.strip()))
            continue
        area = raw[:72]
        if len(area) <= 5:
            continue
        cont_char = area[5] if len(area) >= 6 else " "
        code = _strip_free_comment(area[6:]).rstrip()
        if cont_char not in (" ", "0") and logical:
            prev_line, prev_text = logical[-1]
            logical[-1] = (prev_line, f"{prev_text.rstrip()} {code.lstrip()}".strip())
        elif code.strip():
            logical.append((idx, code.strip()))
    return logical


def _preprocess_free(text: str) -> list[tuple[int, str]]:
    logical: list[tuple[int, str]] = []
    continuing = False
    for idx, raw in enumerate(text.splitlines(), start=1):
        if raw.lstrip().startswith("#"):
            logical.append((idx, raw.strip()))
            continuing = False
            continue
        cleaned = _strip_free_comment(raw).rstrip()
        if not cleaned.strip():
            continue
        has_cont = _ends_with_continuation(cleaned)
        body = cleaned[:-1].rstrip() if has_cont else cleaned
        if continuing and logical:
            prev_line, prev_text = logical[-1]
            part = body.lstrip()
            if part.startswith("&"):
                part = part[1:].lstrip()
            logical[-1] = (prev_line, f"{prev_text} {part}".strip())
        else:
            part = body.strip()
            if part.startswith("&"):
                part = part[1:].lstrip()
            if part:
                logical.append((idx, part))
        continuing = has_cont
    return logical


def _split_top_level(text: str, sep: str = ",") -> list[str]:
    parts: list[str] = []
    buf: list[str] = []
    depth = 0
    in_quote: str | None = None
    for ch in text:
        if in_quote:
            buf.append(ch)
            if ch == in_quote:
                in_quote = None
            continue
        if ch in ("'", '"'):
            in_quote = ch
            buf.append(ch)
        elif ch in ("(", "["):
            depth += 1
            buf.append(ch)
        elif ch in (")", "]"):
            depth = max(0, depth - 1)
            buf.append(ch)
        elif ch == sep and depth == 0:
            item = "".join(buf).strip()
            if item:
                parts.append(item)
            buf = []
        else:
            buf.append(ch)
    tail = "".join(buf).strip()
    if tail:
        parts.append(tail)
    return parts


def _parse_params(raw_params: str | None) -> list[str]:
    if not raw_params:
        return []
    return [p.strip().upper() for p in _split_top_level(raw_params) if p.strip()]


def _extract_declared_vars(rest: str) -> list[str]:
    rhs = rest.split("::", 1)[1] if "::" in rest else rest
    if not rhs.strip():
        return []
    # Strip leading kind/length specifiers like *(10) or (KIND=8) when :: is absent
    rhs = re.sub(r"^\s*(?:\*\s*\d+|\([^)]*\))\s*", "", rhs).strip()
    names: list[str] = []
    for item in _split_top_level(rhs):
        lhs = item.split("=", 1)[0].strip()
        m = re.match(r"^([A-Z_][A-Z0-9_]*)\b", lhs, re.IGNORECASE)
        if m:
            names.append(m.group(1).upper())
    return names


def _add_unique(target: list[str], value: str) -> None:
    if value and value not in target:
        target.append(value)


_IF_STMT_RE = re.compile(r"^\s*(?:ELSE\s+IF|IF)\s*\((.+)\)\s*(?:THEN)?\s*$", re.IGNORECASE)
_ELSE_STMT_RE = re.compile(r"^\s*ELSE\s*$", re.IGNORECASE)
_DO_STMT_RE = re.compile(r"^\s*DO\b(.*)$", re.IGNORECASE)
_RET_STOP_RE = re.compile(r"^\s*(RETURN|STOP)\b(.*)$", re.IGNORECASE)


def parse_file(filepath: Path, repo_root: Path) -> dict[str, Any]:
    """Parse a fixed-form or free-form Fortran file into the normalized MinusOne schema."""
    try:
        rel_path = filepath.relative_to(repo_root).as_posix()
    except ValueError:
        rel_path = filepath.name

    module_fallback = filepath.stem.upper()

    try:
        text = _read_fortran_text(filepath)
    except OSError as exc:
        return empty_parse_result(
            rel_path,
            module_fallback,
            language="FORTRAN",
            language_id="fortran",
            parse_error=str(exc),
        )

    is_fixed = filepath.suffix.lower() in FORTRAN_FIXED_EXTS
    return parse_fortran_source(text, rel_path, is_fixed=is_fixed)


def parse_fortran_source(
    text: str,
    rel_path: str,
    *,
    is_fixed: bool | None = None,
) -> dict[str, Any]:
    """Parse Fortran source text (fixed-form or free-form) into normalized schema."""
    module_fallback = Path(rel_path).stem.upper()
    if is_fixed is None:
        is_fixed = Path(rel_path).suffix.lower() in FORTRAN_FIXED_EXTS

    if not text.strip():
        return empty_parse_result(
            rel_path,
            module_fallback,
            language="FORTRAN",
            language_id="fortran",
            empty_file=True,
        )

    logical_lines = _preprocess_fixed(text) if is_fixed else _preprocess_free(text)
    if not logical_lines:
        return empty_parse_result(
            rel_path,
            module_fallback,
            language="FORTRAN",
            language_id="fortran",
            empty_file=True,
        )

    result = empty_parse_result(
        rel_path,
        module_fallback,
        language="FORTRAN",
        language_id="fortran",
    )

    container_stack: list[dict[str, Any]] = []
    active_proc: dict[str, Any] | None = None
    seen_imports: set[tuple[str, int, str]] = set()
    declared_arrays: set[str] = set()
    module_calls: list[str] = []
    module_control_flow: list[dict[str, Any]] = []
    has_program_unit = False
    program_cls: dict[str, Any] | None = None

    def _close_proc(end_line: int) -> None:
        nonlocal active_proc
        if active_proc is not None:
            active_proc["end_line"] = max(active_proc["line"], end_line)
            active_proc = None

    def _record_import(target: str, line_no: int, kind: str) -> None:
        norm = target.upper() if kind == "use" else target.strip()
        key = (norm, line_no, kind)
        if key not in seen_imports:
            seen_imports.add(key)
            result["imports"].append({
                "module": norm,
                "line": line_no,
                "kind": kind,
            })

    def _record_call(target: str) -> None:
        norm = target.upper()
        if active_proc is not None:
            _add_unique(active_proc["calls"], norm)
        else:
            _add_unique(module_calls, norm)

    def _record_step(step: dict[str, Any]) -> None:
        target_cf = active_proc["control_flow"] if active_proc is not None else module_control_flow
        if len(target_cf) < 120:
            target_cf.append(step)

    for line_no, stmt in logical_lines:
        # Handle semicolon-separated statements on a single line
        for sub_stmt in _split_top_level(stmt, sep=";"):
            if not sub_stmt:
                continue

            # 1. END statements
            end_m = _END_STMT_RE.match(sub_stmt)
            if end_m:
                end_kind = (end_m.group(1) or "").upper()
                end_name = (end_m.group(2) or "").upper()
                if not end_kind and end_name in (
                    "IF", "DO", "SELECT", "WHERE", "FORALL", "ASSOCIATE", "BLOCK", "ENUM", "CRITICAL"
                ):
                    continue
                if active_proc is not None and end_kind in ("", "SUBROUTINE", "FUNCTION"):
                    _close_proc(line_no)
                    continue
                if container_stack:
                    top = container_stack.pop()
                    top["end_line"] = max(top["line"], line_no)
                continue

            # 2. USE / INCLUDE / #include
            use_m = _USE_RE.match(sub_stmt)
            if use_m:
                _record_import(use_m.group(1), line_no, "use")
                continue

            inc_m = _INCLUDE_RE.match(sub_stmt)
            if inc_m:
                _record_import(inc_m.group(1), line_no, "include")
                continue

            # 3. PROGRAM / MODULE / SUBMODULE / BLOCK DATA
            submod_m = _SUBMODULE_RE.match(sub_stmt)
            if submod_m:
                parent_mod = submod_m.group(1).upper()
                name = submod_m.group(2).upper()
                cls = {
                    "name": name,
                    "fqn": f"{rel_path}::{name}",
                    "line": line_no,
                    "end_line": line_no,
                    "kind": "submodule",
                    "bases": [parent_mod],
                    "methods": [],
                }
                result["classes"].append(cls)
                container_stack.append(cls)
                if result["module"] == module_fallback:
                    result["module"] = name
                    result["package"] = parent_mod.split(":")[0]
                continue

            prog_m = _PROGRAM_UNIT_RE.match(sub_stmt)
            if prog_m:
                unit_kind = prog_m.group(1).upper().replace(" ", "_")
                name = prog_m.group(2).upper()
                if unit_kind == "PROGRAM":
                    has_program_unit = True
                cls = {
                    "name": name,
                    "fqn": f"{rel_path}::{name}",
                    "line": line_no,
                    "end_line": line_no,
                    "kind": unit_kind.lower(),
                    "methods": [],
                }
                if unit_kind == "PROGRAM":
                    program_cls = cls
                result["classes"].append(cls)
                container_stack.append(cls)
                if result["module"] == module_fallback:
                    result["module"] = name
                    result["package"] = name
                continue

            # 4. TYPE / INTERFACE definitions
            type_m = _TYPE_DEF_RE.match(sub_stmt)
            if type_m:
                attrs = type_m.group(1) or ""
                name = type_m.group(2).upper()
                ext_m = _EXTENDS_RE.search(attrs)
                cls = {
                    "name": name,
                    "fqn": f"{rel_path}::{name}",
                    "line": line_no,
                    "end_line": line_no,
                    "kind": "type",
                    "bases": [ext_m.group(1).upper()] if ext_m else [],
                    "methods": [],
                }
                result["classes"].append(cls)
                container_stack.append(cls)
                continue

            iface_m = _INTERFACE_RE.match(sub_stmt)
            if iface_m:
                name = (iface_m.group(1) or f"INTERFACE_{line_no}").upper()
                cls = {
                    "name": name,
                    "fqn": f"{rel_path}::{name}",
                    "line": line_no,
                    "end_line": line_no,
                    "kind": "interface",
                    "methods": [],
                }
                result["classes"].append(cls)
                container_stack.append(cls)
                continue

            # 5. Procedures: SUBROUTINE / FUNCTION / MODULE PROCEDURE
            sub_m = _SUBROUTINE_RE.match(sub_stmt)
            fn_m = _FUNCTION_RE.match(sub_stmt) if not sub_m else None
            mp_m = _MODULE_PROC_RE.match(sub_stmt) if not (sub_m or fn_m) else None
            if sub_m or fn_m or mp_m:
                _close_proc(line_no - 1)
                if sub_m:
                    pname = sub_m.group(1).upper()
                    params = _parse_params(sub_m.group(2))
                    pkind = "subroutine"
                elif fn_m:
                    pname = fn_m.group(1).upper()
                    params = _parse_params(fn_m.group(2))
                    pkind = "function"
                else:
                    pname = mp_m.group(1).upper()
                    params = []
                    pkind = "module_procedure"

                parent_cls = container_stack[-1] if container_stack else None
                parent_name = parent_cls["name"] if parent_cls else None
                fn_entry: dict[str, Any] = {
                    "name": pname,
                    "fqn": f"{rel_path}::{pname}",
                    "line": line_no,
                    "end_line": line_no,
                    "params": params,
                    "calls": [],
                    "control_flow": [],
                    "kind": pkind,
                    "class_name": parent_name,
                }
                result["functions"].append(fn_entry)
                if parent_cls is not None:
                    parent_cls["methods"].append({
                        "name": pname,
                        "line": line_no,
                        "params": params,
                    })
                if pkind != "module_procedure":
                    active_proc = fn_entry
                continue

            # 6. Variable / COMMON declarations
            common_m = _COMMON_RE.match(sub_stmt)
            if common_m:
                block_name = common_m.group(1).upper()
                for vname in _extract_declared_vars(common_m.group(2)):
                    result["variables"].append({
                        "name": vname,
                        "fqn": f"{rel_path}::{vname}#{line_no}",
                        "line": line_no,
                        "end_line": line_no,
                        "type": f"COMMON/{block_name}/",
                        "scope": active_proc["name"] if active_proc else "module",
                    })
                continue

            decl_m = _DECL_RE.match(sub_stmt)
            if decl_m:
                raw_type = decl_m.group(1).upper()
                type_name = decl_m.group(2) or decl_m.group(3)
                norm_type = f"TYPE({type_name.upper()})" if type_name else raw_type
                rest = decl_m.group(4) or ""
                if raw_type == "PARAMETER":
                    s_rest = rest.strip()
                    if s_rest.startswith("(") and s_rest.endswith(")"):
                        rest = s_rest[1:-1]
                if "DIMENSION" in rest.upper():
                    for vname in _extract_declared_vars(rest):
                        declared_arrays.add(vname)
                for vname in _extract_declared_vars(rest):
                    if "(" in rest:
                        declared_arrays.add(vname)
                    result["variables"].append({
                        "name": vname,
                        "fqn": f"{rel_path}::{vname}#{line_no}",
                        "line": line_no,
                        "end_line": line_no,
                        "type": norm_type,
                        "scope": active_proc["name"] if active_proc else "module",
                    })
                continue

            # 7. Control-flow statements (IF/ELSE, DO, RETURN/STOP) and CALL detection
            if_m = _IF_STMT_RE.match(sub_stmt)
            if if_m:
                _record_step({
                    "type": "condition",
                    "label": f"IF ({if_m.group(1).strip()[:56]})",
                    "line": line_no,
                })
            elif _ELSE_STMT_RE.match(sub_stmt):
                _record_step({"type": "condition", "label": "ELSE", "line": line_no})
            elif (do_m := _DO_STMT_RE.match(sub_stmt)):
                _record_step({
                    "type": "loop",
                    "label": f"DO {do_m.group(1).strip()[:56]}".strip(),
                    "line": line_no,
                })
            elif (ret_m := _RET_STOP_RE.match(sub_stmt)):
                _record_step({
                    "type": "return",
                    "label": f"{ret_m.group(1).upper()} {ret_m.group(2).strip()[:40]}".strip(),
                    "line": line_no,
                })

            for call_m in _CALL_STMT_RE.finditer(sub_stmt):
                cname = call_m.group(1).upper()
                _record_call(cname)
                _record_step({
                    "type": "function_call",
                    "label": f"CALL {cname}",
                    "call_name": cname,
                    "line": line_no,
                })

            for fn_call_m in _FN_CALL_RE.finditer(sub_stmt):
                cname = fn_call_m.group(1).upper()
                if cname in _NON_CALL_KEYWORDS or cname in declared_arrays:
                    continue
                if active_proc and cname == active_proc["name"]:
                    continue
                _record_call(cname)

    last_line = logical_lines[-1][0]
    _close_proc(last_line)
    while container_stack:
        top = container_stack.pop()
        top["end_line"] = max(top["line"], last_line)

    if program_cls is not None:
        if module_calls:
            program_cls["calls"] = list(module_calls)
        if module_control_flow:
            program_cls["control_flow"] = list(module_control_flow)

    if module_calls and not result["functions"]:
        fallback_name = result["module"] or module_fallback
        result["functions"].append({
            "name": fallback_name,
            "fqn": f"{rel_path}::{fallback_name}",
            "line": logical_lines[0][0],
            "end_line": last_line,
            "params": [],
            "calls": module_calls,
            "control_flow": module_control_flow,
            "kind": "program",
            "class_name": None,
        })

    result["is_entry_point"] = has_program_unit
    return result
