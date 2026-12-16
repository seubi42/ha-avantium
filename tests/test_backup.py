"""Sauvegarde: export, inspect, restore and undo of every Avantium setting."""

from __future__ import annotations

import copy

import pytest
from homeassistant.core import HomeAssistant
from homeassistant.helpers import area_registry as ar

from custom_components.avantium.const import DOMAIN
from custom_components.avantium.modules.backup.module import check_backup

from .test_integration import entry  # noqa: F401
from .test_rooms import _ws, house  # noqa: F401


async def _backup(client, **changes):
    await client.send_json_auto_id({"type": "avantium/module/update", "module": "backup", "changes": changes})
    return await client.receive_json()


def _runtime(hass):
    return hass.config_entries.async_loaded_entries(DOMAIN)[0].runtime_data


async def _themes(client, **changes):
    await client.send_json_auto_id({"type": "avantium/module/update", "module": "themes", "changes": changes})
    return await client.receive_json()


async def test_export_contains_every_setting(hass: HomeAssistant, house, entry, hass_ws_client) -> None:  # noqa: F811
    prime, _hub, ids = house
    client = await hass_ws_client(hass)
    await _ws(client, action="manage_area", area_id=prime.id, managed=True)
    await _ws(client, action="apply_labels", assignments=[{"entity_id": ids["bedside"], "role": "bedside"}])
    await _ws(client, action="validate_room", area_id=prime.id)
    await _ws(client, action="set_prefs", area_id=prime.id, changes={"lux_threshold": 77})
    await hass.async_block_till_done()

    msg = await _backup(client, action="export")
    assert msg["success"], msg
    backup = msg["result"]["backup"]
    assert backup["format"] == "avantium-backup" and backup["format_version"] == 1
    assert set(backup["sections"]) >= {"rooms", "themes", "natural_light"}
    assert "natural_light_state" not in backup["sections"]  # runtime value, recomputed
    assert backup["sections"]["rooms"]["prefs"][prime.id]["lux_threshold"] == 77
    summary = backup["summary"]
    assert summary["rooms"] == [{"area_id": prime.id, "name": "PRIME", "found": True}]
    assert summary["ambiances"] >= 1
    # Same summary in the tab itself, without the file.
    assert msg["result"]["summary"]["rooms"][0]["name"] == "PRIME"


async def test_restore_brings_settings_back_and_can_be_undone(hass: HomeAssistant, house, entry, hass_ws_client) -> None:  # noqa: F811
    prime, _hub, _ids = house
    client = await hass_ws_client(hass)
    await _ws(client, action="manage_area", area_id=prime.id, managed=True)
    await _ws(client, action="set_prefs", area_id=prime.id, changes={"lux_threshold": 40})
    await hass.async_block_till_done()
    backup = (await _backup(client, action="export"))["result"]["backup"]

    # Settings change after the backup...
    await _ws(client, action="set_prefs", area_id=prime.id, changes={"lux_threshold": 300})
    await hass.async_block_till_done()
    assert _runtime(hass).modules["rooms"].prefs(prime.id)["lux_threshold"] == 300

    # ...the file is inspected, then restored: Avantium reloads with it.
    msg = await _backup(client, action="inspect", backup=backup)
    assert msg["success"], msg
    assert msg["result"]["inspect"]["summary"]["rooms"][0]["found"] is True
    msg = await _backup(client, action="restore", backup=backup)
    assert msg["success"], msg
    assert msg["result"]["reloading"] is True
    await hass.async_block_till_done()
    runtime = _runtime(hass)
    assert runtime.modules["rooms"].prefs(prime.id)["lux_threshold"] == 40
    previous = runtime.modules["backup"].snapshot()["previous"]
    assert previous is not None and previous["summary"]["rooms"][0]["area_id"] == prime.id

    # Undo: back to the settings just before the restore (300 lx).
    client = await hass_ws_client(hass)
    msg = await _backup(client, action="undo")
    assert msg["success"], msg
    await hass.async_block_till_done()
    runtime = _runtime(hass)
    assert runtime.modules["rooms"].prefs(prime.id)["lux_threshold"] == 300
    assert runtime.modules["backup"].snapshot()["previous"] is None
    client = await hass_ws_client(hass)
    msg = await _backup(client, action="undo")
    assert not msg["success"] and "annuler" in msg["error"]["message"]


