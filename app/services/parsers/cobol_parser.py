"""Resilient pure-Python COBOL parser (fixed-format & free-format)."""

from __future__ import annotations

import re
from pathlib import Path
from typing import Any

from app.services.parsers.base import empty_parse_result

COBOL_EXTS = (".cob", ".cbl", ".cpy", ".pco", ".cobol")

# Reserved COBOL verbs / scope terminators that must never be misread as paragraph names
_NON_PARAGRAPH_KEYWORDS = frozenset({
    "ACCEPT", "ADD", "ALLOCATE", "ALTER", "CALL", "CANCEL", "CLOSE", "COMPUTE",
    "CONTINUE", "COPY", "DELETE", "DISPLAY", "DIVIDE", "ELSE", "END-ADD",
    "END-CALL", "END-COMPUTE", "END-DELETE", "END-DIVIDE", "END-EVALUATE",
    "END-EXEC", "END-IF", "END-MULTIPLY", "END-OF-PAGE", "END-PERFORM",
    "END-READ", "END-RECEIVE", "END-RETURN", "END-REWRITE", "END-SEARCH",
    "END-START", "END-STRING", "END-SUBTRACT", "END-UNSTRING", "END-WRITE",
    "ENTRY", "EVALUATE", "EXEC", "EXIT", "FREE", "GENERATE", "GO", "GOBACK",
    "IF", "INITIALIZE", "INITIATE", "INSPECT", "INVOKE", "MERGE", "MOVE",
    "MULTIPLY", "NEXT", "OPEN", "PERFORM", "READ", "READY", "RECEIVE",
    "RELEASE", "RETURN", "REWRITE", "SEARCH", "SEND", "SET", "SORT", "START",
    "STOP", "STRING", "SUBTRACT", "TERMINATE", "THEN", "UNSTRING", "USE",
    "WHEN", "WRITE",
})

_DIVISION_RE = re.compile(
    r"^\s*(IDENTIFICATION|ID|ENVIRONMENT|DATA|PROCEDURE)\s+DIVISION\b(.*)$",
    re.IGNORECASE,
)
_SECTION_RE = re.compile(
    r"^\s*([A-Z0-9][A-Z0-9_-]*)\s+SECTION\s*\.?\s*$",
    re.IGNORECASE,
)
_PROGRAM_ID_RE = re.compile(
    r"^\s*(?:PROGRAM-ID|CLASS-ID)\s*\.?\s+([A-Z0-9][A-Z0-9_-]*)\b",
    re.IGNORECASE,
)
_END_PROGRAM_RE = re.compile(
    r"^\s*END\s+(?:PROGRAM|CLASS)\s+([A-Z0-9][A-Z0-9_-]*)\b",
    re.IGNORECASE,
)
_DATA_ITEM_RE = re.compile(
    r"^\s*(0[1-9]|[1-4][0-9]|66|77|88)\s+([A-Z0-9][A-Z0-9_-]*|FILLER)\b(.*)$",
    re.IGNORECASE,
)
_PIC_RE = re.compile(
    r"\b(?:PIC|PICTURE)(?:\s+IS)?\s+([^\s.]+)",
    re.IGNORECASE,
)
_USAGE_RE = re.compile(
    r"\b(?:USAGE(?:\s+IS)?\s+)?(BINARY|COMP(?:-[1-5X])?|COMPUTATIONAL(?:-[1-5X])?|DISPLAY(?:-[1-9])?|INDEX|PACKED-DECIMAL|POINTER|FUNCTION-POINTER|PROCEDURE-POINTER)\b",
    re.IGNORECASE,
)
_REDEFINES_RE = re.compile(
    r"\bREDEFINES\s+([A-Z0-9][A-Z0-9_-]*)\b",
    re.IGNORECASE,
)
_PARAGRAPH_RE = re.compile(
    r"^\s*([A-Z0-9][A-Z0-9_-]*)\s*\.\s*(.*)$",
    re.IGNORECASE,
)
_COPY_RE = re.compile(
    r"\bCOPY\s+(?:['\"]([^'\"]+)['\"]|([A-Z0-9][A-Z0-9_.-]*))(?:\s+(?:OF|IN)\s+(?:['\"]([^'\"]+)['\"]|([A-Z0-9][A-Z0-9_.-]*)))?",
    re.IGNORECASE,
)
_CALL_RE = re.compile(
    r"\bCALL\s+(?:['\"]([^'\"]+)['\"]|([A-Z0-9][A-Z0-9_-]*)\b)",
    re.IGNORECASE,
)
_PERFORM_RE = re.compile(
    r"\bPERFORM\s+([A-Z0-9][A-Z0-9_-]*)(?:\s+(?:THRU|THROUGH)\s+([A-Z0-9][A-Z0-9_-]*))?",
    re.IGNORECASE,
)
_GOTO_RE = re.compile(
    r"\bGO(?:\s+TO|TO)\s+([A-Z0-9][A-Z0-9_-]*)\b",
    re.IGNORECASE,
)
_EXEC_SQL_INCLUDE_RE = re.compile(
    r"\bEXEC\s+SQL\s+INCLUDE\s+([A-Z0-9][A-Z0-9_-]*)\b",
    re.IGNORECASE,
)
_EXEC_CICS_RE = re.compile(
    r"\bEXEC\s+CICS\s+([A-Z0-9][A-Z0-9_-]*)\b",
    re.IGNORECASE,
)
_SOURCE_FORMAT_RE = re.compile(
    r"^\s*>>\s*SOURCE\s+(?:FORMAT\s+(?:IS\s+)?)?(FREE|FIXED)\b",
    re.IGNORECASE,
)
_FREE_HINT_RE = re.compile(
    r"^(?:\*>|>>|IDENTIFICATION\s+DIVISION|PROGRAM-ID\b|DATA\s+DIVISION|PROCEDURE\s+DIVISION|0[1-9]\s+|77\s+|88\s+|COPY\s+|EXEC\s+)",
    re.IGNORECASE,
)


