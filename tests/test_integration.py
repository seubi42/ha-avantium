"""Integration tests: the component loaded in a real (test) Home Assistant."""

from __future__ import annotations

import pytest
from homeassistant.components.frontend import DATA_PANELS
from homeassistant.config_entries import ConfigEntryState
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import ServiceValidationError
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.avantium.const import DOMAIN

ENTITIES = [
    "sensor.avantium_eclairage_temperature_couleur",
    "sensor.avantium_eclairage_circadien_etat",
    "switch.avantium_eclairage_circadien",
    "number.avantium_eclairage_temperature_couleur_manuelle",
    "number.avantium_eclairage_temperature_couleur_min",
    "number.avantium_eclairage_temperature_couleur_max",
    "number.avantium_eclairage_circadien_intervalle",
    "number.avantium_eclairage_circadien_variation_min",
    "number.avantium_eclairage_circadien_decalage_matin",
    "number.avantium_eclairage_circadien_decalage_soir",
    "select.avantium_eclairage_circadien_forme",
]


@pytest.fixture
async def entry(hass: HomeAssistant) -> MockConfigEntry:
    hass.config.latitude = 48.8566
    hass.config.longitude = 2.3522
    await hass.config.async_set_time_zone("Europe/Paris")
    entry = MockConfigEntry(domain=DOMAIN, title="AVANTIUM", data={})
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    return entry


async def test_entities_are_created(hass: HomeAssistant, entry) -> None:
    for entity_id in ENTITIES:
        assert hass.states.get(entity_id) is not None, entity_id
    temp = hass.states.get("sensor.avantium_eclairage_temperature_couleur")
    assert 2200 <= int(temp.state) <= 5500
    assert temp.attributes["unit_of_measurement"] == "K"
    assert temp.attributes["hex_color"].startswith("#")
    assert hass.states.get("sensor.avantium_eclairage_circadien_etat").state == "auto"


async def test_number_changes_setting(hass: HomeAssistant, entry) -> None:
    await hass.services.async_call(
        "number",
        "set_value",
        {"entity_id": "number.avantium_eclairage_temperature_couleur_max", "value": 6000},
        blocking=True,
    )
    assert float(hass.states.get("number.avantium_eclairage_temperature_couleur_max").state) == 6000
    assert entry.runtime_data.modules["natural_light"].settings.max_kelvin == 6000


async def test_invalid_range_is_refused(hass: HomeAssistant, entry) -> None:
    await hass.services.async_call(
        "number",
        "set_value",
        {"entity_id": "number.avantium_eclairage_temperature_couleur_min", "value": 4000},
        blocking=True,
    )
    # The maximum must stay at least 500 K above the minimum.
    with pytest.raises(ServiceValidationError):
        await hass.services.async_call(
            "number",
            "set_value",
            {"entity_id": "number.avantium_eclairage_temperature_couleur_max", "value": 4200},
            blocking=True,
        )
    assert entry.runtime_data.modules["natural_light"].settings.max_kelvin == 5500


async def test_switch_off_freezes_in_manual(hass: HomeAssistant, entry) -> None:
    before = hass.states.get("sensor.avantium_eclairage_temperature_couleur").state
    await hass.services.async_call(
        "switch", "turn_off", {"entity_id": "switch.avantium_eclairage_circadien"}, blocking=True
    )
    assert hass.states.get("sensor.avantium_eclairage_circadien_etat").state == "manuel"
    assert hass.states.get("sensor.avantium_eclairage_temperature_couleur").state == before
    # The manual temperature was seeded with the frozen value.
    assert float(hass.states.get("number.avantium_eclairage_temperature_couleur_manuelle").state) == float(before)


async def test_manual_temperature_is_published(hass: HomeAssistant, entry) -> None:
    await hass.services.async_call(
        "switch", "turn_off", {"entity_id": "switch.avantium_eclairage_circadien"}, blocking=True
    )
    await hass.services.async_call(
        "number",
        "set_value",
        {"entity_id": "number.avantium_eclairage_temperature_couleur_manuelle", "value": 3000},
        blocking=True,
    )
    assert hass.states.get("sensor.avantium_eclairage_temperature_couleur").state == "3000"
    await hass.services.async_call(
        "switch", "turn_on", {"entity_id": "switch.avantium_eclairage_circadien"}, blocking=True
    )
    assert hass.states.get("sensor.avantium_eclairage_circadien_etat").state == "auto"


