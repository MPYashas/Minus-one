"""Tree-sitter based structural parser for Rust (`.rs`)."""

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

RUST_EXTS = (".rs",)

_RUST_NON_CALL_KEYWORDS = {
    "if", "else", "for", "while", "loop", "match", "return", "break", "continue",
    "unsafe", "async", "await", "move", "Some", "None", "Ok", "Err",
}

_LOCK = threading.Lock()
_RUST_LANGUAGE: Any = None


def _get_rust_language() -> Any:
    global _RUST_LANGUAGE
    if _RUST_LANGUAGE is None:
        with _LOCK:
            if _RUST_LANGUAGE is None:
                import tree_sitter
                import tree_sitter_rust

                _RUST_LANGUAGE = tree_sitter.Language(tree_sitter_rust.language())
    return _RUST_LANGUAGE


def _parse_rust_tree(source_bytes: bytes) -> Any:
    import tree_sitter

    parser = tree_sitter.Parser(_get_rust_language())
    return parser.parse(source_bytes)


def module_name_for_path(rel_path: str) -> str:
    path = rel_path.replace("\\", "/")
    if path.lower().endswith(".rs"):
        path = path[:-3]
    parts = [p for p in path.split("/") if p]
    if parts and parts[-1] == "mod":
        parts = parts[:-1]
    return ".".join(parts) or "lib"


def _rust_visibility(node: Any, source_bytes: bytes) -> str:
    for child in node.children:
        if child.type == "visibility_modifier":
            txt = compact_text(child, source_bytes, 32)
            if txt.startswith("pub"):
                return txt
    return "private"


def _preceding_attributes(children: list[Any], index: int, source_bytes: bytes) -> list[str]:
    attrs: list[str] = []
    i = index - 1
    while i >= 0 and children[i].type == "attribute_item":
        attrs.append(compact_text(children[i], source_bytes, 96))
        i -= 1
    attrs.reverse()
    return attrs[:16]


def _extract_params(params_node: Any, source_bytes: bytes) -> tuple[list[str], list[str]]:
    if params_node is None:
        return [], []
    names: list[str] = []
    types: list[str] = []
    for child in params_node.children:
        if child.type == "self_parameter":
            stxt = compact_text(child, source_bytes, 32)
            names.append("self")
            types.append(stxt or "self")
        elif child.type == "parameter":
            pat = child.child_by_field_name("pattern")
            ty = child.child_by_field_name("type")
            pname = compact_text(pat, source_bytes, 64) if pat else f"arg{len(names)}"
            ptype = compact_text(ty, source_bytes, 96) if ty else "auto"
            names.append(pname)
            types.append(ptype)
    return names[:64], types[:64]


def _extract_type_params(node: Any, source_bytes: bytes) -> list[str]:
    tp = node.child_by_field_name("type_parameters")
    if tp is None:
        return []
    out: list[str] = []
    for child in tp.children:
        if child.type in ("type_identifier", "constrained_type_parameter", "lifetime", "const_parameter"):
            out.append(compact_text(child, source_bytes, 64))
    return out[:16]


def _clean_type_name(node: Any, source_bytes: bytes) -> str:
    if node is None:
        return ""
    raw = compact_text(node, source_bytes, 128)
    if "<" in raw:
        raw = raw.split("<", 1)[0].strip()
    return raw.lstrip("&").replace("mut ", "").strip()


def _extract_calls_and_meta(body_node: Any, source_bytes: bytes) -> tuple[list[str], dict[str, Any]]:
    if body_node is None:
        return [], {}
    calls: set[str] = set()
    meta: dict[str, Any] = {
        "has_match": False,
        "has_unsafe_block": False,
        "has_closures": False,
        "has_await": False,
        "macro_calls": 0,
    }
    stack = [body_node]
    visited = 0
    while stack and visited < MAX_AST_NODES:
        node = stack.pop()
        visited += 1
        ntype = node.type
        if ntype == "match_expression":
            meta["has_match"] = True
        elif ntype == "unsafe_block":
            meta["has_unsafe_block"] = True
        elif ntype == "closure_expression":
            meta["has_closures"] = True
        elif ntype == "await_expression":
            meta["has_await"] = True
        elif ntype == "macro_invocation":
            meta["macro_calls"] += 1
            mnode = node.child_by_field_name("macro")
            if mnode is not None and len(calls) < MAX_CALLS_PER_SYMBOL:
                mname = compact_text(mnode, source_bytes, 64)
                if mname:
                    calls.add(f"{mname}!")
        elif ntype == "call_expression":
            fn_node = node.child_by_field_name("function")
            if fn_node is not None and len(calls) < MAX_CALLS_PER_SYMBOL:
                cname, qualified = _classify_rust_call(fn_node, source_bytes)
                if cname and cname not in _RUST_NON_CALL_KEYWORDS:
                    calls.add(cname)
                    if qualified and qualified != cname and len(calls) < MAX_CALLS_PER_SYMBOL:
                        calls.add(qualified)
            args_node = node.child_by_field_name("arguments")
            if args_node is not None:
                stack.append(args_node)
            continue

        for child in reversed(node.children):
            stack.append(child)

    compact_meta = {
        k: v
        for k, v in meta.items()
        if (isinstance(v, bool) and v) or (isinstance(v, int) and v > 0)
    }
    return sorted(calls), compact_meta


