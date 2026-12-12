"""Token-stream lexer and recursive-descent structural parser for Java source files.

Parses Java packages, imports, classes, interfaces, enums, records, nested types,
annotations, access modifiers, constructors, overloaded methods, fields, calls,
inheritance/implements relationships, and method control-flow statements without
depending solely on brittle regular expressions.
"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Any

from app.services.parsers.base import empty_parse_result

MAX_JAVA_TOKENS = 200_000
MAX_JAVA_ITEMS = 500

_JAVA_MODIFIERS = {
    "public", "protected", "private", "static", "final", "abstract",
    "synchronized", "native", "strictfp", "transient", "volatile",
    "default", "sealed", "non-sealed",
}

_TYPE_KEYWORDS = {"class", "interface", "enum", "record"}

_NON_CALL_KEYWORDS = {
    "if", "else", "for", "while", "do", "switch", "case", "default",
    "try", "catch", "finally", "throw", "throws", "return", "new",
    "super", "this", "assert", "synchronized", "instanceof", "record",
    "class", "interface", "enum", "void", "boolean", "byte", "short",
    "int", "long", "float", "double", "char", "var",
}


class JavaSyntaxError(ValueError):
    """Raised when a Java source file has malformed lexical or brace structure."""


@dataclass(frozen=True)
class _Tok:
    kind: str  # "IDENT" | "STRING" | "CHAR" | "NUMBER" | "SYM"
    val: str
    line: int
    col: int


def _tokenize_java(source: str) -> list[_Tok]:
    tokens: list[_Tok] = []
    n = len(source)
    i = 0
    line = 1
    col = 1
    brace_depth = 0

    while i < n:
        if len(tokens) >= MAX_JAVA_TOKENS:
            raise JavaSyntaxError("Java token count exceeds analysis limit.")

        ch = source[i]

        if ch == "\n":
            line += 1
            col = 1
            i += 1
            continue

        if ch in " \t\r\f":
            col += 1
            i += 1
            continue

        # Single-line comment
        if ch == "/" and i + 1 < n and source[i + 1] == "/":
            end = source.find("\n", i + 2)
            if end == -1:
                break
            i = end
            continue

        # Multi-line / Javadoc comment
        if ch == "/" and i + 1 < n and source[i + 1] == "*":
            end = source.find("*/", i + 2)
            if end == -1:
                raise JavaSyntaxError(f"Unterminated block comment at line {line}.")
            chunk = source[i : end + 2]
            newlines = chunk.count("\n")
            if newlines:
                line += newlines
                col = len(chunk) - chunk.rfind("\n")
            else:
                col += len(chunk)
            i = end + 2
            continue

        # Text block """..."""
        if source.startswith('"""', i):
            end = source.find('"""', i + 3)
            if end == -1:
                raise JavaSyntaxError(f"Unterminated text block at line {line}.")
            chunk = source[i : end + 3]
            newlines = chunk.count("\n")
            tokens.append(_Tok("STRING", chunk, line, col))
            if newlines:
                line += newlines
                col = len(chunk) - chunk.rfind("\n")
            else:
                col += len(chunk)
            i = end + 3
            continue

        # String or char literal
        if ch in ('"', "'"):
            quote = ch
            start_line, start_col = line, col
            j = i + 1
            escaped = False
            closed = False
            while j < n:
                cj = source[j]
                if cj == "\n":
                    raise JavaSyntaxError(f"Unterminated literal at line {start_line}.")
                if escaped:
                    escaped = False
                elif cj == "\\":
                    escaped = True
                elif cj == quote:
                    closed = True
                    j += 1
                    break
                j += 1
            if not closed:
                raise JavaSyntaxError(f"Unterminated literal at line {start_line}.")
            lit = source[i:j]
            tokens.append(_Tok("STRING" if quote == '"' else "CHAR", lit, start_line, start_col))
            col += len(lit)
            i = j
            continue

        # Identifier / keyword (including Java non-sealed)
        if ch.isalpha() or ch in ("_", "$"):
            j = i + 1
            while j < n and (source[j].isalnum() or source[j] in ("_", "$")):
                j += 1
            ident = source[i:j]
            if ident == "non" and source.startswith("-sealed", j):
                ident = "non-sealed"
                j += 7
            tokens.append(_Tok("IDENT", ident, line, col))
            col += j - i
            i = j
            continue

        # Number literal
        if ch.isdigit():
            j = i + 1
            while j < n and (source[j].isalnum() or source[j] in ("_", ".")):
                if source[j] in ("e", "E") and j + 1 < n and source[j + 1] in ("+", "-"):
                    j += 2
                    continue
                j += 1
            tokens.append(_Tok("NUMBER", source[i:j], line, col))
            col += j - i
            i = j
            continue

        # Multi-char operators or single-char symbols
        if ch == "{":
            brace_depth += 1
        elif ch == "}":
            brace_depth -= 1
            if brace_depth < 0:
                raise JavaSyntaxError(f"Unexpected closing brace '}}' at line {line}.")

        if i + 2 < n and source[i : i + 3] in ("...", ">>=" , "<<="):
            sym = source[i : i + 3]
            tokens.append(_Tok("SYM", sym, line, col))
            i += 3
            col += 3
            continue
        if i + 1 < n and source[i : i + 2] in ("::", "->", "==", "!=", "<=", ">=", "&&", "||", "++", "--", "+=", "-=", "*=", "/="):
            sym = source[i : i + 2]
            tokens.append(_Tok("SYM", sym, line, col))
            i += 2
            col += 2
            continue

        tokens.append(_Tok("SYM", ch, line, col))
        i += 1
        col += 1

    if brace_depth != 0:
        raise JavaSyntaxError("Unclosed '{' brace in Java file.")

    return tokens


