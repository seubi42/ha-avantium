"""Modes Maison: Absent, return, openings, Vacances simulation."""

from __future__ import annotations

from datetime import datetime, timedelta

from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util
from pytest_homeassistant_custom_component.common import async_fire_time_changed, async_mock_service

from .test_integration import entry  # noqa: F401
from .test_rooms import _ws, house  # noqa: F401


async def _house(client, **changes):
    await client.send_json_auto_id({"type": "avantium/module/update", "module": "house", "changes": changes})
    return await client.receive_json()


async def _setup(hass, house, client):
    prime, _hub, ids = house
    hass.states.async_set(ids["radar"], "off", {"device_class": "occupancy"})
    await _ws(client, action="manage_area", area_id=prime.id, managed=True)
    await _ws(client, action="apply_labels", assignments=[
        {"entity_id": ids["bedside"], "role": "bedside"},
        {"entity_id": ids["radar"], "role": "presence"},
    ])
    await _ws(client, action="set_prefs", area_id=prime.id, changes={"absence_delay_s": 0})
    await hass.async_block_till_done()
    return prime, ids


def _local(hour, minute):
    return datetime(2026, 12, 16, hour, minute, tzinfo=dt_util.get_default_time_zone())


def _engine(hass, area_id):
    return hass.config_entries.async_loaded_entries("avantium")[0].runtime_data.modules["rooms"].engines[area_id]


async def test_absent_turns_off_and_ignores_detection(hass: HomeAssistant, house, entry, hass_ws_client) -> None:
    async_mock_service(hass, "light", "turn_on")
    off = async_mock_service(hass, "light", "turn_off")
    client = await hass_ws_client(hass)
    prime, ids = await _setup(hass, house, client)
    assert hass.states.get("select.avantium_mode_maison").state == "present"
    hass.states.async_set(ids["radar"], "on")
    await hass.async_block_till_done()
    assert hass.states.get("light.prime_eclairage").state == "on"

    msg = await _house(client, action="set_mode", mode="absent")
    assert msg["success"] and msg["result"]["mode"] == "absent"
    await hass.async_block_till_done()
    assert hass.states.get("light.prime_eclairage").state == "off" and off
    assert hass.states.get("select.avantium_mode_maison").state == "absent"

    # The cat walks by: nothing lights up.
    hass.states.async_set(ids["radar"], "off")
    await hass.async_block_till_done()
    hass.states.async_set(ids["radar"], "on")
    await hass.async_block_till_done()
    assert hass.states.get("light.prime_eclairage").state == "off"
    assert "Absent" in _engine(hass, prime.id).reason
    assert any(e["kind"] == "maison" for e in _engine(hass, prime.id).journal)

    # A hand still works.
    await _ws(client, action="power", area_id=prime.id, on=True)
    assert hass.states.get("light.prime_eclairage").state == "on"

    # Back to Présent through the entity: the rules decide again.
    await hass.services.async_call("select", "select_option", {"entity_id": "select.avantium_mode_maison", "option": "present"}, blocking=True)
    await hass.async_block_till_done()
    assert hass.states.get("select.avantium_mode_maison").state == "present"
    assert "présence" in _engine(hass, prime.id).reason.lower()


async def test_return_by_person_and_trigger(hass: HomeAssistant, house, entry, hass_ws_client) -> None:
    async_mock_service(hass, "light", "turn_on")
    async_mock_service(hass, "light", "turn_off")
    client = await hass_ws_client(hass)
    await _setup(hass, house, client)
    hass.states.async_set("person.seb", "not_home", {"friendly_name": "Seb"})
    hass.states.async_set("lock.porte", "locked", {"friendly_name": "Porte"})
    await _house(client, action="set_settings", changes={"return_triggers": ["lock.porte"]})

    await _house(client, action="set_mode", mode="absent")
    hass.states.async_set("person.seb", "home", {"friendly_name": "Seb"})
    await hass.async_block_till_done()
    assert hass.states.get("select.avantium_mode_maison").state == "present"
    assert hass.states.get("select.avantium_mode_maison").attributes["origine"] == "retour : Seb"

    await _house(client, action="set_mode", mode="absent")
    hass.states.async_set("lock.porte", "unlocked", {"friendly_name": "Porte"})
    await hass.async_block_till_done()
    assert hass.states.get("select.avantium_mode_maison").state == "present"


async def test_service_for_automations(hass: HomeAssistant, house, entry, hass_ws_client) -> None:
    client = await hass_ws_client(hass)
    await _setup(hass, house, client)
    await hass.services.async_call("avantium", "set_mode_maison", {"mode": "vacances", "retour": "2099-01-02"}, blocking=True)
    state = hass.states.get("select.avantium_mode_maison")
    assert state.state == "vacances" and state.attributes["retour"].startswith("2099-01-02T18:00")
    await hass.services.async_call("avantium", "set_mode_maison", {"mode": "Présent"}, blocking=True)
    assert hass.states.get("select.avantium_mode_maison").state == "present"


