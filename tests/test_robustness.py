"""Robustness: restart during a transition, unavailable lamps, pacing, deleted area."""

from __future__ import annotations

from datetime import timedelta

from homeassistant.core import HomeAssistant
from homeassistant.helpers import area_registry as ar
from homeassistant.util import dt as dt_util
from pytest_homeassistant_custom_component.common import async_fire_time_changed, async_mock_service

from .test_engine import _setup
from .test_integration import entry  # noqa: F401
from .test_rooms import _ws, house  # noqa: F401


def _rooms(entry):  # noqa: F811
    return entry.runtime_data.modules["rooms"]


async def _restart(hass, entry, area_id, **state):  # noqa: F811
    module = _rooms(entry)
    module._engine_state[area_id] = {**module._engine_state.get(area_id, {}), **state}
    module._save()
    assert await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()
    return _rooms(entry).engines[area_id]


async def test_restart_during_bedtime_and_wakeup(hass: HomeAssistant, house, entry, hass_ws_client, freezer) -> None:  # noqa: F811
    on = async_mock_service(hass, "light", "turn_on")
    async_mock_service(hass, "light", "turn_off")
    client = await hass_ws_client(hass)
    hass.states.async_set("binary_sensor.prime_radar", "off", {"device_class": "occupancy"})  # empty room
    prime, ids = await _setup(hass, house, client)
    await _ws(client, action="set_bedroom", area_id=prime.id, bedroom=True)
    await hass.async_block_till_done()
    soon = (dt_util.now() + timedelta(minutes=5)).isoformat()

    count = len(on)
    engine = await _restart(hass, entry, prime.id, t_kind="bedtime", t_end=soon, asleep=True, on=True)
    assert engine.state["asleep"] and engine.state["control"] == "manuel" and engine.transition is None
    assert engine.state["t_kind"] is None and len(on) == count  # nothing replayed, nothing lit
    assert any("Coucher interrompu" in j["text"] for j in engine.journal)

    engine = await _restart(hass, entry, prime.id, t_kind="wakeup", t_end=soon, asleep=True, on=False, control="auto")
    assert engine.state["asleep"] and engine.state["wake_exit_at"] and engine.transition is None
    freezer.tick(timedelta(minutes=6))
    async_fire_time_changed(hass)
    await hass.async_block_till_done()
    assert not engine.state["asleep"] and engine.state["wake_exit_at"] is None
    assert len(on) == count  # left Sommeil at the planned time, without relighting


async def test_unavailable_lamp_and_pacing(hass: HomeAssistant, house, entry, hass_ws_client) -> None:  # noqa: F811
    on = async_mock_service(hass, "light", "turn_on")
    async_mock_service(hass, "light", "turn_off")
    client = await hass_ws_client(hass)
    hass.states.async_set("binary_sensor.prime_radar", "off", {"device_class": "occupancy"})
    prime, ids = await _setup(hass, house, client)
    hass.states.async_set(ids["bedside"], "unavailable", {})
    await _ws(client, action="power", area_id=prime.id, on=True)
    await hass.async_block_till_done()
    assert not [c for c in on if c.data["entity_id"] == ids["bedside"]]
    assert hass.states.get("light.prime_eclairage").state == "on"  # the room still works

    hass.states.async_set(ids["bedside"], "on", {"supported_color_modes": ["color_temp"], "brightness": 100})
    engine = _rooms(entry).engines[prime.id]
    count = len(on)
    for level in (20, 40, 60, 80):
        await _ws(client, action="dimmer", area_id=prime.id, level=level)
    await hass.async_block_till_done()
    sent = [c for c in on[count:] if c.data["entity_id"] == ids["bedside"]]
    assert len(sent) == 1 and engine.commands_coalesced >= 2
    async_fire_time_changed(hass, dt_util.utcnow() + timedelta(seconds=1))
    await hass.async_block_till_done()
    sent = [c for c in on[count:] if c.data["entity_id"] == ids["bedside"]]
    assert len(sent) == 2  # the latest level, once the gap is over
    assert sent[-1].data["brightness"] > sent[0].data["brightness"]


async def test_deleted_area_leaves_nothing(hass: HomeAssistant, house, entry, hass_ws_client) -> None:  # noqa: F811
    async_mock_service(hass, "light", "turn_on")
    client = await hass_ws_client(hass)
    prime, _ids = await _setup(hass, house, client)
    await _ws(client, action="set_prefs", area_id=prime.id, changes={"lux_threshold": 80})
    module = _rooms(entry)
    assert prime.id in module.engines and prime.id in module._prefs
    ar.async_get(hass).async_delete(prime.id)
    await hass.async_block_till_done()
    assert prime.id not in module.engines and prime.id not in module._prefs and prime.id not in module._validated
    assert hass.states.get("light.prime_eclairage") is None


def test_no_deprecated_device_lookup() -> None:
    """HA warns (and will fail) on device_registry.async_get_device: never call it."""
    import pathlib
    import re

    root = pathlib.Path(__file__).parent.parent / "custom_components" / "avantium"
    bad = [str(p.relative_to(root)) for p in root.rglob("*.py") if re.search(r"\.async_get_device\(", p.read_text(encoding="utf-8"))]
    assert not bad, f"async_get_device est dépréciée : {bad}"


async def test_setup_logs_no_ha_deprecation(hass, house, entry, hass_ws_client, caplog) -> None:  # noqa: F811
    """Loading Avantium and reading a room must not trigger a 'Detected that custom integration' warning."""
    client = await hass_ws_client(hass)
    prime, _ids = await _setup(hass, house, client)
    await client.send_json_auto_id({"type": "avantium/module/get", "module": "rooms"})
    msg = await client.receive_json()
    room = next(r for r in msg["result"]["rooms"] if r["area_id"] == prime.id)
    assert room["device_id"]
    assert "Detected that custom integration 'avantium'" not in caplog.text


async def test_unreachable_equipment_after_ten_minutes(hass: HomeAssistant, house, entry, hass_ws_client, freezer) -> None:  # noqa: F811
    """A confirmed lamp unavailable for 10 min: listed in the room, counted by the sensor."""
    async_mock_service(hass, "light", "turn_on")
    async_mock_service(hass, "light", "turn_off")
    client = await hass_ws_client(hass)
    prime, ids = await _setup(hass, house, client)
    rooms = _rooms(entry)
    hass.states.async_set(ids["bedside"], "unavailable", {"friendly_name": "Chevet"})
    await hass.async_block_till_done()
    assert rooms.unreachable_room(prime.id) == []  # a short hiccup shows nothing
    freezer.tick(timedelta(minutes=11))
    async_fire_time_changed(hass, fire_all=True)
    await hass.async_block_till_done()
    items = rooms.unreachable_room(prime.id)
    assert [i["entity_id"] for i in items] == [ids["bedside"]] and items[0]["kind"] == "lampe"
    sensor = hass.states.get("sensor.avantium_injoignables")
    assert sensor.state == "1" and sensor.attributes["pieces"] == ["PRIME"]
    hass.states.async_set(ids["bedside"], "on", {"friendly_name": "Chevet"})
    freezer.tick(timedelta(minutes=1))
    async_fire_time_changed(hass, fire_all=True)
    await hass.async_block_till_done()
    assert rooms.unreachable_room(prime.id) == []
    assert hass.states.get("sensor.avantium_injoignables").state == "0"
