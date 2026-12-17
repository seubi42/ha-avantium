"""Door contacts that switch a room on (WC…), and water leak detectors."""

from __future__ import annotations

from datetime import timedelta

from homeassistant.components import persistent_notification
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util
from pytest_homeassistant_custom_component.common import MockConfigEntry, async_fire_time_changed, async_mock_service

from custom_components.avantium.const import DOMAIN

from .test_integration import entry  # noqa: F401
from .test_rooms import _ws, house  # noqa: F401

LIGHT = "light.prime_eclairage"


def _module(hass):
    return hass.config_entries.async_loaded_entries(DOMAIN)[0].runtime_data.modules["rooms"]


def _add(hass, area, uid, name, device_class, state="off"):
    cfg = MockConfigEntry(domain="demo")
    cfg.add_to_hass(hass)
    ent_reg = er.async_get(hass)
    item = ent_reg.async_get_or_create("binary_sensor", "demo", uid, config_entry=cfg, suggested_object_id=uid,
                                       original_device_class=device_class, original_name=name)
    ent_reg.async_update_entity(item.entity_id, area_id=area.id)
    hass.states.async_set(item.entity_id, state, {"friendly_name": name, "device_class": device_class})
    return item.entity_id


async def _room(hass, house, hass_ws_client, *, radar: bool, **prefs):
    async_mock_service(hass, "light", "turn_on")
    async_mock_service(hass, "light", "turn_off")
    prime, _hub, ids = house
    client = await hass_ws_client(hass)
    door = _add(hass, prime, "prime_porte", "Porte WC", "door")
    window = _add(hass, prime, "prime_fenetre", "Fenêtre", "window")
    hass.states.async_set(ids["radar"], "off", {"device_class": "occupancy"})
    await _ws(client, action="manage_area", area_id=prime.id, managed=True)
    roles = [{"entity_id": ids["bedside"], "role": "bedside"}, {"entity_id": door, "role": "opening"},
             {"entity_id": window, "role": "opening"}]
    roles.append({"entity_id": ids["radar"], "role": "presence" if radar else "excluded"})
    msg = await _ws(client, action="apply_labels", assignments=roles)
    assert msg["success"], msg
    if prefs:
        msg = await _ws(client, action="set_prefs", area_id=prime.id, changes=prefs)
        assert msg["success"], msg
    await hass.async_block_till_done()
    return client, prime, ids, door, window, _module(hass).engines[prime.id]


async def _wait(hass, freezer, seconds):
    freezer.tick(timedelta(seconds=seconds))
    async_fire_time_changed(hass, dt_util.utcnow())
    await hass.async_block_till_done()


async def test_door_alone_lights_a_wc(hass: HomeAssistant, house, entry, hass_ws_client, freezer) -> None:  # noqa: F811
    _c, _prime, _ids, door, window, engine = await _room(hass, house, hass_ws_client, radar=False, door_trigger=True, door_hold_s=120)
    assert engine.door_sensors() == [door]  # the window does not count
    hass.states.async_set(window, "on", {"device_class": "window"})
    await hass.async_block_till_done()
    assert hass.states.get(LIGHT).state == "off"
    hass.states.async_set(door, "on", {"device_class": "door"})
    await hass.async_block_till_done()
    assert hass.states.get(LIGHT).state == "on"
    assert engine.source == "porte" and engine.reason.startswith("Allumé : porte")
    # Closing the door behind you starts the count again.
    await _wait(hass, freezer, 100)
    hass.states.async_set(door, "off", {"device_class": "door"})
    await hass.async_block_till_done()
    await _wait(hass, freezer, 100)
    assert hass.states.get(LIGHT).state == "on"
    await _wait(hass, freezer, 30)
    assert hass.states.get(LIGHT).state == "off"


async def test_door_trigger_off_does_nothing(hass: HomeAssistant, house, entry, hass_ws_client, freezer) -> None:  # noqa: F811
    _c, _prime, _ids, door, _w, engine = await _room(hass, house, hass_ws_client, radar=False)
    hass.states.async_set(door, "on", {"device_class": "door"})
    await hass.async_block_till_done()
    assert hass.states.get(LIGHT).state == "off"
    assert engine.door_until is None


async def test_door_then_radar_takes_over(hass: HomeAssistant, house, entry, hass_ws_client, freezer) -> None:  # noqa: F811
    _c, _prime, ids, door, _w, engine = await _room(hass, house, hass_ws_client, radar=True, door_trigger=True, door_hold_s=300, absence_delay_s=60)
    hass.states.async_set(door, "on", {"device_class": "door"})
    await hass.async_block_till_done()
    assert hass.states.get(LIGHT).state == "on" and engine.source == "porte"
    hass.states.async_set(ids["radar"], "on", {"device_class": "occupancy"})
    await hass.async_block_till_done()
    assert engine.door_until is None and engine.source == "capteur"
    # Going out: the radar still sees you when the door opens, nothing is held.
    hass.states.async_set(door, "off", {"device_class": "door"})
    await hass.async_block_till_done()
    assert engine.door_until is None
    hass.states.async_set(ids["radar"], "off", {"device_class": "occupancy"})
    await hass.async_block_till_done()
    await _wait(hass, freezer, 61)
    assert hass.states.get(LIGHT).state == "off"


