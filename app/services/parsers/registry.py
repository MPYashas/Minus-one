"""Centralized language detection and parser adapter registry."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from app.services.parsers.base import BaseLanguageParser
from app.services.parsers.c_adapter import CLanguageParser
from app.services.parsers.cobol_adapter import CobolLanguageParser
from app.services.parsers.cpp_adapter import CppLanguageParser
from app.services.parsers.csharp_adapter import CSharpLanguageParser
from app.services.parsers.extensions import PLANNED_EXTENSIONS, PlannedLanguageExtension
from app.services.parsers.fortran_adapter import FortranLanguageParser
from app.services.parsers.go_adapter import GoLanguageParser
from app.services.parsers.java_adapter import JavaLanguageParser
from app.services.parsers.js_adapter import (
    JavaScriptLanguageParser,
    JsxLanguageParser,
    TsxLanguageParser,
    TypeScriptLanguageParser,
)
from app.services.parsers.python_adapter import PythonLanguageParser
from app.services.parsers.rust_adapter import RustLanguageParser

# Extensions that are configuration, documentation, or styling assets rather than
# unsupported programming languages.
CONFIG_AND_ASSET_EXTS = {
    ".json", ".yml", ".yaml", ".toml", ".ini", ".cfg", ".conf",
    ".md", ".txt", ".rst", ".css", ".scss", ".less", ".html", ".htm",
    ".xml", ".svg", ".env", ".lock", ".csv", ".properties", ".gradle",
    ".mod", ".sum", ".csproj", ".sln", ".props", ".targets",
}

KNOWN_UNSUPPORTED_CODE_EXTS = {
    ".rb": "Ruby",
    ".php": "PHP",
    ".kt": "Kotlin",
    ".kts": "Kotlin",
    ".swift": "Swift",
    ".scala": "Scala",
    ".r": "R",
    ".pl": "Perl",
    ".lua": "Lua",
    ".sh": "Shell",
    ".ps1": "PowerShell",
    ".bat": "Batch",
    ".sql": "SQL",
}


class ParserRegistry:
    """Maps source file extensions to modular language parser adapters."""

    def __init__(self) -> None:
        self._parsers: dict[str, BaseLanguageParser] = {}
        self._ext_map: dict[str, BaseLanguageParser] = {}
        self._planned: dict[str, PlannedLanguageExtension] = {}
        self._planned_ext_map: dict[str, PlannedLanguageExtension] = {}

    def register(self, parser: BaseLanguageParser) -> None:
        self._parsers[parser.language_id] = parser
        for ext in parser.extensions:
            self._ext_map[ext.lower()] = parser

    def register_planned(self, spec: PlannedLanguageExtension) -> None:
        self._planned[spec.language_id] = spec
        for ext in spec.extensions:
            self._planned_ext_map[ext.lower()] = spec

    def get_parser(self, filepath: Path) -> BaseLanguageParser | None:
        return self._ext_map.get(filepath.suffix.lower())

    def detect_language(self, filepath: Path) -> dict[str, Any]:
        """Classify a file as a supported parser, planned extension, unsupported code, or config/asset."""
        ext = filepath.suffix.lower()
        parser = self._ext_map.get(ext)
        if parser is not None:
            return {
                "category": "supported",
                "language_id": parser.language_id,
                "name": parser.display_name,
                "supported": True,
                "ext": ext,
            }

        planned = self._planned_ext_map.get(ext)
        if planned is not None:
            return {
                "category": "planned_unsupported",
                "language_id": planned.language_id,
                "name": planned.display_name,
                "supported": False,
                "ext": ext,
            }

        if ext in KNOWN_UNSUPPORTED_CODE_EXTS:
            return {
                "category": "unsupported_code",
                "language_id": ext.lstrip("."),
                "name": KNOWN_UNSUPPORTED_CODE_EXTS[ext],
                "supported": False,
                "ext": ext,
            }

        if ext in CONFIG_AND_ASSET_EXTS or not ext:
            return {
                "category": "config_or_asset",
                "language_id": "config",
                "name": "Configuration/Asset",
                "supported": False,
                "ext": ext,
            }

        return {
            "category": "other",
            "language_id": ext.lstrip("."),
            "name": ext.lstrip(".").upper(),
            "supported": False,
            "ext": ext,
        }

    def parse_file(self, filepath: Path, repo_root: Path) -> dict[str, Any] | None:
        parser = self.get_parser(filepath)
        if parser is None:
            return None
        return parser.parse(filepath, repo_root)

    def supported_extensions(self) -> set[str]:
        return set(self._ext_map.keys())

    def describe_registry(self) -> dict[str, Any]:
        return {
            "supported": [p.describe() for p in self._parsers.values()],
            "planned": [
                {
                    "id": s.language_id,
                    "name": s.display_name,
                    "extensions": list(s.extensions),
                    "supported": False,
                    "status": s.status,
                }
                for s in self._planned.values()
            ],
        }


def build_default_registry() -> ParserRegistry:
    reg = ParserRegistry()
    reg.register(PythonLanguageParser())
    reg.register(JavaScriptLanguageParser())
    reg.register(JsxLanguageParser())
    reg.register(TypeScriptLanguageParser())
    reg.register(TsxLanguageParser())
    reg.register(JavaLanguageParser())
    reg.register(CLanguageParser())
    reg.register(CppLanguageParser())
    reg.register(GoLanguageParser())
    reg.register(RustLanguageParser())
    reg.register(CSharpLanguageParser())
    reg.register(CobolLanguageParser())
    reg.register(FortranLanguageParser())
    for spec in PLANNED_EXTENSIONS:
        reg.register_planned(spec)
    return reg


default_registry = build_default_registry()
