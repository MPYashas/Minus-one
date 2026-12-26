"""Python-native Tree-sitter McCabe complexity engine for JS, JSX, TS, and TSX.

Uses ``tree-sitter`` with ``tree-sitter-javascript`` and
``tree-sitter-typescript`` so JavaScript, JSX, TypeScript, and TSX files are
measured with true AST-based McCabe rules and strict nested-function isolation
directly in Python—with zero Node.js, npm, or Rolldown runtime dependency.
"""

from __future__ import annotations

import threading
from pathlib import Path
from typing import Any

AST_SUPPORTED_JS_LANGS: frozenset[str] = frozenset({
    "javascript",
    "jsx",
    "typescript",
    "tsx",
})

_FN_NODE_TYPES: frozenset[str] = frozenset({
    "function_declaration",
    "generator_function_declaration",
    "function_expression",
    "function",
    "generator_function",
    "arrow_function",
    "method_definition",
})

_CONTROL_NODE_TYPES: frozenset[str] = frozenset({
    "if_statement",
    "for_statement",
    "for_in_statement",
    "while_statement",
    "do_statement",
    "switch_statement",
    "try_statement",
    "catch_clause",
    "ternary_expression",
})

_LOOP_NODE_TYPES: frozenset[str] = frozenset({
    "for_statement",
    "for_in_statement",
    "while_statement",
    "do_statement",
})

_LOGICAL_OPS: frozenset[bytes] = frozenset({b"&&", b"||", b"??"})

_LOCK = threading.Lock()
_LANGUAGES: dict[str, Any] = {}


def _get_language(lang_id: str) -> Any | None:
    if lang_id not in AST_SUPPORTED_JS_LANGS:
        return None
    cached = _LANGUAGES.get(lang_id)
    if cached is not None:
        return cached
    with _LOCK:
        cached = _LANGUAGES.get(lang_id)
        if cached is not None:
            return cached
        try:
            import tree_sitter
            import tree_sitter_javascript as tsjs
            import tree_sitter_typescript as tsts

            if lang_id in ("javascript", "jsx"):
                lang = tree_sitter.Language(tsjs.language())
            elif lang_id == "typescript":
                lang = tree_sitter.Language(tsts.language_typescript())
            else:
                lang = tree_sitter.Language(tsts.language_tsx())
        except Exception:
            return None
        _LANGUAGES[lang_id] = lang
        return lang


def is_js_ast_available() -> bool:
    """Return True when tree-sitter JS/TS grammars can be loaded in Python."""
    return _get_language("javascript") is not None and _get_language("tsx") is not None


def _node_text(node: Any, source_bytes: bytes) -> str:
    return source_bytes[node.start_byte:node.end_byte].decode("utf-8", errors="replace")


def _callee_label(callee: Any, source_bytes: bytes) -> str:
    if callee is None:
        return "callback"
    if callee.type == "identifier":
        return _node_text(callee, source_bytes)
    if callee.type == "member_expression":
        prop = callee.child_by_field_name("property")
        if prop is not None:
            return _node_text(prop, source_bytes)
    return "callback"


def _resolve_fn_name(
    node: Any,
    parent: Any | None,
    grandparent: Any | None,
    line: int,
    scope_stack: list[str],
    source_bytes: bytes,
) -> str:
    base = ""
    name_node = node.child_by_field_name("name")
    if name_node is not None:
        base = _node_text(name_node, source_bytes)
    elif parent is not None and parent.type == "variable_declarator":
        val = parent.child_by_field_name("value")
        var_name = parent.child_by_field_name("name")
        if val is not None and val.id == node.id and var_name is not None:
            base = _node_text(var_name, source_bytes)
    elif parent is not None and parent.type in ("pair", "public_field_definition"):
        val = parent.child_by_field_name("value")
        key = parent.child_by_field_name("key") or parent.child_by_field_name("name")
        if val is not None and val.id == node.id and key is not None:
            base = _node_text(key, source_bytes).strip("'\"")
    elif parent is not None and parent.type == "assignment_expression":
        right = parent.child_by_field_name("right")
        left = parent.child_by_field_name("left")
        if right is not None and right.id == node.id and left is not None:
            if left.type == "identifier":
                base = _node_text(left, source_bytes)
            elif left.type == "member_expression":
                prop = left.child_by_field_name("property")
                if prop is not None:
                    base = _node_text(prop, source_bytes)
    elif parent is not None and parent.type == "arguments" and grandparent is not None and grandparent.type == "call_expression":
        callee = grandparent.child_by_field_name("function")
        base = f"{_callee_label(callee, source_bytes)}@L{line}"

    if not base:
        base = f"anonymous@L{line}"

    if scope_stack:
        return f"{'.'.join(scope_stack)}.{base}"
    return base


