"""Real-life scenarios: what a day at home can throw at a room.

Each test plays a situation end to end (sensors, gestures, failures, restart)
and checks what the lamps receive and what the room says.
"""

from __future__ import annotations

from datetime import timedelta

import pytest
from homeassistant.core import HomeAssistant, ServiceCall
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util
from pytest_homeassistant_custom_component.common import async_fire_time_changed, async_mock_service

from .test_engine import _setup
from .test_integration import entry  # noqa: F401
from .test_rooms import _ws, house  # noqa: F401

TYPES = ["press", "double_press", "long_press"]


async def _room(client, area_id):
    await client.send_json_auto_id({"type": "avantium/module/get", "module": "rooms"})
    data = (await client.receive_json())["result"]
    return next(r for r in data["rooms"] if r["area_id"] == area_id)


async def _button(hass, client, prime, ids, action, bedroom=False):
    """A button whose single press runs ``action`` (in a bedroom if ``bedroom``)."""
    ent_reg = er.async_get(hass)
    ev = ent_reg.async_get_or_create("event", "demo", "prime_bouton", suggested_object_id="prime_bouton", original_name="Bouton")
    ent_reg.async_update_entity(ev.entity_id, area_id=prime.id)
    hass.states.async_set(ev.entity_id, "unknown", {"event_types": TYPES, "friendly_name": "Bouton"})
    await _ws(client, action="manage_area", area_id=prime.id, managed=True)
    if bedroom:
        await _ws(client, action="set_bedroom", area_id=prime.id, bedroom=True)
    await _ws(client, action="apply_labels", assignments=[
        {"entity_id": ids["bedside"], "role": "bedside"},
        {"entity_id": ids["cover"], "role": "cover"},
        {"entity_id": ev.entity_id, "role": "command"},
    ])
    await hass.async_block_till_done()
    msg = await _ws(client, action="set_command", area_id=prime.id, entity_id=ev.entity_id, mapping={"press": action})
    assert msg["success"], msg
    count = 0

    async def press() -> None:
        nonlocal count
        count += 1
        hass.states.async_set(ev.entity_id, f"2026-12-15T10:00:{count:02d}+00:00", {"event_types": TYPES, "event_type": "press", "friendly_name": "Bouton"})
        await hass.async_block_till_done()

    return press


@pytest.mark.parametrize("action", ["on", "off", "ambiance_next", "naturel", "sleep", "auto", "reevaluate", "covers_toggle", "house_absent", "all_off"])
async def test_every_gesture_action(hass: HomeAssistant, house, entry, hass_ws_client, action) -> None:  # noqa: F811
    """Each action of a physical button does its job and never logs « impossible »."""
    async_mock_service(hass, "light", "turn_on")
    async_mock_service(hass, "light", "turn_off")
    covers = [*async_mock_service(hass, "cover", "open_cover"), *async_mock_service(hass, "cover", "close_cover")]
    del covers
    cover_calls = []
    for service in ("open_cover", "close_cover", "set_cover_position", "stop_cover"):
        cover_calls.append(async_mock_service(hass, "cover", service))
    client = await hass_ws_client(hass)
    prime, _hub, ids = house
    # Sommeil is only offered in a bedroom (v0.59.10).
    press = await _button(hass, client, prime, ids, action, bedroom=action == "sleep")
    light = "light.prime_eclairage"
    if action in ("off", "all_off"):
        await _ws(client, action="power", area_id=prime.id, on=True)
        await hass.async_block_till_done()
        assert hass.states.get(light).state == "on"
    before = await _room(client, prime.id)
    await press()
    after = await _room(client, prime.id)
    eng = after["engine"]
    if action in ("on", "ambiance_next", "naturel"):
        assert hass.states.get(light).state == "on"
    if action in ("off", "all_off"):
        assert hass.states.get(light).state == "off"
    if action == "ambiance_next":
        assert eng["ambiance"] != before["engine"]["ambiance"]
    if action == "sleep":
        assert eng["profile"] == "sommeil" or eng["asleep"]
    if action == "auto":
        assert eng["control"] != before["engine"]["control"]
    if action == "covers_toggle":
        assert any(calls for calls in cover_calls)
    if action == "house_absent":
        assert hass.states.get("select.avantium_mode_maison").state == "absent"
    await client.send_json_auto_id({"type": "avantium/module/get", "module": "diagnostic"})
    diag = (await client.receive_json())["result"]
    journal = next(r for r in diag["rooms"] if r["area_id"] == prime.id)["engine"]["journal"]
    assert not [j["text"] for j in journal if "impossible" in j["text"]]


