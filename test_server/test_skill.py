import re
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


def test_skill_has_portable_frontmatter_and_code_example():
    assert SKILL.exists()
    text = SKILL.read_text()
    fields, _body = _frontmatter(text)
    assert fields.get("name") == "parasol"
    description = fields.get("description", "")
    assert description.startswith("Use when")
    assert len(description) <= 1024
    for symptom in ("Save button", "dirty", "Reset", "409", "on_set"):
        assert symptom.lower() in description.lower(), symptom
    assert "metadata:" not in text[: text.index("\n---\n", 4)]
    assert len(text.encode()) < 20000
    assert "docs/superpowers" not in text
    assert text.count("```") >= 2 and text.count("```") % 2 == 0


def test_skill_cpp_example_matches_compiled_smoke_fixture():
    text = SKILL.read_text()
    match = re.search(r"```cpp\n(.*?)\n```", text, re.S)
    assert match
    fixture = (ROOT / "tests/skill_smoke/src/main.cpp").read_text()
    assert fixture == match.group(1) + "\n"


def test_skill_install_resolves_tag_from_tagged_readme():
    text = SKILL.read_text()
    assert not re.search(r"\bv\d+\.\d+\.\d+\b", text)
    normalized = " ".join(text.split()).lower()
    assert "speendo/parasol" in text
    assert "readme.md" in normalized
    assert "installing on esp32" in normalized
    assert "resolve a concrete published release tag" in normalized
    assert "never install `main`" in normalized
    assert "placeholder" in normalized


def test_skill_api_names_exist_in_installed_header():
    text = SKILL.read_text()
    header = (ROOT / "include/prsl.h").read_text()
    names = set(re.findall(r"`(prsl_[A-Za-z0-9_]+|PRSL_[A-Za-z0-9_]+)`", text))
    assert names
    missing = [name for name in sorted(names)
               if not re.search(r"\b" + re.escape(name) + r"\b", header)]
    assert not missing, missing


def test_skill_referenced_files_exist():
    text = SKILL.read_text()
    paths = set(re.findall(
        r"`([A-Za-z0-9_./-]+\.(?:md|c|h|cpp|py|json))`", text))
    assert paths
    missing = [path for path in sorted(paths) if not (ROOT / path).exists()]
    assert not missing, missing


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