def _read_cobol_text(filepath: Path) -> str:
    raw = filepath.read_bytes()
    for encoding in ("utf-8-sig", "utf-8", "cp1252", "latin-1"):
        try:
            return raw.decode(encoding)
        except UnicodeDecodeError:
            continue
    return raw.decode("latin-1", errors="replace")


def _strip_inline_free_comment(line: str) -> str:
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
            elif ch == "*" and i + 1 < n and line[i + 1] == ">":
                return line[:i]
        i += 1
    return line


def _has_unclosed_quote(text: str) -> str | None:
    in_quote: str | None = None
    i = 0
    n = len(text)
    while i < n:
        ch = text[i]
        if in_quote:
            if ch == in_quote:
                if i + 1 < n and text[i + 1] == in_quote:
                    i += 2
                    continue
                in_quote = None
        elif ch in ("'", '"'):
            in_quote = ch
        i += 1
    return in_quote


def _detect_initial_format(lines: list[str]) -> str:
    for line in lines[:40]:
        fmt_match = _SOURCE_FORMAT_RE.match(line)
        if fmt_match:
            return fmt_match.group(1).upper()
        stripped = line.lstrip()
        if not stripped:
            continue
        if _FREE_HINT_RE.match(line):
            return "FREE"
        if len(line) >= 7 and line[6] in ("*", "/", "-", " "):
            return "FIXED"
    return "FIXED"


def _preprocess_lines(text: str) -> list[tuple[int, str]]:
    """Normalize fixed/free-format COBOL into (1-indexed line_no, code_text) entries."""
    raw_lines = text.splitlines()
    fmt = _detect_initial_format(raw_lines)
    logical_lines: list[tuple[int, str]] = []

    for idx, raw in enumerate(raw_lines, start=1):
        fmt_match = _SOURCE_FORMAT_RE.match(raw)
        if fmt_match:
            fmt = fmt_match.group(1).upper()
            continue

        if fmt == "FREE":
            cleaned = _strip_inline_free_comment(raw).rstrip()
            if cleaned.strip():
                logical_lines.append((idx, cleaned))
            continue

        # Fixed-format: cols 1-6 sequence area, col 7 indicator, cols 8-72 code, cols 73-80 ignored
        area = raw[:72]
        if len(area) < 7:
            continue
        indicator = area[6]
        if indicator in ("*", "/", "d", "D"):
            continue

        code_part = area[7:72]
        if indicator == "-" and logical_lines:
            prev_line_no, prev_text = logical_lines[-1]
            open_quote = _has_unclosed_quote(prev_text)
            cont = code_part.lstrip()
            if open_quote and cont.startswith(open_quote):
                cont = cont[1:]
                merged = prev_text.rstrip() + cont
            elif open_quote:
                merged = prev_text + cont
            else:
                merged = f"{prev_text.rstrip()} {cont}" if cont else prev_text
            logical_lines[-1] = (prev_line_no, merged)
        else:
            if code_part.strip():
                logical_lines.append((idx, _strip_inline_free_comment(code_part).rstrip()))

    return logical_lines


def _add_unique(target: list[str], value: str) -> None:
    if value and value not in target:
        target.append(value)


