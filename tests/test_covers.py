"""Shutters of a room: sun events (simulated clock), manual pause, resume, Sommeil."""

from __future__ import annotations

from homeassistant.const import SUN_EVENT_SUNSET
from homeassistant.core import HomeAssistant
from homeassistant.helpers.sun import get_astral_event_date
from homeassistant.util import dt as dt_util
from pytest_homeassistant_custom_component.common import async_mock_service

from .test_integration import entry  # noqa: F401
from .test_rooms import _ws, house  # noqa: F401


async def _sim(client, hass, minute):
    await client.send_json_auto_id({"type": "avantium/module/update", "module": "natural_light", "changes": {"simulated_minute": minute}})
    await client.receive_json()
    await hass.async_block_till_done()


def _room(msg, area_id):
    return next(r for r in msg["result"]["rooms"] if r["area_id"] == area_id)


async def test_covers_follow_sun_pause_and_sleep(hass: HomeAssistant, house, entry, hass_ws_client) -> None:  # noqa: F811
    async_mock_service(hass, "light", "turn_on")
    async_mock_service(hass, "light", "turn_off")
    close = async_mock_service(hass, "cover", "close_cover")
    opened = async_mock_service(hass, "cover", "open_cover")
    async_mock_service(hass, "cover", "set_cover_position")
    prime, _hub, ids = house
    client = await hass_ws_client(hass)
    await _ws(client, action="manage_area", area_id=prime.id, managed=True)
    await _ws(client, action="apply_labels", assignments=[
        {"entity_id": ids["bedside"], "role": "bedside"},
        {"entity_id": ids["cover"], "role": "cover"},
    ])
    await hass.async_block_till_done()
    assert hass.states.get("switch.prime_volets_auto").state == "on"

    sunset = dt_util.as_local(get_astral_event_date(hass, SUN_EVENT_SUNSET, dt_util.now().date()))
    minute = sunset.hour * 60 + sunset.minute
    await _sim(client, hass, minute - 20)  # reference only: nothing moves at the first tick
    assert not close
    await _sim(client, hass, minute + 5)
    assert close and close[-1].data["entity_id"] == [ids["cover"]]

    # A hand on the shutter: it moves, then the automation pauses.
    msg = await _ws(client, action="cover", area_id=prime.id, service="open_cover")
    assert opened and _room(msg, prime.id)["engine"]["covers"]["control"] == "pause"
    # Resume: the current rule (night) applies at once, no replay of old events.
    count = len(close)
    msg = await _ws(client, action="resume_covers", area_id=prime.id)
    assert _room(msg, prime.id)["engine"]["covers"]["control"] == "auto" and len(close) == count + 1

    # Auto volets off: nothing moves; Sommeil closes when allowed.
    await _ws(client, action="set_prefs", area_id=prime.id, changes={"covers_auto": False})
    await _ws(client, action="set_bedroom", area_id=prime.id, bedroom=True)
    await hass.async_block_till_done()
    count = len(close)
    await _ws(client, action="sleep", area_id=prime.id, on=True)
    assert len(close) == count
    await _ws(client, action="sleep", area_id=prime.id, on=False)
    await _ws(client, action="set_prefs", area_id=prime.id, changes={"covers_auto": True})
    await _ws(client, action="sleep", area_id=prime.id, on=True)
    assert len(close) == count + 1

    msg = await _ws(client, action="cover", area_id=prime.id, service="explode")
    assert not msg["success"]


async def test_covers_close_in_steps(hass: HomeAssistant, house, entry, hass_ws_client) -> None:  # noqa: F811
    async_mock_service(hass, "light", "turn_on")
    async_mock_service(hass, "light", "turn_off")
    close = async_mock_service(hass, "cover", "close_cover")
    position = async_mock_service(hass, "cover", "set_cover_position")
    prime, _hub, ids = house
    client = await hass_ws_client(hass)
    await _ws(client, action="manage_area", area_id=prime.id, managed=True)
    await _ws(client, action="apply_labels", assignments=[{"entity_id": ids["cover"], "role": "cover"}])
    await _ws(client, action="set_prefs", area_id=prime.id, changes={"covers_close_steps": 3, "covers_close_duration_min": 10})
    await hass.async_block_till_done()
    sunset = dt_util.as_local(get_astral_event_date(hass, SUN_EVENT_SUNSET, dt_util.now().date()))
    minute = sunset.hour * 60 + sunset.minute
    await _sim(client, hass, minute - 20)
    await _sim(client, hass, minute + 1)
    assert not close and [c.data["position"] for c in position] == [67]
    await _sim(client, hass, minute + 6)
    await _sim(client, hass, minute + 11)
    await _sim(client, hass, minute + 15)
    assert [c.data["position"] for c in position] == [67, 33, 0]


