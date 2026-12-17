"""Général › Installation: Zigbee2MQTT options read over MQTT, switched on from the panel."""

from __future__ import annotations

import json

from homeassistant.core import HomeAssistant
from pytest_homeassistant_custom_component.common import async_fire_mqtt_message

from custom_components.avantium.modules.installation.module import (
    availability_on,
    bridge_status,
    last_seen_on,
    option_payload,
)

from .test_integration import entry  # noqa: F401

INFO_OFF = {
    "version": "2.14.4",
    "restart_required": False,
    "config": {
        "availability": {"enabled": False, "active": {"timeout": 10}, "passive": {"timeout": 1500}},
        "advanced": {"last_seen": "ISO_8601_local"},
        "mqtt": {"base_topic": "zigbee2mqtt"},
    },
}


def test_option_checks_both_versions() -> None:
    assert not availability_on(INFO_OFF["config"])
    assert availability_on({"availability": {"enabled": True}})
    assert availability_on({"availability": True})  # Zigbee2MQTT 1.x
    assert availability_on({"availability": {"active": {"timeout": 10}}})  # 1.x block: on
    assert not availability_on({})
    assert last_seen_on(INFO_OFF["config"])
    assert not last_seen_on({"advanced": {"last_seen": "disable"}})
    assert not last_seen_on({})
    assert option_payload("availability", "2.14.4") == {"availability": {"enabled": True}}
    assert option_payload("availability", "1.42.0") == {"availability": True}
    assert option_payload("last_seen", "2.0.0") == {"advanced": {"last_seen": "ISO_8601"}}
    status = bridge_status("zigbee2mqtt", INFO_OFF)
    assert status["ok"] is False and [o["ok"] for o in status["options"]] == [False, True]
    assert all(o["where"] for o in status["options"])


async def _ws(client, **msg):
    await client.send_json_auto_id(msg)
    return await client.receive_json()


async def test_without_mqtt(hass: HomeAssistant, entry, hass_ws_client) -> None:  # noqa: F811
    client = await hass_ws_client(hass)
    msg = await _ws(client, type="avantium/module/get", module="installation")
    assert msg["success"], msg
    assert msg["result"] == {"mqtt": False, "zigbee2mqtt": []}
    msg = await _ws(client, type="avantium/module/update", module="installation", changes={"action": "restart", "base": "zigbee2mqtt"})
    assert not msg["success"]  # no bridge known: nothing is ever published


async def test_zigbee2mqtt_read_and_enabled(hass: HomeAssistant, mqtt_mock, entry, hass_ws_client) -> None:  # noqa: F811
    await hass.async_block_till_done(wait_background_tasks=True)
    client = await hass_ws_client(hass)
    snap = (await _ws(client, type="avantium/module/get", module="installation"))["result"]
    assert snap == {"mqtt": True, "zigbee2mqtt": []}

    # Not Zigbee2MQTT: ignored
    async_fire_mqtt_message(hass, "autre/bridge/info", json.dumps({"state": "online"}), retain=True)
    async_fire_mqtt_message(hass, "zigbee2mqtt/bridge/info", json.dumps(INFO_OFF), retain=True)
    await hass.async_block_till_done()
    snap = (await _ws(client, type="avantium/module/get", module="installation"))["result"]
    [bridge] = snap["zigbee2mqtt"]
    assert bridge["base"] == "zigbee2mqtt" and bridge["version"] == "2.14.4" and not bridge["ok"]
    assert {o["key"]: o["ok"] for o in bridge["options"]} == {"availability": False, "last_seen": True}

    # The diagnostic report says so
    report = (await _ws(client, type="avantium/module/update", module="diagnostic", changes={"action": "report"}))["result"]
    assert report["zigbee2mqtt"][0]["base"] == "zigbee2mqtt"
    assert "Disponibilité Zigbee2MQTT désactivée" in [f["title"] for f in report["findings"]]

    # The button: one request to Zigbee2MQTT, on its own topic only
    mqtt_mock.async_publish.reset_mock()
    msg = await _ws(client, type="avantium/module/update", module="installation",
                    changes={"action": "enable_option", "base": "zigbee2mqtt", "option": "availability"})
    assert msg["success"], msg
    await hass.async_block_till_done()
    topic, payload = mqtt_mock.async_publish.call_args[0][:2]
    assert topic == "zigbee2mqtt/bridge/request/options"
    assert json.loads(payload) == {"options": {"availability": {"enabled": True}}}
    for bad in ({"action": "enable_option", "base": "zigbee2mqtt", "option": "permit_join"},
                {"action": "enable_option", "base": "ailleurs", "option": "availability"},
                {"action": "inconnue", "base": "zigbee2mqtt"}):
        assert not (await _ws(client, type="avantium/module/update", module="installation", changes=bad))["success"]

    # Zigbee2MQTT answers, then publishes its new configuration
    async_fire_mqtt_message(hass, "zigbee2mqtt/bridge/response/options",
                            json.dumps({"status": "ok", "data": {"restart_required": True}}))
    on = {**INFO_OFF, "restart_required": True, "config": {**INFO_OFF["config"], "availability": {"enabled": True}}}
    # Live update: the broker only sets "retain" for a new subscriber (HA skips a retained repeat)
    async_fire_mqtt_message(hass, "zigbee2mqtt/bridge/info", json.dumps(on))
    await hass.async_block_till_done()
    [bridge] = (await _ws(client, type="avantium/module/get", module="installation"))["result"]["zigbee2mqtt"]
    assert bridge["ok"] and bridge["restart_required"] and bridge["response"]["ok"]
    report = (await _ws(client, type="avantium/module/update", module="diagnostic", changes={"action": "report"}))["result"]
    titles = [f["title"] for f in report["findings"]]
    assert "Disponibilité Zigbee2MQTT désactivée" not in titles and "Zigbee2MQTT attend un redémarrage" in titles

    mqtt_mock.async_publish.reset_mock()
    msg = await _ws(client, type="avantium/module/update", module="installation", changes={"action": "restart", "base": "zigbee2mqtt"})
    assert msg["success"], msg
    await hass.async_block_till_done()
    assert mqtt_mock.async_publish.call_args[0][0] == "zigbee2mqtt/bridge/request/restart"

    # A refusal is shown as Zigbee2MQTT gave it
    async_fire_mqtt_message(hass, "zigbee2mqtt/bridge/response/options", json.dumps({"status": "error", "error": "Interdit"}))
    await hass.async_block_till_done()
    [bridge] = (await _ws(client, type="avantium/module/get", module="installation"))["result"]["zigbee2mqtt"]
    assert bridge["response"] == {**bridge["response"], "ok": False, "error": "Interdit"}


async def test_installation_admin_only(hass: HomeAssistant, entry, hass_ws_client, hass_admin_user) -> None:  # noqa: F811
    hass_admin_user.groups = []
    client = await hass_ws_client(hass)
    msg = await _ws(client, type="avantium/module/get", module="installation")
    assert not msg["success"] and msg["error"]["code"] == "unauthorized"
