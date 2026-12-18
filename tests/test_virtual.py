"""Général › Installation › Matériel virtuel: fake lamps, plugs and shutters."""

from __future__ import annotations

from datetime import timedelta

from homeassistant.core import HomeAssistant
from homeassistant.helpers import area_registry as ar
from homeassistant.helpers import device_registry as dr
from homeassistant.util import dt as dt_util
from pytest_homeassistant_custom_component.common import async_fire_time_changed


from .test_integration import entry  # noqa: F401


def _device(hass, entry):  # noqa: F811
    return entry.runtime_data.modules["virtual"]._device("lampe_1")  # noqa: SLF001


async def _ws(client, **msg):
    await client.send_json_auto_id(msg)
    return await client.receive_json()


async def _update(client, **changes):
    msg = await _ws(client, type="avantium/module/update", module="virtual", changes=changes)
    assert msg["success"], msg
    return msg["result"]


async def test_virtual_equipment_comes_and_goes(hass: HomeAssistant, entry, hass_ws_client) -> None:  # noqa: F811
    client = await hass_ws_client(hass)
    msg = await _ws(client, type="avantium/module/get", module="virtual")
    assert msg["success"], msg
    items = msg["result"]["items"]
    assert {i["kind"] for i in items} == {"light", "outlet", "cover", "screen"}
    assert not any(i["enabled"] for i in items)

    bureau = ar.async_get(hass).async_create("Bureau virtuel")
    await _update(client, action="area", id="lampe_1", area_id=bureau.id)
    await _update(client, action="set", id="lampe_1", enabled=True)
    await _update(client, action="set", id="prise_1", enabled=True)
    await _update(client, action="set", id="volet_1", enabled=True)
    await hass.async_block_till_done()

    snap = entry.runtime_data.modules["virtual"].snapshot()
    lamp = next(i for i in snap["items"] if i["id"] == "lampe_1")
    assert lamp["entity_id"] == "light.lampe_virtuelle_1"
    assert lamp["area_id"] == bureau.id  # the room chosen before it existed
    device = dr.async_get(hass).async_get(lamp["device_id"])
    assert device.model == "Lampe RGB virtuelle" and device.area_id == bureau.id

    # A real light: colour, white, brightness.
    await hass.services.async_call("light", "turn_on", {"entity_id": "light.lampe_virtuelle_1", "rgb_color": [255, 0, 0], "brightness": 100}, blocking=True)
    state = hass.states.get("light.lampe_virtuelle_1")
    assert state.state == "on" and state.attributes["color_mode"] == "hs" and state.attributes["brightness"] == 100
    await hass.services.async_call("light", "turn_on", {"entity_id": "light.lampe_virtuelle_1", "color_temp_kelvin": 3000, "transition": 2}, blocking=True)
    state = hass.states.get("light.lampe_virtuelle_1")
    assert state.attributes["color_mode"] == "color_temp" and state.attributes["color_temp_kelvin"] == 3000

    await hass.services.async_call("switch", "turn_on", {"entity_id": "switch.prise_virtuelle_1"}, blocking=True)
    assert hass.states.get("switch.prise_virtuelle_1").state == "on"
    assert hass.states.get("switch.prise_virtuelle_1").attributes["device_class"] == "outlet"

    # The shutter takes its time.
    await hass.services.async_call("cover", "set_cover_position", {"entity_id": "cover.volet_virtuel_1", "position": 90}, blocking=True)
    assert hass.states.get("cover.volet_virtuel_1").state == "closing"
    for _ in range(3):
        async_fire_time_changed(hass, dt_util.utcnow() + timedelta(seconds=1.1))
        await hass.async_block_till_done()
    # (fires may merge: only check it reached the target or is on its way)
    state = hass.states.get("cover.volet_virtuel_1")
    assert 90 <= state.attributes["current_position"] < 100

    # The rooms see it as hardware: lamp of the room "Bureau virtuel".
    rooms = entry.runtime_data.modules["rooms"]
    rooms._rooms = None  # noqa: SLF001 - forget the cached discovery
    room = next(r for r in rooms.rooms() if r.area.id == bureau.id)
    assert "light.lampe_virtuelle_1" in {e.entity.entity_id for e in room.equipment}

    # Switched off: gone from Home Assistant, its room kept.
    await _update(client, action="set", id="lampe_1", enabled=False)
    await hass.async_block_till_done()
    assert hass.states.get("light.lampe_virtuelle_1") is None
    assert _device(hass, entry) is None
    await _update(client, action="set", id="lampe_1", enabled=True)
    await hass.async_block_till_done()
    device = _device(hass, entry)
    assert device.area_id == bureau.id

    # Survives a reload, state included.
    await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()
    assert hass.states.get("switch.prise_virtuelle_1").state == "on"
    await _update(client, action="set_all", enabled=False)
    await hass.async_block_till_done()
    assert hass.states.get("cover.volet_virtuel_1") is None
