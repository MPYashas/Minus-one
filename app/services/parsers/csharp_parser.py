"""Tree-sitter based structural parser for C# (`.cs`)."""

from __future__ import annotations

import threading
from pathlib import Path
from typing import Any

from app.services.parsers.base import empty_parse_result
from app.services.parsers.ts_common import (
    MAX_AST_NODES,
    MAX_CALLS_PER_SYMBOL,
    MAX_CONTROL_DEPTH,
    MAX_CONTROL_STEPS,
    MAX_EXTRACTED_ITEMS,
    MAX_IDENTIFIER_CHARS,
    collect_syntax_errors,
    compact_text,
    line_span,
    node_text,
    safe_name,
)

CSHARP_EXTS = (".cs",)

_CS_NON_CALL_KEYWORDS = {
    "nameof", "typeof", "sizeof", "default", "checked", "unchecked",
    "if", "else", "for", "foreach", "while", "do", "switch", "try",
    "catch", "finally", "return", "throw", "await", "using", "lock",
}

_VISIBILITY_MODS = {"public", "private", "protected", "internal"}

_LOCK = threading.Lock()
_CS_LANGUAGE: Any = None


def _get_cs_language() -> Any:
    global _CS_LANGUAGE
    if _CS_LANGUAGE is None:
        with _LOCK:
            if _CS_LANGUAGE is None:
                import tree_sitter
                import tree_sitter_c_sharp

                _CS_LANGUAGE = tree_sitter.Language(tree_sitter_c_sharp.language())
    return _CS_LANGUAGE


def _parse_cs_tree(source_bytes: bytes) -> Any:
    import tree_sitter

    parser = tree_sitter.Parser(_get_cs_language())
    return parser.parse(source_bytes)


def module_name_for_path(rel_path: str) -> str:
    path = rel_path.replace("\\", "/")
    if path.lower().endswith(".cs"):
        path = path[:-3]
    return path.replace("/", ".")


def _extract_modifiers(node: Any, source_bytes: bytes) -> tuple[str, set[str]]:
    mods: set[str] = set()
    vis_parts: list[str] = []
    for child in node.children:
        if child.type == "modifier":
            txt = node_text(child, source_bytes).strip()
            if txt:
                mods.add(txt)
                if txt in _VISIBILITY_MODS:
                    vis_parts.append(txt)
    vis = " ".join(vis_parts) if vis_parts else "internal"
    return vis, mods


def _extract_attributes(node: Any, source_bytes: bytes) -> list[str]:
    attrs: list[str] = []
    for child in node.children:
        if child.type == "attribute_list":
            txt = compact_text(child, source_bytes, 96)
            if txt:
                attrs.append(txt)
    return attrs[:16]


def _extract_base_types(node: Any, source_bytes: bytes) -> list[str]:
    bases: list[str] = []
    for child in node.children:
        if child.type == "base_list":
            for sub in child.children:
                if sub.is_named and sub.type not in ("comment",):
                    raw = compact_text(sub, source_bytes, 128)
                    clean = raw.split("<", 1)[0].strip()
                    if clean and clean not in bases:
                        bases.append(clean)
    return bases[:16]


def _extract_type_params(node: Any, source_bytes: bytes) -> list[str]:
    tp = node.child_by_field_name("type_parameters")
    if tp is None:
        return []
    out: list[str] = []
    for child in tp.children:
        if child.type == "type_parameter":
            out.append(compact_text(child, source_bytes, 64))
    return out[:16]


def _extract_params(params_node: Any, source_bytes: bytes) -> tuple[list[str], list[str], bool]:
    if params_node is None:
        return [], [], False
    names: list[str] = []
    types: list[str] = []
    is_extension = False
    for idx, child in enumerate(params_node.children):
        if child.type != "parameter":
            continue
        raw = compact_text(child, source_bytes, 128)
        if idx == 0 or not names:
            if raw.startswith("this "):
                is_extension = True
        name_node = child.child_by_field_name("name")
        ty_node = child.child_by_field_name("type")
        pname = safe_name(node_text(name_node, source_bytes)) if name_node else f"arg{len(names)}"
        ptype = compact_text(ty_node, source_bytes, 96) if ty_node else "object"
        names.append(pname)
        types.append(ptype)
    return names[:64], types[:64], is_extension


