import json
import logging
import os
import re
import shutil
import stat
import subprocess
import tempfile
import threading
import time
import urllib.error
import urllib.request
import zipfile
import zlib
from pathlib import Path, PurePosixPath, PureWindowsPath

from fastapi import UploadFile
from starlette.concurrency import run_in_threadpool

logger = logging.getLogger(__name__)

MAX_UPLOAD_MB = 100
MAX_UPLOAD_BYTES = MAX_UPLOAD_MB * 1024 * 1024
MAX_EXTRACTED_BYTES = 250 * 1024 * 1024
MAX_EXTRACTED_FILES = 5000
MAX_FILE_BYTES = 2 * 1024 * 1024
MAX_GITHUB_CLONE_SECONDS = 120
DEFAULT_MAX_GITHUB_REPO_MB = 250
GITHUB_METADATA_TIMEOUT_SECONDS = 5.0

GITHUB_RE = re.compile(
    r"^https://github\.com/([A-Za-z0-9_.-]+)/([A-Za-z0-9_.-]+?)(?:\.git)?$"
)


def _safe_relative_path(root: Path, member_name: str) -> Path:
    """Resolve a ZIP path and reject POSIX and Windows traversal forms."""
    if (
        not member_name
        or "\x00" in member_name
        or "\\" in member_name
        or PurePosixPath(member_name).is_absolute()
        or PureWindowsPath(member_name).is_absolute()
        or PureWindowsPath(member_name).drive
        or ".." in PurePosixPath(member_name).parts
    ):
        raise ValueError("Archive contains an unsafe path.")

    root_resolved = root.resolve()
    candidate = (root_resolved / member_name).resolve()
    if candidate != root_resolved and root_resolved not in candidate.parents:
        raise ValueError("Archive contains an unsafe path.")
    return candidate


_TEMP_PREFIX = "codeatlas_"
_TEMP_ROOT_MARKER = ".codeatlas-root"
_TEMP_LOCK_FILE = ".codeatlas-lock"
_active_temp_roots: set[Path] = set()
_temp_roots_lock = threading.Lock()
_cleanup_lock = threading.Lock()


def _register_temp_root(tmp_dir: Path) -> None:
    resolved = tmp_dir.resolve()
    (resolved / _TEMP_ROOT_MARKER).touch()
    lock_payload = json.dumps({"pid": os.getpid(), "created_at": time.time()})
    (resolved / _TEMP_LOCK_FILE).write_text(lock_payload, encoding="utf-8")
    with _temp_roots_lock:
        _active_temp_roots.add(resolved)


def _unregister_temp_root(tmp_dir: Path) -> None:
    try:
        resolved = tmp_dir.resolve()
    except OSError:
        resolved = tmp_dir
    with _temp_roots_lock:
        _active_temp_roots.discard(resolved)


def _is_pid_alive(pid: int) -> bool | None:
    """Return True if process is alive, False if dead, or None if uncertain."""
    if pid <= 0:
        return False
    if os.name == "nt":
        try:
            import ctypes

            PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
            STILL_ACTIVE = 259
            kernel32 = ctypes.windll.kernel32
            handle = kernel32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, pid)
            if not handle:
                err = kernel32.GetLastError()
                if err == 5:  # ERROR_ACCESS_DENIED -> process exists
                    return True
                if err == 87:  # ERROR_INVALID_PARAMETER -> no such PID
                    return False
                return None
            try:
                exit_code = ctypes.c_ulong()
                if kernel32.GetExitCodeProcess(handle, ctypes.byref(exit_code)):
                    return exit_code.value == STILL_ACTIVE
                return None
            finally:
                kernel32.CloseHandle(handle)
        except Exception:
            return None
    try:
        os.kill(pid, 0)
        return True
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    except OSError:
        return None