def _find_matching(tokens: list[_Tok], open_idx: int, open_sym: str, close_sym: str) -> int:
    depth = 0
    for idx in range(open_idx, len(tokens)):
        v = tokens[idx].val
        if v == open_sym:
            depth += 1
        elif v == close_sym:
            depth -= 1
            if depth == 0:
                return idx
    raise JavaSyntaxError(f"Unclosed '{open_sym}' starting at line {tokens[open_idx].line}.")


def _skip_angles(tokens: list[_Tok], idx: int) -> int:
    """Skip balanced `<...>` generic type parameters if present at `idx`."""
    if idx >= len(tokens) or tokens[idx].val != "<":
        return idx
    depth = 0
    for j in range(idx, len(tokens)):
        if tokens[j].val == "<":
            depth += 1
        elif tokens[j].val == ">":
            depth -= 1
            if depth == 0:
                return j + 1
        elif tokens[j].val in (";", "{", "}"):
            return idx
    return idx


def _join_tokens(tokens: list[_Tok]) -> str:
    out: list[str] = []
    for t in tokens:
        if not out:
            out.append(t.val)
            continue
        prev = out[-1]
        if t.val in (".", ",", ";", ")", "]", ">", "...") or prev in (".", "(", "[", "<", "@"):
            out.append(t.val)
        else:
            out.append(" " + t.val)
    return "".join(out).strip()


def _parse_annotations_and_modifiers(tokens: list[_Tok], idx: int) -> tuple[list[str], list[str], int]:
    annotations: list[str] = []
    modifiers: list[str] = []
    n = len(tokens)
    while idx < n:
        t = tokens[idx]
        if t.val == "@":
            if idx + 1 < n and tokens[idx + 1].val == "interface":
                break
            idx += 1
            name_parts: list[str] = []
            while idx < n and tokens[idx].kind == "IDENT":
                name_parts.append(tokens[idx].val)
                idx += 1
                if idx < n and tokens[idx].val == ".":
                    idx += 1
                else:
                    break
            if name_parts:
                annotations.append(".".join(name_parts)[:256])
            if idx < n and tokens[idx].val == "(":
                idx = _find_matching(tokens, idx, "(", ")") + 1
            continue
        if t.kind == "IDENT" and t.val in _JAVA_MODIFIERS:
            modifiers.append(t.val)
            idx += 1
            continue
        break
    return annotations, modifiers, idx


