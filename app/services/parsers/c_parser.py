"""Tree-sitter structural parser for C source and header files (`.c`, `.h`).

Extracts functions (definitions & declarations/prototypes), return types,
parameters (pointers, arrays, variadics, function pointers), local & global
variables, constants & `#define` macros, structs, unions, enums, typedefs,
`#include` dependencies (local vs system), true call expressions,
function-to-struct type references, and lightweight control-flow steps.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

from app.services.parsers.base import empty_parse_result
from app.services.parsers.c_cpp_common import (
    MAX_EXTRACTED_ITEMS,
    collect_syntax_errors,
    compact_text,
    extract_calls_from_body,
    extract_control_flow_steps,
    extract_parameter_list,
    extract_type_references,
    find_function_declarator,
    line_span,
    module_name_for_path,
    node_text,
    package_for_module,
    parse_c_tree,
    parse_include_directive,
    parse_preproc_def,
    safe_name,
    unwrap_declarator_name,
)


def _extract_storage_and_quals(node: Any, source_bytes: bytes) -> tuple[list[str], str]:
    specs: list[str] = []
    for ch in node.children:
        if ch.type in ("storage_class_specifier", "type_qualifier", "function_specifier"):
            specs.append(node_text(ch, source_bytes))
    visibility = "private" if "static" in specs else "public"
    return specs, visibility


def _extract_return_type(node: Any, source_bytes: bytes) -> str | None:
    type_node = node.child_by_field_name("type")
    if type_node is None:
        return None
    parts: list[str] = []
    for ch in node.children:
        if ch.type in ("type_qualifier",):
            parts.append(node_text(ch, source_bytes))
        elif ch == type_node:
            parts.append(compact_text(type_node, source_bytes, 96))
            break
    decl = node.child_by_field_name("declarator")
    if decl is not None and decl.type == "pointer_declarator":
        parts.append("*")
    result = " ".join(parts).strip()
    return result[:128] or None


def _extract_struct_fields(body_node: Any, source_bytes: bytes) -> list[dict[str, Any]]:
    fields: list[dict[str, Any]] = []
    if body_node is None:
        return fields
    for ch in body_node.children:
        if ch.type != "field_declaration":
            continue
        ftype_node = ch.child_by_field_name("type")
        ftype = compact_text(ftype_node, source_bytes, 96) if ftype_node is not None else None
        decls = [c for c in ch.children if c.type == "field_identifier" or c.type in (
            "pointer_declarator", "array_declarator", "function_declarator", "parenthesized_declarator",
        )]
        ln, _ = line_span(ch)
        if not decls:
            # Handle bitfield or field_declaration with `declarator` field
            dnode = ch.child_by_field_name("declarator")
            if dnode is not None:
                decls = [dnode]
        for d in decls:
            fname, flags = unwrap_declarator_name(d, source_bytes)
            if fname:
                ft = ftype or ""
                if "pointer" in flags:
                    ft = f"{ft}*" if ft else "*"
                if "array" in flags:
                    ft = f"{ft}[]" if ft else "[]"
                fields.append({
                    "name": fname,
                    "type": ft[:96] or None,
                    "line": ln,
                })
        if len(fields) >= 64:
            break
    return fields


def _extract_enum_constants(
    body_node: Any,
    source_bytes: bytes,
    enum_fqn: str,
    enum_name: str,
) -> list[dict[str, Any]]:
    consts: list[dict[str, Any]] = []
    if body_node is None:
        return consts
    for ch in body_node.children:
        if ch.type != "enumerator":
            continue
        name_node = ch.child_by_field_name("name")
        if name_node is None:
            continue
        cname = safe_name(node_text(name_node, source_bytes))
        if not cname:
            continue
        ln, end_ln = line_span(ch)
        consts.append({
            "name": cname,
            "fqn": f"{enum_fqn}.{cname}",
            "line": ln,
            "end_line": end_ln,
            "scope": "enum",
            "type": enum_name,
        })
        if len(consts) >= MAX_EXTRACTED_ITEMS:
            break
    return consts


def _extract_local_variables(body_node: Any, source_bytes: bytes) -> list[dict[str, Any]]:
    locals_out: list[dict[str, Any]] = []
    if body_node is None:
        return locals_out
    stack = [body_node]
    visited = 0
    while stack and visited < 5000 and len(locals_out) < 64:
        node = stack.pop()
        visited += 1
        if node.type == "declaration":
            type_node = node.child_by_field_name("type")
            vtype = compact_text(type_node, source_bytes, 64) if type_node is not None else None
            ln, _ = line_span(node)
            for ch in node.children:
                if ch.type in ("init_declarator", "identifier", "pointer_declarator", "array_declarator"):
                    if find_function_declarator(ch) is not None:
                        continue
                    vname, flags = unwrap_declarator_name(ch, source_bytes)
                    if vname:
                        ft = vtype or ""
                        if "pointer" in flags:
                            ft = f"{ft}*" if ft else "*"
                        if "array" in flags:
                            ft = f"{ft}[]" if ft else "[]"
                        locals_out.append({
                            "name": vname,
                            "type": ft[:64] or None,
                            "line": ln,
                            "scope": "local",
                        })
            continue
        for ch in reversed(node.children):
            stack.append(ch)
    return locals_out


class _CParserWalker:
    def __init__(self, source_bytes: bytes, rel_path: str, module_path: str):
        self.source_bytes = source_bytes
        self.rel_path = rel_path
        self.module_path = module_path
        self.imports: list[dict[str, Any]] = []
        self.classes: list[dict[str, Any]] = []
        self.functions: list[dict[str, Any]] = []
        self.variables: list[dict[str, Any]] = []
        self.is_entry_point = False
        self._seen_types: set[str] = set()
        self._seen_fn_keys: set[tuple[str, bool, int]] = set()
        self._defined_fn_names: set[str] = set()

    def walk_container(self, container: Any) -> None:
        """Walk top-level translation unit or preprocessor conditional blocks."""
        for child in container.children:
            ctype = child.type

            if ctype == "preproc_include":
                if len(self.imports) < MAX_EXTRACTED_ITEMS:
                    imp = parse_include_directive(child, self.source_bytes)
                    if imp is not None:
                        self.imports.append(imp)
                continue

            if ctype == "preproc_def":
                if len(self.variables) < MAX_EXTRACTED_ITEMS:
                    macro = parse_preproc_def(child, self.source_bytes, self.module_path)
                    if macro is not None:
                        self.variables.append(macro)
                continue

            if ctype in ("preproc_ifdef", "preproc_ifndef", "preproc_if", "preproc_else", "preproc_elif", "linkage_specification"):
                self.walk_container(child)
                continue

            if ctype == "function_definition":
                self._handle_function_definition(child)
                continue

            if ctype == "type_definition":
                self._handle_typedef(child)
                continue

            if ctype == "declaration":
                self._handle_declaration(child)
                continue

            if ctype in ("struct_specifier", "union_specifier", "enum_specifier"):
                self._handle_tag_type(child)
                continue

    def _record_tag_type(
        self,
        spec_node: Any,
        *,
        alias_name: str | None = None,
        typedef_line: tuple[int, int] | None = None,
    ) -> str | None:
        spec_type = spec_node.type
        kind = spec_type.removesuffix("_specifier")  # struct | union | enum
        body_node = spec_node.child_by_field_name("body")
        name_node = spec_node.child_by_field_name("name")
        tag_name = safe_name(node_text(name_node, self.source_bytes)) if name_node is not None else ""
        display_name = alias_name or tag_name
        if not display_name:
            return None

        if body_node is None and alias_name is None:
            # Forward declaration without body — skip duplicate empty shell
            return display_name

        if display_name in self._seen_types and body_node is None:
            return display_name

        self._seen_types.add(display_name)
        ln, end_ln = typedef_line if typedef_line is not None else line_span(spec_node)
        fqn = f"{self.module_path}.{display_name}"

        fields = []
        if kind in ("struct", "union") and body_node is not None:
            fields = _extract_struct_fields(body_node, self.source_bytes)
        elif kind == "enum" and body_node is not None:
            for ec in _extract_enum_constants(body_node, self.source_bytes, fqn, display_name):
                if len(self.variables) < MAX_EXTRACTED_ITEMS:
                    self.variables.append(ec)

        # Avoid duplicating identical record when typedef wraps a named struct
        existing = next((c for c in self.classes if c["name"] == display_name), None)
        if existing is not None:
            if fields and not existing.get("fields"):
                existing["fields"] = fields
            return display_name

        if len(self.classes) < MAX_EXTRACTED_ITEMS:
            self.classes.append({
                "name": display_name,
                "fqn": fqn,
                "kind": kind,
                "language": "C",
                "line": ln,
                "end_line": end_ln,
                "bases": [],
                "methods": [],
                "decorators": [],
                "fields": fields,
                "tag_name": tag_name or None,
                "is_typedef": alias_name is not None,
            })
        return display_name

    def _handle_tag_type(self, node: Any) -> None:
        self._record_tag_type(node)

    def _handle_typedef(self, node: Any) -> None:
        type_node = node.child_by_field_name("type")
        decl_node = node.child_by_field_name("declarator")
        ln, end_ln = line_span(node)
        alias_name = None
        is_fn_ptr = False
        if decl_node is not None:
            alias_name, flags = unwrap_declarator_name(decl_node, self.source_bytes)
            if "function" in flags and "pointer" in flags:
                is_fn_ptr = True

        if type_node is not None and type_node.type in ("struct_specifier", "union_specifier", "enum_specifier"):
            self._record_tag_type(type_node, alias_name=alias_name, typedef_line=(ln, end_ln))
            return

        if alias_name and len(self.classes) < MAX_EXTRACTED_ITEMS:
            target_text = compact_text(type_node, self.source_bytes, 96) if type_node is not None else ""
            if is_fn_ptr:
                target_text = compact_text(node, self.source_bytes, 128).removesuffix(";").strip()
            self.classes.append({
                "name": alias_name,
                "fqn": f"{self.module_path}.{alias_name}",
                "kind": "typedef",
                "language": "C",
                "line": ln,
                "end_line": end_ln,
                "bases": [],
                "methods": [],
                "decorators": [],
                "target_type": target_text or None,
                "is_function_pointer": is_fn_ptr,
            })

    def _handle_function_definition(self, node: Any) -> None:
        if len(self.functions) >= MAX_EXTRACTED_ITEMS:
            return
        decl = node.child_by_field_name("declarator")
        func_decl = find_function_declarator(decl)
        if func_decl is None:
            return
        fn_name, _flags = unwrap_declarator_name(func_decl, self.source_bytes)
        if not fn_name:
            return

        specs, visibility = _extract_storage_and_quals(node, self.source_bytes)
        ret_type = _extract_return_type(node, self.source_bytes)
        param_names, param_types = extract_parameter_list(func_decl, self.source_bytes)
        body = node.child_by_field_name("body")
        calls, call_details = extract_calls_from_body(body, self.source_bytes, is_cpp=False)
        cf_steps = extract_control_flow_steps(body, self.source_bytes, is_cpp=False)
        local_vars = _extract_local_variables(body, self.source_bytes)
        ln, end_ln = line_span(node)

        type_refs: list[str] = []
        seen_refs: set[str] = set()
        for tstr in [ret_type, *param_types]:
            for ref in extract_type_references(tstr):
                if ref not in seen_refs:
                    seen_refs.add(ref)
                    type_refs.append(ref)

        if fn_name == "main":
            self.is_entry_point = True

        self._defined_fn_names.add(fn_name)
        key = (fn_name, False, ln)
        if key in self._seen_fn_keys:
            return
        self._seen_fn_keys.add(key)

        self.functions.append({
            "name": fn_name,
            "fqn": f"{self.module_path}.{fn_name}",
            "language": "C",
            "line": ln,
            "end_line": end_ln,
            "returns": ret_type,
            "params": param_names,
            "param_types": param_types,
            "calls": calls,
            "call_details": call_details,
            "decorators": specs,
            "visibility": visibility,
            "is_static": "static" in specs,
            "is_inline": "inline" in specs,
            "is_async": False,
            "is_declaration": False,
            "type_references": type_refs[:24],
            "local_variables": local_vars,
            "control_flow": cf_steps,
        })

    def _handle_declaration(self, node: Any) -> None:
        type_node = node.child_by_field_name("type")
        if type_node is not None and type_node.type in ("struct_specifier", "union_specifier", "enum_specifier"):
            self._record_tag_type(type_node)

        specs, visibility = _extract_storage_and_quals(node, self.source_bytes)
        raw_base = compact_text(type_node, self.source_bytes, 96) if type_node is not None else ""
        type_quals = [q for q in specs if q in ("const", "volatile", "restrict")]
        base_type = " ".join([*type_quals, raw_base]).strip() if raw_base else " ".join(type_quals).strip()
        ln, end_ln = line_span(node)

        for child in node.children:
            if child.type in ("storage_class_specifier", "type_qualifier", "function_specifier", ";", ","):
                continue
            if child == type_node:
                continue
            if child.type not in (
                "function_declarator",
                "pointer_declarator",
                "array_declarator",
                "parenthesized_declarator",
                "init_declarator",
                "identifier",
            ):
                continue

            func_decl = find_function_declarator(child)
            if func_decl is not None:
                fn_name, _flags = unwrap_declarator_name(func_decl, self.source_bytes)
                if fn_name and len(self.functions) < MAX_EXTRACTED_ITEMS:
                    param_names, param_types = extract_parameter_list(func_decl, self.source_bytes)
                    ret_type = f"{base_type}*" if child.type == "pointer_declarator" and base_type else base_type
                    type_refs: list[str] = []
                    seen_refs: set[str] = set()
                    for tstr in [ret_type, *param_types]:
                        for ref in extract_type_references(tstr):
                            if ref not in seen_refs:
                                seen_refs.add(ref)
                                type_refs.append(ref)
                    key = (fn_name, True, ln)
                    if key not in self._seen_fn_keys:
                        self._seen_fn_keys.add(key)
                        self.functions.append({
                            "name": fn_name,
                            "fqn": f"{self.module_path}.{fn_name}",
                            "language": "C",
                            "line": ln,
                            "end_line": end_ln,
                            "returns": (ret_type[:128] or None),
                            "params": param_names,
                            "param_types": param_types,
                            "calls": [],
                            "call_details": [],
                            "decorators": specs,
                            "visibility": visibility,
                            "is_static": "static" in specs,
                            "is_extern": "extern" in specs,
                            "is_async": False,
                            "is_declaration": True,
                            "type_references": type_refs[:24],
                            "local_variables": [],
                            "control_flow": [],
                        })
                continue

            # Global variable / constant / function pointer variable
            vname, flags = unwrap_declarator_name(child, self.source_bytes)
            if vname and len(self.variables) < MAX_EXTRACTED_ITEMS:
                is_const = "const" in specs
                ptr_count = flags.count("pointer")
                vtype = base_type
                if ptr_count and "function" in flags:
                    vtype = f"fn_ptr({vtype})" if vtype else "fn_ptr"
                elif ptr_count:
                    vtype = f"{vtype}{'*' * ptr_count}" if vtype else ("*" * ptr_count)
                if "array" in flags:
                    vtype = f"{vtype}[]" if vtype else "[]"
                scope = "const" if is_const else ("static" if "static" in specs else "global")
                self.variables.append({
                    "name": vname,
                    "fqn": f"{self.module_path}.{vname}",
                    "line": ln,
                    "end_line": end_ln,
                    "scope": scope,
                    "type": (vtype[:96] or None),
                    "visibility": visibility,
                    "is_pointer": "pointer" in flags,
                    "is_function_pointer": "pointer" in flags and "function" in flags,
                })


def parse_c_source(source: str, rel_path: str) -> dict[str, Any]:
    """Parse a C source string into the normalized MinusOne representation."""
    module_path = module_name_for_path(rel_path)
    package = package_for_module(module_path)

    if not source.strip():
        return empty_parse_result(
            rel_path,
            module_path,
            language="C",
            language_id="c",
            package=package,
            empty_file=True,
        )

    source_bytes = source.encode("utf-8", errors="replace")
    try:
        tree = parse_c_tree(source_bytes)
    except (OSError, ValueError, RuntimeError, RecursionError) as exc:
        return empty_parse_result(
            rel_path,
            module_path,
            language="C",
            language_id="c",
            package=package,
            parse_error=f"Tree-sitter C parse failure: {exc}",
        )

    root = tree.root_node
    parse_error = collect_syntax_errors(root, source_bytes)

    walker = _CParserWalker(source_bytes, rel_path, module_path)
    walker.walk_container(root)

    # Deduplicate same-file forward declarations when the real definition is present
    # in the same file, keeping declarations when no definition exists (e.g., headers).
    deduped_functions: list[dict[str, Any]] = []
    for fn in walker.functions:
        if fn.get("is_declaration") and fn["name"] in walker._defined_fn_names:
            continue
        deduped_functions.append(fn)

    return {
        "file": rel_path,
        "module": module_path,
        "package": package,
        "language": "C",
        "language_id": "c",
        "imports": walker.imports[:MAX_EXTRACTED_ITEMS],
        "classes": walker.classes[:MAX_EXTRACTED_ITEMS],
        "functions": deduped_functions[:MAX_EXTRACTED_ITEMS],
        "variables": walker.variables[:MAX_EXTRACTED_ITEMS],
        "is_entry_point": walker.is_entry_point,
        "parse_error": parse_error,
        "empty_file": False,
    }


def parse_file(filepath: Path, repo_root: Path) -> dict[str, Any]:
    """Read and parse a `.c` or `.h` file relative to `repo_root`."""
    rel_path = filepath.relative_to(repo_root).as_posix()
    module_path = module_name_for_path(rel_path)
    package = package_for_module(module_path)
    try:
        source = filepath.read_text(encoding="utf-8", errors="ignore")
    except OSError as exc:
        return empty_parse_result(
            rel_path,
            module_path,
            language="C",
            language_id="c",
            package=package,
            parse_error=f"Unable to read file: {exc}",
        )
    return parse_c_source(source, rel_path)