async def test_simulated_time_is_published_and_not_persisted(
    hass: HomeAssistant, entry, hass_ws_client
) -> None:
    client = await hass_ws_client(hass)
    noon = {"simulated_minute": 12 * 60 + 45}
    await client.send_json(
        {"id": 1, "type": "avantium/module/update", "module": "natural_light", "changes": noon}
    )
    msg = await client.receive_json()
    assert msg["success"], msg
    assert msg["result"]["simulation"] == {"active": True, "minute": 765, "speed": 0, "second": 0}
    state = hass.states.get("sensor.avantium_eclairage_temperature_couleur")
    assert int(state.state) >= 5400
    assert state.attributes["heure_simulee"] == "12:45"
    assert hass.states.get("sensor.avantium_eclairage_circadien_etat").state == "simulation"

    # Back to real time.
    await client.send_json(
        {"id": 2, "type": "avantium/module/update", "module": "natural_light", "changes": {"simulated_minute": None}}
    )
    msg = await client.receive_json()
    assert msg["result"]["simulation"]["active"] is False

    # A simulation is never restored after a reload.
    await client.send_json(
        {"id": 3, "type": "avantium/module/update", "module": "natural_light", "changes": noon}
    )
    await client.receive_json()
    assert await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()
    assert entry.runtime_data.modules["natural_light"].simulated_minute is None


async def test_simulated_time_out_of_range(hass: HomeAssistant, entry, hass_ws_client) -> None:
    client = await hass_ws_client(hass)
    await client.send_json(
        {"id": 1, "type": "avantium/module/update", "module": "natural_light", "changes": {"simulated_minute": 1440}}
    )
    msg = await client.receive_json()
    assert not msg["success"]


async def test_legacy_enabled_false_migrates_to_manual(hass: HomeAssistant, hass_storage) -> None:
    hass_storage["avantium.settings"] = {
        "version": 1,
        "key": "avantium.settings",
        "data": {"natural_light": {"enabled": False}, "natural_light_state": {"published_kelvin": 3100}},
    }
    entry = MockConfigEntry(domain=DOMAIN, title="AVANTIUM", data={})
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    assert hass.states.get("sensor.avantium_eclairage_circadien_etat").state == "manuel"
    assert hass.states.get("sensor.avantium_eclairage_temperature_couleur").state == "3100"


async def test_select_shape(hass: HomeAssistant, entry) -> None:
    await hass.services.async_call(
        "select",
        "select_option",
        {"entity_id": "select.avantium_eclairage_circadien_forme", "option": "douce"},
        blocking=True,
    )
    assert hass.states.get("select.avantium_eclairage_circadien_forme").state == "douce"


async def test_panel_is_visible_to_every_user(hass: HomeAssistant, entry) -> None:
    panel = hass.data[DATA_PANELS]["avantium"]
    assert panel.require_admin is False
    from homeassistant.components.frontend import DATA_EXTRA_MODULE_URL

    urls = list(hass.data[DATA_EXTRA_MODULE_URL].urls)
    assert any("/cards/avantium-cards.js?v=" in u for u in urls) and any("/cards/avantium-plan.js?v=" in u for u in urls)


async def test_websocket_get_update_preview(hass: HomeAssistant, entry, hass_ws_client) -> None:
    client = await hass_ws_client(hass)
    await client.send_json({"id": 1, "type": "avantium/module/get", "module": "natural_light"})
    msg = await client.receive_json()
    assert msg["success"], msg
    assert len(msg["result"]["curve"]) == 145
    assert msg["result"]["settings"]["max_kelvin"] == 5500

    await client.send_json(
        {"id": 2, "type": "avantium/module/preview", "module": "natural_light", "changes": {"max_kelvin": 6500}}
    )
    msg = await client.receive_json()
    assert msg["success"] and msg["result"]["preview"] is True
    assert entry.runtime_data.modules["natural_light"].settings.max_kelvin == 5500  # not saved

    await client.send_json(
        {"id": 3, "type": "avantium/module/update", "module": "natural_light", "changes": {"morning_offset_min": 30}}
    )
    msg = await client.receive_json()
    assert msg["success"]
    assert msg["result"]["settings"]["morning_offset_min"] == 30

    await client.send_json(
        {"id": 4, "type": "avantium/module/update", "module": "natural_light", "changes": {"min_kelvin": 99999}}
    )
    msg = await client.receive_json()
    assert not msg["success"] and msg["error"]["code"] == "invalid"


async def test_websocket_refuses_non_admin(
    hass: HomeAssistant, entry, hass_ws_client, hass_admin_user
) -> None:
    hass_admin_user.groups = []  # demote the test user
    client = await hass_ws_client(hass)
    await client.send_json({"id": 1, "type": "avantium/module/get", "module": "natural_light"})
    msg = await client.receive_json()
    assert not msg["success"] and msg["error"]["code"] == "unauthorized"
    await client.send_json({"id": 2, "type": "avantium/module/preview", "module": "natural_light", "changes": {}})
    assert (await client.receive_json())["error"]["code"] == "unauthorized"
    await client.send_json({"id": 3, "type": "avantium/info"})
    info = (await client.receive_json())["result"]
    assert info["is_admin"] is False and info["modules"] == ["house", "rooms", "plan", "plants"]
    # Rooms: everyday use allowed, configuration refused
    await client.send_json({"id": 4, "type": "avantium/module/get", "module": "rooms"})
    assert (await client.receive_json())["success"]
    await client.send_json({"id": 5, "type": "avantium/module/update", "module": "rooms", "changes": {"action": "create_labels"}})
    assert (await client.receive_json())["error"]["code"] == "unauthorized"
    await client.send_json({"id": 6, "type": "avantium/module/update", "module": "rooms", "changes": {"action": "set_prefs", "area_id": "nope", "changes": {}}})
    assert (await client.receive_json())["error"]["code"] == "invalid"  # allowed, but unknown room


