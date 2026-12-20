import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def test_default_fixture_uses_wifi_spelling():
    env = {k: v for k, v in os.environ.items() if k != "PARASOL_DEMO"}
    code = (
        "import json\n"
        "from test_server import main\n"
        "text = json.dumps(main.SETTINGS, ensure_ascii=False)\n"
        "assert 'WiFi' not in text\n"
        "assert 'Wi-Fi network name' in text\n"
    )
    subprocess.run([sys.executable, "-c", code], cwd=ROOT, env=env, check=True)


def test_demo_schema_uses_wifi_spelling():
    text = (ROOT / "test_server/demo_schema.json").read_text()
    assert "WiFi" not in text
    assert "Wi-Fi" in text


def test_active_docs_use_wifi_spelling():
    for rel in (
        "docs/reference/field-format.md",
        "README.md",
        "examples/demo/README.md",
        "WS_PROTOCOL.md",
    ):
        assert "WiFi" not in (ROOT / rel).read_text(), rel


def test_api_reference_visible_copy_uses_wifi_spelling():
    text = (ROOT / "API_REFERENCE.md").read_text()
    assert "WiFi Mode" not in text
    assert "Wi-Fi Mode" in text
    # Real Arduino API identifiers must stay WiFi.
    assert 'WiFi.h' in text
    assert "WiFi.mode(" in text