def _split_top_level_commas(tokens: list[_Tok]) -> list[list[_Tok]]:
    parts: list[list[_Tok]] = []
    cur: list[_Tok] = []
    paren = 0
    angle = 0
    bracket = 0
    brace = 0
    for t in tokens:
        if t.val == "(":
            paren += 1
        elif t.val == ")":
            paren = max(0, paren - 1)
        elif t.val == "<":
            angle += 1
        elif t.val == ">":
            angle = max(0, angle - 1)
        elif t.val == "[":
            bracket += 1
        elif t.val == "]":
            bracket = max(0, bracket - 1)
        elif t.val == "{":
            brace += 1
        elif t.val == "}":
            brace = max(0, brace - 1)

        if t.val == "," and paren == 0 and angle == 0 and bracket == 0 and brace == 0:
            if cur:
                parts.append(cur)
                cur = []
        else:
            cur.append(t)
    if cur:
        parts.append(cur)
    return parts


def _parse_params(param_tokens: list[_Tok]) -> tuple[list[str], list[str]]:
    if not param_tokens:
        return [], []
    names: list[str] = []
    types: list[str] = []
    for chunk in _split_top_level_commas(param_tokens):
        # Strip annotations & `final`
        filtered: list[_Tok] = []
        i = 0
        while i < len(chunk):
            if chunk[i].val == "@":
                i += 1
                while i < len(chunk) and chunk[i].kind == "IDENT":
                    i += 1
                    if i < len(chunk) and chunk[i].val == ".":
                        i += 1
                    else:
                        break
                if i < len(chunk) and chunk[i].val == "(":
                    i = _find_matching(chunk, i, "(", ")") + 1
                continue
            if chunk[i].val == "final":
                i += 1
                continue
            filtered.append(chunk[i])
            i += 1
        if len(filtered) >= 2:
            # Handle trailing `[]` after name (`String args[]`)
            end_idx = len(filtered) - 1
            while end_idx >= 1 and filtered[end_idx].val in ("[", "]"):
                end_idx -= 1
            pname = filtered[end_idx].val
            ptype = _join_tokens(filtered[:end_idx])
            names.append(pname[:128])
            types.append(ptype[:128])
        elif len(filtered) == 1:
            names.append(filtered[0].val[:128])
            types.append("var")
    return names, types


def _extract_calls_from_tokens(body_tokens: list[_Tok]) -> list[str]:
    calls: set[str] = set()
    n = len(body_tokens)
    for i in range(n - 1):
        cur = body_tokens[i]
        nxt = body_tokens[i + 1]
        if cur.kind == "IDENT" and nxt.val == "(":
            if cur.val in _NON_CALL_KEYWORDS:
                continue
            # Ignore `new Foo(...)`? Keep `Foo` or record receiver calls cleanly
            if i > 0 and body_tokens[i - 1].val == "new":
                calls.add(cur.val[:128])
                continue
            if i >= 2 and body_tokens[i - 1].val == "." and body_tokens[i - 2].kind == "IDENT":
                calls.add(f"{body_tokens[i - 2].val}.{cur.val}"[:128])
            calls.add(cur.val[:128])
            if len(calls) >= MAX_JAVA_ITEMS:
                break
    return sorted(calls)


