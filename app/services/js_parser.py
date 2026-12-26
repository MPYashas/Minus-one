"""Tree-sitter AST-based structural parser for JavaScript, JSX, TypeScript, and TSX."""

from __future__ import annotations

import threading
from pathlib import Path
from typing import Any

from app.services.parsers.ts_common import (
    MAX_AST_NODES,
    MAX_CALLS_PER_SYMBOL,
    MAX_EXTRACTED_ITEMS,
    collect_syntax_errors,
    compact_text,
    dedupe_preserve_order,
    line_span,
    node_text,
    safe_name,
)

JS_EXTS = (".js", ".mjs", ".cjs", ".jsx", ".ts", ".tsx")

_FN_NODE_TYPES: frozenset[str] = frozenset({
    "function_declaration",
    "generator_function_declaration",
    "function_expression",
    "function",
    "generator_function",
    "arrow_function",
    "method_definition",
})

_IGNORED_CALL_PREFIXES: tuple[str, ...] = (
    "console.",
    "Math.",
    "JSON.",
    "Object.",
    "Array.",
    "Number.",
    "String.",
    "Boolean.",
    "Promise.",
    "Reflect.",
    "Date.",
)

_IGNORED_CALL_NAMES: frozenset[str] = frozenset({
    "require",
    "parseInt",
    "parseFloat",
    "isNaN",
    "isFinite",
    "setTimeout",
    "clearTimeout",
    "setInterval",
    "clearInterval",
    "encodeURIComponent",
    "decodeURIComponent",
})

_LOCK = threading.Lock()
_LANGUAGES: dict[str, Any] = {}


def _grammar_key_for_ext(ext: str) -> str:
    low = (ext or "").lower()
    if low == ".tsx":
        return "tsx"
    if low == ".ts":
        return "typescript"
    return "javascript"


def _get_js_language(grammar_key: str) -> Any | None:
    cached = _LANGUAGES.get(grammar_key)
    if cached is not None:
        return cached
    with _LOCK:
        cached = _LANGUAGES.get(grammar_key)
        if cached is not None:
            return cached
        try:
            import tree_sitter
            import tree_sitter_javascript as tsjs
            import tree_sitter_typescript as tsts

            if grammar_key == "tsx":
                lang = tree_sitter.Language(tsts.language_tsx())
            elif grammar_key == "typescript":
                lang = tree_sitter.Language(tsts.language_typescript())
            else:
                lang = tree_sitter.Language(tsjs.language())
        except Exception:
            return None
        _LANGUAGES[grammar_key] = lang
        return lang


def _parse_tree(source_bytes: bytes, ext: str) -> Any | None:
    lang = _get_js_language(_grammar_key_for_ext(ext))
    if lang is None:
        return None
    import tree_sitter

    parser = tree_sitter.Parser(lang)
    return parser.parse(source_bytes)


def _empty_result(rel_path: str, module_path: str, parse_error: str | None = None) -> dict[str, Any]:
    return {
        "file": rel_path,
        "module": module_path,
        "imports": [],
        "classes": [],
        "functions": [],
        "variables": [],
        "is_entry_point": False,
        "parse_error": parse_error,
    }


def _strip_quotes(raw: str) -> str:
    s = (raw or "").strip()
    if len(s) >= 2 and s[0] == s[-1] and s[0] in ("'", '"', "`"):
        return s[1:-1]
    return s