def _classify_rust_call(fn_node: Any, source_bytes: bytes) -> tuple[str | None, str | None]:
    ntype = fn_node.type
    if ntype == "identifier":
        name = safe_name(node_text(fn_node, source_bytes))
        return name, name
    if ntype == "field_expression":
        field = fn_node.child_by_field_name("field")
        val = fn_node.child_by_field_name("value")
        if field is not None:
            fname = safe_name(node_text(field, source_bytes))
            recv = compact_text(val, source_bytes, 64) if val else ""
            if recv and recv.replace("_", "").isalnum():
                return fname, f"{recv}.{fname}"
            return fname, fname
    if ntype == "scoped_identifier":
        full = compact_text(fn_node, source_bytes, MAX_IDENTIFIER_CHARS)
        leaf = full.rsplit("::", 1)[-1]
        return leaf or full, full
    if ntype == "generic_function":
        fn = fn_node.child_by_field_name("function")
        if fn is not None:
            return _classify_rust_call(fn, source_bytes)
    return None, None


def _extract_control_flow(body_node: Any, source_bytes: bytes) -> list[dict[str, Any]]:
    if body_node is None:
        return []
    steps: list[dict[str, Any]] = []

    def walk(node: Any, depth: int = 0) -> None:
        if len(steps) >= MAX_CONTROL_STEPS or depth > MAX_CONTROL_DEPTH or node is None:
            return
        ntype = node.type
        if ntype == "if_expression":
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
        if ntype == "match_expression":
            val = compact_text(node.child_by_field_name("value"), source_bytes, 56)
            ln, _ = line_span(node)
            steps.append({"type": "condition", "label": f"match {val}?" if val else "match?", "line": ln})
            body = node.child_by_field_name("body")
            if body is not None:
                walk(body, depth + 1)
            return
        if ntype in ("for_expression", "while_expression", "loop_expression"):
            ln, _ = line_span(node)
            kw = "for" if ntype == "for_expression" else "while" if ntype == "while_expression" else "loop"
            steps.append({"type": "loop", "label": kw, "line": ln})
            body = node.child_by_field_name("body")
            if body is not None:
                walk(body, depth + 1)
            return
        if ntype == "return_expression":
            ln, _ = line_span(node)
            steps.append({"type": "return", "label": compact_text(node, source_bytes, 64) or "return", "line": ln})
            return
        if ntype == "call_expression":
            fn_node = node.child_by_field_name("function")
            if fn_node is not None:
                cname, target = _classify_rust_call(fn_node, source_bytes)
                if cname and cname not in _RUST_NON_CALL_KEYWORDS:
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
        if ntype == "closure_expression" and node is not body_node:
            return
        for ch in node.children:
            walk(ch, depth + 1)

    walk(body_node)
    return steps


def _has_modifier(node: Any, modifier_text: str, source_bytes: bytes) -> bool:
    for child in node.children:
        if child.type == "function_modifiers":
            txt = compact_text(child, source_bytes, 64)
            if modifier_text in txt.split():
                return True
    return False


def _extract_struct_fields(body_node: Any, source_bytes: bytes) -> list[dict[str, Any]]:
    if body_node is None:
        return []
    fields: list[dict[str, Any]] = []
    for ch in body_node.children:
        if ch.type == "field_declaration":
            name_node = ch.child_by_field_name("name")
            ty_node = ch.child_by_field_name("type")
            if name_node is not None and len(fields) < 64:
                fields.append({
                    "name": safe_name(node_text(name_node, source_bytes)),
                    "type": compact_text(ty_node, source_bytes, 96) if ty_node else "",
                    "visibility": _rust_visibility(ch, source_bytes),
                })
        elif ch.type == "enum_variant":
            name_node = ch.child_by_field_name("name")
            if name_node is not None and len(fields) < 64:
                fields.append({
                    "name": safe_name(node_text(name_node, source_bytes)),
                    "type": "variant",
                })
    return fields