async def test_sleep_gesture_ignored_outside_a_bedroom(hass: HomeAssistant, house, entry, hass_ws_client) -> None:  # noqa: F811
    """A stored « sommeil » gesture never puts a room that is not a bedroom to sleep."""
    async_mock_service(hass, "light", "turn_on")
    async_mock_service(hass, "light", "turn_off")
    client = await hass_ws_client(hass)
    prime, _hub, ids = house
    press = await _button(hass, client, prime, ids, "sleep")
    await press()
    eng = (await _room(client, prime.id))["engine"]
    assert eng["profile"] != "sommeil"
    assert not eng["asleep"]


async def test_user_takes_over_an_ambiance_trial(hass: HomeAssistant, house, entry, hass_ws_client, freezer) -> None:  # noqa: F811
    """Switching the room on during a trial ends it: no « back to dark » 2 min later."""
    async_mock_service(hass, "light", "turn_on")
    off = async_mock_service(hass, "light", "turn_off")
    client = await hass_ws_client(hass)
    prime, ids = await _setup(hass, house, client)
    draft = {"name": "Brouillon", "color": "#ff0000", "rgb": {"colors": ["#ff0000"], "animate": False, "period_s": 60}}
    await client.send_json_auto_id({"type": "avantium/module/update", "module": "themes",
                                    "changes": {"action": "try_theme", "area_id": prime.id, "theme": draft}})
    assert (await client.receive_json())["success"]
    await _ws(client, action="power", area_id=prime.id, on=True)
    await hass.async_block_till_done()
    room = await _room(client, prime.id)
    assert room["engine"]["trial"] is None and room["engine"]["on"] is True
    before = len(off)
    freezer.tick(timedelta(seconds=150))
    async_fire_time_changed(hass)
    await hass.async_block_till_done()
    assert not [c for c in off[before:] if ids["bedside"] in str(c.data["entity_id"])]
    assert hass.states.get("light.prime_eclairage").state == "on"


async def test_trial_needs_a_valid_draft_and_admin(hass: HomeAssistant, house, entry, hass_ws_client, hass_admin_user) -> None:  # noqa: F811
    client = await hass_ws_client(hass)
    prime, _ids = await _setup(hass, house, client)
    await client.send_json_auto_id({"type": "avantium/module/update", "module": "themes",
                                    "changes": {"action": "try_theme", "area_id": prime.id, "theme": {"name": ""}}})
    assert not (await client.receive_json())["success"]
    await client.send_json_auto_id({"type": "avantium/module/update", "module": "themes",
                                    "changes": {"action": "try_theme", "area_id": "nulle_part", "theme": {"name": "X", "rgb": {"colors": ["#ffffff"]}}}})
    assert not (await client.receive_json())["success"]
    hass_admin_user.groups = []
    await client.send_json_auto_id({"type": "avantium/module/update", "module": "themes",
                                    "changes": {"action": "try_theme", "area_id": prime.id, "theme": {"name": "X", "rgb": {"colors": ["#ffffff"]}}}})
    msg = await client.receive_json()
    assert not msg["success"] and msg["error"]["code"] == "unauthorized"


