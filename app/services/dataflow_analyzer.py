"""Dedicated static Data Flow Analyzer using Python AST.

Tracks variable declarations, assignments, versioned reassignments (SSA-style),
mathematical/logical transformations, function parameters, call arguments,
return values, and inter-procedural data passed between functions, preserving
exact file paths and line/column coordinates.
"""

from __future__ import annotations

import ast
from typing import Any

from app.models.schemas import AnalysisResult
from app.services.dataflow_adapters import (
    detect_language_id,
    extract_non_python_dataflow,
)
from app.services.workflow_analyzer import (
    _RepoSymbolTable,
    _call_display_name,
    _safe_unparse,
)

MAX_FUNCTIONS_ANALYZED = 500
MAX_NODES_PER_VIEW = 180
MAX_EDGES_PER_VIEW = 400

_BINOP_SYMBOLS = {
    ast.Add: "+",
    ast.Sub: "-",
    ast.Mult: "×",
    ast.Div: "/",
    ast.FloorDiv: "//",
    ast.Mod: "%",
    ast.Pow: "**",
    ast.BitAnd: "&",
    ast.BitOr: "|",
    ast.BitXor: "^",
    ast.LShift: "<<",
    ast.RShift: ">>",
}


def _loc(node: ast.AST, fallback_line: int = 1) -> dict[str, int]:
    line_start = getattr(node, "lineno", None) or fallback_line
    line_end = getattr(node, "end_lineno", None) or line_start
    col_start = (getattr(node, "col_offset", 0) or 0) + 1
    raw_end_col = getattr(node, "end_col_offset", None)
    col_end = (raw_end_col + 1) if raw_end_col is not None else col_start
    return {
        "line_start": line_start,
        "line_end": line_end,
        "col_start": col_start,
        "col_end": col_end,
    }


def _classify_expr(expr: ast.AST | None) -> tuple[str | None, str]:
    """Classify mathematical/logical/comprehension/call transformations in an expression."""
    if expr is None:
        return None, ""
    if isinstance(expr, ast.Await):
        expr = expr.value
    if isinstance(expr, ast.BinOp):
        sym = _BINOP_SYMBOLS.get(type(expr.op), "op")
        return "arithmetic", sym
    if isinstance(expr, ast.BoolOp):
        return "logical", "and" if isinstance(expr.op, ast.And) else "or"
    if isinstance(expr, ast.Compare):
        return "comparison", "cmp"
    if isinstance(expr, ast.UnaryOp):
        return ("logical", "not") if isinstance(expr.op, ast.Not) else ("arithmetic", "unary")
    if isinstance(expr, ast.IfExp):
        return "conditional_expr", "if/else"
    if isinstance(expr, (ast.ListComp, ast.SetComp, ast.DictComp, ast.GeneratorExp)):
        return "comprehension", "comp"
    if isinstance(expr, ast.JoinedStr):
        return "string_format", "f-string"
    if isinstance(expr, ast.Call):
        return "call_result", "call"
    if isinstance(expr, ast.Subscript):
        return "lookup", "[]"
    return None, ""


def _extract_target_specs(target: ast.AST | None) -> list[tuple[str, ast.AST]]:
    if target is None:
        return []
    if isinstance(target, ast.Name):
        return [(target.id, target)]
    if isinstance(target, ast.Attribute) and isinstance(target.value, ast.Name):
        return [(f"{target.value.id}.{target.attr}", target)]
    if isinstance(target, ast.Subscript) and isinstance(target.value, ast.Name):
        return [(target.value.id, target)]
    if isinstance(target, (ast.Tuple, ast.List)):
        out: list[tuple[str, ast.AST]] = []
        for elt in target.elts[:12]:
            out.extend(_extract_target_specs(elt))
        return out
    return []


def _collect_reads(expr: ast.AST | None, env: dict[str, set[str]]) -> list[tuple[str, str]]:
    """Collect active definition node IDs referenced inside `expr`."""
    if expr is None:
        return []
    found: list[tuple[str, str]] = []
    seen: set[tuple[str, str]] = set()
    pending: list[ast.AST] = [expr]
    while pending:
        cur = pending.pop()
        if isinstance(cur, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            continue
        if isinstance(cur, ast.Name) and isinstance(cur.ctx, ast.Load):
            for def_id in sorted(env.get(cur.id, ())):
                key = (def_id, cur.id)
                if key not in seen:
                    seen.add(key)
                    found.append(key)
        elif isinstance(cur, ast.Attribute) and isinstance(cur.value, ast.Name) and isinstance(cur.ctx, ast.Load):
            attr_key = f"{cur.value.id}.{cur.attr}"
            if attr_key in env:
                for def_id in sorted(env[attr_key]):
                    key = (def_id, attr_key)
                    if key not in seen:
                        seen.add(key)
                        found.append(key)
                continue
        pending.extend(ast.iter_child_nodes(cur))
    return found


def _direct_calls(expr: ast.AST | None) -> list[ast.Call]:
    """Return top-level/nested ast.Call nodes in evaluation order (excluding nested defs)."""
    if expr is None:
        return []
    calls: list[ast.Call] = []
    pending: list[ast.AST] = [expr]
    while pending and len(calls) < 24:
        cur = pending.pop(0)
        if isinstance(cur, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef, ast.Lambda)):
            continue
        if isinstance(cur, ast.Call):
            calls.append(cur)
        pending.extend(ast.iter_child_nodes(cur))
    return calls