def _has_active_temp_lock(candidate: Path) -> bool:
    """Return True if candidate is in active use or its lock state is uncertain."""
    with _temp_roots_lock:
        if candidate in _active_temp_roots:
            return True

    lock_file = candidate / _TEMP_LOCK_FILE
    if not lock_file.exists():
        return False
    if lock_file.is_symlink() or not lock_file.is_file():
        return True

    try:
        raw = json.loads(lock_file.read_text(encoding="utf-8"))
        pid = int(raw.get("pid", 0))
    except Exception:
        return True

    if pid <= 0:
        return True

    alive = _is_pid_alive(pid)
    # Preserve if alive OR uncertain (None)
    return alive is not False


async def load_from_zip(upload_file: UploadFile) -> Path:
    """Stream an upload to disk, then extract it off the event loop."""
    tmp_dir = Path(tempfile.mkdtemp(prefix=_TEMP_PREFIX))
    zip_path = tmp_dir / "repo.zip"
    repo_dir = tmp_dir / "repo"
    _register_temp_root(tmp_dir)

    try:
        size = 0
        with zip_path.open("wb") as out:
            while chunk := await upload_file.read(1024 * 1024):
                size += len(chunk)
                if size > MAX_UPLOAD_BYTES:
                    raise ValueError(f"ZIP exceeds the {MAX_UPLOAD_MB} MB upload limit.")
                out.write(chunk)

        return await run_in_threadpool(_extract_zip_archive, zip_path, repo_dir)
    except Exception:
        _unregister_temp_root(tmp_dir)
        shutil.rmtree(tmp_dir, ignore_errors=True)
        raise
    finally:
        await upload_file.close()


def _extract_zip_archive(zip_path: Path, repo_dir: Path) -> Path:
    tmp_dir = zip_path.parent
    try:
        with zipfile.ZipFile(zip_path, "r") as archive:
            infos = archive.infolist()
            if len(infos) > MAX_EXTRACTED_FILES:
                raise ValueError("ZIP contains too many entries.")

            total_uncompressed = sum(max(0, info.file_size) for info in infos)
            if total_uncompressed > MAX_EXTRACTED_BYTES:
                raise ValueError("ZIP expands beyond the 250 MB extraction limit.")

            repo_dir.mkdir()
            extracted = 0
            seen_paths: set[str] = set()

            for info in infos:
                target = _safe_relative_path(repo_dir, info.filename)
                relative_key = target.relative_to(repo_dir.resolve()).as_posix()
                if relative_key in seen_paths:
                    raise ValueError("ZIP contains duplicate paths.")
                seen_paths.add(relative_key)

                if info.flag_bits & 0x1:
                    raise ValueError("Encrypted ZIP entries are not supported.")

                mode = (info.external_attr >> 16) & 0o170000
                if mode not in {0, stat.S_IFREG, stat.S_IFDIR}:
                    raise ValueError("ZIP contains an unsupported special file.")

                if info.is_dir():
                    target.mkdir(parents=True, exist_ok=True)
                    continue

                if info.file_size > MAX_FILE_BYTES:
                    raise ValueError(
                        "ZIP contains a file larger than the 2 MB analysis limit."
                    )

                target.parent.mkdir(parents=True, exist_ok=True)
                with archive.open(info, "r") as source, target.open("xb") as dest:
                    while chunk := source.read(1024 * 1024):
                        extracted += len(chunk)
                        if extracted > MAX_EXTRACTED_BYTES:
                            raise ValueError("ZIP exceeds the extraction limit.")
                        dest.write(chunk)

        return _normalize_repo_root(repo_dir)
    except (zipfile.BadZipFile, EOFError, zlib.error, NotImplementedError) as exc:
        _unregister_temp_root(tmp_dir)
        shutil.rmtree(tmp_dir, ignore_errors=True)
        raise ValueError("Uploaded file is not a valid supported ZIP archive.") from exc
    except Exception:
        _unregister_temp_root(tmp_dir)
        shutil.rmtree(tmp_dir, ignore_errors=True)
        raise


