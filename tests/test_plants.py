"""Mode Végétaux: pure rules, then the plants module in a test Home Assistant."""

from __future__ import annotations

import pytest
from homeassistant.core import HomeAssistant
from homeassistant.helpers import area_registry as ar
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from pytest_homeassistant_custom_component.common import MockConfigEntry, async_mock_service

from custom_components.avantium.core import plants as p

from .test_integration import entry  # noqa: F401  (fixture)

PROFILES = p.validate_profiles({})
T = p.thresholds_of(PROFILES["verte"])  # soif 25, sec 12, trop 75


# ------------------------------------------------------------------ pure rules
def test_is_soil() -> None:
    assert p.is_soil("sensor", "moisture", "sensor.detecteur_sol_soil_moisture", "Soil moisture", "%")
    assert p.is_soil("sensor", None, "sensor.pot_soil_moisture", "Soil moisture", "%")
    # A water leak detector has the same class, but it is a binary_sensor.
    assert not p.is_soil("binary_sensor", "moisture", "binary_sensor.fuite_water_leak")
    assert not p.is_soil("sensor", "humidity", "sensor.detecteur_sol_humidity", "Humidity", "%")
    assert not p.is_soil("sensor", "moisture", "sensor.x", "", "mm")


def test_status_and_hysteresis() -> None:
    assert p.status_of(None, T) == p.UNKNOWN
    assert p.status_of(50, T) == p.OK
    assert p.status_of(25, T) == p.THIRST
    assert p.status_of(10, T) == p.DRY
    assert p.status_of(80, T) == p.WET
    # Back just past a threshold: no flicker.
    assert p.status_of(26, T, p.THIRST) == p.THIRST
    assert p.status_of(28, T, p.THIRST) == p.OK
    assert p.status_of(13, T, p.DRY) == p.DRY
    assert p.status_of(15, T, p.DRY) == p.THIRST
    assert p.status_of(74, T, p.WET) == p.WET
    assert p.is_cold(10, T) and not p.is_cold(None, T)
    assert "froid" in p.advice(p.OK, cold=True)


def test_rest_after_watering() -> None:
    """14A: soaked soil just after a watering is « Vient d'être arrosée », not « Trop d'eau »."""
    now = 1_000_000.0
    assert p.resting(now - 3600, now, 24)
    assert not p.resting(now - 25 * 3600, now, 24)
    assert not p.resting(now - 3600, now, 0)
    assert not p.resting(None, now, 24)
    assert p.status_of(83, T, None, resting=True) == p.WATERED
    assert p.status_of(83, T, p.WATERED, resting=False) == p.WET
    assert p.status_of(74, T, p.WATERED, resting=True) == p.WATERED  # hysteresis kept
    assert p.status_of(50, T, p.WATERED, resting=True) == p.OK
    assert p.WATERED not in p.NEEDS_WATER
    assert p.validate_settings({"rest_hours": "48"}, {})["rest_hours"] == 48
    assert p.validate_settings({}, {})["rest_hours"] == 24
    with pytest.raises(ValueError):
        p.validate_settings({"rest_hours": 100}, {})


def test_watering() -> None:
    base = 1_000_000.0
    readings = [(base, 20), (base + 600, 19), (base + 1200, 45)]
    assert p.watering(readings, base + 1200)
    assert not p.watering(readings[:2], base + 600)
    # Too soon after the last one.
    assert not p.watering(readings, base + 1200, last=base + 100)
    # A slow rise over hours is not a watering.
    assert not p.watering([(base, 20), (base + 7200, 45)], base + 7200)


