"""Shared Tree-sitter utilities for MinusOne C and C++ structural parsers."""

from __future__ import annotations

import re
import threading
from pathlib import Path
from typing import Any

MAX_AST_NODES = 150_000
MAX_EXTRACTED_ITEMS = 500
MAX_IDENTIFIER_CHARS = 256
MAX_CALLS_PER_SYMBOL = 200
MAX_CONTROL_STEPS = 120
MAX_CONTROL_DEPTH = 64
MAX_ERROR_REPORTS = 5

C_SOURCE_EXTS = (".c",)
C_HEADER_EXTS = (".h",)
C_EXTS = C_SOURCE_EXTS + C_HEADER_EXTS

CPP_SOURCE_EXTS = (".cpp", ".cc", ".cxx")
CPP_HEADER_EXTS = (".hpp", ".hh", ".hxx")
CPP_EXTS = CPP_SOURCE_EXTS + CPP_HEADER_EXTS

_C_NON_CALL_KEYWORDS = {
    "sizeof", "alignof", "_Alignof", "offsetof", "typeof", "__typeof__",
    "__alignof__", "__attribute__", "__extension__", "__declspec",
    "if", "else", "for", "while", "do", "switch", "case", "default",
    "return", "goto", "break", "continue",
}

_CPP_NON_CALL_KEYWORDS = _C_NON_CALL_KEYWORDS | {
    "decltype", "noexcept", "typeid", "static_cast", "dynamic_cast",
    "const_cast", "reinterpret_cast", "static_assert", "co_await",
    "co_return", "co_yield", "new", "delete", "throw", "catch", "try",
}

_CPP_HEADER_MARKER_RE = re.compile(
    r"(?:^|\n)\s*(?:"
    r"template\s*<"
    r"|namespace\s+[A-Za-z_]"
    r"|using\s+namespace\s+"
    r"|class\s+[A-Za-z_]"
    r"|struct\s+[A-Za-z_][^{;]*:\s*(?:public|protected|private|virtual)\s+"
    r"|(?:public|protected|private)\s*:"
    r"|virtual\s+"
    r"|constexpr\s+"
    r"|inline\s+namespace\s+"
    r"|#include\s*<(?:iostream|iomanip|fstream|sstream|vector|string|string_view|map|unordered_map|"
    r"set|unordered_set|list|deque|queue|stack|array|span|tuple|pair|optional|variant|any|memory|"
    r"algorithm|functional|utility|type_traits|concepts|ranges|chrono|thread|mutex|atomic|future|"
    r"condition_variable|filesystem|exception|stdexcept|cmath|cstdio|cstdlib|cstring|cstdint|"
    r"cstddef|cassert|climits|cfloat|numeric|iterator|regex|random|bitset|complex|valarray|"
    r"shared_mutex|format|expected|source_location)>"
    r")",
    re.MULTILINE,
)

_CPP_HEADER_SCOPE_RE = re.compile(r"\b[A-Za-z_]\w*\s*::\s*[A-Za-z_~]\w*")
_COMMENT_STRIP_RE = re.compile(r"//[^\n]*|/\*[\s\S]*?\*/")
_STRING_STRIP_RE = re.compile(r'"(?:\\.|[^"\\\n])*"|\'(?:\\.|[^\'\\\n])*\'')

_LOCK = threading.Lock()
_C_LANGUAGE: Any = None
_CPP_LANGUAGE: Any = None


def _get_c_language() -> Any:
    global _C_LANGUAGE
    if _C_LANGUAGE is None:
        with _LOCK:
            if _C_LANGUAGE is None:
                import tree_sitter
                import tree_sitter_c

                _C_LANGUAGE = tree_sitter.Language(tree_sitter_c.language())
    return _C_LANGUAGE


def _get_cpp_language() -> Any:
    global _CPP_LANGUAGE
    if _CPP_LANGUAGE is None:
        with _LOCK:
            if _CPP_LANGUAGE is None:
                import tree_sitter
                import tree_sitter_cpp

                _CPP_LANGUAGE = tree_sitter.Language(tree_sitter_cpp.language())
    return _CPP_LANGUAGE


