"""Go language parser adapter (`.go`)."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from app.services.parsers.base import BaseLanguageParser
from app.services.parsers.go_parser import GO_EXTS, parse_file as parse_go_file


class GoLanguageParser(BaseLanguageParser):
    language_id = "go"
    display_name = "Go"
    extensions = GO_EXTS
    supported = True
    capabilities = {
        "architecture": True,
        "dependency": True,
        "knowledge": True,
        "call_graph": True,
        "workflow": True,
        "dataflow": True,
        "source_navigation": True,
        "simplification": True,
    }
    capability_levels = {
        "architecture": "native_ast",
        "dependency": "native_ast",
        "knowledge": "native_ast",
        "call_graph": "native_ast",
        "workflow": "approximate",
        "dataflow": "approximate",
        "source_navigation": "native_ast",
        "simplification": "native_ast",
    }

    def parse(self, filepath: Path, repo_root: Path) -> dict[str, Any]:
        return parse_go_file(filepath, repo_root)
