"""Static execution-workflow analyzer built on top of MinusOne's AST & graph infrastructure.

Generates statically inferred control-flow and inter-procedural execution graphs
from uploaded source code. Clearly distinguishes static inference from runtime
observation and enforces strict bounds on AST traversal, recursion, and graph size.
"""

from __future__ import annotations

import ast
import re
from dataclasses import dataclass, field
from pathlib import PurePosixPath
from typing import Any

from app.models.schemas import AnalysisResult
from app.services.parsers.c_cpp_common import C_EXTS, CPP_EXTS, is_cpp_header
from app.services.parsers.c_parser import parse_c_source
from app.services.parsers.cobol_parser import COBOL_EXTS
from app.services.parsers.cpp_parser import parse_cpp_source
from app.services.parsers.csharp_parser import CSHARP_EXTS, parse_csharp_source
from app.services.parsers.fortran_parser import FORTRAN_EXTS, parse_fortran_source
from app.services.parsers.go_parser import GO_EXTS, parse_go_source
from app.services.parsers.java_parser import parse_java_source
from app.services.parsers.rust_parser import RUST_EXTS, parse_rust_source
from app.services.python_parser import _ast_within_limit

ANALYSIS_NOTE = (
    "Statically inferred execution paths derived from source AST and call-graph analysis. "
    "Does not represent observed runtime execution traces; dynamic dispatch, reflection, "
    "and runtime-only branches may not be captured."
)

MAX_WORKFLOWS = 100
MAX_NODES_PER_WORKFLOW = 150
MAX_EDGES_PER_WORKFLOW = 300
MAX_EXPANSION_DEPTH = 3
MAX_FILES_ANALYZED = 1000
MAX_LABEL_CHARS = 72
MAX_SNIPPET_CHARS = 240

_ROUTE_DECORATORS = {
    "get", "post", "put", "delete", "patch", "options", "head",
    "route", "api_route", "websocket", "api_view", "command", "task",
}

_ENTRY_NAMES = {
    "main", "run", "start", "execute", "cli", "handler",
    "lambda_handler", "serve", "bootstrap", "entrypoint", "app",
}

_TRIVIAL_BUILTINS = {
    "len", "str", "int", "float", "bool", "list", "dict", "set", "tuple",
    "range", "enumerate", "zip", "isinstance", "issubclass", "hasattr",
    "getattr", "setattr", "min", "max", "sum", "abs", "round", "sorted",
    "reversed", "any", "all", "type", "repr", "ord", "chr", "id",
}

_JS_FUNC_RE = re.compile(
    r"(?:export\s+(?:default\s+)?)?(?:async\s+)?function\s+(\w+)\s*\(([^)]*)\)"
)
_JS_ARROW_RE = re.compile(
    r"(?:export\s+(?:default\s+)?)?(?:const|let|var)\s+(\w+)\s*=\s*(?:async\s+)?\(([^)]*)\)\s*=>"
)


@dataclass
class FunctionDefInfo:
    fqn: str
    name: str
    file: str
    module: str
    line_start: int
    line_end: int
    params: list[str]
    returns: str | None
    decorators: list[str]
    is_async: bool
    class_name: str | None = None
    docstring: str = ""
    ast_node: ast.FunctionDef | ast.AsyncFunctionDef | None = None
    body_stmts: list[ast.stmt] = field(default_factory=list)
    calls: list[str] = field(default_factory=list)
    control_count: int = 0
    route_info: str | None = None


@dataclass
class _LoopCtx:
    header_id: str
    break_exits: list[tuple[str, str, str]] = field(default_factory=list)


@dataclass
class _TryCtx:
    except_targets: list[tuple[str, str]]  # [(node_id, label)]


def _truncate(text: str, limit: int = MAX_LABEL_CHARS) -> str:
    cleaned = " ".join((text or "").split())
    if len(cleaned) <= limit:
        return cleaned
    return cleaned[: limit - 1] + "…"


def _safe_unparse(node: ast.AST | None, limit: int = 120) -> str:
    if node is None:
        return ""
    try:
        return _truncate(ast.unparse(node), limit)
    except (RecursionError, ValueError, TypeError):
        return ""


def _decorator_label(dec: ast.expr) -> tuple[str, str | None]:
    """Return (short_name, optional_route_hint) for a decorator AST node."""
    route_hint: str | None = None
    target = dec
    if isinstance(dec, ast.Call):
        target = dec.func
        if dec.args and isinstance(dec.args[0], ast.Constant) and isinstance(dec.args[0].value, str):
            route_hint = dec.args[0].value[:120]

    if isinstance(target, ast.Name):
        return target.id, route_hint
    if isinstance(target, ast.Attribute):
        full = _safe_unparse(target, 80)
        return target.attr, (f"{full} {route_hint}".strip() if route_hint else full)
    return _safe_unparse(target, 60), route_hint


def _extract_names_read(node: ast.AST | None) -> list[str]:
    """Extract variable identifiers read inside an expression AST."""
    if node is None:
        return []
    seen: list[str] = []
    seen_set: set[str] = set()
    pending = [node]
    while pending and len(seen) < 12:
        cur = pending.pop()
        if isinstance(cur, ast.Name) and isinstance(cur.ctx, ast.Load):
            if cur.id not in seen_set and cur.id not in _TRIVIAL_BUILTINS and cur.id not in {"self", "cls", "True", "False", "None"}:
                seen_set.add(cur.id)
                seen.append(cur.id)
        elif isinstance(cur, ast.Attribute) and isinstance(cur.value, ast.Name):
            if cur.value.id in {"self", "cls"}:
                label = f"{cur.value.id}.{cur.attr}"
                if label not in seen_set:
                    seen_set.add(label)
                    seen.append(label)
                continue
        pending.extend(ast.iter_child_nodes(cur))
    return seen


def _extract_target_names(target: ast.AST | None) -> list[str]:
    if target is None:
        return []
    names: list[str] = []
    if isinstance(target, ast.Name):
        names.append(target.id)
    elif isinstance(target, ast.Attribute):
        names.append(_safe_unparse(target, 48))
    elif isinstance(target, (ast.Tuple, ast.List)):
        for elt in target.elts[:8]:
            names.extend(_extract_target_names(elt))
    elif isinstance(target, ast.Subscript):
        names.append(_safe_unparse(target, 48))
    return [n for n in names if n]


def _extract_call_expr(expr: ast.AST | None) -> ast.Call | None:
    if isinstance(expr, ast.Await):
        expr = expr.value
    if isinstance(expr, ast.Call):
        return expr
    return None


def _call_display_name(call: ast.Call) -> tuple[str, str | None, str]:
    """Return (short_name, receiver_name, full_call_name)."""
    func = call.func
    if isinstance(func, ast.Name):
        return func.id, None, func.id
    if isinstance(func, ast.Attribute):
        receiver = _safe_unparse(func.value, 48) if isinstance(func.value, (ast.Name, ast.Attribute)) else None
        full = f"{receiver}.{func.attr}" if receiver else func.attr
        return func.attr, receiver, full
    rendered = _safe_unparse(func, 48) or "call"
    return rendered, None, rendered