async def test_restore_only_chosen_parts(hass: HomeAssistant, entry, hass_ws_client) -> None:  # noqa: F811
    client = await hass_ws_client(hass)
    themes_before = copy.deepcopy(_runtime(hass).modules["themes"].themes)
    backup = (await _backup(client, action="export"))["result"]["backup"]
    backup["sections"]["themes"]["themes"] = backup["sections"]["themes"]["themes"][:1]
    backup["sections"]["natural_light"]["max_kelvin"] = 6100

    msg = await _backup(client, action="restore", backup=backup, parts=["natural_light"])
    assert msg["success"], msg
    await hass.async_block_till_done()
    runtime = _runtime(hass)
    assert runtime.modules["natural_light"].settings.max_kelvin == 6100
    assert runtime.modules["themes"].themes == themes_before  # not chosen: untouched


async def test_old_settings_never_overwrite_a_restore(hass: HomeAssistant, house, entry, hass_ws_client) -> None:  # noqa: F811
    """A module still running until the reload must not save its old settings over the backup."""
    prime, _hub, _ids = house
    client = await hass_ws_client(hass)
    await _ws(client, action="manage_area", area_id=prime.id, managed=True)
    await hass.async_block_till_done()
    backup = (await _backup(client, action="export"))["result"]["backup"]
    store = _runtime(hass).store
    await _backup(client, action="restore", backup=backup)
    store.save_section("themes", {"themes": []})  # late write from the old module
    assert store.sections()["themes"]["themes"] != []
    await hass.async_block_till_done()
    assert prime.id in _runtime(hass).modules["rooms"].engines


async def test_missing_rooms_are_reported(hass: HomeAssistant, house, entry, hass_ws_client) -> None:  # noqa: F811
    prime, _hub, _ids = house
    client = await hass_ws_client(hass)
    await _ws(client, action="manage_area", area_id=prime.id, managed=True)
    await _ws(client, action="validate_room", area_id=prime.id)
    backup = (await _backup(client, action="export"))["result"]["backup"]
    backup["sections"]["labels"]["areas"]["grenier"] = {"managed": True, "bedroom": False}
    assert ar.async_get(hass).async_get_area("grenier") is None
    msg = await _backup(client, action="inspect", backup=backup)
    rooms = msg["result"]["inspect"]["summary"]["rooms"]
    assert rooms[-1] == {"area_id": "grenier", "name": None, "found": False}


@pytest.mark.parametrize(
    ("backup", "message"),
    [
        ({"hello": 1}, "pas une sauvegarde"),
        ({"format": "avantium-backup", "format_version": 99, "sections": {}}, "plus récente"),
        ({"format": "avantium-backup", "format_version": 1}, "incomplète"),
        ({"format": "avantium-backup", "format_version": 1, "sections": {"rooms": []}}, "Pièces"),
        ({"format": "avantium-backup", "format_version": 1, "sections": {"themes": {"themes": [{"name": "x"}]}}}, "ambiances"),
        ({"format": "avantium-backup", "format_version": 1, "sections": {"plan": {"plan": {"floors": "x"}}}}, "plan"),
        ({"format": "avantium-backup", "format_version": 1, "sections": {"inconnu": {}}}, "vide"),
    ],
)
def test_bad_files_are_refused(backup, message) -> None:
    with pytest.raises(ValueError, match=message):
        check_backup(backup)


async def test_bad_file_changes_nothing(hass: HomeAssistant, entry, hass_ws_client) -> None:  # noqa: F811
    client = await hass_ws_client(hass)
    before = copy.deepcopy(_runtime(hass).store.sections())
    msg = await _backup(client, action="restore", backup={"format": "autre"})
    assert not msg["success"] and msg["error"]["code"] == "invalid"
    assert _runtime(hass).store.sections() == before