def _extract_param_names(fn_node: Any, source_bytes: bytes) -> list[str]:
    """Extract parameter names from JS/TS formal_parameters or single arrow param."""
    params_node = fn_node.child_by_field_name("parameters")
    if params_node is None:
        single = fn_node.child_by_field_name("parameter")
        if single is not None and single.type == "identifier":
            return [safe_name(node_text(single, source_bytes))]
        return []

    names: list[str] = []

    def _collect_pattern(pnode: Any) -> None:
        if pnode is None or len(names) >= 32:
            return
        ptype = pnode.type
        if ptype == "identifier":
            n = safe_name(node_text(pnode, source_bytes))
            if n and n not in names:
                names.append(n)
            return
        if ptype in ("required_parameter", "optional_parameter"):
            pat = pnode.child_by_field_name("pattern") or (pnode.children[0] if pnode.children else None)
            _collect_pattern(pat)
            return
        if ptype == "assignment_pattern":
            _collect_pattern(pnode.child_by_field_name("left"))
            return
        if ptype == "rest_pattern":
            for ch in pnode.children:
                if ch.type == "identifier":
                    _collect_pattern(ch)
            return
        if ptype == "object_pattern":
            for ch in pnode.children:
                if ch.type == "shorthand_property_identifier_pattern":
                    n = safe_name(node_text(ch, source_bytes))
                    if n and n not in names:
                        names.append(n)
                elif ch.type == "pair_pattern":
                    _collect_pattern(ch.child_by_field_name("value") or ch.child_by_field_name("key"))
                elif ch.type == "rest_pattern":
                    _collect_pattern(ch)
            return
        if ptype == "array_pattern":
            for ch in pnode.children:
                _collect_pattern(ch)

    for child in params_node.children:
        _collect_pattern(child)
    return names[:32]


def _extract_return_type(fn_node: Any, source_bytes: bytes) -> str | None:
    ret = fn_node.child_by_field_name("return_type")
    if ret is None:
        return None
    text = compact_text(ret, source_bytes, 96).lstrip(":").strip()
    return text or None


def _is_async_fn(fn_node: Any, source_bytes: bytes) -> bool:
    for ch in fn_node.children:
        if ch.type == "async" or node_text(ch, source_bytes) == "async":
            return True
    return False


def _callee_target(callee_node: Any, source_bytes: bytes) -> str | None:
    if callee_node is None:
        return None
    ctype = callee_node.type
    if ctype == "identifier":
        name = safe_name(node_text(callee_node, source_bytes))
        if not name or name in _IGNORED_CALL_NAMES:
            return None
        return name
    if ctype == "member_expression":
        obj = callee_node.child_by_field_name("object")
        prop = callee_node.child_by_field_name("property")
        prop_name = safe_name(node_text(prop, source_bytes)) if prop is not None else ""
        if not prop_name:
            return None
        if obj is not None and obj.type in ("identifier", "this"):
            obj_name = "this" if obj.type == "this" else safe_name(node_text(obj, source_bytes))
            full = f"{obj_name}.{prop_name}"
            if full.startswith(_IGNORED_CALL_PREFIXES):
                return None
            return full
        return prop_name
    return None


def _collect_own_calls(body_node: Any, source_bytes: bytes) -> tuple[list[str], list[dict[str, str]]]:
    """Collect direct calls, member calls, `new` instantiations, and JSX components."""
    if body_node is None:
        return [], []

    calls: list[str] = []
    details: list[dict[str, str]] = []
    stack = [body_node]
    visited = 0

    while stack and visited < MAX_AST_NODES and len(calls) < MAX_CALLS_PER_SYMBOL:
        node = stack.pop()
        visited += 1
        ntype = node.type

        if node is not body_node and ntype in _FN_NODE_TYPES:
            continue

        if ntype == "call_expression":
            fn_expr = node.child_by_field_name("function")
            if fn_expr is not None and fn_expr.type != "import":
                target = _callee_target(fn_expr, source_bytes)
                if target:
                    kind = "member" if "." in target else "direct"
                    conf = "approximate" if kind == "member" else "confirmed"
                    calls.append(target)
                    details.append({"target": target, "kind": kind, "confidence": conf})
        elif ntype == "new_expression":
            ctor = node.child_by_field_name("constructor")
            target = _callee_target(ctor, source_bytes)
            if target:
                calls.append(target)
                details.append({"target": target, "kind": "new", "confidence": "confirmed"})
        elif ntype in ("jsx_opening_element", "jsx_self_closing_element"):
            name_node = node.child_by_field_name("name")
            if name_node is not None:
                tag = safe_name(node_text(name_node, source_bytes))
                if tag and (tag[0].isupper() or "." in tag):
                    calls.append(tag)
                    details.append({"target": tag, "kind": "jsx", "confidence": "confirmed"})

        for child in reversed(node.children):
            stack.append(child)

    return dedupe_preserve_order(calls, MAX_CALLS_PER_SYMBOL), details[:MAX_CALLS_PER_SYMBOL]


