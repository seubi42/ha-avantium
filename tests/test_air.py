"""Air quality: pure rules, then the room bubbles in a test Home Assistant."""

from __future__ import annotations

import pytest
from homeassistant.const import EntityCategory
from homeassistant.core import HomeAssistant
from homeassistant.helpers import area_registry as ar
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from pytest_homeassistant_custom_component.common import MockConfigEntry, async_mock_service

from custom_components.avantium.core import air as a

from .test_integration import entry  # noqa: F401  (fixture)

T = a.DEFAULTS


# ------------------------------------------------------------------ pure rules
def test_metric_of() -> None:
    assert a.metric_of("sensor", "carbon_dioxide", "sensor.air_co2") == a.CO2
    assert a.metric_of("sensor", "volatile_organic_compounds_parts", "sensor.air_voc") == a.VOC
    assert a.metric_of("sensor", None, "sensor.air_formaldehyd", "Formaldehyd") == a.HCHO
    assert a.metric_of("sensor", "humidity", "sensor.air_humidity") == a.HUMIDITY
    assert a.metric_of("sensor", "temperature", "sensor.air_temperature") == a.TEMPERATURE
    assert a.metric_of("sensor", "battery", "sensor.air_battery") is None
    assert a.metric_of("number", "humidity", "number.comfort_humidity_max") is None
    # A 3D printer's filament box is not the room's air.
    assert a.metric_of("sensor", "temperature", "sensor.fablab_h2c_ams_1_temperature_de_sechage") is None
    assert a.metric_of("sensor", "humidity", "sensor.h2c_ams_1_humidite") is None


def test_units() -> None:
    assert a.value_of(a.TEMPERATURE, "68", "°F") == pytest.approx(20)
    assert a.value_of(a.HCHO, "0.05", "mg/m³") == pytest.approx(50)
    assert a.value_of(a.CO2, "unavailable", "ppm") is None
    assert a.voc_is_index(None) and not a.voc_is_index("ppb")


def test_levels_and_hysteresis() -> None:
    assert a.level_of(a.CO2, 800, T) == (a.OK, None)
    assert a.level_of(a.CO2, 1000, T) == (a.WARN, "high")
    assert a.level_of(a.CO2, 1600, T) == (a.ALERT, "high")
    # Back just under the threshold: still orange, no flicker.
    assert a.level_of(a.CO2, 980, T, a.WARN, "high") == (a.WARN, "high")
    assert a.level_of(a.CO2, 940, T, a.WARN, "high") == (a.OK, None)
    # Humidity and temperature have two sides.
    assert a.level_of(a.HUMIDITY, 52.2, T) == (a.OK, None)
    assert a.level_of(a.HUMIDITY, 62, T) == (a.WARN, "high")
    assert a.level_of(a.HUMIDITY, 33, T) == (a.WARN, "low")
    assert a.level_of(a.HUMIDITY, 20, T) == (a.ALERT, "low")
    assert a.level_of(a.HUMIDITY, 35.5, T, a.WARN, "low") == (a.WARN, "low")
    assert a.level_of(a.TEMPERATURE, 18.6, T) == (a.OK, None)
    assert a.level_of(a.TEMPERATURE, 14, T) == (a.ALERT, "low")
    assert a.level_of(a.VOC, 200, T, index=True) == (a.WARN, "high")


def test_thresholds_validation() -> None:
    assert a.validate_thresholds({"co2_warn": 900})["co2_warn"] == 900
    with pytest.raises(ValueError):
        a.validate_thresholds({"co2_warn": 1600})  # above the red one
    with pytest.raises(ValueError):
        a.validate_thresholds({"humidity_low_warn": 65})
    with pytest.raises(ValueError):
        a.validate_thresholds({"nope": 1})
    with pytest.raises(ValueError):
        a.validate_show("lux")


def _e(entity_id, metric, state, device="air", area="bureau", unit=None):
    return a.AirEntity(entity_id, metric, state, unit, device, area, entity_id)


