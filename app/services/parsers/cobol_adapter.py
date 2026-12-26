"""COBOL language parser adapter (`.cob`, `.cbl`, `.cpy`, `.pco`, `.cobol`)."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from app.services.parsers.base import BaseLanguageParser
from app.services.parsers.cobol_parser import COBOL_EXTS, parse_file as parse_cobol_file


class CobolLanguageParser(BaseLanguageParser):
    """COBOL adapter (`.cob`, `.cbl`, `.cpy`, `.pco`, `.cobol`).

    Supports structural, dependency (`COPY`/`CALL`), knowledge-graph,
    call-graph, source-navigation, and simplification extraction via lexical
    scanning. Workflow and Data Flow analysis are currently unsupported for COBOL.
    """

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
    capability_levels = {
        "architecture": "approximate",
        "dependency": "approximate",
        "knowledge": "approximate",
        "call_graph": "approximate",
        "workflow": "unsupported",
        "dataflow": "unsupported",
        "source_navigation": "approximate",
        "simplification": "approximate",
    }

    def parse(self, filepath: Path, repo_root: Path) -> dict[str, Any]:
        return parse_cobol_file(filepath, repo_root)
