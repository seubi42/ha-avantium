"""Cells and batteries: pure rules, then the silent watch in a test Home Assistant."""

from __future__ import annotations

import pytest
from homeassistant.const import EntityCategory
from homeassistant.core import HomeAssistant
from homeassistant.helpers import area_registry as ar, device_registry as dr, entity_registry as er
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.avantium.core import batteries as b

from .test_integration import entry  # noqa: F401  (fixture)


# ------------------------------------------------------------------ pure rules
def _ent(entity_id, role, state, device="dev1", area="prime", name="Télécommande", platform="zha"):
    return b.BatteryEntity(entity_id, role, state, device, area, name, "IKEA STYRBAR", platform)


def test_role_of() -> None:
    assert b.role_of("sensor", "battery", "sensor.x_battery", "zha") == "level"
    assert b.role_of("binary_sensor", "battery", "binary_sensor.x_low", "zha") == "low"
    assert b.role_of("binary_sensor", "battery_charging", "binary_sensor.x_charge", "zha") == "charging"
    assert b.role_of("sensor", None, "sensor.x_battery_type", "battery_notes") == "type"
    assert b.role_of("sensor", "temperature", "sensor.x", "zha") is None


def test_status_and_hysteresis() -> None:
    assert b.status_of(50, None, None, 20) == b.OK
    assert b.status_of(20, None, None, 20) == b.LOW
    assert b.status_of(4, None, None, 20) == b.EMPTY
    # Once in alert, 22 % is still low (no flicker around the threshold).
    assert b.status_of(22, None, None, 20, was_alert=True) == b.LOW
    assert b.status_of(24, None, None, 20, was_alert=True) == b.OK
    # The level wins over the "low" flag; the flag alone works too.
    assert b.status_of(80, True, None, 20) == b.OK
    assert b.status_of(None, True, None, 20) == b.LOW
    assert b.status_of(None, None, None, 20) == b.UNKNOWN
    assert b.status_of(10, None, True, 20) == b.CHARGING


def test_build_groups_a_device_and_guesses_kind() -> None:
    items = b.build([
        _ent("sensor.a_battery", "level", "12"),
        _ent("binary_sensor.a_low", "low", "off"),
        _ent("sensor.a_battery_type", "type", "CR2032", platform="battery_notes"),
        _ent("sensor.lamp_battery", "level", "90", device="dev2", name="Lampe nomade"),
        _ent("binary_sensor.lamp_charging", "charging", "off", device="dev2", name="Lampe nomade"),
        _ent("sensor.phone_battery", "level", "10", device="dev3", name="Téléphone", platform="mobile_app"),
    ], {}, 20)
    by = {i["id"]: i for i in items}
    assert items[0]["id"] == "dev1"  # the urgent one first
    remote = by["dev1"]
    assert remote["level"] == 12 and remote["status"] == b.LOW and remote["alert"]
    assert remote["kind"] == b.PILE and remote["ref"] == "CR2032" and remote["ref_auto"]
    assert by["dev2"]["kind"] == b.BATTERIE and not by["dev2"]["alert"]
    # A phone is recharged every day: ignored unless chosen.
    assert by["dev3"]["kind"] == b.IGNORE and not by["dev3"]["alert"]
    summary = b.summary(items)
    assert summary["count"] == 1 and summary["text"] == "1 pile à changer" and summary["level"] == b.LOW
    assert b.summary([i for i in items if not i["alert"]]) is None


def test_hand_settings_and_ack() -> None:
    ents = [_ent("sensor.a_battery", "level", "30")]
    item = b.build(ents, {"dev1": {"threshold": 35, "kind": "batterie", "ref": "Li-ion"}}, 20)[0]
    assert item["alert"] and item["kind"] == b.BATTERIE and not item["kind_auto"] and item["threshold"] == 35
    assert b.summary([item])["text"] == "1 batterie à recharger"
    acked = b.build(ents, {"dev1": {"threshold": 35}}, 20, acked=frozenset({"dev1"}))[0]
    assert not acked["alert"] and acked["acked"]
    with pytest.raises(ValueError):
        b.validate_settings({"kind": "nucleaire"})
    with pytest.raises(ValueError):
        b.validate_threshold(90)
    assert b.replacement(12, 100) and not b.replacement(12, 20) and not b.replacement(None, 100)


