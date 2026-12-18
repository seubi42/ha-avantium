"""core/govee.py: range, missed addresses, statuses, lan_targets. Fictitious values only."""

from __future__ import annotations

from ipaddress import IPv4Address, IPv4Network

import pytest

from custom_components.avantium.core import govee as g

ID_A = "AA:BB:CC:DD:EE:FF:00:11"
ID_B = "AA:BB:CC:DD:EE:FF:00:22"
EXAMPLE = "192.0.2.150/31,192.0.2.152/29,192.0.2.160/28,192.0.2.152,192.0.2.160,AA:BB:CC:DD:EE:FF:00:11=192.0.2.150!"


def _range():
    return g.parse_range("192.0.2.150", "192.0.2.175")


def _govee_scan(blocks):
    """What Govee's expand_lan_targets probes: hosts() + broadcast."""
    probed = set()
    for block in blocks:
        probed |= {str(h) for h in block.hosts()}
        if block.num_addresses > 1:
            probed.add(str(block.broadcast_address))
    return probed


def test_range_cut_into_blocks() -> None:
    r = _range()
    assert r.size == 26
    assert r.blocks() == [IPv4Network("192.0.2.150/31"), IPv4Network("192.0.2.152/29"), IPv4Network("192.0.2.160/28")]
    assert r.missed() == [IPv4Address("192.0.2.152"), IPv4Address("192.0.2.160")]


@pytest.mark.parametrize(("first", "last"), [
    ("192.0.2.150", "192.0.2.175"), ("198.51.100.0", "198.51.100.255"), ("192.0.2.7", "192.0.2.7"),
    ("192.0.2.1", "192.0.2.254"), ("198.51.100.250", "198.51.101.40"),
])
def test_range_plus_missed_covers_every_address(first, last) -> None:
    r = g.parse_range(first, last)
    probed = _govee_scan(r.blocks()) | {str(ip) for ip in r.missed()}
    wanted = {str(IPv4Address(i)) for i in range(int(r.first), int(r.last) + 1)}
    assert wanted <= probed


@pytest.mark.parametrize(("first", "last", "message"), [
    ("", "192.0.2.10", "Indiquez"),
    ("192.0.2.300", "192.0.2.10", "IPv4"),
    ("2001:db8::1", "192.0.2.10", "IPv4"),
    ("192.0.2.20", "192.0.2.10", "avant"),
    ("198.51.100.0", "198.51.101.0", "257"),
])
def test_invalid_range(first, last, message) -> None:
    with pytest.raises(g.GoveeError, match=message):
        g.parse_range(first, last)


def test_generation_matches_the_example() -> None:
    devices = [g.DeviceLine(ID_A, "192.0.2.150", fixed=True, direct=True)]
    assert g.build_lan_targets(_range(), devices) == EXAMPLE
    assert g.validate_lan_targets(EXAMPLE, {ID_A}) == []


def test_generation_without_direct_and_exclusions() -> None:
    devices = [
        g.DeviceLine(ID_A.lower(), "192.0.2.150", fixed=True, direct=False),
        g.DeviceLine(ID_B, "192.0.2.151", fixed=True, excluded=True),
    ]
    value = g.build_lan_targets(_range(), devices)
    assert value.endswith(f",{ID_A}=192.0.2.150")
    assert ID_B not in value


def test_statuses() -> None:
    r = _range()
    devices = [
        g.DeviceLine("AA:BB:CC:DD:EE:FF:00:01", "192.0.2.150", fixed=True),
        g.DeviceLine("AA:BB:CC:DD:EE:FF:00:02", "192.0.2.10", fixed=True),
        g.DeviceLine("AA:BB:CC:DD:EE:FF:00:03", "192.0.2.160", fixed=True),
        g.DeviceLine("AA:BB:CC:DD:EE:FF:00:04", "192.0.2.160", fixed=True),
        g.DeviceLine("AA:BB:CC:DD:EE:FF:00:05", "192.0.2.170", fixed=False),
        g.DeviceLine("AA:BB:CC:DD:EE:FF:00:06", None, fixed=True),
        g.DeviceLine("AA:BB:CC:DD:EE:FF:00:07", "192.0.2.150", excluded=True),  # not a duplicate
    ]
    s = g.device_statuses(devices, r)
    assert [s[d.device_id] for d in devices] == [g.OK, g.OUT_OF_RANGE, g.DUPLICATE, g.DUPLICATE, g.NOT_FIXED, g.UNKNOWN_IP, g.EXCLUDED]
    assert "192.0.2.150 et 192.0.2.175" in g.status_message(g.OUT_OF_RANGE, r)
    for status in g.STATUS_LABEL:
        assert g.status_message(status, r)


def test_validation_of_generated_value() -> None:
    assert g.validate_lan_targets("192.0.2.0/24,192.0.2.0", set()) == []
    errors = g.validate_lan_targets(
        f"192.0.0.0/23,192.0.2.1/24,192.0.2.999,AA:BB=192.0.2.1!,{ID_B}=192.0.2.5,{ID_A}=192.0.2.x!", {ID_A},
    )
    assert any("/23" in e and "/24" in e for e in errors)
    assert any("192.0.2.1/24" in e for e in errors)  # host bits set
    assert any("192.0.2.999" in e for e in errors)
    assert any("AA:BB=" in e and "identifiant" in e for e in errors)
    assert any(ID_B in e and "inconnu" in e for e in errors)
    assert any(ID_A in e and "IP invalide" in e for e in errors)


def test_invalid_identifier_or_ip_in_generation() -> None:
    with pytest.raises(g.GoveeError, match="identifiant"):
        g.build_lan_targets(_range(), [g.DeviceLine("aa:bb:cc:dd:ee:ff", "192.0.2.150")])
    with pytest.raises(g.GoveeError, match="IPv4"):
        g.build_lan_targets(_range(), [g.DeviceLine(ID_A, "192.0.2.256")])


def test_identifier_is_not_a_mac() -> None:
    assert g.is_device_id(ID_A) and not g.is_device_id("aa:bb:cc:dd:ee:ff")
    assert g.normalize_mac("AA-BB-CC-DD-EE-01") == "aa:bb:cc:dd:ee:01"
    assert g.normalize_mac("aabbccddee01") == "aa:bb:cc:dd:ee:01"
    with pytest.raises(g.GoveeError):
        g.normalize_mac(ID_A)
    with pytest.raises(g.GoveeError):
        g.normalize_mac("aa:bb-cc:dd:ee:01")


def test_reading_a_current_value() -> None:
    assert g.parse_overrides(f"192.0.2.0/30 {ID_A.lower()}=192.0.2.5!\n{ID_B}=192.0.2.6,x=bad") == {
        ID_A: ("192.0.2.5", True), ID_B: ("192.0.2.6", False),
    }
    assert g.foreign_items(EXAMPLE, EXAMPLE) == []
    assert g.foreign_items(EXAMPLE + ",198.51.100.7", EXAMPLE) == ["198.51.100.7"]
    assert g.foreign_items(" OFF ", None) == ["off"]
    assert g.foreign_items("", None) == []


def test_name_suggestions() -> None:
    assert g.name_score("Plafonnier Salon", "H1270", ["ihoment_H1270_A1B2", ""]) >= 0.4
    assert g.name_score("Table Lamp", "H6022", ["Table Lamp"]) > g.name_score("Table Lamp", "H6022", ["Imprimante"])
    assert g.name_score("Table Lamp", "H6022", []) == 0
