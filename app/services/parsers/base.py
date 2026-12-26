"""Common parser interface and normalized internal representation for MinusOne."""

from __future__ import annotations

from abc import ABC, abstractmethod
from pathlib import Path
from typing import Any


def empty_parse_result(
    rel_path: str,
    module_path: str,
    *,
    language: str,
    language_id: str,
    package: str | None = None,
    parse_error: str | None = None,
    empty_file: bool = False,
) -> dict[str, Any]:
    """Return a normalized parser output structure shared across all language adapters."""
    return {
        "file": rel_path,
        "module": module_path,
        "package": package,
        "language": language,
        "language_id": language_id,
        "imports": [],
        "classes": [],
        "functions": [],
        "variables": [],
        "is_entry_point": False,
        "parse_error": parse_error,
        "empty_file": empty_file,
    }


class BaseLanguageParser(ABC):
    """Abstract base class that every MinusOne language parser adapter must implement."""

    language_id: str = ""
    display_name: str = ""
    extensions: tuple[str, ...] = ()
    supported: bool = True
    capabilities: dict[str, bool] = {
        "architecture": True,
        "dependency": True,
        "knowledge": True,
        "call_graph": True,
        "workflow": False,
        "dataflow": False,
        "source_navigation": True,
        "simplification": True,
    }
    capability_levels: dict[str, str] = {}

    def supports_file(self, filepath: Path) -> bool:
        return filepath.suffix.lower() in self.extensions

    @abstractmethod
    def parse(self, filepath: Path, repo_root: Path) -> dict[str, Any]:
        """Parse ``filepath`` and return the normalized MinusOne file analysis dict."""

    def describe(self) -> dict[str, Any]:
        levels = dict(self.capability_levels) if self.capability_levels else {
            k: ("approximate" if v else "unsupported")
            for k, v in self.capabilities.items()
        }
        return {
            "id": self.language_id,
            "name": self.display_name,
            "extensions": list(self.extensions),
            "supported": self.supported,
            "capabilities": dict(self.capabilities),
            "capability_levels": levels,
        }
