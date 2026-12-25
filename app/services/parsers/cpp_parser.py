"""Tree-sitter structural parser for C++ source and header files.

Extracts namespaces, classes, structs, unions, enums / enum classes,
inheritance & multiple inheritance, access modifiers, member variables &
static members, constructors, destructors, overloaded methods & free functions,
out-of-line method definitions (`Class::method`), operator overloads,
virtual / pure-virtual / abstract classes, templates (classes & functions),
`#include` dependencies (local vs system), true call expressions, and
lightweight control-flow steps.
"""

from __future__ import annotations

import re
from pathlib import Path
from typing import Any

from app.services.parsers.base import empty_parse_result
from app.services.parsers.c_cpp_common import (
    MAX_EXTRACTED_ITEMS,
    classify_cpp_syntax_errors,
    compact_text,
    extract_calls_from_body,
    extract_control_flow_steps,
    extract_object_macros,
    extract_parameter_list,
    extract_type_references,
    find_function_declarator,
    line_span,
    module_name_for_path,
    node_text,
    package_for_module,
    parse_cpp_tree,
    parse_include_directive,
    parse_preproc_def,
    preprocess_cpp_for_tree_sitter,
    safe_name,
    unwrap_declarator_name,
)

_INCLUDE_HEADER_RE = re.compile(r'^\s*#\s*include\s+[<"]([^>"]+)[>"]', re.MULTILINE)

_ACCESS_LABELS = {"public", "protected", "private"}


def _clean_base_type(raw: str) -> str:
    txt = raw.strip()
    txt = re.sub(r"\b(?:public|protected|private|virtual)\b\s*", "", txt)
    # Strip template argument list (`Base<int>` -> `Base`) for inheritance linking
    if "<" in txt:
        txt = txt.split("<", 1)[0].strip()
    return txt.strip()[:256]


def _extract_template_params(template_node: Any, source_bytes: bytes) -> str | None:
    params = template_node.child_by_field_name("parameters")
    if params is None:
        return None
    return compact_text(params, source_bytes, 160) or None


def _extract_cpp_specifiers(node: Any, source_bytes: bytes) -> list[str]:
    specs: list[str] = []
    for ch in node.children:
        if ch.type in (
            "storage_class_specifier",
            "type_qualifier",
            "virtual",
            "virtual_specifier",
            "explicit_function_specifier",
            "function_specifier",
        ):
            specs.append(compact_text(ch, source_bytes, 32))
    # Also detect `override` / `final` inside function_declarator or trailing children
    for ch in node.children:
        if ch.type == "function_declarator":
            for sub in ch.children:
                if sub.type == "virtual_specifier":
                    specs.append(compact_text(sub, source_bytes, 32))
                elif sub.type == "type_qualifier":
                    specs.append(compact_text(sub, source_bytes, 32))
    return specs


def _is_pure_virtual(decl_node: Any, source_bytes: bytes) -> bool:
    raw = node_text(decl_node, source_bytes)
    return bool(re.search(r"=\s*0\s*;?\s*$", raw))


def _extract_cpp_return_type(node: Any, source_bytes: bytes) -> str | None:
    type_node = node.child_by_field_name("type")
    if type_node is None:
        return None
    parts: list[str] = []
    for ch in node.children:
        if ch.type == "type_qualifier":
            parts.append(node_text(ch, source_bytes))
        elif ch == type_node:
            parts.append(compact_text(type_node, source_bytes, 96))
            break
    decl = node.child_by_field_name("declarator")
    if decl is not None:
        if decl.type == "pointer_declarator":
            parts.append("*")
        elif decl.type == "reference_declarator":
            parts.append("&")
    res = " ".join(parts).strip()
    return res[:128] or None