def _count_control_nodes(stmts: list[ast.stmt]) -> int:
    count = 0
    pending: list[ast.AST] = list(stmts)
    steps = 0
    while pending and steps < 2000:
        steps += 1
        cur = pending.pop()
        if isinstance(cur, (ast.If, ast.For, ast.AsyncFor, ast.While, ast.Try, ast.With, ast.AsyncWith, ast.Raise)):
            count += 1
        elif hasattr(ast, "TryStar") and isinstance(cur, ast.TryStar):
            count += 1
        elif hasattr(ast, "Match") and isinstance(cur, ast.Match):
            count += 1
        if not isinstance(cur, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            pending.extend(ast.iter_child_nodes(cur))
    return count


class _RepoSymbolTable:
    """Indexes Python functions, classes, and import bindings across a repository."""

    def __init__(self, sources: dict[str, str], parsed_repo: Any | None = None):
        self.sources = sources
        self.parsed_repo = parsed_repo
        self.source_lines: dict[str, list[str]] = {
            path: text.splitlines() for path, text in sources.items()
        }
        self.functions: dict[str, FunctionDefInfo] = {}
        self.module_to_file: dict[str, str] = {}
        self.file_imports: dict[str, dict[str, str]] = {}
        self.class_bases: dict[str, list[str]] = {}
        self.main_blocks: list[tuple[str, str, ast.If]] = []  # (file, module, ast.If)
        self.diagnostics: list[dict[str, str]] = []
        self.languages: set[str] = set()
        self._by_short_name: dict[str, list[str]] = {}
        self._js_files: list[str] = []
        self._java_files: list[str] = []
        self._c_files: list[str] = []
        self._cpp_files: list[str] = []
        self._go_files: list[str] = []
        self._rust_files: list[str] = []
        self._csharp_files: list[str] = []
        self._fortran_files: list[str] = []
        self._cobol_files: list[str] = []

        self._parse_all()

    def _parse_all(self) -> None:
        analyzed = 0
        for rel_path in sorted(self.sources.keys()):
            if analyzed >= MAX_FILES_ANALYZED:
                self.diagnostics.append({
                    "file": rel_path,
                    "error": f"Workflow analysis capped at {MAX_FILES_ANALYZED} files.",
                })
                break

            lower = rel_path.lower()
            if lower.endswith(".py"):
                self.languages.add("Python")
                analyzed += 1
                self._parse_python_file(rel_path, self.sources[rel_path])
            elif lower.endswith((".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs")):
                self.languages.add("JavaScript/TypeScript")
                self._js_files.append(rel_path)
            elif lower.endswith(".java"):
                self.languages.add("Java")
                self._java_files.append(rel_path)
            elif lower.endswith(CPP_EXTS):
                self.languages.add("C++")
                self._cpp_files.append(rel_path)
            elif lower.endswith(C_EXTS):
                src = self.sources[rel_path]
                if lower.endswith(".h") and is_cpp_header(src):
                    self.languages.add("C++")
                    self._cpp_files.append(rel_path)
                else:
                    self.languages.add("C")
                    self._c_files.append(rel_path)
            elif lower.endswith(GO_EXTS):
                self.languages.add("Go")
                self._go_files.append(rel_path)
            elif lower.endswith(RUST_EXTS):
                self.languages.add("Rust")
                self._rust_files.append(rel_path)
            elif lower.endswith(CSHARP_EXTS):
                self.languages.add("C#")
                self._csharp_files.append(rel_path)
            elif lower.endswith(FORTRAN_EXTS):
                self.languages.add("FORTRAN")
                self._fortran_files.append(rel_path)
            elif lower.endswith(COBOL_EXTS):
                self.languages.add("COBOL")
                self._cobol_files.append(rel_path)

    def _parse_python_file(self, rel_path: str, source: str) -> None:
        module_path = rel_path.replace("/", ".").removesuffix(".py")
        if module_path.endswith(".__init__"):
            pkg_mod = module_path.removesuffix(".__init__")
            self.module_to_file[pkg_mod] = rel_path
        self.module_to_file[module_path] = rel_path

        tree = self.parsed_repo.get_ast(rel_path) if self.parsed_repo is not None else None
        if tree is None and self.parsed_repo is not None:
            rec = self.parsed_repo.files.get(rel_path)
            if rec is not None and rec.parse_error:
                self.diagnostics.append({
                    "file": rel_path,
                    "error": rec.parse_error,
                })
                return
            if rec is not None and rec.empty_file:
                return

        try:
            if tree is None:
                tree = ast.parse(source, filename=rel_path)
            if not _ast_within_limit(tree):
                self.diagnostics.append({
                    "file": rel_path,
                    "error": "AST size exceeds workflow analysis limit.",
                })
                return
        except SyntaxError as exc:
            self.diagnostics.append({
                "file": rel_path,
                "error": f"SyntaxError at line {exc.lineno or 1}: {exc.msg}",
            })
            return
        except (ValueError, RecursionError) as exc:
            self.diagnostics.append({
                "file": rel_path,
                "error": f"Unable to parse file: {exc}",
            })
            return

        imports_map: dict[str, str] = {}
        for node in ast.iter_child_nodes(tree):
            if isinstance(node, ast.Import):
                for alias in node.names:
                    local = alias.asname or alias.name.split(".")[0]
                    imports_map[local] = alias.name
            elif isinstance(node, ast.ImportFrom):
                mod = node.module or ""
                if node.level > 0:
                    parts = module_path.split(".")
                    if len(parts) > node.level:
                        base = ".".join(parts[: -node.level])
                        mod = f"{base}.{mod}" if mod else base
                    else:
                        mod = mod or module_path
                for alias in node.names or []:
                    if alias.name == "*":
                        continue
                    local = alias.asname or alias.name
                    imports_map[local] = f"{mod}.{alias.name}" if mod else alias.name

            elif isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
                self._register_function(node, rel_path, module_path, class_name=None)

            elif isinstance(node, ast.ClassDef):
                cls_fqn = f"{module_path}.{node.name}"
                self.class_bases[cls_fqn] = [_safe_unparse(b, 64) for b in node.bases]
                for item in node.body:
                    if isinstance(item, (ast.FunctionDef, ast.AsyncFunctionDef)):
                        self._register_function(item, rel_path, module_path, class_name=node.name)

            elif (
                isinstance(node, ast.If)
                and isinstance(node.test, ast.Compare)
                and isinstance(node.test.left, ast.Name)
                and node.test.left.id == "__name__"
            ):
                self.main_blocks.append((rel_path, module_path, node))

        self.file_imports[rel_path] = imports_map

    def _register_function(
        self,
        node: ast.FunctionDef | ast.AsyncFunctionDef,
        rel_path: str,
        module_path: str,
        class_name: str | None,
    ) -> None:
        fqn = f"{module_path}.{class_name}.{node.name}" if class_name else f"{module_path}.{node.name}"
        decorators: list[str] = []
        route_info: str | None = None
        for dec in node.decorator_list:
            dname, rinfo = _decorator_label(dec)
            if dname:
                decorators.append(dname)
            if dname.lower() in _ROUTE_DECORATORS and route_info is None:
                route_info = rinfo or dname

        params = [arg.arg for arg in node.args.args if arg.arg not in {"self", "cls"}]
        doc = ast.get_docstring(node) or ""
        calls: list[str] = []
        seen_calls: set[str] = set()
        pending: list[ast.AST] = list(node.body)
        while pending and len(calls) < 200:
            cur = pending.pop()
            if isinstance(cur, ast.Call):
                short, _recv, full = _call_display_name(cur)
                if short not in _TRIVIAL_BUILTINS and full not in seen_calls:
                    seen_calls.add(full)
                    calls.append(full)
            if not isinstance(cur, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
                pending.extend(ast.iter_child_nodes(cur))

        info = FunctionDefInfo(
            fqn=fqn,
            name=node.name,
            file=rel_path,
            module=module_path,
            line_start=node.lineno,
            line_end=getattr(node, "end_lineno", None) or node.lineno,
            params=params,
            returns=_safe_unparse(node.returns, 64) or None,
            decorators=decorators,
            is_async=isinstance(node, ast.AsyncFunctionDef),
            class_name=class_name,
            docstring=doc.splitlines()[0][:180] if doc else "",
            ast_node=node,
            body_stmts=list(node.body),
            calls=calls,
            control_count=_count_control_nodes(node.body),
            route_info=route_info,
        )
        self.functions[fqn] = info
        self._by_short_name.setdefault(node.name, []).append(fqn)

    def resolve_call(self, caller: FunctionDefInfo, call: ast.Call) -> FunctionDefInfo | None:
        """Resolve a call site inside `caller` to an internal repository function if identifiable."""
        short, receiver, _full = _call_display_name(call)
        imports = self.file_imports.get(caller.file, {})

        # 1. self.method() / cls.method() on same class
        if receiver in {"self", "cls"} and caller.class_name:
            same_cls = f"{caller.module}.{caller.class_name}.{short}"
            if same_cls in self.functions:
                return self.functions[same_cls]

        # 2. module_alias.func() via file imports
        if receiver:
            top_mod = receiver.split(".")[0]
            imported_target = imports.get(top_mod)
            if imported_target:
                rest = receiver.split(".")[1:]
                prefix = ".".join([imported_target, *rest]) if rest else imported_target
                candidate = f"{prefix}.{short}"
                if candidate in self.functions:
                    return self.functions[candidate]
                # Try package __init__ or exact match
                for fqn in self.functions:
                    if fqn == candidate or fqn.endswith(f".{receiver}.{short}"):
                        return self.functions[fqn]

        # 3. Direct call name() in same module
        if receiver is None:
            same_mod = f"{caller.module}.{short}"
            if same_mod in self.functions:
                return self.functions[same_mod]

            # 4. Imported symbol `from x import foo`
            if short in imports:
                imported = imports[short]
                if imported in self.functions:
                    return self.functions[imported]

            # 5. Unique short name in same directory or repo
            candidates = self._by_short_name.get(short, [])
            if len(candidates) == 1:
                return self.functions[candidates[0]]

        return None

    def get_snippet(self, file_path: str, line_start: int, line_end: int) -> str:
        lines = self.source_lines.get(file_path, [])
        if not lines or line_start < 1:
            return ""
        start_idx = max(0, line_start - 1)
        end_idx = min(len(lines), max(line_start, line_end))
        snippet = "\n".join(lines[start_idx:end_idx])
        if len(snippet) > MAX_SNIPPET_CHARS:
            return snippet[: MAX_SNIPPET_CHARS - 1] + "…"
        return snippet


class _WorkflowBuilder:
    """Converts a Python entry-point function AST into a bounded execution flowchart."""

    def __init__(self, workflow_id: str, entry_fn: FunctionDefInfo, table: _RepoSymbolTable):
        self.workflow_id = workflow_id
        self.entry_fn = entry_fn
        self.table = table
        self.nodes: list[dict[str, Any]] = []
        self.edges: list[dict[str, Any]] = []
        self._node_seq = 0
        self._edge_seq = 0
        self._edge_keys: set[tuple[str, str, str, str]] = set()
        self.truncated = False
        self.involved_functions: dict[str, FunctionDefInfo] = {entry_fn.fqn: entry_fn}
        self.has_branches = False
        self.has_loops = False
        self.has_exceptions = False
        self.calls_count = 0

    def _next_node_id(self) -> str:
        self._node_seq += 1
        return f"{self.workflow_id}_n{self._node_seq}"

    def _can_add_node(self) -> bool:
        if len(self.nodes) >= MAX_NODES_PER_WORKFLOW - 1:
            self.truncated = True
            return False
        return True

    def add_node(
        self,
        *,
        node_type: str,
        label: str,
        file: str,
        line_start: int,
        line_end: int,
        function_fqn: str,
        module: str,
        abstraction_level: str,
        depth: int,
        inputs: list[str] | None = None,
        outputs: list[str] | None = None,
        is_cross_module: bool = False,
        is_external: bool = False,
        metadata: dict[str, Any] | None = None,
    ) -> str | None:
        if not self._can_add_node():
            return None
        nid = self._next_node_id()
        meta = dict(metadata or {})
        if "code_snippet" not in meta:
            meta["code_snippet"] = self.table.get_snippet(file, line_start, min(line_end, line_start + 3))
        self.nodes.append({
            "id": nid,
            "type": node_type,
            "label": _truncate(label),
            "file": file,
            "line_start": line_start,
            "line_end": line_end,
            "function": function_fqn,
            "module": module,
            "is_cross_module": is_cross_module,
            "is_external": is_external,
            "abstraction_level": abstraction_level,
            "depth": depth,
            "inputs": list(inputs or []),
            "outputs": list(outputs or []),
            "metadata": meta,
        })
        return nid

    def add_edge(self, source: str, target: str, edge_type: str, label: str = "") -> None:
        if not source or not target or source == target:
            return
        if len(self.edges) >= MAX_EDGES_PER_WORKFLOW:
            self.truncated = True
            return
        key = (source, target, edge_type, label)
        if key in self._edge_keys:
            return
        self._edge_keys.add(key)
        self._edge_seq += 1
        self.edges.append({
            "id": f"{self.workflow_id}_e{self._edge_seq}",
            "source": source,
            "target": target,
            "type": edge_type,
            "label": label,
        })

    def _wire_all(self, incoming: list[tuple[str, str, str]], target_id: str) -> None:
        for src, etype, elabel in incoming:
            self.add_edge(src, target_id, etype, elabel)

    def build(self) -> dict[str, Any]:
        entry = self.entry_fn
        start_id = self._next_node_id()
        self.nodes.append({
            "id": start_id,
            "type": "start",
            "label": "START",
            "file": entry.file,
            "line_start": entry.line_start,
            "line_end": entry.line_start,
            "function": entry.fqn,
            "module": entry.module,
            "is_cross_module": False,
            "is_external": False,
            "abstraction_level": "high",
            "depth": 0,
            "inputs": [],
            "outputs": list(entry.params),
            "metadata": {
                "entry_point": entry.name,
                "params": entry.params,
                "route": entry.route_info,
                "explanation": f"Execution begins at {entry.name}({', '.join(entry.params)})",
                "code_snippet": self.table.get_snippet(entry.file, entry.line_start, entry.line_start + 1),
            },
        })

        entry_node_id = self.add_node(
            node_type="function_call",
            label=f"{entry.name}({', '.join(entry.params[:3])}{'…' if len(entry.params) > 3 else ''})",
            file=entry.file,
            line_start=entry.line_start,
            line_end=entry.line_end,
            function_fqn=entry.fqn,
            module=entry.module,
            abstraction_level="high",
            depth=0,
            inputs=list(entry.params),
            outputs=[],
            metadata={
                "callee_fqn": entry.fqn,
                "is_entry": True,
                "decorators": entry.decorators,
                "route": entry.route_info,
                "explanation": entry.docstring or f"Entry function {entry.name} defined in {entry.file}",
            },
        )
        if not entry_node_id:
            entry_node_id = start_id
        else:
            self.add_edge(start_id, entry_node_id, "sequential", "")

        end_id = f"{self.workflow_id}_end"
        return_exits: list[tuple[str, str, str]] = []
        uncaught_exits: list[tuple[str, str, str]] = []

        fallthrough = self._build_block(
            entry.body_stmts,
            incoming=[(entry_node_id, "sequential", "")],
            fn=entry,
            call_stack={entry.fqn},
            depth=0,
            loop_ctx=None,
            try_ctx=None,
            end_id=end_id,
            callee_return_exits=return_exits,
            uncaught_exits=uncaught_exits,
            is_top_level=True,
        )

        # Append END node at the end so node budget wasn't prematurely exhausted
        self.nodes.append({
            "id": end_id,
            "type": "end",
            "label": "END",
            "file": entry.file,
            "line_start": entry.line_end,
            "line_end": entry.line_end,
            "function": entry.fqn,
            "module": entry.module,
            "is_cross_module": False,
            "is_external": False,
            "abstraction_level": "high",
            "depth": 0,
            "inputs": [entry.returns] if entry.returns else [],
            "outputs": [],
            "metadata": {
                "returns": entry.returns,
                "explanation": f"Execution of {entry.name} completes",
                "code_snippet": self.table.get_snippet(entry.file, entry.line_end, entry.line_end),
            },
        })

        for src, etype, elabel in fallthrough + return_exits + uncaught_exits:
            self.add_edge(src, end_id, etype, elabel)

        data_flows = self._build_data_flows()

        return {
            "nodes": self.nodes,
            "edges": self.edges,
            "data_flows": data_flows,
            "involved_functions": [
                {
                    "fqn": f.fqn,
                    "name": f.name,
                    "file": f.file,
                    "line_start": f.line_start,
                    "line_end": f.line_end,
                    "module": f.module,
                }
                for f in self.involved_functions.values()
            ],
            "truncated": self.truncated,
            "has_branches": self.has_branches,
            "has_loops": self.has_loops,
            "has_exceptions": self.has_exceptions,
            "calls_count": self.calls_count,
        }

    def _build_block(
        self,
        stmts: list[ast.stmt],
        *,
        incoming: list[tuple[str, str, str]],
        fn: FunctionDefInfo,
        call_stack: set[str],
        depth: int,
        loop_ctx: _LoopCtx | None,
        try_ctx: _TryCtx | None,
        end_id: str,
        callee_return_exits: list[tuple[str, str, str]],
        uncaught_exits: list[tuple[str, str, str]],
        is_top_level: bool,
    ) -> list[tuple[str, str, str]]:
        exits = list(incoming)
        for stmt in stmts:
            if not exits:
                break
            if not self._can_add_node():
                break

            line_start = getattr(stmt, "lineno", fn.line_start)
            line_end = getattr(stmt, "end_lineno", None) or line_start

            # Skip docstring literals
            if (
                isinstance(stmt, ast.Expr)
                and isinstance(stmt.value, ast.Constant)
                and isinstance(stmt.value.value, str)
            ):
                continue

            # Skip nested function/class declarations in linear flow
            if isinstance(stmt, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef, ast.Import, ast.ImportFrom, ast.Pass)):
                continue

            if isinstance(stmt, ast.Return):
                ret_expr = _safe_unparse(stmt.value, 48)
                inputs = _extract_names_read(stmt.value)
                nid = self.add_node(
                    node_type="return",
                    label=f"return {ret_expr}" if ret_expr else "return",
                    file=fn.file,
                    line_start=line_start,
                    line_end=line_end,
                    function_fqn=fn.fqn,
                    module=fn.module,
                    abstraction_level="high" if is_top_level else "function",
                    depth=depth,
                    inputs=inputs,
                    outputs=[ret_expr] if ret_expr else [],
                    metadata={"explanation": f"Returns {ret_expr or 'None'} from {fn.name}"},
                )
                if nid:
                    self._wire_all(exits, nid)
                    if is_top_level:
                        self.add_edge(nid, end_id, "return", "RETURN")
                    else:
                        callee_return_exits.append((nid, "return", "RETURN"))
                else:
                    if is_top_level:
                        for src, etype, elabel in exits:
                            self.add_edge(src, end_id, etype or "return", elabel or "RETURN")
                    else:
                        callee_return_exits.extend(exits)
                return []

            if isinstance(stmt, ast.Raise):
                self.has_exceptions = True
                exc_expr = _safe_unparse(stmt.exc, 48) or "re-raise"
                nid = self.add_node(
                    node_type="exception",
                    label=f"raise {exc_expr}" if stmt.exc else "raise",
                    file=fn.file,
                    line_start=line_start,
                    line_end=line_end,
                    function_fqn=fn.fqn,
                    module=fn.module,
                    abstraction_level="function",
                    depth=depth,
                    inputs=_extract_names_read(stmt.exc),
                    metadata={"explanation": f"Raises exception: {exc_expr}"},
                )
                if nid:
                    self._wire_all(exits, nid)
                    if try_ctx and try_ctx.except_targets:
                        for target_id, exc_label in try_ctx.except_targets:
                            self.add_edge(nid, target_id, "exception", exc_label)
                    else:
                        uncaught_exits.append((nid, "exception", "ERROR"))
                return []

            if isinstance(stmt, ast.Break):
                if loop_ctx is not None:
                    loop_ctx.break_exits.extend(exits)
                return []

            if isinstance(stmt, ast.Continue):
                if loop_ctx is not None:
                    for src, _etype, _elabel in exits:
                        self.add_edge(src, loop_ctx.header_id, "loop", "CONTINUE")
                return []

            if isinstance(stmt, ast.If):
                self.has_branches = True
                cond_text = _safe_unparse(stmt.test, 48) or "condition"
                cond_inputs = _extract_names_read(stmt.test)
                cond_id = self.add_node(
                    node_type="condition",
                    label=f"{cond_text}?",
                    file=fn.file,
                    line_start=line_start,
                    line_end=line_start,
                    function_fqn=fn.fqn,
                    module=fn.module,
                    abstraction_level="detail",
                    depth=depth,
                    inputs=cond_inputs,
                    metadata={
                        "condition_expr": cond_text,
                        "explanation": f"Evaluates branch condition `{cond_text}`",
                    },
                )
                if not cond_id:
                    break
                self._wire_all(exits, cond_id)

                then_exits = self._build_block(
                    stmt.body,
                    incoming=[(cond_id, "true_branch", "YES")],
                    fn=fn,
                    call_stack=call_stack,
                    depth=depth,
                    loop_ctx=loop_ctx,
                    try_ctx=try_ctx,
                    end_id=end_id,
                    callee_return_exits=callee_return_exits,
                    uncaught_exits=uncaught_exits,
                    is_top_level=is_top_level,
                )

                if stmt.orelse:
                    else_exits = self._build_block(
                        stmt.orelse,
                        incoming=[(cond_id, "false_branch", "NO")],
                        fn=fn,
                        call_stack=call_stack,
                        depth=depth,
                        loop_ctx=loop_ctx,
                        try_ctx=try_ctx,
                        end_id=end_id,
                        callee_return_exits=callee_return_exits,
                        uncaught_exits=uncaught_exits,
                        is_top_level=is_top_level,
                    )
                else:
                    else_exits = [(cond_id, "false_branch", "NO")]

                exits = then_exits + else_exits
                continue

            if isinstance(stmt, (ast.For, ast.AsyncFor, ast.While)):
                self.has_loops = True
                if isinstance(stmt, ast.While):
                    loop_label = f"while {_safe_unparse(stmt.test, 44)}"
                    loop_inputs = _extract_names_read(stmt.test)
                else:
                    target_str = _safe_unparse(stmt.target, 24)
                    iter_str = _safe_unparse(stmt.iter, 32)
                    prefix = "async for" if isinstance(stmt, ast.AsyncFor) else "for"
                    loop_label = f"{prefix} {target_str} in {iter_str}"
                    loop_inputs = _extract_names_read(stmt.iter)

                loop_id = self.add_node(
                    node_type="loop",
                    label=loop_label,
                    file=fn.file,
                    line_start=line_start,
                    line_end=line_start,
                    function_fqn=fn.fqn,
                    module=fn.module,
                    abstraction_level="detail",
                    depth=depth,
                    inputs=loop_inputs,
                    outputs=_extract_target_names(getattr(stmt, "target", None)),
                    metadata={"explanation": f"Iterates `{loop_label}`"},
                )
                if not loop_id:
                    break
                self._wire_all(exits, loop_id)

                inner_loop = _LoopCtx(header_id=loop_id)
                body_exits = self._build_block(
                    stmt.body,
                    incoming=[(loop_id, "loop", "LOOP")],
                    fn=fn,
                    call_stack=call_stack,
                    depth=depth,
                    loop_ctx=inner_loop,
                    try_ctx=try_ctx,
                    end_id=end_id,
                    callee_return_exits=callee_return_exits,
                    uncaught_exits=uncaught_exits,
                    is_top_level=is_top_level,
                )
                for src, _etype, _elabel in body_exits:
                    self.add_edge(src, loop_id, "loop", "NEXT")

                done_exits: list[tuple[str, str, str]] = [(loop_id, "false_branch", "DONE")]
                if stmt.orelse:
                    done_exits = self._build_block(
                        stmt.orelse,
                        incoming=done_exits,
                        fn=fn,
                        call_stack=call_stack,
                        depth=depth,
                        loop_ctx=loop_ctx,
                        try_ctx=try_ctx,
                        end_id=end_id,
                        callee_return_exits=callee_return_exits,
                        uncaught_exits=uncaught_exits,
                        is_top_level=is_top_level,
                    )
                exits = done_exits + inner_loop.break_exits
                continue

            if isinstance(stmt, ast.Try) or (hasattr(ast, "TryStar") and isinstance(stmt, ast.TryStar)):
                self.has_exceptions = True
                try_id = self.add_node(
                    node_type="try",
                    label="try block",
                    file=fn.file,
                    line_start=line_start,
                    line_end=line_start,
                    function_fqn=fn.fqn,
                    module=fn.module,
                    abstraction_level="detail",
                    depth=depth,
                    metadata={"explanation": f"Protected try block in {fn.name}"},
                )
                if not try_id:
                    break
                self._wire_all(exits, try_id)

                handler_nodes: list[tuple[ast.ExceptHandler, str, str]] = []
                for handler in stmt.handlers:
                    exc_type = _safe_unparse(handler.type, 40) or "Exception"
                    lbl = f"except {exc_type}"
                    hid = self.add_node(
                        node_type="exception",
                        label=lbl,
                        file=fn.file,
                        line_start=handler.lineno,
                        line_end=getattr(handler, "end_lineno", None) or handler.lineno,
                        function_fqn=fn.fqn,
                        module=fn.module,
                        abstraction_level="high" if is_top_level else "function",
                        depth=depth,
                        outputs=[handler.name] if handler.name else [],
                        metadata={
                            "exception_types": [exc_type],
                            "explanation": f"Handles `{exc_type}` exception",
                        },
                    )
                    if hid:
                        handler_nodes.append((handler, hid, f"EXCEPT {exc_type}"))

                inner_try = _TryCtx(
                    except_targets=[(hid, elabel) for _, hid, elabel in handler_nodes]
                )
                try_exits = self._build_block(
                    stmt.body,
                    incoming=[(try_id, "sequential", "")],
                    fn=fn,
                    call_stack=call_stack,
                    depth=depth,
                    loop_ctx=loop_ctx,
                    try_ctx=inner_try,
                    end_id=end_id,
                    callee_return_exits=callee_return_exits,
                    uncaught_exits=uncaught_exits,
                    is_top_level=is_top_level,
                )

                # Connect try block directly to except handlers if no inner call/raise wired them yet
                wired_handlers = {e["target"] for e in self.edges if e["type"] == "exception"}
                for _, hid, elabel in handler_nodes:
                    if hid not in wired_handlers:
                        self.add_edge(try_id, hid, "exception", elabel)

                if stmt.orelse:
                    try_exits = self._build_block(
                        stmt.orelse,
                        incoming=try_exits,
                        fn=fn,
                        call_stack=call_stack,
                        depth=depth,
                        loop_ctx=loop_ctx,
                        try_ctx=try_ctx,
                        end_id=end_id,
                        callee_return_exits=callee_return_exits,
                        uncaught_exits=uncaught_exits,
                        is_top_level=is_top_level,
                    )

                handler_exits: list[tuple[str, str, str]] = []
                for handler, hid, _ in handler_nodes:
                    hexits = self._build_block(
                        handler.body,
                        incoming=[(hid, "sequential", "")],
                        fn=fn,
                        call_stack=call_stack,
                        depth=depth,
                        loop_ctx=loop_ctx,
                        try_ctx=try_ctx,
                        end_id=end_id,
                        callee_return_exits=callee_return_exits,
                        uncaught_exits=uncaught_exits,
                        is_top_level=is_top_level,
                    )
                    handler_exits.extend(hexits)

                combined_exits = try_exits + handler_exits
                if stmt.finalbody and combined_exits:
                    combined_exits = self._build_block(
                        stmt.finalbody,
                        incoming=combined_exits,
                        fn=fn,
                        call_stack=call_stack,
                        depth=depth,
                        loop_ctx=loop_ctx,
                        try_ctx=try_ctx,
                        end_id=end_id,
                        callee_return_exits=callee_return_exits,
                        uncaught_exits=uncaught_exits,
                        is_top_level=is_top_level,
                    )
                exits = combined_exits
                continue

            if isinstance(stmt, (ast.With, ast.AsyncWith)):
                exits = self._build_block(
                    stmt.body,
                    incoming=exits,
                    fn=fn,
                    call_stack=call_stack,
                    depth=depth,
                    loop_ctx=loop_ctx,
                    try_ctx=try_ctx,
                    end_id=end_id,
                    callee_return_exits=callee_return_exits,
                    uncaught_exits=uncaught_exits,
                    is_top_level=is_top_level,
                )
                continue

            if hasattr(ast, "Match") and isinstance(stmt, ast.Match):
                self.has_branches = True
                subj = _safe_unparse(stmt.subject, 40)
                match_id = self.add_node(
                    node_type="condition",
                    label=f"match {subj}?",
                    file=fn.file,
                    line_start=line_start,
                    line_end=line_start,
                    function_fqn=fn.fqn,
                    module=fn.module,
                    abstraction_level="detail",
                    depth=depth,
                    inputs=_extract_names_read(stmt.subject),
                    metadata={"condition_expr": f"match {subj}"},
                )
                if not match_id:
                    break
                self._wire_all(exits, match_id)
                case_exits: list[tuple[str, str, str]] = []
                for case in stmt.cases:
                    pat = _safe_unparse(case.pattern, 28) or "_"
                    cexits = self._build_block(
                        case.body,
                        incoming=[(match_id, "true_branch", f"case {pat}")],
                        fn=fn,
                        call_stack=call_stack,
                        depth=depth,
                        loop_ctx=loop_ctx,
                        try_ctx=try_ctx,
                        end_id=end_id,
                        callee_return_exits=callee_return_exits,
                        uncaught_exits=uncaught_exits,
                        is_top_level=is_top_level,
                    )
                    case_exits.extend(cexits)
                exits = case_exits
                continue

            # Assignment or Expression (possibly containing a function call)
            call_node: ast.Call | None = None
            assigned_targets: list[str] = []
            rhs_node: ast.AST | None = None

            if isinstance(stmt, ast.Assign):
                for t in stmt.targets:
                    assigned_targets.extend(_extract_target_names(t))
                rhs_node = stmt.value
                call_node = _extract_call_expr(stmt.value)
            elif isinstance(stmt, ast.AnnAssign):
                assigned_targets.extend(_extract_target_names(stmt.target))
                rhs_node = stmt.value
                call_node = _extract_call_expr(stmt.value)
            elif isinstance(stmt, ast.AugAssign):
                assigned_targets.extend(_extract_target_names(stmt.target))
                rhs_node = stmt.value
                call_node = _extract_call_expr(stmt.value)
            elif isinstance(stmt, ast.Expr):
                rhs_node = stmt.value
                call_node = _extract_call_expr(stmt.value)

            if call_node is not None:
                exits = self._handle_call(
                    call_node=call_node,
                    assigned_targets=assigned_targets,
                    incoming=exits,
                    fn=fn,
                    line_start=line_start,
                    line_end=line_end,
                    call_stack=call_stack,
                    depth=depth,
                    try_ctx=try_ctx,
                    end_id=end_id,
                    uncaught_exits=uncaught_exits,
                )
            elif assigned_targets and rhs_node is not None:
                inputs = _extract_names_read(rhs_node)
                rhs_str = _safe_unparse(rhs_node, 36)
                tgt_str = ", ".join(assigned_targets[:2])
                nid = self.add_node(
                    node_type="transform",
                    label=f"{tgt_str} = {rhs_str}",
                    file=fn.file,
                    line_start=line_start,
                    line_end=line_end,
                    function_fqn=fn.fqn,
                    module=fn.module,
                    abstraction_level="detail",
                    depth=depth,
                    inputs=inputs,
                    outputs=assigned_targets,
                    metadata={"explanation": f"Transforms data into `{tgt_str}`"},
                )
                if nid:
                    self._wire_all(exits, nid)
                    exits = [(nid, "sequential", "")]

        return exits

    def _handle_call(
        self,
        *,
        call_node: ast.Call,
        assigned_targets: list[str],
        incoming: list[tuple[str, str, str]],
        fn: FunctionDefInfo,
        line_start: int,
        line_end: int,
        call_stack: set[str],
        depth: int,
        try_ctx: _TryCtx | None,
        end_id: str,
        uncaught_exits: list[tuple[str, str, str]],
    ) -> list[tuple[str, str, str]]:
        short, _recv, full = _call_display_name(call_node)
        if short in _TRIVIAL_BUILTINS and not assigned_targets:
            return incoming

        callee = self.table.resolve_call(fn, call_node)
        arg_inputs = _extract_names_read(call_node)
        call_args_preview = ", ".join(_safe_unparse(a, 16) for a in call_node.args[:3])
        base_label = f"{full}({call_args_preview}{'…' if len(call_node.args) > 3 else ''})"
        if assigned_targets:
            base_label = f"{', '.join(assigned_targets[:2])} = {base_label}"

        is_cross_module = bool(callee and callee.file != self.entry_fn.file)
        is_external = callee is None

        if callee is not None:
            self.involved_functions[callee.fqn] = callee

        self.calls_count += 1
        abstraction = (
            "high"
            if (callee is not None and depth == 0)
            else "function"
        )

        call_nid = self.add_node(
            node_type="function_call",
            label=base_label,
            file=fn.file,
            line_start=line_start,
            line_end=line_end,
            function_fqn=fn.fqn,
            module=callee.module if callee else fn.module,
            abstraction_level=abstraction,
            depth=depth,
            inputs=arg_inputs,
            outputs=assigned_targets,
            is_cross_module=is_cross_module,
            is_external=is_external,
            metadata={
                "callee_fqn": callee.fqn if callee else None,
                "callee_file": callee.file if callee else None,
                "callee_line": callee.line_start if callee else None,
                "call_target": full,
                "explanation": (
                    f"Calls internal function `{callee.name}` in {callee.file}"
                    if callee
                    else f"Calls `{full}`"
                ),
            },
        )
        if not call_nid:
            return incoming

        self._wire_all(incoming, call_nid)

        if try_ctx and try_ctx.except_targets:
            for target_id, exc_label in try_ctx.except_targets:
                self.add_edge(call_nid, target_id, "exception", exc_label)

        # Expand internal repository callees up to bounded depth
        if (
            callee is not None
            and callee.body_stmts
            and depth < MAX_EXPANSION_DEPTH
            and callee.fqn not in call_stack
            and len(self.nodes) < MAX_NODES_PER_WORKFLOW - 8
        ):
            inner_returns: list[tuple[str, str, str]] = []
            inner_fallthrough = self._build_block(
                callee.body_stmts,
                incoming=[(call_nid, "function_call", "CALL")],
                fn=callee,
                call_stack=call_stack | {callee.fqn},
                depth=depth + 1,
                loop_ctx=None,
                try_ctx=try_ctx,
                end_id=end_id,
                callee_return_exits=inner_returns,
                uncaught_exits=uncaught_exits,
                is_top_level=False,
            )
            combined = inner_fallthrough + inner_returns
            if combined:
                return combined

        return [(call_nid, "sequential", "")]

    def _build_data_flows(self) -> list[dict[str, Any]]:
        """Order nodes with identifiable inputs/outputs along execution order."""
        adj: dict[str, list[str]] = {}
        for edge in self.edges:
            if edge["type"] == "loop" and edge["label"] in {"NEXT", "CONTINUE"}:
                continue
            adj.setdefault(edge["source"], []).append(edge["target"])

        node_map = {n["id"]: n for n in self.nodes}
        start_id = self.nodes[0]["id"] if self.nodes else None
        if not start_id:
            return []

        visited: set[str] = set()
        queue = [start_id]
        flows: list[dict[str, Any]] = []
        step = 0
        while queue and len(flows) < 80:
            nid = queue.pop(0)
            if nid in visited:
                continue
            visited.add(nid)
            node = node_map.get(nid)
            if node and (node["inputs"] or node["outputs"]) and node["type"] != "end":
                step += 1
                flows.append({
                    "step": step,
                    "node_id": nid,
                    "operation": node["label"],
                    "inputs": node["inputs"][:8],
                    "outputs": node["outputs"][:8],
                    "file": node["file"],
                    "line_start": node["line_start"],
                    "line_end": node["line_end"],
                })
            for nxt in adj.get(nid, []):
                if nxt not in visited:
                    queue.append(nxt)
        return flows


def _score_entry_points(table: _RepoSymbolTable) -> list[tuple[int, str, FunctionDefInfo]]:
    """Select meaningful workflow entry points rather than treating every function as a workflow."""
    if not table.functions:
        return []

    called_fqns: set[str] = set()
    main_called_fqns: set[str] = set()

    for fn in table.functions.values():
        if fn.ast_node is None:
            continue
        for node in ast.walk(fn.ast_node):
            if isinstance(node, ast.Call):
                callee = table.resolve_call(fn, node)
                if callee and callee.fqn != fn.fqn:
                    called_fqns.add(callee.fqn)

    for rel_path, module_path, main_if in table.main_blocks:
        dummy_caller = FunctionDefInfo(
            fqn=f"{module_path}.__main__",
            name="__main__",
            file=rel_path,
            module=module_path,
            line_start=main_if.lineno,
            line_end=getattr(main_if, "end_lineno", main_if.lineno),
            params=[],
            returns=None,
            decorators=[],
            is_async=False,
        )
        for node in ast.walk(main_if):
            if isinstance(node, ast.Call):
                callee = table.resolve_call(dummy_caller, node)
                if callee:
                    main_called_fqns.add(callee.fqn)

    candidates: list[tuple[int, str, FunctionDefInfo]] = []
    for fn in table.functions.values():
        if fn.name.startswith("__") and fn.name.endswith("__") and fn.name != "__call__":
            continue

        score = 0
        kind = "public_operation"

        if fn.route_info:
            score += 120
            kind = "api_endpoint"
        elif fn.fqn in main_called_fqns or fn.name in _ENTRY_NAMES:
            score += 100
            kind = "main_entry"
        else:
            is_root = fn.fqn not in called_fqns
            internal_calls = 0
            if fn.ast_node is not None:
                for node in ast.walk(fn.ast_node):
                    if isinstance(node, ast.Call):
                        if table.resolve_call(fn, node) is not None:
                            internal_calls += 1

            # Skip trivial private or leaf helpers unless nothing else exists
            if fn.name.startswith("_"):
                continue
            if internal_calls > 0:
                score += 60 + min(25, internal_calls * 5) + (15 if is_root else 0)
                kind = "orchestrator" if is_root else "business_operation"
            elif fn.control_count >= 2 or len(fn.calls) >= 2:
                score += 35 + min(15, fn.control_count * 3) + (10 if is_root else 0)
                kind = "public_operation"
            else:
                continue

        candidates.append((score, kind, fn))

    # Also include inline __main__ blocks that have direct logic beyond a single main() call
    for rel_path, module_path, main_if in table.main_blocks:
        body_stmts = [
            s for s in main_if.body
            if not isinstance(s, (ast.Pass, ast.Import, ast.ImportFrom))
        ]
        if not body_stmts:
            continue
        calls_known_entry = False
        if len(body_stmts) == 1 and isinstance(body_stmts[0], ast.Expr) and isinstance(body_stmts[0].value, ast.Call):
            dummy_caller = FunctionDefInfo(
                fqn=f"{module_path}.__main__",
                name="__main__",
                file=rel_path,
                module=module_path,
                line_start=main_if.lineno,
                line_end=getattr(main_if, "end_lineno", main_if.lineno),
                params=[],
                returns=None,
                decorators=[],
                is_async=False,
            )
            if table.resolve_call(dummy_caller, body_stmts[0].value) is not None:
                calls_known_entry = True
        if not calls_known_entry:
            main_fn = FunctionDefInfo(
                fqn=f"{module_path}.__main__",
                name="__main__",
                file=rel_path,
                module=module_path,
                line_start=main_if.lineno,
                line_end=getattr(main_if, "end_lineno", main_if.lineno),
                params=[],
                returns=None,
                decorators=[],
                is_async=False,
                docstring=f"Module entry block in {rel_path}",
                body_stmts=list(main_if.body),
                control_count=_count_control_nodes(main_if.body),
            )
            candidates.append((98, "main_entry", main_fn))

    # Fallback: if no orchestrators/endpoints were found, promote non-dunder top-level functions with bodies
    if not candidates:
        for fn in table.functions.values():
            if fn.name.startswith("_") or not fn.body_stmts:
                continue
            candidates.append((20 + fn.control_count, "public_operation", fn))

    candidates.sort(key=lambda item: (-item[0], item[2].file, item[2].line_start))
    return candidates[:MAX_WORKFLOWS]


def _build_js_fallback_workflows(
    table: _RepoSymbolTable,
    start_index: int = 1,
) -> list[dict[str, Any]]:
    """Build Tree-sitter AST-based approximate workflows for JS, JSX, TS, and TSX."""
    from app.services.js_parser import _parse_tree
    from app.services.parsers.ts_common import collect_syntax_errors, compact_text, line_span

    workflows: list[dict[str, Any]] = []
    wf_idx = start_index

    def _param_names(fn_node: Any, src_bytes: bytes) -> list[str]:
        params_node = fn_node.child_by_field_name("parameters")
        if params_node is not None:
            raw = compact_text(params_node, src_bytes, 240).strip("()")
            if not raw:
                return []
            out: list[str] = []
            for part in raw.split(","):
                p = part.strip().split("=")[0].strip().split(":")[0].strip()
                p = p.lstrip(".").strip("{}[] ")
                if p:
                    out.append(p)
            return out
        single = fn_node.child_by_field_name("parameter")
        if single is not None:
            txt = compact_text(single, src_bytes, 64)
            return [txt] if txt else []
        return []

    def _collect_js_functions(root: Any, src_bytes: bytes) -> list[dict[str, Any]]:
        collected: list[dict[str, Any]] = []
        seen_keys: set[tuple[int, str]] = set()

        def _visit(node: Any, class_name: str | None = None) -> None:
            if len(collected) >= 32:
                return
            ntype = node.type

            if ntype in ("class_declaration", "class"):
                cname_node = node.child_by_field_name("name")
                cname = compact_text(cname_node, src_bytes, 80) if cname_node else class_name
                body = node.child_by_field_name("body")
                if body is not None:
                    for ch in body.children:
                        _visit(ch, cname)
                return

            if ntype in ("function_declaration", "generator_function_declaration"):
                name_node = node.child_by_field_name("name")
                fname = compact_text(name_node, src_bytes, 80) if name_node else "default"
                ls, le = line_span(node)
                key = (ls, fname)
                if key not in seen_keys:
                    seen_keys.add(key)
                    collected.append({
                        "name": fname,
                        "class_name": None,
                        "node": node,
                        "body": node.child_by_field_name("body"),
                        "params": _param_names(node, src_bytes),
                        "line_start": ls,
                        "line_end": le,
                    })
                body = node.child_by_field_name("body")
                if body is not None:
                    for ch in body.children:
                        _visit(ch, None)
                return

            if ntype == "method_definition":
                name_node = node.child_by_field_name("name")
                mname = compact_text(name_node, src_bytes, 80) if name_node else "method"
                ls, le = line_span(node)
                disp = f"{class_name}.{mname}" if class_name else mname
                key = (ls, disp)
                if key not in seen_keys:
                    seen_keys.add(key)
                    collected.append({
                        "name": mname,
                        "class_name": class_name,
                        "node": node,
                        "body": node.child_by_field_name("body"),
                        "params": _param_names(node, src_bytes),
                        "line_start": ls,
                        "line_end": le,
                    })
                return

            if ntype == "variable_declarator":
                name_node = node.child_by_field_name("name")
                val_node = node.child_by_field_name("value")
                if name_node is not None and val_node is not None and val_node.type in (
                    "arrow_function", "function_expression", "function", "generator_function"
                ):
                    fname = compact_text(name_node, src_bytes, 80)
                    ls, le = line_span(val_node)
                    key = (ls, fname)
                    if key not in seen_keys:
                        seen_keys.add(key)
                        collected.append({
                            "name": fname,
                            "class_name": class_name,
                            "node": val_node,
                            "body": val_node.child_by_field_name("body"),
                            "params": _param_names(val_node, src_bytes),
                            "line_start": ls,
                            "line_end": le,
                        })
                    body = val_node.child_by_field_name("body")
                    if body is not None:
                        for ch in body.children:
                            _visit(ch, None)
                    return

            if ntype == "export_statement":
                for ch in node.children:
                    if ch.type in ("arrow_function", "function_expression", "function"):
                        ls, le = line_span(ch)
                        key = (ls, "default")
                        if key not in seen_keys:
                            seen_keys.add(key)
                            collected.append({
                                "name": "default",
                                "class_name": None,
                                "node": ch,
                                "body": ch.child_by_field_name("body"),
                                "params": _param_names(ch, src_bytes),
                                "line_start": ls,
                                "line_end": le,
                            })
                        return
                    _visit(ch, class_name)
                return

            for ch in node.children:
                _visit(ch, class_name)

        _visit(root)
        return collected

    for rel_path in sorted(table._js_files)[:50]:
        if len(workflows) >= MAX_WORKFLOWS:
            break
        source = table.sources.get(rel_path, "")
        src_bytes = source.encode("utf-8", errors="replace")
        ext = "." + rel_path.rsplit(".", 1)[-1].lower() if "." in rel_path else ".js"
        tree = _parse_tree(src_bytes, ext)
        if tree is None:
            continue
        root = tree.root_node
        if getattr(root, "has_error", False):
            err = collect_syntax_errors(root, src_bytes)
            if err:
                table.diagnostics.append({"file": rel_path, "error": err})

        module_path = rel_path.replace("/", ".").rsplit(".", 1)[0]
        fn_list = _collect_js_functions(root, src_bytes)

        for fn_item in fn_list:
            if len(workflows) >= MAX_WORKFLOWS:
                break
            name = fn_item["name"]
            class_name = fn_item["class_name"]
            display_name = f"{class_name}.{name}" if class_name else name
            fqn = f"{module_path}.{display_name}"
            params = fn_item["params"]
            start_line = fn_item["line_start"]
            end_line = fn_item["line_end"]
            body_node = fn_item["body"]

            wf_id = f"wf_{wf_idx:02d}"
            wf_idx += 1

            nodes: list[dict[str, Any]] = []
            edges: list[dict[str, Any]] = []
            node_seq = 0
            edge_seq = 0
            has_branches = False
            has_loops = False
            has_exceptions = False
            calls_count = 0
            truncated = False

            def _next_nid() -> str:
                nonlocal node_seq
                node_seq += 1
                return f"{wf_id}_n{node_seq}"

            def _next_eid() -> str:
                nonlocal edge_seq
                edge_seq += 1
                return f"{wf_id}_e{edge_seq}"

            def _add_node(ntype: str, label: str, ls: int, le: int, snippet: str = "") -> str | None:
                nonlocal truncated
                if len(nodes) >= MAX_NODES_PER_WORKFLOW - 1:
                    truncated = True
                    return None
                nid = _next_nid()
                nodes.append({
                    "id": nid,
                    "type": ntype,
                    "label": label,
                    "file": rel_path,
                    "line_start": ls,
                    "line_end": le,
                    "function": fqn,
                    "module": module_path,
                    "is_cross_module": False,
                    "is_external": False,
                    "abstraction_level": "high" if ntype in {"start", "end", "function_call", "return", "exception"} else "detail",
                    "depth": 0,
                    "inputs": params if ntype == "start" else [],
                    "outputs": [],
                    "metadata": {"code_snippet": snippet[:MAX_SNIPPET_CHARS]} if snippet else {},
                })
                return nid

            def _connect_all(tails: list[tuple[str, str, str]], target_id: str) -> None:
                for src_id, etype, elabel in tails:
                    if len(edges) >= MAX_EDGES_PER_WORKFLOW:
                        return
                    edges.append({
                        "id": _next_eid(),
                        "source": src_id,
                        "target": target_id,
                        "type": etype,
                        "label": elabel,
                    })

            start_id = _add_node("start", "START", start_line, start_line, f"{display_name}({', '.join(params)})")
            end_id = f"{wf_id}_end"
            deferred_returns: list[tuple[str, str, str]] = []

            def _contains_call(n: Any) -> Any | None:
                stack = [n]
                visited = 0
                while stack and visited < 64:
                    cur = stack.pop()
                    visited += 1
                    if cur.type in ("call_expression", "new_expression"):
                        return cur
                    for ch in reversed(cur.children):
                        stack.append(ch)
                return None

            def _walk_stmt(stmt: Any, tails: list[tuple[str, str, str]], depth: int) -> list[tuple[str, str, str]]:
                nonlocal has_branches, has_loops, has_exceptions, calls_count
                if not tails or depth > 32 or len(nodes) >= MAX_NODES_PER_WORKFLOW - 2:
                    return tails

                st = stmt.type
                ls, le = line_span(stmt)
                snippet = compact_text(stmt, src_bytes, MAX_SNIPPET_CHARS)

                if st == "statement_block":
                    cur = tails
                    for ch in stmt.named_children:
                        cur = _walk_stmt(ch, cur, depth + 1)
                        if not cur:
                            break
                    return cur

                if st == "if_statement":
                    has_branches = True
                    cond = stmt.child_by_field_name("condition")
                    cond_txt = compact_text(cond, src_bytes, 56) if cond else "if"
                    cid = _add_node("condition", _truncate(f"if {cond_txt}?"), ls, ls, snippet)
                    if not cid:
                        return tails
                    _connect_all(tails, cid)

                    out_tails: list[tuple[str, str, str]] = []
                    cons = stmt.child_by_field_name("consequence")
                    if cons is not None:
                        out_tails.extend(_walk_stmt(cons, [(cid, "branch_true", "True")], depth + 1))
                    else:
                        out_tails.append((cid, "branch_true", "True"))

                    alt = stmt.child_by_field_name("alternative")
                    if alt is not None:
                        alt_body = alt
                        if alt.type == "else_clause":
                            named = [c for c in alt.named_children]
                            alt_body = named[0] if named else None
                        if alt_body is not None:
                            out_tails.extend(_walk_stmt(alt_body, [(cid, "branch_false", "False")], depth + 1))
                        else:
                            out_tails.append((cid, "branch_false", "False"))
                    else:
                        out_tails.append((cid, "branch_false", "False"))
                    return out_tails

                if st in ("for_statement", "for_in_statement", "while_statement", "do_statement"):
                    has_loops = True
                    header = snippet.split("{")[0].strip()
                    lid = _add_node("loop", _truncate(header), ls, ls, snippet)
                    if not lid:
                        return tails
                    _connect_all(tails, lid)
                    body = stmt.child_by_field_name("body")
                    if body is not None:
                        body_tails = _walk_stmt(body, [(lid, "loop", "loop")], depth + 1)
                        _connect_all(body_tails, lid)
                    return [(lid, "branch_false", "exit")]

                if st == "switch_statement":
                    has_branches = True
                    val = stmt.child_by_field_name("value")
                    cond_txt = compact_text(val, src_bytes, 56) if val else "switch"
                    sid = _add_node("condition", _truncate(f"switch {cond_txt}?"), ls, ls, snippet)
                    if not sid:
                        return tails
                    _connect_all(tails, sid)
                    body = stmt.child_by_field_name("body")
                    out_tails = []
                    if body is not None:
                        for case_node in body.named_children:
                            if case_node.type in ("switch_case", "switch_default"):
                                case_tails = [(sid, "branch_true", "case")]
                                for cstmt in case_node.named_children:
                                    if cstmt.type not in ("break_statement",):
                                        case_tails = _walk_stmt(cstmt, case_tails, depth + 1)
                                out_tails.extend(case_tails)
                    return out_tails or [(sid, "branch_false", "default")]

                if st == "try_statement":
                    has_exceptions = True
                    tid = _add_node("try", "try", ls, ls, snippet)
                    if not tid:
                        return tails
                    _connect_all(tails, tid)
                    body = stmt.child_by_field_name("body")
                    try_tails = _walk_stmt(body, [(tid, "sequential", "")], depth + 1) if body else [(tid, "sequential", "")]
                    out_tails = list(try_tails)

                    handler = stmt.child_by_field_name("handler")
                    if handler is not None:
                        hls, _ = line_span(handler)
                        param = handler.child_by_field_name("parameter")
                        clbl = f"catch ({compact_text(param, src_bytes, 40)})" if param else "catch"
                        hid = _add_node("exception", _truncate(clbl), hls, hls, compact_text(handler, src_bytes, MAX_SNIPPET_CHARS))
                        if hid:
                            _connect_all([(tid, "exception", "EXCEPT")], hid)
                            hbody = handler.child_by_field_name("body")
                            htails = _walk_stmt(hbody, [(hid, "sequential", "")], depth + 1) if hbody else [(hid, "sequential", "")]
                            out_tails.extend(htails)

                    finalizer = stmt.child_by_field_name("finalizer")
                    if finalizer is not None:
                        fbody = finalizer.child_by_field_name("body") or finalizer
                        out_tails = _walk_stmt(fbody, out_tails, depth + 1)
                    return out_tails

                if st == "throw_statement":
                    has_exceptions = True
                    thid = _add_node("exception", _truncate(snippet.rstrip(";")), ls, le, snippet)
                    if thid:
                        _connect_all(tails, thid)
                        deferred_returns.append((thid, "exception", "THROW"))
                    return []

                if st == "return_statement":
                    rid = _add_node("return", _truncate(snippet.rstrip(";")), ls, le, snippet)
                    if rid:
                        _connect_all(tails, rid)
                        deferred_returns.append((rid, "return", ""))
                    return []

                if st in ("expression_statement", "lexical_declaration", "variable_declaration"):
                    call_node = _contains_call(stmt)
                    if call_node is not None:
                        calls_count += 1
                        fn_expr = call_node.child_by_field_name("function")
                        cname = compact_text(fn_expr, src_bytes, 56) if fn_expr else snippet
                        fid = _add_node("function_call", _truncate(f"{cname}()"), ls, le, snippet)
                        if fid:
                            _connect_all(tails, fid)
                            return [(fid, "sequential", "")]
                return tails

            tails: list[tuple[str, str, str]] = [(start_id, "sequential", "")] if start_id else []
            if body_node is not None:
                if body_node.type == "statement_block":
                    for ch in body_node.named_children:
                        tails = _walk_stmt(ch, tails, 0)
                        if not tails:
                            break
                else:
                    # Concise arrow function expression body
                    call_node = _contains_call(body_node)
                    bls, ble = line_span(body_node)
                    bsnip = compact_text(body_node, src_bytes, MAX_SNIPPET_CHARS)
                    if call_node is not None:
                        calls_count += 1
                    rid = _add_node("return", _truncate(f"return {bsnip}"), bls, ble, bsnip)
                    if rid:
                        _connect_all(tails, rid)
                        deferred_returns.append((rid, "return", ""))
                    tails = []

            nodes.append({
                "id": end_id,
                "type": "end",
                "label": "END",
                "file": rel_path,
                "line_start": end_line,
                "line_end": end_line,
                "function": fqn,
                "module": module_path,
                "is_cross_module": False,
                "is_external": False,
                "abstraction_level": "high",
                "depth": 0,
                "inputs": [],
                "outputs": [],
                "metadata": {},
            })
            _connect_all(tails, end_id)
            _connect_all(deferred_returns, end_id)

            workflows.append({
                "id": wf_id,
                "name": display_name,
                "entry_point": name,
                "entry_kind": "main_entry" if ("index" in rel_path or "main" in rel_path or name == "App") else "public_operation",
                "file": rel_path,
                "line_start": start_line,
                "line_end": end_line,
                "language": "JavaScript/TypeScript",
                "module": module_path,
                "confidence": "approximate",
                "node_count": len(nodes),
                "edge_count": len(edges),
                "functions_involved": 1,
                "calls_count": calls_count,
                "has_branches": has_branches,
                "has_loops": has_loops,
                "has_exceptions": has_exceptions,
                "truncated": truncated,
                "description": f"Structural workflow for {display_name} in {rel_path}",
                "nodes": nodes,
                "edges": edges,
                "data_flows": [],
                "involved_functions": [{
                    "fqn": fqn,
                    "name": display_name,
                    "file": rel_path,
                    "line_start": start_line,
                    "line_end": end_line,
                    "module": module_path,
                }],
                "analysis_note": ANALYSIS_NOTE,
            })
    return workflows


def _build_java_workflows(table: _RepoSymbolTable, start_index: int = 1) -> list[dict[str, Any]]:
    """Generate execution workflows for Java entry points, Spring endpoints, and orchestrators."""
    if not table._java_files:
        return []

    parsed_files = []
    java_methods: dict[str, tuple[dict[str, Any], dict[str, Any]]] = {}
    by_raw_name: dict[str, list[str]] = {}

    for rel_path in table._java_files[:MAX_FILES_ANALYZED]:
        parsed = parse_java_source(table.sources.get(rel_path, ""), rel_path)
        if parsed.get("parse_error"):
            table.diagnostics.append({"file": rel_path, "error": parsed["parse_error"]})
            continue
        parsed_files.append(parsed)
        for cls in parsed.get("classes", []):
            for m in cls.get("methods", []):
                java_methods[m["fqn"]] = (parsed, m)
                raw = m.get("raw_name") or m["name"]
                by_raw_name.setdefault(raw, []).append(m["fqn"])

    _java_api_decs = {
        "GetMapping", "PostMapping", "PutMapping", "DeleteMapping",
        "PatchMapping", "RequestMapping", "GET", "POST", "PUT", "DELETE",
    }

    candidates: list[tuple[int, str, dict[str, Any], dict[str, Any]]] = []
    for f_info, m in java_methods.values():
        decs = set(m.get("decorators", []))
        steps = m.get("control_flow", [])
        is_api = bool(decs.intersection(_java_api_decs))
        is_main = (
            (m.get("raw_name") == "main")
            and "static" in m.get("modifiers", [])
            and m.get("returns") == "void"
        )
        if is_api:
            score, kind = 120, "api_endpoint"
        elif is_main:
            score, kind = 110, "main_entry"
        elif len(steps) >= 2 or len(m.get("calls", [])) >= 2:
            score, kind = 60 + min(25, len(steps) * 4), "orchestrator"
        else:
            continue
        candidates.append((score, kind, f_info, m))

    if not candidates:
        for f_info, m in java_methods.values():
            if m.get("control_flow") or m.get("calls"):
                candidates.append((30, "public_operation", f_info, m))

    candidates.sort(key=lambda item: (-item[0], item[2]["file"], item[3]["line"]))
    workflows: list[dict[str, Any]] = []

    for offset, (_score, kind, f_info, m) in enumerate(candidates[:MAX_WORKFLOWS]):
        wf_id = f"wf_{start_index + offset:02d}"
        file_path = f_info["file"]
        module_path = f_info["module"]
        entry_label = f"{m.get('class_name', '')}.{m['name']}".lstrip(".")

        nodes: list[dict[str, Any]] = [{
            "id": f"{wf_id}_n1",
            "type": "start",
            "label": "START",
            "file": file_path,
            "line_start": m["line"],
            "line_end": m["line"],
            "function": m["fqn"],
            "module": module_path,
            "is_cross_module": False,
            "is_external": False,
            "abstraction_level": "high",
            "depth": 0,
            "inputs": [],
            "outputs": list(m.get("params", [])),
            "metadata": {"explanation": f"Java entry at {entry_label}"},
        }, {
            "id": f"{wf_id}_n2",
            "type": "function_call",
            "label": f"{entry_label}({', '.join(m.get('params', [])[:3])})",
            "file": file_path,
            "line_start": m["line"],
            "line_end": m["end_line"],
            "function": m["fqn"],
            "module": module_path,
            "is_cross_module": False,
            "is_external": False,
            "abstraction_level": "high",
            "depth": 0,
            "inputs": list(m.get("params", [])),
            "outputs": [],
            "metadata": {"callee_fqn": m["fqn"], "is_entry": True, "decorators": m.get("decorators", [])},
        }]
        edges: list[dict[str, Any]] = [{
            "id": f"{wf_id}_e1",
            "source": f"{wf_id}_n1",
            "target": f"{wf_id}_n2",
            "type": "sequential",
            "label": "",
        }]

        prev_id = f"{wf_id}_n2"
        seq = 2
        has_branches = False
        has_loops = False
        has_exceptions = False
        calls_count = 0
        involved = {
            m["fqn"]: {
                "fqn": m["fqn"],
                "name": entry_label,
                "file": file_path,
                "line_start": m["line"],
                "line_end": m["end_line"],
                "module": module_path,
            }
        }

        for step in m.get("control_flow", [])[:60]:
            seq += 1
            nid = f"{wf_id}_n{seq}"
            stype = step["type"]
            if stype == "condition":
                has_branches = True
            elif stype == "loop":
                has_loops = True
            elif stype == "exception":
                has_exceptions = True
            elif stype == "function_call":
                calls_count += 1

            callee_fqn = None
            callee_file = None
            callee_line = None
            is_cross = False
            if stype == "function_call":
                cname = step.get("call_name", "")
                cands = by_raw_name.get(cname, [])
                if len(cands) == 1:
                    callee_fqn = cands[0]
                    cf_info, cm = java_methods[callee_fqn]
                    callee_file = cf_info["file"]
                    callee_line = cm["line"]
                    is_cross = callee_file != file_path
                    involved[callee_fqn] = {
                        "fqn": callee_fqn,
                        "name": f"{cm.get('class_name', '')}.{cm['name']}".lstrip("."),
                        "file": callee_file,
                        "line_start": callee_line,
                        "line_end": cm["end_line"],
                        "module": cf_info["module"],
                    }

            nodes.append({
                "id": nid,
                "type": stype,
                "label": _truncate(step["label"]),
                "file": file_path,
                "line_start": step["line"],
                "line_end": step["line"],
                "function": m["fqn"],
                "module": module_path,
                "is_cross_module": is_cross,
                "is_external": stype == "function_call" and callee_fqn is None,
                "abstraction_level": "high" if stype in {"function_call", "return", "exception"} else "detail",
                "depth": 1,
                "inputs": [],
                "outputs": [],
                "metadata": {
                    "callee_fqn": callee_fqn,
                    "callee_file": callee_file,
                    "callee_line": callee_line,
                    "code_snippet": table.get_snippet(file_path, step["line"], step["line"]),
                },
            })
            etype = (
                "exception" if stype == "exception"
                else "return" if stype == "return"
                else "function_call" if stype == "function_call"
                else "sequential"
            )
            edges.append({
                "id": f"{wf_id}_e{len(edges) + 1}",
                "source": prev_id,
                "target": nid,
                "type": etype,
                "label": "EXCEPT" if stype == "exception" else "RETURN" if stype == "return" else "",
            })
            prev_id = nid

        end_id = f"{wf_id}_end"
        nodes.append({
            "id": end_id,
            "type": "end",
            "label": "END",
            "file": file_path,
            "line_start": m["end_line"],
            "line_end": m["end_line"],
            "function": m["fqn"],
            "module": module_path,
            "is_cross_module": False,
            "is_external": False,
            "abstraction_level": "high",
            "depth": 0,
            "inputs": [],
            "outputs": [],
            "metadata": {"returns": m.get("returns")},
        })
        edges.append({
            "id": f"{wf_id}_e{len(edges) + 1}",
            "source": prev_id,
            "target": end_id,
            "type": "sequential",
            "label": "",
        })

        workflows.append({
            "id": wf_id,
            "name": entry_label,
            "entry_point": m["name"],
            "entry_kind": kind,
            "file": file_path,
            "line_start": m["line"],
            "line_end": m["end_line"],
            "language": "Java",
            "module": module_path,
            "node_count": len(nodes),
            "edge_count": len(edges),
            "functions_involved": len(involved),
            "calls_count": calls_count,
            "has_branches": has_branches,
            "has_loops": has_loops,
            "has_exceptions": has_exceptions,
            "truncated": False,
            "description": f"Java execution workflow for {entry_label} in {PurePosixPath(file_path).name}",
            "nodes": nodes,
            "edges": edges,
            "data_flows": [],
            "involved_functions": list(involved.values()),
            "analysis_note": ANALYSIS_NOTE,
        })
    return workflows


def _build_c_cpp_workflows(table: _RepoSymbolTable, start_index: int = 1) -> list[dict[str, Any]]:
    """Generate statically inferred execution workflows for C and C++ functions/methods."""
    targets: list[tuple[str, str]] = [
        *((p, "C") for p in table._c_files),
        *((p, "C++") for p in table._cpp_files),
    ]
    if not targets:
        return []

    fn_map: dict[str, tuple[dict[str, Any], dict[str, Any], str]] = {}
    by_raw_name: dict[str, list[str]] = {}

    for rel_path, lang in targets[:MAX_FILES_ANALYZED]:
        src = table.sources.get(rel_path, "")
        parsed = parse_cpp_source(src, rel_path) if lang == "C++" else parse_c_source(src, rel_path)
        if parsed.get("parse_error"):
            table.diagnostics.append({"file": rel_path, "error": parsed["parse_error"]})
        for fn in parsed.get("functions", []):
            if fn.get("is_declaration"):
                continue
            fn_map[fn["fqn"]] = (parsed, fn, lang)
            raw = fn.get("raw_name") or fn["name"].split("(", 1)[0]
            by_raw_name.setdefault(raw, []).append(fn["fqn"])

    candidates: list[tuple[int, str, dict[str, Any], dict[str, Any], str]] = []
    for f_info, fn, lang in fn_map.values():
        steps = fn.get("control_flow", [])
        raw_name = fn.get("raw_name") or fn["name"].split("(", 1)[0]
        if raw_name == "main":
            score, kind = 120, "main_entry"
        elif len(steps) >= 2 or len(fn.get("calls", [])) >= 2:
            score, kind = 60 + min(25, len(steps) * 4), "orchestrator"
        elif steps or fn.get("calls"):
            score, kind = 35, "public_operation"
        else:
            continue
        candidates.append((score, kind, f_info, fn, lang))

    candidates.sort(key=lambda item: (-item[0], item[2]["file"], item[3]["line"]))
    workflows: list[dict[str, Any]] = []

    for offset, (_score, kind, f_info, fn, lang) in enumerate(candidates[:MAX_WORKFLOWS]):
        wf_id = f"wf_{start_index + offset:02d}"
        file_path = f_info["file"]
        module_path = f_info["module"]
        entry_label = fn["name"]
        if fn.get("class_name") and "::" not in entry_label:
            entry_label = f"{fn['class_name']}::{entry_label}"

        nodes: list[dict[str, Any]] = [
            {
                "id": f"{wf_id}_n1",
                "type": "start",
                "label": "START",
                "file": file_path,
                "line_start": fn["line"],
                "line_end": fn["line"],
                "function": fn["fqn"],
                "module": module_path,
                "is_cross_module": False,
                "is_external": False,
                "abstraction_level": "high",
                "depth": 0,
                "inputs": [],
                "outputs": list(fn.get("params", [])),
                "metadata": {"explanation": f"{lang} entry at {entry_label}"},
            },
            {
                "id": f"{wf_id}_n2",
                "type": "function_call",
                "label": f"{entry_label}({', '.join(fn.get('params', [])[:3])})",
                "file": file_path,
                "line_start": fn["line"],
                "line_end": fn["end_line"],
                "function": fn["fqn"],
                "module": module_path,
                "is_cross_module": False,
                "is_external": False,
                "abstraction_level": "high",
                "depth": 0,
                "inputs": list(fn.get("params", [])),
                "outputs": [],
                "metadata": {"callee_fqn": fn["fqn"], "is_entry": True},
            },
        ]
        edges: list[dict[str, Any]] = [
            {
                "id": f"{wf_id}_e1",
                "source": f"{wf_id}_n1",
                "target": f"{wf_id}_n2",
                "type": "sequential",
                "label": "",
            }
        ]

        prev_id = f"{wf_id}_n2"
        seq = 2
        has_branches = False
        has_loops = False
        has_exceptions = False
        calls_count = 0
        involved = {
            fn["fqn"]: {
                "fqn": fn["fqn"],
                "name": entry_label,
                "file": file_path,
                "line_start": fn["line"],
                "line_end": fn["end_line"],
                "module": module_path,
            }
        }

        for step in fn.get("control_flow", [])[:60]:
            seq += 1
            nid = f"{wf_id}_n{seq}"
            stype = step["type"]
            if stype == "condition":
                has_branches = True
            elif stype == "loop":
                has_loops = True
            elif stype == "exception":
                has_exceptions = True
            elif stype == "function_call":
                calls_count += 1

            callee_fqn = None
            callee_file = None
            callee_line = None
            is_cross = False
            if stype == "function_call":
                cname = step.get("call_name", "")
                cands = by_raw_name.get(cname, [])
                if len(cands) == 1:
                    callee_fqn = cands[0]
                    cf_info, cfn, _clang = fn_map[callee_fqn]
                    callee_file = cf_info["file"]
                    callee_line = cfn["line"]
                    is_cross = callee_file != file_path
                    involved[callee_fqn] = {
                        "fqn": callee_fqn,
                        "name": cfn["name"],
                        "file": callee_file,
                        "line_start": callee_line,
                        "line_end": cfn["end_line"],
                        "module": cf_info["module"],
                    }

            nodes.append({
                "id": nid,
                "type": stype,
                "label": _truncate(step["label"]),
                "file": file_path,
                "line_start": step["line"],
                "line_end": step["line"],
                "function": fn["fqn"],
                "module": module_path,
                "is_cross_module": is_cross,
                "is_external": stype == "function_call" and callee_fqn is None,
                "abstraction_level": "high" if stype in {"function_call", "return", "exception"} else "detail",
                "depth": 1,
                "inputs": [],
                "outputs": [],
                "metadata": {
                    "callee_fqn": callee_fqn,
                    "callee_file": callee_file,
                    "callee_line": callee_line,
                    "code_snippet": table.get_snippet(file_path, step["line"], step["line"]),
                },
            })
            etype = (
                "exception" if stype == "exception"
                else "return" if stype == "return"
                else "function_call" if stype == "function_call"
                else "sequential"
            )
            edges.append({
                "id": f"{wf_id}_e{len(edges) + 1}",
                "source": prev_id,
                "target": nid,
                "type": etype,
                "label": "EXCEPT" if stype == "exception" else "RETURN" if stype == "return" else "",
            })
            prev_id = nid

        end_id = f"{wf_id}_end"
        nodes.append({
            "id": end_id,
            "type": "end",
            "label": "END",
            "file": file_path,
            "line_start": fn["end_line"],
            "line_end": fn["end_line"],
            "function": fn["fqn"],
            "module": module_path,
            "is_cross_module": False,
            "is_external": False,
            "abstraction_level": "high",
            "depth": 0,
            "inputs": [],
            "outputs": [],
            "metadata": {"returns": fn.get("returns")},
        })
        edges.append({
            "id": f"{wf_id}_e{len(edges) + 1}",
            "source": prev_id,
            "target": end_id,
            "type": "sequential",
            "label": "",
        })

        workflows.append({
            "id": wf_id,
            "name": entry_label,
            "entry_point": fn["name"],
            "entry_kind": kind,
            "file": file_path,
            "line_start": fn["line"],
            "line_end": fn["end_line"],
            "language": lang,
            "module": module_path,
            "node_count": len(nodes),
            "edge_count": len(edges),
            "functions_involved": len(involved),
            "calls_count": calls_count,
            "has_branches": has_branches,
            "has_loops": has_loops,
            "has_exceptions": has_exceptions,
            "truncated": False,
            "description": f"{lang} static control-flow workflow for {entry_label} in {PurePosixPath(file_path).name}",
            "nodes": nodes,
            "edges": edges,
            "data_flows": [],
            "involved_functions": list(involved.values()),
            "analysis_note": ANALYSIS_NOTE,
        })
    return workflows


def _build_ts_lang_workflows(
    table: _RepoSymbolTable,
    start_index: int = 1,
) -> list[dict[str, Any]]:
    """Build static control-flow workflows for Go, Rust, and C# files."""
    fn_defs: list[tuple[str, str, dict[str, Any]]] = []  # (rel_path, language, fn_dict)
    by_name: dict[str, list[tuple[str, str, dict[str, Any]]]] = {}
    module_by_file: dict[str, str] = {}

    sources_to_parse: list[tuple[str, str, Any]] = [
        *((p, "Go", parse_go_source) for p in sorted(table._go_files)),
        *((p, "Rust", parse_rust_source) for p in sorted(table._rust_files)),
        *((p, "C#", parse_csharp_source) for p in sorted(table._csharp_files)),
    ]

    for rel_path, lang, parse_fn in sources_to_parse:
        if len(fn_defs) >= MAX_FILES_ANALYZED:
            break
        src = table.sources.get(rel_path, "")
        parsed = parse_fn(src, rel_path)
        module_by_file[rel_path] = parsed.get("module") or rel_path
        if parsed.get("parse_error"):
            table.diagnostics.append({"file": rel_path, "error": parsed["parse_error"]})
        for fn in parsed.get("functions", []):
            if fn.get("is_declaration") or fn.get("is_macro"):
                continue
            item = (rel_path, lang, fn)
            fn_defs.append(item)
            by_name.setdefault(fn["name"], []).append(item)

    if not fn_defs:
        return []

    def _entry_kind(lang: str, fn: dict[str, Any]) -> str | None:
        name = fn.get("name", "")
        decs = " ".join(fn.get("decorators") or []).lower()
        if name.lower() == "main":
            return "main_entry"
        if lang == "C#" and any(k in decs for k in ("httpget", "httppost", "httpput", "httpdelete", "route(")):
            return "api_endpoint"
        if lang == "Rust" and fn.get("is_test"):
            return "test_entry"
        if name.lower() in _ENTRY_NAMES:
            return "entry_function"
        return None

    entries = [
        (rel_path, lang, fn, kind)
        for rel_path, lang, fn in fn_defs
        if (kind := _entry_kind(lang, fn)) is not None
    ]
    if not entries:
        # Fallback: pick top functions with control flow or calls
        ranked = sorted(
            fn_defs,
            key=lambda it: (len(it[2].get("calls") or []) + len(it[2].get("control_flow") or [])),
            reverse=True,
        )
        entries = [(p, lg, fn, "function") for p, lg, fn in ranked[:12]]

    workflows: list[dict[str, Any]] = []
    wf_idx = start_index

    for rel_path, lang, fn, kind in entries:
        if len(workflows) >= MAX_WORKFLOWS:
            break
        wf_id = f"wf_{wf_idx:02d}"
        wf_idx += 1
        nodes: list[dict[str, Any]] = []
        edges: list[dict[str, Any]] = []
        involved: dict[str, dict[str, Any]] = {}
        has_branches = False
        has_loops = False
        has_exceptions = False
        calls_count = 0
        truncated = False
        edge_seq = 0
        node_seq = 0

        def next_nid() -> str:
            nonlocal node_seq
            node_seq += 1
            return f"{wf_id}_n{node_seq}"

        def next_eid() -> str:
            nonlocal edge_seq
            edge_seq += 1
            return f"{wf_id}_e{edge_seq}"

        def add_node(
            ntype: str,
            label: str,
            fpath: str,
            line_start: int,
            line_end: int,
            fqn: str,
            depth: int,
            *,
            is_external: bool = False,
            is_cross_module: bool = False,
        ) -> str | None:
            nonlocal truncated
            if len(nodes) >= MAX_NODES_PER_WORKFLOW:
                truncated = True
                return None
            nid = next_nid()
            nodes.append({
                "id": nid,
                "type": ntype,
                "label": _truncate(label),
                "file": fpath,
                "line_start": line_start,
                "line_end": line_end,
                "function": fqn,
                "module": module_by_file.get(fpath, fpath),
                "is_cross_module": is_cross_module,
                "is_external": is_external,
                "abstraction_level": "high" if depth == 0 else "detail",
                "depth": depth,
                "inputs": [],
                "outputs": [],
                "metadata": {
                    "code_snippet": table.get_snippet(fpath, line_start, min(line_end, line_start + 3))
                    if not is_external
                    else "",
                },
            })
            return nid

        def add_edge(src: str | None, dst: str | None, etype: str, label: str = "") -> None:
            nonlocal truncated
            if not src or not dst or src == dst:
                return
            if len(edges) >= MAX_EDGES_PER_WORKFLOW:
                truncated = True
                return
            edges.append({
                "id": next_eid(),
                "source": src,
                "target": dst,
                "type": etype,
                "label": label,
            })

        visited_fqns: set[str] = set()

        def expand(fpath: str, fdict: dict[str, Any], prev_id: str | None, depth: int) -> str | None:
            nonlocal has_branches, has_loops, has_exceptions, calls_count
            fqn = fdict["fqn"]
            involved[fqn] = {
                "fqn": fqn,
                "name": fdict["name"],
                "file": fpath,
                "line_start": fdict["line"],
                "line_end": fdict["end_line"],
            }
            if depth == 0:
                entry_id = add_node(
                    "start",
                    f"{fdict['name']}({', '.join(fdict.get('params', [])[:4])})",
                    fpath,
                    fdict["line"],
                    fdict["end_line"],
                    fqn,
                    depth,
                )
                prev_id = entry_id

            steps = list(fdict.get("control_flow") or [])
            if not steps and fdict.get("calls"):
                for cname in fdict["calls"][:12]:
                    steps.append({"type": "function_call", "label": f"{cname}()", "call_name": cname, "line": fdict["line"]})

            for step in steps[:MAX_NODES_PER_WORKFLOW]:
                stype = step.get("type", "step")
                sline = step.get("line") or fdict["line"]
                if stype == "condition":
                    has_branches = True
                elif stype == "loop":
                    has_loops = True
                elif stype == "exception":
                    has_exceptions = True
                elif stype == "function_call":
                    calls_count += 1

                nid = add_node(stype, step.get("label") or stype, fpath, sline, sline, fqn, depth)
                if nid is None:
                    break
                add_edge(prev_id, nid, "sequential")
                prev_id = nid

                if stype == "function_call" and depth < 1:
                    cname = step.get("call_name")
                    if cname and cname in by_name:
                        tfpath, _tlang, tdict = by_name[cname][0]
                        if tdict["fqn"] not in visited_fqns:
                            visited_fqns.add(tdict["fqn"])
                            call_nid = add_node(
                                "function_call",
                                f"{tdict['name']}()",
                                tfpath,
                                tdict["line"],
                                tdict["end_line"],
                                tdict["fqn"],
                                depth + 1,
                                is_cross_module=(tfpath != fpath),
                            )
                            if call_nid:
                                add_edge(nid, call_nid, "function_call")
                                expand(tfpath, tdict, call_nid, depth + 1)
            return prev_id

        visited_fqns.add(fn["fqn"])
        last_id = expand(rel_path, fn, None, 0)
        if last_id is not None and not truncated:
            end_id = add_node(
                "end",
                f"End {fn['name']}",
                rel_path,
                fn["end_line"],
                fn["end_line"],
                fn["fqn"],
                0,
            )
            if end_id:
                add_edge(last_id, end_id, "sequential")

        display_name = fn["name"]
        if fn.get("parent_class"):
            display_name = f"{fn['parent_class']}.{fn['name']}"

        workflows.append({
            "id": wf_id,
            "name": display_name,
            "entry_point": fn["name"],
            "entry_kind": kind,
            "file": rel_path,
            "line_start": fn["line"],
            "line_end": fn["end_line"],
            "language": lang,
            "module": module_by_file.get(rel_path, rel_path),
            "node_count": len(nodes),
            "edge_count": len(edges),
            "functions_involved": len(involved),
            "calls_count": calls_count,
            "has_branches": has_branches,
            "has_loops": has_loops,
            "has_exceptions": has_exceptions,
            "truncated": truncated,
            "description": f"Execution flow starting at {display_name} in {PurePosixPath(rel_path).name}",
            "nodes": nodes,
            "edges": edges,
            "data_flows": [],
            "involved_functions": list(involved.values()),
            "analysis_note": ANALYSIS_NOTE,
        })

    return workflows


def _build_fortran_workflows(
    table: Any,
    start_index: int = 1,
) -> list[dict[str, Any]]:
    """Build approximate static workflows for Fortran PROGRAM, SUBROUTINE, and FUNCTION units."""
    fn_defs: list[tuple[str, dict[str, Any]]] = []
    by_name: dict[str, list[tuple[str, dict[str, Any]]]] = {}
    module_by_file: dict[str, str] = {}

    for rel_path in sorted(table._fortran_files):
        if len(fn_defs) >= MAX_FILES_ANALYZED:
            break
        src = table.sources.get(rel_path, "")
        parsed = parse_fortran_source(src, rel_path)
        module_by_file[rel_path] = parsed.get("module") or rel_path
        if parsed.get("parse_error"):
            table.diagnostics.append({"file": rel_path, "error": parsed["parse_error"]})
        seen_program_keys: set[tuple[str, str]] = set()
        for cls in parsed.get("classes", []):
            if cls.get("kind") == "program":
                pkey = (rel_path, cls["name"].upper())
                seen_program_keys.add(pkey)
                if cls.get("calls") or cls.get("control_flow"):
                    prog_item = (rel_path, {
                        "name": cls["name"],
                        "fqn": cls["fqn"],
                        "line": cls["line"],
                        "end_line": cls["end_line"],
                        "params": [],
                        "calls": cls.get("calls") or [],
                        "control_flow": cls.get("control_flow") or [],
                        "kind": "program",
                    })
                    fn_defs.append(prog_item)
                    by_name.setdefault(cls["name"].upper(), []).append(prog_item)
        for fn in parsed.get("functions", []):
            if fn.get("kind") == "program" and (rel_path, fn["name"].upper()) in seen_program_keys:
                continue
            item = (rel_path, fn)
            fn_defs.append(item)
            by_name.setdefault(fn["name"].upper(), []).append(item)

    if not fn_defs:
        return []

    entries = [
        (p, fn, "main_entry")
        for p, fn in fn_defs
        if fn.get("kind") == "program"
    ]
    if not entries:
        ranked = sorted(
            fn_defs,
            key=lambda it: (len(it[1].get("calls") or []) + len(it[1].get("control_flow") or [])),
            reverse=True,
        )
        entries = [(p, fn, "function") for p, fn in ranked[:12]]

    workflows: list[dict[str, Any]] = []
    wf_idx = start_index

    for rel_path, fn, kind in entries:
        if len(workflows) >= MAX_WORKFLOWS:
            break
        wf_id = f"wf_{wf_idx:02d}"
        wf_idx += 1
        nodes: list[dict[str, Any]] = []
        edges: list[dict[str, Any]] = []
        involved: dict[str, dict[str, Any]] = {}
        has_branches = False
        has_loops = False
        calls_count = 0
        truncated = False
        node_seq = 0
        edge_seq = 0

        def next_nid() -> str:
            nonlocal node_seq
            node_seq += 1
            return f"{wf_id}_n{node_seq}"

        def next_eid() -> str:
            nonlocal edge_seq
            edge_seq += 1
            return f"{wf_id}_e{edge_seq}"

        def add_node(
            ntype: str,
            label: str,
            fpath: str,
            line_start: int,
            line_end: int,
            fqn: str,
            depth: int,
            *,
            is_cross_module: bool = False,
        ) -> str | None:
            nonlocal truncated
            if len(nodes) >= MAX_NODES_PER_WORKFLOW:
                truncated = True
                return None
            nid = next_nid()
            nodes.append({
                "id": nid,
                "type": ntype,
                "label": _truncate(label),
                "file": fpath,
                "line_start": line_start,
                "line_end": line_end,
                "function": fqn,
                "module": module_by_file.get(fpath, fpath),
                "is_cross_module": is_cross_module,
                "is_external": False,
                "abstraction_level": "high" if depth == 0 else "detail",
                "depth": depth,
                "inputs": [],
                "outputs": [],
                "metadata": {
                    "code_snippet": table.get_snippet(fpath, line_start, min(line_end, line_start + 3)),
                    "confidence": "approximate",
                },
            })
            return nid

        def add_edge(src: str | None, dst: str | None, etype: str) -> None:
            nonlocal truncated
            if not src or not dst or src == dst:
                return
            if len(edges) >= MAX_EDGES_PER_WORKFLOW:
                truncated = True
                return
            edges.append({
                "id": next_eid(),
                "source": src,
                "target": dst,
                "type": etype,
                "label": "",
            })

        visited_fqns: set[str] = set()

        def expand(fpath: str, fdict: dict[str, Any], prev_id: str | None, depth: int) -> str | None:
            nonlocal has_branches, has_loops, calls_count
            fqn = fdict["fqn"]
            involved[fqn] = {
                "fqn": fqn,
                "name": fdict["name"],
                "file": fpath,
                "line_start": fdict["line"],
                "line_end": fdict["end_line"],
            }
            if depth == 0:
                prev_id = add_node(
                    "start",
                    f"{fdict['name']}({', '.join(fdict.get('params', [])[:4])})",
                    fpath,
                    fdict["line"],
                    fdict["end_line"],
                    fqn,
                    depth,
                )

            steps = list(fdict.get("control_flow") or [])
            if not steps and fdict.get("calls"):
                for cname in fdict["calls"][:12]:
                    steps.append({"type": "function_call", "label": f"CALL {cname}", "call_name": cname, "line": fdict["line"]})

            for step in steps[:MAX_NODES_PER_WORKFLOW]:
                stype = step.get("type", "step")
                sline = step.get("line") or fdict["line"]
                if stype == "condition":
                    has_branches = True
                elif stype == "loop":
                    has_loops = True
                elif stype == "function_call":
                    calls_count += 1

                nid = add_node(stype, step.get("label") or stype, fpath, sline, sline, fqn, depth)
                if nid is None:
                    break
                add_edge(prev_id, nid, "sequential")
                prev_id = nid

                if stype == "function_call" and depth < 1:
                    cname = (step.get("call_name") or "").upper()
                    if cname and cname in by_name:
                        tfpath, tdict = by_name[cname][0]
                        if tdict["fqn"] not in visited_fqns:
                            visited_fqns.add(tdict["fqn"])
                            call_nid = add_node(
                                "function_call",
                                f"{tdict['name']}()",
                                tfpath,
                                tdict["line"],
                                tdict["end_line"],
                                tdict["fqn"],
                                depth + 1,
                                is_cross_module=(tfpath != fpath),
                            )
                            if call_nid:
                                add_edge(nid, call_nid, "function_call")
                                expand(tfpath, tdict, call_nid, depth + 1)
            return prev_id

        visited_fqns.add(fn["fqn"])
        last_id = expand(rel_path, fn, None, 0)
        if last_id is not None and not truncated:
            end_id = add_node(
                "end",
                f"End {fn['name']}",
                rel_path,
                fn["end_line"],
                fn["end_line"],
                fn["fqn"],
                0,
            )
            if end_id:
                add_edge(last_id, end_id, "sequential")

        workflows.append({
            "id": wf_id,
            "name": fn["name"],
            "entry_point": fn["name"],
            "entry_kind": kind,
            "file": rel_path,
            "line_start": fn["line"],
            "line_end": fn["end_line"],
            "language": "FORTRAN",
            "module": module_by_file.get(rel_path, rel_path),
            "node_count": len(nodes),
            "edge_count": len(edges),
            "functions_involved": len(involved),
            "calls_count": calls_count,
            "has_branches": has_branches,
            "has_loops": has_loops,
            "has_exceptions": False,
            "truncated": truncated,
            "description": f"Approximate Fortran execution flow starting at {fn['name']} in {PurePosixPath(rel_path).name}",
            "nodes": nodes,
            "edges": edges,
            "data_flows": [],
            "involved_functions": list(involved.values()),
            "analysis_note": f"{ANALYSIS_NOTE} (Approximate lexical Fortran extraction.)",
        })

    return workflows


def analyze_workflows(
    sources: dict[str, str],
    analysis_result: AnalysisResult | None = None,
    *,
    parsed_repo: Any | None = None,
) -> dict[str, Any]:
    """Analyze repository sources and return a complete workflow bundle."""
    summary = analysis_result.summary if analysis_result else {}
    repo_name = summary.get("repo_name") or "Repository"

    if not sources:
        return {
            "repo_name": repo_name,
            "languages": list(summary.get("languages", [])),
            "workflows": [],
            "workflows_by_id": {},
            "node_lookup": {},
            "total_workflows": 0,
            "total_functions_involved": 0,
            "analysis_note": ANALYSIS_NOTE,
            "diagnostics": [{"file": "", "error": "Source files are unavailable for this session."}],
        }

    table = _RepoSymbolTable(sources, parsed_repo=parsed_repo)
    entries = _score_entry_points(table)

    workflows_detail: list[dict[str, Any]] = []
    involved_fn_fqns: set[str] = set()

    for idx, (_score, kind, fn) in enumerate(entries, start=1):
        wf_id = f"wf_{idx:02d}"
        builder = _WorkflowBuilder(wf_id, fn, table)
        built = builder.build()
        for inv in built["involved_functions"]:
            involved_fn_fqns.add(inv["fqn"])

        display_name = fn.name
        if fn.class_name:
            display_name = f"{fn.class_name}.{fn.name}"
        if fn.route_info:
            display_name = f"{fn.name} ({fn.route_info})"

        lang = "Python" if fn.file.endswith(".py") else "JavaScript/TypeScript"
        workflows_detail.append({
            "id": wf_id,
            "name": display_name,
            "entry_point": fn.name,
            "entry_kind": kind,
            "file": fn.file,
            "line_start": fn.line_start,
            "line_end": fn.line_end,
            "language": lang,
            "module": fn.module,
            "node_count": len(built["nodes"]),
            "edge_count": len(built["edges"]),
            "functions_involved": len(built["involved_functions"]),
            "calls_count": built["calls_count"],
            "has_branches": built["has_branches"],
            "has_loops": built["has_loops"],
            "has_exceptions": built["has_exceptions"],
            "truncated": built["truncated"],
            "description": fn.docstring or f"Execution flow starting at {fn.name} in {PurePosixPath(fn.file).name}",
            "nodes": built["nodes"],
            "edges": built["edges"],
            "data_flows": built["data_flows"],
            "involved_functions": built["involved_functions"],
            "analysis_note": ANALYSIS_NOTE,
        })

    if table._java_files:
        java_wfs = _build_java_workflows(table, start_index=len(workflows_detail) + 1)
        for wf in java_wfs:
            if len(workflows_detail) >= MAX_WORKFLOWS:
                break
            workflows_detail.append(wf)
            for inv in wf["involved_functions"]:
                involved_fn_fqns.add(inv["fqn"])

    if table._c_files or table._cpp_files:
        ccpp_wfs = _build_c_cpp_workflows(table, start_index=len(workflows_detail) + 1)
        for wf in ccpp_wfs:
            if len(workflows_detail) >= MAX_WORKFLOWS:
                break
            workflows_detail.append(wf)
            for inv in wf["involved_functions"]:
                involved_fn_fqns.add(inv["fqn"])

    if table._go_files or table._rust_files or table._csharp_files:
        ts_wfs = _build_ts_lang_workflows(table, start_index=len(workflows_detail) + 1)
        for wf in ts_wfs:
            if len(workflows_detail) >= MAX_WORKFLOWS:
                break
            workflows_detail.append(wf)
            for inv in wf["involved_functions"]:
                involved_fn_fqns.add(inv["fqn"])

    if table._fortran_files:
        fort_wfs = _build_fortran_workflows(table, start_index=len(workflows_detail) + 1)
        for wf in fort_wfs:
            if len(workflows_detail) >= MAX_WORKFLOWS:
                break
            workflows_detail.append(wf)
            for inv in wf["involved_functions"]:
                involved_fn_fqns.add(inv["fqn"])

    if table._cobol_files:
        table.diagnostics.append({
            "file": table._cobol_files[0],
            "error": "COBOL workflow analysis is not supported in this version.",
        })

    if table._js_files:
        js_wfs = _build_js_fallback_workflows(table, start_index=len(workflows_detail) + 1)
        for wf in js_wfs:
            if len(workflows_detail) >= MAX_WORKFLOWS:
                break
            workflows_detail.append(wf)
            for inv in wf["involved_functions"]:
                involved_fn_fqns.add(inv["fqn"])

    # Also build direct main block workflows if __main__ exists and calls things directly without a main()
    workflows_by_id: dict[str, dict[str, Any]] = {}
    node_lookup: dict[str, tuple[str, dict[str, Any]]] = {}
    summaries: list[dict[str, Any]] = []

    for wf in workflows_detail:
        workflows_by_id[wf["id"]] = wf
        for node in wf["nodes"]:
            node_lookup[node["id"]] = (wf["id"], node)
        summaries.append({
            key: wf[key]
            for key in (
                "id", "name", "entry_point", "entry_kind", "file",
                "line_start", "line_end", "language", "module",
                "node_count", "edge_count", "functions_involved",
                "calls_count", "has_branches", "has_loops",
                "has_exceptions", "truncated", "description",
            )
        })

    languages = sorted(table.languages or set(summary.get("languages", [])))

    return {
        "repo_name": repo_name,
        "languages": languages,
        "workflows": summaries,
        "workflows_by_id": workflows_by_id,
        "node_lookup": node_lookup,
        "total_workflows": len(summaries),
        "total_functions_involved": len(involved_fn_fqns),
        "analysis_note": ANALYSIS_NOTE,
        "diagnostics": table.diagnostics,
    }
