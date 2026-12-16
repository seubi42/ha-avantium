"""Historique: why the light did that, for every user, kept across restarts."""

from __future__ import annotations

from datetime import timedelta

from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util
from pytest_homeassistant_custom_component.common import async_mock_service

from custom_components.avantium.const import DOMAIN

from .test_engine import _setup
from .test_integration import entry  # noqa: F401
from .test_rooms import _ws, house  # noqa: F401


async def _history(client, area_id):
    await client.send_json_auto_id({"type": "avantium/room/history", "area_id": area_id})
    return await client.receive_json()


def _rooms(hass):
    return hass.config_entries.async_loaded_entries(DOMAIN)[0].runtime_data.modules["rooms"]


async def test_each_line_says_why(hass: HomeAssistant, house, entry, hass_ws_client) -> None:  # noqa: F811
    async_mock_service(hass, "light", "turn_on")
    async_mock_service(hass, "light", "turn_off")
    client = await hass_ws_client(hass)
    hass.states.async_set("binary_sensor.prime_radar", "off", {"device_class": "occupancy"})
    prime, _ids = await _setup(hass, house, client)
    lux = er.async_get(hass).async_get_or_create("sensor", "demo", "prime_lux", suggested_object_id="prime_lux",
                                                 original_device_class="illuminance")
    er.async_get(hass).async_update_entity(lux.entity_id, area_id=prime.id)
    hass.states.async_set(lux.entity_id, "12", {"device_class": "illuminance"})
    await _ws(client, action="apply_labels", assignments=[{"entity_id": lux.entity_id, "role": "illuminance"}])
    await hass.async_block_till_done()

    hass.states.async_set("binary_sensor.prime_radar", "on")
    await hass.async_block_till_done()
    msg = await _history(client, prime.id)
    assert msg["success"], msg
    data = msg["result"]
    assert data["name"] == "PRIME" and data["keep_hours"] == 48
    lit = next(e for e in data["entries"] if e["text"].startswith("Allumé"))
    ctx = lit["ctx"]
    assert ctx["on"] is True and ctx["who"] == "auto"
    assert ctx["presence"] is True and ctx["source"] == "capteur"
    assert ctx["lux"] == 12 and ctx["threshold"] == _rooms(hass).prefs(prime.id)["lux_threshold"]
    assert ctx["ambiance"] == "Naturel" and 1 <= ctx["level"] <= 100 and ctx["kelvin"] > 1000

    # Switched off by hand while someone is there: who and the suspension are told.
    await _ws(client, action="power", area_id=prime.id, on=False)
    await hass.async_block_till_done()
    entries = (await _history(client, prime.id))["result"]["entries"]
    assert entries[0]["ctx"]["who"] == "user" and entries[0]["ctx"]["on"] is False
    assert any("Éteint à la main" in e["text"] for e in entries[:3])


async def test_history_survives_a_restart(hass: HomeAssistant, house, entry, hass_ws_client) -> None:  # noqa: F811
    async_mock_service(hass, "light", "turn_on")
    async_mock_service(hass, "light", "turn_off")
    client = await hass_ws_client(hass)
    prime, _ids = await _setup(hass, house, client)
    await _ws(client, action="power", area_id=prime.id, on=True)
    await hass.async_block_till_done()
    before = [e["text"] for e in (await _history(client, prime.id))["result"]["entries"]]
    assert any(t.startswith("Allumé") for t in before)

    assert await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()
    client = await hass_ws_client(hass)
    after = [e["text"] for e in (await _history(client, prime.id))["result"]["entries"]]
    assert after[0].startswith("Démarrage du moteur")
    assert after[1:len(before) + 1] == before


