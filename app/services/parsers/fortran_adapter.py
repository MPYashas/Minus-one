"""Fortran language parser adapter (`.f`, `.for`, `.f77`, `.f90`, `.f95`, `.f03`, `.f08`, `.pf`)."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from app.services.parsers.base import BaseLanguageParser
from app.services.parsers.fortran_parser import FORTRAN_EXTS, parse_file as parse_fortran_file


class FortranLanguageParser(BaseLanguageParser):
    language_id = "fortran"
    display_name = "FORTRAN"
    extensions = FORTRAN_EXTS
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
        return parse_fortran_file(filepath, repo_root)