def _max_github_repo_mb() -> int:
    raw = os.getenv("MINUSONE_MAX_GITHUB_REPO_MB", str(DEFAULT_MAX_GITHUB_REPO_MB)).strip()
    try:
        val = int(raw)
    except (TypeError, ValueError):
        return DEFAULT_MAX_GITHUB_REPO_MB
    return max(1, val)


def _check_github_repo_size(owner: str, repo: str, *, max_mb: int | None = None) -> None:
    """Query GitHub REST API for repository size (in KB) before cloning.

    Rejects repositories exceeding ``max_mb`` * 1024 KB. On API failures
    (403/429 rate limits, 404, network timeouts, or invalid metadata), logs a
    diagnostic and falls through so existing clone behavior is preserved.
    """
    limit_mb = _max_github_repo_mb() if max_mb is None else max(1, int(max_mb))
    api_url = f"https://api.github.com/repos/{owner}/{repo}"
    req = urllib.request.Request(
        api_url,
        headers={
            "Accept": "application/vnd.github+json",
            "User-Agent": "MinusOne-RepoLoader",
        },
        method="GET",
    )
    try:
        with urllib.request.urlopen(req, timeout=GITHUB_METADATA_TIMEOUT_SECONDS) as resp:
            payload = json.loads(resp.read().decode("utf-8", errors="replace"))
    except urllib.error.HTTPError as exc:
        if exc.code in (403, 429):
            logger.warning("GitHub metadata rate-limited (HTTP %s) for %s/%s; proceeding to clone.", exc.code, owner, repo)
        elif exc.code == 404:
            logger.warning("GitHub metadata returned 404 for %s/%s; proceeding to clone.", owner, repo)
        else:
            logger.warning("GitHub metadata lookup failed (HTTP %s) for %s/%s; proceeding to clone.", exc.code, owner, repo)
        return
    except (urllib.error.URLError, TimeoutError, OSError, ValueError) as exc:
        logger.warning("GitHub metadata lookup unavailable for %s/%s (%s); proceeding to clone.", owner, repo, type(exc).__name__)
        return

    if not isinstance(payload, dict):
        logger.warning("Invalid GitHub metadata payload for %s/%s; proceeding to clone.", owner, repo)
        return

    size_kb = payload.get("size")
    if isinstance(size_kb, bool) or not isinstance(size_kb, (int, float)) or size_kb < 0:
        logger.warning("Missing or invalid 'size' in GitHub metadata for %s/%s; proceeding to clone.", owner, repo)
        return

    limit_kb = limit_mb * 1024
    if size_kb > limit_kb:
        size_mb = size_kb / 1024.0
        raise ValueError(
            f"Repository '{owner}/{repo}' is too large ({size_mb:.1f} MB) for the current hosted "
            f"analysis tier (maximum supported: {limit_mb} MB). Exceptionally large repositories are "
            f"not supported; please use a smaller repository or upload a targeted source ZIP."
        )


