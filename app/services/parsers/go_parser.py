"""Tree-sitter based structural parser for Go (`.go`)."""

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

GO_EXTS = (".go",)

_GO_NON_CALL_KEYWORDS = {
    "make", "new", "len", "cap", "append", "copy", "close", "delete",
    "complex", "real", "imag", "clear", "min", "max", "print", "println",
    "if", "for", "switch", "select", "go", "defer", "return", "range",
}

_LOCK = threading.Lock()
_GO_LANGUAGE: Any = None


def _get_go_language() -> Any:
    global _GO_LANGUAGE
    if _GO_LANGUAGE is None:
        with _LOCK:
            if _GO_LANGUAGE is None:
                import tree_sitter
                import tree_sitter_go

                _GO_LANGUAGE = tree_sitter.Language(tree_sitter_go.language())
    return _GO_LANGUAGE


def _parse_go_tree(source_bytes: bytes) -> Any:
    import tree_sitter

    parser = tree_sitter.Parser(_get_go_language())
    return parser.parse(source_bytes)


def module_name_for_path(rel_path: str) -> str:
    path = rel_path.replace("\\", "/")
    if path.lower().endswith(".go"):
        path = path[:-3]
    return path.replace("/", ".")


def _go_visibility(name: str) -> str:
    if not name:
        return "package"
    return "public" if name[0].isupper() else "package"


def _extract_params(params_node: Any, source_bytes: bytes) -> tuple[list[str], list[str]]:
    if params_node is None:
        return [], []
    names: list[str] = []
    types: list[str] = []
    for child in params_node.children:
        if child.type == "parameter_declaration":
            type_node = child.child_by_field_name("type")
            ptype = compact_text(type_node, source_bytes, 96) if type_node else ""
            param_names = [
                safe_name(node_text(ch, source_bytes))
                for ch in child.children
                if ch.type == "identifier"
            ]
            if param_names:
                for pname in param_names:
                    names.append(pname)
                    types.append(ptype or "any")
            elif ptype:
                names.append(f"arg{len(names)}")
                types.append(ptype)
        elif child.type == "variadic_parameter_declaration":
            name_node = child.child_by_field_name("name")
            type_node = child.child_by_field_name("type")
            pname = safe_name(node_text(name_node, source_bytes)) if name_node else "args"
            ptype = compact_text(type_node, source_bytes, 96) if type_node else "any"
            names.append(pname)
            types.append(f"...{ptype}")
    return names[:64], types[:64]


def _extract_receiver(params_node: Any, source_bytes: bytes) -> tuple[str | None, str | None, bool]:
    """Return `(receiver_var, base_type_name, is_pointer)` for a Go method receiver."""
    if params_node is None:
        return None, None, False
    for child in params_node.children:
        if child.type == "parameter_declaration":
            name_node = child.child_by_field_name("name")
            type_node = child.child_by_field_name("type")
            recv_var = safe_name(node_text(name_node, source_bytes)) if name_node else None
            raw_type = compact_text(type_node, source_bytes, 128) if type_node else ""
            is_ptr = raw_type.startswith("*")
            clean = raw_type.lstrip("*").strip()
            if "[" in clean:
                clean = clean.split("[", 1)[0].strip()
            return recv_var, (clean or None), is_ptr
    return None, None, False


def _extract_return_type(result_node: Any, source_bytes: bytes) -> str | None:
    if result_node is None:
        return None
    text = compact_text(result_node, source_bytes, 128)
    return text or None


def _extract_type_params(node: Any, source_bytes: bytes) -> list[str]:
    tp = node.child_by_field_name("type_parameters")
    if tp is None:
        return []
    out: list[str] = []
    for child in tp.children:
        if child.type == "type_parameter_declaration":
            out.append(compact_text(child, source_bytes, 64))
    return out[:16]


