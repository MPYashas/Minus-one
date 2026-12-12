import asyncio
import shutil
import tempfile
import unittest
import zipfile
from pathlib import Path

from fastapi import UploadFile

from app import store
from app.main import MAX_REQUEST_BYTES, RequestBodyLimitMiddleware, RequestBodyTooLarge
from app.models.schemas import AnalysisResult, Graph, MAX_GRAPH_EDGES, MAX_GRAPH_NODES, Node
from app.routers.ai import _build_context
from app.services.analyzer import analyze
from app.services.graph_builder import _build_knowledge_graph
from app.services.python_parser import MAX_SYMBOL_REFERENCES, parse_file
from app.services.repo_loader import (
    MAX_UPLOAD_BYTES,
    MAX_UPLOAD_MB,
    _safe_relative_path,
    cleanup_repository,
    load_from_zip,
)


class HardeningTests(unittest.TestCase):
    def test_windows_and_posix_archive_traversal_are_rejected(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / "repo"
            root.mkdir()
            for name in (
                "../../outside.txt",
                "..\\..\\outside.txt",
                "C:\\Windows\\system.ini",
                "/etc/passwd",
            ):
                with self.subTest(name=name):
                    with self.assertRaises(ValueError):
                        _safe_relative_path(root, name)

    def test_cleanup_does_not_return_unowned_paths(self):
        with tempfile.TemporaryDirectory() as tmp:
            unowned = Path(tmp)
            self.assertIsNone(cleanup_repository(unowned))

    def test_invalid_zip_returns_validation_error_and_closes_upload(self):
        async def run():
            with tempfile.TemporaryDirectory() as tmp:
                invalid = Path(tmp) / "invalid.zip"
                invalid.write_bytes(b"not a ZIP archive")
                with invalid.open("rb") as fp:
                    upload = UploadFile(filename="invalid.zip", file=fp)
                    with self.assertRaisesRegex(ValueError, "valid supported ZIP"):
                        await load_from_zip(upload)
                    self.assertTrue(upload.file.closed)

        asyncio.run(run())

    def test_zip_duplicate_paths_are_rejected_and_workspace_is_cleaned(self):
        async def run():
            with tempfile.TemporaryDirectory() as tmp:
                archive = Path(tmp) / "duplicate.zip"
                with zipfile.ZipFile(archive, "w") as zf:
                    zf.writestr("repo/main.py", "print('first')")
                    zf.writestr("repo/main.py", "print('second')")

                with archive.open("rb") as fp:
                    upload = UploadFile(filename="duplicate.zip", file=fp)
                    with self.assertRaises(ValueError):
                        await load_from_zip(upload)
                    self.assertTrue(upload.file.closed)

        asyncio.run(run())

    def test_body_limiter_rejects_chunked_body_over_configured_limit(self):
        async def run():
            body = b"abcdef"
            sent = []

            async def receive():
                nonlocal body
                if body:
                    chunk, body = body, b""
                    return {"type": "http.request", "body": chunk, "more_body": False}
                return {"type": "http.disconnect"}

            async def send(message):
                sent.append(message)

            async def downstream(scope, limited_receive, send):
                await limited_receive()

            middleware = RequestBodyLimitMiddleware(downstream, max_bytes=5)
            scope = {
                "type": "http",
                "path": "/api/upload",
                "method": "POST",
                "headers": [],
            }
            with self.assertRaises(RequestBodyTooLarge):
                await middleware(scope, receive, send)

        asyncio.run(run())

    def test_knowledge_graph_nodes_and_edges_are_bounded(self):
        file_info = {
            "file": "src/module.py",
            "module": "src.module",
            "classes": [
                {
                    "name": f"Class{index}",
                    "fqn": f"src.module.Class{index}",
                    "bases": [],
                    "methods": [],
                    "decorators": [],
                }
                for index in range(MAX_GRAPH_NODES + 100)
            ],
            "functions": [],
            "variables": [],
        }
        graph = _build_knowledge_graph([file_info])
        self.assertLessEqual(len(graph.nodes), MAX_GRAPH_NODES)
        self.assertLessEqual(len(graph.edges), MAX_GRAPH_EDGES)

    def test_python_parser_caps_extracted_symbols(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            source = root / "module.py"
            source.write_text(
                "\n".join(f"def function_{index}():\n    return {index}" for index in range(MAX_SYMBOL_REFERENCES + 50)),
                encoding="utf-8",
            )
            parsed = parse_file(source, root)
            self.assertLessEqual(len(parsed["functions"]), MAX_SYMBOL_REFERENCES)

    def test_session_store_enforces_byte_budget_and_recency(self):
        old_max_sessions = store.MAX_SESSIONS
        old_max_bytes = store.MAX_SESSION_BYTES
        try:
            with store._lock:
                store.sessions.clear()
                store._total_bytes = 0
            store.MAX_SESSIONS = 2
            store.MAX_SESSION_BYTES = 256

            store.save_session("first", {"value": "1"})
            store.save_session("second", {"value": "2"})
            self.assertEqual(store.get_session("first"), {"value": "1"})
            store.save_session("third", {"value": "3"})
            self.assertIsNone(store.get_session("second"))
            self.assertEqual(store.get_session("first"), {"value": "1"})
            self.assertEqual(store.get_session("third"), {"value": "3"})

            with self.assertRaises(store.SessionCapacityError):
                store.save_session("oversized", {"value": "x" * 512})
        finally:
            with store._lock:
                store.sessions.clear()
                store._total_bytes = 0
            store.MAX_SESSIONS = old_max_sessions
            store.MAX_SESSION_BYTES = old_max_bytes

    def test_ai_context_handles_method_dicts(self):
        result = AnalysisResult(
            summary={"file_count": 1, "class_count": 1, "function_count": 0, "import_count": 0, "languages": ["Python"]},
            architecture_map=Graph(nodes=[], edges=[]),
            dependency_graph=Graph(nodes=[], edges=[]),
            knowledge_graph=Graph(
                nodes=[
                    Node(
                        id="mod.MyClass",
                        label="MyClass",
                        type="class",
                        metadata={
                            "bases": ["BaseClass"],
                            "methods": [{"name": "run", "params": ["self"], "line": 10, "is_async": False}],
                        },
                    )
                ],
                edges=[],
            ),
        )
        context = _build_context(result)
        self.assertIn("mod.MyClass (extends BaseClass); methods: run", context)

    def _build_sized_zip(self, path: Path, target_bytes: int) -> None:
        chunk_size = 2 * 1024 * 1024  # stays within MAX_FILE_BYTES (2 MB) per entry
        payload = b"A" * chunk_size
        base_code = "def analyzed_fn():\n    return 42\n"

        # Build initial ZIP with placeholder padding entries, then tune the last entry for exact byte size
        with zipfile.ZipFile(path, "w", compression=zipfile.ZIP_STORED) as zf:
            zf.writestr("repo/main.py", base_code)

        base_size = path.stat().st_size
        needed = max(0, target_bytes - base_size)
        full_chunks = needed // chunk_size

        with zipfile.ZipFile(path, "w", compression=zipfile.ZIP_STORED) as zf:
            zf.writestr("repo/main.py", base_code)
            for idx in range(full_chunks):
                zf.writestr(f"repo/blob_{idx:03d}.bin", payload)

        remaining = target_bytes - path.stat().st_size
        if remaining > 0:
            # Measure overhead of adding one more entry so final file equals target_bytes
            probe = path.with_suffix(".probe.zip")
            shutil.copy2(path, probe)
            with zipfile.ZipFile(probe, "a", compression=zipfile.ZIP_STORED) as zf:
                zf.writestr("repo/blob_pad.bin", b"")
            entry_overhead = probe.stat().st_size - path.stat().st_size
            probe.unlink(missing_ok=True)
            pad_len = max(0, remaining - entry_overhead)
            with zipfile.ZipFile(path, "a", compression=zipfile.ZIP_STORED) as zf:
                zf.writestr("repo/blob_pad.bin", b"B" * pad_len)

    def test_zip_upload_allows_50_to_100mb_and_exact_100mb_and_rejects_over_100mb(self):
        self.assertEqual(MAX_UPLOAD_MB, 100)
        self.assertEqual(MAX_UPLOAD_BYTES, 100 * 1024 * 1024)

        async def run():
            with tempfile.TemporaryDirectory() as tmp:
                tmp_dir = Path(tmp)

                # 1. Between 50 MB and 100 MB (60 MB) -> accepted and analyzed
                zip_60 = tmp_dir / "repo_60mb.zip"
                self._build_sized_zip(zip_60, 60 * 1024 * 1024)
                self.assertGreater(zip_60.stat().st_size, 50 * 1024 * 1024)
                self.assertLess(zip_60.stat().st_size, MAX_UPLOAD_BYTES)
                with zip_60.open("rb") as fp:
                    repo_path = await load_from_zip(UploadFile(filename="repo_60mb.zip", file=fp))
                    try:
                        result, _sources, _index = analyze(repo_path)
                        self.assertEqual(result.summary["file_count"], 1)
                        self.assertEqual(result.summary["function_count"], 1)
                    finally:
                        shutil.rmtree(cleanup_repository(repo_path), ignore_errors=True)

                # 2. Exactly 100 MB (104,857,600 bytes) -> accepted
                zip_100 = tmp_dir / "repo_100mb.zip"
                self._build_sized_zip(zip_100, MAX_UPLOAD_BYTES)
                self.assertEqual(zip_100.stat().st_size, MAX_UPLOAD_BYTES)
                with zip_100.open("rb") as fp:
                    repo_path = await load_from_zip(UploadFile(filename="repo_100mb.zip", file=fp))
                    try:
                        self.assertTrue((repo_path / "main.py").is_file())
                    finally:
                        shutil.rmtree(cleanup_repository(repo_path), ignore_errors=True)

                # 3. Exceeding 100 MB (100 MB + 1 byte) -> rejected
                over_path = tmp_dir / "repo_over.zip"
                shutil.copy2(zip_100, over_path)
                with over_path.open("ab") as fp:
                    fp.write(b"X")
                self.assertEqual(over_path.stat().st_size, MAX_UPLOAD_BYTES + 1)
                with over_path.open("rb") as fp:
                    upload = UploadFile(filename="repo_over.zip", file=fp)
                    with self.assertRaisesRegex(ValueError, "100 MB upload limit"):
                        await load_from_zip(upload)
                    self.assertTrue(upload.file.closed)

        asyncio.run(run())

    def test_request_body_limiter_allows_100mb_upload_and_rejects_above_limit(self):
        self.assertGreaterEqual(MAX_REQUEST_BYTES, MAX_UPLOAD_BYTES + 5 * 1024 * 1024)

        async def run():
            sent = []
            called = False

            async def receive():
                return {"type": "http.request", "body": b"", "more_body": False}

            async def send(message):
                sent.append(message)

            async def downstream(_scope, _receive, _send):
                nonlocal called
                called = True

            middleware = RequestBodyLimitMiddleware(downstream, max_bytes=MAX_REQUEST_BYTES)

            # 100 MB ZIP + multipart overhead should pass
            ok_scope = {
                "type": "http",
                "path": "/api/upload",
                "method": "POST",
                "headers": [(b"content-length", str(MAX_UPLOAD_BYTES + 1024).encode())],
            }
            await middleware(ok_scope, receive, send)
            self.assertTrue(called)
            self.assertEqual(sent, [])

            # Above MAX_REQUEST_BYTES -> 413
            called = False
            over_scope = {
                "type": "http",
                "path": "/api/upload",
                "method": "POST",
                "headers": [(b"content-length", str(MAX_REQUEST_BYTES + 1).encode())],
            }
            await middleware(over_scope, receive, send)
            self.assertFalse(called)
            self.assertEqual(sent[0]["status"], 413)

        asyncio.run(run())


if __name__ == "__main__":
    unittest.main()
