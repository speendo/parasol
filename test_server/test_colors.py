import pytest
from fastapi.testclient import TestClient
from scripts.generate_assets import render_color_css
from test_server.main import app


def test_render_color_css_empty():
    assert render_color_css(None) == ""
    assert render_color_css({}) == ""


def test_render_color_css_emits_declared_properties():
    assert render_color_css({
        "--pico-primary": "#007a50",
        "--prsl-warning-color": "light-dark(#9a5b00, #ffb74d)",
    }) == ":root{--pico-primary:#007a50;--prsl-warning-color:light-dark(#9a5b00, #ffb74d)}"


@pytest.mark.parametrize("key", ["primary", "--Bad", "--bad key", "--bad;key"])
def test_render_color_css_rejects_invalid_keys(key):
    with pytest.raises(ValueError):
        render_color_css({key: "#fff"})


@pytest.mark.parametrize("value", ["", "#fff;color:red", "red}", "<script>", "red\nblue", 5])
def test_render_color_css_rejects_invalid_values(value):
    with pytest.raises(ValueError):
        render_color_css({"--pico-primary": value})


def test_root_injects_default_colors():
    html = TestClient(app).get("/").text
    assert "{{COLOR_CSS}}" not in html
    assert "--pico-primary:light-dark(#007a50, #00b478)" in html
    assert "--prsl-warning-color" in html
