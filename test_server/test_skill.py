from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SKILL = ROOT / "skills/parasol/SKILL.md"


def _frontmatter(text):
    assert text.startswith("---\n")
    end = text.index("\n---\n", 4)
    fields = {}
    for line in text[4:end].splitlines():
        key, sep, value = line.partition(":")
        assert sep, line
        fields[key.strip()] = value.strip()
    return fields, text[end + 5:]


def test_skill_exists_with_portable_frontmatter_and_guidance():
    assert SKILL.exists()
    text = SKILL.read_text()
    fields, body = _frontmatter(text)
    assert fields.get("name") == "parasol"
    description = fields.get("description", "")
    assert description.startswith("Use when")
    assert len(description) <= 1024
    assert "metadata:" not in text[: text.index("\n---\n", 4)]
    assert len(text.encode()) < 20000
    assert "docs/superpowers" not in text

    lower = " ".join(text.split()).lower()
    for needle in (
        "library.json",
        "prsl.h",
        "version",
        "versioned github",
        "prsl_add_button",
        "prsl_set_field_options",
        "dirty",
        "save",
        "upload",
        "secure",
        "asset",
        "build",
        "always do",
        "never do",
        "prefer",
        "avoid",
        "reference map",
        "main entry point",
        "installing parasol",
    ):
        assert needle.lower() in lower, needle

    assert "prsl_stop" in body
    assert "on_set" in body


def test_readme_has_agent_skill_installation_path():
    readme = (ROOT / "README.md").read_text()
    normalized = " ".join(readme.split())
    lower = normalized.lower()
    assert "## ai agent skill" in lower
    assert "skills/parasol/skill.md" in lower
    assert ".opencode/skills/parasol" in normalized
    assert ".claude/skills/parasol" in normalized
    assert ".agents/skills/parasol" in normalized
    assert "copy" in lower
    assert "automatic selection depends on the harness" in lower
    assert "invoke" in lower