def _extract_control_flow_steps(body_tokens: list[_Tok]) -> list[dict[str, Any]]:
    """Extract lightweight control-flow statements inside a Java method for Workflow Explorer."""
    steps: list[dict[str, Any]] = []
    i = 0
    n = len(body_tokens)
    while i < n and len(steps) < 120:
        t = body_tokens[i]
        if t.kind == "IDENT" and t.val in ("if", "while", "for", "switch"):
            if i + 1 < n and body_tokens[i + 1].val == "(":
                close_p = _find_matching(body_tokens, i + 1, "(", ")")
                cond = _join_tokens(body_tokens[i + 2 : close_p])
                kind = "loop" if t.val in ("for", "while") else "condition"
                steps.append({
                    "type": kind,
                    "label": f"{t.val} ({cond})" if kind == "loop" else f"{cond}?",
                    "line": t.line,
                })
                i = close_p + 1
                continue
        if t.kind == "IDENT" and t.val in ("catch", "throw"):
            if t.val == "catch" and i + 1 < n and body_tokens[i + 1].val == "(":
                close_p = _find_matching(body_tokens, i + 1, "(", ")")
                exc = _join_tokens(body_tokens[i + 2 : close_p])
                steps.append({"type": "exception", "label": f"catch ({exc})", "line": t.line})
                i = close_p + 1
                continue
            if t.val == "throw":
                j = i + 1
                while j < n and body_tokens[j].val != ";":
                    j += 1
                steps.append({
                    "type": "exception",
                    "label": f"throw {_join_tokens(body_tokens[i + 1 : j])}",
                    "line": t.line,
                })
                i = j + 1
                continue
        if t.kind == "IDENT" and t.val == "return":
            j = i + 1
            while j < n and body_tokens[j].val != ";":
                j += 1
            expr = _join_tokens(body_tokens[i + 1 : j])
            steps.append({
                "type": "return",
                "label": f"return {expr}" if expr else "return",
                "line": t.line,
            })
            i = j + 1
            continue
        if t.kind == "IDENT" and t.val not in _NON_CALL_KEYWORDS and i + 1 < n and body_tokens[i + 1].val == "(":
            close_p = _find_matching(body_tokens, i + 1, "(", ")")
            target = (
                f"{body_tokens[i - 2].val}.{t.val}"
                if i >= 2 and body_tokens[i - 1].val == "." and body_tokens[i - 2].kind == "IDENT"
                else t.val
            )
            args = _join_tokens(body_tokens[i + 2 : close_p])
            steps.append({
                "type": "function_call",
                "label": f"{target}({args[:32]}{'…' if len(args) > 32 else ''})",
                "call_name": t.val,
                "call_target": target,
                "line": t.line,
            })
            i = close_p + 1
            continue
        i += 1
    return steps


