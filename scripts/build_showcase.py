#!/usr/bin/env python3
"""Build the backend-free static showcase site into _site/."""
import argparse
import json
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from scripts.generate_assets import config_values

BANNER = (
    '<aside id="showcase-banner" style="padding:.4rem .75rem;'
    'background:#eef6f1;border-bottom:1px solid #b7d8c6;font-size:.85rem;'
    'text-align:center;color:#124b34">'
    "Simulated device — this is the real Parasol UI with a mock backend. "
    "Nothing leaves your browser. Open DevTools → Console for simulated "
    "serial output. "
    '<a href="https://github.com/speendo/parasol">Get the code →</a>'
    '<br><span id="showcase-wifi-hint">Wi-Fi demo: Scan lists HomeNet, CafeGuest, '
    "and Neighbours Wi-Fi. Join connects to HomeNet or CafeGuest; Neighbours Wi-Fi "
    "fails authentication (check the password), and a password of fail fails for "
    "any SSID. Passwords must be 8–63 characters.</span></aside>"
)


def build(root: Path, out_dir: Path, config_path: Path | None = None,
          schema_path: Path | None = None) -> None:
    root = Path(root)
    out_dir = Path(out_dir)
    config_path = Path(config_path) if config_path else root / "parasol_config.json"
    schema_path = Path(schema_path) if schema_path else root / "test_server/demo_schema.json"

    vals = config_values(config_path)
    schema = json.loads(Path(schema_path).read_text())
    schema_json = json.dumps(schema).replace("</", "<\\/")

    logo = Path(vals["logo"]).name
    favicon = Path(vals["favicon"]).name

    html = (root / "index.html").read_text()
    for key, value in (
        ("{{TITLE}}", vals["title"]),
        ("{{LOGO}}", logo),
        ("{{FAVICON}}", favicon),
        ("{{ALWAYS_SHOW_SAVE}}", vals["always_show_save"]),
        ("{{ACK_TIMEOUT_MS}}", vals["ack_timeout_ms"]),
        ("{{COLOR_CSS}}", vals["color_css"]),
    ):
        html = html.replace(key, value)

    html = html.replace("<body>", "<body>\n" + BANNER, 1)
    inject = (
        "<script>window.PARASOL_DEMO_SCHEMA = " + schema_json + ";</script>\n    "
        '<script src="mock.js"></script>\n    '
    )
    html = html.replace(
        '<script src="app.min.js"></script>',
        inject + '<script src="app.min.js"></script>',
        1,
    )

    if out_dir.exists():
        shutil.rmtree(out_dir)
    out_dir.mkdir(parents=True)

    (out_dir / "index.html").write_text(html)
    for src, name in (
        (root / "app.min.js", "app.min.js"),
        (root / "pico.jade.min.css", "pico.jade.min.css"),
        (root / "showcase/mock.js", "mock.js"),
        (root / "test-deps/fixtures" / logo, logo),
        (root / "test-deps/fixtures" / favicon, favicon),
    ):
        shutil.copyfile(src, out_dir / name)


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", default=str(ROOT))
    parser.add_argument("--config", default=None)
    parser.add_argument("--schema", default=None)
    parser.add_argument("--out-dir", default=None)
    args = parser.parse_args(argv)
    root = Path(args.root)
    build(
        root,
        Path(args.out_dir) if args.out_dir else root / "_site",
        Path(args.config) if args.config else None,
        Path(args.schema) if args.schema else None,
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