class _FunctionDataFlowBuilder:
    """Builds SSA-versioned intra-function data flow + call-site records."""

    def __init__(self, fn_info, table: _RepoSymbolTable, module_env_nodes: dict[str, dict[str, Any]]):
        self.fn = fn_info
        self.table = table
        self.module_env_nodes = module_env_nodes
        self.nodes: list[dict[str, Any]] = []
        self.edges: list[dict[str, Any]] = []
        self._node_seq = 0
        self._edge_seq = 0
        self._edge_keys: set[tuple[str, str, str, str]] = set()
        self._versions: dict[str, int] = {}
        self._included_module_globals: dict[str, str] = {}
        self.param_node_ids: list[tuple[str, str]] = []  # [(param_name, node_id)]
        self.return_node_ids: list[str] = []
        self.call_links: list[dict[str, Any]] = []

    def _next_id(self, prefix: str = "n") -> str:
        self._node_seq += 1
        return f"df:{self.fn.fqn}:{prefix}{self._node_seq}"

    def add_node(
        self,
        *,
        node_type: str,
        label: str,
        loc_node: ast.AST,
        variable: str | None = None,
        version: int = 1,
        operation: str | None = None,
        transform_kind: str | None = None,
        symbol_id: str | None = None,
        metadata: dict[str, Any] | None = None,
    ) -> str:
        nid = self._next_id(node_type[:2])
        loc = _loc(loc_node, self.fn.line_start)
        self.nodes.append({
            "id": nid,
            "type": node_type,
            "label": label[:96],
            "variable": variable,
            "version": version,
            "operation": operation,
            "transform_kind": transform_kind,
            "file": self.fn.file,
            "line_start": loc["line_start"],
            "line_end": loc["line_end"],
            "col_start": loc["col_start"],
            "col_end": loc["col_end"],
            "function": self.fn.fqn,
            "module": self.fn.module,
            "symbol_id": symbol_id or self.fn.fqn,
            "metadata": dict(metadata or {}),
        })
        return nid

    def add_edge(
        self,
        source: str,
        target: str,
        edge_type: str,
        label: str = "",
        line: int | None = None,
    ) -> None:
        if not source or not target or source == target:
            return
        key = (source, target, edge_type, label)
        if key in self._edge_keys:
            return
        self._edge_keys.add(key)
        self._edge_seq += 1
        self.edges.append({
            "id": f"dfe:{self.fn.fqn}:{self._edge_seq}",
            "source": source,
            "target": target,
            "type": edge_type,
            "label": label[:48],
            "file": self.fn.file,
            "line": line,
        })

    def _ensure_module_global(self, name: str, env: dict[str, set[str]]) -> None:
        if name in env or name not in self.module_env_nodes:
            return
        gnode = self.module_env_nodes[name]
        gid = gnode["id"]
        if name not in self._included_module_globals:
            self._included_module_globals[name] = gid
            self.nodes.append(dict(gnode))
        env[name] = {gid}

    def _seed_reads(self, expr: ast.AST | None, env: dict[str, set[str]]) -> list[tuple[str, str]]:
        if expr is None:
            return []
        for sub in ast.walk(expr):
            if isinstance(sub, ast.Name) and isinstance(sub.ctx, ast.Load):
                if sub.id not in env and sub.id in self.module_env_nodes:
                    self._ensure_module_global(sub.id, env)
        return _collect_reads(expr, env)

    def _new_var_node(
        self,
        *,
        var_name: str,
        loc_node: ast.AST,
        expr: ast.AST | None,
        forced_kind: str | None = None,
        forced_op: str | None = None,
        is_reassignment: bool = False,
    ) -> str:
        ver = self._versions.get(var_name, 0) + 1
        self._versions[var_name] = ver
        t_kind, op_sym = _classify_expr(expr)
        if forced_kind:
            t_kind = forced_kind
        op_text = forced_op or (_safe_unparse(expr, 64) if expr is not None else None)
        node_type = "transform" if t_kind in {"arithmetic", "logical", "comparison", "conditional_expr", "comprehension", "string_format", "augmented_assign"} else "variable"
        label = var_name if ver == 1 else f"{var_name} (v{ver})"
        return self.add_node(
            node_type=node_type,
            label=label,
            loc_node=loc_node,
            variable=var_name,
            version=ver,
            operation=op_text,
            transform_kind=t_kind,
            metadata={
                "reassigned": ver > 1 or is_reassignment,
                "op_symbol": op_sym,
            },
        )

    def build(self) -> dict[str, Any]:
        env: dict[str, set[str]] = {}
        ast_fn = self.fn.ast_node
        if ast_fn is not None:
            all_args: list[ast.arg] = (
                list(getattr(ast_fn.args, "posonlyargs", []))
                + list(ast_fn.args.args)
                + list(ast_fn.args.kwonlyargs)
            )
            if ast_fn.args.vararg:
                all_args.append(ast_fn.args.vararg)
            if ast_fn.args.kwarg:
                all_args.append(ast_fn.args.kwarg)

            for arg in all_args:
                if arg.arg in {"self", "cls"}:
                    continue
                self._versions[arg.arg] = 1
                pid = self.add_node(
                    node_type="parameter",
                    label=arg.arg,
                    loc_node=arg,
                    variable=arg.arg,
                    version=1,
                    operation=f"parameter {arg.arg}",
                    metadata={"annotation": _safe_unparse(arg.annotation, 48) or None},
                )
                env[arg.arg] = {pid}
                self.param_node_ids.append((arg.arg, pid))

        self._walk_stmts(self.fn.body_stmts, env)

        return {
            "function": self.fn.fqn,
            "name": self.fn.name,
            "file": self.fn.file,
            "line_start": self.fn.line_start,
            "line_end": self.fn.line_end,
            "module": self.fn.module,
            "nodes": self.nodes,
            "edges": self.edges,
            "param_node_ids": self.param_node_ids,
            "return_node_ids": self.return_node_ids,
            "call_links": self.call_links,
        }

    def _process_calls_in_expr(
        self,
        expr: ast.AST,
        env: dict[str, set[str]],
        target_ids: list[str] | None = None,
    ) -> list[str]:
        """Emit function call nodes when `expr` invokes a function, connecting args -> call -> targets."""
        calls = _direct_calls(expr)
        if not calls:
            return []

        call_node_ids: list[str] = []
        for call in calls[:6]:
            short, _recv, full = _call_display_name(call)
            callee = self.table.resolve_call(self.fn, call)
            line_no = getattr(call, "lineno", self.fn.line_start)
            label = f"{full}()"
            fn_nid = self.add_node(
                node_type="function",
                label=label,
                loc_node=call,
                operation=_safe_unparse(call, 72),
                symbol_id=callee.fqn if callee else self.fn.fqn,
                metadata={
                    "callee_fqn": callee.fqn if callee else None,
                    "callee_file": callee.file if callee else None,
                    "callee_line": callee.line_start if callee else None,
                    "is_internal": callee is not None,
                    "call_name": short,
                },
            )
            call_node_ids.append(fn_nid)

            # Connect each argument expression's variables -> call node
            arg_sources: list[tuple[int, str | None, list[tuple[str, str]]]] = []
            for idx, arg_expr in enumerate(call.args):
                reads = self._seed_reads(arg_expr, env)
                arg_sources.append((idx, None, reads))
                for src_id, var_name in reads:
                    self.add_edge(src_id, fn_nid, "passes_argument", var_name, line_no)
            for kw in call.keywords:
                reads = self._seed_reads(kw.value, env)
                arg_sources.append((-1, kw.arg, reads))
                for src_id, var_name in reads:
                    self.add_edge(src_id, fn_nid, "passes_argument", kw.arg or var_name, line_no)

            if callee is not None:
                self.call_links.append({
                    "call_node_id": fn_nid,
                    "callee_fqn": callee.fqn,
                    "arg_sources": arg_sources,
                    "target_ids": list(target_ids or []),
                    "line": line_no,
                })

            if target_ids:
                for tid in target_ids:
                    self.add_edge(fn_nid, tid, "returns_data", "result", line_no)

        return call_node_ids

    def _walk_stmts(self, stmts: list[ast.stmt], env: dict[str, set[str]]) -> dict[str, set[str]]:
        for stmt in stmts:
            if isinstance(stmt, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef, ast.Import, ast.ImportFrom, ast.Pass)):
                continue

            line_no = getattr(stmt, "lineno", self.fn.line_start)

            if isinstance(stmt, (ast.Assign, ast.AnnAssign)):
                rhs = stmt.value
                targets = (
                    [t for t_node in stmt.targets for t in _extract_target_specs(t_node)]
                    if isinstance(stmt, ast.Assign)
                    else _extract_target_specs(stmt.target)
                )
                if rhs is None or not targets:
                    continue

                reads = self._seed_reads(rhs, env)
                _t_kind, op_sym = _classify_expr(rhs)
                has_call = isinstance(rhs, ast.Call) or (
                    isinstance(rhs, ast.Await) and isinstance(rhs.value, ast.Call)
                )

                new_target_ids: list[str] = []
                for var_name, t_ast in targets:
                    prev_defs = env.get(var_name, set())
                    nid = self._new_var_node(
                        var_name=var_name,
                        loc_node=t_ast,
                        expr=rhs,
                        is_reassignment=bool(prev_defs),
                    )
                    new_target_ids.append(nid)
                    if not has_call:
                        for src_id, src_var in reads:
                            etype = (
                                "reassignment"
                                if src_id in prev_defs and src_var == var_name
                                else "transformation"
                                if op_sym
                                else "data_flow"
                            )
                            self.add_edge(src_id, nid, etype, op_sym or "", line_no)
                    env[var_name] = {nid}

                if has_call:
                    self._process_calls_in_expr(rhs, env, target_ids=new_target_ids)
                elif _direct_calls(rhs):
                    # Expression combines a call + arithmetic/logic (e.g. a + foo(b))
                    self._process_calls_in_expr(rhs, env, target_ids=new_target_ids)
                continue

            if isinstance(stmt, ast.AugAssign):
                targets = _extract_target_specs(stmt.target)
                if not targets:
                    continue
                rhs_reads = self._seed_reads(stmt.value, env)
                op_sym = _BINOP_SYMBOLS.get(type(stmt.op), "op") + "="
                for var_name, t_ast in targets:
                    prev_defs = set(env.get(var_name, ()))
                    nid = self._new_var_node(
                        var_name=var_name,
                        loc_node=t_ast,
                        expr=stmt.value,
                        forced_kind="augmented_assign",
                        forced_op=_safe_unparse(stmt, 64),
                        is_reassignment=True,
                    )
                    for prev_id in sorted(prev_defs):
                        self.add_edge(prev_id, nid, "reassignment", op_sym, line_no)
                    for src_id, _src_var in rhs_reads:
                        self.add_edge(src_id, nid, "transformation", op_sym, line_no)
                    env[var_name] = {nid}
                continue

            if isinstance(stmt, ast.Return):
                ret_label = f"return {_safe_unparse(stmt.value, 48)}" if stmt.value else "return"
                ret_id = self.add_node(
                    node_type="return",
                    label=ret_label,
                    loc_node=stmt,
                    operation=_safe_unparse(stmt.value, 64) if stmt.value else "None",
                )
                self.return_node_ids.append(ret_id)
                if stmt.value is not None:
                    reads = self._seed_reads(stmt.value, env)
                    has_direct_call = isinstance(stmt.value, ast.Call) or (
                        isinstance(stmt.value, ast.Await) and isinstance(stmt.value.value, ast.Call)
                    )
                    if has_direct_call:
                        self._process_calls_in_expr(stmt.value, env, target_ids=[ret_id])
                    else:
                        for src_id, _var_name in reads:
                            self.add_edge(src_id, ret_id, "return_flow", "return", line_no)
                        if _direct_calls(stmt.value):
                            self._process_calls_in_expr(stmt.value, env, target_ids=[ret_id])
                continue

            if isinstance(stmt, ast.Expr):
                if isinstance(stmt.value, ast.Constant) and isinstance(stmt.value.value, str):
                    continue
                if _direct_calls(stmt.value):
                    self._process_calls_in_expr(stmt.value, env, target_ids=None)
                continue

            if isinstance(stmt, ast.If):
                self._seed_reads(stmt.test, env)
                then_env = {k: set(v) for k, v in env.items()}
                else_env = {k: set(v) for k, v in env.items()}
                then_env = self._walk_stmts(stmt.body, then_env)
                if stmt.orelse:
                    else_env = self._walk_stmts(stmt.orelse, else_env)
                all_keys = set(then_env.keys()) | set(else_env.keys())
                for k in all_keys:
                    env[k] = set(then_env.get(k, ())) | set(else_env.get(k, ()))
                continue

            if isinstance(stmt, (ast.For, ast.AsyncFor)):
                iter_reads = self._seed_reads(stmt.iter, env)
                for var_name, t_ast in _extract_target_specs(stmt.target):
                    nid = self._new_var_node(
                        var_name=var_name,
                        loc_node=t_ast,
                        expr=stmt.iter,
                        forced_kind="comprehension",
                        forced_op=f"for {var_name} in {_safe_unparse(stmt.iter, 36)}",
                    )
                    for src_id, _v in iter_reads:
                        self.add_edge(src_id, nid, "data_flow", "iter", line_no)
                    env[var_name] = {nid}
                body_env = self._walk_stmts(stmt.body, {k: set(v) for k, v in env.items()})
                for k, v in body_env.items():
                    env[k] = env.get(k, set()) | v
                continue

            if isinstance(stmt, ast.While):
                self._seed_reads(stmt.test, env)
                body_env = self._walk_stmts(stmt.body, {k: set(v) for k, v in env.items()})
                for k, v in body_env.items():
                    env[k] = env.get(k, set()) | v
                continue

            if isinstance(stmt, ast.Try) or (hasattr(ast, "TryStar") and isinstance(stmt, ast.TryStar)):
                try_env = self._walk_stmts(stmt.body, {k: set(v) for k, v in env.items()})
                merged = {k: set(v) for k, v in try_env.items()}
                for handler in stmt.handlers:
                    h_env = {k: set(v) for k, v in env.items()}
                    if handler.name:
                        nid = self._new_var_node(
                            var_name=handler.name,
                            loc_node=handler,
                            expr=handler.type,
                            forced_op=f"except {_safe_unparse(handler.type, 32) or 'Exception'}",
                        )
                        h_env[handler.name] = {nid}
                    h_env = self._walk_stmts(handler.body, h_env)
                    for k, v in h_env.items():
                        merged[k] = merged.get(k, set()) | v
                if stmt.orelse:
                    merged = self._walk_stmts(stmt.orelse, merged)
                if stmt.finalbody:
                    merged = self._walk_stmts(stmt.finalbody, merged)
                env.update(merged)
                continue

            if isinstance(stmt, (ast.With, ast.AsyncWith)):
                for item in stmt.items:
                    ctx_reads = self._seed_reads(item.context_expr, env)
                    if item.optional_vars is not None:
                        for var_name, t_ast in _extract_target_specs(item.optional_vars):
                            nid = self._new_var_node(
                                var_name=var_name,
                                loc_node=t_ast,
                                expr=item.context_expr,
                                forced_op=f"with {_safe_unparse(item.context_expr, 36)}",
                            )
                            for src_id, _v in ctx_reads:
                                self.add_edge(src_id, nid, "data_flow", "context", line_no)
                            env[var_name] = {nid}
                env = self._walk_stmts(stmt.body, env)
                continue

        return env


