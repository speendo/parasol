import json
from pathlib import Path

from scripts.build_showcase import build

ROOT = Path(__file__).resolve().parents[1]


def test_build_showcase_writes_rendered_site(tmp_path):
    out = tmp_path / "_site"
    build(ROOT, out)
    assert {p.name for p in out.iterdir()} >= {
        "index.html", "app.min.js", "pico.jade.min.css", "mock.js",
        "logo.png", "favicon.ico",
    }
    html = (out / "index.html").read_text()
    assert "{{" not in html
    assert "window.PARASOL_DEMO_SCHEMA = " in html
    schema = json.loads((ROOT / "test_server/demo_schema.json").read_text())
    marker = "window.PARASOL_DEMO_SCHEMA = "
    start = html.index(marker) + len(marker)
    embedded = json.loads(html[start:html.index(";</script>", start)])
    assert embedded == schema
    assert html.index('src="mock.js"') < html.index('src="app.min.js"')
    assert 'id="showcase-banner"' in html
    assert "Nothing leaves your browser." in html
    assert "https://github.com/speendo/parasol" in html
    assert 'href="favicon.ico"' in html
    assert 'src="logo.png"' in html
    assert '"/app.min.js"' not in html and '"/pico.jade.min.css"' not in html
    assert (out / "app.min.js").read_bytes() == (ROOT / "app.min.js").read_bytes()
    assert (out / "pico.jade.min.css").read_bytes() == (ROOT / "pico.jade.min.css").read_bytes()
    assert (out / "mock.js").read_bytes() == (ROOT / "showcase/mock.js").read_bytes()
    assert (out / "logo.png").read_bytes() == (ROOT / "test-deps/fixtures/logo.png").read_bytes()
    assert (out / "favicon.ico").read_bytes() == (ROOT / "test-deps/fixtures/favicon.ico").read_bytes()


def test_build_showcase_applies_config_color_css(tmp_path):
    out = tmp_path / "_site"
    build(ROOT, out)
    html = (out / "index.html").read_text()
    assert "--pico-primary:light-dark(#007a50, #00b478)" in html
