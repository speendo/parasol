from pathlib import Path

import pytest

from scripts import check_demo_schema as guard

ROOT = Path(__file__).resolve().parents[1]


def sample_schema():
    return {
        "demo": {
            "label": "Demo",
            "fields": {
                "level": ("radio", "Message level"),
                "text": ("text", "Message text"),
            },
        }
    }


def sample_source():
    return """
prsl_add_group("demo", "Demo");
prsl_add_field_opts(PRSL_RADIO, "demo", "level", "Message level", level_opts, 4, &level_f); // comment
prsl_add_field(PRSL_TEXT, "demo", "text", "Message text", &text_f);
"""


def test_drift_guard_parses_all_call_forms_and_string_escapes():
    source = r'''
prsl_add_group("device", "Device");
prsl_add_group("file", "File");
prsl_add_field(PRSL_TEXT, "device", "label", "A \"quoted\" label", &a);
prsl_add_field_opts(PRSL_RADIO, "device", "mode", "Mode", mode_opts, 2, &b);
prsl_add_file_field("file", "notes", "Notes", &notes_opts);
prsl_add_field(PRSL_NUMBER, "device", "rssi", "RSSI", &c);
'''
    regs = guard.parse_registrations(source)
    assert regs["groups"] == {"device": "Device", "file": "File"}
    assert regs["fields"] == [
        ("device", "label", "text", 'A "quoted" label'),
        ("device", "mode", "radio", "Mode"),
        ("file", "notes", "file", "Notes"),
        ("device", "rssi", "number", "RSSI"),
    ]


def test_drift_guard_rejects_missing_and_wrong_field():
    schema = sample_schema()
    regs = guard.parse_registrations(sample_source())
    assert guard.compare(schema, regs) == []

    broken = guard.parse_registrations(
        'prsl_add_group("demo", "Demo");\n'
        'prsl_add_field(PRSL_SELECT, "demo", "text", "Wrong label", &x);\n'
    )
    errors = guard.compare(schema, broken)
    assert any("missing field" in e and "demo.level" in e for e in errors)
    assert any("type mismatch" in e and "demo.text" in e for e in errors)
    assert any("label mismatch" in e and "demo.text" in e for e in errors)


def test_drift_guard_rejects_group_label_and_extra_field():
    schema = sample_schema()
    regs = guard.parse_registrations(
        'prsl_add_group("demo", "Wrong");\n'
        'prsl_add_group("extra", "Extra");\n'
        'prsl_add_field(PRSL_RADIO, "demo", "level", "Message level", &a);\n'
        'prsl_add_field(PRSL_TEXT, "demo", "text", "Message text", &b);\n'
        'prsl_add_field(PRSL_TEXT, "demo", "other", "Other", &c);\n'
    )
    errors = guard.compare(schema, regs)
    assert any("group label mismatch" in e and "demo" in e for e in errors)
    assert any("unexpected group" in e and "extra" in e for e in errors)
    assert any("unexpected field" in e and "demo.other" in e for e in errors)


def test_drift_guard_rejects_malformed_calls():
    with pytest.raises(ValueError):
        guard.parse_registrations('prsl_add_group(prefix, "Demo");\n')
    with pytest.raises(ValueError):
        guard.parse_registrations('prsl_add_field(PRSL_BOGUS, "demo", "x", "X", &a);\n')
    with pytest.raises(ValueError):
        guard.parse_registrations(
            'prsl_add_group("demo", "Demo");\n'
            'prsl_add_field(PRSL_TEXT, "demo", "x", "X", &a);\n'
            'prsl_add_field(PRSL_TEXT, "demo", "x", "X", &b);\n'
        )


def test_demo_schema_matches_firmware_calls():
    source = (ROOT / "examples" / "demo" / "src" / "main.cpp").read_text()
    schema = guard.load_schema(ROOT / "test_server" / "demo_schema.json")
    regs = guard.parse_registrations(source)
    assert guard.compare(schema, regs) == []
    assert len(regs["groups"]) == 7
    assert len(regs["fields"]) == 27
