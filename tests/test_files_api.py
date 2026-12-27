import tempfile
import unittest
from pathlib import Path

from fastapi import HTTPException

from app import source_store, store
from app.routers import files
from app.services.analyzer import analyze
from app.services.session_persistence import hash_owner_token

SID = "22222222-2222-2222-2222-222222222222"
TOKEN = "test-files-api-token-123456"


class FilesApiTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        d = Path(tempfile.mkdtemp()) / "repo"
        (d / "app").mkdir(parents=True)
        (d / "app" / "main.py").write_text(
            "import os\n\nif __name__ == '__main__':\n    pass\n",
            encoding="utf-8",
        )
        (d / "app" / "helpers.py").write_text("X = 1\n", encoding="utf-8")
        (d / "ui").mkdir()
        (d / "ui" / "index.tsx").write_text("export const C = 1;\n", encoding="utf-8")
        (d / "README.md").write_text("# readme\n", encoding="utf-8")

        result, sources, index = analyze(d)
        store.save_session(SID, result, owner_token_hash=hash_owner_token(TOKEN))
        source_store.save_sources(SID, sources, index)

    def test_file_index_lists_all_viewable_files(self):
        data = files.list_files(SID, client_token=TOKEN)
        paths = {f["path"] for f in data["files"]}
        self.assertIn("app/main.py", paths)
        self.assertIn("app/helpers.py", paths)
        self.assertIn("ui/index.tsx", paths)
        self.assertIn("README.md", paths)
        for entry in data["files"]:
            self.assertIn("name", entry)
            self.assertIn("dir", entry)
            self.assertIn("language", entry)
            self.assertIn("is_entry_point", entry)

    def test_source_retrieval_returns_actual_content(self):
        src = files.get_source(SID, path="app/main.py", client_token=TOKEN)
        self.assertEqual(src["language"], "python")
        self.assertIn("__name__", src["content"])
        self.assertGreater(src["line_count"], 2)

    def test_source_rejects_absolute_paths(self):
        for bad in ("/etc/passwd", "C:\\Windows\\win.ini"):
            with self.subTest(bad=bad):
                with self.assertRaises(HTTPException) as ctx:
                    files.get_source(SID, path=bad, client_token=TOKEN)
                self.assertEqual(ctx.exception.status_code, 400)

    def test_source_rejects_traversal(self):
        for bad in ("../outside.py", "..\\..\\outside.py", "app/../../x.py", "a//b.py", "."):
            with self.subTest(bad=bad):
                with self.assertRaises(HTTPException) as ctx:
                    files.get_source(SID, path=bad, client_token=TOKEN)
                self.assertIn(ctx.exception.status_code, (400, 404))

    def test_unknown_source_returns_404(self):
        with self.assertRaises(HTTPException) as ctx:
            files.get_source(SID, path="app/missing.py", client_token=TOKEN)
        self.assertEqual(ctx.exception.status_code, 404)

    def test_expired_session_returns_404(self):
        with self.assertRaises(HTTPException) as ctx:
            files.list_files("33333333-3333-3333-3333-333333333333", client_token=TOKEN)
        self.assertEqual(ctx.exception.status_code, 404)


if __name__ == "__main__":
    unittest.main()