class _JavaStructuralParser:
    def __init__(self, tokens: list[_Tok], rel_path: str, package: str | None):
        self.tokens = tokens
        self.rel_path = rel_path
        self.package = package
        self.classes: list[dict[str, Any]] = []
        self.functions: list[dict[str, Any]] = []
        self.variables: list[dict[str, Any]] = []
        self.is_entry_point = False
        self.primary_type: str | None = None

    def parse_type_decl(
        self,
        idx: int,
        annotations: list[str],
        modifiers: list[str],
        parent_fqn: str | None = None,
    ) -> int:
        n = len(self.tokens)
        # Check `@interface` annotation type
        if idx < n and self.tokens[idx].val == "@" and idx + 1 < n and self.tokens[idx + 1].val == "interface":
            kind = "interface"
            idx += 2
        else:
            kind = self.tokens[idx].val
            idx += 1

        if idx >= n or self.tokens[idx].kind != "IDENT":
            raise JavaSyntaxError(f"Expected type name after '{kind}' at line {self.tokens[min(idx, n - 1)].line}.")

        name = self.tokens[idx].val[:256]
        if parent_fqn is None and self.primary_type is None:
            self.primary_type = name
        start_line = self.tokens[idx].line
        idx += 1
        idx = _skip_angles(self.tokens, idx)

        # Record components (...)
        if kind == "record" and idx < n and self.tokens[idx].val == "(":
            close_p = _find_matching(self.tokens, idx, "(", ")")
            rec_names, rec_types = _parse_params(self.tokens[idx + 1 : close_p])
            idx = close_p + 1
        else:
            rec_names, rec_types = [], []

        bases: list[str] = []
        implements: list[str] = []

        while idx < n and self.tokens[idx].val not in ("{", ";"):
            kw = self.tokens[idx].val
            if kw in ("extends", "implements", "permits"):
                idx += 1
                type_buf: list[_Tok] = []
                angle_d = 0
                while idx < n:
                    tv = self.tokens[idx].val
                    if tv == "<":
                        angle_d += 1
                    elif tv == ">":
                        angle_d = max(0, angle_d - 1)
                    if angle_d == 0 and tv in ("extends", "implements", "permits", "{", ";"):
                        break
                    type_buf.append(self.tokens[idx])
                    idx += 1
                for part in _split_top_level_commas(type_buf):
                    raw_type = _join_tokens(part)
                    # Strip generic args `Comparable<Order>` -> `Comparable`
                    base_clean = raw_type.split("<", 1)[0].strip()
                    if base_clean:
                        if kw == "extends":
                            bases.append(base_clean[:256])
                        elif kw == "implements":
                            implements.append(base_clean[:256])
                continue
            idx += 1

        if idx >= n or self.tokens[idx].val != "{":
            return idx + 1

        close_brace = _find_matching(self.tokens, idx, "{", "}")
        end_line = self.tokens[close_brace].line

        base_pkg = self.package or self.rel_path.replace("/", ".").removesuffix(".java")
        fqn = f"{parent_fqn}.{name}" if parent_fqn else (f"{self.package}.{name}" if self.package else f"{base_pkg}.{name}")

        if any(a in ("SpringBootApplication",) for a in annotations):
            self.is_entry_point = True

        methods_raw: list[dict[str, Any]] = []
        method_name_counts: dict[str, int] = {}

        # Record header fields
        for rname, rtype in zip(rec_names, rec_types):
            self.variables.append({
                "name": rname,
                "fqn": f"{fqn}.{rname}",
                "line": start_line,
                "end_line": start_line,
                "scope": "record",
                "type": rtype,
            })

        # Parse class/interface/enum body
        body_idx = idx + 1
        if kind == "enum":
            body_idx = self._parse_enum_constants(body_idx, close_brace, fqn)

        while body_idx < close_brace:
            if self.tokens[body_idx].val == ";":
                body_idx += 1
                continue

            m_ann, m_mod, cur = _parse_annotations_and_modifiers(self.tokens, body_idx)
            if cur >= close_brace:
                break

            # Initializer block `{ ... }`
            if self.tokens[cur].val == "{":
                body_idx = _find_matching(self.tokens, cur, "{", "}") + 1
                continue

            # Nested type declaration
            if self.tokens[cur].val in _TYPE_KEYWORDS or (
                self.tokens[cur].val == "@" and cur + 1 < close_brace and self.tokens[cur + 1].val == "interface"
            ):
                body_idx = self.parse_type_decl(cur, m_ann, m_mod, parent_fqn=fqn)
                continue

            # Skip generic method type parameters `<T>`
            cur_after_gen = _skip_angles(self.tokens, cur)

            # Scan forward to `;`, `{`, or `(` at depth 0 to distinguish method vs field
            scan = cur_after_gen
            paren_idx = -1
            while scan < close_brace:
                sv = self.tokens[scan].val
                if sv == "(":
                    paren_idx = scan
                    break
                if sv in (";", "{", "}"):
                    break
                if sv == "<":
                    scan = _skip_angles(self.tokens, scan)
                    continue
                if sv == "=":
                    break
                scan += 1

            if paren_idx != -1 and paren_idx > cur_after_gen:
                # Method or Constructor!
                close_p = _find_matching(self.tokens, paren_idx, "(", ")")
                mname_tok = self.tokens[paren_idx - 1]
                mname = mname_tok.val[:256]
                is_constructor = mname == name and (paren_idx - 1 == cur_after_gen)
                ret_tokens = self.tokens[cur_after_gen : paren_idx - 1]
                ret_type = None if is_constructor else (_join_tokens(ret_tokens)[:128] or None)
                p_names, p_types = _parse_params(self.tokens[paren_idx + 1 : close_p])

                after_p = close_p + 1
                while after_p < close_brace and self.tokens[after_p].val not in ("{", ";"):
                    after_p += 1

                if after_p < close_brace and self.tokens[after_p].val == "{":
                    m_end_brace = _find_matching(self.tokens, after_p, "{", "}")
                    m_end_line = self.tokens[m_end_brace].line
                    m_body = self.tokens[after_p + 1 : m_end_brace]
                    calls = _extract_calls_from_tokens(m_body)
                    cf_steps = _extract_control_flow_steps(m_body)
                    next_idx = m_end_brace + 1
                else:
                    m_end_line = self.tokens[min(after_p, close_brace - 1)].line
                    calls = []
                    cf_steps = []
                    next_idx = after_p + 1

                if (
                    mname == "main"
                    and "static" in m_mod
                    and (ret_type == "void")
                    and len(p_types) == 1
                    and ("String" in p_types[0])
                ):
                    self.is_entry_point = True

                method_name_counts[mname] = method_name_counts.get(mname, 0) + 1
                methods_raw.append({
                    "name": mname,
                    "params": p_names,
                    "param_types": p_types,
                    "returns": ret_type,
                    "line": mname_tok.line,
                    "end_line": m_end_line,
                    "is_async": False,
                    "is_constructor": is_constructor,
                    "modifiers": m_mod,
                    "decorators": m_ann,
                    "calls": calls,
                    "control_flow": cf_steps,
                })
                body_idx = next_idx
                continue

            # Field declaration up to `;`
            f_end = cur_after_gen
            brace_d = 0
            paren_d = 0
            while f_end < close_brace:
                fv = self.tokens[f_end].val
                if fv == "{":
                    brace_d += 1
                elif fv == "}":
                    brace_d = max(0, brace_d - 1)
                elif fv == "(":
                    paren_d += 1
                elif fv == ")":
                    paren_d = max(0, paren_d - 1)
                elif fv == ";" and brace_d == 0 and paren_d == 0:
                    break
                f_end += 1

            field_tokens = self.tokens[cur_after_gen:f_end]
            self._extract_field_decls(field_tokens, fqn, kind)
            body_idx = f_end + 1

        # Disambiguate overloaded method FQNs
        formatted_methods: list[dict[str, Any]] = []
        for m in methods_raw[:MAX_JAVA_ITEMS]:
            overloaded = method_name_counts.get(m["name"], 0) > 1
            sig_suffix = f"({','.join(m['param_types'])})" if overloaded else ""
            mfqn = f"{fqn}.{m['name']}{sig_suffix}"
            method_entry = {
                "name": f"{m['name']}({', '.join(m['param_types'])})" if overloaded else m["name"],
                "raw_name": m["name"],
                "fqn": mfqn,
                "params": m["params"],
                "returns": m["returns"],
                "line": m["line"],
                "end_line": m["end_line"],
                "is_async": False,
                "is_constructor": m["is_constructor"],
                "modifiers": m["modifiers"],
                "decorators": m["decorators"],
                "calls": m["calls"],
                "control_flow": m["control_flow"],
                "class_fqn": fqn,
                "class_name": name,
            }
            formatted_methods.append(method_entry)
            self.functions.append({
                "name": method_entry["name"],
                "fqn": mfqn,
                "line": m["line"],
                "end_line": m["end_line"],
                "returns": m["returns"],
                "params": m["params"],
                "calls": m["calls"],
                "decorators": m["decorators"],
                "is_async": False,
                "class_name": name,
                "control_flow": m["control_flow"],
            })

        self.classes.append({
            "name": name,
            "fqn": fqn,
            "kind": kind,
            "line": start_line,
            "end_line": end_line,
            "bases": (bases + implements)[:32],
            "implements": implements[:32],
            "modifiers": modifiers,
            "methods": formatted_methods,
            "decorators": annotations[:32],
        })

        return close_brace + 1

    def _parse_enum_constants(self, idx: int, close_brace: int, enum_fqn: str) -> int:
        while idx < close_brace:
            _ann, _mod, cur = _parse_annotations_and_modifiers(self.tokens, idx)
            if cur >= close_brace:
                return close_brace
            if self.tokens[cur].val == ";":
                return cur + 1
            # Enum constant must be IDENT followed by `,`, `;`, `(`, `{`, or `}`
            if self.tokens[cur].kind == "IDENT":
                nxt = self.tokens[cur + 1].val if cur + 1 < close_brace else ";"
                if nxt in (",", ";", "(", "{", "}"):
                    cname = self.tokens[cur].val
                    self.variables.append({
                        "name": cname,
                        "fqn": f"{enum_fqn}.{cname}",
                        "line": self.tokens[cur].line,
                        "end_line": self.tokens[cur].line,
                        "scope": "enum",
                        "type": enum_fqn.split(".")[-1],
                    })
                    j = cur + 1
                    if j < close_brace and self.tokens[j].val == "(":
                        j = _find_matching(self.tokens, j, "(", ")") + 1
                    if j < close_brace and self.tokens[j].val == "{":
                        j = _find_matching(self.tokens, j, "{", "}") + 1
                    if j < close_brace and self.tokens[j].val == ",":
                        idx = j + 1
                        continue
                    if j < close_brace and self.tokens[j].val == ";":
                        return j + 1
                    return j
            return idx
        return idx

    def _extract_field_decls(self, field_tokens: list[_Tok], class_fqn: str, scope: str) -> None:
        if not field_tokens:
            return
        chunks = _split_top_level_commas(field_tokens)
        first_chunk = chunks[0]
        eq_idx = next((i for i, t in enumerate(first_chunk) if t.val == "="), len(first_chunk))
        lhs = first_chunk[:eq_idx]
        if len(lhs) < 2:
            return
        end_i = len(lhs) - 1
        while end_i >= 1 and lhs[end_i].val in ("[", "]"):
            end_i -= 1
        ftype = _join_tokens(lhs[:end_i])[:128] or None
        fname = lhs[end_i].val[:128]
        self.variables.append({
            "name": fname,
            "fqn": f"{class_fqn}.{fname}",
            "line": lhs[end_i].line,
            "end_line": lhs[end_i].line,
            "scope": scope,
            "type": ftype,
        })
        for extra in chunks[1:]:
            eq_i = next((i for i, t in enumerate(extra) if t.val == "="), len(extra))
            e_lhs = extra[:eq_i]
            if e_lhs:
                tok = e_lhs[0]
                if tok.kind == "IDENT":
                    self.variables.append({
                        "name": tok.val[:128],
                        "fqn": f"{class_fqn}.{tok.val[:128]}",
                        "line": tok.line,
                        "end_line": tok.line,
                        "scope": scope,
                        "type": ftype,
                    })


