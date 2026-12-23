import json
import subprocess
import sys
import tarfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "scripts/package_release.py"

REQUIRED = {
    "parasol/library.json",
    "parasol/CMakeLists.txt",
    "parasol/README.md",
    "parasol/CHANGELOG.md",
    "parasol/LICENSE",
    "parasol/parasol_config.json",
    "parasol/API_REFERENCE.md",
    "parasol/WS_PROTOCOL.md",
    "parasol/app.min.js",
    "parasol/index.html",
    "parasol/pico.jade.min.css",
    "parasol/src/prsl_assets.c",
    "parasol/examples/wifi/src/main.cpp",
    "parasol/examples/common/scan_options.h",
    "parasol/docs/reference/behavior.md",
    "parasol/docs/reference/field-format.md",
    "parasol/docs/reference/configuration.md",
    "parasol/docs/guides/quick-start.md",
    "parasol/skills/parasol/SKILL.md",
}

FORBIDDEN_PARTS = {
    "/tests/",
    "/test_server/",
    "/.github/",
    "/docs/superpowers/",
    "/docs/release/",
    "/docs/audits/",
    "/node_modules/",
    "/.venv/",
    "/_site/",
    "/.pio/",
    "/test-deps/",
    "/test-results/",
    "__pycache__",
}
FORBIDDEN_SUFFIXES = (".pyc", ".gitignore")


def _build(tmp_path):
    out = tmp_path / "parasol-release.tar.gz"
    subprocess.run(
        [sys.executable, str(SCRIPT), "--output", str(out)],
        cwd=ROOT,
        check=True,
    )
    assert out.exists()
    with tarfile.open(out) as tf:
        return out, tf.getnames()


def test_release_tarball_contains_offline_references_and_skill(tmp_path):
    _, names = _build(tmp_path)
    assert REQUIRED.issubset(set(names))
    assert all(name == "parasol" or name.startswith("parasol/") for name in names)
    assert not any(name.startswith("/") or "/../" in name for name in names)


def test_release_tarball_excludes_internal_and_build_paths(tmp_path):
    _, names = _build(tmp_path)
    for name in names:
        assert not any(part in name for part in FORBIDDEN_PARTS), name
        assert not name.endswith(FORBIDDEN_SUFFIXES), name
        assert "/.git" not in name, name


def test_release_tarball_version_matches_library_json(tmp_path):
    out, _ = _build(tmp_path)
    library = json.loads((ROOT / "library.json").read_text())
    with tarfile.open(out) as tf:
        packaged = json.load(tf.extractfile("parasol/library.json"))
    assert packaged["version"] == library["version"]