async def test_backup_is_admin_only(hass: HomeAssistant, entry, hass_ws_client, hass_admin_user) -> None:  # noqa: F811
    hass_admin_user.groups = []
    client = await hass_ws_client(hass)
    msg = await _backup(client, action="export")
    assert not msg["success"] and msg["error"]["code"] == "unauthorized"
    await client.send_json_auto_id({"type": "avantium/module/get", "module": "backup"})
    msg = await client.receive_json()
    assert not msg["success"]


async def test_managed_rooms_and_roles_come_back(hass: HomeAssistant, house, entry, hass_ws_client) -> None:  # noqa: F811
    """Rooms managed, bedrooms and equipment roles are HA labels: the file carries them too."""
    prime, hub, ids = house
    client = await hass_ws_client(hass)
    await _ws(client, action="manage_area", area_id=prime.id, managed=True)
    await _ws(client, action="set_bedroom", area_id=prime.id, bedroom=True)
    await _ws(client, action="apply_labels", assignments=[{"entity_id": ids["bedside"], "role": "bedside"}])
    await hass.async_block_till_done()
    backup = (await _backup(client, action="export"))["result"]["backup"]
    assert backup["sections"]["labels"]["areas"] == {prime.id: {"managed": True, "bedroom": True}}
    assert backup["sections"]["labels"]["entities"] == {ids["bedside"]: "bedside"}
    assert backup["summary"]["roles"] == 1

    # Everything undone by hand, another room managed instead...
    await _ws(client, action="manage_area", area_id=prime.id, managed=False)
    await _ws(client, action="manage_area", area_id=hub.id, managed=True)
    await _ws(client, action="apply_labels", assignments=[{"entity_id": ids["hub"], "role": "ceiling"}])
    await hass.async_block_till_done()

    backup["sections"]["labels"]["entities"]["light.disparue"] = "desk"
    msg = await _backup(client, action="restore", backup=backup)
    assert msg["success"], msg
    assert msg["result"]["missing"]["entities"] == ["light.disparue"]
    await hass.async_block_till_done()
    rooms = _runtime(hass).modules["rooms"]
    assert set(rooms.engines) == {prime.id}
    assert rooms.labels_backup() == {
        "areas": {prime.id: {"managed": True, "bedroom": True}},
        "entities": {ids["bedside"]: "bedside"},
    }


async def test_nightly_copies_kept_and_restorable(hass: HomeAssistant, entry, hass_ws_client, tmp_path, freezer) -> None:  # noqa: F811
    from pathlib import Path

    from custom_components.avantium.modules.backup import module as backup_module

    client = await hass_ws_client(hass)
    mod = _runtime(hass).modules["backup"]
    mod._folder = Path(tmp_path) / "avantium"
    for day in range(1, 10):  # nine nights: only the last seven are kept
        freezer.move_to(f"2026-12-{day:02d} 03:30:00")
        await mod._async_nightly()
    names = [c["name"] for c in mod._copies]
    assert len(names) == backup_module.COPIES_KEEP and names[0] == "avantium-2026-12-09.json"
    assert not (mod._folder / "avantium-2026-12-01.json").exists()

    msg = await _backup(client, action="load_copy", name=names[0])
    assert msg["success"] and msg["result"]["backup"]["format"] == "avantium-backup"
    msg = await _backup(client, action="load_copy", name="../../secrets.yaml")
    assert not msg["success"]


async def test_house_settings_travel_but_not_the_mode(hass: HomeAssistant, entry, hass_ws_client) -> None:  # noqa: F811
    client = await hass_ws_client(hass)
    await client.send_json_auto_id({"type": "avantium/module/update", "module": "house", "changes": {"action": "set_settings", "changes": {"auto_leave": True}}})
    await client.receive_json()
    await client.send_json_auto_id({"type": "avantium/module/update", "module": "house", "changes": {"action": "set_mode", "mode": "absent"}})
    await client.receive_json()
    backup = (await _backup(client, action="export"))["result"]["backup"]
    assert backup["sections"]["house"] == {"settings": {**backup["sections"]["house"]["settings"], "auto_leave": True}}
    assert "house_state" not in backup["sections"]
