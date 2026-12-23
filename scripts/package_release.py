#!/usr/bin/env python3
"""Build the self-describing Parasol release tarball."""
import argparse
import json
import shutil
import tarfile
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

TOP_FILES = [
    "library.json",
    "CMakeLists.txt",
    "README.md",
    "CHANGELOG.md",
    "LICENSE",
    "parasol_config.json",
    "API_REFERENCE.md",
    "WS_PROTOCOL.md",
    "app.min.js",
    "index.html",
    "pico.jade.min.css",
]
TOP_DIRS = [
    "cmake",
    "scripts",
    "src",
    "include",
    "examples",
    "docs/guides",
    "docs/reference",
    "skills/parasol",
]
REQUIRED = [
    "library.json",
    "README.md",
    "CHANGELOG.md",
    "LICENSE",
    "parasol_config.json",
    "API_REFERENCE.md",
    "WS_PROTOCOL.md",
    "src/prsl_assets.c",
    "examples/wifi/src/main.cpp",
    "examples/common/scan_options.h",
    "docs/reference/behavior.md",
    "docs/reference/field-format.md",
    "docs/reference/configuration.md",
    "docs/guides/quick-start.md",
    "skills/parasol/SKILL.md",
]
IGNORED_NAMES = {
    ".git",
    ".github",
    ".pio",
    ".venv",
    "node_modules",
    "_site",
    "test-deps",
    "test-results",
    "__pycache__",
}


def _ignore(_directory, names):
    ignored = []
    for name in names:
        if name in IGNORED_NAMES or name.startswith(".git") or name.endswith(".pyc"):
            ignored.append(name)
    return ignored


def build(output):
    library_path = ROOT / "library.json"
    version = json.loads(library_path.read_text()).get("version")
    if not isinstance(version, str) or not version:
        raise ValueError("library.json has no version")

    with tempfile.TemporaryDirectory(prefix="parasol-release-") as tmp:
        package = Path(tmp) / "parasol"
        package.mkdir()
        for name in TOP_FILES:
            shutil.copy2(ROOT / name, package / name)
        for name in TOP_DIRS:
            source = ROOT / name
            if not source.is_dir():
                raise FileNotFoundError(source)
            shutil.copytree(source, package / name, ignore=_ignore)

        missing = [name for name in REQUIRED if not (package / name).is_file()]
        if missing:
            raise FileNotFoundError("missing release files: " + ", ".join(missing))

        output = Path(output)
        output.parent.mkdir(parents=True, exist_ok=True)
        with tarfile.open(output, "w:gz") as archive:
            archive.add(package, arcname="parasol")
    print(f"wrote {output} (Parasol {version})")
    return output


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", required=True, help="output .tar.gz path")
    args = parser.parse_args()
    build(args.output)


if __name__ == "__main__":
    main()
