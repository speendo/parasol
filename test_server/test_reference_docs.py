import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DOCS = [
    "API_REFERENCE.md",
    "WS_PROTOCOL.md",
    "docs/guides/quick-start.md",
    "docs/reference/behavior.md",
    "docs/reference/configuration.md",
    "docs/reference/field-format.md",
]


def slugify(heading):
    heading = re.sub(r"`([^`]*)`", r"\1", heading)
    heading = re.sub(r"\[([^\]]*)\]\([^)]*\)", r"\1", heading)
    heading = heading.strip().lower()
    heading = re.sub(r"[^\w\s-]", "", heading)
    return re.sub(r"\s+", "-", heading)


def _text(rel):
    return (ROOT / rel).read_text()


def _strip_fences(text):
    return re.sub(r"```.*?```", "", text, flags=re.S)


def _headings(text):
    headings = []
    in_fence = False
    for line in text.splitlines():
        if line.startswith("```"):
            in_fence = not in_fence
            continue
        if in_fence:
            continue
        m = re.match(r"^(#{1,6})\s+(.*)$", line)
        if m:
            headings.append((len(m.group(1)), m.group(2).strip()))
    return headings


def test_reference_docs_have_common_structure():
    for rel in DOCS:
        text = _text(rel)
        lines = text.splitlines()
        assert lines and lines[0].startswith("# "), rel
        assert sum(1 for line in lines if line.startswith("# ")) == 1, rel
        assert "> Stability policy: see [Stability]" in text, rel
        assert "## Table of Contents" in text, rel
        h2_lines = []
        in_fence = False
        for i, line in enumerate(lines):
            if line.startswith("```"):
                in_fence = not in_fence
                continue
            if not in_fence and line.startswith("## "):
                h2_lines.append(i)
        for i in h2_lines[1:]:
            assert i >= 2 and lines[i - 1] == "" and lines[i - 2] == "---", (
                f"{rel}: missing separator before {lines[i]!r}"
            )


def test_reference_json_examples_parse():
    for rel in DOCS:
        text = _text(rel)
        for block in re.findall(r"```json\n(.*?)```", text, flags=re.S):
            json.loads(block)


def test_local_markdown_links_resolve():
    for rel in DOCS:
        path = ROOT / rel
        text = _strip_fences(_text(rel))
        for target in re.findall(r"\[[^\]]*\]\(([^)]+)\)", text):
            target = target.strip()
            if target.startswith(("http://", "https://", "mailto:", "tel:")):
                continue
            file_part, _, anchor = target.partition("#")
            if file_part:
                linked = (path.parent / file_part).resolve()
                assert linked.exists(), f"{rel}: missing link target {target!r}"
            else:
                linked = path
            if anchor:
                assert linked.suffix == ".md", f"{rel}: anchor on non-markdown {target!r}"
                headings = _headings(linked.read_text())
                slugs = {slugify(heading) for _, heading in headings}
                assert anchor in slugs, f"{rel}: missing heading anchor {target!r}"


def test_api_reference_covers_public_header_symbols():
    header = (ROOT / "include/prsl.h").read_text()
    header = re.sub(r"/\*.*?\*/", "", header, flags=re.S)
    header = re.sub(r"//.*", "", header)
    symbols = set(re.findall(r"\b(?:prsl_[a-z0-9_]+|PRSL_[A-Z0-9_]+)\b", header))
    api = _text("API_REFERENCE.md")
    missing = sorted(symbol for symbol in symbols if symbol not in api)
    assert not missing, f"API_REFERENCE.md missing public symbols: {missing}"


def test_api_reference_has_no_internal_history_symbols():
    api = _text("API_REFERENCE.md")
    assert "prsl_json_fix_attrs_quotes" not in api
    assert "Ack guarantee (0.9.0+)" not in api
    assert "0.9.0+" not in api


def test_wire_reference_documents_v012_messages_and_endpoint():
    ws = _text("WS_PROTOCOL.md")
    for needle in (
        '"type": "button"',
        '"type": "options"',
        "/api/button",
        '"entry"',
        '"options"',
        '"enabled"',
        '"variant"',
        '"outline"',
    ):
        assert needle in ws, needle
    field = _text("docs/reference/field-format.md")
    assert "button" in field
    assert "select, radio, text" in field
    assert "| `enabled` |" in field
    assert "| `variant` |" in field
    assert "| `outline` |" in field
    assert "| `help` |" in field
