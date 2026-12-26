"""Java language parser adapter."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from app.services.parsers.base import BaseLanguageParser
from app.services.parsers.java_parser import parse_file as parse_java_file


class JavaLanguageParser(BaseLanguageParser):
    language_id = "java"
    display_name = "Java"
    extensions = (".java",)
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
    capability_levels = {k: "approximate" for k in capabilities}

    def parse(self, filepath: Path, repo_root: Path) -> dict[str, Any]:
        return parse_java_file(filepath, repo_root)