def _extract_calls_and_meta(body_node: Any, source_bytes: bytes) -> tuple[list[str], dict[str, Any]]:
    if body_node is None:
        return [], {}
    calls: set[str] = set()
    meta: dict[str, Any] = {
        "goroutines": 0,
        "has_channels": False,
        "has_select": False,
        "defers": 0,
        "has_panic_recover": False,
        "has_closures": False,
    }
    stack = [body_node]
    visited = 0
    while stack and visited < MAX_AST_NODES:
        node = stack.pop()
        visited += 1
        ntype = node.type
        if ntype == "go_statement":
            meta["goroutines"] += 1
        elif ntype == "select_statement":
            meta["has_select"] = True
        elif ntype == "defer_statement":
            meta["defers"] += 1
        elif ntype in ("channel_type", "send_statement"):
            meta["has_channels"] = True
        elif ntype == "func_literal" and node is not body_node:
            meta["has_closures"] = True
        elif ntype == "call_expression":
            fn_node = node.child_by_field_name("function")
            if fn_node is not None and len(calls) < MAX_CALLS_PER_SYMBOL:
                cname, qualified = _classify_go_call(fn_node, source_bytes)
                if cname in ("panic", "recover"):
                    meta["has_panic_recover"] = True
                if cname and cname not in _GO_NON_CALL_KEYWORDS:
                    calls.add(cname)
                    if qualified and qualified != cname and len(calls) < MAX_CALLS_PER_SYMBOL:
                        calls.add(qualified)
            args_node = node.child_by_field_name("arguments")
            if args_node is not None:
                stack.append(args_node)
            if fn_node is not None and fn_node.type == "func_literal":
                stack.append(fn_node)
            continue

        for child in reversed(node.children):
            stack.append(child)

    compact_meta = {
        k: v
        for k, v in meta.items()
        if (isinstance(v, bool) and v) or (isinstance(v, int) and v > 0)
    }
    return sorted(calls), compact_meta


def _classify_go_call(fn_node: Any, source_bytes: bytes) -> tuple[str | None, str | None]:
    ntype = fn_node.type
    if ntype == "identifier":
        name = safe_name(node_text(fn_node, source_bytes))
        return name, name
    if ntype == "selector_expression":
        field = fn_node.child_by_field_name("field")
        operand = fn_node.child_by_field_name("operand")
        if field is not None:
            fname = safe_name(node_text(field, source_bytes))
            op = compact_text(operand, source_bytes, 64) if operand is not None else ""
            if op and op.replace("_", "").isalnum():
                return fname, f"{op}.{fname}"
            return fname, fname
    if ntype == "index_expression":
        operand = fn_node.child_by_field_name("operand")
        if operand is not None:
            return _classify_go_call(operand, source_bytes)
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
            steps.append({"type": "condition", "label": f"if {cond}?" if cond else "if?", "line": ln})
            conseq = node.child_by_field_name("consequence")
            if conseq is not None:
                walk(conseq, depth + 1)
            alt = node.child_by_field_name("alternative")
            if alt is not None:
                walk(alt, depth + 1)
            return
        if ntype in ("expression_switch_statement", "type_switch_statement"):
            val = compact_text(node.child_by_field_name("value"), source_bytes, 56)
            ln, _ = line_span(node)
            steps.append({"type": "condition", "label": f"switch {val}?" if val else "switch?", "line": ln})
            for ch in node.children:
                if ch.type in ("expression_case", "type_case", "default_case"):
                    walk(ch, depth + 1)
            return
        if ntype == "select_statement":
            ln, _ = line_span(node)
            steps.append({"type": "condition", "label": "select channel?", "line": ln})
            for ch in node.children:
                walk(ch, depth + 1)
            return
        if ntype == "for_statement":
            ln, _ = line_span(node)
            steps.append({"type": "loop", "label": "for loop", "line": ln})
            body = node.child_by_field_name("body")
            if body is not None:
                walk(body, depth + 1)
            return
        if ntype == "go_statement":
            ln, _ = line_span(node)
            steps.append({"type": "function_call", "label": compact_text(node, source_bytes, 72), "line": ln})
            return
        if ntype == "defer_statement":
            ln, _ = line_span(node)
            steps.append({"type": "function_call", "label": compact_text(node, source_bytes, 72), "line": ln})
            return
        if ntype == "return_statement":
            ln, _ = line_span(node)
            steps.append({"type": "return", "label": compact_text(node, source_bytes, 64) or "return", "line": ln})
            return
        if ntype == "call_expression":
            fn_node = node.child_by_field_name("function")
            if fn_node is not None:
                cname, target = _classify_go_call(fn_node, source_bytes)
                if cname and cname not in _GO_NON_CALL_KEYWORDS:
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
        if ntype == "func_literal" and node is not body_node:
            return
        for ch in node.children:
            walk(ch, depth + 1)

    walk(body_node)
    return steps


