import gzip
import json
import re
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from scripts.generate_assets import main as generate_assets
from scripts.generate_assets import render_color_css
from test_server.main import app

ROOT = Path(__file__).resolve().parents[1]


def _index_html_from_generated_assets(out_dir):
    text = (out_dir / "prsl_assets.c").read_text()
    m = re.search(r"const uint8_t index_html_gz\[\] = \{(.*?)\};", text, re.S)
    assert m
    data = bytes(int(x, 16) for x in re.findall(r"0x([0-9a-f]{2})", m.group(1)))
    return gzip.decompress(data).decode("utf-8")


def test_render_color_css_empty():
    assert render_color_css(None) == ""
    assert render_color_css({}) == ""


@pytest.mark.parametrize("colors", [[], "", 0, False])
def test_render_color_css_rejects_falsy_non_dict(colors):
    with pytest.raises(ValueError):
        render_color_css(colors)


def test_render_color_css_emits_declared_properties():
    assert render_color_css({
        "--pico-primary": "#007a50",
        "--prsl-warning-color": "light-dark(#9a5b00, #ffb74d)",
    }) == ":root{--pico-primary:#007a50;--prsl-warning-color:light-dark(#9a5b00, #ffb74d)}"


@pytest.mark.parametrize("key", ["primary", "--Bad", "--bad key", "--bad;key", "--pico-primary\n"])
def test_render_color_css_rejects_invalid_keys(key):
    with pytest.raises(ValueError):
        render_color_css({key: "#fff"})


@pytest.mark.parametrize("value", ["", "#fff;color:red", "red}", "<script>", "red\nblue", "red\x7f", 5])
def test_render_color_css_rejects_invalid_values(value):
    with pytest.raises(ValueError):
        render_color_css({"--pico-primary": value})


def test_root_injects_default_colors():
    html = TestClient(app).get("/").text
    assert "{{COLOR_CSS}}" not in html
    assert "--pico-primary:light-dark(#007a50, #00b478)" in html
    assert "--prsl-warning-color" in html


@pytest.mark.parametrize("config", [{"title": "T"}, {"title": "T", "colors": {}}])
def test_generate_assets_without_colors_keeps_fallbacks(tmp_path, config):
    cfg = tmp_path / "parasol_config.json"
    cfg.write_text(json.dumps(config))
    out = tmp_path / "out"
    generate_assets(str(ROOT), str(cfg), str(out))
    html = _index_html_from_generated_assets(out)
    assert "{{COLOR_CSS}}" not in html
    assert "--prsl-warning-color" in html
    assert "--prsl-danger-color" in html