def _extract_base_classes(class_node: Any, source_bytes: bytes) -> list[str]:
    bases: list[str] = []
    for ch in class_node.children:
        if ch.type != "base_class_clause":
            continue
        # Walk direct children: access_specifier / virtual / type nodes separated by commas
        for sub in ch.children:
            if sub.type in ("type_identifier", "qualified_type", "template_type", "dependent_type"):
                cleaned = _clean_base_type(compact_text(sub, source_bytes, 160))
                if cleaned and cleaned not in bases:
                    bases.append(cleaned)
        # Fallback if grammar emitted plain text
        if not bases:
            raw = node_text(ch, source_bytes).lstrip(":").strip()
            for part in raw.split(","):
                cleaned = _clean_base_type(part)
                if cleaned and cleaned not in bases:
                    bases.append(cleaned)
    return bases[:32]


def _split_namespace_path(ns_name: str) -> list[str]:
    return [seg.strip() for seg in ns_name.split("::") if seg.strip()]


class _CppParserWalker:
    def __init__(self, source_bytes: bytes, rel_path: str, module_path: str):
        self.source_bytes = source_bytes
        self.rel_path = rel_path
        self.module_path = module_path
        self.imports: list[dict[str, Any]] = []
        self.classes: list[dict[str, Any]] = []
        self.functions: list[dict[str, Any]] = []
        self.variables: list[dict[str, Any]] = []
        self.namespaces: list[str] = []
        self.is_entry_point = False
        self._defined_fn_fqns: set[str] = set()
        self._fn_raw_counts: dict[str, int] = {}

    def _scope_fqn(self, ns_stack: list[str], name: str) -> str:
        prefix = ".".join([self.module_path, *ns_stack]) if ns_stack else self.module_path
        return f"{prefix}.{name}"

    def _namespace_str(self, ns_stack: list[str]) -> str | None:
        return "::".join(ns_stack) if ns_stack else None

    def walk_container(
        self,
        container: Any,
        ns_stack: list[str],
        *,
        template_params: str | None = None,
    ) -> None:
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

            if ctype in (
                "preproc_ifdef", "preproc_ifndef", "preproc_if",
                "preproc_else", "preproc_elif", "linkage_specification",
                "declaration_list",
            ):
                self.walk_container(child, ns_stack)
                continue

            if ctype == "namespace_definition":
                self._handle_namespace(child, ns_stack)
                continue

            if ctype == "template_declaration":
                tparams = _extract_template_params(child, self.source_bytes)
                self.walk_container(child, ns_stack, template_params=tparams)
                continue

            if ctype in ("class_specifier", "struct_specifier", "union_specifier"):
                self._handle_class_like(child, ns_stack, template_params=template_params)
                continue

            if ctype == "enum_specifier":
                self._handle_enum(child, ns_stack)
                continue

            if ctype == "function_definition":
                self._handle_function_definition(child, ns_stack, template_params=template_params)
                continue

            if ctype == "declaration":
                self._handle_declaration(child, ns_stack, template_params=template_params)
                continue

            if ctype in ("type_definition", "alias_declaration"):
                self._handle_type_alias(child, ns_stack, template_params=template_params)
                continue

    def _handle_namespace(self, node: Any, ns_stack: list[str]) -> None:
        name_node = node.child_by_field_name("name")
        body = node.child_by_field_name("body")
        ns_name = compact_text(name_node, self.source_bytes, 160) if name_node is not None else ""
        added = _split_namespace_path(ns_name) if ns_name else ["<anonymous>"]
        new_stack = [*ns_stack, *added]
        full_ns = "::".join(new_stack)
        if full_ns not in self.namespaces:
            self.namespaces.append(full_ns)
        if body is not None:
            self.walk_container(body, new_stack)

    def _handle_enum(self, node: Any, ns_stack: list[str]) -> None:
        name_node = node.child_by_field_name("name")
        body = node.child_by_field_name("body")
        name = compact_text(name_node, self.source_bytes, 160) if name_node is not None else ""
        if not name or body is None:
            return
        ln, end_ln = line_span(node)
        fqn = self._scope_fqn(ns_stack, name)
        raw_head = node_text(node, self.source_bytes, 64)
        is_scoped = bool(re.match(r"enum\s+(?:class|struct)\b", raw_head))
        if len(self.classes) < MAX_EXTRACTED_ITEMS:
            self.classes.append({
                "name": name,
                "fqn": fqn,
                "kind": "enum_class" if is_scoped else "enum",
                "language": "C++",
                "namespace": self._namespace_str(ns_stack),
                "line": ln,
                "end_line": end_ln,
                "bases": [],
                "methods": [],
                "decorators": ["scoped"] if is_scoped else [],
            })
        for ch in body.children:
            if ch.type == "enumerator" and len(self.variables) < MAX_EXTRACTED_ITEMS:
                en = ch.child_by_field_name("name")
                if en is not None:
                    cname = safe_name(node_text(en, self.source_bytes))
                    eln, eend = line_span(ch)
                    if cname:
                        self.variables.append({
                            "name": cname,
                            "fqn": f"{fqn}.{cname}",
                            "line": eln,
                            "end_line": eend,
                            "scope": "enum",
                            "type": name,
                        })

    def _handle_type_alias(
        self,
        node: Any,
        ns_stack: list[str],
        *,
        template_params: str | None = None,
    ) -> None:
        ln, end_ln = line_span(node)
        if node.type == "alias_declaration":
            name_node = node.child_by_field_name("name")
            type_node = node.child_by_field_name("type")
            name = safe_name(node_text(name_node, self.source_bytes)) if name_node is not None else ""
            if name and len(self.classes) < MAX_EXTRACTED_ITEMS:
                self.classes.append({
                    "name": name,
                    "fqn": self._scope_fqn(ns_stack, name),
                    "kind": "typedef",
                    "language": "C++",
                    "namespace": self._namespace_str(ns_stack),
                    "line": ln,
                    "end_line": end_ln,
                    "bases": [],
                    "methods": [],
                    "decorators": ["template"] if template_params else [],
                    "is_template": template_params is not None,
                    "template_params": template_params,
                    "target_type": compact_text(type_node, self.source_bytes, 128) or None,
                })
            return

        decl_node = node.child_by_field_name("declarator")
        type_node = node.child_by_field_name("type")
        if type_node is not None and type_node.type in ("class_specifier", "struct_specifier", "union_specifier"):
            self._handle_class_like(type_node, ns_stack, template_params=template_params)
            return
        if type_node is not None and type_node.type == "enum_specifier":
            self._handle_enum(type_node, ns_stack)
            return
        if decl_node is not None and len(self.classes) < MAX_EXTRACTED_ITEMS:
            alias_name, _flags = unwrap_declarator_name(decl_node, self.source_bytes)
            if alias_name:
                self.classes.append({
                    "name": alias_name,
                    "fqn": self._scope_fqn(ns_stack, alias_name),
                    "kind": "typedef",
                    "language": "C++",
                    "namespace": self._namespace_str(ns_stack),
                    "line": ln,
                    "end_line": end_ln,
                    "bases": [],
                    "methods": [],
                    "decorators": [],
                    "target_type": compact_text(type_node, self.source_bytes, 128) or None,
                })

    def _handle_class_like(
        self,
        node: Any,
        ns_stack: list[str],
        *,
        template_params: str | None = None,
        parent_class_fqn: str | None = None,
    ) -> None:
        kind = node.type.removesuffix("_specifier")  # class | struct | union
        name_node = node.child_by_field_name("name")
        body = node.child_by_field_name("body")
        name = compact_text(name_node, self.source_bytes, 160) if name_node is not None else ""
        if not name or body is None:
            # Forward declaration or anonymous class without name
            return

        ln, end_ln = line_span(node)
        class_fqn = f"{parent_class_fqn}.{name}" if parent_class_fqn else self._scope_fqn(ns_stack, name)
        ns_str = self._namespace_str(ns_stack)
        bases = _extract_base_classes(node, self.source_bytes)

        default_access = "private" if kind == "class" else "public"
        current_access = default_access
        methods_raw: list[dict[str, Any]] = []
        fields: list[dict[str, Any]] = []
        has_pure_virtual = False
        simple_class_name = name.rsplit("::", 1)[-1].split("<", 1)[0].strip()

        def visit_member(member: Any, member_template: str | None = None) -> None:
            nonlocal current_access, has_pure_virtual
            mtype = member.type

            if mtype == "access_specifier":
                tok = node_text(member, self.source_bytes).rstrip(":").strip().lower()
                if tok in _ACCESS_LABELS:
                    current_access = tok
                return

            if mtype in ("preproc_ifdef", "preproc_ifndef", "preproc_if", "preproc_else", "preproc_elif"):
                for sub in member.children:
                    visit_member(sub)
                return

            if mtype == "template_declaration":
                tp = _extract_template_params(member, self.source_bytes)
                for sub in member.children:
                    if sub.type not in ("template_parameter_list", "template"):
                        visit_member(sub, member_template=tp)
                return

            if mtype in ("class_specifier", "struct_specifier", "union_specifier"):
                self._handle_class_like(
                    member, ns_stack, template_params=member_template, parent_class_fqn=class_fqn
                )
                return

            if mtype == "enum_specifier":
                self._handle_enum(member, [*ns_stack, simple_class_name])
                return

            if mtype == "function_definition":
                m_entry = self._parse_method_or_fn(
                    member,
                    is_definition=True,
                    access=current_access,
                    class_name=simple_class_name,
                    class_fqn=class_fqn,
                    ns_stack=ns_stack,
                    template_params=member_template,
                )
                if m_entry is not None:
                    methods_raw.append(m_entry)
                return

            if mtype in ("field_declaration", "declaration"):
                decl = member.child_by_field_name("declarator")
                func_decl = find_function_declarator(decl)
                if func_decl is not None:
                    pure_virt = _is_pure_virtual(member, self.source_bytes)
                    if pure_virt:
                        has_pure_virtual = True
                    m_entry = self._parse_method_or_fn(
                        member,
                        is_definition=False,
                        access=current_access,
                        class_name=simple_class_name,
                        class_fqn=class_fqn,
                        ns_stack=ns_stack,
                        template_params=member_template,
                        is_pure_virtual=pure_virt,
                    )
                    if m_entry is not None:
                        methods_raw.append(m_entry)
                    return

                # Member variable / static member
                type_node = member.child_by_field_name("type")
                vtype = compact_text(type_node, self.source_bytes, 96) if type_node is not None else None
                specs = _extract_cpp_specifiers(member, self.source_bytes)
                mln, mend = line_span(member)
                decls = [decl] if decl is not None else []
                for d in decls:
                    vname, flags = unwrap_declarator_name(d, self.source_bytes)
                    if vname:
                        ft = vtype or ""
                        if "pointer" in flags:
                            ft = f"{ft}*" if ft else "*"
                        if "reference" in flags:
                            ft = f"{ft}&" if ft else "&"
                        if "array" in flags:
                            ft = f"{ft}[]" if ft else "[]"
                        is_static = "static" in specs
                        fields.append({
                            "name": vname,
                            "type": ft[:96] or None,
                            "visibility": current_access,
                            "is_static": is_static,
                            "line": mln,
                        })
                        if is_static and len(self.variables) < MAX_EXTRACTED_ITEMS:
                            self.variables.append({
                                "name": f"{simple_class_name}::{vname}",
                                "fqn": f"{class_fqn}.{vname}",
                                "line": mln,
                                "end_line": mend,
                                "scope": "static_member",
                                "type": ft[:96] or None,
                                "visibility": current_access,
                            })

        for member in body.children:
            visit_member(member)

        # Disambiguate overloaded methods
        counts: dict[str, int] = {}
        for m in methods_raw:
            counts[m["raw_name"]] = counts.get(m["raw_name"], 0) + 1

        formatted_methods: list[dict[str, Any]] = []
        for m in methods_raw[:MAX_EXTRACTED_ITEMS]:
            overloaded = counts.get(m["raw_name"], 0) > 1
            sig_suffix = f"({','.join(m['param_types'])})" if overloaded else ""
            mfqn = f"{class_fqn}.{m['raw_name']}{sig_suffix}"
            disp = f"{m['raw_name']}({', '.join(m['param_types'])})" if overloaded else m["raw_name"]
            m_out = {
                **m,
                "name": disp,
                "fqn": mfqn,
                "class_fqn": class_fqn,
                "class_name": simple_class_name,
            }
            formatted_methods.append(m_out)
            if len(self.functions) < MAX_EXTRACTED_ITEMS:
                self.functions.append({
                    "name": disp,
                    "raw_name": m["raw_name"],
                    "fqn": mfqn,
                    "language": "C++",
                    "namespace": ns_str,
                    "class_name": simple_class_name,
                    "parent_class": class_fqn,
                    "line": m["line"],
                    "end_line": m["end_line"],
                    "returns": m["returns"],
                    "params": m["params"],
                    "param_types": m["param_types"],
                    "calls": m["calls"],
                    "call_details": m.get("call_details", []),
                    "decorators": m["decorators"],
                    "visibility": m["visibility"],
                    "is_static": m["is_static"],
                    "is_virtual": m["is_virtual"],
                    "is_pure_virtual": m["is_pure_virtual"],
                    "is_constructor": m["is_constructor"],
                    "is_destructor": m["is_destructor"],
                    "is_operator": m["is_operator"],
                    "is_template": m["is_template"],
                    "template_params": m["template_params"],
                    "is_declaration": m["is_declaration"],
                    "is_async": False,
                    "type_references": m.get("type_references", []),
                    "control_flow": m.get("control_flow", []),
                })

        decs: list[str] = []
        if template_params is not None:
            decs.append("template")
        if has_pure_virtual:
            decs.append("abstract")

        if len(self.classes) < MAX_EXTRACTED_ITEMS:
            self.classes.append({
                "name": name,
                "fqn": class_fqn,
                "kind": kind,
                "language": "C++",
                "namespace": ns_str,
                "line": ln,
                "end_line": end_ln,
                "bases": bases,
                "methods": formatted_methods,
                "fields": fields[:64],
                "decorators": decs,
                "is_template": template_params is not None,
                "template_params": template_params,
                "is_abstract": has_pure_virtual,
                "visibility": "public",
            })

    def _parse_method_or_fn(
        self,
        node: Any,
        *,
        is_definition: bool,
        access: str,
        class_name: str | None,
        class_fqn: str | None,
        ns_stack: list[str],
        template_params: str | None,
        is_pure_virtual: bool = False,
    ) -> dict[str, Any] | None:
        decl = node.child_by_field_name("declarator")
        func_decl = find_function_declarator(decl)
        if func_decl is None:
            return None

        raw_name, _flags = unwrap_declarator_name(func_decl, self.source_bytes)
        if not raw_name:
            return None

        specs = _extract_cpp_specifiers(node, self.source_bytes)
        raw_head = node_text(node, self.source_bytes, 160)
        is_override = "override" in specs or bool(re.search(r"\boverride\b", raw_head))
        is_virtual = (
            ("virtual" in specs)
            or is_pure_virtual
            or is_override
            or bool(re.search(r"\bvirtual\b", raw_head))
        )
        is_static = "static" in specs
        is_operator = raw_name.startswith("operator") and (
            len(raw_name) == 8 or not raw_name[8].isalnum()
        )
        leaf = raw_name.rsplit("::", 1)[-1]
        is_destructor = leaf.startswith("~")
        is_constructor = bool(
            (class_name is not None and leaf == class_name)
            or ("::" in raw_name and leaf == raw_name.rsplit("::", 2)[-2].split("<", 1)[0])
        )

        ret_type = None if (is_constructor or is_destructor) else _extract_cpp_return_type(node, self.source_bytes)
        param_names, param_types = extract_parameter_list(func_decl, self.source_bytes)
        body = node.child_by_field_name("body") if is_definition else None
        calls, call_details = extract_calls_from_body(body, self.source_bytes, is_cpp=True) if body else ([], [])
        cf_steps = extract_control_flow_steps(body, self.source_bytes, is_cpp=True) if body else []
        ln, end_ln = line_span(node)

        type_refs: list[str] = []
        seen_refs: set[str] = set()
        for tstr in [ret_type, *param_types]:
            for ref in extract_type_references(tstr):
                if ref not in seen_refs:
                    seen_refs.add(ref)
                    type_refs.append(ref)

        decorators = list(specs)
        if template_params is not None and "template" not in decorators:
            decorators.append("template")
        if is_pure_virtual and "pure_virtual" not in decorators:
            decorators.append("pure_virtual")

        return {
            "raw_name": raw_name,
            "name": raw_name,
            "params": param_names,
            "param_types": param_types,
            "returns": ret_type,
            "line": ln,
            "end_line": end_ln,
            "calls": calls,
            "call_details": call_details,
            "decorators": decorators,
            "visibility": access,
            "is_static": is_static,
            "is_virtual": is_virtual,
            "is_pure_virtual": is_pure_virtual,
            "is_constructor": is_constructor,
            "is_destructor": is_destructor,
            "is_operator": is_operator,
            "is_template": template_params is not None,
            "template_params": template_params,
            "is_declaration": not is_definition,
            "is_async": False,
            "type_references": type_refs[:24],
            "control_flow": cf_steps,
        }

    def _handle_function_definition(
        self,
        node: Any,
        ns_stack: list[str],
        *,
        template_params: str | None = None,
    ) -> None:
        if len(self.functions) >= MAX_EXTRACTED_ITEMS:
            return
        m = self._parse_method_or_fn(
            node,
            is_definition=True,
            access="private" if "static" in _extract_cpp_specifiers(node, self.source_bytes) else "public",
            class_name=None,
            class_fqn=None,
            ns_stack=ns_stack,
            template_params=template_params,
        )
        if m is None:
            return

        raw_name = m["raw_name"]
        if raw_name == "main":
            self.is_entry_point = True

        # Detect out-of-line member definition `ClassName::method`
        parent_class_name = None
        if "::" in raw_name:
            owner, leaf = raw_name.rsplit("::", 1)
            owner_parts = [seg.split("<", 1)[0].strip() for seg in owner.split("::") if seg.strip()]
            owner_base = owner_parts[-1] if owner_parts else owner
            parent_class_name = owner_base
            fqn = self._scope_fqn(ns_stack, ".".join([*owner_parts, leaf]))
        else:
            leaf = raw_name
            fqn = self._scope_fqn(ns_stack, raw_name)

        self._fn_raw_counts[fqn] = self._fn_raw_counts.get(fqn, 0) + 1
        self._defined_fn_fqns.add(fqn)

        self.functions.append({
            "name": raw_name,
            "raw_name": leaf,
            "fqn": fqn,
            "language": "C++",
            "namespace": self._namespace_str(ns_stack),
            "class_name": parent_class_name,
            "parent_class": self._scope_fqn(ns_stack, parent_class_name) if parent_class_name else None,
            "line": m["line"],
            "end_line": m["end_line"],
            "returns": m["returns"],
            "params": m["params"],
            "param_types": m["param_types"],
            "calls": m["calls"],
            "call_details": m["call_details"],
            "decorators": m["decorators"],
            "visibility": m["visibility"],
            "is_static": m["is_static"],
            "is_virtual": m["is_virtual"],
            "is_pure_virtual": False,
            "is_constructor": m["is_constructor"],
            "is_destructor": m["is_destructor"],
            "is_operator": m["is_operator"],
            "is_template": m["is_template"],
            "template_params": m["template_params"],
            "is_declaration": False,
            "is_async": False,
            "type_references": m["type_references"],
            "control_flow": m["control_flow"],
        })

    def _handle_declaration(
        self,
        node: Any,
        ns_stack: list[str],
        *,
        template_params: str | None = None,
    ) -> None:
        type_node = node.child_by_field_name("type")
        if type_node is not None and type_node.type in ("class_specifier", "struct_specifier", "union_specifier"):
            self._handle_class_like(type_node, ns_stack, template_params=template_params)
            return
        if type_node is not None and type_node.type == "enum_specifier":
            self._handle_enum(type_node, ns_stack)
            return

        decl = node.child_by_field_name("declarator")
        if decl is None:
            return
        func_decl = find_function_declarator(decl)
        if func_decl is not None:
            if len(self.functions) >= MAX_EXTRACTED_ITEMS:
                return
            m = self._parse_method_or_fn(
                node,
                is_definition=False,
                access="private" if "static" in _extract_cpp_specifiers(node, self.source_bytes) else "public",
                class_name=None,
                class_fqn=None,
                ns_stack=ns_stack,
                template_params=template_params,
            )
            if m is not None:
                fqn = self._scope_fqn(ns_stack, m["raw_name"].replace("::", "."))
                self._fn_raw_counts[fqn] = self._fn_raw_counts.get(fqn, 0) + 1
                self.functions.append({
                    "name": m["raw_name"],
                    "raw_name": m["raw_name"].rsplit("::", 1)[-1],
                    "fqn": fqn,
                    "language": "C++",
                    "namespace": self._namespace_str(ns_stack),
                    "class_name": None,
                    "parent_class": None,
                    "line": m["line"],
                    "end_line": m["end_line"],
                    "returns": m["returns"],
                    "params": m["params"],
                    "param_types": m["param_types"],
                    "calls": [],
                    "call_details": [],
                    "decorators": m["decorators"],
                    "visibility": m["visibility"],
                    "is_static": m["is_static"],
                    "is_virtual": m["is_virtual"],
                    "is_pure_virtual": False,
                    "is_constructor": m["is_constructor"],
                    "is_destructor": m["is_destructor"],
                    "is_operator": m["is_operator"],
                    "is_template": m["is_template"],
                    "template_params": m["template_params"],
                    "is_declaration": True,
                    "is_async": False,
                    "type_references": m["type_references"],
                    "control_flow": [],
                })
            return

        # Global / namespace-scope variable or constant
        vname, flags = unwrap_declarator_name(decl, self.source_bytes)
        if vname and len(self.variables) < MAX_EXTRACTED_ITEMS:
            specs = _extract_cpp_specifiers(node, self.source_bytes)
            raw_base = compact_text(type_node, self.source_bytes, 96) if type_node is not None else ""
            type_quals = [q for q in specs if q in ("const", "constexpr", "volatile")]
            base_type = " ".join([*type_quals, raw_base]).strip() if raw_base else " ".join(type_quals).strip()
            ptr_count = flags.count("pointer")
            if ptr_count:
                base_type = f"{base_type}{'*' * ptr_count}" if base_type else ("*" * ptr_count)
            if "reference" in flags:
                base_type = f"{base_type}&" if base_type else "&"
            if "array" in flags:
                base_type = f"{base_type}[]" if base_type else "[]"
            ln, end_ln = line_span(node)
            scope = "const" if ("const" in specs or "constexpr" in specs) else (
                "static" if "static" in specs else "global"
            )
            self.variables.append({
                "name": vname,
                "fqn": self._scope_fqn(ns_stack, vname),
                "line": ln,
                "end_line": end_ln,
                "scope": scope,
                "type": base_type[:96] or None,
                "namespace": self._namespace_str(ns_stack),
                "visibility": "private" if "static" in specs else "public",
            })