def test_pick_prefers_the_air_sensor() -> None:
    ents = [
        _e("sensor.thermostat_temperature", a.TEMPERATURE, "21", device="thermo"),
        _e("sensor.air_temperature", a.TEMPERATURE, "19.3"),
        _e("sensor.air_humidity", a.HUMIDITY, "52.2"),
        _e("sensor.air_co2", a.CO2, "367"),
        _e("sensor.salon_co2", a.CO2, "500", device="other", area="salon"),
    ]
    picked = a.pick(ents, "bureau", {})
    assert picked[a.TEMPERATURE].entity_id == "sensor.air_temperature"
    assert picked[a.CO2].entity_id == "sensor.air_co2"
    # A sensor that does not answer gives way to one that does.
    off = [_e("sensor.box_temperature", a.TEMPERATURE, "unavailable", device="box"), _e("sensor.box_humidity", a.HUMIDITY, "40", device="box"),
           _e("sensor.wall_temperature", a.TEMPERATURE, "20", device="wall")]
    assert a.pick(off, "bureau", {})[a.TEMPERATURE].entity_id == "sensor.wall_temperature"
    picked = a.pick(ents, "bureau", {a.TEMPERATURE: "sensor.thermostat_temperature", a.CO2: a.NONE})
    assert picked[a.TEMPERATURE].entity_id == "sensor.thermostat_temperature" and a.CO2 not in picked


def test_summary() -> None:
    sensors = {a.HUMIDITY: _e("h", a.HUMIDITY, "52.2", unit="%"), a.CO2: _e("c", a.CO2, "367", unit="ppm")}
    s = a.summary(a.evaluate(sensors, T), a.HUMIDITY)
    assert s["level"] == a.OK and s["metric"] == a.HUMIDITY and s["text"] == "Air sain"
    # Temperature and humidity together, or the one the room has.
    assert a.summary(a.evaluate(sensors, T), a.CLIMATE)["metric"] == a.HUMIDITY
    both = {**sensors, a.TEMPERATURE: _e("t", a.TEMPERATURE, "21", unit="°C")}
    assert a.summary(a.evaluate(both, T), a.CLIMATE)["metric"] == a.CLIMATE
    sensors[a.CO2] = _e("c", a.CO2, "1700", unit="ppm")
    s = a.summary(a.evaluate(sensors, T), a.HUMIDITY)
    assert s["level"] == a.ALERT and s["metric"] == a.CO2 and s["text"] == "Aérer"
    assert a.summary({}, a.HUMIDITY) is None


# ------------------------------------------------------------ in Home Assistant
@pytest.fixture
async def air_sensor(hass: HomeAssistant):
    """An air box in the office (Zigbee2MQTT-like) and a screen sensor with a comfort range."""
    bureau = ar.async_get(hass).async_create("Bureau")
    cfg = MockConfigEntry(domain="demo")
    cfg.add_to_hass(hass)
    reg = er.async_get(hass)
    device = dr.async_get(hass).async_get_or_create(config_entry_id=cfg.entry_id, identifiers={("demo", "air")}, name="Air bureau")
    dr.async_get(hass).async_update_device(device.id, area_id=bureau.id)
    ids = {}
    for key, dc, state, unit in (
        ("co2", "carbon_dioxide", "367", "ppm"), ("voc", "volatile_organic_compounds_parts", "3", "ppb"),
        ("formaldehyd", None, "3", "µg/m³"), ("humidity", "humidity", "52.2", "%"), ("temperature", "temperature", "19.3", "°C"),
    ):
        ent = reg.async_get_or_create("sensor", "demo", f"air_{key}", config_entry=cfg, device_id=device.id,
                                      suggested_object_id=f"air_{key}", original_device_class=dc, original_name=key.capitalize())
        hass.states.async_set(ent.entity_id, state, {"device_class": dc, "unit_of_measurement": unit} if dc else {"unit_of_measurement": unit})
        ids[key] = ent.entity_id
    screen = dr.async_get(hass).async_get_or_create(config_entry_id=cfg.entry_id, identifiers={("demo", "snzb")}, name="Sonoff")
    hum = reg.async_get_or_create("sensor", "demo", "snzb_humidity", config_entry=cfg, device_id=screen.id,
                                  suggested_object_id="snzb_humidity", original_device_class="humidity")
    hass.states.async_set(hum.entity_id, "46.5", {"device_class": "humidity", "unit_of_measurement": "%"})
    comfort = reg.async_get_or_create("number", "demo", "snzb_comfort_humidity_max", config_entry=cfg, device_id=screen.id,
                                      suggested_object_id="snzb_comfort_humidity_max", entity_category=EntityCategory.CONFIG)
    hass.states.async_set(comfort.entity_id, "60", {"min": 0, "max": 100})
    ids["snzb_humidity"], ids["comfort"] = hum.entity_id, comfort.entity_id
    return bureau, ids