def _extract_calls_and_meta(body_node: Any, source_bytes: bytes) -> tuple[list[str], dict[str, Any]]:
    if body_node is None:
        return [], {}
    calls: set[str] = set()
    meta: dict[str, Any] = {
        "has_await": False,
        "has_lambda": False,
        "has_linq": False,
    }
    stack = [body_node]
    visited = 0
    while stack and visited < MAX_AST_NODES:
        node = stack.pop()
        visited += 1
        ntype = node.type
        if ntype == "await_expression":
            meta["has_await"] = True
        elif ntype in ("lambda_expression", "anonymous_method_expression"):
            meta["has_lambda"] = True
        elif ntype == "query_expression":
            meta["has_linq"] = True
        elif ntype == "invocation_expression":
            fn_node = node.child_by_field_name("function")
            if fn_node is not None and len(calls) < MAX_CALLS_PER_SYMBOL:
                cname, qualified = _classify_cs_call(fn_node, source_bytes)
                if cname and cname not in _CS_NON_CALL_KEYWORDS:
                    calls.add(cname)
                    if qualified and qualified != cname and len(calls) < MAX_CALLS_PER_SYMBOL:
                        calls.add(qualified)
            args_node = node.child_by_field_name("arguments")
            if args_node is not None:
                stack.append(args_node)
            continue

        for child in reversed(node.children):
            stack.append(child)

    compact_meta = {k: v for k, v in meta.items() if v}
    return sorted(calls), compact_meta


def _classify_cs_call(fn_node: Any, source_bytes: bytes) -> tuple[str | None, str | None]:
    ntype = fn_node.type
    if ntype == "identifier":
        name = safe_name(node_text(fn_node, source_bytes))
        return name, name
    if ntype == "generic_name":
        for ch in fn_node.children:
            if ch.type == "identifier":
                name = safe_name(node_text(ch, source_bytes))
                return name, name
    if ntype == "member_access_expression":
        name_node = fn_node.child_by_field_name("name")
        expr_node = fn_node.child_by_field_name("expression")
        if name_node is not None:
            mname, _ = _classify_cs_call(name_node, source_bytes)
            recv = compact_text(expr_node, source_bytes, 64) if expr_node else ""
            if mname and recv and recv.replace("_", "").isalnum():
                return mname, f"{recv}.{mname}"
            return mname, mname
    return None, None


def _extract_control_flow(body_node: Any, source_bytes: bytes) -> list[dict[str, Any]]:
    if body_node is None:
        return []
    steps: list[dict[str, Any]] = []

    def walk(node: Any, depth: int = 0) -> None:
        if len(steps) >= MAX_CONTROL_STEPS or depth > MAX_CONTROL_DEPTH or node is None:
            return
        ntype = node.type
        if ntype == "if_statement":
            cond = compact_text(node.child_by_field_name("condition"), source_bytes, 64)
            ln, _ = line_span(node)
            steps.append({"type": "condition", "label": f"if ({cond})?" if cond else "if?", "line": ln})
            conseq = node.child_by_field_name("consequence")
            if conseq is not None:
                walk(conseq, depth + 1)
            alt = node.child_by_field_name("alternative")
            if alt is not None:
                walk(alt, depth + 1)
            return
        if ntype == "switch_statement":
            val = compact_text(node.child_by_field_name("value"), source_bytes, 56)
            ln, _ = line_span(node)
            steps.append({"type": "condition", "label": f"switch ({val})?" if val else "switch?", "line": ln})
            body = node.child_by_field_name("body")
            if body is not None:
                walk(body, depth + 1)
            return
        if ntype in ("for_statement", "foreach_statement", "while_statement", "do_statement"):
            ln, _ = line_span(node)
            kw = ntype.replace("_statement", "")
            steps.append({"type": "loop", "label": f"{kw} loop", "line": ln})
            body = node.child_by_field_name("body")
            if body is not None:
                walk(body, depth + 1)
            return
        if ntype in ("catch_clause", "throw_statement"):
            ln, _ = line_span(node)
            steps.append({"type": "exception", "label": compact_text(node, source_bytes, 64), "line": ln})
            body = node.child_by_field_name("body")
            if body is not None:
                walk(body, depth + 1)
            return
        if ntype == "return_statement":
            ln, _ = line_span(node)
            steps.append({"type": "return", "label": compact_text(node, source_bytes, 64).rstrip(";") or "return", "line": ln})
            return
        if ntype == "invocation_expression":
            fn_node = node.child_by_field_name("function")
            if fn_node is not None:
                cname, target = _classify_cs_call(fn_node, source_bytes)
                if cname and cname not in _CS_NON_CALL_KEYWORDS:
                    ln, _ = line_span(node)
                    args_txt = compact_text(node.child_by_field_name("arguments"), source_bytes, 40)
                    label = f"{target}{args_txt}" if args_txt.startswith("(") else f"{target}({args_txt})"
                    steps.append({
                        "type": "function_call",
                        "label": label[:72],
                        "call_name": cname,
                        "call_target": target or cname,
                        "line": ln,
                    })
            return
        if ntype in ("lambda_expression", "anonymous_method_expression"):
            return
        for ch in node.children:
            walk(ch, depth + 1)

    walk(body_node)
    return steps