async def test_old_lines_are_dropped_at_start(hass: HomeAssistant, house, entry, hass_ws_client, hass_storage) -> None:  # noqa: F811
    client = await hass_ws_client(hass)
    prime, _ids = await _setup(hass, house, client)
    await hass.config_entries.async_unload(entry.entry_id)
    await hass.async_block_till_done()
    old = (dt_util.now() - timedelta(hours=49)).isoformat()
    recent = (dt_util.now() - timedelta(hours=2)).isoformat()
    hass_storage["avantium.journal"] = {"version": 1, "minor_version": 1, "key": "avantium.journal", "data": {"rooms": {
        prime.id: [{"at": recent, "kind": "power", "text": "Récent"}, {"at": old, "kind": "power", "text": "Ancien"}, "abîmé"],
    }}}
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    client = await hass_ws_client(hass)
    texts = [e["text"] for e in (await _history(client, prime.id))["result"]["entries"]]
    assert "Récent" in texts and "Ancien" not in texts


async def test_broken_journal_file_is_ignored(hass: HomeAssistant, house, entry, hass_ws_client, hass_storage) -> None:  # noqa: F811
    client = await hass_ws_client(hass)
    prime, _ids = await _setup(hass, house, client)
    await hass.config_entries.async_unload(entry.entry_id)
    hass_storage["avantium.journal"] = {"version": 1, "minor_version": 1, "key": "avantium.journal", "data": {"rooms": "x"}}
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    client = await hass_ws_client(hass)
    assert (await _history(client, prime.id))["success"]


async def test_journal_is_written_to_disk(hass: HomeAssistant, house, entry, hass_ws_client, hass_storage) -> None:  # noqa: F811
    async_mock_service(hass, "light", "turn_on")
    client = await hass_ws_client(hass)
    prime, _ids = await _setup(hass, house, client)
    await _ws(client, action="power", area_id=prime.id, on=True)
    await hass.async_block_till_done()
    await hass.config_entries.async_unload(entry.entry_id)  # and done at the latest on stop
    await hass.async_block_till_done()
    saved = hass_storage["avantium.journal"]["data"]["rooms"][prime.id]
    assert any(e["text"].startswith("Allumé") for e in saved)


async def test_gesture_is_named_in_history(hass: HomeAssistant, house, entry, hass_ws_client) -> None:  # noqa: F811
    async_mock_service(hass, "light", "turn_on")
    async_mock_service(hass, "light", "turn_off")
    prime, _hub, ids = house
    ent_reg = er.async_get(hass)
    ev = ent_reg.async_get_or_create("event", "demo", "prime_bouton", suggested_object_id="prime_bouton", original_name="Bouton")
    ent_reg.async_update_entity(ev.entity_id, area_id=prime.id)
    types = ["press"]
    hass.states.async_set(ev.entity_id, "unknown", {"event_types": types})
    client = await hass_ws_client(hass)
    await _ws(client, action="manage_area", area_id=prime.id, managed=True)
    await _ws(client, action="apply_labels", assignments=[
        {"entity_id": ids["bedside"], "role": "bedside"}, {"entity_id": ev.entity_id, "role": "command"},
    ])
    await hass.async_block_till_done()
    hass.states.async_set(ev.entity_id, "2026-12-15T10:00:01+00:00", {"event_types": types, "event_type": "press"})
    await hass.async_block_till_done()
    entries = (await _history(client, prime.id))["result"]["entries"]
    lit = next(e for e in entries if e["text"].startswith("Allumé"))
    assert lit["text"] == "Allumé (par une commande)" and lit["ctx"]["who"] == "geste"
    assert _rooms(hass).engines[prime.id]._via is None


async def test_every_user_can_read_history(hass: HomeAssistant, house, entry, hass_ws_client, hass_admin_user) -> None:  # noqa: F811
    client = await hass_ws_client(hass)
    prime, _ids = await _setup(hass, house, client)
    hass_admin_user.groups = []
    user = await hass_ws_client(hass)
    assert (await _history(user, prime.id))["success"]
    msg = await _history(user, "inconnue")
    assert not msg["success"] and msg["error"]["code"] == "not_managed"