def _build_module_globals(table: _RepoSymbolTable) -> dict[str, dict[str, dict[str, Any]]]:
    """Extract module-level variable declaration nodes per file."""
    by_file: dict[str, dict[str, dict[str, Any]]] = {}
    for rel_path, source in table.sources.items():
        if not rel_path.endswith(".py"):
            continue
        tree = table.parsed_repo.get_ast(rel_path) if table.parsed_repo is not None else None
        if tree is None and table.parsed_repo is not None:
            rec = table.parsed_repo.files.get(rel_path)
            if rec is not None and (rec.parse_error or rec.empty_file):
                continue
        if tree is None:
            try:
                tree = ast.parse(source, filename=rel_path)
            except (SyntaxError, ValueError, RecursionError):
                continue
        module_path = rel_path.replace("/", ".").removesuffix(".py")
        file_globals: dict[str, dict[str, Any]] = {}
        for node in ast.iter_child_nodes(tree):
            if isinstance(node, (ast.Assign, ast.AnnAssign)):
                targets = (
                    [t for t_node in node.targets for t in _extract_target_specs(t_node)]
                    if isinstance(node, ast.Assign)
                    else _extract_target_specs(node.target)
                )
                for var_name, t_ast in targets:
                    loc = _loc(t_ast, node.lineno)
                    file_globals[var_name] = {
                        "id": f"df:{module_path}:{var_name}",
                        "type": "variable",
                        "label": var_name,
                        "variable": var_name,
                        "version": 1,
                        "operation": _safe_unparse(node.value, 48) if node.value else None,
                        "transform_kind": None,
                        "file": rel_path,
                        "line_start": loc["line_start"],
                        "line_end": loc["line_end"],
                        "col_start": loc["col_start"],
                        "col_end": loc["col_end"],
                        "function": None,
                        "module": module_path,
                        "symbol_id": f"{module_path}.{var_name}",
                        "metadata": {"scope": "module"},
                    }
        by_file[rel_path] = file_globals
    return by_file


