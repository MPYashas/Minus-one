"""Lightweight static metadata extractors for Go, Rust, and C# project files.

Does not execute build scripts, procedural macros, NuGet restores, or MSBuild
targets. Enforces strict read-size bounds and safe XML parsing.
"""

from __future__ import annotations

import re
import xml.etree.ElementTree as ET
from pathlib import Path, PurePosixPath
from typing import Any

MAX_METADATA_FILE_BYTES = 1024 * 1024  # 1 MB safety cap

_GO_MODULE_RE = re.compile(r"^\s*module\s+(\S+)", re.MULTILINE)
_GO_VERSION_RE = re.compile(r"^\s*go\s+([0-9]+(?:\.[0-9]+)*)", re.MULTILINE)
_GO_REQUIRE_LINE_RE = re.compile(r"^\s*(\S+)\s+(\S+)(\s*//\s*indirect)?\s*$")
_GO_REQUIRE_SINGLE_RE = re.compile(r"^\s*require\s+(\S+)\s+(\S+)(\s*//\s*indirect)?", re.MULTILINE)
_GO_REQUIRE_BLOCK_RE = re.compile(r"require\s*\((.*?)\)", re.DOTALL)

_SLN_PROJECT_RE = re.compile(
    r'Project\([^)]+\)\s*=\s*"([^"]+)"\s*,\s*"([^"]+)"',
)


def _safe_read_text(path: Path) -> str | None:
    try:
        if path.stat(follow_symlinks=False).st_size > MAX_METADATA_FILE_BYTES:
            return None
        return path.read_text(encoding="utf-8", errors="ignore")
    except OSError:
        return None


def _rel_dir_posix(filepath: Path, repo_root: Path) -> str:
    try:
        rel = filepath.relative_to(repo_root).as_posix()
        parent = PurePosixPath(rel).parent.as_posix()
        return "" if parent == "." else parent
    except ValueError:
        return ""


def parse_go_mod(filepath: Path, repo_root: Path) -> dict[str, Any] | None:
    text = _safe_read_text(filepath)
    if text is None:
        return None
    rel = filepath.relative_to(repo_root).as_posix()
    mod_match = _GO_MODULE_RE.search(text)
    ver_match = _GO_VERSION_RE.search(text)
    module_path = mod_match.group(1).strip('"') if mod_match else None
    go_version = ver_match.group(1) if ver_match else None

    requires: list[dict[str, Any]] = []
    seen: set[str] = set()
    for block in _GO_REQUIRE_BLOCK_RE.findall(text):
        for line in block.splitlines():
            clean = line.strip()
            if not clean or clean.startswith("//"):
                continue
            m = _GO_REQUIRE_LINE_RE.match(clean)
            if m and m.group(1) not in seen:
                seen.add(m.group(1))
                requires.append({
                    "module": m.group(1),
                    "version": m.group(2),
                    "indirect": bool(m.group(3)),
                })
    for m in _GO_REQUIRE_SINGLE_RE.finditer(text):
        mod = m.group(1)
        if mod != "(" and mod not in seen:
            seen.add(mod)
            requires.append({
                "module": mod,
                "version": m.group(2),
                "indirect": bool(m.group(3)),
            })

    return {
        "file": rel,
        "dir": _rel_dir_posix(filepath, repo_root),
        "module": module_path,
        "go_version": go_version,
        "requires": requires[:200],
    }


def _parse_toml_dict(text: str) -> dict[str, Any] | None:
    try:
        import tomllib

        return tomllib.loads(text)
    except Exception:
        return None