def parse_rust_source(source: str, rel_path: str) -> dict[str, Any]:
    module_path = module_name_for_path(rel_path)
    dir_parts = rel_path.replace("\\", "/").rsplit("/", 1)
    dir_pkg = dir_parts[0] if len(dir_parts) > 1 else ""

    if not source or not source.strip():
        return empty_parse_result(
            rel_path,
            module_path,
            language="Rust",
            language_id="rust",
            package=dir_pkg or None,
            empty_file=True,
        )

    source_bytes = source.encode("utf-8", errors="replace")
    try:
        tree = _parse_rust_tree(source_bytes)
    except Exception as exc:
        return empty_parse_result(
            rel_path,
            module_path,
            language="Rust",
            language_id="rust",
            package=dir_pkg or None,
            parse_error=f"Tree-sitter Rust parser error: {exc}",
        )

    root = tree.root_node
    parse_error = collect_syntax_errors(root, source_bytes)
    result = empty_parse_result(
        rel_path,
        module_path,
        language="Rust",
        language_id="rust",
        package=dir_pkg or None,
        parse_error=parse_error,
    )

    types_by_name: dict[str, dict[str, Any]] = {}
    methods_pending: list[tuple[str, dict[str, Any]]] = []
    has_main_fn = False

    def walk_scope(container: Any, namespace_parts: list[str]) -> None:
        nonlocal has_main_fn
        children = container.children
        ns_str = "::".join(namespace_parts) if namespace_parts else None
        fqn_prefix = f"{module_path}.{ns_str}" if ns_str else module_path

        for idx, child in enumerate(children):
            ctype = child.type
            if ctype == "attribute_item":
                continue
            attrs = _preceding_attributes(children, idx, source_bytes)

            if ctype == "use_declaration":
                arg = child.child_by_field_name("argument")
                if arg is not None:
                    raw_use = compact_text(arg, source_bytes, 256)
                    ln, _ = line_span(child)
                    result["imports"].append({
                        "module": raw_use,
                        "name": raw_use.rsplit("::", 1)[-1][:MAX_IDENTIFIER_CHARS],
                        "type": "rust_use",
                        "visibility": _rust_visibility(child, source_bytes),
                        "line": ln,
                    })
                continue

            if ctype == "mod_item":
                name_node = child.child_by_field_name("name")
                if name_node is None:
                    continue
                mod_name = safe_name(node_text(name_node, source_bytes))
                if not mod_name:
                    continue
                ln, _ = line_span(child)
                body = child.child_by_field_name("body")
                if body is None:
                    # External module declaration `mod foo;`
                    result["imports"].append({
                        "module": mod_name,
                        "name": mod_name,
                        "type": "rust_mod",
                        "visibility": _rust_visibility(child, source_bytes),
                        "line": ln,
                    })
                else:
                    walk_scope(body, [*namespace_parts, mod_name])
                continue

            if ctype in ("struct_item", "enum_item", "union_item", "trait_item", "type_item") and len(result["classes"]) < MAX_EXTRACTED_ITEMS:
                name_node = child.child_by_field_name("name")
                if name_node is None:
                    continue
                name = safe_name(node_text(name_node, source_bytes))
                if not name:
                    continue
                ln, end_ln = line_span(child)
                kind_map = {
                    "struct_item": "struct",
                    "enum_item": "enum",
                    "union_item": "union",
                    "trait_item": "trait",
                    "type_item": "type_alias",
                }
                tparams = _extract_type_params(child, source_bytes)
                cls_entry: dict[str, Any] = {
                    "name": name,
                    "fqn": f"{fqn_prefix}.{name}",
                    "line": ln,
                    "end_line": end_ln,
                    "bases": [],
                    "methods": [],
                    "decorators": attrs,
                    "kind": kind_map[ctype],
                    "language": "Rust",
                    "namespace": ns_str,
                    "visibility": _rust_visibility(child, source_bytes),
                }
                if tparams:
                    cls_entry["is_template"] = True
                    cls_entry["template_params"] = tparams
                body = child.child_by_field_name("body")
                if ctype in ("struct_item", "enum_item", "union_item") and body is not None:
                    cls_entry["fields"] = _extract_struct_fields(body, source_bytes)
                elif ctype == "trait_item":
                    bounds = child.child_by_field_name("bounds")
                    if bounds is not None:
                        cls_entry["bases"] = [
                            b.strip() for b in compact_text(bounds, source_bytes, 160).lstrip(":").split("+") if b.strip()
                        ][:16]
                    if body is not None:
                        for sub in body.children:
                            if sub.type in ("function_signature_item", "function_item"):
                                sn = sub.child_by_field_name("name")
                                if sn is not None:
                                    mname = safe_name(node_text(sn, source_bytes))
                                    mparams, _ = _extract_params(sub.child_by_field_name("parameters"), source_bytes)
                                    mln, mend = line_span(sub)
                                    cls_entry["methods"].append({
                                        "name": mname,
                                        "params": mparams,
                                        "line": mln,
                                        "end_line": mend,
                                        "is_declaration": sub.type == "function_signature_item",
                                        "is_async": _has_modifier(sub, "async", source_bytes),
                                        "visibility": "public",
                                    })
                            elif sub.type == "associated_type":
                                atn = sub.child_by_field_name("name")
                                if atn is not None:
                                    cls_entry.setdefault("fields", []).append({
                                        "name": safe_name(node_text(atn, source_bytes)),
                                        "type": "associated_type",
                                    })
                result["classes"].append(cls_entry)
                types_by_name[name] = cls_entry
                continue

            if ctype == "impl_item":
                ty_node = child.child_by_field_name("type")
                trait_node = child.child_by_field_name("trait")
                target_type = _clean_type_name(ty_node, source_bytes)
                trait_name = _clean_type_name(trait_node, source_bytes) if trait_node is not None else None
                if target_type and trait_name:
                    cls_obj = types_by_name.get(target_type)
                    if cls_obj is not None and trait_name not in cls_obj["bases"]:
                        cls_obj["bases"].append(trait_name)
                    elif cls_obj is None and len(result["classes"]) < MAX_EXTRACTED_ITEMS:
                        ln, end_ln = line_span(child)
                        impl_stub: dict[str, Any] = {
                            "name": target_type,
                            "fqn": f"{fqn_prefix}.{target_type}",
                            "line": ln,
                            "end_line": end_ln,
                            "bases": [trait_name],
                            "methods": [],
                            "decorators": attrs,
                            "kind": "impl",
                            "language": "Rust",
                            "namespace": ns_str,
                            "visibility": "public",
                        }
                        result["classes"].append(impl_stub)
                        types_by_name[target_type] = impl_stub
                body = child.child_by_field_name("body")
                if body is not None:
                    bchildren = body.children
                    for bidx, sub in enumerate(bchildren):
                        if sub.type != "function_item" or len(result["functions"]) >= MAX_EXTRACTED_ITEMS:
                            continue
                        sub_attrs = _preceding_attributes(bchildren, bidx, source_bytes)
                        fn_entry = _parse_function(
                            sub,
                            source_bytes,
                            fqn_prefix=fqn_prefix,
                            ns_str=ns_str,
                            parent_class=target_type or None,
                            trait_impl=trait_name,
                            attrs=sub_attrs,
                        )
                        if fn_entry is not None:
                            result["functions"].append(fn_entry)
                            if target_type:
                                methods_pending.append((target_type, {
                                    "name": fn_entry["name"],
                                    "fqn": fn_entry["fqn"],
                                    "params": fn_entry["params"],
                                    "line": fn_entry["line"],
                                    "end_line": fn_entry["end_line"],
                                    "calls": fn_entry["calls"],
                                    "is_async": fn_entry["is_async"],
                                    "is_static": fn_entry.get("is_static", False),
                                    "visibility": fn_entry["visibility"],
                                }))
                continue

            if ctype == "function_item" and len(result["functions"]) < MAX_EXTRACTED_ITEMS:
                fn_entry = _parse_function(
                    child,
                    source_bytes,
                    fqn_prefix=fqn_prefix,
                    ns_str=ns_str,
                    parent_class=None,
                    trait_impl=None,
                    attrs=attrs,
                )
                if fn_entry is not None:
                    if fn_entry["name"] == "main" and not namespace_parts:
                        has_main_fn = True
                    result["functions"].append(fn_entry)
                continue

            if ctype in ("const_item", "static_item") and len(result["variables"]) < MAX_EXTRACTED_ITEMS:
                name_node = child.child_by_field_name("name")
                ty_node = child.child_by_field_name("type")
                if name_node is not None:
                    vname = safe_name(node_text(name_node, source_bytes))
                    ln, end_ln = line_span(child)
                    result["variables"].append({
                        "name": vname,
                        "fqn": f"{fqn_prefix}.{vname}",
                        "line": ln,
                        "end_line": end_ln,
                        "scope": "const" if ctype == "const_item" else "static",
                        "type": compact_text(ty_node, source_bytes, 96) if ty_node else None,
                        "visibility": _rust_visibility(child, source_bytes),
                    })
                continue

            if ctype == "macro_definition" and len(result["functions"]) < MAX_EXTRACTED_ITEMS:
                name_node = child.child_by_field_name("name")
                if name_node is not None:
                    mname = safe_name(node_text(name_node, source_bytes))
                    ln, end_ln = line_span(child)
                    result["functions"].append({
                        "name": f"{mname}!",
                        "raw_name": mname,
                        "fqn": f"{fqn_prefix}.{mname}!",
                        "line": ln,
                        "end_line": end_ln,
                        "params": [],
                        "returns": "macro",
                        "calls": [],
                        "decorators": attrs,
                        "is_async": False,
                        "is_macro": True,
                        "language": "Rust",
                        "namespace": ns_str,
                        "visibility": "public" if any("macro_export" in a for a in attrs) else "private",
                    })

    walk_scope(root, [])

    for target_type, m_entry in methods_pending:
        cls_obj = types_by_name.get(target_type)
        if cls_obj is not None and len(cls_obj["methods"]) < 64:
            cls_obj["methods"].append(m_entry)

    leaf_name = rel_path.replace("\\", "/").rsplit("/", 1)[-1].lower()
    result["is_entry_point"] = bool(has_main_fn or leaf_name in ("main.rs", "lib.rs"))
    return result


