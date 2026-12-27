"""Focused tests for pre-clone GitHub repository size protection."""

from __future__ import annotations

import io
import json
import shutil
import unittest
import urllib.error
from pathlib import Path
from unittest.mock import MagicMock, patch

from app.services import repo_loader


def _mock_urlopen_json(payload: object):
    resp = MagicMock()
    resp.read.return_value = json.dumps(payload).encode("utf-8")
    resp.__enter__.return_value = resp
    resp.__exit__.return_value = False
    return resp


class GitHubRepoSizeGuardTests(unittest.TestCase):
    def test_repo_below_threshold_clones(self):
        with (
            patch("app.services.repo_loader.urllib.request.urlopen", return_value=_mock_urlopen_json({"size": 12_000})),
            patch("app.services.repo_loader.subprocess.run") as mock_run,
        ):
            repo_dir = repo_loader.load_from_github("https://github.com/pallets/flask")
            try:
                mock_run.assert_called_once()
                self.assertEqual(mock_run.call_args.kwargs["timeout"], repo_loader.MAX_GITHUB_CLONE_SECONDS)
            finally:
                shutil.rmtree(repo_dir.parent, ignore_errors=True)

    def test_repo_exactly_at_threshold_clones(self):
        exact_kb = 250 * 1024
        with (
            patch("app.services.repo_loader.urllib.request.urlopen", return_value=_mock_urlopen_json({"size": exact_kb})),
            patch("app.services.repo_loader.subprocess.run") as mock_run,
        ):
            repo_dir = repo_loader.load_from_github("https://github.com/org/at-limit")
            try:
                mock_run.assert_called_once()
            finally:
                shutil.rmtree(repo_dir.parent, ignore_errors=True)

    def test_repo_above_threshold_rejected_before_clone(self):
        oversized_kb = 250 * 1024 + 1
        with (
            patch("app.services.repo_loader.urllib.request.urlopen", return_value=_mock_urlopen_json({"size": oversized_kb})),
            patch("app.services.repo_loader.subprocess.run") as mock_run,
        ):
            with self.assertRaises(ValueError) as ctx:
                repo_loader.load_from_github("https://github.com/torvalds/linux")
            mock_run.assert_not_called()
            msg = str(ctx.exception)
            self.assertIn("250.0 MB", msg)
            self.assertIn("250 MB", msg)
            self.assertIn("targeted source ZIP", msg)
            self.assertNotIn("C:\\", msg)
            self.assertNotIn("/tmp", msg)

    def test_configurable_threshold_env_var(self):
        with (
            patch.dict("os.environ", {"MINUSONE_MAX_GITHUB_REPO_MB": "50"}),
            patch("app.services.repo_loader.urllib.request.urlopen", return_value=_mock_urlopen_json({"size": 60 * 1024})),
            patch("app.services.repo_loader.subprocess.run") as mock_run,
        ):
            with self.assertRaises(ValueError) as ctx:
                repo_loader.load_from_github("https://github.com/org/medium")
            mock_run.assert_not_called()
            self.assertIn("50 MB", str(ctx.exception))

    def test_github_api_404_falls_through_to_clone(self):
        err = urllib.error.HTTPError("https://api.github.com/repos/a/b", 404, "Not Found", {}, io.BytesIO())
        with (
            patch("app.services.repo_loader.urllib.request.urlopen", side_effect=err),
            patch("app.services.repo_loader.subprocess.run") as mock_run,
        ):
            repo_dir = repo_loader.load_from_github("https://github.com/a/b")
            try:
                mock_run.assert_called_once()
            finally:
                shutil.rmtree(repo_dir.parent, ignore_errors=True)

    def test_github_api_rate_limit_403_and_429_fall_through_to_clone(self):
        for code in (403, 429):
            err = urllib.error.HTTPError("https://api.github.com/repos/a/b", code, "Rate Limit", {}, io.BytesIO())
            with (
                patch("app.services.repo_loader.urllib.request.urlopen", side_effect=err),
                patch("app.services.repo_loader.subprocess.run") as mock_run,
            ):
                repo_dir = repo_loader.load_from_github("https://github.com/a/b")
                try:
                    mock_run.assert_called_once()
                finally:
                    shutil.rmtree(repo_dir.parent, ignore_errors=True)

    def test_github_api_network_timeout_falls_through_to_clone(self):
        with (
            patch("app.services.repo_loader.urllib.request.urlopen", side_effect=TimeoutError("timed out")),
            patch("app.services.repo_loader.subprocess.run") as mock_run,
        ):
            repo_dir = repo_loader.load_from_github("https://github.com/a/b")
            try:
                mock_run.assert_called_once()
            finally:
                shutil.rmtree(repo_dir.parent, ignore_errors=True)

    def test_invalid_or_missing_size_metadata_falls_through_to_clone(self):
        for bad_payload in ({}, {"size": None}, {"size": "big"}, {"size": -5}, {"size": True}, ["not-dict"]):
            with (
                patch("app.services.repo_loader.urllib.request.urlopen", return_value=_mock_urlopen_json(bad_payload)),
                patch("app.services.repo_loader.subprocess.run") as mock_run,
            ):
                repo_dir = repo_loader.load_from_github("https://github.com/a/b")
                try:
                    mock_run.assert_called_once()
                finally:
                    shutil.rmtree(Path(repo_dir).parent, ignore_errors=True)