def test_validation() -> None:
    assert p.validate_thresholds({"thirst": 30}, T)["thirst"] == 30
    with pytest.raises(ValueError):
        p.validate_thresholds({"dry": 40}, T)  # above « soif »
    with pytest.raises(ValueError):
        p.validate_thresholds({"wet": 27}, T)
    with pytest.raises(ValueError):
        p.validate_thresholds({"nope": 1}, T)
    profiles = p.validate_profiles({"cactus": {"thirst": 10, "name": "Mes cactus"}, "tropicale": {"dry": 99}})
    assert profiles["cactus"]["thirst"] == 10 and profiles["cactus"]["name"] == "Mes cactus"
    assert profiles["tropicale"]["dry"] == p.DEFAULT_PROFILES["tropicale"]["dry"]  # bad value: default kept
    plants = p.validate_plants([
        {"id": "a", "name": "Ficus", "sensor": "sensor.sol", "profile": "tropicale", "floor": "f1", "x": 10, "y": 20},
        {"id": "a", "name": "Monstera", "profile": "inconnu", "x": 5},
        {"name": "Mauvais", "sensor": "light.salon"},
        "rien",
    ], PROFILES)
    assert [pl["id"] for pl in plants] == ["a", "a_2"]
    assert plants[1]["profile"] == p.DEFAULT_PROFILE and plants[1]["x"] is None  # no floor: not placed
    assert p.new_id("Ficus lyrata", ["ficus_lyrata"]) == "ficus_lyrata_2"
    assert p.validate_time("7:05") == "07:05"
    with pytest.raises(ValueError):
        p.validate_time("25:00")
    custom = p.validate_plant({"name": "x", "custom": {"thirst": 40, "dry": 20, "wet": 80, "cold": 10}}, PROFILES)
    assert p.thresholds(custom, PROFILES)["thirst"] == 40


# ------------------------------------------------------------ in Home Assistant
@pytest.fixture
async def soil(hass: HomeAssistant):
    """A COOLO CS-201Z soil sensor (Zigbee2MQTT-like) in the living room."""
    salon = ar.async_get(hass).async_create("Salon")
    cfg = MockConfigEntry(domain="demo")
    cfg.add_to_hass(hass)
    reg = er.async_get(hass)
    device = dr.async_get(hass).async_get_or_create(config_entry_id=cfg.entry_id, identifiers={("demo", "sol")}, name="Détecteur sol")
    dr.async_get(hass).async_update_device(device.id, area_id=salon.id)
    ids = {}
    for key, domain, dc, state, unit in (
        ("soil_moisture", "sensor", "moisture", "50", "%"),
        ("temperature", "sensor", "temperature", "23.8", "°C"),
        ("humidity", "sensor", "humidity", "50", "%"),
        ("battery", "sensor", "battery", "100", "%"),
        ("soil_warning", "number", None, "20", "%"),
    ):
        ent = reg.async_get_or_create(domain, "demo", f"sol_{key}", config_entry=cfg, device_id=device.id,
                                      suggested_object_id=f"detecteur_sol_{key}", original_device_class=dc)
        attrs = {"unit_of_measurement": unit, **({"device_class": dc} if dc else {}), **({"min": 0, "max": 100} if domain == "number" else {})}
        hass.states.async_set(ent.entity_id, state, attrs)
        ids[key] = ent.entity_id
    return {"area": salon.id, **ids}


async def _plants(client, **changes):
    if changes:
        await client.send_json_auto_id({"type": "avantium/module/update", "module": "plants", "changes": changes})
    else:
        await client.send_json_auto_id({"type": "avantium/module/get", "module": "plants"})
    return await client.receive_json()