def parse_c_tree(source_bytes: bytes) -> Any:
    import tree_sitter

    parser = tree_sitter.Parser(_get_c_language())
    return parser.parse(source_bytes)


def parse_cpp_tree(source_bytes: bytes) -> Any:
    import tree_sitter

    parser = tree_sitter.Parser(_get_cpp_language())
    return parser.parse(source_bytes)


def node_text(node: Any, source_bytes: bytes, limit: int | None = None) -> str:
    if node is None:
        return ""
    text = source_bytes[node.start_byte : node.end_byte].decode("utf-8", errors="replace").strip()
    if limit is not None and len(text) > limit:
        return text[:limit]
    return text


def compact_text(node: Any, source_bytes: bytes, limit: int = MAX_IDENTIFIER_CHARS) -> str:
    return " ".join(node_text(node, source_bytes).split())[:limit]


def safe_name(value: str, limit: int = MAX_IDENTIFIER_CHARS) -> str:
    return " ".join((value or "").split())[:limit]


def line_span(node: Any) -> tuple[int, int]:
    start = int(node.start_point.row) + 1
    end = int(node.end_point.row) + 1
    return start, max(start, end)


def module_name_for_path(rel_path: str) -> str:
    """Convert a POSIX relative C/C++ path to a stable dot-separated module ID."""
    path = rel_path.replace("\\", "/")
    lower = path.lower()
    for ext in (*CPP_EXTS, *C_EXTS):
        if lower.endswith(ext):
            path = path[: -len(ext)]
            break
    return path.replace("/", ".")


def package_for_module(module_path: str) -> str | None:
    return module_path.rsplit(".", 1)[0] if "." in module_path else None


def is_cpp_header(source: str, filepath: Path | None = None) -> bool:
    """Determine whether a `.h` header file should be parsed as C++ rather than C.

    Checks sibling source files first (`.cpp`/`.cc`/`.cxx` without `.c`), then
    scans comment-stripped header contents for unambiguous C++ syntax markers.
    """
    if filepath is not None:
        ext = filepath.suffix.lower()
        if ext in CPP_EXTS:
            return True
        if ext in C_SOURCE_EXTS:
            return False
        if ext in C_HEADER_EXTS:
            stem = filepath.stem
            parent = filepath.parent
            try:
                has_c_sibling = (parent / f"{stem}.c").is_file()
                has_cpp_sibling = any(
                    (parent / f"{stem}{cext}").is_file() for cext in CPP_SOURCE_EXTS
                )
                if has_cpp_sibling and not has_c_sibling:
                    return True
                if has_c_sibling and not has_cpp_sibling:
                    # Only override if header explicitly uses C++ syntax
                    pass
            except OSError:
                pass

    stripped = _COMMENT_STRIP_RE.sub("\n", source)
    if _CPP_HEADER_MARKER_RE.search(stripped):
        return True
    no_strings = _STRING_STRIP_RE.sub('""', stripped)
    # Exclude preprocessor lines before checking `::`
    code_lines = "\n".join(
        line for line in no_strings.splitlines() if not line.lstrip().startswith("#")
    )
    if _CPP_HEADER_SCOPE_RE.search(code_lines):
        return True
    return False


def collect_syntax_errors(root: Any, source_bytes: bytes) -> str | None:
    """Inspect a Tree-sitter root node for ERROR/MISSING nodes within a strict bound."""
    if not getattr(root, "has_error", False):
        return None

    findings: list[str] = []
    stack = [root]
    visited = 0
    while stack and visited < MAX_AST_NODES and len(findings) < MAX_ERROR_REPORTS:
        node = stack.pop()
        visited += 1
        if node.type == "ERROR":
            ln = int(node.start_point.row) + 1
            snippet = compact_text(node, source_bytes, 48)
            detail = f"line {ln}: near '{snippet}'" if snippet else f"line {ln}"
            findings.append(detail)
            continue
        if getattr(node, "is_missing", False):
            ln = int(node.start_point.row) + 1
            findings.append(f"line {ln}: missing {node.type}")
            continue
        if getattr(node, "has_error", False):
            for child in reversed(node.children):
                if getattr(child, "has_error", False) or child.type == "ERROR" or getattr(child, "is_missing", False):
                    stack.append(child)

    if not findings:
        return "Syntax error detected during Tree-sitter parse."
    return "Syntax error (" + "; ".join(findings) + ")"


