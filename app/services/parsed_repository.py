"""Shared repository parsing representation for MinusOne intelligence services."""

from __future__ import annotations

import ast
from dataclasses import dataclass, field
from typing import Any


@dataclass(frozen=True)
class ParsedFileRecord:
    """Immutable per-file parsing record shared across downstream analyzers."""

    path: str
    language: str
    language_id: str
    ast_tree: ast.Module | None = None
    parse_info: dict[str, Any] | None = None
    parse_error: str | None = None
    empty_file: bool = False


@dataclass
class ParsedRepository:
    """Centralized single-pass parsed repository container.

    Holds shared source text references, language-neutral parser metadata, and
    read-only Python ``ast.Module`` trees so downstream analyzers (Workflow,
    Data Flow, Simplification, Graph Builder) do not re-parse identical files.
    """

    repo_name: str
    files: dict[str, ParsedFileRecord] = field(default_factory=dict)
    sources: dict[str, str] = field(default_factory=dict)
    file_index: list[dict[str, Any]] = field(default_factory=list)
    project_metadata: dict[str, Any] = field(default_factory=dict)
    python_asts: dict[str, ast.Module] = field(default_factory=dict)

    def get_ast(self, rel_path: str) -> ast.Module | None:
        tree = self.python_asts.get(rel_path)
        if tree is not None:
            return tree
        rec = self.files.get(rel_path)
        return rec.ast_tree if rec is not None else None

    def get_source(self, rel_path: str) -> str | None:
        return self.sources.get(rel_path)
