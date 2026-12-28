"""Advanced Code Health & Maintainability Intelligence Engine for MinusOne (Upgrade 04).

Reuses ParsedRepository (shared Python ASTs, parser metadata, and sources) and
AnalysisResult (dependency & knowledge graphs) to compute:
  1. Cyclomatic complexity & nesting depth (exact Python AST + comment/string-aware
     approximate adapters for JS/TS, Java, Go, Rust, C#, C, C++)
  2. Conservative dead-code detection with explicit confidence levels
     (confirmed / likely / potential)
  3. Bounded O(N) duplicate-code detection (structural AST for Python, normalized
     lexical windows across all supported languages)
  4. Maintainability hotspots with evidence & actionable suggestions
  5. Transparent, documented unified Code Health Score (0-100)
"""

from __future__ import annotations

import ast
import hashlib
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from app.models.schemas import AnalysisResult
from app.services.dataflow_adapters import detect_language_id, _discover_functions_fallback
from app.services.graph_builder import classify_layer
from app.services.js_ast_complexity import AST_SUPPORTED_JS_LANGS, analyze_js_ast_batch

MAX_FILES_ANALYZED = 600
MAX_FUNCTIONS_REPORTED = 250
MAX_DEAD_CODE_FINDINGS = 120
MAX_DUPLICATE_GROUPS = 40
MAX_HOTSPOTS = 60
MAX_CYCLE_GRAPH_NODES = 10_000
MAX_CIRCULAR_DEPENDENCY_GROUPS = 50
MAX_COUPLING_MODULES_REPORTED = 20
MAX_LAYER_VIOLATIONS_REPORTED = 30

_LAYER_VIOLATION_RULES: dict[str, set[str]] = {
    "Data": {"API", "UI"},
    "Utility": {"API", "Business Logic", "UI"},
    "Business Logic": {"API", "UI"},
}
_EXCLUDED_VIOLATION_LAYERS = {"Core", "Tests"}

_PY_DECISION_NODES = (
    ast.If,
    ast.IfExp,
    ast.For,
    ast.AsyncFor,
    ast.While,
    ast.ExceptHandler,
)

_APPROX_DECISION_RE = re.compile(
    r"\b(if|else\s+if|elif|for|while|case|catch)\b|&&|\|\||\?\?|(?<![?.])\?(?![.?])"
)
_APPROX_COMPLEXITY_LANGS = frozenset({
    "javascript", "jsx", "typescript", "tsx", "java", "go", "rust", "csharp", "c", "cpp",
})

_TEST_FILE_RE = re.compile(
    r"(?:^|/)(?:tests?|__tests__)/|(?:^|/)test_[^/]+\.py$|_test\.py$|\.(?:test|spec)\.[jt]sx?$",
    re.IGNORECASE,
)


def _is_test_file(rel_path: str) -> bool:
    return bool(_TEST_FILE_RE.search((rel_path or "").replace("\\", "/")))
_STRING_RE = re.compile(r'(["\'`])(?:\\.|(?!\1).)*\1')

_ENTRY_POINT_NAMES: frozenset[str] = frozenset({
    "main", "run", "app", "handler", "lambda_handler", "cli", "setup",
    "teardown", "configure", "register", "init", "index",
})

_FRAMEWORK_DECORATOR_HINTS: tuple[str, ...] = (
    "route", "get", "post", "put", "delete", "patch", "websocket",
    "fixture", "pytest", "task", "celery", "click", "command", "callback",
    "event", "listener", "hook", "middleware", "property", "staticmethod",
    "classmethod", "abstractmethod", "validator", "field_validator",
    "model_validator", "on_event",
)


@dataclass(frozen=True)
class HealthThresholds:
    """Configurable thresholds for Code Health & Maintainability checks."""

    complexity_moderate: int = 6
    complexity_high: int = 11
    complexity_critical: int = 21
    max_function_lines: int = 60
    max_nesting_depth: int = 4
    max_file_lines: int = 500
    duplicate_min_lines: int = 6
    high_fan_in: int = 15
    high_fan_out: int = 15
    large_class_methods: int = 15


def _strip_comments_and_strings(line: str) -> str:
    """Strip // comments and string literals so complexity scans ignore them."""
    no_str = _STRING_RE.sub('""', line)
    idx = no_str.find("//")
    if idx != -1:
        no_str = no_str[:idx]
    return no_str


# ---------------------------------------------------------------------------
# 1. Cyclomatic Complexity & Nesting
# ---------------------------------------------------------------------------

def _python_fn_complexity(fn_node: ast.FunctionDef | ast.AsyncFunctionDef) -> dict[str, Any]:
    """Compute exact cyclomatic complexity and max nesting depth for a Python function."""
    branches = 0
    loops = 0
    exceptions = 0
    bool_ops = 0
    comprehensions = 0

    def _scan_expr(expr: ast.AST | None) -> None:
        nonlocal branches, bool_ops, comprehensions
        if expr is None:
            return
        for sub in ast.walk(expr):
            if isinstance(sub, ast.IfExp):
                branches += 1
            elif isinstance(sub, ast.BoolOp):
                bool_ops += max(0, len(sub.values) - 1)
            elif isinstance(sub, ast.comprehension):
                comprehensions += len(sub.ifs)

    def walk_body(nodes: list[ast.AST], depth: int) -> int:
        nonlocal branches, loops, exceptions
        max_d = depth
        for node in nodes:
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
                # Nested defs are measured independently
                continue
            if isinstance(node, ast.If):
                branches += 1
                _scan_expr(node.test)
                max_d = max(max_d, walk_body(node.body, depth + 1))
                max_d = max(max_d, walk_body(node.orelse, depth + 1))
            elif isinstance(node, (ast.For, ast.AsyncFor)):
                loops += 1
                _scan_expr(node.iter)
                max_d = max(max_d, walk_body(node.body, depth + 1))
                max_d = max(max_d, walk_body(node.orelse, depth + 1))
            elif isinstance(node, ast.While):
                loops += 1
                _scan_expr(node.test)
                max_d = max(max_d, walk_body(node.body, depth + 1))
                max_d = max(max_d, walk_body(node.orelse, depth + 1))
            elif isinstance(node, ast.Try) or (hasattr(ast, "TryStar") and isinstance(node, ast.TryStar)):
                max_d = max(max_d, walk_body(node.body, depth + 1))
                for h in node.handlers:
                    exceptions += 1
                    max_d = max(max_d, walk_body(h.body, depth + 1))
                max_d = max(max_d, walk_body(node.orelse, depth + 1))
                max_d = max(max_d, walk_body(node.finalbody, depth + 1))
            elif isinstance(node, ast.With) or isinstance(node, ast.AsyncWith):
                max_d = max(max_d, walk_body(node.body, depth + 1))
            elif hasattr(ast, "Match") and isinstance(node, ast.Match):
                for case in node.cases:
                    branches += 1
                    max_d = max(max_d, walk_body(case.body, depth + 1))
            else:
                _scan_expr(node)
        return max_d

    max_nesting = walk_body(fn_node.body, 0)
    complexity = 1 + branches + loops + exceptions + bool_ops + comprehensions
    return {
        "complexity": complexity,
        "max_nesting": max_nesting,
        "breakdown": {
            "branches": branches,
            "loops": loops,
            "exception_handlers": exceptions,
            "boolean_ops": bool_ops,
            "comprehensions": comprehensions,
        },
    }


