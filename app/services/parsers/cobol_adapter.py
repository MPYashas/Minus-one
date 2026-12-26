"""COBOL language parser adapter (`.cob`, `.cbl`, `.cpy`, `.pco`, `.cobol`)."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from app.services.parsers.base import BaseLanguageParser
from app.services.parsers.cobol_parser import COBOL_EXTS, parse_file as parse_cobol_file


class CobolLanguageParser(BaseLanguageParser):
    language_id = "cobol"
    display_name = "COBOL"
    extensions = COBOL_EXTS
    supported = True
    capabilities = {
        "architecture": True,
        "dependency": True,
        "knowledge": True,
        "call_graph": True,
        "workflow": False,
        "dataflow": False,
        "source_navigation": True,
        "simplification": True,
    }

    def parse(self, filepath: Path, repo_root: Path) -> dict[str, Any]:
        return parse_cobol_file(filepath, repo_root)
