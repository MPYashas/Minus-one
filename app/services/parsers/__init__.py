"""Modular language parser registry and adapters for MinusOne."""

from app.services.parsers.base import BaseLanguageParser, empty_parse_result
from app.services.parsers.extensions import (
    COBOL_EXTENSION_SPEC,
    FORTRAN_EXTENSION_SPEC,
    PLANNED_EXTENSIONS,
    PlannedLanguageExtension,
)
from app.services.parsers.registry import ParserRegistry, build_default_registry, default_registry

__all__ = [
    "BaseLanguageParser",
    "COBOL_EXTENSION_SPEC",
    "FORTRAN_EXTENSION_SPEC",
    "PLANNED_EXTENSIONS",
    "ParserRegistry",
    "PlannedLanguageExtension",
    "build_default_registry",
    "default_registry",
    "empty_parse_result",
]
