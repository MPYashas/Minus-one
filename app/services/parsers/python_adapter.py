"""Python language parser adapter wrapping `app.services.python_parser`."""

from __future__ import annotations

import ast
from pathlib import Path
from typing import Any

from app.services import python_parser
from app.services.parsers.base import BaseLanguageParser, empty_parse_result


class PythonLanguageParser(BaseLanguageParser):
    language_id = "python"
    display_name = "Python"
    extensions = (".py",)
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
    capability_levels = {k: "native_ast" for k in capabilities}

    def parse(self, filepath: Path, repo_root: Path) -> dict[str, Any]:
        rel_path = filepath.relative_to(repo_root).as_posix()
        module_path = rel_path.replace("/", ".").removesuffix(".py")

        try:
            source = filepath.read_text(encoding="utf-8", errors="ignore")
        except OSError as exc:
            return empty_parse_result(
                rel_path,
                module_path,
                language=self.display_name,
                language_id=self.language_id,
                parse_error=f"Unable to read file: {exc}",
            )

        if not source.strip():
            return empty_parse_result(
                rel_path,
                module_path,
                language=self.display_name,
                language_id=self.language_id,
                empty_file=True,
            )

        try:
            tree = ast.parse(source, filename=rel_path)
        except SyntaxError as exc:
            return empty_parse_result(
                rel_path,
                module_path,
                language=self.display_name,
                language_id=self.language_id,
                parse_error=f"SyntaxError at line {exc.lineno or 1}: {exc.msg}",
            )
        except (ValueError, RecursionError) as exc:
            return empty_parse_result(
                rel_path,
                module_path,
                language=self.display_name,
                language_id=self.language_id,
                parse_error=f"Parse error: {exc}",
            )

        result, parsed_tree = python_parser.parse_source(
            source, rel_path, module_path, tree=tree
        )
        result["package"] = module_path.rsplit(".", 1)[0] if "." in module_path else None
        result["language"] = self.display_name
        result["language_id"] = self.language_id
        result["parse_error"] = None
        result["empty_file"] = False
        if parsed_tree is not None:
            result["_ast_tree"] = parsed_tree
        return result