def parse_go_source(source: str, rel_path: str) -> dict[str, Any]:
    module_path = module_name_for_path(rel_path)
    dir_parts = rel_path.replace("\\", "/").rsplit("/", 1)
    dir_pkg = dir_parts[0] if len(dir_parts) > 1 else ""

    if not source or not source.strip():
        return empty_parse_result(
            rel_path,
            module_path,
            language="Go",
            language_id="go",
            package=dir_pkg or None,
            empty_file=True,
        )

    source_bytes = source.encode("utf-8", errors="replace")
    try:
        tree = _parse_go_tree(source_bytes)
    except Exception as exc:
        return empty_parse_result(
            rel_path,
            module_path,
            language="Go",
            language_id="go",
            package=dir_pkg or None,
            parse_error=f"Tree-sitter Go parser error: {exc}",
        )

    root = tree.root_node
    parse_error = collect_syntax_errors(root, source_bytes)
    result = empty_parse_result(
        rel_path,
        module_path,
        language="Go",
        language_id="go",
        package=dir_pkg or None,
        parse_error=parse_error,
    )

    go_package_name: str | None = None
    has_main_func = False
    types_by_name: dict[str, dict[str, Any]] = {}
    methods_pending: list[tuple[str, dict[str, Any]]] = []

    for child in root.children:
        ctype = child.type

        if ctype == "package_clause":
            for ch in child.children:
                if ch.type == "package_identifier":
                    go_package_name = safe_name(node_text(ch, source_bytes))
                    break
            if go_package_name:
                result["go_package"] = go_package_name
            continue

        if ctype == "import_declaration":
            for spec in _iter_import_specs(child):
                path_node = spec.child_by_field_name("path")
                if path_node is None:
                    continue
                raw_path = node_text(path_node, source_bytes).strip().strip('"`')
                if not raw_path:
                    continue
                name_node = spec.child_by_field_name("name")
                alias = safe_name(node_text(name_node, source_bytes)) if name_node is not None else None
                ln, _ = line_span(spec)
                imp_entry: dict[str, Any] = {
                    "module": raw_path[:512],
                    "name": (alias or raw_path.rsplit("/", 1)[-1])[:MAX_IDENTIFIER_CHARS],
                    "type": "go_import",
                    "line": ln,
                }
                if alias:
                    imp_entry["alias"] = alias
                    if alias == ".":
                        imp_entry["wildcard"] = True
                result["imports"].append(imp_entry)
            continue

        if ctype == "type_declaration" and len(result["classes"]) < MAX_EXTRACTED_ITEMS:
            for spec in child.children:
                if spec.type not in ("type_spec", "type_alias"):
                    continue
                name_node = spec.child_by_field_name("name")
                type_node = spec.child_by_field_name("type")
                if name_node is None:
                    continue
                name = safe_name(node_text(name_node, source_bytes))
                if not name:
                    continue
                ln, end_ln = line_span(spec)
                fqn = f"{module_path}.{name}"
                tparams = _extract_type_params(spec, source_bytes)
                cls_entry: dict[str, Any] = {
                    "name": name,
                    "fqn": fqn,
                    "line": ln,
                    "end_line": end_ln,
                    "bases": [],
                    "methods": [],
                    "decorators": [],
                    "language": "Go",
                    "visibility": _go_visibility(name),
                    "namespace": go_package_name,
                }
                if tparams:
                    cls_entry["is_template"] = True
                    cls_entry["template_params"] = tparams
                if spec.type == "type_alias":
                    cls_entry["kind"] = "type_alias"
                    if type_node is not None:
                        cls_entry["target_type"] = compact_text(type_node, source_bytes, 128)
                elif type_node is not None and type_node.type == "struct_type":
                    cls_entry["kind"] = "struct"
                    fields, embedded = _extract_struct_fields(type_node, source_bytes)
                    if fields:
                        cls_entry["fields"] = fields
                    if embedded:
                        cls_entry["bases"] = embedded
                elif type_node is not None and type_node.type == "interface_type":
                    cls_entry["kind"] = "interface"
                    imethods, embedded = _extract_interface_members(type_node, source_bytes)
                    cls_entry["methods"] = imethods
                    if embedded:
                        cls_entry["bases"] = embedded
                else:
                    cls_entry["kind"] = "type"
                    if type_node is not None:
                        cls_entry["target_type"] = compact_text(type_node, source_bytes, 128)

                result["classes"].append(cls_entry)
                types_by_name[name] = cls_entry
            continue

        if ctype in ("const_declaration", "var_declaration") and len(result["variables"]) < MAX_EXTRACTED_ITEMS:
            scope = "const" if ctype == "const_declaration" else "package"
            spec_type = "const_spec" if ctype == "const_declaration" else "var_spec"
            for spec in child.children:
                if spec.type != spec_type:
                    continue
                type_node = spec.child_by_field_name("type")
                vtype = compact_text(type_node, source_bytes, 96) if type_node else None
                ln, end_ln = line_span(spec)
                for ch in spec.children:
                    if ch.type == "identifier" and len(result["variables"]) < MAX_EXTRACTED_ITEMS:
                        vname = safe_name(node_text(ch, source_bytes))
                        if vname and vname != "_":
                            result["variables"].append({
                                "name": vname,
                                "fqn": f"{module_path}.{vname}",
                                "line": ln,
                                "end_line": end_ln,
                                "scope": scope,
                                "type": vtype,
                                "visibility": _go_visibility(vname),
                            })
            continue

        if ctype == "function_declaration" and len(result["functions"]) < MAX_EXTRACTED_ITEMS:
            name_node = child.child_by_field_name("name")
            if name_node is None:
                continue
            name = safe_name(node_text(name_node, source_bytes))
            if not name:
                continue
            if name == "main":
                has_main_func = True
            params, param_types = _extract_params(child.child_by_field_name("parameters"), source_bytes)
            returns = _extract_return_type(child.child_by_field_name("result"), source_bytes)
            tparams = _extract_type_params(child, source_bytes)
            body = child.child_by_field_name("body")
            calls, conc_meta = _extract_calls_and_meta(body, source_bytes)
            cf_steps = _extract_control_flow(body, source_bytes)
            ln, end_ln = line_span(child)
            fn_entry: dict[str, Any] = {
                "name": name,
                "fqn": f"{module_path}.{name}",
                "line": ln,
                "end_line": end_ln,
                "params": params,
                "param_types": param_types,
                "returns": returns,
                "calls": calls,
                "decorators": [],
                "is_async": bool(conc_meta.get("goroutines")),
                "language": "Go",
                "namespace": go_package_name,
                "visibility": _go_visibility(name),
                "control_flow": cf_steps,
            }
            if tparams:
                fn_entry["is_template"] = True
                fn_entry["template_params"] = tparams
            if conc_meta:
                fn_entry["concurrency"] = conc_meta
            result["functions"].append(fn_entry)
            continue

        if ctype == "method_declaration" and len(result["functions"]) < MAX_EXTRACTED_ITEMS:
            name_node = child.child_by_field_name("name")
            if name_node is None:
                continue
            name = safe_name(node_text(name_node, source_bytes))
            if not name:
                continue
            recv_var, recv_type, is_ptr = _extract_receiver(child.child_by_field_name("receiver"), source_bytes)
            params, param_types = _extract_params(child.child_by_field_name("parameters"), source_bytes)
            returns = _extract_return_type(child.child_by_field_name("result"), source_bytes)
            body = child.child_by_field_name("body")
            calls, conc_meta = _extract_calls_and_meta(body, source_bytes)
            cf_steps = _extract_control_flow(body, source_bytes)
            ln, end_ln = line_span(child)
            fqn = f"{module_path}.{recv_type}.{name}" if recv_type else f"{module_path}.{name}"
            fn_entry = {
                "name": name,
                "fqn": fqn,
                "line": ln,
                "end_line": end_ln,
                "params": params,
                "param_types": param_types,
                "returns": returns,
                "calls": calls,
                "decorators": [],
                "is_async": bool(conc_meta.get("goroutines")),
                "language": "Go",
                "namespace": go_package_name,
                "parent_class": recv_type,
                "class_name": recv_type,
                "receiver": f"*{recv_type}" if (recv_type and is_ptr) else recv_type,
                "receiver_name": recv_var,
                "visibility": _go_visibility(name),
                "control_flow": cf_steps,
            }
            if conc_meta:
                fn_entry["concurrency"] = conc_meta
            result["functions"].append(fn_entry)
            if recv_type:
                methods_pending.append((recv_type, {
                    "name": name,
                    "fqn": fqn,
                    "params": params,
                    "line": ln,
                    "end_line": end_ln,
                    "calls": calls,
                    "is_async": bool(conc_meta.get("goroutines")),
                    "visibility": _go_visibility(name),
                }))

    for recv_type, m_entry in methods_pending:
        target_cls = types_by_name.get(recv_type)
        if target_cls is not None and len(target_cls["methods"]) < 64:
            target_cls["methods"].append(m_entry)

    result["is_entry_point"] = bool(go_package_name == "main" and has_main_func)
    if go_package_name:
        # Keep directory-level package path consistent for graph_builder same-package resolution
        result["package"] = dir_pkg or go_package_name
    return result