def load_from_github(url: str) -> Path:
    """Clone a public GitHub repository with prompts and inherited Git config disabled."""
    clean_url = url.strip().rstrip("/")
    match = GITHUB_RE.fullmatch(clean_url)
    if not match:
        raise ValueError(
            "Only public https://github.com/OWNER/REPOSITORY URLs are supported."
        )

    owner, repo = match.groups()
    if owner in {".", ".."} or repo in {".", ".."}:
        raise ValueError("Invalid GitHub owner or repository name.")

    _check_github_repo_size(owner, repo)

    tmp_dir = Path(tempfile.mkdtemp(prefix=_TEMP_PREFIX))
    _register_temp_root(tmp_dir)
    repo_dir = tmp_dir / f"{owner}-{repo}"
    clone_url = f"https://github.com/{owner}/{repo}.git"

    env = os.environ.copy()
    env.update({
        "GIT_TERMINAL_PROMPT": "0",
        "GIT_CONFIG_NOSYSTEM": "1",
        "GIT_CONFIG_GLOBAL": os.devnull,
        "GIT_LFS_SKIP_SMUDGE": "1",
    })
    for key in (
        "GIT_ASKPASS", "SSH_ASKPASS", "GIT_DIR", "GIT_WORK_TREE",
        "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES",
        "GIT_CONFIG_PARAMETERS", "GIT_CONFIG_COUNT", "GIT_TRACE",
        "GIT_TRACE_PACKET", "GIT_TRACE_PERFORMANCE", "GIT_CURL_VERBOSE",
    ):
        env.pop(key, None)

    try:
        subprocess.run(
            [
                "git", "-c", "protocol.file.allow=never",
                "-c", "protocol.ext.allow=never",
                "clone", "--depth", "1", "--single-branch", "--no-tags",
                clone_url, str(repo_dir),
            ],
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            timeout=MAX_GITHUB_CLONE_SECONDS,
            env=env,
        )
        return repo_dir
    except subprocess.TimeoutExpired as exc:
        _unregister_temp_root(tmp_dir)
        shutil.rmtree(tmp_dir, ignore_errors=True)
        raise TimeoutError("GitHub repository clone timed out.") from exc
    except (OSError, subprocess.CalledProcessError) as exc:
        _unregister_temp_root(tmp_dir)
        shutil.rmtree(tmp_dir, ignore_errors=True)
        raise ValueError("GitHub repository could not be cloned.") from exc
    except Exception:
        _unregister_temp_root(tmp_dir)
        shutil.rmtree(tmp_dir, ignore_errors=True)
        raise


def cleanup_repository(repo_path: Path) -> Path | None:
    """Return a temporary directory only when its ownership marker is present."""
    path = repo_path.resolve()
    for candidate in (path, *path.parents):
        if (candidate / _TEMP_ROOT_MARKER).is_file():
            _unregister_temp_root(candidate)
            return candidate
    return None


def cleanup_stale_temp_repos(
    *,
    max_age_seconds: float = 3600.0,
    temp_root: Path | None = None,
) -> dict[str, int]:
    """Safely remove stale, unreferenced MinusOne temp directories at startup."""
    base_dir = (temp_root or Path(tempfile.gettempdir())).resolve()
    if not base_dir.is_dir():
        return {"removed": 0, "preserved": 0, "errors": 0}

    now = time.time()
    removed = 0
    preserved = 0
    errors = 0

    with _cleanup_lock:
        try:
            with os.scandir(base_dir) as it:
                entries = list(it)
        except OSError as exc:
            logger.warning("Failed to scan temporary directory (%s)", type(exc).__name__)
            return {"removed": 0, "preserved": 0, "errors": 1}

        for entry in entries:
            if not entry.name.startswith(_TEMP_PREFIX):
                continue
            try:
                if entry.is_symlink() or not entry.is_dir(follow_symlinks=False):
                    preserved += 1
                    continue
                candidate = Path(entry.path).resolve()
                if candidate.parent != base_dir:
                    preserved += 1
                    continue
                marker = candidate / _TEMP_ROOT_MARKER
                if marker.is_symlink() or not marker.is_file():
                    preserved += 1
                    continue
                if _has_active_temp_lock(candidate):
                    preserved += 1
                    continue
                mtime = entry.stat(follow_symlinks=False).st_mtime
                if (now - mtime) < max_age_seconds:
                    preserved += 1
                    continue
                shutil.rmtree(candidate)
                removed += 1
            except FileNotFoundError:
                continue
            except OSError as exc:
                errors += 1
                logger.warning("Failed to clean stale temp repo (%s)", type(exc).__name__)

    if removed or errors:
        logger.info(
            "Temporary repository cleanup: removed=%d preserved=%d errors=%d",
            removed,
            preserved,
            errors,
        )
    return {"removed": removed, "preserved": preserved, "errors": errors}


def _normalize_repo_root(repo_dir: Path) -> Path:
    children = [path for path in repo_dir.iterdir() if not path.is_symlink()]
    if len(children) == 1 and children[0].is_dir():
        return children[0]
    return repo_dir
