"""Room engine: the automatic rules, one scenario each (spec §7).

Each test tells one story of a room and checks what the light does and the
reason it gives, since the reason is what the Historique shows.
"""

from __future__ import annotations

from datetime import timedelta

from homeassistant.core import HomeAssistant
from homeassistant.util import dt as dt_util
from pytest_homeassistant_custom_component.common import async_fire_time_changed, async_mock_service

from custom_components.avantium.const import DOMAIN

from .test_engine import _setup
from .test_integration import entry  # noqa: F401
from .test_rooms import _ws, house  # noqa: F401

RADAR = "binary_sensor.prime_radar"
LIGHT = "light.prime_eclairage"


def _engine(hass, area_id):
    return hass.config_entries.async_loaded_entries(DOMAIN)[0].runtime_data.modules["rooms"].engines[area_id]


async def _room(hass, house, hass_ws_client, **prefs):
    async_mock_service(hass, "light", "turn_on")
    async_mock_service(hass, "light", "turn_off")
    client = await hass_ws_client(hass)
    hass.states.async_set(RADAR, "off", {"device_class": "occupancy"})
    prime, ids = await _setup(hass, house, client)
    if prefs:
        msg = await _ws(client, action="set_prefs", area_id=prime.id, changes=prefs)
        assert msg["success"], msg
    await hass.async_block_till_done()
    return client, prime, _engine(hass, prime.id)


async def _wait(hass, seconds):
    async_fire_time_changed(hass, dt_util.utcnow() + timedelta(seconds=seconds))
    await hass.async_block_till_done()


async def test_presence_delay_before_switch_on(hass: HomeAssistant, house, entry, hass_ws_client, freezer) -> None:  # noqa: F811
    _client, _prime, engine = await _room(hass, house, hass_ws_client, presence_delay_s=20)
    hass.states.async_set(RADAR, "on")
    await hass.async_block_till_done()
    assert hass.states.get(LIGHT).state == "off"
    assert engine._pending_kind == "on" and engine.reason == "Présence détectée : allumage"
    freezer.tick(timedelta(seconds=21))
    await _wait(hass, 0)
    assert hass.states.get(LIGHT).state == "on"
    assert engine.reason.startswith("Allumé : présence détectée")


async def test_short_visit_does_not_switch_on(hass: HomeAssistant, house, entry, hass_ws_client, freezer) -> None:  # noqa: F811
    """Someone passing by (gone before the presence delay) lights nothing."""
    _client, _prime, engine = await _room(hass, house, hass_ws_client, presence_delay_s=20)
    hass.states.async_set(RADAR, "on")
    await hass.async_block_till_done()
    hass.states.async_set(RADAR, "off")
    await hass.async_block_till_done()
    assert engine._pending_kind is None
    freezer.tick(timedelta(seconds=30))
    await _wait(hass, 0)
    assert hass.states.get(LIGHT).state == "off"
    assert engine.reason == "Personne : éteint"


async def test_coming_back_cancels_the_switch_off(hass: HomeAssistant, house, entry, hass_ws_client, freezer) -> None:  # noqa: F811
    _client, _prime, engine = await _room(hass, house, hass_ws_client, absence_delay_s=60)
    hass.states.async_set(RADAR, "on")
    await hass.async_block_till_done()
    hass.states.async_set(RADAR, "off")
    await hass.async_block_till_done()
    assert engine._pending_kind == "off" and engine.reason == "Absence : extinction dans 1 min"
    freezer.tick(timedelta(seconds=30))
    hass.states.async_set(RADAR, "on")
    await hass.async_block_till_done()
    assert engine._pending_kind is None
    freezer.tick(timedelta(seconds=60))
    await _wait(hass, 0)
    assert hass.states.get(LIGHT).state == "on"


async def test_unknown_presence_decides_nothing(hass: HomeAssistant, house, entry, hass_ws_client, freezer) -> None:  # noqa: F811
    """A sensor that drops out never switches the light off (nor on)."""
    _client, _prime, engine = await _room(hass, house, hass_ws_client, absence_delay_s=60)
    hass.states.async_set(RADAR, "on")
    await hass.async_block_till_done()
    hass.states.async_set(RADAR, "unavailable")
    await hass.async_block_till_done()
    assert engine.reason == "Présence inconnue : rien n'est décidé"
    freezer.tick(timedelta(minutes=10))
    await _wait(hass, 0)
    assert hass.states.get(LIGHT).state == "on"
    history = [e["text"] for e in engine.journal]
    assert history[0] == "Présence inconnue : rien n'est décidé"


async def test_manual_off_then_absence_rearms(hass: HomeAssistant, house, entry, hass_ws_client) -> None:  # noqa: F811
    client, prime, engine = await _room(hass, house, hass_ws_client)
    hass.states.async_set(RADAR, "on")
    await hass.async_block_till_done()
    await _ws(client, action="power", area_id=prime.id, on=False)
    await hass.async_block_till_done()
    assert engine.state["suspended"] is True
    hass.states.async_set(RADAR, "off")
    await hass.async_block_till_done()
    assert engine.state["suspended"] is False  # the room was empty: rearmed
    hass.states.async_set(RADAR, "on")
    await hass.async_block_till_done()
    assert hass.states.get(LIGHT).state == "on"


async def test_back_to_auto_applies_the_rules_at_once(hass: HomeAssistant, house, entry, hass_ws_client) -> None:  # noqa: F811
    client, prime, engine = await _room(hass, house, hass_ws_client)
    await _ws(client, action="room_control", area_id=prime.id, control="manuel")
    hass.states.async_set(RADAR, "on")
    await hass.async_block_till_done()
    assert hass.states.get(LIGHT).state == "off"
    assert engine.reason == "Manuel : Avantium n'allume ni n'éteint seul"
    await _ws(client, action="room_control", area_id=prime.id, control="auto")
    await hass.async_block_till_done()
    assert hass.states.get(LIGHT).state == "on"
    texts = [e["text"] for e in engine.journal]
    assert "Mode Auto" in texts and "Mode Manuel" in texts


async def test_the_journal_stays_bounded(hass: HomeAssistant, house, entry, hass_ws_client) -> None:  # noqa: F811
    client, prime, engine = await _room(hass, house, hass_ws_client)
    for i in range(260):
        await _ws(client, action="power", area_id=prime.id, on=i % 2 == 0)
    await hass.async_block_till_done()
    assert len(engine.journal) == engine.journal.maxlen == 200