_OBJECT_DEFINE_RE = re.compile(
    r"^\s*#\s*define\s+([A-Za-z_][A-Za-z0-9_]*)(?:[ \t]+(.+?))?\s*$"
)
_PREPROC_COND_RE = re.compile(r"^\s*#\s*(?:if|ifdef|ifndef|elif|else|endif)\b")
_UNCLOSED_INCLUDE_RE = re.compile(r'^\s*#\s*include\s*(?:<[^>]*$|"(?:\\.|[^"])*$)')
_ALL_CAPS_MACRO_RE = re.compile(r"\b([A-Z][A-Z0-9_]{2,})\b")

_BUILTIN_CPP_ATTR_MACROS: dict[str, str] = {
    "JNIEXPORT": "",
    "JNICALL": "",
    "WINAPI": "",
    "APIENTRY": "",
    "CALLBACK": "",
}


def extract_object_macros(source: str) -> dict[str, str]:
    """Extract single-line object-like `#define NAME [expansion]` macros safely.

    Excludes function-like macros (`#define FOO(x)`) and multi-line continuations.
    """
    macros: dict[str, str] = {}
    for line in source.splitlines():
        if line.rstrip().endswith("\\"):
            continue
        m = _OBJECT_DEFINE_RE.match(line)
        if not m:
            continue
        name = m.group(1)
        raw_val = (m.group(2) or "").strip()
        # Strip trailing // or /* */ comment on the #define line
        if "//" in raw_val:
            raw_val = raw_val.split("//", 1)[0].strip()
        if "/*" in raw_val:
            raw_val = re.sub(r"/\*.*?\*/", "", raw_val).strip()
        # Only expand structural/namespace/qualifier macros or empty attribute macros
        # (never expand numeric/string constants that aren't structural)
        if (
            raw_val == ""
            or "namespace" in raw_val
            or raw_val in ("{", "}")
            or raw_val.endswith("{")
            or raw_val.startswith("}")
            or any(kw in raw_val for kw in ("extern", "inline", "static", "virtual", "override", "final", "noexcept"))
        ):
            macros[name] = raw_val
    return macros


def preprocess_cpp_for_tree_sitter(
    source: str,
    *,
    extra_macros: dict[str, str] | None = None,
) -> tuple[str, list[dict[str, Any]]]:
    """Non-destructive, line-preserving macro adaptation for Tree-sitter C++ parsing.

    Preserves exact 1-to-1 line numbering so all AST source coordinates map back
    to the untouched original source text.
    """
    macros = dict(_BUILTIN_CPP_ATTR_MACROS)
    if extra_macros:
        macros.update(extra_macros)
    macros.update(extract_object_macros(source))

    if not macros:
        return source, []

    macro_pattern = re.compile(
        r"\b(" + "|".join(re.escape(k) for k in sorted(macros.keys(), key=len, reverse=True)) + r")\b"
    )
    applied: list[dict[str, Any]] = []
    out_lines: list[str] = []
    in_block_comment = False

    for idx, line in enumerate(source.splitlines(keepends=False), start=1):
        stripped = line.lstrip()
        if in_block_comment:
            out_lines.append(line)
            if "*/" in line:
                in_block_comment = False
            continue
        if stripped.startswith("/*") and "*/" not in stripped:
            in_block_comment = True
            out_lines.append(line)
            continue
        if stripped.startswith("#") or stripped.startswith("//"):
            out_lines.append(line)
            continue

        # Avoid replacing inside string literals by splitting on quoted segments
        parts = re.split(r'("(?:\\.|[^"\\])*"|\'(?:\\.|[^\'\\])*\')', line)
        changed = False
        for pi in range(0, len(parts), 2):
            seg = parts[pi]
            if not seg:
                continue

            def _sub(match: re.Match[str]) -> str:
                nonlocal changed
                mname = match.group(1)
                exp = macros.get(mname, mname)
                if exp != mname:
                    changed = True
                    applied.append({"macro": mname, "expansion": exp, "line": idx})
                return exp

            parts[pi] = macro_pattern.sub(_sub, seg)

        new_line = "".join(parts)
        # Collapse extra spaces left by empty attribute macro removals without altering line count
        if changed:
            new_line = re.sub(r" {2,}", " ", new_line).rstrip()
        out_lines.append(new_line)

    # Preserve trailing newline presence
    result = "\n".join(out_lines)
    if source.endswith("\n"):
        result += "\n"
    return result, applied