async def test_lamp_refusing_commands_does_not_stop_the_room(hass: HomeAssistant, house, entry, hass_ws_client) -> None:  # noqa: F811
    """One lamp that errors: the others still get their command, the refusal is traced."""
    sent: list[str] = []

    async def turn_on(call: ServiceCall) -> None:
        ids = call.data["entity_id"]
        ids = [ids] if isinstance(ids, str) else ids
        if "light.prime_chevet" in ids:
            raise HomeAssistantError("Zigbee : pas de réponse")
        sent.extend(ids)

    hass.services.async_register("light", "turn_on", turn_on)
    async_mock_service(hass, "light", "turn_off")
    client = await hass_ws_client(hass)
    prime, _hub, ids = house
    hass.states.async_set(ids["lamp"], "off", {"supported_color_modes": ["brightness"]})
    await _ws(client, action="manage_area", area_id=prime.id, managed=True)
    await _ws(client, action="apply_labels", assignments=[
        {"entity_id": ids["bedside"], "role": "bedside"},
        {"entity_id": ids["lamp"], "role": "ambient"},
    ])
    await hass.async_block_till_done()
    msg = await _ws(client, action="power", area_id=prime.id, on=True)
    assert msg["success"], msg
    await hass.async_block_till_done()
    assert ids["lamp"] in sent
    await client.send_json_auto_id({"type": "avantium/module/update", "module": "diagnostic", "changes": {"action": "report"}})
    report = (await client.receive_json())["result"]
    assert report["summary"]["commands_failed"] >= 1
    assert any(f["title"] == "Commande refusée" and ids["bedside"] in f["detail"] for f in report["findings"])
    assert any("refusé" in e["text"] for e in report["trace"]["errors"])


async def test_flapping_presence_switches_on_once(hass: HomeAssistant, house, entry, hass_ws_client, freezer) -> None:  # noqa: F811
    """A radar that flickers on and off: one switch-on, no switch-off before the absence delay."""
    on = async_mock_service(hass, "light", "turn_on")
    off = async_mock_service(hass, "light", "turn_off")
    client = await hass_ws_client(hass)
    hass.states.async_set("binary_sensor.prime_radar", "off", {"device_class": "occupancy"})
    prime, ids = await _setup(hass, house, client)
    for _ in range(6):
        hass.states.async_set("binary_sensor.prime_radar", "on")
        await hass.async_block_till_done()
        freezer.tick(timedelta(seconds=5))
        async_fire_time_changed(hass)
        hass.states.async_set("binary_sensor.prime_radar", "off")
        await hass.async_block_till_done()
        freezer.tick(timedelta(seconds=5))
        async_fire_time_changed(hass)
        await hass.async_block_till_done()
    assert hass.states.get("light.prime_eclairage").state == "on"
    assert not [c for c in off if ids["bedside"] in str(c.data["entity_id"])]
    room = await _room(client, prime.id)
    switched_on = [c for c in on if c.data.get("entity_id") == ids["bedside"] and c.data.get("brightness", 0) > 1]
    assert switched_on and room["engine"]["pending"] == "off"
    # Then nobody: the room goes dark after its absence delay
    freezer.tick(timedelta(minutes=30))
    async_fire_time_changed(hass, fire_all=True)
    await hass.async_block_till_done()
    assert hass.states.get("light.prime_eclairage").state == "off"


async def test_restart_keeps_the_room_and_lights_nothing(hass: HomeAssistant, house, entry, hass_ws_client) -> None:  # noqa: F811
    """After a Home Assistant restart (entry reload): same state, journal kept, no lamp switched on."""
    on = async_mock_service(hass, "light", "turn_on")
    async_mock_service(hass, "light", "turn_off")
    client = await hass_ws_client(hass)
    prime, ids = await _setup(hass, house, client)
    await _ws(client, action="room_control", area_id=prime.id, control="manuel")
    await hass.async_block_till_done()
    journal_before = len((await _room(client, prime.id))["engine"] and [1])
    del journal_before
    before = len(on)
    assert await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()
    async_fire_time_changed(hass, dt_util.utcnow() + timedelta(seconds=30))
    await hass.async_block_till_done()
    client = await hass_ws_client(hass)
    room = await _room(client, prime.id)
    assert room["engine"]["control"] == "manuel" and room["engine"]["on"] is False
    assert not [c for c in on[before:] if c.data.get("entity_id") == ids["bedside"]]
    await client.send_json_auto_id({"type": "avantium/module/get", "module": "diagnostic"})
    diag = (await client.receive_json())["result"]
    assert next(r for r in diag["rooms"] if r["area_id"] == prime.id)["engine"]["journal"]