def _approx_fn_complexity(
    lines: list[str],
    line_start: int,
    line_end: int,
    excluded_ranges: list[tuple[int, int]] | None = None,
) -> dict[str, Any]:
    """Comment/string-aware approximate cyclomatic complexity for brace-scoped languages."""
    branches = 0
    loops = 0
    exceptions = 0
    bool_ops = 0
    brace_depth = 0
    max_nesting = 0
    in_block_comment = False

    ls = max(0, line_start - 1)
    le = min(len(lines), max(line_start, line_end))
    for idx in range(ls, le):
        line_no = idx + 1
        if excluded_ranges and any(c_ls <= line_no <= c_le for c_ls, c_le in excluded_ranges):
            continue
        raw = lines[idx]
        # Handle /* ... */ block comments
        if in_block_comment:
            end_c = raw.find("*/")
            if end_c == -1:
                continue
            raw = raw[end_c + 2:]
            in_block_comment = False
        while "/*" in raw:
            start_c = raw.find("/*")
            end_c = raw.find("*/", start_c + 2)
            if end_c == -1:
                raw = raw[:start_c]
                in_block_comment = True
                break
            raw = raw[:start_c] + " " + raw[end_c + 2:]

        cleaned = _strip_comments_and_strings(raw)
        for ch in cleaned:
            if ch == "{":
                brace_depth += 1
                max_nesting = max(max_nesting, max(0, brace_depth - 1))
            elif ch == "}":
                brace_depth = max(0, brace_depth - 1)

        for m in _APPROX_DECISION_RE.finditer(cleaned):
            tok = m.group(0)
            if tok in ("&&", "||", "??"):
                bool_ops += 1
            elif tok in ("for", "while"):
                loops += 1
            elif tok == "catch":
                exceptions += 1
            else:
                branches += 1

    complexity = 1 + branches + loops + exceptions + bool_ops
    return {
        "complexity": complexity,
        "max_nesting": max_nesting,
        "breakdown": {
            "branches": branches,
            "loops": loops,
            "exception_handlers": exceptions,
            "boolean_ops": bool_ops,
            "comprehensions": 0,
        },
    }


def _analyze_complexity(
    sources: dict[str, str],
    parsed_files: dict[str, Any],
    python_asts: dict[str, ast.Module],
    thresholds: HealthThresholds,
) -> dict[str, Any]:
    """Compute per-function, per-file, and repository complexity summaries."""
    fn_entries: list[dict[str, Any]] = []
    file_summaries: list[dict[str, Any]] = []
    dist = {"low": 0, "moderate": 0, "high": 0, "critical": 0}
    measured_langs: set[str] = set()
    approx_langs: set[str] = set()
    unmeasured_langs: set[str] = set()

    selected_paths = sorted(sources.keys())[:MAX_FILES_ANALYZED]
    js_ast_batch_items: list[tuple[str, str, str]] = []
    for rel_path in selected_paths:
        p_rec = parsed_files.get(rel_path)
        lang_id = (
            getattr(p_rec, "language_id", "")
            or detect_language_id(rel_path)
            or ("python" if rel_path.endswith(".py") else "")
        )
        if lang_id in AST_SUPPORTED_JS_LANGS:
            js_ast_batch_items.append((rel_path, lang_id, sources[rel_path]))
    js_ast_results = analyze_js_ast_batch(js_ast_batch_items)

    for rel_path in selected_paths:
        src = sources[rel_path]
        lines = src.splitlines()
        line_count = len(lines)
        p_rec = parsed_files.get(rel_path)
        lang_id = (
            getattr(p_rec, "language_id", "")
            or detect_language_id(rel_path)
            or ("python" if rel_path.endswith(".py") else "")
        )

        if rel_path.endswith(".py"):
            tree = python_asts.get(rel_path) or (getattr(p_rec, "ast_tree", None) if p_rec else None)
            if tree is None and p_rec is None:
                try:
                    tree = ast.parse(src)
                except SyntaxError:
                    tree = None
            if tree is None:
                continue
            measured_langs.add("python")
            file_fns: list[dict[str, Any]] = []
            module_name = Path(rel_path).with_suffix("").as_posix().replace("/", ".")

            class _FnVisitor(ast.NodeVisitor):
                def __init__(self) -> None:
                    self.cls_stack: list[str] = []

                def visit_ClassDef(self, node: ast.ClassDef) -> None:
                    self.cls_stack.append(node.name)
                    self.generic_visit(node)
                    self.cls_stack.pop()

                def _handle_fn(self, node: ast.FunctionDef | ast.AsyncFunctionDef) -> None:
                    metrics = _python_fn_complexity(node)
                    ls = getattr(node, "lineno", 1)
                    le = getattr(node, "end_lineno", ls) or ls
                    display = f"{'.'.join(self.cls_stack)}.{node.name}" if self.cls_stack else node.name
                    fqn = f"{module_name}.{display}"
                    entry = {
                        "fqn": fqn,
                        "name": display,
                        "file": rel_path,
                        "line_start": ls,
                        "line_end": le,
                        "line_count": max(1, le - ls + 1),
                        "language": "python",
                        "confidence": "confirmed",
                        **metrics,
                    }
                    file_fns.append(entry)
                    self.generic_visit(node)

                visit_FunctionDef = _handle_fn
                visit_AsyncFunctionDef = _handle_fn

            _FnVisitor().visit(tree)
        elif rel_path in js_ast_results:
            measured_langs.add(lang_id)
            file_fns = []
            for af in js_ast_results[rel_path]:
                ls = int(af.get("line_start") or 1)
                le = int(af.get("line_end") or ls)
                file_fns.append({
                    "fqn": af.get("fqn") or f"{rel_path}:{af.get('name')}",
                    "name": af.get("name") or "anonymous",
                    "file": rel_path,
                    "line_start": ls,
                    "line_end": le,
                    "line_count": max(1, le - ls + 1),
                    "language": lang_id,
                    "confidence": "confirmed",
                    "complexity": int(af.get("complexity") or 1),
                    "max_nesting": int(af.get("max_nesting") or 0),
                    "breakdown": af.get("breakdown") or {
                        "branches": 0,
                        "loops": 0,
                        "exception_handlers": 0,
                        "boolean_ops": 0,
                        "comprehensions": 0,
                    },
                })
        elif lang_id in _APPROX_COMPLEXITY_LANGS:
            approx_langs.add(lang_id)
            parse_info = getattr(p_rec, "parse_info", None) if p_rec else None
            raw_fns = (parse_info.get("functions") if parse_info else None) or _discover_functions_fallback(
                rel_path, lines, lang_id
            )
            spans = [
                (int(rf.get("line_start") or rf.get("line") or 1), int(rf.get("line_end") or rf.get("end_line") or rf.get("line") or 1))
                for rf in raw_fns
            ]
            file_fns = []
            for idx_fn, rf in enumerate(raw_fns):
                ls, le = spans[idx_fn]
                child_ranges = [
                    (c_ls, c_le)
                    for idx_c, (c_ls, c_le) in enumerate(spans)
                    if idx_c != idx_fn and c_ls >= ls and c_le <= le and (c_ls > ls or c_le < le)
                ]
                metrics = _approx_fn_complexity(lines, ls, le, excluded_ranges=child_ranges or None)
                file_fns.append({
                    "fqn": rf.get("fqn") or f"{rel_path}:{rf.get('name')}",
                    "name": rf.get("name") or "anonymous",
                    "file": rel_path,
                    "line_start": ls,
                    "line_end": le,
                    "line_count": max(1, le - ls + 1),
                    "language": lang_id,
                    "confidence": "approximate",
                    **metrics,
                })
        else:
            if lang_id:
                unmeasured_langs.add(lang_id)
            continue

        for entry in file_fns:
            c = entry["complexity"]
            if c >= thresholds.complexity_critical:
                dist["critical"] += 1
            elif c >= thresholds.complexity_high:
                dist["high"] += 1
            elif c >= thresholds.complexity_moderate:
                dist["moderate"] += 1
            else:
                dist["low"] += 1
            fn_entries.append(entry)

        if file_fns or line_count > 0:
            max_c = max((f["complexity"] for f in file_fns), default=1)
            avg_c = round(sum(f["complexity"] for f in file_fns) / len(file_fns), 2) if file_fns else 1.0
            file_summaries.append({
                "file": rel_path,
                "language": lang_id,
                "line_count": line_count,
                "function_count": len(file_fns),
                "max_complexity": max_c,
                "avg_complexity": avg_c,
            })

    fn_entries.sort(key=lambda f: (-f["complexity"], -f["max_nesting"], f["file"], f["line_start"]))
    file_summaries.sort(key=lambda f: (-f["max_complexity"], -f["line_count"], f["file"]))
    avg_repo = round(sum(f["complexity"] for f in fn_entries) / len(fn_entries), 2) if fn_entries else 0.0
    max_repo = fn_entries[0]["complexity"] if fn_entries else 0

    return {
        "total_functions_measured": len(fn_entries),
        "average_complexity": avg_repo,
        "max_complexity": max_repo,
        "distribution": dist,
        "high_complexity_functions": fn_entries[:MAX_FUNCTIONS_REPORTED],
        "file_summaries": file_summaries[:100],
        "measured_languages": sorted(measured_langs),
        "approximate_languages": sorted(approx_langs),
        "unmeasured_languages": sorted(unmeasured_langs),
    }