def classify_cpp_syntax_errors(
    root: Any,
    source_bytes: bytes,
    original_source: str,
) -> tuple[str | None, list[dict[str, Any]]]:
    """Classify Tree-sitter ERROR/MISSING nodes into genuine vs non-genuine categories.

    Categories:
      - ``genuine_syntax_error``: Real syntax defect (e.g. unclosed #include <...)
      - ``conditional_compilation_uncertainty``: Inside/spanning #if/#ifdef/#endif
      - ``likely_parser_limitation``: Unexpanded ALL_CAPS macro or attribute qualifier
      - ``unsupported_construct``: C++20/23 modules or compiler extensions
    """
    orig_lines = original_source.splitlines()
    diagnostics: list[dict[str, Any]] = []
    seen_lines: set[int] = set()

    # Always check preprocessor include lines directly (Tree-sitter sometimes absorbs unclosed <...)
    for idx, raw_line in enumerate(orig_lines, start=1):
        if _UNCLOSED_INCLUDE_RE.match(raw_line):
            seen_lines.add(idx)
            diagnostics.append({
                "category": "genuine_syntax_error",
                "line": idx,
                "snippet": raw_line.strip()[:64],
                "message": f"line {idx}: unclosed #include directive '{raw_line.strip()[:48]}'",
            })

    if getattr(root, "has_error", False):
        # Track lines inside #if / #ifdef / #ifndef blocks
        cond_lines: set[int] = set()
        cond_depth = 0
        for idx, raw_line in enumerate(orig_lines, start=1):
            if _PREPROC_COND_RE.match(raw_line):
                low = raw_line.lstrip()[1:].lstrip()
                if low.startswith(("if", "ifdef", "ifndef")):
                    cond_depth += 1
                elif low.startswith("endif"):
                    cond_depth = max(0, cond_depth - 1)
                cond_lines.add(idx)
            elif cond_depth > 0:
                cond_lines.add(idx)

        stack = [root]
        visited = 0
        while stack and visited < MAX_AST_NODES and len(diagnostics) < MAX_ERROR_REPORTS + 4:
            node = stack.pop()
            visited += 1
            if node.type == "ERROR" or getattr(node, "is_missing", False):
                ln = int(node.start_point.row) + 1
                end_ln = int(node.end_point.row) + 1
                if ln in seen_lines:
                    continue
                seen_lines.add(ln)
                snippet = compact_text(node, source_bytes, 48)
                orig_line = orig_lines[ln - 1] if 0 < ln <= len(orig_lines) else ""

                if _UNCLOSED_INCLUDE_RE.match(orig_line):
                    cat = "genuine_syntax_error"
                    msg = f"line {ln}: unclosed #include directive '{orig_line.strip()[:48]}'"
                elif any(kw in orig_line for kw in ("export module", "import ", "__asm__", "__attribute__", "__declspec")):
                    cat = "unsupported_construct"
                    msg = f"line {ln}: unsupported construct near '{snippet}'"
                elif ln in cond_lines and end_ln in cond_lines:
                    cat = "conditional_compilation_uncertainty"
                    msg = f"line {ln}: conditional compilation block near '{snippet}'"
                elif (
                    not _PREPROC_COND_RE.match(orig_line)
                    and end_ln - ln <= 1
                    and _ALL_CAPS_MACRO_RE.search(orig_line)
                ):
                    cat = "likely_parser_limitation"
                    msg = f"line {ln}: unexpanded macro near '{snippet}'"
                else:
                    cat = "genuine_syntax_error"
                    msg = (
                        f"line {ln}: missing {node.type}"
                        if getattr(node, "is_missing", False)
                        else (f"line {ln}: near '{snippet}'" if snippet else f"line {ln}")
                    )

                diagnostics.append({
                    "category": cat,
                    "line": ln,
                    "snippet": snippet,
                    "message": msg,
                })
                continue

            if getattr(node, "has_error", False):
                for child in reversed(node.children):
                    if getattr(child, "has_error", False) or child.type == "ERROR" or getattr(child, "is_missing", False):
                        stack.append(child)

    genuine = [d for d in diagnostics if d["category"] == "genuine_syntax_error"]
    if genuine:
        summary = "Genuine syntax error (" + "; ".join(d["message"] for d in genuine[:MAX_ERROR_REPORTS]) + ")"
        return summary, diagnostics
    return None, diagnostics


