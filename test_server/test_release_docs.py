from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def test_readme_has_stability_and_release_install_path():
    text = (ROOT / "README.md").read_text()
    assert "## Stability" in text
    assert "pre-1.0" in text
    assert "do not guarantee" in text.lower()
    assert "may include breaking" in text.lower()
    assert "v0.11.0/parasol-v0.11.0.tar.gz" in text
    assert "https://github.com/speendo/parasol.git#v0.11.0" in text
    assert "v0.9.0" not in text
    assert "## Upgrading from 0.10" in text
    assert "Arduino IDE" in text
    assert "PARASOL_DEMO=1" in text


def test_reference_docs_link_stability():
    for name in ("API_REFERENCE.md", "WS_PROTOCOL.md"):
        text = (ROOT / name).read_text()
        assert "Stability" in text
        assert "README.md#stability" in text
