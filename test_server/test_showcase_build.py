import json
from html.parser import HTMLParser
from pathlib import Path

from scripts.build_showcase import build

ROOT = Path(__file__).resolve().parents[1]


class _AssetUrlParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.urls = []

    def handle_starttag(self, tag, attrs):
        for name, value in attrs:
            if name in ("src", "href") and value is not None:
                self.urls.append(value)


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
    wifi = embedded["settings"]["wifi"]
    assert list(wifi) == ["label", "ssid", "scan", "password", "join", "auto_join"]
    assert wifi["ssid"][2]["value"] == "" and wifi["ssid"][2]["options"] == []
    assert wifi["password"][2]["value"] == ""
    assert wifi["scan"][1:] == ["Scan", {
        "enabled": True, "variant": "secondary",
        "help": "Find nearby 2.4 GHz networks"}]
    assert wifi["join"][1:] == ["Join", {
        "enabled": True, "help": "Connect using the SSID and password above"}]
    assert html.index('src="mock.js"') < html.index('src="app.min.js"')
    assert 'id="showcase-banner"' in html
    assert "Nothing leaves your browser." in html
    assert "https://github.com/speendo/parasol" in html
    assert 'id="showcase-wifi-hint"' in html
    assert "Scan lists HomeNet, CafeGuest, and Neighbours Wi-Fi" in html
    assert "Neighbours Wi-Fi fails authentication (check the password)" in html
    assert "password of fail fails for any SSID" in html
    assert 'href="favicon.ico"' in html
    assert 'src="logo.png"' in html
    parser = _AssetUrlParser()
    parser.feed(html)
    for url in parser.urls:
        if url.startswith(("https://", "http://", "//", "#", "mailto:", "data:")):
            continue
        assert not url.startswith("/"), f"root-absolute local URL: {url}"
        assert "://" not in url, f"non-relative local URL: {url}"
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