def parse_include_directive(node: Any, source_bytes: bytes) -> dict[str, Any] | None:
    """Parse a Tree-sitter `preproc_include` node into MinusOne's import dict."""
    path_node = node.child_by_field_name("path")
    if path_node is None:
        for child in node.children:
            if child.type in ("string_literal", "system_lib_string"):
                path_node = child
                break
    if path_node is None:
        return None

    raw = node_text(path_node, source_bytes).strip()
    if raw.startswith('"') and raw.endswith('"') and len(raw) >= 2:
        header = raw[1:-1].strip().replace("\\", "/")
        include_kind = "local"
    elif raw.startswith("<") and raw.endswith(">") and len(raw) >= 2:
        header = raw[1:-1].strip().replace("\\", "/")
        include_kind = "system"
    else:
        header = raw.strip('"<>').replace("\\", "/")
        include_kind = "computed"

    if not header:
        return None

    ln, _end_ln = line_span(node)
    short_name = header.rsplit("/", 1)[-1]
    return {
        "module": header[:512],
        "name": short_name[:MAX_IDENTIFIER_CHARS],
        "type": "include",
        "include_kind": include_kind,
        "line": ln,
    }


def parse_preproc_def(node: Any, source_bytes: bytes, scope_prefix: str) -> dict[str, Any] | None:
    """Extract `#define NAME value` constant macros (excluding function-like macros)."""
    if node.type != "preproc_def":
        return None
    name_node = node.child_by_field_name("name")
    if name_node is None:
        return None
    name = safe_name(node_text(name_node, source_bytes))
    if not name:
        return None
    # Skip common header include guards like `#define FOO_H` with no value
    val_node = node.child_by_field_name("value")
    val_text = compact_text(val_node, source_bytes, 64) if val_node is not None else ""
    if not val_text and (name.endswith(("_H", "_HPP", "_HH", "_HXX", "_INCLUDED")) or name.startswith("_")):
        return None
    ln, end_ln = line_span(node)
    return {
        "name": name,
        "fqn": f"{scope_prefix}.{name}" if scope_prefix else name,
        "line": ln,
        "end_line": end_ln,
        "scope": "macro",
        "type": "macro" if val_text else "macro_flag",
        "value": val_text or None,
    }


def unwrap_declarator_name(decl: Any, source_bytes: bytes) -> tuple[str | None, list[str]]:
    """Walk nested C/C++ declarators to find the declared identifier and wrapper flags."""
    cur = decl
    flags: list[str] = []
    steps = 0
    while cur is not None and steps < 32:
        steps += 1
        ctype = cur.type
        if ctype in ("identifier", "field_identifier", "type_identifier"):
            return safe_name(node_text(cur, source_bytes)), flags
        if ctype in ("qualified_identifier", "scoped_type_identifier"):
            return compact_text(cur, source_bytes), flags
        if ctype in ("destructor_name", "operator_name", "template_function"):
            return compact_text(cur, source_bytes), flags
        if ctype == "pointer_declarator":
            flags.append("pointer")
            cur = cur.child_by_field_name("declarator")
            continue
        if ctype == "reference_declarator":
            flags.append("reference")
            next_cur = cur.child_by_field_name("declarator")
            if next_cur is None:
                for ch in cur.children:
                    if ch.is_named:
                        next_cur = ch
                        break
            cur = next_cur
            continue
        if ctype in (
            "array_declarator",
            "parenthesized_declarator",
            "function_declarator",
            "attributed_declarator",
            "init_declarator",
        ):
            if ctype == "array_declarator":
                flags.append("array")
            elif ctype == "function_declarator":
                flags.append("function")
            next_cur = cur.child_by_field_name("declarator")
            if next_cur is None:
                for ch in cur.children:
                    if ch.is_named and ch.type not in ("parameter_list", "type_qualifier", "attribute_specifier"):
                        next_cur = ch
                        break
            cur = next_cur
            continue
        # Fallback: first named child
        found = None
        for ch in cur.children:
            if ch.is_named and ch.type not in ("parameter_list", "type_qualifier", "attribute_specifier"):
                found = ch
                break
        cur = found
    return None, flags


