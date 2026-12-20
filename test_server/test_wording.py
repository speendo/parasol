import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def test_default_fixture_uses_wifi_spelling():
    from test_server import main
    text = json.dumps(main.SETTINGS, ensure_ascii=False)
    assert "WiFi" not in text
    assert "Wi-Fi network name" in text


def test_demo_schema_uses_wifi_spelling():
    text = (ROOT / "test_server/demo_schema.json").read_text()
    assert "WiFi" not in text
    assert "Wi-Fi" in text


def test_active_docs_use_wifi_spelling():
    for rel in ("docs/reference/field-format.md", "README.md", "examples/demo/README.md"):
        assert "WiFi" not in (ROOT / rel).read_text(), rel