def parse_java_source(source: str, rel_path: str) -> dict[str, Any]:
    """Parse a Java source string into the normalized MinusOne representation."""
    fallback_module = rel_path.replace("/", ".").removesuffix(".java")

    if not source.strip():
        return empty_parse_result(
            rel_path,
            fallback_module,
            language="Java",
            language_id="java",
            empty_file=True,
        )

    try:
        tokens = _tokenize_java(source)
    except JavaSyntaxError as exc:
        return empty_parse_result(
            rel_path,
            fallback_module,
            language="Java",
            language_id="java",
            parse_error=str(exc),
        )

    if not tokens:
        return empty_parse_result(
            rel_path,
            fallback_module,
            language="Java",
            language_id="java",
            empty_file=True,
        )

    package_name: str | None = None
    imports: list[dict[str, Any]] = []
    idx = 0
    n = len(tokens)

    try:
        # Parse optional package & import declarations
        while idx < n:
            if tokens[idx].val == ";":
                idx += 1
                continue
            ann, mod, cur = _parse_annotations_and_modifiers(tokens, idx)
            if cur >= n:
                break
            if tokens[cur].val == "package" and not ann and not mod:
                j = cur + 1
                while j < n and tokens[j].val != ";":
                    j += 1
                package_name = _join_tokens(tokens[cur + 1 : j])[:512] or None
                idx = j + 1
                continue
            if tokens[cur].val == "import" and not ann and not mod:
                j = cur + 1
                is_static = False
                if j < n and tokens[j].val == "static":
                    is_static = True
                    j += 1
                start_imp = j
                while j < n and tokens[j].val != ";":
                    j += 1
                imp_path = _join_tokens(tokens[start_imp:j])[:512]
                if imp_path:
                    is_wild = imp_path.endswith(".*")
                    clean_mod = imp_path[:-2] if is_wild else imp_path
                    short_name = "*" if is_wild else clean_mod.rsplit(".", 1)[-1]
                    imports.append({
                        "module": clean_mod,
                        "name": short_name,
                        "type": "static_import" if is_static else "import",
                        "wildcard": is_wild,
                    })
                idx = j + 1
                continue
            break

        parser = _JavaStructuralParser(tokens, rel_path, package_name)
        while idx < n:
            if tokens[idx].val == ";":
                idx += 1
                continue
            ann, mod, cur = _parse_annotations_and_modifiers(tokens, idx)
            if cur >= n:
                break
            if tokens[cur].val in _TYPE_KEYWORDS or (
                tokens[cur].val == "@" and cur + 1 < n and tokens[cur + 1].val == "interface"
            ):
                idx = parser.parse_type_decl(cur, ann, mod)
            else:
                # Unexpected top-level token — skip to next `;` or `{...}`
                if tokens[cur].val == "{":
                    idx = _find_matching(tokens, cur, "{", "}") + 1
                else:
                    idx = cur + 1
    except JavaSyntaxError as exc:
        return empty_parse_result(
            rel_path,
            fallback_module,
            language="Java",
            language_id="java",
            package=package_name,
            parse_error=str(exc),
        )

    primary_cls = parser.primary_type or (parser.classes[0]["name"] if parser.classes else Path(rel_path).stem)
    module_path = f"{package_name}.{primary_cls}" if package_name else fallback_module

    return {
        "file": rel_path,
        "module": module_path,
        "package": package_name,
        "language": "Java",
        "language_id": "java",
        "imports": imports[:MAX_JAVA_ITEMS],
        "classes": parser.classes[:MAX_JAVA_ITEMS],
        "functions": parser.functions[:MAX_JAVA_ITEMS],
        "variables": parser.variables[:MAX_JAVA_ITEMS],
        "is_entry_point": parser.is_entry_point,
        "parse_error": None,
        "empty_file": False,
    }


def parse_file(filepath: Path, repo_root: Path) -> dict[str, Any]:
    """Read and parse a `.java` file relative to `repo_root`."""
    rel_path = filepath.relative_to(repo_root).as_posix()
    fallback_module = rel_path.replace("/", ".").removesuffix(".java")
    try:
        source = filepath.read_text(encoding="utf-8", errors="ignore")
    except OSError as exc:
        return empty_parse_result(
            rel_path,
            fallback_module,
            language="Java",
            language_id="java",
            parse_error=f"Unable to read file: {exc}",
        )
    return parse_java_source(source, rel_path)