def find_function_declarator(decl: Any) -> Any | None:
    """Locate a `function_declarator` inside a (possibly pointer/reference-wrapped) declarator."""
    cur = decl
    steps = 0
    while cur is not None and steps < 32:
        steps += 1
        if cur.type == "function_declarator":
            # Ensure this isn't a function-pointer variable declarator `void (*fp)(int)`
            inner = cur.child_by_field_name("declarator")
            if inner is not None and inner.type == "parenthesized_declarator":
                inner_sub = inner.child_by_field_name("declarator")
                if inner_sub is None:
                    for ch in inner.children:
                        if ch.is_named:
                            inner_sub = ch
                            break
                if inner_sub is not None and inner_sub.type == "pointer_declarator":
                    return None
            return cur
        if cur.type == "init_declarator":
            cur = cur.child_by_field_name("declarator")
            continue
        if cur.type in (
            "pointer_declarator",
            "reference_declarator",
            "parenthesized_declarator",
            "attributed_declarator",
        ):
            next_cur = cur.child_by_field_name("declarator")
            if next_cur is None:
                for ch in cur.children:
                    if ch.is_named:
                        next_cur = ch
                        break
            cur = next_cur
            continue
        return None
    return None


def extract_parameter_list(func_decl: Any, source_bytes: bytes) -> tuple[list[str], list[str]]:
    """Extract parameter names and types from a `function_declarator`'s parameter list."""
    params_node = func_decl.child_by_field_name("parameters") if func_decl is not None else None
    if params_node is None:
        return [], []

    names: list[str] = []
    types: list[str] = []

    for child in params_node.children:
        if child.type == "variadic_parameter":
            names.append("...")
            types.append("...")
            continue
        if child.type not in ("parameter_declaration", "optional_parameter_declaration"):
            continue
        type_node = child.child_by_field_name("type")
        decl_node = child.child_by_field_name("declarator")
        ptype = compact_text(type_node, source_bytes, 96) if type_node is not None else ""
        # Handle `(void)` single unnamed void parameter in C
        if ptype == "void" and decl_node is None and len(params_node.named_children) == 1:
            return [], []

        quals = [
            node_text(ch, source_bytes)
            for ch in child.children
            if ch.type in ("type_qualifier", "storage_class_specifier")
        ]
        full_type = " ".join([*quals, ptype]).strip() if ptype else " ".join(quals).strip()

        if decl_node is not None:
            pname, dflags = unwrap_declarator_name(decl_node, source_bytes)
            ptr_count = dflags.count("pointer")
            if ptr_count:
                full_type = f"{full_type}{'*' * ptr_count}" if full_type else ("*" * ptr_count)
            if "reference" in dflags:
                full_type = f"{full_type}&" if full_type else "&"
            if "array" in dflags:
                full_type = f"{full_type}[]" if full_type else "[]"
            names.append(pname or f"arg{len(names)}")
            types.append((full_type or "auto")[:96])
        else:
            # Abstract declarator / unnamed parameter in declaration
            if full_type:
                names.append(f"arg{len(names)}")
                types.append(full_type[:96])
    return names[:64], types[:64]


