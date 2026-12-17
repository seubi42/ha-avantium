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


async def test_report_trace_and_findings(hass: HomeAssistant, house, entry, hass_ws_client, hass_storage, freezer) -> None:  # noqa: F811
    """Rapport de diagnostic: commands, lamp changes with who caused them, errors, findings."""
    import logging

    from homeassistant.core import Context

    from custom_components.avantium.diagnostics import async_get_config_entry_diagnostics

    async_mock_service(hass, "light", "turn_on")
    async_mock_service(hass, "light", "turn_off")
    client = await hass_ws_client(hass)
    prime, ids = await _setup(hass, house, client)
    diag = entry.runtime_data.modules["diagnostic"]
    trace = diag.trace_log
    freezer.tick(timedelta(seconds=2))
    async_fire_time_changed(hass)
    await hass.async_block_till_done()
    assert ids["bedside"] in trace._lamps  # noqa: SLF001

    await client.send_json_auto_id({"type": "avantium/module/update", "module": "rooms", "changes": {"action": "power", "area_id": prime.id, "on": True}})
    assert (await client.receive_json())["success"]
    await hass.async_block_till_done()
    assert any(c["area"] == prime.id and c["service"] == "turn_on" and c.get("ctx") for c in trace.rings["commands"])

    # A change caused by Avantium's own command, then one from outside
    hass.states.async_set(ids["bedside"], "off", {})
    await hass.async_block_till_done()
    hass.states.async_set(ids["bedside"], "on", {"brightness": 128}, context=trace.new_context())
    await hass.async_block_till_done()
    assert trace.rings["lamps"][0]["who"] == "avantium" and trace.rings["lamps"][0]["pct"] == 50
    await client.send_json_auto_id({"type": "avantium/module/update", "module": "rooms", "changes": {"action": "power", "area_id": prime.id, "on": False}})
    assert (await client.receive_json())["success"]
    await hass.async_block_till_done()
    hass.states.async_set(ids["bedside"], "off", {}, context=trace.new_context())
    await hass.async_block_till_done()
    hass.states.async_set(ids["bedside"], "on", {"brightness": 97}, context=Context())
    await hass.async_block_till_done()
    assert trace.rings["lamps"][0]["who"] == "exterieur"
    hass.states.async_set(ids["bedside"], "on", {"brightness": 60}, context=Context(user_id="abcdef0123456789"))
    await hass.async_block_till_done()
    assert trace.rings["lamps"][0]["who"] == "exterieur"  # brightness only: not a new line

    # Errors: the server's own warnings, and the panel's JavaScript errors
    logging.getLogger("custom_components.avantium.modules.rooms.engine").warning("Essai d'avertissement")
    logging.getLogger("custom_components.avantium.modules.rooms.engine").warning("Essai d'avertissement")
    await client.send_json_auto_id({"type": "avantium/diagnostic/client_error", "message": "TypeError: x is undefined", "where": "rooms.js:12"})
    assert (await client.receive_json())["success"]
    errors = trace.rings["errors"]
    assert errors[0]["source"] == "panneau" and errors[1]["count"] == 2

    # Two minutes later the lamp is still on in a dark room: a likely bug
    freezer.tick(timedelta(minutes=3))
    await client.send_json_auto_id({"type": "avantium/module/update", "module": "diagnostic", "changes": {"action": "report"}})
    msg = await client.receive_json()
    assert msg["success"], msg
    report = msg["result"]
    titles = [f["title"] for f in report["findings"]]
    assert "Lampe allumée alors que la pièce est éteinte" in titles
    assert report["findings"][0]["level"] == "bug"
    assert any(t.startswith("Erreur du panneau") for t in titles)
    room = next(r for r in report["rooms"] if r["area_id"] == prime.id)
    assert room["engine"]["state"]["on"] is False and room["equipment"]
    assert report["summary"]["external_changes"] == 2 and report["version"]

    # Home Assistant's « Télécharger les diagnostics » gives the same report
    ha = await async_get_config_entry_diagnostics(hass, entry)
    assert "Lampe allumée alors que la pièce est éteinte" in [f["title"] for f in ha["findings"]]

    # Kept on disk (48 h), not for non-admins
    await trace.async_stop()
    saved = hass_storage["avantium.trace"]["data"]
    assert saved["commands"] and saved["lamps"] and saved["errors"]


async def test_trace_keeps_48_hours(hass: HomeAssistant, hass_storage) -> None:
    from custom_components.avantium.modules.diagnostic.trace import Trace

    old = (dt_util.now() - timedelta(hours=50)).isoformat()
    new = (dt_util.now() - timedelta(hours=1)).isoformat()
    hass_storage["avantium.trace"] = {"version": 1, "minor_version": 1, "key": "avantium.trace",
                                      "data": {"commands": [{"at": new, "service": "turn_on"}, {"at": old, "service": "turn_off"}], "lamps": [], "errors": []}}
    trace = Trace(hass)
    await trace.async_start()
    assert [c["service"] for c in trace.rings["commands"]] == ["turn_on"]
    await trace.async_stop()
