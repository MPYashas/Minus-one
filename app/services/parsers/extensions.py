"""Documented extension specifications for planned legacy language adapters.

Neither COBOL nor FORTRAN is marked as supported until a complete, tested
parser adapter subclassing ``BaseLanguageParser`` is implemented and registered.
"""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class PlannedLanguageExtension:
    """Metadata and integration contract for a future language adapter."""

    language_id: str
    display_name: str
    extensions: tuple[str, ...]
    adapter_class_name: str
    mapping_guide: dict[str, str]
    status: str = "planned"


COBOL_EXTENSION_SPEC = PlannedLanguageExtension(
    language_id="cobol",
    display_name="COBOL",
    extensions=(".cob", ".cbl", ".cpy", ".pco", ".cobol"),
    adapter_class_name="CobolLanguageParser",
    mapping_guide={
        "module": "PROGRAM-ID from IDENTIFICATION DIVISION",
        "imports": "COPY <copybook> statements and dynamic/static CALL '<program>' targets",
        "classes": "Program / Class-ID definitions (OO-COBOL)",
        "functions": "PROCEDURE DIVISION SECTION and PARAGRAPH labels invoked via PERFORM",
        "variables": "WORKING-STORAGE / LINKAGE SECTION level-01 through level-88 items",
        "calls": "PERFORM <paragraph>, GO TO <paragraph>, and CALL <subprogram> edges",
        "entry_point": "Main PROGRAM-ID containing STOP RUN / GOBACK without LINKAGE parameters",
    },
    status="supported",
)

FORTRAN_EXTENSION_SPEC = PlannedLanguageExtension(
    language_id="fortran",
    display_name="FORTRAN",
    extensions=(".f", ".for", ".f77", ".f90", ".f95", ".f03", ".f08", ".pf"),
    adapter_class_name="FortranLanguageParser",
    mapping_guide={
        "module": "MODULE, SUBMODULE, PROGRAM, or BLOCK DATA unit name",
        "imports": "USE <module_name>, INCLUDE, and #include statements",
        "classes": "PROGRAM / MODULE / Derived TYPE / INTERFACE definitions",
        "functions": "SUBROUTINE, FUNCTION, and MODULE PROCEDURE units",
        "variables": "Typed declarations, PARAMETER constants, and COMMON blocks",
        "calls": "CALL <subroutine> and function invocation expressions",
        "entry_point": "PROGRAM <name> main program unit",
    },
    status="supported",
)

PLANNED_EXTENSIONS: tuple[PlannedLanguageExtension, ...] = ()