def extract_type_references(type_text: str | None) -> list[str]:
    """Extract probable user-defined struct/class/enum identifier names from a type string."""
    if not type_text:
        return []
    builtins = {
        "void", "bool", "_Bool", "char", "signed", "unsigned", "short", "int",
        "long", "float", "double", "const", "volatile", "restrict", "static",
        "extern", "inline", "register", "auto", "struct", "union", "enum",
        "class", "typename", "constexpr", "consteval", "constinit", "mutable",
        "size_t", "ssize_t", "ptrdiff_t", "int8_t", "int16_t", "int32_t", "int64_t",
        "uint8_t", "uint16_t", "uint32_t", "uint64_t", "uintptr_t", "intptr_t",
        "FILE", "std", "virtual", "override", "final", "friend", "explicit",
    }
    # Strip template args brackets so we capture both container & inner type names
    refs: list[str] = []
    seen: set[str] = set()
    for match in re.finditer(r"\b([A-Za-z_]\w*(?:::\w+)*)\b", type_text):
        tok = match.group(1)
        leaf = tok.rsplit("::", 1)[-1]
        if tok in builtins or leaf in builtins or tok.startswith("__"):
            continue
        if tok not in seen:
            seen.add(tok)
            refs.append(tok[:MAX_IDENTIFIER_CHARS])
        if len(refs) >= 16:
            break
    return refs


def extract_calls_from_body(
    body_node: Any,
    source_bytes: bytes,
    *,
    is_cpp: bool = False,
) -> tuple[list[str], list[dict[str, Any]]]:
    """Extract true `call_expression` targets from a function/method body AST.

    Does NOT classify arbitrary identifiers or keywords (like `sizeof`) as calls.
    Returns `(sorted_call_names, call_details)`.
    """
    if body_node is None:
        return [], []

    non_calls = _CPP_NON_CALL_KEYWORDS if is_cpp else _C_NON_CALL_KEYWORDS
    calls: set[str] = set()
    details: list[dict[str, Any]] = []
    stack = [body_node]
    visited = 0

    while stack and visited < MAX_AST_NODES and len(calls) < MAX_CALLS_PER_SYMBOL:
        node = stack.pop()
        visited += 1

        if node.type == "call_expression":
            fn_node = node.child_by_field_name("function")
            if fn_node is not None:
                call_name, qualified, kind = _classify_call_target(fn_node, source_bytes)
                if call_name and call_name not in non_calls:
                    calls.add(call_name)
                    if qualified and qualified != call_name and len(calls) < MAX_CALLS_PER_SYMBOL:
                        calls.add(qualified)
                    if len(details) < MAX_CALLS_PER_SYMBOL:
                        ln, _ = line_span(node)
                        details.append({
                            "name": call_name,
                            "target": qualified or call_name,
                            "kind": kind,
                            "line": ln,
                        })
            # Continue traversing arguments to catch nested calls `foo(bar())`
            args_node = node.child_by_field_name("arguments")
            if args_node is not None:
                stack.append(args_node)
            continue

        # Avoid descending into nested class/lambda definitions when collecting outer calls
        if node is not body_node and node.type in ("function_definition", "lambda_expression"):
            continue

        for child in reversed(node.children):
            stack.append(child)

    return sorted(calls), details


def _classify_call_target(fn_node: Any, source_bytes: bytes) -> tuple[str | None, str | None, str]:
    ntype = fn_node.type
    if ntype == "identifier":
        name = safe_name(node_text(fn_node, source_bytes))
        return name, name, "direct"
    if ntype == "field_expression":
        field = fn_node.child_by_field_name("field")
        arg = fn_node.child_by_field_name("argument")
        if field is not None:
            fname = safe_name(node_text(field, source_bytes))
            recv = compact_text(arg, source_bytes, 64) if arg is not None else ""
            if recv and re.fullmatch(r"[A-Za-z_]\w*", recv):
                return fname, f"{recv}.{fname}", "member"
            return fname, fname, "member"
    if ntype == "qualified_identifier":
        full = compact_text(fn_node, source_bytes, MAX_IDENTIFIER_CHARS)
        leaf = full.rsplit("::", 1)[-1]
        if "<" in leaf:
            leaf = leaf.split("<", 1)[0].strip()
        return leaf or full, full, "qualified"
    if ntype == "template_function":
        name_node = fn_node.child_by_field_name("name")
        if name_node is not None:
            return _classify_call_target(name_node, source_bytes)
        raw = compact_text(fn_node, source_bytes, MAX_IDENTIFIER_CHARS).split("<", 1)[0].strip()
        return raw, raw, "template"
    if ntype == "parenthesized_expression":
        for ch in fn_node.children:
            if ch.is_named:
                return _classify_call_target(ch, source_bytes)
    if ntype == "pointer_expression":
        # e.g., `(*fp)(x)` -> indirect function pointer call
        raw = compact_text(fn_node, source_bytes, 64)
        return raw, raw, "indirect"
    return None, None, "unknown"