def _extract_import_bindings(import_node: Any, source_bytes: bytes) -> list[dict[str, str]]:
    bindings: list[dict[str, str]] = []
    for child in import_node.children:
        if child.type != "import_clause":
            continue
        for clause_ch in child.children:
            if clause_ch.type == "identifier":
                local = safe_name(node_text(clause_ch, source_bytes))
                if local:
                    bindings.append({"local": local, "imported": "default"})
            elif clause_ch.type == "namespace_import":
                for ns_ch in clause_ch.children:
                    if ns_ch.type == "identifier":
                        local = safe_name(node_text(ns_ch, source_bytes))
                        if local:
                            bindings.append({"local": local, "imported": "*"})
            elif clause_ch.type == "named_imports":
                for spec in clause_ch.children:
                    if spec.type == "import_specifier":
                        orig_n = spec.child_by_field_name("name")
                        alias_n = spec.child_by_field_name("alias")
                        orig = safe_name(node_text(orig_n, source_bytes)) if orig_n else ""
                        local = safe_name(node_text(alias_n, source_bytes)) if alias_n else orig
                        if orig and local:
                            bindings.append({"local": local, "imported": orig})
    return bindings


def _extract_require_bindings(call_node: Any, source_bytes: bytes) -> list[dict[str, str]]:
    parent = call_node.parent
    if parent is None or parent.type != "variable_declarator":
        return []
    name_node = parent.child_by_field_name("name")
    if name_node is None:
        return []
    if name_node.type == "identifier":
        local = safe_name(node_text(name_node, source_bytes))
        return [{"local": local, "imported": "default"}] if local else []
    if name_node.type == "object_pattern":
        bindings: list[dict[str, str]] = []
        for ch in name_node.children:
            if ch.type == "shorthand_property_identifier_pattern":
                n = safe_name(node_text(ch, source_bytes))
                if n:
                    bindings.append({"local": n, "imported": n})
            elif ch.type == "pair_pattern":
                k = ch.child_by_field_name("key")
                v = ch.child_by_field_name("value")
                orig = safe_name(node_text(k, source_bytes)) if k else ""
                local = safe_name(node_text(v, source_bytes)) if v else orig
                if orig and local:
                    bindings.append({"local": local, "imported": orig})
        return bindings
    return []


def _extract_class_bases(class_node: Any, source_bytes: bytes) -> list[str]:
    bases: list[str] = []
    for child in class_node.children:
        if child.type in ("class_heritage", "extends_clause"):
            for sub in child.children:
                if sub.type in ("identifier", "type_identifier", "member_expression"):
                    base = safe_name(node_text(sub, source_bytes))
                    if base and base != "extends" and base not in bases:
                        bases.append(base)
                elif sub.type == "extends_clause":
                    for ext_ch in sub.children:
                        if ext_ch.type in ("identifier", "type_identifier", "member_expression"):
                            base = safe_name(node_text(ext_ch, source_bytes))
                            if base and base != "extends" and base not in bases:
                                bases.append(base)
    return bases[:8]


def _extract_class_info(
    class_node: Any,
    name: str,
    module_path: str,
    source_bytes: bytes,
) -> dict[str, Any]:
    start_ln, end_ln = line_span(class_node)
    fqn = f"{module_path}.{name}"
    bases = _extract_class_bases(class_node, source_bytes)
    methods: list[dict[str, Any]] = []
    body = class_node.child_by_field_name("body")
    if body is not None:
        for ch in body.children:
            if ch.type == "method_definition":
                mname_node = ch.child_by_field_name("name")
                mname = safe_name(node_text(mname_node, source_bytes)) if mname_node else ""
                if not mname:
                    continue
                ms, me = line_span(ch)
                mbody = ch.child_by_field_name("body")
                mcalls, mcall_details = _collect_own_calls(mbody, source_bytes)
                is_static = any(node_text(sub, source_bytes) == "static" for sub in ch.children)
                methods.append({
                    "name": mname,
                    "fqn": f"{fqn}.{mname}",
                    "line": ms,
                    "line_start": ms,
                    "end_line": me,
                    "params": _extract_param_names(ch, source_bytes),
                    "returns": _extract_return_type(ch, source_bytes),
                    "is_async": _is_async_fn(ch, source_bytes),
                    "is_static": is_static,
                    "is_constructor": mname == "constructor",
                    "calls": mcalls,
                    "call_details": mcall_details,
                })
                if len(methods) >= 64:
                    break

    return {
        "name": name,
        "fqn": fqn,
        "line": start_ln,
        "end_line": end_ln,
        "bases": bases,
        "methods": methods,
        "decorators": [],
    }