def _iter_import_specs(import_decl: Any) -> list[Any]:
    specs: list[Any] = []
    for child in import_decl.children:
        if child.type == "import_spec":
            specs.append(child)
        elif child.type == "import_spec_list":
            for sub in child.children:
                if sub.type == "import_spec":
                    specs.append(sub)
    return specs


def _extract_struct_fields(struct_node: Any, source_bytes: bytes) -> tuple[list[dict[str, Any]], list[str]]:
    fields: list[dict[str, Any]] = []
    embedded: list[str] = []
    for child in struct_node.children:
        if child.type != "field_declaration_list":
            continue
        for decl in child.children:
            if decl.type != "field_declaration":
                continue
            type_node = decl.child_by_field_name("type")
            ftype = compact_text(type_node, source_bytes, 96) if type_node else ""
            fnames = [
                safe_name(node_text(ch, source_bytes))
                for ch in decl.children
                if ch.type == "field_identifier"
            ]
            if fnames:
                for fn in fnames:
                    if len(fields) < 64:
                        fields.append({"name": fn, "type": ftype})
            elif ftype:
                clean = ftype.lstrip("*").split("[", 1)[0].strip()
                if clean:
                    embedded.append(clean)
                    if len(fields) < 64:
                        fields.append({"name": clean, "type": ftype, "embedded": True})
    return fields, embedded[:16]