async def test_openings_reported_while_away(hass: HomeAssistant, house, entry, hass_ws_client) -> None:
    client = await hass_ws_client(hass)
    prime, ids = await _setup(hass, house, client)
    ent_reg = er.async_get(hass)
    win = ent_reg.async_get_or_create("binary_sensor", "demo", "prime_fenetre", suggested_object_id="prime_fenetre",
                                      original_device_class="window")
    ent_reg.async_update_entity(win.entity_id, area_id=prime.id)
    hass.states.async_set(win.entity_id, "on", {"device_class": "window", "friendly_name": "Fenêtre"})
    await _ws(client, action="apply_labels", assignments=[{"entity_id": win.entity_id, "role": "opening"}])
    await hass.async_block_till_done()

    msg = await _house(client, action="set_mode", mode="absent")
    assert [o["entity_id"] for o in msg["result"]["alerts"]] == [win.entity_id]
    notif = hass.states.get("persistent_notification.avantium_ouvertures")
    assert notif is None or True  # persistent notifications are not states in recent HA
    from homeassistant.components import persistent_notification
    notes = persistent_notification._async_get_or_create_notifications(hass)
    assert "avantium_ouvertures" in notes and "Fenêtre" in notes["avantium_ouvertures"]["message"]

    hass.states.async_set(win.entity_id, "off", {"device_class": "window", "friendly_name": "Fenêtre"})
    await hass.async_block_till_done()
    assert "avantium_ouvertures" not in persistent_notification._async_get_or_create_notifications(hass)


async def test_auto_leave_when_nobody_home(hass: HomeAssistant, house, entry, hass_ws_client) -> None:
    client = await hass_ws_client(hass)
    await _setup(hass, house, client)
    hass.states.async_set("person.seb", "home", {"friendly_name": "Seb"})
    await _house(client, action="set_settings", changes={"auto_leave": True, "leave_delay_min": 10})
    hass.states.async_set("person.seb", "not_home", {"friendly_name": "Seb"})
    await hass.async_block_till_done()
    assert hass.states.get("select.avantium_mode_maison").state == "present"
    async_fire_time_changed(hass, dt_util.utcnow() + timedelta(minutes=11))
    await hass.async_block_till_done()
    assert hass.states.get("select.avantium_mode_maison").state == "absent"


async def test_covers_closed_on_leave(hass: HomeAssistant, house, entry, hass_ws_client) -> None:
    covers = async_mock_service(hass, "cover", "close_cover")
    client = await hass_ws_client(hass)
    prime, ids = await _setup(hass, house, client)
    await _ws(client, action="apply_labels", assignments=[{"entity_id": ids["cover"], "role": "cover"}])
    await _house(client, action="set_settings", changes={"covers_close_on_leave": True})
    await _house(client, action="set_mode", mode="absent")
    await hass.async_block_till_done()
    assert covers and ids["cover"] in covers[-1].data["entity_id"]


async def test_vacances_simulation_lights_habit_rooms(hass: HomeAssistant, house, entry, hass_ws_client, freezer) -> None:
    async_mock_service(hass, "light", "turn_on")
    async_mock_service(hass, "light", "turn_off")
    client = await hass_ws_client(hass)
    freezer.move_to(_local(21, 0))  # a Wednesday evening, dark
    prime, ids = await _setup(hass, house, client)
    # Habits: someone in PRIME every evening 18:00-23:30
    sched = {"presence": {d: [[1080, 1410]] for d in ("mon", "tue", "wed", "thu", "fri", "sat", "sun")},
             "sleep": {d: [] for d in ("mon", "tue", "wed", "thu", "fri", "sat", "sun")}}
    await _ws(client, action="set_schedule", area_id=prime.id, schedule=sched)
    await _house(client, action="set_settings", changes={"sim_jitter_min": 0})
    msg = await _house(client, action="set_mode", mode="vacances", until="2099-01-01")
    await hass.async_block_till_done()
    assert msg["result"]["simulation"] == [prime.id]
    assert hass.states.get("light.prime_eclairage").state == "on"
    assert "simulation" in _engine(hass, prime.id).reason

    freezer.move_to(_local(23, 45))  # end of the habit range
    # fire_all: the frozen date is in the past, and async_fire_time_changed
    # compares it to the real wall clock (time.time()), so without it the
    # one-minute tick only ran when the suite was run before that date.
    async_fire_time_changed(hass, fire_all=True)
    await hass.async_block_till_done()
    assert hass.states.get("light.prime_eclairage").state == "off"

    await _house(client, action="set_mode", mode="present")
    await hass.async_block_till_done()
    assert hass.states.get("select.avantium_mode_maison").state == "present"
