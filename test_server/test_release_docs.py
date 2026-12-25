import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def test_readme_has_stability_and_release_install_path():
    version = json.loads((ROOT / "library.json").read_text())["version"]
    tag = f"v{version}"
    text = (ROOT / "README.md").read_text()
    assert "## Stability" in text
    assert "pre-1.0" in text
    assert "do not guarantee" in text.lower()
    assert "may include breaking" in text.lower()
    assert f"{tag}/parasol-{tag}.tar.gz" in text
    assert f"https://github.com/speendo/parasol.git#{tag}" in text
    assert "v0.9.0" not in text
    assert "## Upgrading from 0.12" in text
    assert "## Upgrading from 0.11" not in text
    assert "## Upgrading from 0.10" not in text
    assert "## Upgrading from 0.9" not in text
    changelog = (ROOT / "CHANGELOG.md").read_text()
    assert changelog.startswith(f"# Changelog\n\n## {version}\n")
    for link in (
        "docs/guides/quick-start.md",
        "docs/reference/behavior.md",
        "docs/reference/configuration.md",
        "docs/reference/field-format.md",
        "skills/parasol/SKILL.md",
        "examples/wifi/README.md",
    ):
        assert link in text
    assert "Older upgrade notes" in text
    assert "Arduino IDE" in text
    assert "PARASOL_DEMO=1" in text


def test_reference_docs_link_stability():
    for name in ("API_REFERENCE.md", "WS_PROTOCOL.md"):
        text = (ROOT / name).read_text()
        assert "Stability" in text
        assert "README.md#stability" in text


def test_active_release_links_match_library_version():
    version = json.loads((ROOT / "library.json").read_text())["version"]
    tag = f"v{version}"
    files = [ROOT / "README.md"]
    files += sorted((ROOT / "examples").rglob("README.md"))
    files += sorted((ROOT / "examples").rglob("platformio.ini"))
    for path in files:
        text = path.read_text()
        for found in re.findall(r"releases/download/(v\d+\.\d+\.\d+)/", text):
            assert found == tag, (path.relative_to(ROOT), found, tag)


def test_basic_example_ap_is_password_protected_and_documented():
    example = (ROOT / "examples/basic/main.c").read_text()
    assert 'WiFi.softAP("parasol-config", NULL)' not in example
    assert 'WiFi.softAP("parasol-config", "CHANGE-ME-AP")' in example
    quick = " ".join(
        (ROOT / "docs/guides/quick-start.md").read_text().replace(">", " ").split())
    lower = quick.lower()
    assert "at least 8 characters" in lower
    assert "ap password" in lower
    assert "examples/secure" in lower
    assert "authentication" in lower
    assert "plain http is not encrypted" in lower