def extract_control_flow_steps(
    body_node: Any,
    source_bytes: bytes,
    *,
    is_cpp: bool = False,
) -> list[dict[str, Any]]:
    """Extract lightweight control-flow steps inside a C/C++ function for Workflow Explorer."""
    if body_node is None:
        return []

    non_calls = _CPP_NON_CALL_KEYWORDS if is_cpp else _C_NON_CALL_KEYWORDS
    steps: list[dict[str, Any]] = []

    def walk(node: Any, depth: int = 0) -> None:
        if len(steps) >= MAX_CONTROL_STEPS or depth > MAX_CONTROL_DEPTH or node is None:
            return
        ntype = node.type

        if ntype == "if_statement":
            cond = compact_text(node.child_by_field_name("condition"), source_bytes, 64)
            ln, _ = line_span(node)
            steps.append({"type": "condition", "label": f"{cond}?" if cond else "if?", "line": ln})
            conseq = node.child_by_field_name("consequence")
            if conseq is not None:
                walk(conseq, depth + 1)
            alt = node.child_by_field_name("alternative")
            if alt is not None:
                walk(alt, depth + 1)
            return

        if ntype == "switch_statement":
            cond = compact_text(node.child_by_field_name("condition"), source_bytes, 64)
            ln, _ = line_span(node)
            steps.append({"type": "condition", "label": f"switch {cond}?", "line": ln})
            body = node.child_by_field_name("body")
            if body is not None:
                walk(body, depth + 1)
            return

        if ntype in ("for_statement", "for_range_loop", "while_statement", "do_statement"):
            cond = compact_text(node.child_by_field_name("condition"), source_bytes, 56)
            ln, _ = line_span(node)
            kw = "for" if "for" in ntype else "while" if ntype == "while_statement" else "do-while"
            steps.append({"type": "loop", "label": f"{kw} ({cond})" if cond else kw, "line": ln})
            body = node.child_by_field_name("body")
            if body is not None:
                walk(body, depth + 1)
            return

        if ntype == "catch_clause":
            params = compact_text(node.child_by_field_name("parameters"), source_bytes, 48)
            ln, _ = line_span(node)
            steps.append({"type": "exception", "label": f"catch {params}", "line": ln})
            body = node.child_by_field_name("body")
            if body is not None:
                walk(body, depth + 1)
            return

        if ntype == "throw_statement":
            ln, _ = line_span(node)
            steps.append({"type": "exception", "label": compact_text(node, source_bytes, 64), "line": ln})
            return

        if ntype == "return_statement":
            ln, _ = line_span(node)
            text = compact_text(node, source_bytes, 64).rstrip(";")
            steps.append({"type": "return", "label": text or "return", "line": ln})
            return

        if ntype == "call_expression":
            fn_node = node.child_by_field_name("function")
            if fn_node is not None:
                cname, target, _kind = _classify_call_target(fn_node, source_bytes)
                if cname and cname not in non_calls:
                    ln, _ = line_span(node)
                    args_node = node.child_by_field_name("arguments")
                    args_txt = compact_text(args_node, source_bytes, 40)
                    label = f"{target}{args_txt}" if args_txt.startswith("(") else f"{target}({args_txt})"
                    steps.append({
                        "type": "function_call",
                        "label": label[:72],
                        "call_name": cname,
                        "call_target": target or cname,
                        "line": ln,
                    })
            return

        if ntype in ("lambda_expression", "function_definition"):
            if node is not body_node:
                return

        for child in node.children:
            walk(child, depth + 1)

    walk(body_node)
    return steps