def parse_cargo_toml(filepath: Path, repo_root: Path) -> dict[str, Any] | None:
    text = _safe_read_text(filepath)
    if text is None:
        return None
    rel = filepath.relative_to(repo_root).as_posix()
    data = _parse_toml_dict(text)

    if isinstance(data, dict):
        pkg = data.get("package") or {}
        ws = data.get("workspace") or {}
        deps = data.get("dependencies") or {}
        dev_deps = data.get("dev-dependencies") or {}
        features = data.get("features") or {}
        return {
            "file": rel,
            "dir": _rel_dir_posix(filepath, repo_root),
            "name": pkg.get("name"),
            "version": pkg.get("version"),
            "edition": pkg.get("edition"),
            "workspace_members": [str(m) for m in (ws.get("members") or [])][:100],
            "dependencies": sorted(str(k) for k in deps.keys())[:200],
            "dev_dependencies": sorted(str(k) for k in dev_deps.keys())[:200],
            "features": sorted(str(k) for k in features.keys())[:100],
        }

    # Regex fallback for Python 3.10 or slightly malformed TOML
    name_m = re.search(r'(?m)^\s*name\s*=\s*"([^"]+)"', text)
    ver_m = re.search(r'(?m)^\s*version\s*=\s*"([^"]+)"', text)
    return {
        "file": rel,
        "dir": _rel_dir_posix(filepath, repo_root),
        "name": name_m.group(1) if name_m else None,
        "version": ver_m.group(1) if ver_m else None,
        "edition": None,
        "workspace_members": [],
        "dependencies": [],
        "dev_dependencies": [],
        "features": [],
    }


def _strip_xml_ns(tag: str) -> str:
    return tag.split("}", 1)[-1] if "}" in tag else tag


def parse_csproj(filepath: Path, repo_root: Path) -> dict[str, Any] | None:
    text = _safe_read_text(filepath)
    if text is None:
        return None
    # Guard against XML entity expansion bombs
    if "<!ENTITY" in text.upper() or "<!DOCTYPE" in text.upper():
        return None
    rel = filepath.relative_to(repo_root).as_posix()
    dir_posix = _rel_dir_posix(filepath, repo_root)

    try:
        root = ET.fromstring(text)
    except ET.ParseError:
        return {
            "file": rel,
            "dir": dir_posix,
            "name": filepath.stem,
            "target_frameworks": [],
            "output_type": None,
            "root_namespace": None,
            "project_references": [],
            "package_references": [],
            "assembly_references": [],
            "parse_error": "Malformed XML in .csproj file",
        }

    target_frameworks: list[str] = []
    output_type: str | None = None
    root_namespace: str | None = None
    project_refs: list[str] = []
    package_refs: list[dict[str, str | None]] = []
    assembly_refs: list[str] = []

    for elem in root.iter():
        tag = _strip_xml_ns(elem.tag)
        if tag == "TargetFramework" and elem.text and elem.text.strip():
            target_frameworks.append(elem.text.strip())
        elif tag == "TargetFrameworks" and elem.text:
            target_frameworks.extend(
                tf.strip() for tf in elem.text.split(";") if tf.strip()
            )
        elif tag == "OutputType" and elem.text and elem.text.strip():
            output_type = elem.text.strip()
        elif tag == "RootNamespace" and elem.text and elem.text.strip():
            root_namespace = elem.text.strip()
        elif tag == "ProjectReference":
            inc = elem.attrib.get("Include")
            if inc:
                project_refs.append(inc.replace("\\", "/"))
        elif tag == "PackageReference":
            inc = elem.attrib.get("Include")
            if inc:
                package_refs.append({
                    "name": inc,
                    "version": elem.attrib.get("Version"),
                })
        elif tag == "Reference":
            inc = elem.attrib.get("Include")
            if inc:
                assembly_refs.append(inc.split(",", 1)[0].strip())

    return {
        "file": rel,
        "dir": dir_posix,
        "name": filepath.stem,
        "target_frameworks": target_frameworks[:20],
        "output_type": output_type,
        "root_namespace": root_namespace,
        "project_references": project_refs[:100],
        "package_references": package_refs[:200],
        "assembly_references": assembly_refs[:100],
    }


def parse_sln(filepath: Path, repo_root: Path) -> dict[str, Any] | None:
    text = _safe_read_text(filepath)
    if text is None:
        return None
    rel = filepath.relative_to(repo_root).as_posix()
    projects: list[dict[str, str]] = []
    for name, path in _SLN_PROJECT_RE.findall(text):
        norm = path.replace("\\", "/")
        if norm.lower().endswith((".csproj", ".vbproj", ".fsproj")):
            projects.append({"name": name, "path": norm})
    return {
        "file": rel,
        "dir": _rel_dir_posix(filepath, repo_root),
        "projects": projects[:100],
    }


def empty_project_metadata() -> dict[str, Any]:
    return {
        "go_modules": [],
        "cargo_packages": [],
        "csharp_projects": [],
        "csharp_solutions": [],
    }