async def test_settings_survive_reload(hass: HomeAssistant, entry) -> None:
    await hass.services.async_call(
        "number",
        "set_value",
        {"entity_id": "number.avantium_eclairage_circadien_decalage_soir", "value": 45},
        blocking=True,
    )
    assert await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()
    assert float(hass.states.get("number.avantium_eclairage_circadien_decalage_soir").state) == 45


async def test_unload_cleans_up(hass: HomeAssistant, entry) -> None:
    assert await hass.config_entries.async_unload(entry.entry_id)
    await hass.async_block_till_done()
    assert entry.state is ConfigEntryState.NOT_LOADED
    assert "avantium" not in hass.data[DATA_PANELS]


async def test_config_flow_single_instance(hass: HomeAssistant, entry) -> None:
    result = await hass.config_entries.flow.async_init(DOMAIN, context={"source": "user"})
    assert result["type"] == "abort"
    assert result["reason"] == "single_instance_allowed"


async def test_simulation_plays(hass, entry, hass_ws_client, freezer) -> None:  # noqa: F811
    from datetime import timedelta

    from pytest_homeassistant_custom_component.common import async_fire_time_changed

    async def update(changes):
        client = await hass_ws_client(hass)
        await client.send_json_auto_id({"type": "avantium/module/update", "module": "natural_light", "changes": changes})
        return (await client.receive_json())

    msg = await update({"simulated_minute": 600, "simulation_speed": 300})
    assert msg["success"] and msg["result"]["simulation"]["speed"] == 300
    for _ in range(2):
        freezer.tick(timedelta(seconds=1))
        async_fire_time_changed(hass)
        await hass.async_block_till_done()
    msg = await update({"simulation_speed": 0})
    assert msg["result"]["simulation"]["minute"] == 610 and msg["result"]["simulation"]["speed"] == 0
    # Real-time speed: seconds tick on and show.
    await update({"simulation_speed": 1})
    for _ in range(3):
        freezer.tick(timedelta(seconds=1))
        async_fire_time_changed(hass)
        await hass.async_block_till_done()
    msg = await update({"simulation_speed": 0})
    assert msg["result"]["simulation"]["minute"] == 610 and msg["result"]["simulation"]["second"] == 3
    msg = await update({"simulation_speed": 7})
    assert not msg["success"]
    # Back to real time: playing stops.
    await update({"simulation_speed": 60})
    msg = await update({"simulated_minute": None})
    assert msg["result"]["simulation"]["speed"] == 0


async def test_websocket_subscribe_signals_changes(hass: HomeAssistant, entry, hass_ws_client, freezer) -> None:
    """The panel and the cards are told when the rooms data changed, to reload it."""
    from datetime import timedelta

    from pytest_homeassistant_custom_component.common import async_fire_time_changed

    client = await hass_ws_client(hass)
    await client.send_json_auto_id({"type": "avantium/module/subscribe", "module": "rooms"})
    msg = await client.receive_json()
    assert msg["success"], msg
    sub_id = msg["id"]
    entry.runtime_data.modules["rooms"].notify()
    freezer.tick(timedelta(seconds=1))
    async_fire_time_changed(hass)
    await hass.async_block_till_done()
    event = await client.receive_json()
    assert event["id"] == sub_id and event["type"] == "event" and event["event"] == {"changed": True}


async def test_websocket_push_first_change_at_once(hass: HomeAssistant, entry, hass_ws_client, freezer) -> None:
    """The first change is pushed without waiting (the cards follow HA's own speed);
    the changes right after it are merged into one push, half a second later."""
    from datetime import timedelta

    from pytest_homeassistant_custom_component.common import async_fire_time_changed

    client = await hass_ws_client(hass)
    await client.send_json_auto_id({"type": "avantium/module/subscribe", "module": "rooms"})
    msg = await client.receive_json()
    assert msg["success"], msg
    rooms = entry.runtime_data.modules["rooms"]

    async def nothing_pending() -> None:
        # A ping answered right away: no push was queued before it.
        await client.send_json_auto_id({"type": "ping"})
        assert (await client.receive_json())["type"] == "pong"

    rooms.notify()
    await hass.async_block_till_done()
    assert (await client.receive_json())["event"] == {"changed": True}
    rooms.notify()
    rooms.notify()
    await hass.async_block_till_done()
    await nothing_pending()
    freezer.tick(timedelta(seconds=1))
    async_fire_time_changed(hass)
    await hass.async_block_till_done()
    assert (await client.receive_json())["event"] == {"changed": True}
    await nothing_pending()
