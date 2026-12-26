"""JavaScript / JSX / TypeScript / TSX parser adapters wrapping `app.services.js_parser`."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from app.services import js_parser
from app.services.parsers.base import BaseLanguageParser, empty_parse_result


class _BaseJsLikeParser(BaseLanguageParser):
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

    def describe(self) -> dict[str, Any]:
        info = super().describe()
        info["capability_levels"] = dict(self.capability_levels)
        return info

    def parse(self, filepath: Path, repo_root: Path) -> dict[str, Any]:
        rel_path = filepath.relative_to(repo_root).as_posix()
        module_path = rel_path.replace("/", ".")
        for ext in self.extensions:
            if module_path.endswith(ext):
                module_path = module_path[: -len(ext)]
                break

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

        result = js_parser.parse_file(filepath, repo_root)
        result["module"] = module_path
        result["package"] = module_path.rsplit(".", 1)[0] if "." in module_path else None
        result["language"] = self.display_name
        result["language_id"] = self.language_id
        result.setdefault("parse_error", None)
        result["empty_file"] = False
        return result


class JavaScriptLanguageParser(_BaseJsLikeParser):
    language_id = "javascript"
    display_name = "JavaScript"
    extensions = (".js", ".mjs", ".cjs")


class JsxLanguageParser(_BaseJsLikeParser):
    language_id = "jsx"
    display_name = "JSX"
    extensions = (".jsx",)


class TypeScriptLanguageParser(_BaseJsLikeParser):
    language_id = "typescript"
    display_name = "TypeScript"
    extensions = (".ts",)


class TsxLanguageParser(_BaseJsLikeParser):
    language_id = "tsx"
    display_name = "TSX"
    extensions = (".tsx",)