async def _get(client):
    await client.send_json_auto_id({"type": "avantium/module/get", "module": "rooms"})
    return (await client.receive_json())["result"]


async def _ws(client, **changes):
    await client.send_json_auto_id({"type": "avantium/module/update", "module": "rooms", "changes": changes})
    return await client.receive_json()


def _room(data, area_id):
    return next(r for r in data["rooms"] if r["area_id"] == area_id)


async def test_room_bubble(hass: HomeAssistant, air_sensor, entry, hass_ws_client, hass_read_only_access_token) -> None:
    bureau, ids = air_sensor
    client = await hass_ws_client(hass)
    data = await _get(client)
    assert data["air_settings"]["thresholds"]["co2_warn"] == 1000
    room = _room(data, bureau.id)
    picked = {s["metric"]: s["entity_id"] for s in room["air"]["sensors"]}
    assert picked["co2"] == ids["co2"] and picked["hcho"] == ids["formaldehyd"]
    assert picked["humidity"] == ids["humidity"]  # the air box beats the screen sensor
    assert room["air"]["summary"]["level"] == "ok" and room["air"]["summary"]["metric"] == "climate"

    hass.states.async_set(ids["co2"], "1250", {"device_class": "carbon_dioxide", "unit_of_measurement": "ppm"})
    await hass.async_block_till_done()
    summary = _room(await _get(client), bureau.id)["air"]["summary"]
    assert summary["level"] == "warn" and summary["metric"] == "co2" and summary["text"] == "Aérer"

    # Thresholds: admin only, checked.
    other = await hass_ws_client(hass, access_token=hass_read_only_access_token)
    assert (await _ws(other, action="set_air_settings", changes={"co2_warn": 1300}))["success"] is False
    msg = await _ws(client, action="set_air_settings", changes={"co2_warn": 1300, "show": "temperature"})
    assert msg["success"], msg
    summary = _room(msg["result"], bureau.id)["air"]["summary"]
    assert summary["level"] == "ok" and summary["metric"] == "temperature"
    assert not (await _ws(client, action="set_air_settings", changes={"co2_warn": 99999}))["success"]

    # Hand choice of a sensor, then none for CO₂.
    msg = await _ws(client, action="set_air_sensor", area_id=bureau.id, metric="humidity", entity_id=ids["snzb_humidity"])
    room = _room(msg["result"], bureau.id)
    assert next(s for s in room["air"]["sensors"] if s["metric"] == "humidity")["entity_id"] == ids["snzb_humidity"]
    assert room["air"]["comfort"][0]["entity_id"] == ids["comfort"]
    msg = await _ws(client, action="set_air_sensor", area_id=bureau.id, metric="co2", entity_id="none")
    assert "co2" not in {s["metric"] for s in _room(msg["result"], bureau.id)["air"]["sensors"]}
    assert not (await _ws(client, action="set_air_sensor", area_id=bureau.id, metric="co2", entity_id=ids["humidity"]))["success"]


async def test_comfort_sync(hass: HomeAssistant, air_sensor, entry, hass_ws_client) -> None:
    bureau, ids = air_sensor
    calls = async_mock_service(hass, "number", "set_value")
    client = await hass_ws_client(hass)
    await _ws(client, action="set_air_sensor", area_id=bureau.id, metric="humidity", entity_id=ids["snzb_humidity"])
    await _ws(client, action="set_air_settings", changes={"humidity_high_warn": 65})
    await hass.async_block_till_done()
    assert not calls  # not asked for this room
    msg = await _ws(client, action="set_air_sync", area_id=bureau.id, on=True)
    assert msg["success"] and _room(msg["result"], bureau.id)["air"]["sync"]
    await hass.async_block_till_done()
    assert calls and calls[-1].data == {"entity_id": ids["comfort"], "value": 65}
