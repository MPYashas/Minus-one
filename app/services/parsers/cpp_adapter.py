"""C++ language parser adapter (`.cpp`, `.cc`, `.cxx`, `.hpp`, `.hh`, `.hxx`)."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from app.services.parsers.base import BaseLanguageParser
from app.services.parsers.c_cpp_common import CPP_EXTS
from app.services.parsers.cpp_parser import parse_file as parse_cpp_file


class CppLanguageParser(BaseLanguageParser):
    language_id = "cpp"
    display_name = "C++"
    extensions = CPP_EXTS
    supported = True
    capabilities = {
        "architecture": True,
        "dependency": True,
        "knowledge": True,
        "call_graph": True,
        "workflow": True,
        "dataflow": False,
        "source_navigation": True,
        "simplification": True,
    }

    def parse(self, filepath: Path, repo_root: Path) -> dict[str, Any]:
        return parse_cpp_file(filepath, repo_root)