async def test_plants_module(hass: HomeAssistant, soil, entry, hass_ws_client) -> None:  # noqa: F811
    client = await hass_ws_client(hass)
    snap = (await _plants(client))["result"]
    assert snap["plants"] == [] and snap["candidates"][0]["entity_id"] == soil["soil_moisture"]
    assert hass.states.get("sensor.avantium_plantes_a_arroser").state == "0"

    msg = await _plants(client, action="add_plant", sensor=soil["soil_moisture"], name="Ficus", profile="tropicale", floor="floor_1", x=120, y=80)
    assert msg["success"], msg
    plant = msg["result"]["plants"][0]
    assert plant["id"] == "ficus" and plant["status"] == p.OK and plant["moisture"] == 50
    assert plant["entities"]["temperature"] == soil["temperature"] and plant["entities"]["warning"] == soil["soil_warning"]
    assert plant["area_id"] == soil["area"]  # no room drawn: the sensor's room
    assert msg["result"]["candidates"] == []
    # The same sensor cannot go in a second pot.
    assert not (await _plants(client, action="add_plant", sensor=soil["soil_moisture"]))["success"]

    # The soil dries: soif, then sec (one notification), then a watering.
    hass.states.async_set(soil["soil_moisture"], "28", {"unit_of_measurement": "%", "device_class": "moisture"})
    await hass.async_block_till_done()
    assert hass.states.get("sensor.avantium_plantes_a_arroser").state == "1"
    hass.states.async_set(soil["soil_moisture"], "10", {"unit_of_measurement": "%", "device_class": "moisture"})
    await hass.async_block_till_done()
    module = entry.runtime_data.modules["plants"]
    assert module._dry_notified == frozenset({"ficus"})
    hass.states.async_set(soil["soil_moisture"], "62", {"unit_of_measurement": "%", "device_class": "moisture"})
    await hass.async_block_till_done()
    snap = (await _plants(client))["result"]
    assert snap["plants"][0]["status"] == p.OK and snap["plants"][0]["last_watered"]
    assert hass.states.get("sensor.avantium_plantes_a_arroser").state == "0"

    # Sur mesure, then back to the profile.
    msg = await _plants(client, action="update_plant", id="ficus", changes={"custom": True})
    assert msg["result"]["plants"][0]["custom"]["thirst"] == p.DEFAULT_PROFILES["tropicale"]["thirst"]
    msg = await _plants(client, action="update_plant", id="ficus", changes={"custom": {"thirst": 40}})
    assert msg["result"]["plants"][0]["thresholds"]["thirst"] == 40
    msg = await _plants(client, action="update_plant", id="ficus", changes={"custom": None, "x": 300, "y": 40})
    assert msg["result"]["plants"][0]["custom"] is None and msg["result"]["plants"][0]["x"] == 300

    # The sensor's own warning receives the « soif » threshold.
    calls = async_mock_service(hass, "number", "set_value")
    msg = await _plants(client, action="set_settings", changes={"sync_warning": True})
    await hass.async_block_till_done()
    assert calls and calls[-1].data == {"entity_id": soil["soil_warning"], "value": 30}
    msg = await _plants(client, action="set_profile", id="tropicale", changes={"thirst": 33})
    await hass.async_block_till_done()
    assert calls[-1].data["value"] == 33

    assert not (await _plants(client, action="set_settings", changes={"remind_time": "midi"}))["success"]
    msg = await _plants(client, action="set_settings", changes={"remind": True, "remind_time": "07:30"})
    assert msg["result"]["settings"]["remind_time"] == "07:30"

    msg = await _plants(client, action="remove_plant", id="ficus")
    assert msg["result"]["plants"] == [] and msg["result"]["candidates"]
    msg = await _plants(client, action="ignore_sensor", entity_id=soil["soil_moisture"])
    assert msg["result"]["candidates"] == [] and msg["result"]["sensors"][0]["ignored"]


async def test_potted_sensor_leaves_the_room_air(hass: HomeAssistant, soil, entry, hass_ws_client) -> None:  # noqa: F811
    client = await hass_ws_client(hass)
    rooms = entry.runtime_data.modules["rooms"]
    assert any(e.entity_id == soil["temperature"] for e in rooms._collect_air())
    await _plants(client, action="add_plant", sensor=soil["soil_moisture"])
    assert not any(e.entity_id == soil["temperature"] for e in rooms._collect_air())


async def test_users_read_only(hass: HomeAssistant, entry, hass_ws_client, hass_admin_user) -> None:  # noqa: F811
    hass_admin_user.groups = []
    client = await hass_ws_client(hass)
    assert (await _plants(client))["success"]
    msg = await _plants(client, action="add_plant", name="x")
    assert not msg["success"] and msg["error"]["code"] == "unauthorized"
