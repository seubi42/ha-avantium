"""Diagnostic tab: room decisions, inputs, commands and journal."""

from __future__ import annotations

from datetime import timedelta

from homeassistant.core import HomeAssistant
from homeassistant.util import dt as dt_util
from pytest_homeassistant_custom_component.common import async_fire_time_changed, async_mock_service

from .test_engine import _setup
from .test_integration import entry  # noqa: F401
from .test_rooms import house  # noqa: F401


async def _diag(client):
    await client.send_json_auto_id({"type": "avantium/module/get", "module": "diagnostic"})
    msg = await client.receive_json()
    assert msg["success"], msg
    return msg["result"]


async def test_diagnostic_explains_and_logs(hass: HomeAssistant, house, entry, hass_ws_client) -> None:  # noqa: F811
    async_mock_service(hass, "light", "turn_on")
    async_mock_service(hass, "light", "turn_off")
    client = await hass_ws_client(hass)
    hass.states.async_set("binary_sensor.prime_radar", "off", {"device_class": "occupancy"})
    prime, ids = await _setup(hass, house, client)

    hass.states.async_set("binary_sensor.prime_radar", "on")
    await hass.async_block_till_done()
    data = await _diag(client)
    room = next(r for r in data["rooms"] if r["area_id"] == prime.id)
    eng = room["engine"]
    assert eng["presence"] is True and eng["presence_source"] == "capteur"
    assert eng["state"]["on"] is True and eng["dark"] is True
    assert any(s["entity_id"] == ids["radar"] and s["state"] == "on" for s in eng["sensors"])
    lamp = next(lp for lp in eng["lamps"] if lp["entity_id"] == ids["bedside"])
    assert lamp["role"] == "bedside" and lamp["target_pct"] is not None
    assert eng["commands_total"] >= 1 and eng["commands"][0]["service"] == "turn_on"
    texts = [j["text"] for j in eng["journal"]]
    assert any(t.startswith("Allumé") for t in texts)
    assert any("présence détectée" in t for t in texts)

    hass.states.async_set("binary_sensor.prime_radar", "off")
    await hass.async_block_till_done()
    eng = next(r for r in (await _diag(client))["rooms"] if r["area_id"] == prime.id)["engine"]
    assert eng["pending"] == "off"
    async_fire_time_changed(hass, dt_util.utcnow() + timedelta(seconds=eng["absence_delay_s"] + 1))
    await hass.async_block_till_done()
    client = await hass_ws_client(hass)
    eng = next(r for r in (await _diag(client))["rooms"] if r["area_id"] == prime.id)["engine"]
    assert eng["journal"][0]["text"] in ("Absence confirmée : éteint", "Éteint (automatique)") or any(
        j["text"] == "Éteint (automatique)" for j in eng["journal"]
    )

    await client.send_json_auto_id({"type": "avantium/module/update", "module": "diagnostic", "changes": {"action": "clear_journal"}})
    msg = await client.receive_json()
    assert msg["success"]
    eng = next(r for r in msg["result"]["rooms"] if r["area_id"] == prime.id)["engine"]
    assert eng["journal"] == [] and eng["commands"] == []


async def test_diagnostic_admin_only(hass: HomeAssistant, entry, hass_ws_client, hass_admin_user) -> None:  # noqa: F811
    hass_admin_user.groups = []
    client = await hass_ws_client(hass)
    await client.send_json_auto_id({"type": "avantium/module/get", "module": "diagnostic"})
    msg = await client.receive_json()
    assert not msg["success"] and msg["error"]["code"] == "unauthorized"