def parse_file(filepath: Path, repo_root: Path) -> dict[str, Any]:
    """Parse a COBOL source or copybook file into the normalized MinusOne schema."""
    try:
        rel_path = filepath.relative_to(repo_root).as_posix()
    except ValueError:
        rel_path = filepath.name

    module_fallback = filepath.stem.upper()

    try:
        text = _read_cobol_text(filepath)
    except OSError as exc:
        return empty_parse_result(
            rel_path,
            module_fallback,
            language="COBOL",
            language_id="cobol",
            parse_error=str(exc),
        )

    if not text.strip():
        return empty_parse_result(
            rel_path,
            module_fallback,
            language="COBOL",
            language_id="cobol",
            empty_file=True,
        )

    logical_lines = _preprocess_lines(text)
    if not logical_lines:
        return empty_parse_result(
            rel_path,
            module_fallback,
            language="COBOL",
            language_id="cobol",
            empty_file=True,
        )

    result = empty_parse_result(
        rel_path,
        module_fallback,
        language="COBOL",
        language_id="cobol",
    )

    program_id: str | None = None
    program_start_line: int | None = None
    current_division: str | None = None
    current_section: str | None = None
    has_linkage_using = False
    has_stop_or_goback = False

    functions: list[dict[str, Any]] = []
    sections: list[dict[str, Any]] = []
    active_unit: dict[str, Any] | None = None
    active_section: dict[str, Any] | None = None
    module_calls: list[str] = []
    seen_imports: set[tuple[str, int, str]] = set()

    def _close_active_unit(end_line: int) -> None:
        nonlocal active_unit
        if active_unit is not None:
            active_unit["end_line"] = max(active_unit["line"], end_line)
            active_unit = None

    def _close_active_section(end_line: int) -> None:
        nonlocal active_section
        if active_section is not None:
            active_section["end_line"] = max(active_section["line"], end_line)
            active_section = None

    def _record_import(
        target: str,
        line_no: int,
        kind: str,
        *,
        is_dynamic: bool = False,
    ) -> None:
        norm = target.upper()
        key = (norm, line_no, kind)
        if key not in seen_imports:
            seen_imports.add(key)
            entry: dict[str, Any] = {
                "module": norm,
                "line": line_no,
                "kind": kind,
            }
            if is_dynamic:
                entry["is_dynamic"] = True
            result["imports"].append(entry)

    def _record_call(target: str) -> None:
        norm = target.upper()
        if active_unit is not None:
            _add_unique(active_unit["calls"], norm)
        else:
            _add_unique(module_calls, norm)

    for line_no, line_text in logical_lines:
        upper_line = line_text.upper()

        # 1. Division transitions
        div_match = _DIVISION_RE.match(line_text)
        if div_match:
            _close_active_unit(line_no - 1)
            _close_active_section(line_no - 1)
            div_name = div_match.group(1).upper()
            current_division = "IDENTIFICATION" if div_name == "ID" else div_name
            current_section = None
            if current_division == "PROCEDURE" and "USING" in div_match.group(2).upper():
                has_linkage_using = True
            continue

        # 2. PROGRAM-ID / CLASS-ID / END PROGRAM
        prog_match = _PROGRAM_ID_RE.match(line_text)
        if prog_match:
            prog_name = prog_match.group(1).upper()
            if program_id is None:
                program_id = prog_name
                program_start_line = line_no
                result["module"] = prog_name
                result["package"] = prog_name
            result["classes"].append({
                "name": prog_name,
                "fqn": f"{rel_path}::{prog_name}",
                "line": line_no,
                "end_line": line_no,
                "kind": "program",
                "methods": [],
            })
            continue

        end_prog_match = _END_PROGRAM_RE.match(line_text)
        if end_prog_match:
            _close_active_unit(line_no - 1)
            _close_active_section(line_no - 1)
            end_name = end_prog_match.group(1).upper()
            for cls in reversed(result["classes"]):
                if cls["name"] == end_name:
                    cls["end_line"] = line_no
                    break
            continue

        # 3. Section headers
        sec_match = _SECTION_RE.match(line_text)
        if sec_match:
            sec_name = sec_match.group(1).upper()
            if current_division == "PROCEDURE":
                _close_active_unit(line_no - 1)
                _close_active_section(line_no - 1)
                current_section = sec_name
                active_section = {
                    "name": sec_name,
                    "fqn": f"{rel_path}::{sec_name}",
                    "line": line_no,
                    "end_line": line_no,
                    "kind": "section",
                }
                sections.append(active_section)
            else:
                current_section = sec_name
            continue

        # 4. COPY / EXEC SQL INCLUDE / EXEC CICS (can appear in any division)
        for copy_match in _COPY_RE.finditer(line_text):
            copybook = (copy_match.group(1) or copy_match.group(2) or "").rstrip(".")
            if copybook:
                _record_import(copybook, line_no, "copybook")

        for sql_inc in _EXEC_SQL_INCLUDE_RE.finditer(line_text):
            _record_import(sql_inc.group(1), line_no, "sql_include")

        for cics_match in _EXEC_CICS_RE.finditer(line_text):
            cics_cmd = f"CICS:{cics_match.group(1).upper()}"
            _record_call(cics_cmd)

        # 5. DATA DIVISION items (01-49, 66, 77, 88)
        if current_division in ("DATA", None):
            data_match = _DATA_ITEM_RE.match(line_text)
            if data_match:
                level = data_match.group(1)
                var_name = data_match.group(2).upper()
                rest = data_match.group(3) or ""
                pic_match = _PIC_RE.search(rest)
                usage_match = _USAGE_RE.search(rest)
                redef_match = _REDEFINES_RE.search(rest)
                pic_val = pic_match.group(1).upper() if pic_match else None
                usage_val = usage_match.group(1).upper() if usage_match else None
                redef_val = redef_match.group(1).upper() if redef_match else None
                result["variables"].append({
                    "name": var_name,
                    "fqn": f"{rel_path}::{var_name}#{line_no}",
                    "line": line_no,
                    "end_line": line_no,
                    "level": level,
                    "section": current_section,
                    "pic": pic_val,
                    "usage": usage_val,
                    "redefines": redef_val,
                    "type": pic_val or usage_val or f"LEVEL-{level}",
                })
                continue

        # 6. PROCEDURE DIVISION paragraphs and control-flow/call extraction
        if current_division == "PROCEDURE":
            para_match = _PARAGRAPH_RE.match(line_text)
            if para_match:
                candidate = para_match.group(1).upper()
                trailing = para_match.group(2).strip()
                if (
                    candidate not in _NON_PARAGRAPH_KEYWORDS
                    and not candidate.isdigit()
                    and (not trailing or trailing.startswith("*>"))
                ):
                    _close_active_unit(line_no - 1)
                    active_unit = {
                        "name": candidate,
                        "fqn": f"{rel_path}::{candidate}",
                        "line": line_no,
                        "end_line": line_no,
                        "calls": [],
                        "params": [],
                        "kind": "paragraph",
                        "section": current_section,
                    }
                    functions.append(active_unit)
                    continue

            if re.search(r"\b(?:STOP\s+RUN|GOBACK)\b", upper_line):
                has_stop_or_goback = True

            for perf_match in _PERFORM_RE.finditer(line_text):
                target = perf_match.group(1).upper()
                if target not in ("UNTIL", "VARYING", "WITH", "TIMES") and not target.isdigit():
                    _record_call(target)
                    thru_target = perf_match.group(2)
                    if thru_target and active_unit is not None:
                        active_unit.setdefault("thru_ranges", []).append({
                            "from": target,
                            "to": thru_target.upper(),
                            "line": line_no,
                        })

            for goto_match in _GOTO_RE.finditer(line_text):
                target = goto_match.group(1).upper()
                if target not in _NON_PARAGRAPH_KEYWORDS:
                    _record_call(target)

            for call_match in _CALL_RE.finditer(line_text):
                static_callee = call_match.group(1)
                dynamic_callee = call_match.group(2)
                callee = static_callee or dynamic_callee
                if callee:
                    _record_import(
                        callee,
                        line_no,
                        "call",
                        is_dynamic=bool(dynamic_callee and not static_callee),
                    )
                    _record_call(callee)

    last_line = logical_lines[-1][0]
    _close_active_unit(last_line)
    _close_active_section(last_line)

    if result["classes"]:
        for cls in result["classes"]:
            if cls["end_line"] == cls["line"] and program_start_line is not None:
                cls["end_line"] = last_line
        result["classes"][0]["methods"] = [
            {"name": fn["name"], "line": fn["line"], "params": fn["params"]}
            for fn in functions
        ]

    if module_calls and not functions:
        fallback_name = program_id or module_fallback
        functions.append({
            "name": fallback_name,
            "fqn": f"{rel_path}::{fallback_name}",
            "line": program_start_line or logical_lines[0][0],
            "end_line": last_line,
            "calls": module_calls,
            "params": [],
            "kind": "program",
            "section": None,
        })

    result["functions"] = functions
    result["sections"] = sections
    result["is_entry_point"] = bool(program_id and has_stop_or_goback and not has_linkage_using)
    return result
