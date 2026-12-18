"""Physical controls: gestures of an event entity run room actions."""

from __future__ import annotations

import asyncio

import pytest
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from pytest_homeassistant_custom_component.common import async_mock_service

from custom_components.avantium.core.commands import default_action, dim_factor, effective_mapping, next_ambiance, validate_mapping

from .test_integration import entry  # noqa: F401
from .test_rooms import _ws, house  # noqa: F401


def test_defaults_and_validation():
    assert default_action("press") == "toggle"
    assert default_action("double_press") == "ambiance_next"
    assert default_action("long_press") == "sleep"
    assert default_action("short_release") == "none"
    assert default_action("rotate_right") == "brighter_5"  # 5 % by default, 10 % still on offer
    assert default_action("rotate_left") == "dimmer_5"
    for kind in ("step", "slow", "fast"):  # PresKnob and Hue dial (Zigbee2MQTT) names
        assert default_action(f"rotate_right_{kind}") == "brighter_5"
        assert default_action(f"dial_rotate_left_{kind}") == "dimmer_5"
    assert validate_mapping({"rotate_right_step": "brighter", "rotate_left_step": "dimmer_5"})
    assert (dim_factor("rotate_right_step"), dim_factor("rotate_left_slow"), dim_factor("dial_rotate_right_fast")) == (1, 1, 3)
    assert effective_mapping(["press", "hold"], {"press": "covers_toggle"}) == {"press": "covers_toggle", "hold": "sleep"}
    # Outside a bedroom, Sommeil is never mapped, even when stored.
    assert default_action("long_press", bedroom=False) == "naturel"
    assert effective_mapping(["hold", "press"], {"press": "sleep"}, bedroom=False) == {"hold": "naturel", "press": "toggle"}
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
    assert ctl["mapping"]["long_press"] == ("sleep" if room["bedroom"] else "naturel")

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


async def test_rotary_notches_add_up(hass: HomeAssistant, house, entry, hass_ws_client) -> None:
    """A fast turn (one event per notch, as the PresKnob sends) becomes one change per send."""
    async_mock_service(hass, "light", "turn_on")
    async_mock_service(hass, "light", "turn_off")
    prime, _hub, ids = house
    ent_reg = er.async_get(hass)
    ev = ent_reg.async_get_or_create("event", "esphome", "presknob_variateur", suggested_object_id="presknob_variateur", original_name="Variateur")
    ent_reg.async_update_entity(ev.entity_id, area_id=prime.id)
    types = ["click", "double_click", "long_press", "rotate_left_step", "rotate_left_slow", "rotate_left_fast",
             "rotate_right_step", "rotate_right_slow", "rotate_right_fast"]
    hass.states.async_set(ev.entity_id, "unknown", {"event_types": types, "friendly_name": "Variateur"})
    client = await hass_ws_client(hass)
    await _ws(client, action="manage_area", area_id=prime.id, managed=True)
    data = (await _ws(client, action="apply_labels", assignments=[
        {"entity_id": ids["bedside"], "role": "bedside"},
        {"entity_id": ev.entity_id, "role": "command"},
    ]))["result"]
    await hass.async_block_till_done()
    room = next(r for r in data["rooms"] if r["area_id"] == prime.id)
    assert room["engine"]["controls"][ev.entity_id]["mapping"] == {
        "click": "toggle", "double_click": "ambiance_next", "long_press": "naturel",  # prime is not a bedroom
        **{f"rotate_left_{k}": "dimmer_5" for k in ("step", "slow", "fast")},
        **{f"rotate_right_{k}": "brighter_5" for k in ("step", "slow", "fast")},
    }
    rt = entry.runtime_data
    engine = rt.modules["rooms"].engines[prime.id]

    def send(kind, n):
        hass.states.async_set(ev.entity_id, f"2026-12-15T10:00:{n:02d}+00:00", {"event_types": types, "event_type": kind, "friendly_name": "Variateur"})

    send("click", 1)
    await hass.async_block_till_done()
    assert engine.state["on"]
    start = engine.level()
    sent: list[float | None] = []
    gate = asyncio.Event()
    real_turn_on = engine.async_turn_on

    async def slow_turn_on(level=None, source="user"):
        sent.append(level)
        await gate.wait()  # a lamp that answers slowly, like Zigbee
        await real_turn_on(level, source)

    engine.async_turn_on = slow_turn_on
    send("rotate_right_step", 2)
    await asyncio.sleep(0)
    for n, kind in ((3, "rotate_right_slow"), (4, "rotate_right_fast"), (5, "rotate_left_slow")):
        send(kind, n)  # arrive while the first one is still being sent
        await asyncio.sleep(0)
    gate.set()
    await hass.async_block_till_done()
    assert sent == [start + 5, min(100, start + 20)]  # +1, then +1 +3 −1 notches of 5 % in one command
    assert engine.level() == min(100, start + 20)

    # A knob saved with the 10 % actions keeps them.
    engine.async_turn_on = real_turn_on
    await _ws(client, action="set_command", area_id=prime.id, entity_id=ev.entity_id, mapping={"rotate_left_step": "dimmer"})
    before = engine.level()
    send("rotate_left_step", 6)
    await hass.async_block_till_done()
    assert engine.level() == max(1, before - 10)
