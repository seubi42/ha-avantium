"""Snapshots for the browser tests of the panel and the cards (tests_frontend/).

Skipped in a normal run. ``AVANTIUM_FRONTEND_FIXTURES=<file> pytest tests/test_frontend_fixtures.py``
writes what every module sends to the panel, from a small test house, so the
browser tests always run against the current server code.
"""

from __future__ import annotations

import json
import os
from datetime import timedelta
from pathlib import Path

import pytest
from homeassistant.const import EntityCategory
from homeassistant.core import HomeAssistant
from homeassistant.helpers import device_registry as dr, entity_registry as er
from pytest_homeassistant_custom_component.common import MockConfigEntry, async_fire_time_changed

from .test_air import air_sensor  # noqa: F401
from .test_govee import ID_A, ID_B, FakeGovee
from .test_integration import entry  # noqa: F401
from .test_plants import soil  # noqa: F401
from .test_rooms import _ws, house  # noqa: F401

TARGET = os.environ.get("AVANTIUM_FRONTEND_FIXTURES")
MODULES = ("house", "natural_light", "rooms", "themes", "diagnostic", "plan", "plants", "backup", "installation", "virtual", "govee")


@pytest.mark.skipif(not TARGET, reason="only when generating the browser fixtures")
async def test_dump_frontend_fixtures(hass: HomeAssistant, house, air_sensor, soil, entry, hass_ws_client, freezer) -> None:  # noqa: F811
    prime, _hub, ids = house
    client = await hass_ws_client(hass)
    # A remote on cells in PRIME (battery pastille) and an unreachable confirmed lamp.
    cfg = MockConfigEntry(domain="demo")
    cfg.add_to_hass(hass)
    device = dr.async_get(hass).async_get_or_create(config_entry_id=cfg.entry_id, identifiers={("demo", "remote")},
                                                    name="Télécommande", manufacturer="IKEA", model="STYRBAR")
    dr.async_get(hass).async_update_device(device.id, area_id=prime.id)
    batt = er.async_get(hass).async_get_or_create("sensor", "demo", "remote_battery", config_entry=cfg, device_id=device.id,
                                                  suggested_object_id="remote_battery", original_device_class="battery",
                                                  entity_category=EntityCategory.DIAGNOSTIC)
    hass.states.async_set(batt.entity_id, "12", {"device_class": "battery", "unit_of_measurement": "%"})

    await _ws(client, action="manage_area", area_id=prime.id, managed=True)
    await _ws(client, action="apply_labels", assignments=[
        {"entity_id": ids["bedside"], "role": "bedside"},
        {"entity_id": ids["lamp"], "role": "ceiling"},
        {"entity_id": ids["radar"], "role": "presence"},
        {"entity_id": ids["cover"], "role": "cover"},
    ])
    await _ws(client, action="validate_room", area_id=prime.id)
    await _ws(client, action="power", area_id=prime.id, on=True)
    await hass.async_block_till_done()
    hass.states.async_set(ids["lamp"], "unavailable", {"friendly_name": "Lampe"})
    await hass.async_block_till_done()
    freezer.tick(timedelta(minutes=11))  # unreachable for long enough to show
    async_fire_time_changed(hass, fire_all=True)
    await hass.async_block_till_done()

    plan_text = (Path(__file__).parent / "plan_maison.yaml").read_text(encoding="utf-8")
    await client.send_json_auto_id({"type": "avantium/module/update", "module": "plan", "changes": {"action": "import_plan", "text": plan_text}})
    await client.receive_json()
    await client.send_json_auto_id({"type": "avantium/module/update", "module": "plants", "changes": {
        "action": "add_plant", "sensor": soil["soil_moisture"], "name": "Ficus", "profile": "tropicale", "floor": "floor_1", "x": 120, "y": 80}})
    await client.receive_json()

    # Virtual equipment: a lamp on in colour, a shutter half open, one in PRIME.
    for item, extra in (("lampe_1", {"area_id": prime.id}), ("volet_1", {}), ("moustiquaire_1", {"area_id": prime.id})):
        if extra:
            await client.send_json_auto_id({"type": "avantium/module/update", "module": "virtual", "changes": {"action": "area", "id": item, **extra}})
            await client.receive_json()
        await client.send_json_auto_id({"type": "avantium/module/update", "module": "virtual", "changes": {"action": "set", "id": item, "enabled": True}})
        await client.receive_json()
    await hass.async_block_till_done()
    await hass.services.async_call("light", "turn_on", {"entity_id": "light.lampe_virtuelle_1", "rgb_color": [255, 80, 200]}, blocking=True)
    # The virtual mosquito screen of PRIME, with its role (never automated).
    await _ws(client, action="apply_labels", assignments=[{"entity_id": "cover.moustiquaire_virtuelle_1", "role": "screen"}])
    await hass.async_block_till_done()

    # Govee: a range, one lamp ready, one with its IP out of the range.
    FakeGovee(hass)
    for changes in ({"action": "set_range", "first": "192.0.2.150", "last": "192.0.2.175"},
                    {"action": "set_device", "device_id": ID_A, "ip": "192.0.2.150", "fixed": True, "mac": "02:00:00:00:00:0a"},
                    {"action": "set_device", "device_id": ID_B, "ip": "192.0.2.20", "fixed": True}):
        await client.send_json_auto_id({"type": "avantium/module/update", "module": "govee", "changes": changes})
        assert (await client.receive_json())["success"]

    out: dict = {"modules": {}, "history": {}}
    for module in MODULES:
        await client.send_json_auto_id({"type": "avantium/module/get", "module": module})
        msg = await client.receive_json()
        assert msg["success"], (module, msg)
        out["modules"][module] = msg["result"]
    await client.send_json_auto_id({"type": "avantium/module/update", "module": "diagnostic", "changes": {"action": "report"}})
    msg = await client.receive_json()
    assert msg["success"], msg
    out["report"] = msg["result"]
    await client.send_json_auto_id({"type": "avantium/info"})
    out["info"] = (await client.receive_json())["result"]
    await client.send_json_auto_id({"type": "avantium/room/history", "area_id": prime.id})
    out["history"][prime.id] = (await client.receive_json())["result"]
    out["states"] = {s.entity_id: {"entity_id": s.entity_id, "state": s.state, "attributes": dict(s.attributes),
                                   "last_changed": s.last_changed.isoformat(), "last_updated": s.last_updated.isoformat(),
                                   "context": {"id": s.context.id, "user_id": None, "parent_id": None}}
                     for s in hass.states.async_all()}
    out["areas"] = {"prime": prime.id}
    Path(TARGET).write_text(json.dumps(out, ensure_ascii=False, default=str), encoding="utf-8")