async def test_covers_open_steps_in_real_time(hass: HomeAssistant, house, entry, hass_ws_client, freezer) -> None:  # noqa: F811
    """A 1-minute ramp in 3 notches: none is skipped between the minute ticks."""
    from datetime import timedelta

    from homeassistant.const import SUN_EVENT_SUNRISE
    from pytest_homeassistant_custom_component.common import async_fire_time_changed

    async_mock_service(hass, "light", "turn_on")
    async_mock_service(hass, "light", "turn_off")
    async_mock_service(hass, "cover", "open_cover")
    position = async_mock_service(hass, "cover", "set_cover_position")
    prime, _hub, ids = house
    client = await hass_ws_client(hass)
    await _ws(client, action="manage_area", area_id=prime.id, managed=True)
    await _ws(client, action="apply_labels", assignments=[{"entity_id": ids["cover"], "role": "cover"}])
    await _ws(client, action="set_prefs", area_id=prime.id, changes={"covers_open_steps": 3, "covers_open_duration_min": 1})
    sunrise = dt_util.as_local(get_astral_event_date(hass, SUN_EVENT_SUNRISE, dt_util.now().date()))
    minute = sunrise.hour * 60 + sunrise.minute
    await _sim(client, hass, minute - 5)
    await _sim(client, hass, minute + 1)
    assert [c.data["position"] for c in position] == [33]
    # The simulated clock plays at real speed, one second at a time.
    client = await hass_ws_client(hass)
    await client.send_json_auto_id({"type": "avantium/module/update", "module": "natural_light", "changes": {"simulation_speed": 1}})
    await client.receive_json()
    for _ in range(65):
        freezer.tick(timedelta(seconds=1))
        async_fire_time_changed(hass)
        await hass.async_block_till_done()
    assert [c.data["position"] for c in position] == [33, 67, 100]


async def test_wakeup_opens_with_the_opening_steps(hass: HomeAssistant, house, entry, hass_ws_client) -> None:  # noqa: F811
    """The wake-up uses the « crans à l'ouverture » setting, like a sunrise."""
    from homeassistant.const import SUN_EVENT_SUNRISE

    async_mock_service(hass, "light", "turn_on")
    async_mock_service(hass, "light", "turn_off")
    async_mock_service(hass, "cover", "open_cover")
    position = async_mock_service(hass, "cover", "set_cover_position")
    prime, _hub, ids = house
    client = await hass_ws_client(hass)
    await _ws(client, action="manage_area", area_id=prime.id, managed=True)
    await _ws(client, action="apply_labels", assignments=[{"entity_id": ids["cover"], "role": "cover"}])
    await _ws(client, action="set_prefs", area_id=prime.id, changes={"covers_open_steps": 2, "covers_open_duration_min": 10})
    sunrise = dt_util.as_local(get_astral_event_date(hass, SUN_EVENT_SUNRISE, dt_util.now().date()))
    await _sim(client, hass, sunrise.hour * 60 + sunrise.minute + 60)  # daylight, no sun event crossed
    covers = entry.runtime_data.modules["rooms"].engines[prime.id].covers
    covers.wake_reset()
    await covers.async_wake(0.1)
    await covers.async_wake(0.6)
    await hass.async_block_till_done()
    assert [c.data["position"] for c in position] == [50]  # first of 2 notches; the ramp does the rest


async def test_covers_steps_resume_after_restart(hass: HomeAssistant, house, entry, hass_ws_client, freezer) -> None:  # noqa: F811
    """A restart in the middle of a move in steps resumes it, and every notch is in the Historique."""
    from datetime import timedelta

    from pytest_homeassistant_custom_component.common import async_fire_time_changed

    async_mock_service(hass, "light", "turn_on")
    async_mock_service(hass, "light", "turn_off")
    async_mock_service(hass, "cover", "close_cover")
    position = async_mock_service(hass, "cover", "set_cover_position")
    prime, _hub, ids = house
    client = await hass_ws_client(hass)
    await _ws(client, action="manage_area", area_id=prime.id, managed=True)
    await _ws(client, action="apply_labels", assignments=[{"entity_id": ids["cover"], "role": "cover"}])
    await _ws(client, action="set_prefs", area_id=prime.id, changes={"covers_close_steps": 3, "covers_close_duration_min": 10})
    await hass.async_block_till_done()
    sunset = dt_util.as_local(get_astral_event_date(hass, SUN_EVENT_SUNSET, dt_util.now().date()))
    minute = sunset.hour * 60 + sunset.minute
    await _sim(client, hass, minute - 20)
    await _sim(client, hass, minute + 1)
    assert [c.data["position"] for c in position] == [67]
    rooms = entry.runtime_data.modules["rooms"]
    # The move is saved; as if it had started in real time 6 minutes before the restart.
    ramp = rooms.engines[prime.id].state["covers_ramp"]
    assert ramp["kind"] == "close"
    ramp["start"] = (dt_util.now() - timedelta(minutes=6)).isoformat()
    rooms.save_engine_state(prime.id, rooms.engines[prime.id].state)
    assert await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()
    assert [c.data["position"] for c in position] == [67, 33]  # resumed at the 2nd notch
    for _ in range(7):
        freezer.tick(timedelta(minutes=1))
        async_fire_time_changed(hass)
        await hass.async_block_till_done()
    assert [c.data["position"] for c in position] == [67, 33, 0]
    assert entry.runtime_data.modules["rooms"].engines[prime.id].state["covers_ramp"] is None
    client = await hass_ws_client(hass)
    await client.send_json_auto_id({"type": "avantium/room/history", "area_id": prime.id})
    texts = [e["text"] for e in (await client.receive_json())["result"]["entries"]]
    assert any("reprise de la fermeture des volets (cran 2/3, 33 %)" in t for t in texts)
    assert any(t == "Volets : cran 3/3, 0 %" for t in texts)