def parse_cpp_source(
    source: str,
    rel_path: str,
    *,
    extra_macros: dict[str, str] | None = None,
) -> dict[str, Any]:
    """Parse a C++ source string into the normalized MinusOne representation."""
    module_path = module_name_for_path(rel_path)
    package = package_for_module(module_path)

    if not source.strip():
        return empty_parse_result(
            rel_path,
            module_path,
            language="C++",
            language_id="cpp",
            package=package,
            empty_file=True,
        )

    adapted_source, _applied_macros = preprocess_cpp_for_tree_sitter(
        source,
        extra_macros=extra_macros,
    )
    source_bytes = adapted_source.encode("utf-8", errors="replace")
    try:
        tree = parse_cpp_tree(source_bytes)
    except (OSError, ValueError, RuntimeError, RecursionError) as exc:
        return empty_parse_result(
            rel_path,
            module_path,
            language="C++",
            language_id="cpp",
            package=package,
            parse_error=f"Tree-sitter C++ parse failure: {exc}",
        )

    root = tree.root_node
    parse_error, parse_diagnostics = classify_cpp_syntax_errors(root, source_bytes, source)

    walker = _CppParserWalker(source_bytes, rel_path, module_path)
    walker.walk_container(root, [])

    # Disambiguate overloaded free/out-of-line functions so every overload gets a unique FQN
    seen_fqns: dict[str, int] = {}
    for fn in walker.functions:
        seen_fqns[fn["fqn"]] = seen_fqns.get(fn["fqn"], 0) + 1

    final_functions: list[dict[str, Any]] = []
    emitted_ids: set[str] = set()
    for fn in walker.functions:
        # Skip forward declaration if same exact FQN has a definition in this file
        if fn.get("is_declaration") and fn["fqn"] in walker._defined_fn_fqns:
            continue
        fqn = fn["fqn"]
        if seen_fqns.get(fqn, 0) > 1 or fqn in emitted_ids:
            sig = ",".join(fn.get("param_types") or [])
            cand = f"{fqn}({sig})"
            if cand in emitted_ids:
                cand = f"{cand}@L{fn['line']}"
            fn = {
                **fn,
                "fqn": cand,
                "name": f"{fn['name']}({', '.join(fn.get('param_types') or [])})",
            }
        emitted_ids.add(fn["fqn"])
        final_functions.append(fn)

    return {
        "file": rel_path,
        "module": module_path,
        "package": package,
        "language": "C++",
        "language_id": "cpp",
        "namespaces": walker.namespaces[:MAX_EXTRACTED_ITEMS],
        "imports": walker.imports[:MAX_EXTRACTED_ITEMS],
        "classes": walker.classes[:MAX_EXTRACTED_ITEMS],
        "functions": final_functions[:MAX_EXTRACTED_ITEMS],
        "variables": walker.variables[:MAX_EXTRACTED_ITEMS],
        "is_entry_point": walker.is_entry_point,
        "parse_error": parse_error,
        "parse_diagnostics": parse_diagnostics,
        "empty_file": False,
    }