def _extract_fn_record(
    fn_node: Any,
    name: str,
    module_path: str,
    source_bytes: bytes,
    *,
    span_node: Any | None = None,
) -> dict[str, Any]:
    start_ln, end_ln = line_span(span_node or fn_node)
    body = fn_node.child_by_field_name("body")
    calls, call_details = _collect_own_calls(body, source_bytes)
    return {
        "name": name,
        "fqn": f"{module_path}.{name}",
        "line": start_ln,
        "line_start": start_ln,
        "end_line": end_ln,
        "params": _extract_param_names(fn_node, source_bytes),
        "returns": _extract_return_type(fn_node, source_bytes),
        "decorators": [],
        "is_async": _is_async_fn(fn_node, source_bytes),
        "calls": calls,
        "call_details": call_details,
    }


def parse_source(
    source: str,
    rel_path: str,
    module_path: str,
    *,
    ext: str | None = None,
) -> dict[str, Any]:
    """Parse JS/JSX/TS/TSX source text using Tree-sitter AST."""
    if not source.strip():
        return _empty_result(rel_path, module_path)

    file_ext = ext or Path(rel_path).suffix.lower() or ".js"
    source_bytes = source.encode("utf-8", errors="replace")
    tree = _parse_tree(source_bytes, file_ext)
    if tree is None:
        return _empty_result(rel_path, module_path, parse_error="Tree-sitter JS/TS grammar unavailable.")

    root = tree.root_node
    parse_err = collect_syntax_errors(root, source_bytes)

    imports: list[dict[str, Any]] = []
    classes: list[dict[str, Any]] = []
    functions: list[dict[str, Any]] = []
    variables: list[dict[str, Any]] = []
    seen_fn_names: set[str] = set()
    seen_cls_names: set[str] = set()
    seen_var_names: set[str] = set()

    def _visit_top_stmt(stmt: Any) -> None:
        st_type = stmt.type
        if st_type == "export_statement":
            for ch in stmt.children:
                _visit_top_stmt(ch)
            return

        if st_type == "import_statement" and len(imports) < MAX_EXTRACTED_ITEMS:
            src_node = stmt.child_by_field_name("source")
            mod = _strip_quotes(node_text(src_node, source_bytes))[:512]
            if mod:
                bindings = _extract_import_bindings(stmt, source_bytes)
                imports.append({
                    "module": mod,
                    "name": bindings[0]["imported"] if len(bindings) == 1 else "*",
                    "type": "import",
                    "bindings": bindings,
                    "is_relative": mod.startswith("./") or mod.startswith("../"),
                })
            return

        if st_type in ("class_declaration", "abstract_class_declaration") and len(classes) < MAX_EXTRACTED_ITEMS:
            name_node = stmt.child_by_field_name("name")
            cname = safe_name(node_text(name_node, source_bytes)) if name_node else ""
            if cname and cname not in seen_cls_names:
                seen_cls_names.add(cname)
                classes.append(_extract_class_info(stmt, cname, module_path, source_bytes))
            return

        if st_type in ("function_declaration", "generator_function_declaration") and len(functions) < MAX_EXTRACTED_ITEMS:
            name_node = stmt.child_by_field_name("name")
            fname = safe_name(node_text(name_node, source_bytes)) if name_node else ""
            if fname and fname not in seen_fn_names:
                seen_fn_names.add(fname)
                functions.append(_extract_fn_record(stmt, fname, module_path, source_bytes))
            return

        if st_type in ("lexical_declaration", "variable_declaration"):
            for decl in stmt.children:
                if decl.type != "variable_declarator":
                    continue
                name_node = decl.child_by_field_name("name")
                val_node = decl.child_by_field_name("value")
                if name_node is None or name_node.type != "identifier":
                    continue
                vname = safe_name(node_text(name_node, source_bytes))
                if not vname:
                    continue
                if val_node is not None and val_node.type in (
                    "arrow_function",
                    "function_expression",
                    "function",
                    "generator_function",
                ):
                    if vname not in seen_fn_names and len(functions) < MAX_EXTRACTED_ITEMS:
                        seen_fn_names.add(vname)
                        functions.append(
                            _extract_fn_record(val_node, vname, module_path, source_bytes, span_node=decl)
                        )
                elif val_node is not None and val_node.type == "class":
                    if vname not in seen_cls_names and len(classes) < MAX_EXTRACTED_ITEMS:
                        seen_cls_names.add(vname)
                        classes.append(_extract_class_info(val_node, vname, module_path, source_bytes))
                else:
                    if vname not in seen_var_names and len(variables) < MAX_EXTRACTED_ITEMS:
                        seen_var_names.add(vname)
                        vs, ve = line_span(decl)
                        variables.append({
                            "name": vname,
                            "fqn": f"{module_path}.{vname}",
                            "line": vs,
                            "end_line": ve,
                            "scope": "module",
                        })

    for child in root.children:
        _visit_top_stmt(child)

    # Also scan AST for CommonJS `require('...')` and dynamic `import('...')` calls
    stack = [root]
    visited = 0
    while stack and visited < MAX_AST_NODES and len(imports) < MAX_EXTRACTED_ITEMS:
        node = stack.pop()
        visited += 1
        if node.type == "call_expression":
            fn_expr = node.child_by_field_name("function")
            args = node.child_by_field_name("arguments")
            first_str = None
            if args is not None:
                for arg in args.children:
                    if arg.type == "string":
                        first_str = _strip_quotes(node_text(arg, source_bytes))[:512]
                        break
            if first_str:
                if fn_expr is not None and fn_expr.type == "identifier" and node_text(fn_expr, source_bytes) == "require":
                    bindings = _extract_require_bindings(node, source_bytes)
                    imports.append({
                        "module": first_str,
                        "name": bindings[0]["imported"] if len(bindings) == 1 else "*",
                        "type": "require",
                        "bindings": bindings,
                        "is_relative": first_str.startswith("./") or first_str.startswith("../"),
                    })
                elif fn_expr is not None and fn_expr.type == "import":
                    imports.append({
                        "module": first_str,
                        "name": "*",
                        "type": "dynamic_import",
                        "bindings": [],
                        "is_relative": first_str.startswith("./") or first_str.startswith("../"),
                    })
        for ch in reversed(node.children):
            stack.append(ch)

    stem = Path(rel_path).stem.lower()
    is_entry = stem in ("index", "main", "app", "server") or any(
        f["name"] == "main" for f in functions
    )

    return {
        "file": rel_path,
        "module": module_path,
        "imports": imports[:MAX_EXTRACTED_ITEMS],
        "classes": classes[:MAX_EXTRACTED_ITEMS],
        "functions": functions[:MAX_EXTRACTED_ITEMS],
        "variables": variables[:MAX_EXTRACTED_ITEMS],
        "is_entry_point": is_entry,
        "parse_error": parse_err,
    }


def parse_file(filepath: Path, repo_root: Path) -> dict[str, Any]:
    """Extract a bounded set of JS/JSX/TS/TSX declarations using Tree-sitter AST."""
    rel_path = filepath.relative_to(repo_root).as_posix()
    module_path = rel_path.replace("/", ".")
    for ext in JS_EXTS:
        if module_path.endswith(ext):
            module_path = module_path[: -len(ext)]
            break

    try:
        source = filepath.read_text(encoding="utf-8", errors="ignore")
    except (OSError, ValueError, RecursionError):
        return _empty_result(rel_path, module_path)

    return parse_source(source, rel_path, module_path, ext=filepath.suffix.lower())