# ------------------------------------------------------------ in Home Assistant
@pytest.fixture
async def remote(hass: HomeAssistant):
    """A remote on cells in PRIME, its battery a diagnostic entity of its device."""
    prime = ar.async_get(hass).async_create("PRIME")
    cfg = MockConfigEntry(domain="demo")
    cfg.add_to_hass(hass)
    device = dr.async_get(hass).async_get_or_create(
        config_entry_id=cfg.entry_id, identifiers={("demo", "remote")},
        name="Télécommande salon", manufacturer="IKEA", model="STYRBAR",
    )
    dr.async_get(hass).async_update_device(device.id, area_id=prime.id)
    entity = er.async_get(hass).async_get_or_create(
        "sensor", "demo", "remote_battery", config_entry=cfg, device_id=device.id,
        suggested_object_id="remote_battery", original_device_class="battery",
        entity_category=EntityCategory.DIAGNOSTIC,
    )
    hass.states.async_set(entity.entity_id, "80", {"device_class": "battery", "unit_of_measurement": "%"})
    return prime, device, entity.entity_id


async def _get(client):
    await client.send_json_auto_id({"type": "avantium/module/get", "module": "rooms"})
    return (await client.receive_json())["result"]


async def _ws(client, **changes):
    await client.send_json_auto_id({"type": "avantium/module/update", "module": "rooms", "changes": changes})
    return await client.receive_json()


def _room(data, area_id):
    return next(r for r in data["rooms"] if r["area_id"] == area_id)


async def test_silent_until_needed(hass: HomeAssistant, remote, entry, hass_ws_client, hass_read_only_access_token) -> None:
    prime, device, battery = remote
    client = await hass_ws_client(hass)
    data = await _get(client)
    room = _room(data, prime.id)
    assert data["battery_threshold"] == 20
    assert room["battery_alert"] is None  # invisible while everything is fine
    item = room["batteries"][0]
    assert item["name"] == "Télécommande salon" and item["level"] == 80 and item["model"] == "IKEA STYRBAR"

    # The panel and cards are told as soon as the level drops.
    await client.send_json_auto_id({"type": "avantium/module/subscribe", "module": "rooms"})
    assert (await client.receive_json())["success"]
    hass.states.async_set(battery, "15", {"device_class": "battery"})
    await hass.async_block_till_done()
    event = await client.receive_json()
    assert event["type"] == "event"
    room = _room(await _get(client), prime.id)
    assert room["battery_alert"]["text"] == "1 pile à changer"
    sensor = hass.states.get("sensor.avantium_piles_a_changer")
    assert sensor.state == "1" and sensor.attributes["appareils"] == ["Télécommande salon"] and sensor.attributes["pieces"] == ["PRIME"]

    # Everyone may say it is done; the bubble goes until the next report.
    other = await hass_ws_client(hass, hass_read_only_access_token)
    msg = await _ws(other, action="battery_replaced", id=device.id)
    assert msg["success"], msg
    assert (await _ws(other, action="set_battery", id=device.id, changes={"kind": "ignore"}))["success"] is False
    room = _room(await _get(client), prime.id)
    assert room["battery_alert"] is None and room["batteries"][0]["acked"]

    # New cells: the level jumps, the date is noted and the watch goes on.
    hass.states.async_set(battery, "100", {"device_class": "battery"})
    await hass.async_block_till_done()
    item = _room(await _get(client), prime.id)["batteries"][0]
    assert item["status"] == "ok" and not item["acked"] and item["replaced_at"]


async def test_hand_settings(hass: HomeAssistant, remote, entry, hass_ws_client) -> None:
    prime, device, battery = remote
    client = await hass_ws_client(hass)
    hass.states.async_set(battery, "55", {"device_class": "battery"})
    await hass.async_block_till_done()
    msg = await _ws(client, action="set_battery", id=device.id, changes={"kind": "batterie", "ref": "USB-C", "threshold": 60})
    assert msg["success"], msg
    room = _room(msg["result"], prime.id)
    assert room["battery_alert"]["text"] == "1 batterie à recharger"
    assert room["batteries"][0]["ref"] == "USB-C"
    msg = await _ws(client, action="set_battery", id=device.id, changes={"kind": "ignore"})
    assert _room(msg["result"], prime.id)["battery_alert"] is None
    msg = await _ws(client, action="set_battery_threshold", threshold=30)
    assert msg["result"]["battery_threshold"] == 30
    assert not (await _ws(client, action="set_battery_threshold", threshold=99))["success"]
    assert not (await _ws(client, action="set_battery", id="nope", changes={}))["success"]
    # Kept across a restart of the integration.
    await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()
    item = _room(await _get(client), prime.id)["batteries"][0]
    assert item["kind"] == "ignore" and item["threshold"] == 60