def analyze_dataflow(
    sources: dict[str, str],
    analysis_result: AnalysisResult | None = None,
    *,
    parsed_repo: Any | None = None,
) -> dict[str, Any]:
    """Analyze repository Python ASTs to build function, file, and cross-function data-flow graphs."""
    summary = analysis_result.summary if analysis_result else {}
    repo_name = summary.get("repo_name") or "Repository"

    if not sources:
        return {
            "repo_name": repo_name,
            "functions": [],
            "files": [],
            "by_function": {},
            "by_file": {},
            "cross_function": {"nodes": [], "edges": []},
            "node_lookup": {},
            "total_nodes": 0,
            "total_edges": 0,
            "diagnostics": [{"file": "", "error": "Source files are unavailable for this session."}],
        }

    table = _RepoSymbolTable(sources, parsed_repo=parsed_repo)
    module_globals = _build_module_globals(table)

    by_function: dict[str, dict[str, Any]] = {}
    by_file: dict[str, dict[str, Any]] = {}
    node_lookup: dict[str, dict[str, Any]] = {}
    function_summaries: list[dict[str, Any]] = []

    sorted_fns = sorted(
        table.functions.values(),
        key=lambda f: (f.file, f.line_start),
    )[:MAX_FUNCTIONS_ANALYZED]

    for fn in sorted_fns:
        builder = _FunctionDataFlowBuilder(fn, table, module_globals.get(fn.file, {}))
        built = builder.build()
        by_function[fn.fqn] = built
        for n in built["nodes"]:
            node_lookup[n["id"]] = n

        function_summaries.append({
            "fqn": fn.fqn,
            "name": f"{fn.class_name}.{fn.name}" if fn.class_name else fn.name,
            "file": fn.file,
            "line_start": fn.line_start,
            "line_end": fn.line_end,
            "module": fn.module,
            "language": "python",
            "confidence": "confirmed",
            "node_count": len(built["nodes"]),
            "edge_count": len(built["edges"]),
            "param_count": len(built["param_node_ids"]),
            "return_count": len(built["return_node_ids"]),
            "calls_count": len(built["call_links"]),
        })

        f_bucket = by_file.setdefault(
            fn.file,
            {"file": fn.file, "nodes": [], "edges": [], "node_ids": set(), "edge_keys": set()},
        )
        for n in built["nodes"]:
            if n["id"] not in f_bucket["node_ids"] and len(f_bucket["nodes"]) < MAX_NODES_PER_VIEW:
                f_bucket["node_ids"].add(n["id"])
                f_bucket["nodes"].append(n)
        for e in built["edges"]:
            ek = (e["source"], e["target"], e["type"], e["label"])
            if ek not in f_bucket["edge_keys"] and len(f_bucket["edges"]) < MAX_EDGES_PER_VIEW:
                f_bucket["edge_keys"].add(ek)
                f_bucket["edges"].append(e)

    # Non-Python cross-language data-flow extraction (reuses ParsedRepository parse_info when present)
    non_py_fn_meta: dict[str, dict[str, Any]] = {}
    all_fn_by_short: dict[str, list[str]] = {}
    for py_fqn, py_fn in table.functions.items():
        all_fn_by_short.setdefault(py_fn.name, []).append(py_fqn)

    parsed_files = getattr(parsed_repo, "files", None) or {}
    for rel_path in sorted(sources.keys()):
        if len(function_summaries) >= MAX_FUNCTIONS_ANALYZED:
            break
        lang_id = detect_language_id(rel_path)
        if not lang_id or lang_id == "python":
            continue
        p_rec = parsed_files.get(rel_path)
        parse_info = getattr(p_rec, "parse_info", None) if p_rec is not None else None
        extracted = extract_non_python_dataflow(
            rel_path,
            sources[rel_path],
            parse_info=parse_info,
            language_id=lang_id,
        )
        for fn_built in extracted.get("functions", []):
            if len(function_summaries) >= MAX_FUNCTIONS_ANALYZED:
                break
            fqn = fn_built["fqn"]
            if fqn in by_function:
                continue
            by_function[fqn] = fn_built
            non_py_fn_meta[fqn] = {
                "name": fn_built["name"],
                "method_name": fn_built.get("method_name") or fn_built["name"],
                "class_name": fn_built.get("class_name"),
                "file": fn_built["file"],
                "line_start": fn_built["line_start"],
                "line_end": fn_built["line_end"],
                "module": fn_built["module"],
                "params": [p[0] for p in fn_built["param_node_ids"]],
                "language": fn_built.get("language", lang_id),
                "confidence": fn_built.get("confidence", "approximate"),
            }
            all_fn_by_short.setdefault(fn_built["name"], []).append(fqn)
            mname = fn_built.get("method_name")
            if mname and mname != fn_built["name"]:
                all_fn_by_short.setdefault(mname, []).append(fqn)
            for n in fn_built["nodes"]:
                node_lookup[n["id"]] = n
            function_summaries.append({
                "fqn": fqn,
                "name": fn_built["name"],
                "file": fn_built["file"],
                "line_start": fn_built["line_start"],
                "line_end": fn_built["line_end"],
                "module": fn_built["module"],
                "language": fn_built.get("language", lang_id),
                "confidence": fn_built.get("confidence", "approximate"),
                "node_count": len(fn_built["nodes"]),
                "edge_count": len(fn_built["edges"]),
                "param_count": len(fn_built["param_node_ids"]),
                "return_count": len(fn_built["return_node_ids"]),
                "calls_count": len(fn_built["call_links"]),
            })
            f_bucket = by_file.setdefault(
                rel_path,
                {"file": rel_path, "nodes": [], "edges": [], "node_ids": set(), "edge_keys": set()},
            )
            for n in fn_built["nodes"]:
                if n["id"] not in f_bucket["node_ids"] and len(f_bucket["nodes"]) < MAX_NODES_PER_VIEW:
                    f_bucket["node_ids"].add(n["id"])
                    f_bucket["nodes"].append(n)
            for e in fn_built["edges"]:
                ek = (e["source"], e["target"], e["type"], e["label"])
                if ek not in f_bucket["edge_keys"] and len(f_bucket["edges"]) < MAX_EDGES_PER_VIEW:
                    f_bucket["edge_keys"].add(ek)
                    f_bucket["edges"].append(e)

    # Inter-procedural data-flow links (argument passing & return propagation between functions)
    cross_nodes_map: dict[str, dict[str, Any]] = {}
    cross_edges: list[dict[str, Any]] = []
    cross_edge_keys: set[tuple[str, str, str, str]] = set()
    lineage_nodes_map: dict[str, dict[str, Any]] = {}
    lineage_edges: list[dict[str, Any]] = []
    lineage_edge_keys: set[tuple[str, str, str, str]] = set()

    def ensure_fn_summary_node(fn_fqn: str) -> str | None:
        fn_obj = table.functions.get(fn_fqn)
        if fn_obj:
            label = f"{fn_obj.class_name}.{fn_obj.name}()" if fn_obj.class_name else f"{fn_obj.name}()"
            op = f"def {fn_obj.name}({', '.join(fn_obj.params)})"
            meta_info = {
                "file": fn_obj.file,
                "line_start": fn_obj.line_start,
                "line_end": fn_obj.line_end,
                "module": fn_obj.module,
                "params": fn_obj.params,
                "language": "python",
                "confidence": "confirmed",
            }
        elif fn_fqn in non_py_fn_meta:
            m = non_py_fn_meta[fn_fqn]
            label = f"{m['name']}()"
            op = f"{m['name']}({', '.join(m['params'])})"
            meta_info = m
        else:
            return None

        nid = f"df_fn:{fn_fqn}"
        if nid not in cross_nodes_map and len(cross_nodes_map) < MAX_NODES_PER_VIEW:
            cross_nodes_map[nid] = {
                "id": nid,
                "type": "function",
                "label": label,
                "variable": None,
                "version": 1,
                "operation": op,
                "transform_kind": None,
                "file": meta_info["file"],
                "line_start": meta_info["line_start"],
                "line_end": meta_info["line_end"],
                "col_start": 1,
                "col_end": 1,
                "function": fn_fqn,
                "module": meta_info["module"],
                "symbol_id": fn_fqn,
                "metadata": {
                    "params": meta_info["params"],
                    "language": meta_info["language"],
                    "confidence": meta_info["confidence"],
                },
            }
            node_lookup.setdefault(nid, cross_nodes_map[nid])
        return nid if nid in cross_nodes_map else None

    def _resolve_non_py_callee(caller_fqn: str, caller_file: str, clink: dict[str, Any]) -> tuple[str | None, str]:
        short = clink.get("callee_short") or ""
        callee_raw = clink.get("callee_name") or ""
        candidates = all_fn_by_short.get(short, [])
        if not candidates:
            return None, "approximate"
        caller_class = (non_py_fn_meta.get(caller_fqn) or {}).get("class_name")
        if callee_raw.startswith(("this.", "self.")) and caller_class:
            same_cls = [
                c for c in candidates
                if (non_py_fn_meta.get(c) or {}).get("class_name") == caller_class
            ]
            if len(same_cls) == 1:
                return same_cls[0], clink.get("confidence", "approximate")
            if not same_cls:
                return None, "approximate"
        if "." in callee_raw:
            prefix = callee_raw.split(".")[-2]
            cls_match = [
                c for c in candidates
                if (non_py_fn_meta.get(c) or {}).get("class_name") == prefix
            ]
            if len(cls_match) == 1:
                return cls_match[0], clink.get("confidence", "approximate")
        same_file = [c for c in candidates if by_function.get(c, {}).get("file") == caller_file]
        if len(same_file) == 1:
            return same_file[0], clink.get("confidence", "approximate")
        if len(same_file) > 1:
            return None, "approximate"
        if len(candidates) == 1:
            return candidates[0], clink.get("confidence", "approximate")
        return None, "approximate"

    for caller_fqn, built in by_function.items():
        for clink in built["call_links"]:
            if "callee_fqn" in clink:
                callee_fqn = clink["callee_fqn"]
                link_conf = "confirmed"
                arg_pairs = [
                    (idx, kw_name, [s[0] for s in reads])
                    for idx, kw_name, reads in clink["arg_sources"]
                ]
            else:
                callee_fqn, link_conf = _resolve_non_py_callee(caller_fqn, built["file"], clink)
                if not callee_fqn:
                    continue
                arg_pairs = [
                    (idx, None, ids)
                    for idx, ids in enumerate(clink.get("arg_groups", []))
                ]

            callee_built = by_function.get(callee_fqn)
            if not callee_built:
                continue

            caller_file = built["file"]
            callee_file = callee_built["file"]
            callee_params = callee_built["param_node_ids"]

            # Cross-function summary graph
            src_fn_id = ensure_fn_summary_node(caller_fqn)
            tgt_fn_id = ensure_fn_summary_node(callee_fqn)
            if src_fn_id and tgt_fn_id and len(cross_edges) < MAX_EDGES_PER_VIEW:
                arg_labels = [
                    callee_params[idx][0]
                    for idx, _kw, _ids in arg_pairs
                    if 0 <= idx < len(callee_params)
                ]
                lbl = ", ".join(arg_labels[:3]) if arg_labels else "call"
                ck = (src_fn_id, tgt_fn_id, "passes_argument", lbl)
                if ck not in cross_edge_keys:
                    cross_edge_keys.add(ck)
                    cross_edges.append({
                        "id": f"dfc:{len(cross_edges) + 1}",
                        "source": src_fn_id,
                        "target": tgt_fn_id,
                        "type": "passes_argument",
                        "label": lbl[:40],
                        "file": caller_file,
                        "line": clink["line"],
                        "confidence": link_conf,
                        "cross_file": caller_file != callee_file,
                    })
                if callee_built["return_node_ids"] and clink["target_ids"]:
                    rk = (tgt_fn_id, src_fn_id, "returns_data", "return")
                    if rk not in cross_edge_keys and len(cross_edges) < MAX_EDGES_PER_VIEW:
                        cross_edge_keys.add(rk)
                        cross_edges.append({
                            "id": f"dfc:{len(cross_edges) + 1}",
                            "source": tgt_fn_id,
                            "target": src_fn_id,
                            "type": "returns_data",
                            "label": "return",
                            "file": callee_file,
                            "line": callee_built["line_end"],
                            "confidence": link_conf,
                            "cross_file": caller_file != callee_file,
                        })

            # Wire argument -> parameter and return -> target
            for idx, kw_name, src_ids in arg_pairs:
                target_param_id = None
                target_param_name = None
                if kw_name:
                    for pname, pid in callee_params:
                        if pname == kw_name:
                            target_param_id, target_param_name = pid, pname
                            break
                elif 0 <= idx < len(callee_params):
                    target_param_name, target_param_id = callee_params[idx]

                if not target_param_id:
                    continue

                for src_id in src_ids:
                    if caller_file == callee_file:
                        fb = by_file.get(caller_file)
                        if fb and target_param_id in fb["node_ids"] and src_id in fb["node_ids"]:
                            ek = (src_id, target_param_id, "passes_argument", target_param_name or "")
                            if ek not in fb["edge_keys"] and len(fb["edges"]) < MAX_EDGES_PER_VIEW:
                                fb["edge_keys"].add(ek)
                                fb["edges"].append({
                                    "id": f"dff:{len(fb['edges']) + 1}",
                                    "source": src_id,
                                    "target": target_param_id,
                                    "type": "passes_argument",
                                    "label": f"→ {target_param_name}",
                                    "file": caller_file,
                                    "line": clink["line"],
                                    "confidence": link_conf,
                                })
                    else:
                        if (
                            src_id in node_lookup
                            and target_param_id in node_lookup
                            and len(lineage_nodes_map) < MAX_NODES_PER_VIEW
                            and len(lineage_edges) < MAX_EDGES_PER_VIEW
                        ):
                            lineage_nodes_map.setdefault(src_id, node_lookup[src_id])
                            lineage_nodes_map.setdefault(target_param_id, node_lookup[target_param_id])
                            lek = (src_id, target_param_id, "passes_argument", target_param_name or "")
                            if lek not in lineage_edge_keys:
                                lineage_edge_keys.add(lek)
                                lineage_edges.append({
                                    "id": f"dfl:{len(lineage_edges) + 1}",
                                    "source": src_id,
                                    "target": target_param_id,
                                    "type": "passes_argument",
                                    "label": f"→ {target_param_name}",
                                    "file": caller_file,
                                    "line": clink["line"],
                                    "confidence": link_conf,
                                    "cross_file": True,
                                })

            for ret_id in callee_built["return_node_ids"]:
                for tid in clink["target_ids"]:
                    if caller_file == callee_file:
                        fb = by_file.get(caller_file)
                        if fb and ret_id in fb["node_ids"] and tid in fb["node_ids"]:
                            ek = (ret_id, tid, "returns_data", "return")
                            if ek not in fb["edge_keys"] and len(fb["edges"]) < MAX_EDGES_PER_VIEW:
                                fb["edge_keys"].add(ek)
                                fb["edges"].append({
                                    "id": f"dff:{len(fb['edges']) + 1}",
                                    "source": ret_id,
                                    "target": tid,
                                    "type": "returns_data",
                                    "label": "return",
                                    "file": callee_file,
                                    "line": clink["line"],
                                    "confidence": link_conf,
                                })
                    else:
                        if (
                            ret_id in node_lookup
                            and tid in node_lookup
                            and len(lineage_nodes_map) < MAX_NODES_PER_VIEW
                            and len(lineage_edges) < MAX_EDGES_PER_VIEW
                        ):
                            lineage_nodes_map.setdefault(ret_id, node_lookup[ret_id])
                            lineage_nodes_map.setdefault(tid, node_lookup[tid])
                            lek = (ret_id, tid, "returns_data", "return")
                            if lek not in lineage_edge_keys:
                                lineage_edge_keys.add(lek)
                                lineage_edges.append({
                                    "id": f"dfl:{len(lineage_edges) + 1}",
                                    "source": ret_id,
                                    "target": tid,
                                    "type": "returns_data",
                                    "label": "return",
                                    "file": callee_file,
                                    "line": clink["line"],
                                    "confidence": link_conf,
                                    "cross_file": True,
                                })

    # Stitch intra-function edges for functions participating in cross_file_lineage
    # so end-to-end upstream/downstream journeys traverse continuously across files.
    if lineage_nodes_map:
        participating_fns = {
            n.get("function") for n in lineage_nodes_map.values() if n.get("function")
        }
        for fn_fqn in sorted(participating_fns):
            fn_built = by_function.get(fn_fqn)
            if not fn_built:
                continue
            for fn_n in fn_built["nodes"]:
                if len(lineage_nodes_map) >= MAX_NODES_PER_VIEW:
                    break
                lineage_nodes_map.setdefault(fn_n["id"], fn_n)
            for fn_e in fn_built["edges"]:
                if len(lineage_edges) >= MAX_EDGES_PER_VIEW:
                    break
                if fn_e["source"] in lineage_nodes_map and fn_e["target"] in lineage_nodes_map:
                    lek = (fn_e["source"], fn_e["target"], fn_e["type"], fn_e["label"])
                    if lek not in lineage_edge_keys:
                        lineage_edge_keys.add(lek)
                        lineage_edges.append({
                            **fn_e,
                            "id": f"dfl:{len(lineage_edges) + 1}",
                            "cross_file": False,
                        })

    file_summaries = []
    clean_by_file: dict[str, dict[str, Any]] = {}
    for fp, fb in sorted(by_file.items()):
        clean_by_file[fp] = {
            "file": fp,
            "nodes": fb["nodes"],
            "edges": fb["edges"],
        }
        file_summaries.append({
            "file": fp,
            "node_count": len(fb["nodes"]),
            "edge_count": len(fb["edges"]),
        })

    function_summaries.sort(key=lambda f: (-f["edge_count"], f["file"], f["line_start"]))

    diagnostics = list(table.diagnostics)
    has_cobol = any(p.lower().endswith((".cob", ".cbl", ".cpy", ".pco", ".cobol")) for p in sources)
    if has_cobol:
        diagnostics.append({
            "file": "",
            "error": "COBOL data-flow analysis is not supported in this version.",
        })
    if not function_summaries and sources:
        diagnostics.append({
            "file": "",
            "error": (
                "No data-flow functions were extracted from the repository files. "
                "Supported languages: Python, JavaScript, TypeScript, Java, Go, Rust, C#, C, C++, and Fortran. "
                "COBOL data-flow analysis is not supported in this version."
            ),
        })

    return {
        "repo_name": repo_name,
        "functions": function_summaries,
        "files": file_summaries,
        "by_function": by_function,
        "by_file": clean_by_file,
        "cross_function": {
            "nodes": list(cross_nodes_map.values()),
            "edges": cross_edges,
        },
        "cross_file_lineage": {
            "nodes": list(lineage_nodes_map.values()),
            "edges": lineage_edges,
        },
        "node_lookup": node_lookup,
        "total_nodes": sum(len(b["nodes"]) for b in by_function.values()),
        "total_edges": sum(len(b["edges"]) for b in by_function.values()),
        "diagnostics": diagnostics,
    }


