"""Physical controls: gestures of an event entity run room actions."""

from __future__ import annotations

import pytest
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from pytest_homeassistant_custom_component.common import async_mock_service

from custom_components.avantium.core.commands import default_action, effective_mapping, next_ambiance, validate_mapping

from .test_integration import entry  # noqa: F401
from .test_rooms import _ws, house  # noqa: F401


def test_defaults_and_validation():
    assert default_action("press") == "toggle"
    assert default_action("double_press") == "ambiance_next"
    assert default_action("long_press") == "sleep"
    assert default_action("short_release") == "none"
    assert default_action("rotate_right") == "brighter"
    assert default_action("rotate_left") == "dimmer"
    assert effective_mapping(["press", "hold"], {"press": "covers_toggle"}) == {"press": "covers_toggle", "hold": "sleep"}
    assert next_ambiance("blanc", ["naturel", "blanc", "spatial"]) == "spatial"
    assert next_ambiance("spatial", ["naturel", "blanc", "spatial"]) == "naturel"
    with pytest.raises(ValueError):
        validate_mapping({"press": "explode"})


async def test_gestures_drive_the_room(hass: HomeAssistant, house, entry, hass_ws_client) -> None:
    async_mock_service(hass, "light", "turn_on")
    async_mock_service(hass, "light", "turn_off")
    prime, _hub, ids = house
    ent_reg = er.async_get(hass)
    ev = ent_reg.async_get_or_create("event", "demo", "prime_bouton", suggested_object_id="prime_bouton", original_name="Bouton")
    ent_reg.async_update_entity(ev.entity_id, area_id=prime.id)
    types = ["press", "double_press", "long_press", "short_release"]
    hass.states.async_set(ev.entity_id, "unknown", {"event_types": types, "friendly_name": "Bouton"})
    client = await hass_ws_client(hass)
    await _ws(client, action="manage_area", area_id=prime.id, managed=True)
    data = (await _ws(client, action="apply_labels", assignments=[
        {"entity_id": ids["bedside"], "role": "bedside"},
        {"entity_id": ev.entity_id, "role": "command"},
    ]))["result"]
    await hass.async_block_till_done()
    room = next(r for r in data["rooms"] if r["area_id"] == prime.id)
    ctl = room["engine"]["controls"][ev.entity_id]
    assert ctl["mapping"]["press"] == "toggle" and ctl["mapping"]["short_release"] == "none"

    def press(kind, n):
        hass.states.async_set(ev.entity_id, f"2026-12-15T10:00:0{n}+00:00", {"event_types": types, "event_type": kind, "friendly_name": "Bouton"})

    press("press", 1)
    await hass.async_block_till_done()
    assert hass.states.get("light.prime_eclairage").state == "on"
    press("short_release", 2)
    await hass.async_block_till_done()
    assert hass.states.get("light.prime_eclairage").state == "on"
    press("press", 3)
    await hass.async_block_till_done()
    assert hass.states.get("light.prime_eclairage").state == "off"

    # Learning mode reads the last gesture; a chosen mapping replaces the default.
    data = (await _ws(client, action="set_command", area_id=prime.id, entity_id=ev.entity_id, mapping={"double_press": "naturel", "press": "none"}))["result"]
    room = next(r for r in data["rooms"] if r["area_id"] == prime.id)
    ctl = room["engine"]["controls"][ev.entity_id]
    assert ctl["last"]["type"] == "press" and ctl["mapping"]["double_press"] == "naturel"
    press("press", 4)
    await hass.async_block_till_done()
    assert hass.states.get("light.prime_eclairage").state == "off"
    press("double_press", 5)
    await hass.async_block_till_done()
    assert hass.states.get("light.prime_eclairage").state == "on"

    bad = await _ws(client, action="set_command", area_id=prime.id, entity_id=ids["bedside"], mapping={})
    assert not bad["success"]