def _collect_included_header_macros(
    source: str,
    filepath: Path,
    repo_root: Path,
) -> dict[str, str]:
    """Collect structural object-like `#define` macros from repo-local included headers."""
    macros: dict[str, str] = {}
    root_resolved = repo_root.resolve()
    headers = _INCLUDE_HEADER_RE.findall(source)[:12]
    for h in headers:
        norm = h.strip().replace("\\", "/")
        if not norm or norm.startswith("/") or ".." in norm.split("/"):
            continue
        candidates = [
            filepath.parent / norm,
            repo_root / norm,
            repo_root / "include" / norm,
            repo_root / "src" / norm,
        ]
        target: Path | None = None
        for cand in candidates:
            try:
                res = cand.resolve()
                if res.is_relative_to(root_resolved) and res.is_file():
                    target = res
                    break
            except OSError:
                continue
        if target is None:
            # Bounded fallback search for nested repo layouts (e.g. crossguid-master/include/...)
            short_name = norm.rsplit("/", 1)[-1]
            for hit in repo_root.rglob(short_name):
                try:
                    res = hit.resolve()
                    if res.is_relative_to(root_resolved) and res.is_file() and res.as_posix().endswith(norm):
                        target = res
                        break
                except OSError:
                    continue
        if target is not None:
            try:
                hdr_src = target.read_text(encoding="utf-8", errors="ignore")
                macros.update(extract_object_macros(hdr_src))
            except OSError:
                continue
    return macros


def parse_file(filepath: Path, repo_root: Path) -> dict[str, Any]:
    """Read and parse a C++ source or header file relative to `repo_root`."""
    rel_path = filepath.relative_to(repo_root).as_posix()
    module_path = module_name_for_path(rel_path)
    package = package_for_module(module_path)
    try:
        source = filepath.read_text(encoding="utf-8", errors="ignore")
    except OSError as exc:
        return empty_parse_result(
            rel_path,
            module_path,
            language="C++",
            language_id="cpp",
            package=package,
            parse_error=f"Unable to read file: {exc}",
        )
    extra_macros = _collect_included_header_macros(source, filepath, repo_root)
    return parse_cpp_source(source, rel_path, extra_macros=extra_macros)