def trace_data_journey(
    nodes: list[dict[str, Any]],
    edges: list[dict[str, Any]],
    focus_node_id: str,
    *,
    max_depth: int = 24,
    max_nodes: int = 400,
) -> dict[str, Any]:
    """Compute upstream origin nodes, downstream destination nodes, and journey edges."""
    node_ids = {n["id"] for n in nodes}
    if focus_node_id not in node_ids:
        return {"upstream_ids": [], "downstream_ids": [], "journey_edge_ids": []}

    fwd: dict[str, list[dict[str, Any]]] = {}
    rev: dict[str, list[dict[str, Any]]] = {}
    for e in edges:
        fwd.setdefault(e["source"], []).append(e)
        rev.setdefault(e["target"], []).append(e)

    upstream: set[str] = set()
    journey_edges: set[str] = set()
    q: list[tuple[str, int]] = [(focus_node_id, 0)]
    visited = {focus_node_id}
    while q and len(visited) < max_nodes:
        cur, depth = q.pop(0)
        if depth >= max_depth:
            continue
        for e in rev.get(cur, []):
            journey_edges.add(e["id"])
            if e["source"] not in visited:
                visited.add(e["source"])
                upstream.add(e["source"])
                q.append((e["source"], depth + 1))

    downstream: set[str] = set()
    q = [(focus_node_id, 0)]
    visited_d = {focus_node_id}
    while q and len(visited_d) < max_nodes:
        cur, depth = q.pop(0)
        if depth >= max_depth:
            continue
        for e in fwd.get(cur, []):
            journey_edges.add(e["id"])
            if e["target"] not in visited_d:
                visited_d.add(e["target"])
                downstream.add(e["target"])
                q.append((e["target"], depth + 1))

    return {
        "upstream_ids": sorted(upstream),
        "downstream_ids": sorted(downstream),
        "journey_edge_ids": sorted(journey_edges),
    }
