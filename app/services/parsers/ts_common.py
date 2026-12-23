"""Shared Tree-sitter AST utilities for MinusOne language parsers."""

from __future__ import annotations

from typing import Any

MAX_AST_NODES = 150_000
MAX_EXTRACTED_ITEMS = 500
MAX_IDENTIFIER_CHARS = 256
MAX_CALLS_PER_SYMBOL = 200
MAX_CONTROL_STEPS = 120
MAX_CONTROL_DEPTH = 64
MAX_ERROR_REPORTS = 5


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
                if (
                    getattr(child, "has_error", False)
                    or child.type == "ERROR"
                    or getattr(child, "is_missing", False)
                ):
                    stack.append(child)

    if not findings:
        return "Syntax error detected during Tree-sitter parse."
    return "Syntax error (" + "; ".join(findings) + ")"


def dedupe_preserve_order(items: list[str], limit: int = MAX_EXTRACTED_ITEMS) -> list[str]:
    seen: set[str] = set()
    out: list[str] = []
    for item in items:
        if not item or item in seen:
            continue
        seen.add(item)
        out.append(item)
        if len(out) >= limit:
            break
    return out
