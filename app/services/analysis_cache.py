"""Fingerprint-keyed cache for unified MinusOne repository intelligence bundles."""

from __future__ import annotations

import hashlib
import json
import os
import tempfile
import threading
from collections import OrderedDict
from pathlib import Path
from typing import Any

from app.models.schemas import AnalysisResult

ANALYZER_VERSION = "2.4.0"
MAX_MEMORY_CACHE = 8
MAX_MEMORY_CACHE_BYTES = 24 * 1024 * 1024
MAX_MEMORY_CACHE_ENTRY_BYTES = 8 * 1024 * 1024
MAX_DISK_CACHE_BYTES = 16 * 1024 * 1024
CACHE_DIR = Path(tempfile.gettempdir()) / "minusone_intelligence_cache"

_mem_cache: OrderedDict[str, dict[str, Any]] = OrderedDict()
_mem_cache_sizes: dict[str, int] = {}
_mem_cache_bytes = 0
_cache_lock = threading.RLock()


def compute_repo_fingerprint(repo_path: Path, repo_name: str = "") -> str:
    """Compute a deterministic SHA-256 fingerprint over file paths and contents."""
    hasher = hashlib.sha256()
    hasher.update(ANALYZER_VERSION.encode("utf-8"))
    hasher.update(b"\x00")
    hasher.update((repo_name or "").encode("utf-8"))
    hasher.update(b"\x00")

    ignored_dirs = {
        ".git",
        "node_modules",
        "__pycache__",
        ".venv",
        "venv",
        "dist",
        "build",
        ".pytest_cache",
        ".ruff_cache",
    }

    entries: list[Path] = []
    for root, dirs, files in os.walk(repo_path):
        dirs[:] = sorted(d for d in dirs if d not in ignored_dirs)
        for fname in sorted(files):
            entries.append(Path(root) / fname)

    for fpath in entries:
        try:
            rel = fpath.relative_to(repo_path).as_posix()
            hasher.update(rel.encode("utf-8", errors="ignore"))
            hasher.update(b"\x00")
            stat = fpath.stat()
            if stat.st_size <= 2 * 1024 * 1024:
                hasher.update(fpath.read_bytes())
            else:
                hasher.update(str(stat.st_size).encode("utf-8"))
            hasher.update(b"\x00")
        except OSError:
            continue

    return hasher.hexdigest()


def _disk_path(fingerprint: str) -> Path:
    return CACHE_DIR / f"{fingerprint}.json"


def _validate_bundle(bundle: dict[str, Any]) -> bool:
    if not isinstance(bundle, dict):
        return False
    if bundle.get("analyzer_version") != ANALYZER_VERSION:
        return False
    required = {
        "analysis_result",
        "sources",
        "file_index",
        "workflows",
        "dataflow",
        "simplification",
        "insights",
        "workspace_readiness",
    }
    return required.issubset(bundle.keys())


def _put_mem_cache_locked(
    fingerprint: str, bundle: dict[str, Any], size_bytes: int
) -> bool:
    """Insert bundle into _mem_cache under _cache_lock if within entry & total byte caps."""
    global _mem_cache_bytes

    prev_size = _mem_cache_sizes.pop(fingerprint, 0)
    if fingerprint in _mem_cache:
        _mem_cache.pop(fingerprint, None)
        _mem_cache_bytes = max(0, _mem_cache_bytes - prev_size)

    if size_bytes > MAX_MEMORY_CACHE_ENTRY_BYTES or size_bytes > MAX_MEMORY_CACHE_BYTES:
        return False

    while _mem_cache and (
        len(_mem_cache) >= MAX_MEMORY_CACHE
        or _mem_cache_bytes + size_bytes > MAX_MEMORY_CACHE_BYTES
    ):
        evicted_fp, _ = _mem_cache.popitem(last=False)
        _mem_cache_bytes = max(
            0, _mem_cache_bytes - _mem_cache_sizes.pop(evicted_fp, 0)
        )

    _mem_cache[fingerprint] = bundle
    _mem_cache_sizes[fingerprint] = size_bytes
    _mem_cache_bytes += size_bytes
    return True


def get_cached_bundle(fingerprint: str) -> dict[str, Any] | None:
    if not fingerprint:
        return None
    with _cache_lock:
        mem = _mem_cache.get(fingerprint)
        if mem is not None and _validate_bundle(mem):
            _mem_cache.move_to_end(fingerprint)
            return mem

    path = _disk_path(fingerprint)
    if path.is_file():
        try:
            raw_bytes = path.read_bytes()
            size_bytes = len(raw_bytes)
            parsed = json.loads(raw_bytes.decode("utf-8"))
            del raw_bytes
            if _validate_bundle(parsed):
                parsed["analysis_result"] = AnalysisResult.model_validate(
                    parsed["analysis_result"]
                )
                with _cache_lock:
                    _put_mem_cache_locked(fingerprint, parsed, size_bytes)
                return parsed
        except Exception:
            try:
                path.unlink(missing_ok=True)
            except OSError:
                pass
    return None


def save_cached_bundle(fingerprint: str, bundle: dict[str, Any]) -> bool:
    if not fingerprint or not _validate_bundle(bundle):
        return False

    try:
        serializable = dict(bundle)
        res = serializable["analysis_result"]
        serializable["analysis_result"] = (
            res.model_dump() if hasattr(res, "model_dump") else res
        )
        encoded_bytes = json.dumps(
            serializable, separators=(",", ":"), default=str
        ).encode("utf-8")
        del serializable
        size_bytes = len(encoded_bytes)

        with _cache_lock:
            _put_mem_cache_locked(fingerprint, bundle, size_bytes)

        if size_bytes <= MAX_DISK_CACHE_BYTES:
            CACHE_DIR.mkdir(parents=True, exist_ok=True)
            _disk_path(fingerprint).write_bytes(encoded_bytes)
        del encoded_bytes
        return True
    except Exception:
        return False


def invalidate_cache(fingerprint: str | None = None) -> None:
    global _mem_cache_bytes
    with _cache_lock:
        if fingerprint:
            _mem_cache.pop(fingerprint, None)
            _mem_cache_bytes = max(
                0, _mem_cache_bytes - _mem_cache_sizes.pop(fingerprint, 0)
            )
            try:
                _disk_path(fingerprint).unlink(missing_ok=True)
            except OSError:
                pass
        else:
            _mem_cache.clear()
            _mem_cache_sizes.clear()
            _mem_cache_bytes = 0
            if CACHE_DIR.is_dir():
                for item in CACHE_DIR.glob("*.json"):
                    try:
                        item.unlink(missing_ok=True)
                    except OSError:
                        pass