# ---------------------------------------------------------------------------
# 2. Conservative Dead Code Analysis
# ---------------------------------------------------------------------------

def _decorator_name(dec: ast.AST) -> str:
    if isinstance(dec, ast.Name):
        return dec.id.lower()
    if isinstance(dec, ast.Attribute):
        return dec.attr.lower()
    if isinstance(dec, ast.Call):
        return _decorator_name(dec.func)
    return ""


def _is_protected_symbol(name: str, decorators: list[str], file_path: str) -> bool:
    """Return True if a symbol may be invoked externally/dynamically (API, test, hook, dunder)."""
    low = name.lower()
    if low.startswith("__") and low.endswith("__"):
        return True
    if low.startswith("test_") or "/tests/" in f"/{file_path}" or Path(file_path).name.startswith("test_"):
        return True
    if low in _ENTRY_POINT_NAMES:
        return True
    for d in decorators:
        if any(hint in d for hint in _FRAMEWORK_DECORATOR_HINTS):
            return True
    return False


def _collect_nested_closure_reads(nodes: list[ast.AST]) -> set[str]:
    """Collect variable names referenced by nested functions/classes/lambdas (closures & nonlocal)."""
    captured: set[str] = set()

    def _visit_nested_fn(fn: ast.FunctionDef | ast.AsyncFunctionDef) -> None:
        local_bound: set[str] = set()
        nonlocal_names: set[str] = set()
        for arg in (
            *getattr(fn.args, "posonlyargs", []),
            *fn.args.args,
            *fn.args.kwonlyargs,
        ):
            local_bound.add(arg.arg)
        if fn.args.vararg:
            local_bound.add(fn.args.vararg.arg)
        if fn.args.kwarg:
            local_bound.add(fn.args.kwarg.arg)

        reads: set[str] = set()
        stack: list[ast.AST] = list(fn.body)
        while stack:
            cur = stack.pop()
            if isinstance(cur, ast.Nonlocal):
                nonlocal_names.update(cur.names)
                reads.update(cur.names)
                continue
            if isinstance(cur, (ast.FunctionDef, ast.AsyncFunctionDef)):
                local_bound.add(cur.name)
                captured.update(_collect_nested_closure_reads([cur]) - local_bound)
                continue
            if isinstance(cur, ast.ClassDef):
                local_bound.add(cur.name)
                captured.update(_collect_nested_closure_reads([cur]) - local_bound)
                continue
            if isinstance(cur, ast.Name):
                if isinstance(cur.ctx, ast.Store):
                    local_bound.add(cur.id)
                elif isinstance(cur.ctx, ast.Load):
                    reads.add(cur.id)
            stack.extend(ast.iter_child_nodes(cur))

        captured.update(nonlocal_names)
        captured.update(reads - (local_bound - nonlocal_names))

    def _visit_nested_class(cls_node: ast.ClassDef) -> None:
        class_bound: set[str] = set()
        for st in cls_node.body:
            if isinstance(st, (ast.FunctionDef, ast.AsyncFunctionDef)):
                class_bound.add(st.name)
                _visit_nested_fn(st)
            elif isinstance(st, ast.ClassDef):
                class_bound.add(st.name)
                _visit_nested_class(st)
            else:
                for sub in ast.walk(st):
                    if isinstance(sub, ast.Name):
                        if isinstance(sub.ctx, ast.Store):
                            class_bound.add(sub.id)
                        elif isinstance(sub.ctx, ast.Load) and sub.id not in class_bound:
                            captured.add(sub.id)

    for node in nodes:
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            _visit_nested_fn(node)
        elif isinstance(node, ast.ClassDef):
            _visit_nested_class(node)
        elif isinstance(node, ast.Lambda):
            lam_args = {a.arg for a in node.args.args}
            for sub in ast.walk(node.body):
                if isinstance(sub, ast.Name) and isinstance(sub.ctx, ast.Load) and sub.id not in lam_args:
                    captured.add(sub.id)
        else:
            for child in ast.iter_child_nodes(node):
                if isinstance(child, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef, ast.Lambda)):
                    captured.update(_collect_nested_closure_reads([child]))
    return captured