def _measure_own_complexity(fn_node: Any, source_bytes: bytes) -> dict[str, Any]:
    """Measure McCabe complexity of ``fn_node`` excluding nested function bodies."""
    branches = 0
    loops = 0
    exceptions = 0
    bool_ops = 0
    max_nesting = 0

    # Iterative DFS stack: (node, depth, is_root)
    stack: list[tuple[Any, int, bool]] = [(fn_node, 0, True)]
    while stack:
        node, depth, is_root = stack.pop()
        if not is_root and node.is_named and node.type in _FN_NODE_TYPES:
            # Isolate nested functions: do not roll nested bodies into parent.
            continue

        t = node.type
        next_depth = depth
        if not is_root and t in _CONTROL_NODE_TYPES:
            next_depth = depth + 1
            if next_depth > max_nesting:
                max_nesting = next_depth

        if t in ("if_statement", "ternary_expression", "switch_case"):
            branches += 1
        elif t in _LOOP_NODE_TYPES:
            loops += 1
        elif t == "catch_clause":
            exceptions += 1
        elif t == "binary_expression":
            op = node.child_by_field_name("operator")
            if op is not None and source_bytes[op.start_byte:op.end_byte] in _LOGICAL_OPS:
                bool_ops += 1

        children = node.children
        for idx in range(len(children) - 1, -1, -1):
            stack.append((children[idx], next_depth, False))

    return {
        "complexity": 1 + branches + loops + exceptions + bool_ops,
        "max_nesting": max_nesting,
        "breakdown": {
            "branches": branches,
            "loops": loops,
            "exception_handlers": exceptions,
            "boolean_ops": bool_ops,
            "comprehensions": 0,
        },
    }


def analyze_js_ast_file(rel_path: str, lang_id: str, source: str) -> list[dict[str, Any]] | None:
    """Parse one JS/JSX/TS/TSX file via Tree-sitter; return None on parse error."""
    lang = _get_language(lang_id)
    if lang is None:
        return None

    import tree_sitter

    source_bytes = source.encode("utf-8", errors="replace")
    parser = tree_sitter.Parser(lang)
    tree = parser.parse(source_bytes)
    root = tree.root_node
    if root is None or root.has_error:
        return None

    module_path = Path(rel_path).with_suffix("").as_posix().replace("/", ".")
    functions: list[dict[str, Any]] = []
    scope_stack: list[str] = []

    def visit(node: Any, parent: Any | None, grandparent: Any | None) -> None:
        pushed = False
        if node.type in ("class_declaration", "class"):
            cls_name = node.child_by_field_name("name")
            if cls_name is not None:
                scope_stack.append(_node_text(cls_name, source_bytes))
                pushed = True
        elif node.is_named and node.type in _FN_NODE_TYPES:
            ls = node.start_point.row + 1
            le = max(ls, node.end_point.row + 1)
            display_name = _resolve_fn_name(node, parent, grandparent, ls, scope_stack, source_bytes)
            metrics = _measure_own_complexity(node, source_bytes)
            functions.append({
                "fqn": f"{module_path}.{display_name}",
                "name": display_name,
                "line_start": ls,
                "line_end": le,
                **metrics,
            })
            short_scope = display_name.rsplit(".", 1)[-1]
            scope_stack.append(short_scope)
            pushed = True

        for child in node.children:
            visit(child, node, parent)

        if pushed:
            scope_stack.pop()

    visit(root, None, None)
    return functions


def analyze_js_ast_batch(
    file_items: list[tuple[str, str, str]],
) -> dict[str, list[dict[str, Any]]]:
    """Run Python-native Tree-sitter AST complexity analysis for JS/JSX/TS/TSX files."""
    if not file_items or not is_js_ast_available():
        return {}

    out: dict[str, list[dict[str, Any]]] = {}
    for rel_path, lang_id, source in file_items:
        if lang_id not in AST_SUPPORTED_JS_LANGS:
            continue
        fns = analyze_js_ast_file(rel_path, lang_id, source)
        if fns is not None:
            out[rel_path] = fns
    return out
