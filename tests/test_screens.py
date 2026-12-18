"""Mosquito screens: a cover with the Moustiquaire role is never automated."""

from __future__ import annotations

from homeassistant.const import SUN_EVENT_SUNSET
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.sun import get_astral_event_date
from homeassistant.util import dt as dt_util
from pytest_homeassistant_custom_component.common import async_mock_service

from custom_components.avantium.core.discovery import EntityInfo, Role, classify

from .test_covers import _room, _sim
from .test_integration import entry  # noqa: F401
from .test_rooms import _ws, house  # noqa: F401


def _screen(hass: HomeAssistant, area_id: str) -> str:
    reg = er.async_get(hass)
    entity = reg.async_get_or_create("cover", "demo", "prime_moustiquaire", suggested_object_id="prime_moustiquaire", original_name="Moustiquaire")
    reg.async_update_entity(entity.entity_id, area_id=area_id)
    hass.states.async_set(entity.entity_id, "open", {"friendly_name": "Moustiquaire", "current_position": 100, "supported_features": 15})
    return entity.entity_id


def test_name_suggests_screen() -> None:
    info = EntityInfo(entity_id="cover.moustiquaire_salon", registry_id="x", name="Moustiquaire salon", area_id="salon", device_class="shade")
    assert classify(info).role is Role.SCREEN


async def test_screens_by_hand_only(hass: HomeAssistant, house, entry, hass_ws_client) -> None:  # noqa: F811
    async_mock_service(hass, "light", "turn_on")
    async_mock_service(hass, "light", "turn_off")
    close = async_mock_service(hass, "cover", "close_cover")
    opened = async_mock_service(hass, "cover", "open_cover")
    async_mock_service(hass, "cover", "set_cover_position")
    prime, _hub, ids = house
    screen = _screen(hass, prime.id)
    client = await hass_ws_client(hass)
    await _ws(client, action="manage_area", area_id=prime.id, managed=True)
    msg = await _ws(client, action="apply_labels", assignments=[
        {"entity_id": ids["bedside"], "role": "bedside"},
        {"entity_id": ids["cover"], "role": "cover"},
        {"entity_id": screen, "role": "screen"},
    ])
    await hass.async_block_till_done()
    engine = _room(msg, prime.id)["engine"]
    assert engine["covers"]["entities"] == [ids["cover"]]
    assert engine["screens"]["entities"] == [screen]

    # Sunset: only the shutter closes.
    sunset = dt_util.as_local(get_astral_event_date(hass, SUN_EVENT_SUNSET, dt_util.now().date()))
    minute = sunset.hour * 60 + sunset.minute
    await _sim(client, hass, minute - 20)
    await _sim(client, hass, minute + 5)
    assert close and all(c.data["entity_id"] == [ids["cover"]] for c in close)

    # Sommeil and the house modes leave the screen alone too.
    await _ws(client, action="set_bedroom", area_id=prime.id, bedroom=True)
    await hass.async_block_till_done()
    await _ws(client, action="sleep", area_id=prime.id, on=True)
    assert all(screen not in c.data["entity_id"] for c in close)

    # A command on the screen moves it, without pausing the shutters' automation.
    msg = await _ws(client, action="screen", area_id=prime.id, service="close_cover", entity_id=screen)
    assert msg["success"] and close[-1].data["entity_id"] == [screen]
    assert _room(msg, prime.id)["engine"]["covers"]["control"] == "auto"
    # A shutter is not a screen, and the reverse.
    msg = await _ws(client, action="screen", area_id=prime.id, service="open_cover", entity_id=ids["cover"])
    assert not msg["success"]
    msg = await _ws(client, action="cover", area_id=prime.id, service="open_cover", entity_id=screen)
    assert not msg["success"]
    msg = await _ws(client, action="screen", area_id=prime.id, service="explode")
    assert not msg["success"]
    # Without entity: every screen of the room.
    await _ws(client, action="screen", area_id=prime.id, service="open_cover")
    assert opened[-1].data["entity_id"] == [screen]
