from test_server import demo_profile

SETTINGS = demo_profile.SETTINGS
STATUS = demo_profile.STATUS

TYPES = {"text", "password", "checkbox", "select", "number", "range",
         "color", "radio", "switch", "file", "textarea", "email", "tel", "url"}


def field_keys():
    return [(g, k) for g, fields in SETTINGS.items() for k in fields if k != "label"]


def test_groups_and_counts():
    assert set(SETTINGS) == {"wifi", "led", "file", "owner", "advanced"}
    assert set(STATUS) == {"device"}
    keys = field_keys()
    assert len(keys) == 16
    types = [SETTINGS[g][k][0] for g, k in keys]
    assert set(types) == TYPES
    assert types.count("select") == 2
    assert types.count("number") == 2
    assert {k for k in STATUS["device"] if k != "label"} == {
        "chip", "mac", "uptime", "heap", "ap_ip", "home_ip", "wifi", "rssi"}


def test_contract_values():
    assert "required" not in SETTINGS["wifi"]["password"][2].get("attrs", {})
    notes = SETTINGS["file"]["notes"][2]
    assert ".txt" in notes["accept"]
    assert notes["max_size"] == 2048
    assert [o[0] for o in SETTINGS["led"]["output"][2]["options"]] == ["mono", "rgb"]