def _parse_function(
    node: Any,
    source_bytes: bytes,
    *,
    fqn_prefix: str,
    ns_str: str | None,
    parent_class: str | None,
    trait_impl: str | None,
    attrs: list[str],
) -> dict[str, Any] | None:
    name_node = node.child_by_field_name("name")
    if name_node is None:
        return None
    name = safe_name(node_text(name_node, source_bytes))
    if not name:
        return None
    params, param_types = _extract_params(node.child_by_field_name("parameters"), source_bytes)
    ret_node = node.child_by_field_name("return_type")
    returns = compact_text(ret_node, source_bytes, 128) if ret_node else None
    tparams = _extract_type_params(node, source_bytes)
    body = node.child_by_field_name("body")
    calls, meta = _extract_calls_and_meta(body, source_bytes)
    cf_steps = _extract_control_flow(body, source_bytes)
    ln, end_ln = line_span(node)
    is_async = _has_modifier(node, "async", source_bytes)
    is_unsafe = _has_modifier(node, "unsafe", source_bytes)
    is_static = bool(parent_class) and (not params or params[0] != "self")
    fqn = f"{fqn_prefix}.{parent_class}.{name}" if parent_class else f"{fqn_prefix}.{name}"

    entry: dict[str, Any] = {
        "name": name,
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
        "language": "Rust",
        "namespace": ns_str,
        "visibility": _rust_visibility(node, source_bytes),
        "control_flow": cf_steps,
    }
    if parent_class:
        entry["parent_class"] = parent_class
        entry["class_name"] = parent_class
    if trait_impl:
        entry["trait_impl"] = trait_impl
    if is_unsafe:
        entry["is_unsafe"] = True
    if tparams:
        entry["is_template"] = True
        entry["template_params"] = tparams
    if any("#[test]" in a or "tokio::test" in a for a in attrs):
        entry["is_test"] = True
    if any("proc_macro" in a for a in attrs):
        entry["is_proc_macro"] = True
    if meta:
        entry["rust_metadata"] = meta
    return entry


def parse_file(filepath: Path, repo_root: Path) -> dict[str, Any]:
    rel_path = filepath.relative_to(repo_root).as_posix()
    module_path = module_name_for_path(rel_path)
    try:
        source = filepath.read_text(encoding="utf-8", errors="ignore")
    except OSError as exc:
        return empty_parse_result(
            rel_path,
            module_path,
            language="Rust",
            language_id="rust",
            parse_error=f"Unable to read file: {exc}",
        )
    return parse_rust_source(source, rel_path)