def parse_csharp_source(source: str, rel_path: str) -> dict[str, Any]:
    module_path = module_name_for_path(rel_path)

    if not source or not source.strip():
        return empty_parse_result(
            rel_path,
            module_path,
            language="C#",
            language_id="csharp",
            empty_file=True,
        )

    source_bytes = source.encode("utf-8", errors="replace")
    try:
        tree = _parse_cs_tree(source_bytes)
    except Exception as exc:
        return empty_parse_result(
            rel_path,
            module_path,
            language="C#",
            language_id="csharp",
            parse_error=f"Tree-sitter C# parser error: {exc}",
        )

    root = tree.root_node
    parse_error = collect_syntax_errors(root, source_bytes)
    result = empty_parse_result(
        rel_path,
        module_path,
        language="C#",
        language_id="csharp",
        parse_error=parse_error,
    )

    has_static_main = False
    has_top_level_stmt = False
    primary_namespace: str | None = None

    def walk_members(container: Any, ns_parts: list[str], class_stack: list[str]) -> None:
        nonlocal has_static_main, has_top_level_stmt, primary_namespace
        ns_str = ".".join(ns_parts) if ns_parts else None
        if ns_str and primary_namespace is None:
            primary_namespace = ns_str

        for child in container.children:
            ctype = child.type

            if ctype == "using_directive":
                name_node = None
                alias_name: str | None = None
                for ch in child.children:
                    if ch.is_named and ch.type in ("identifier", "qualified_name", "name_equals"):
                        if ch.type == "name_equals":
                            alias_name = safe_name(
                                compact_text(ch, source_bytes, MAX_IDENTIFIER_CHARS).rstrip("=").strip()
                            ) or None
                            continue
                        name_node = ch
                if name_node is not None:
                    mod = compact_text(name_node, source_bytes, 256)
                    if mod:
                        ln, _ = line_span(child)
                        is_static = any(node_text(c, source_bytes) == "static" for c in child.children)
                        imp_entry: dict[str, Any] = {
                            "module": mod,
                            "name": mod.rsplit(".", 1)[-1][:MAX_IDENTIFIER_CHARS],
                            "type": "cs_using_static" if is_static else "cs_using",
                            "wildcard": not is_static and alias_name is None,
                            "line": ln,
                        }
                        if alias_name:
                            imp_entry["alias"] = alias_name
                        result["imports"].append(imp_entry)
                continue

            if ctype in ("file_scoped_namespace_declaration", "namespace_declaration"):
                name_node = child.child_by_field_name("name")
                ns_name = compact_text(name_node, source_bytes, 256) if name_node else ""
                next_ns = [*ns_parts, ns_name] if ns_name else ns_parts
                if ctype == "file_scoped_namespace_declaration":
                    # In tree-sitter-c-sharp, file-scoped namespaces contain their declarations as children.
                    walk_members(child, next_ns, class_stack)
                else:
                    body = child.child_by_field_name("body")
                    if body is not None:
                        walk_members(body, next_ns, class_stack)
                continue

            if ctype == "global_statement":
                has_top_level_stmt = True
                continue

            if ctype in (
                "class_declaration",
                "struct_declaration",
                "interface_declaration",
                "record_declaration",
                "record_struct_declaration",
                "enum_declaration",
            ) and len(result["classes"]) < MAX_EXTRACTED_ITEMS:
                name_node = child.child_by_field_name("name")
                if name_node is None:
                    continue
                name = safe_name(node_text(name_node, source_bytes))
                if not name:
                    continue
                ln, end_ln = line_span(child)
                vis, mods = _extract_modifiers(child, source_bytes)
                attrs = _extract_attributes(child, source_bytes)
                bases = _extract_base_types(child, source_bytes)
                tparams = _extract_type_params(child, source_bytes)
                kind = ctype.replace("_declaration", "")
                fqn_parts = [*ns_parts, *class_stack, name]
                fqn = ".".join(fqn_parts) if fqn_parts else f"{module_path}.{name}"

                cls_entry: dict[str, Any] = {
                    "name": name,
                    "fqn": fqn,
                    "line": ln,
                    "end_line": end_ln,
                    "bases": bases,
                    "methods": [],
                    "fields": [],
                    "decorators": attrs,
                    "kind": kind,
                    "language": "C#",
                    "namespace": ns_str,
                    "visibility": vis,
                    "is_abstract": "abstract" in mods,
                    "is_static": "static" in mods,
                    "is_sealed": "sealed" in mods,
                    "is_partial": "partial" in mods,
                }
                if tparams:
                    cls_entry["is_template"] = True
                    cls_entry["template_params"] = tparams
                result["classes"].append(cls_entry)

                body = child.child_by_field_name("body")
                if body is not None:
                    _extract_type_body(
                        body,
                        cls_entry=cls_entry,
                        ns_parts=ns_parts,
                        class_stack=[*class_stack, name],
                        parent_fqn=fqn,
                    )
                continue

            if ctype == "delegate_declaration" and len(result["classes"]) < MAX_EXTRACTED_ITEMS:
                name_node = child.child_by_field_name("name")
                if name_node is not None:
                    name = safe_name(node_text(name_node, source_bytes))
                    ln, end_ln = line_span(child)
                    vis, _mods = _extract_modifiers(child, source_bytes)
                    fqn_parts = [*ns_parts, *class_stack, name]
                    fqn = ".".join(fqn_parts) if fqn_parts else f"{module_path}.{name}"
                    result["classes"].append({
                        "name": name,
                        "fqn": fqn,
                        "line": ln,
                        "end_line": end_ln,
                        "bases": [],
                        "methods": [],
                        "decorators": _extract_attributes(child, source_bytes),
                        "kind": "delegate",
                        "language": "C#",
                        "namespace": ns_str,
                        "visibility": vis,
                    })

    def _extract_type_body(
        body: Any,
        *,
        cls_entry: dict[str, Any],
        ns_parts: list[str],
        class_stack: list[str],
        parent_fqn: str,
    ) -> None:
        nonlocal has_static_main
        ns_str = ".".join(ns_parts) if ns_parts else None
        parent_name = class_stack[-1] if class_stack else None

        for member in body.children:
            mtype = member.type
            if mtype in (
                "class_declaration",
                "struct_declaration",
                "interface_declaration",
                "record_declaration",
                "record_struct_declaration",
                "enum_declaration",
                "delegate_declaration",
            ):
                # Recurse for nested types
                walk_members(_ContainerShim([member]), ns_parts, class_stack)
                continue

            if mtype in (
                "method_declaration",
                "constructor_declaration",
                "destructor_declaration",
                "operator_declaration",
            ) and len(result["functions"]) < MAX_EXTRACTED_ITEMS:
                name_node = member.child_by_field_name("name")
                if mtype == "destructor_declaration":
                    mname = f"~{parent_name}" if parent_name else "finalizer"
                elif mtype == "operator_declaration":
                    op_node = member.child_by_field_name("operator")
                    mname = f"operator {node_text(op_node, source_bytes)}" if op_node else "operator"
                elif name_node is not None:
                    mname = safe_name(node_text(name_node, source_bytes))
                else:
                    continue

                vis, mods = _extract_modifiers(member, source_bytes)
                attrs = _extract_attributes(member, source_bytes)
                params, param_types, is_ext = _extract_params(member.child_by_field_name("parameters"), source_bytes)
                ret_node = member.child_by_field_name("returns") or member.child_by_field_name("type")
                returns = compact_text(ret_node, source_bytes, 128) if ret_node else None
                tparams = _extract_type_params(member, source_bytes)
                fn_body = member.child_by_field_name("body")
                calls, cs_meta = _extract_calls_and_meta(fn_body, source_bytes)
                cf_steps = _extract_control_flow(fn_body, source_bytes)
                ln, end_ln = line_span(member)

                is_static = "static" in mods
                is_async = "async" in mods
                if mname == "Main" and is_static:
                    has_static_main = True

                sig_suffix = f"({','.join(param_types[:8])})" if param_types else "()"
                fqn = f"{parent_fqn}.{mname}{sig_suffix}"
                fn_entry: dict[str, Any] = {
                    "name": mname,
                    "fqn": fqn,
                    "line": ln,
                    "end_line": end_ln,
                    "params": params,
                    "param_types": param_types,
                    "returns": returns,
                    "calls": calls,
                    "decorators": attrs,
                    "is_async": is_async,
                    "is_static": is_static,
                    "is_virtual": "virtual" in mods or "override" in mods,
                    "is_constructor": mtype == "constructor_declaration",
                    "is_destructor": mtype == "destructor_declaration",
                    "is_operator": mtype == "operator_declaration",
                    "language": "C#",
                    "namespace": ns_str,
                    "parent_class": parent_name,
                    "class_name": parent_name,
                    "visibility": vis,
                    "control_flow": cf_steps,
                }
                if is_ext:
                    fn_entry["is_extension_method"] = True
                if tparams:
                    fn_entry["is_template"] = True
                    fn_entry["template_params"] = tparams
                if fn_body is None:
                    fn_entry["is_declaration"] = True
                if cs_meta:
                    fn_entry["cs_metadata"] = cs_meta
                result["functions"].append(fn_entry)
                if len(cls_entry["methods"]) < 64:
                    cls_entry["methods"].append({
                        "name": mname,
                        "fqn": fqn,
                        "params": params,
                        "line": ln,
                        "end_line": end_ln,
                        "calls": calls,
                        "is_async": is_async,
                        "is_static": is_static,
                        "visibility": vis,
                    })
                continue

            if mtype == "property_declaration":
                name_node = member.child_by_field_name("name")
                ty_node = member.child_by_field_name("type")
                if name_node is not None and len(cls_entry["fields"]) < 64:
                    pname = safe_name(node_text(name_node, source_bytes))
                    ptype = compact_text(ty_node, source_bytes, 96) if ty_node else ""
                    cls_entry["fields"].append({"name": pname, "type": ptype, "kind": "property"})
                continue

            if mtype == "field_declaration":
                vis, mods = _extract_modifiers(member, source_bytes)
                for sub in member.children:
                    if sub.type == "variable_declaration":
                        ty_node = sub.child_by_field_name("type")
                        ftype = compact_text(ty_node, source_bytes, 96) if ty_node else ""
                        for decl in sub.children:
                            if decl.type == "variable_declarator":
                                dn = decl.child_by_field_name("name")
                                if dn is not None and len(cls_entry["fields"]) < 64:
                                    cls_entry["fields"].append({
                                        "name": safe_name(node_text(dn, source_bytes)),
                                        "type": ftype,
                                        "visibility": vis,
                                    })
                continue

            if mtype == "event_field_declaration":
                for sub in member.children:
                    if sub.type == "variable_declaration":
                        ty_node = sub.child_by_field_name("type")
                        etype = compact_text(ty_node, source_bytes, 96) if ty_node else "event"
                        for decl in sub.children:
                            if decl.type == "variable_declarator":
                                dn = decl.child_by_field_name("name")
                                if dn is not None and len(cls_entry["fields"]) < 64:
                                    cls_entry["fields"].append({
                                        "name": safe_name(node_text(dn, source_bytes)),
                                        "type": etype,
                                        "kind": "event",
                                    })

    walk_members(root, [], [])

    if primary_namespace:
        result["package"] = primary_namespace
    result["is_entry_point"] = bool(has_static_main or has_top_level_stmt)
    return result


class _ContainerShim:
    def __init__(self, children: list[Any]) -> None:
        self.children = children


def parse_file(filepath: Path, repo_root: Path) -> dict[str, Any]:
    rel_path = filepath.relative_to(repo_root).as_posix()
    module_path = module_name_for_path(rel_path)
    try:
        source = filepath.read_text(encoding="utf-8", errors="ignore")
    except OSError as exc:
        return empty_parse_result(
            rel_path,
            module_path,
            language="C#",
            language_id="csharp",
            parse_error=f"Unable to read file: {exc}",
        )
    return parse_csharp_source(source, rel_path)
