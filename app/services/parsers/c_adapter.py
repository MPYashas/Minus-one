"""C language parser adapter (`.c`, `.h`).

Delegates `.h` header files containing C++ syntax or paired exclusively with
C++ source files (`.cpp`, `.cc`, `.cxx`) to the C++ Tree-sitter parser so
mixed and C++ repositories using `.h` headers are parsed accurately.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

from app.services.parsers.base import BaseLanguageParser, empty_parse_result
from app.services.parsers.c_cpp_common import (
    C_EXTS,
    is_cpp_header,
    module_name_for_path,
    package_for_module,
)
from app.services.parsers.c_parser import parse_c_source
from app.services.parsers.cpp_parser import parse_cpp_source


class CLanguageParser(BaseLanguageParser):
    language_id = "c"
    display_name = "C"
    extensions = C_EXTS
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
        rel_path = filepath.relative_to(repo_root).as_posix()
        module_path = module_name_for_path(rel_path)
        package = package_for_module(module_path)

        try:
            source = filepath.read_text(encoding="utf-8", errors="ignore")
        except OSError as exc:
            return empty_parse_result(
                rel_path,
                module_path,
                language=self.display_name,
                language_id=self.language_id,
                package=package,
                parse_error=f"Unable to read file: {exc}",
            )

        if filepath.suffix.lower() == ".h" and is_cpp_header(source, filepath):
            return parse_cpp_source(source, rel_path)

        return parse_c_source(source, rel_path)