async def test_water_leak(hass: HomeAssistant, house, entry, hass_ws_client) -> None:  # noqa: F811
    prime, _hub, _ids = house
    client = await hass_ws_client(hass)
    leak = _add(hass, prime, "prime_fuite", "Fuite lave-linge", "moisture")
    await client.send_json_auto_id({"type": "avantium/module/get", "module": "rooms"})
    data = (await client.receive_json())["result"]
    room = next(r for r in data["rooms"] if r["area_id"] == prime.id)
    assert next(e for e in room["equipment"] if e["entity_id"] == leak)["role"] == "leak"
    await _ws(client, action="manage_area", area_id=prime.id, managed=True)
    await _ws(client, action="apply_labels", assignments=[{"entity_id": leak, "role": "leak"}])
    await hass.async_block_till_done()
    hass.states.async_set(leak, "on", {"device_class": "moisture", "friendly_name": "Fuite lave-linge"})
    await hass.async_block_till_done()
    notes = persistent_notification._async_get_or_create_notifications(hass)
    assert "avantium_fuite_eau" in notes and "Fuite lave-linge" in notes["avantium_fuite_eau"]["message"]
    await client.send_json_auto_id({"type": "avantium/module/get", "module": "rooms"})
    data = (await client.receive_json())["result"]
    room = next(r for r in data["rooms"] if r["area_id"] == prime.id)
    assert room["leaks"] == [{"entity_id": leak, "name": "Fuite lave-linge", "wet": True}]
    hass.states.async_set(leak, "off", {"device_class": "moisture"})
    await hass.async_block_till_done()
    assert "avantium_fuite_eau" not in persistent_notification._async_get_or_create_notifications(hass)


async def test_window_sensor_of_a_shutter(hass: HomeAssistant, house, entry, hass_ws_client) -> None:  # noqa: F811
    """A contact set on a shutter's window in the plan shows on the room's shutter."""
    _c, prime, ids, _door, window, _engine = await _room(hass, house, hass_ws_client, radar=True)
    client = await hass_ws_client(hass)
    await _ws(client, action="apply_labels", assignments=[{"entity_id": ids["cover"], "role": "cover"}])
    floor = {"id": "f", "name": "RDC", "width": 1000, "height": 800, "grid": 20, "walls": [], "rooms": [], "lights": [],
             "openings": [{"type": "window", "x": 10, "y": 10, "length": 80, "angle": 0, "entity": ids["cover"], "sensor": "binary_sensor.velux"}]}
    await client.send_json_auto_id({"type": "avantium/module/update", "module": "plan", "changes": {"action": "set_plan", "plan": {"floors": [floor]}}})
    assert (await client.receive_json())["success"]
    hass.states.async_set("binary_sensor.velux", "on", {"friendly_name": "Velux", "device_class": "window"})
    hass.states.async_set(window, "off", {"friendly_name": "Fenêtre", "device_class": "window"})
    await hass.async_block_till_done()
    await client.send_json_auto_id({"type": "avantium/module/get", "module": "rooms"})
    room = next(r for r in (await client.receive_json())["result"]["rooms"] if r["area_id"] == prime.id)
    assert room["windows"] == [
        {"entity_id": "binary_sensor.velux", "cover": ids["cover"], "name": "Velux", "open": True},
        {"entity_id": window, "cover": None, "name": "Fenêtre", "open": False},
    ]


async def test_presence_trigger_names_the_sensor(hass: HomeAssistant, house, entry, hass_ws_client, freezer) -> None:  # noqa: F811
    client, prime, ids, door, _w, engine = await _room(hass, house, hass_ws_client, radar=True, door_trigger=True, door_hold_s=60)
    pir = _add(hass, prime, "prime_pir", "PIR fond", "motion")
    msg = await _ws(client, action="apply_labels", assignments=[{"entity_id": pir, "role": "presence"}])
    assert msg["success"], msg
    await hass.async_block_till_done()
    sensor = "sensor.prime_presence_declencheur"
    assert hass.states.get(sensor) is not None
    # The PIR sees someone first: it is the trigger; the radar after it is not.
    hass.states.async_set(pir, "on", {"device_class": "motion", "friendly_name": "PIR fond"})
    await hass.async_block_till_done()
    hass.states.async_set(ids["radar"], "on", {"device_class": "occupancy"})
    await hass.async_block_till_done()
    state = hass.states.get(sensor)
    assert state.state == "PIR fond" and state.attributes["entity_id"] == pir
    assert sum(1 for line in engine.journal if line["kind"] == "presence") == 1
    # Everyone gone, then the radar first.
    hass.states.async_set(pir, "off", {"device_class": "motion", "friendly_name": "PIR fond"})
    hass.states.async_set(ids["radar"], "off", {"device_class": "occupancy"})
    await hass.async_block_till_done()
    hass.states.async_set(ids["radar"], "on", {"device_class": "occupancy"})
    await hass.async_block_till_done()
    assert hass.states.get(sensor).attributes["entity_id"] == ids["radar"]
    # Empty again, then the door: the door is the trigger.
    hass.states.async_set(ids["radar"], "off", {"device_class": "occupancy"})
    await hass.async_block_till_done()
    hass.states.async_set(door, "on", {"device_class": "door", "friendly_name": "Porte WC"})
    await hass.async_block_till_done()
    assert hass.states.get(sensor).state == "Porte WC"
    assert any(line["kind"] == "presence" and line["text"] == "Présence détectée par Porte WC" for line in engine.journal)
    assert engine.snapshot()["presence_trigger"]["entity_id"] == door
    # The journal's « why » names the detector, not just « capteur »
    assert engine.journal[0]["ctx"].get("trigger") == "Porte WC", engine.journal[0]