def _extract_interface_members(iface_node: Any, source_bytes: bytes) -> tuple[list[dict[str, Any]], list[str]]:
    methods: list[dict[str, Any]] = []
    embedded: list[str] = []
    for child in iface_node.children:
        if child.type == "method_elem":
            name_node = child.child_by_field_name("name")
            if name_node is None:
                continue
            mname = safe_name(node_text(name_node, source_bytes))
            params, _ = _extract_params(child.child_by_field_name("parameters"), source_bytes)
            ln, end_ln = line_span(child)
            if mname and len(methods) < 64:
                methods.append({
                    "name": mname,
                    "params": params,
                    "line": ln,
                    "end_line": end_ln,
                    "is_declaration": True,
                    "visibility": _go_visibility(mname),
                })
        elif child.type == "type_elem":
            raw = compact_text(child, source_bytes, 96).lstrip("~*").split("[", 1)[0].strip()
            if raw:
                embedded.append(raw)
    return methods, embedded[:16]


def parse_file(filepath: Path, repo_root: Path) -> dict[str, Any]:
    rel_path = filepath.relative_to(repo_root).as_posix()
    module_path = module_name_for_path(rel_path)
    try:
        source = filepath.read_text(encoding="utf-8", errors="ignore")
    except OSError as exc:
        return empty_parse_result(
            rel_path,
            module_path,
            language="Go",
            language_id="go",
            parse_error=f"Unable to read file: {exc}",
        )
    return parse_go_source(source, rel_path)