def _analyze_dead_code(
    result: AnalysisResult,
    sources: dict[str, str],
    parsed_files: dict[str, Any],
    python_asts: dict[str, ast.Module],
) -> dict[str, Any]:
    """Conservative dead-code analysis with explicit confirmed/likely/potential confidence."""
    findings: list[dict[str, Any]] = []
    counts = {"confirmed": 0, "likely": 0, "potential": 0}

    # 1. Python AST checks: unreachable statements, unused imports, unused local variables
    for rel_path in sorted(sources.keys())[:MAX_FILES_ANALYZED]:
        if not rel_path.endswith(".py"):
            continue
        p_rec = parsed_files.get(rel_path)
        tree = python_asts.get(rel_path) or (getattr(p_rec, "ast_tree", None) if p_rec else None)
        if tree is None and p_rec is None:
            try:
                tree = ast.parse(sources[rel_path])
            except SyntaxError:
                continue
        if tree is None:
            continue

        is_init = Path(rel_path).name == "__init__.py"

        # Collect all Name/Attribute references in module for unused import check
        referenced_names: set[str] = set()
        has_all_export = False
        for node in ast.walk(tree):
            if isinstance(node, ast.Name) and isinstance(node.ctx, ast.Load):
                referenced_names.add(node.id)
            elif isinstance(node, ast.Assign):
                for t in node.targets:
                    if isinstance(t, ast.Name) and t.id == "__all__":
                        has_all_export = True

        if not is_init and not has_all_export:
            for stmt in tree.body:
                if isinstance(stmt, ast.Import):
                    for alias in stmt.names:
                        bound = alias.asname or alias.name.split(".")[0]
                        if bound not in referenced_names and not bound.startswith("_"):
                            findings.append({
                                "kind": "unused_import",
                                "confidence": "likely",
                                "severity": "low",
                                "file": rel_path,
                                "symbol": bound,
                                "line_start": stmt.lineno,
                                "line_end": getattr(stmt, "end_lineno", stmt.lineno) or stmt.lineno,
                                "explanation": f"Imported module '{bound}' is not referenced in this file.",
                                "suggestion": f"Remove unused import '{bound}' unless required for side effects.",
                            })
                            counts["likely"] += 1
                elif isinstance(stmt, ast.ImportFrom):
                    if stmt.module == "__future__":
                        continue
                    for alias in stmt.names:
                        if alias.name == "*":
                            continue
                        bound = alias.asname or alias.name
                        if bound not in referenced_names and not bound.startswith("_"):
                            findings.append({
                                "kind": "unused_import",
                                "confidence": "likely",
                                "severity": "low",
                                "file": rel_path,
                                "symbol": bound,
                                "line_start": stmt.lineno,
                                "line_end": getattr(stmt, "end_lineno", stmt.lineno) or stmt.lineno,
                                "explanation": f"Imported symbol '{bound}' is never referenced in this module.",
                                "suggestion": f"Remove unused import '{bound}' to keep module dependencies minimal.",
                            })
                            counts["likely"] += 1

        # Unreachable statements & unused local variables per function
        def _scan_block_unreachable(stmts: list[ast.stmt], fn_name: str) -> None:
            terminated = False
            for st in stmts:
                if terminated:
                    findings.append({
                        "kind": "unreachable_code",
                        "confidence": "confirmed",
                        "severity": "medium",
                        "file": rel_path,
                        "symbol": fn_name,
                        "line_start": st.lineno,
                        "line_end": getattr(st, "end_lineno", st.lineno) or st.lineno,
                        "explanation": f"Statement inside '{fn_name}' follows a terminating return/raise/break/continue.",
                        "suggestion": "Remove unreachable statement or restructure control flow.",
                    })
                    counts["confirmed"] += 1
                    break
                if isinstance(st, (ast.Return, ast.Raise, ast.Break, ast.Continue)):
                    terminated = True
                elif isinstance(st, ast.If):
                    _scan_block_unreachable(st.body, fn_name)
                    _scan_block_unreachable(st.orelse, fn_name)
                elif isinstance(st, (ast.For, ast.AsyncFor, ast.While)):
                    _scan_block_unreachable(st.body, fn_name)

        for node in ast.walk(tree):
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
                _scan_block_unreachable(node.body, node.name)
                # Unused local variables (closure-aware: counts reads in nested defs/classes & nonlocal)
                assigned_locals: dict[str, int] = {}
                read_locals: set[str] = set()
                outer_nonlocal_or_global: set[str] = set()
                nested_nodes: list[ast.AST] = []
                pending: list[ast.AST] = list(node.body)
                while pending:
                    cur = pending.pop(0)
                    if isinstance(cur, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
                        nested_nodes.append(cur)
                        continue
                    if isinstance(cur, (ast.Nonlocal, ast.Global)):
                        outer_nonlocal_or_global.update(cur.names)
                        continue
                    if isinstance(cur, ast.Name):
                        if isinstance(cur.ctx, ast.Store) and not cur.id.startswith("_"):
                            assigned_locals.setdefault(cur.id, getattr(cur, "lineno", node.lineno))
                        elif isinstance(cur.ctx, ast.Load):
                            read_locals.add(cur.id)
                    pending.extend(ast.iter_child_nodes(cur))

                if nested_nodes:
                    read_locals.update(_collect_nested_closure_reads(nested_nodes))

                for var_name, ln in assigned_locals.items():
                    if (
                        var_name not in read_locals
                        and var_name not in outer_nonlocal_or_global
                        and len(findings) < MAX_DEAD_CODE_FINDINGS
                    ):
                        findings.append({
                            "kind": "unused_variable",
                            "confidence": "likely",
                            "severity": "low",
                            "file": rel_path,
                            "symbol": f"{node.name}.{var_name}",
                            "line_start": ln,
                            "line_end": ln,
                            "explanation": f"Local variable '{var_name}' in '{node.name}' is assigned but never read.",
                            "suggestion": f"Remove '{var_name}' or prefix with '_' if intentionally unused.",
                        })
                        counts["likely"] += 1

    # 2. Potentially unreferenced functions from knowledge graph (strictly conservative -> "potential")
    kg_nodes = result.knowledge_graph.nodes
    kg_edges = result.knowledge_graph.edges
    called_targets = {e.target for e in kg_edges if e.type == "calls"}

    for n in kg_nodes:
        if len(findings) >= MAX_DEAD_CODE_FINDINGS:
            break
        if n.type != "function":
            continue
        if n.id in called_targets:
            continue
        file_path = n.metadata.get("file", "")
        decs = [str(d).lower() for d in n.metadata.get("decorators", [])]
        if _is_protected_symbol(n.label, decs, file_path):
            continue
        # Exported JS/TS or public Java/C#/Go/Rust symbols may be external APIs -> skip or keep potential
        if n.metadata.get("exported") or n.metadata.get("visibility") == "public":
            continue
        # Private helper (_helper) with 0 callers is stronger than public function, still "potential"
        findings.append({
            "kind": "unreferenced_function",
            "confidence": "potential",
            "severity": "info",
            "file": file_path,
            "symbol": n.label,
            "line_start": n.metadata.get("line_start") or 1,
            "line_end": n.metadata.get("line_end") or n.metadata.get("line_start") or 1,
            "explanation": (
                f"No static internal callers were found for '{n.label}'. "
                "May still be invoked dynamically, via framework registration, or as an external API."
            ),
            "suggestion": "Verify whether this symbol is part of an external API or dynamic dispatch before removing.",
        })
        counts["potential"] += 1

    return {
        "total_findings": len(findings),
        "counts_by_confidence": counts,
        "findings": findings[:MAX_DEAD_CODE_FINDINGS],
    }


# ---------------------------------------------------------------------------
# 3. Duplicate Code Detection (Bounded O(N) Structural + Lexical Windows)
# ---------------------------------------------------------------------------

def _normalize_code_line(line: str) -> str:
    """Normalize whitespace and strip comments for lexical window comparison."""
    s = line.strip()
    if not s or s.startswith("#") or s.startswith("//") or s.startswith("/*") or s.startswith("*"):
        return ""
    if s in ("{", "}", "};", ")", "],", "pass", "break", "continue"):
        return ""
    if s.startswith(("import ", "from ", "using ", "#include ", "package ")):
        return ""
    return re.sub(r"\s+", " ", s)


_DECL_KV_LINE_RE = re.compile(
    r'^(?:["\'][A-Za-z0-9_.-]+["\']\s*:\s*(?:True|False|None|null|true|false|-?\d+(?:\.\d+)?|["\'][^"\']*["\']|\[[^\]]*\]|\{[^}]*\}),?|[A-Za-z_][A-Za-z0-9_]*\s*=\s*(?:True|False|None|null|true|false|-?\d+(?:\.\d+)?|["\'][^"\']*["\']|\{|\[),?)$'
)


def _is_declarative_config_window(lines: list[str]) -> bool:
    """Return True when every line in a window is a static dict/config entry with no logic/calls."""
    return all(bool(_DECL_KV_LINE_RE.match(line)) for line in lines)


def _analyze_duplicates(
    sources: dict[str, str],
    python_asts: dict[str, ast.Module],
    thresholds: HealthThresholds,
) -> dict[str, Any]:
    """Detect repeated code blocks within and across files using bounded O(N) hashing."""
    min_lines = max(4, thresholds.duplicate_min_lines)
    buckets: dict[str, list[dict[str, Any]]] = {}

    # Track structural Python function/block hashes separately from lexical windows
    for rel_path in sorted(sources.keys())[:MAX_FILES_ANALYZED]:
        src = sources[rel_path]
        raw_lines = src.splitlines()
        if len(raw_lines) < min_lines:
            continue

        is_py = rel_path.endswith(".py")
        norm_lines: list[tuple[int, str]] = []
        for idx, line in enumerate(raw_lines, start=1):
            nl = _normalize_code_line(line)
            if nl:
                norm_lines.append((idx, nl))

        if len(norm_lines) < min_lines:
            continue

        sim_type = "structural" if is_py and rel_path in python_asts else "lexical"
        for i in range(0, len(norm_lines) - min_lines + 1):
            window = norm_lines[i: i + min_lines]
            window_texts = [txt for _ln, txt in window]
            if _is_declarative_config_window(window_texts):
                continue
            joined = "\n".join(window_texts)
            if len(joined) < 60:
                continue
            digest = hashlib.sha1(joined.encode("utf-8", errors="ignore")).hexdigest()[:16]
            buckets.setdefault(digest, []).append({
                "file": rel_path,
                "line_start": window[0][0],
                "line_end": window[-1][0],
                "line_count": window[-1][0] - window[0][0] + 1,
                "similarity_type": sim_type,
                "preview": joined[:140],
            })

    groups: list[dict[str, Any]] = []
    seen_spans: set[tuple[str, int]] = set()

    for digest, occs in buckets.items():
        if len(occs) < 2:
            continue
        # Deduplicate overlapping windows in the same file
        unique_occs: list[dict[str, Any]] = []
        for occ in occs:
            span_key = (occ["file"], occ["line_start"] // min_lines)
            if any(
                u["file"] == occ["file"] and abs(u["line_start"] - occ["line_start"]) < min_lines
                for u in unique_occs
            ):
                continue
            if span_key in seen_spans:
                continue
            unique_occs.append(occ)

        if len(unique_occs) < 2:
            continue

        for occ in unique_occs:
            seen_spans.add((occ["file"], occ["line_start"] // min_lines))

        files_involved = sorted({o["file"] for o in unique_occs})
        sim_type = unique_occs[0]["similarity_type"]
        groups.append({
            "id": f"dup:{digest}",
            "similarity_type": sim_type,
            "similarity_pct": 100 if sim_type == "lexical" else 95,
            "block_lines": min_lines,
            "occurrences_count": len(unique_occs),
            "cross_file": len(files_involved) > 1,
            "preview": unique_occs[0]["preview"],
            "locations": [
                {
                    "file": o["file"],
                    "line_start": o["line_start"],
                    "line_end": o["line_end"],
                }
                for o in unique_occs[:10]
            ],
        })
        if len(groups) >= MAX_DUPLICATE_GROUPS:
            break

    groups.sort(key=lambda g: (-g["occurrences_count"], not g["cross_file"], g["locations"][0]["file"]))
    return {
        "total_groups": len(groups),
        "cross_file_groups": sum(1 for g in groups if g["cross_file"]),
        "groups": groups,
    }


# ---------------------------------------------------------------------------
# 4. Maintainability Hotspots & Unified Health Score
# ---------------------------------------------------------------------------

def _build_hotspots(
    complexity_report: dict[str, Any],
    dead_code_report: dict[str, Any],
    duplicate_report: dict[str, Any],
    top_imported: list[dict[str, Any]],
    complex_classes: list[dict[str, Any]],
    thresholds: HealthThresholds,
) -> list[dict[str, Any]]:
    """Synthesize evidence-backed maintainability hotspots across all dimensions."""
    hotspots: list[dict[str, Any]] = []

    for fn in complexity_report.get("high_complexity_functions", []):
        c = fn["complexity"]
        nest = fn["max_nesting"]
        ln = fn["line_count"]
        if c >= thresholds.complexity_high or nest >= thresholds.max_nesting_depth or ln >= thresholds.max_function_lines:
            severity = "high" if c >= thresholds.complexity_critical or nest >= 6 else "medium"
            bd = fn["breakdown"]
            hotspots.append({
                "category": "complexity",
                "severity": severity,
                "confidence": fn["confidence"],
                "file": fn["file"],
                "symbol": fn["name"],
                "line_start": fn["line_start"],
                "line_end": fn["line_end"],
                "explanation": (
                    f"Cyclomatic complexity {c}, max nesting depth {nest}, length {ln} lines."
                ),
                "evidence": (
                    f"{bd['branches']} branches, {bd['loops']} loops, "
                    f"{bd['exception_handlers']} exception handlers, {bd['boolean_ops']} boolean ops"
                ),
                "suggestion": "Extract cohesive helper functions and use early returns to flatten nesting.",
            })

    for fsum in complexity_report.get("file_summaries", []):
        if fsum["line_count"] >= thresholds.max_file_lines:
            hotspots.append({
                "category": "file_size",
                "severity": "medium" if fsum["line_count"] < 900 else "high",
                "confidence": "confirmed",
                "file": fsum["file"],
                "symbol": Path(fsum["file"]).name,
                "line_start": 1,
                "line_end": fsum["line_count"],
                "explanation": f"Large file with {fsum['line_count']} lines and {fsum['function_count']} functions.",
                "evidence": f"Max function complexity {fsum['max_complexity']}, avg {fsum['avg_complexity']}",
                "suggestion": "Split cohesive responsibilities into smaller, focused modules.",
            })

    for imp in top_imported:
        if imp["imported_by"] >= thresholds.high_fan_in:
            hotspots.append({
                "category": "coupling",
                "severity": "medium",
                "confidence": "confirmed",
                "file": imp["label"],
                "symbol": imp["label"],
                "line_start": 1,
                "line_end": 1,
                "explanation": f"High fan-in module imported by {imp['imported_by']} files.",
                "evidence": f"in-degree = {imp['imported_by']} in dependency graph",
                "suggestion": "Keep public interfaces stable and avoid adding unrelated responsibilities here.",
            })

    for cls in complex_classes:
        if cls["method_count"] >= thresholds.large_class_methods:
            hotspots.append({
                "category": "modularity",
                "severity": "medium",
                "confidence": "confirmed",
                "file": cls.get("file", ""),
                "symbol": cls["label"],
                "line_start": cls.get("line_start") or 1,
                "line_end": cls.get("line_end") or 1,
                "explanation": f"Large class '{cls['label']}' defines {cls['method_count']} methods.",
                "evidence": f"{cls['method_count']} methods in knowledge graph",
                "suggestion": "Consider decomposing into smaller classes or composition helpers.",
            })

    for dup in duplicate_report.get("groups", [])[:10]:
        loc0 = dup["locations"][0]
        loc_summary = ", ".join(
            f"{loc['file']}:L{loc['line_start']}" for loc in dup["locations"][:3]
        )
        hotspots.append({
            "category": "duplication",
            "severity": "medium" if dup["cross_file"] else "low",
            "confidence": "confirmed" if dup["similarity_type"] == "structural" else "likely",
            "file": loc0["file"],
            "symbol": f"Duplicate block ({dup['occurrences_count']}×)",
            "line_start": loc0["line_start"],
            "line_end": loc0["line_end"],
            "explanation": (
                f"Repeated {dup['block_lines']}-line {dup['similarity_type']} block found "
                f"{dup['occurrences_count']} times."
            ),
            "evidence": f"Locations: {loc_summary}",
            "suggestion": "Extract shared logic into a reusable function or utility module.",
        })

    for dc in dead_code_report.get("findings", [])[:10]:
        if dc["confidence"] == "confirmed":
            hotspots.append({
                "category": "dead_code",
                "severity": dc["severity"],
                "confidence": dc["confidence"],
                "file": dc["file"],
                "symbol": dc["symbol"],
                "line_start": dc["line_start"],
                "line_end": dc["line_end"],
                "explanation": dc["explanation"],
                "evidence": f"Static {dc['kind']} check",
                "suggestion": dc["suggestion"],
            })

    sev_rank = {"high": 0, "medium": 1, "low": 2, "info": 3}
    hotspots.sort(key=lambda h: (sev_rank.get(h["severity"], 9), h["file"], h["line_start"]))
    return hotspots[:MAX_HOTSPOTS]


def _compute_unified_score(
    complexity_report: dict[str, Any],
    dead_code_report: dict[str, Any],
    duplicate_report: dict[str, Any],
    top_imported: list[dict[str, Any]],
    complex_classes: list[dict[str, Any]],
    file_count: int,
) -> tuple[int, dict[str, Any]]:
    """Compute a transparent, size-normalized 0-100 health score and metric breakdown."""
    fn_total = max(1, complexity_report.get("total_functions_measured", 0))
    dist = complexity_report.get("distribution", {})
    high_ratio = (dist.get("high", 0) + dist.get("critical", 0) * 2) / fn_total
    complexity_penalty = min(30, round(high_ratio * 45)) if complexity_report.get("total_functions_measured", 0) > 0 else 0

    max_fan_in = top_imported[0]["imported_by"] if top_imported else 0
    fan_in_ratio = max_fan_in / max(1, file_count)
    coupling_penalty = 0
    if max_fan_in > 10:
        coupling_penalty = min(25, round(fan_in_ratio * 25) + (5 if max_fan_in > 25 else 0))

    dup_groups = duplicate_report.get("total_groups", 0)
    dup_density = dup_groups / max(1, file_count)
    duplication_penalty = min(20, round(dup_density * 25))

    dc_counts = dead_code_report.get("counts_by_confidence", {})
    dead_penalty = min(15, dc_counts.get("confirmed", 0) * 3 + min(6, dc_counts.get("likely", 0)))

    max_methods = complex_classes[0]["method_count"] if complex_classes else 0
    modularity_penalty = 10 if max_methods > 25 else (5 if max_methods > 15 else 0)

    total_penalty = complexity_penalty + coupling_penalty + duplication_penalty + dead_penalty + modularity_penalty
    score = max(0, min(100, 100 - total_penalty))

    breakdown = {
        "complexity": {"score": max(0, 30 - complexity_penalty), "max": 30, "penalty": complexity_penalty},
        "coupling": {"score": max(0, 25 - coupling_penalty), "max": 25, "penalty": coupling_penalty},
        "duplication": {"score": max(0, 20 - duplication_penalty), "max": 20, "penalty": duplication_penalty},
        "dead_code": {"score": max(0, 15 - dead_penalty), "max": 15, "penalty": dead_penalty},
        "modularity": {"score": max(0, 10 - modularity_penalty), "max": 10, "penalty": modularity_penalty},
    }
    return score, breakdown


def _detect_circular_dependencies(
    dep_nodes: list[Any],
    dep_edges: list[Any],
) -> dict[str, Any]:
    """Detect genuine multi-file directed cycles via iterative Tarjan's SCC algorithm."""
    file_ids = sorted(
        n.id
        for n in dep_nodes
        if getattr(n, "type", None) == "file" and not str(getattr(n, "id", "")).startswith("pkg:")
    )[:MAX_CYCLE_GRAPH_NODES]

    if not file_ids or not dep_edges:
        return {
            "total_cycles": 0,
            "affected_file_count": 0,
            "cycles": [],
            "truncated": False,
        }

    file_set = set(file_ids)
    adj_sets: dict[str, set[str]] = {fid: set() for fid in file_ids}
    for edge in dep_edges:
        if getattr(edge, "type", "imports") != "imports":
            continue
        src = getattr(edge, "source", "")
        tgt = getattr(edge, "target", "")
        if src == tgt or src.startswith("pkg:") or tgt.startswith("pkg:"):
            continue
        if src in file_set and tgt in file_set:
            adj_sets[src].add(tgt)

    adj: dict[str, list[str]] = {fid: sorted(nbrs) for fid, nbrs in adj_sets.items()}

    # Iterative Tarjan's Strongly Connected Components: O(V + E) time & space, recursion-safe.
    index_counter = 0
    indices: dict[str, int] = {}
    lowlink: dict[str, int] = {}
    on_stack: set[str] = set()
    tarjan_stack: list[str] = []
    sccs: list[list[str]] = []

    for start in file_ids:
        if start in indices:
            continue
        call_stack: list[tuple[str, int]] = [(start, 0)]
        indices[start] = index_counter
        lowlink[start] = index_counter
        index_counter += 1
        tarjan_stack.append(start)
        on_stack.add(start)

        while call_stack:
            v, nbr_idx = call_stack[-1]
            nbrs = adj[v]
            if nbr_idx < len(nbrs):
                call_stack[-1] = (v, nbr_idx + 1)
                w = nbrs[nbr_idx]
                if w not in indices:
                    indices[w] = index_counter
                    lowlink[w] = index_counter
                    index_counter += 1
                    tarjan_stack.append(w)
                    on_stack.add(w)
                    call_stack.append((w, 0))
                elif w in on_stack:
                    if indices[w] < lowlink[v]:
                        lowlink[v] = indices[w]
            else:
                call_stack.pop()
                if call_stack:
                    parent = call_stack[-1][0]
                    if lowlink[v] < lowlink[parent]:
                        lowlink[parent] = lowlink[v]
                if lowlink[v] == indices[v]:
                    component: list[str] = []
                    while True:
                        node = tarjan_stack.pop()
                        on_stack.remove(node)
                        component.append(node)
                        if node == v:
                            break
                    if len(component) >= 2:
                        sccs.append(sorted(component))

    sccs.sort(key=lambda comp: (-len(comp), comp[0]))

    cycle_entries: list[dict[str, Any]] = []
    for idx, comp in enumerate(sccs[:MAX_CIRCULAR_DEPENDENCY_GROUPS], start=1):
        comp_set = set(comp)
        internal_edges = sum(
            1 for f in comp for nbr in adj[f] if nbr in comp_set
        )
        if len(comp) == 2:
            chain_desc = f"{comp[0]} <-> {comp[1]}"
        else:
            preview = " -> ".join(comp[:4])
            chain_desc = f"{preview} -> ..." if len(comp) > 4 else f"{preview} -> {comp[0]}"
        cycle_entries.append({
            "id": f"cycle-{idx}",
            "files": comp,
            "file_count": len(comp),
            "edge_count": internal_edges,
            "severity": "high" if len(comp) >= 4 else "moderate",
            "explanation": f"{len(comp)} files form a circular dependency cycle: {chain_desc}.",
            "suggestion": "Break the cycle by extracting shared abstractions into a separate module or inverting one import.",
        })

    return {
        "total_cycles": len(sccs),
        "affected_file_count": sum(len(c) for c in sccs),
        "cycles": cycle_entries,
        "truncated": len(sccs) > MAX_CIRCULAR_DEPENDENCY_GROUPS,
    }


def _analyze_architecture(
    dep_nodes: list[Any],
    dep_edges: list[Any],
) -> dict[str, Any]:
    """Compute static import-graph coupling (Ca, Ce, Instability) and heuristic layer violations."""
    file_layers: dict[str, str] = {}
    layer_distribution: dict[str, int] = {}

    for node in dep_nodes:
        nid = getattr(node, "id", "")
        if getattr(node, "type", None) != "file" or str(nid).startswith("pkg:"):
            continue
        meta = getattr(node, "metadata", None) or {}
        layer = meta.get("layer") or classify_layer(nid)
        file_layers[nid] = layer
        layer_distribution[layer] = layer_distribution.get(layer, 0) + 1

    sorted_distribution = {k: layer_distribution[k] for k in sorted(layer_distribution)}
    file_set = set(file_layers)

    afferent: dict[str, set[str]] = {fid: set() for fid in file_set}
    efferent: dict[str, set[str]] = {fid: set() for fid in file_set}
    violation_by_pair: dict[tuple[str, str], dict[str, Any]] = {}
    edge_conf_rank = {"verified": 3, "inferred": 2, "approximate": 1, "unknown": 0}
    viol_conf_rank = {"inferred": 2, "approximate": 1}

    for edge in dep_edges:
        if getattr(edge, "type", "imports") != "imports":
            continue
        src = getattr(edge, "source", "")
        tgt = getattr(edge, "target", "")
        if src == tgt or str(src).startswith("pkg:") or str(tgt).startswith("pkg:"):
            continue
        if src not in file_set or tgt not in file_set:
            continue

        efferent[src].add(tgt)
        afferent[tgt].add(src)

        src_layer = file_layers[src]
        tgt_layer = file_layers[tgt]
        if src_layer in _EXCLUDED_VIOLATION_LAYERS or tgt_layer in _EXCLUDED_VIOLATION_LAYERS:
            continue
        if tgt_layer not in _LAYER_VIOLATION_RULES.get(src_layer, set()):
            continue

        meta = getattr(edge, "metadata", None)
        meta_dict = meta if isinstance(meta, dict) else {}
        raw_conf = meta_dict.get("confidence")
        edge_conf = raw_conf if isinstance(raw_conf, str) and raw_conf in edge_conf_rank else "unknown"
        viol_conf = "inferred" if edge_conf == "verified" else "approximate"

        pair = (src, tgt)
        prev = violation_by_pair.get(pair)
        if prev is not None and edge_conf_rank[edge_conf] <= edge_conf_rank[prev["edge_confidence"]]:
            continue

        entry: dict[str, Any] = {
            "source": src,
            "target": tgt,
            "source_layer": src_layer,
            "target_layer": tgt_layer,
            "rule": f"{src_layer} -> {tgt_layer}",
            "confidence": viol_conf,
            "edge_confidence": edge_conf,
            "explanation": (
                f"{src} ({src_layer}) imports {tgt} ({tgt_layer}); "
                "layer classification is path-based and heuristic."
            ),
        }
        for key in ("evidence_file", "evidence_line", "via", "resolution_tier"):
            val = meta_dict.get(key)
            if val not in (None, ""):
                entry[key] = val
        violation_by_pair[pair] = entry

    coupling_modules: list[dict[str, Any]] = []
    for fid in sorted(file_set):
        ca = len(afferent[fid])
        ce = len(efferent[fid])
        denom = ca + ce
        instability = round(ce / denom, 4) if denom > 0 else 0.0
        coupling_modules.append({
            "id": fid,
            "layer": file_layers[fid],
            "ca": ca,
            "ce": ce,
            "instability": instability,
        })

    coupling_modules.sort(
        key=lambda m: (-m["instability"], -(m["ca"] + m["ce"]), m["id"])
    )

    all_violations = sorted(
        violation_by_pair.values(),
        key=lambda v: (-viol_conf_rank.get(v["confidence"], 0), v["source"], v["target"]),
    )

    return {
        "coupling": {
            "total_modules": len(file_set),
            "modules": coupling_modules[:MAX_COUPLING_MODULES_REPORTED],
            "note": (
                "Static import-graph coupling metrics (Ca, Ce, Instability = Ce / (Ca + Ce)); "
                "does not measure runtime coupling or dynamic dispatch."
            ),
        },
        "layer_violations": {
            "total_violations": len(all_violations),
            "violations": all_violations[:MAX_LAYER_VIOLATIONS_REPORTED],
            "truncated": len(all_violations) > MAX_LAYER_VIOLATIONS_REPORTED,
        },
        "layer_distribution": sorted_distribution,
    }


def compute_advanced_health_report(
    result: AnalysisResult,
    *,
    sources: dict[str, str] | None = None,
    parsed_repo: Any | None = None,
    thresholds: HealthThresholds | None = None,
) -> dict[str, Any]:
    """Compute the full Code Health & Maintainability Intelligence report."""
    cfg = thresholds or HealthThresholds()
    dep_nodes = result.dependency_graph.nodes
    dep_edges = result.dependency_graph.edges
    kg_nodes = result.knowledge_graph.nodes
    kg_edges = result.knowledge_graph.edges

    in_degree: dict[str, int] = {}
    out_degree: dict[str, int] = {}
    for edge in dep_edges:
        out_degree[edge.source] = out_degree.get(edge.source, 0) + 1
        in_degree[edge.target] = in_degree.get(edge.target, 0) + 1

    internal_files = [n for n in dep_nodes if n.type == "file"]
    top_imported = sorted(internal_files, key=lambda n: in_degree.get(n.id, 0), reverse=True)[:10]
    top_dependent = sorted(internal_files, key=lambda n: out_degree.get(n.id, 0), reverse=True)[:10]

    call_edges = [e for e in kg_edges if e.type == "calls"]
    call_fan_in: dict[str, int] = {}
    for edge in call_edges:
        call_fan_in[edge.target] = call_fan_in.get(edge.target, 0) + 1

    fn_nodes = {n.id: n for n in kg_nodes if n.type == "function"}
    top_called = sorted(fn_nodes.values(), key=lambda n: call_fan_in.get(n.id, 0), reverse=True)[:10]

    class_nodes = [n for n in kg_nodes if n.type == "class"]
    complex_classes_nodes = sorted(class_nodes, key=lambda n: len(n.metadata.get("methods", [])), reverse=True)[:10]
    ext_packages = [n for n in dep_nodes if n.type == "package"]

    top_imported_list = [
        {
            "id": n.id,
            "label": n.label,
            "layer": n.metadata.get("layer", ""),
            "imported_by": in_degree.get(n.id, 0),
        }
        for n in top_imported
        if in_degree.get(n.id, 0) > 0
    ]
    top_dependent_list = [
        {
            "id": n.id,
            "label": n.label,
            "layer": n.metadata.get("layer", ""),
            "depends_on": out_degree.get(n.id, 0),
        }
        for n in top_dependent
        if out_degree.get(n.id, 0) > 0
    ]
    top_called_list = [
        {
            "id": n.id,
            "label": n.label,
            "callers": call_fan_in.get(n.id, 0),
            "is_async": n.metadata.get("is_async", False),
        }
        for n in top_called
        if call_fan_in.get(n.id, 0) > 0
    ]
    complex_classes_list = [
        {
            "id": n.id,
            "label": n.label,
            "file": n.metadata.get("file", ""),
            "line_start": n.metadata.get("line_start"),
            "line_end": n.metadata.get("line_end"),
            "method_count": len(n.metadata.get("methods", [])),
            "bases": n.metadata.get("bases", []),
        }
        for n in complex_classes_nodes
    ]

    effective_sources = sources if sources is not None else (getattr(parsed_repo, "sources", None) or {})
    parsed_files = getattr(parsed_repo, "files", None) or {}
    python_asts = getattr(parsed_repo, "python_asts", None) or {}

    prod_sources = {k: v for k, v in effective_sources.items() if not _is_test_file(k)}
    test_sources = {k: v for k, v in effective_sources.items() if _is_test_file(k)}
    # If repository only contains test files, analyze them directly so fixtures still work
    analysis_sources = prod_sources if prod_sources else effective_sources
    has_separated_tests = bool(prod_sources and test_sources)

    prod_class_list = (
        [c for c in complex_classes_list if not _is_test_file(c.get("file", ""))]
        if has_separated_tests
        else complex_classes_list
    )
    prod_imported_list = (
        [f for f in top_imported_list if not _is_test_file(f.get("id", ""))]
        if has_separated_tests
        else top_imported_list
    )

    complexity_report = _analyze_complexity(analysis_sources, parsed_files, python_asts, cfg)
    dead_code_report = _analyze_dead_code(result, analysis_sources, parsed_files, python_asts)
    duplicate_report = _analyze_duplicates(analysis_sources, python_asts, cfg)
    circular_report = _detect_circular_dependencies(dep_nodes, dep_edges)
    architecture_report = _analyze_architecture(dep_nodes, dep_edges)
    hotspots = _build_hotspots(
        complexity_report,
        dead_code_report,
        duplicate_report,
        prod_imported_list,
        prod_class_list,
        cfg,
    )

    test_metrics: dict[str, Any] = {
        "file_count": len(test_sources),
        "function_count": 0,
        "average_complexity": 0.0,
        "distribution": {"low": 0, "moderate": 0, "high": 0, "critical": 0},
        "dead_code_count": 0,
        "duplicate_groups": 0,
    }
    if has_separated_tests:
        test_cc = _analyze_complexity(test_sources, parsed_files, python_asts, cfg)
        test_dc = _analyze_dead_code(result, test_sources, parsed_files, python_asts)
        test_dup = _analyze_duplicates(test_sources, python_asts, cfg)
        test_metrics = {
            "file_count": len(test_sources),
            "function_count": test_cc.get("total_functions_measured", 0),
            "average_complexity": test_cc.get("average_complexity", 0.0),
            "distribution": test_cc.get("distribution", {"low": 0, "moderate": 0, "high": 0, "critical": 0}),
            "dead_code_count": test_dc.get("total_findings", 0),
            "duplicate_groups": test_dup.get("total_groups", 0),
        }

    s = result.summary
    prod_file_count = len(prod_sources) if has_separated_tests else max(s.get("file_count", 0), len(effective_sources))
    health_score, score_breakdown = _compute_unified_score(
        complexity_report,
        dead_code_report,
        duplicate_report,
        prod_imported_list,
        prod_class_list,
        prod_file_count,
    )

    if health_score >= 80:
        grade_label = "Healthy Architecture"
    elif health_score >= 60:
        grade_label = "Fair Maintainability"
    else:
        grade_label = "Review Recommended"

    return {
        "summary": {
            "file_count": s.get("file_count", 0),
            "production_file_count": len(prod_sources) if prod_sources else s.get("file_count", 0),
            "test_file_count": len(test_sources),
            "class_count": s.get("class_count", 0),
            "function_count": s.get("function_count", 0),
            "variable_count": s.get("variable_count", 0),
            "import_count": s.get("import_count", 0),
            "external_package_count": len(ext_packages),
            "dependency_edge_count": len(dep_edges),
            "knowledge_edge_count": len(kg_edges),
            "languages": s.get("languages", []),
            "truncated": s.get("truncated", False),
        },
        "top_imported_files": prod_imported_list,
        "top_dependent_files": top_dependent_list,
        "top_called_functions": top_called_list,
        "complex_classes": prod_class_list,
        "external_packages": [{"id": n.id, "label": n.label} for n in ext_packages[:20]],
        "test_metrics": test_metrics,
        # Upgrade 04 intelligence fields
        "health_score": health_score,
        "health_label": grade_label,
        "score_breakdown": score_breakdown,
        "complexity": complexity_report,
        "dead_code": dead_code_report,
        "duplicates": duplicate_report,
        "circular_dependencies": circular_report,
        "architecture": architecture_report,
        "hotspots": hotspots,
        "methodology": {
            "complexity": "Exact Python AST decision-point count; comment/string-stripped approximate count for JS/TS/Java/Go/Rust/C#/C/C++.",
            "dead_code": "Conservative static check: unreachable statements (confirmed), unused imports/locals (likely), unreferenced internal symbols (potential).",
            "duplicates": f"Bounded O(N) normalized {cfg.duplicate_min_lines}-line block hashing (structural AST-backed for Python, lexical for other languages).",
            "circular_dependencies": "Iterative Tarjan strongly connected components (O(V + E)) over repository file import edges, excluding external pkg:* nodes and self-loops.",
            "architecture": "Static import-graph coupling (Ca, Ce, Instability) and path-heuristic directional layer-violation checks.",
        },
    }
