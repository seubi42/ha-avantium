"""Room engine: automatic lighting, entities, themes."""

from __future__ import annotations

from datetime import datetime, timedelta

from homeassistant.core import HomeAssistant
from homeassistant.helpers import device_registry as dr, entity_registry as er
from homeassistant.util import dt as dt_util
from pytest_homeassistant_custom_component.common import async_fire_time_changed, async_mock_service

from .test_integration import entry  # noqa: F401
from .test_rooms import _ws, house  # noqa: F401


async def _setup(hass, house, client, *, lux=None):
    prime, _hub, ids = house
    await _ws(client, action="manage_area", area_id=prime.id, managed=True)
    await _ws(client, action="apply_labels", assignments=[
        {"entity_id": ids["bedside"], "role": "bedside"},
        {"entity_id": ids["radar"], "role": "presence"},
    ])
    await hass.async_block_till_done()
    return prime, ids


async def test_room_entities_follow_management(hass: HomeAssistant, house, entry, hass_ws_client) -> None:
    client = await hass_ws_client(hass)
    prime, ids = await _setup(hass, house, client)
    assert hass.states.get("light.prime_eclairage") is not None
    assert hass.states.get("switch.prime_eclairage_auto").state == "on"
    select = hass.states.get("select.prime_eclairage_ambiance")
    assert select.state == "Naturel" and "Spatial" in select.attributes["options"]
    await _ws(client, action="manage_area", area_id=prime.id, managed=False)
    await hass.async_block_till_done()
    assert hass.states.get("light.prime_eclairage") is None


async def test_presence_turns_on_and_absence_off(hass: HomeAssistant, house, entry, hass_ws_client) -> None:
    on = async_mock_service(hass, "light", "turn_on")
    off = async_mock_service(hass, "light", "turn_off")
    client = await hass_ws_client(hass)
    hass.states.async_set("binary_sensor.prime_radar", "off", {"device_class": "occupancy"})
    prime, ids = await _setup(hass, house, client)
    await _ws(client, action="set_prefs", area_id=prime.id, changes={"absence_delay_s": 60})

    hass.states.async_set("binary_sensor.prime_radar", "on")
    await hass.async_block_till_done()
    assert hass.states.get("light.prime_eclairage").state == "on"
    assert on[-1].data["entity_id"] == ids["bedside"] and "color_temp_kelvin" in on[-1].data

    hass.states.async_set("binary_sensor.prime_radar", "off")
    await hass.async_block_till_done()
    assert hass.states.get("light.prime_eclairage").state == "on"  # absence delay running
    async_fire_time_changed(hass, dt_util.utcnow() + timedelta(seconds=61))
    await hass.async_block_till_done()
    assert hass.states.get("light.prime_eclairage").state == "off"
    assert off and ids["bedside"] in off[-1].data["entity_id"]


async def test_bright_room_and_manual_mode(hass: HomeAssistant, house, entry, hass_ws_client) -> None:
    async_mock_service(hass, "light", "turn_on")
    async_mock_service(hass, "light", "turn_off")
    client = await hass_ws_client(hass)
    hass.states.async_set("binary_sensor.prime_radar", "off", {"device_class": "occupancy"})
    prime, ids = await _setup(hass, house, client)
    hass.states.async_set("sensor.prime_lux", "500", {"device_class": "illuminance"})
    ent = er.async_get(hass).async_get_or_create("sensor", "demo", "prime_lux", suggested_object_id="prime_lux",
                                                 original_device_class="illuminance")
    er.async_get(hass).async_update_entity(ent.entity_id, area_id=prime.id)
    hass.states.async_set(ent.entity_id, "500", {"device_class": "illuminance"})
    await _ws(client, action="apply_labels", assignments=[{"entity_id": ent.entity_id, "role": "illuminance"}])
    await hass.async_block_till_done()

    hass.states.async_set("binary_sensor.prime_radar", "on")
    await hass.async_block_till_done()
    assert hass.states.get("light.prime_eclairage").state == "off"  # bright enough

    hass.states.async_set(ent.entity_id, "10", {"device_class": "illuminance"})
    await hass.async_block_till_done()
    assert hass.states.get("light.prime_eclairage").state == "on"

    # Manual: absence no longer switches off
    await hass.services.async_call("switch", "turn_off", {"entity_id": "switch.prime_eclairage_auto"}, blocking=True)
    hass.states.async_set("binary_sensor.prime_radar", "off")
    await hass.async_block_till_done()
    async_fire_time_changed(hass, dt_util.utcnow() + timedelta(seconds=300))
    await hass.async_block_till_done()
    assert hass.states.get("light.prime_eclairage").state == "on"


async def test_manual_off_suspends_until_absence(hass: HomeAssistant, house, entry, hass_ws_client) -> None:
    async_mock_service(hass, "light", "turn_on")
    async_mock_service(hass, "light", "turn_off")
    client = await hass_ws_client(hass)
    hass.states.async_set("binary_sensor.prime_radar", "on", {"device_class": "occupancy"})
    prime, ids = await _setup(hass, house, client)
    await _ws(client, action="set_prefs", area_id=prime.id, changes={"absence_delay_s": 0})
    assert hass.states.get("light.prime_eclairage").state == "on"
    await _ws(client, action="power", area_id=prime.id, on=False)  # by hand, someone is there
    hass.states.async_set("binary_sensor.prime_radar", "on", {"x": 1})  # still there
    await hass.async_block_till_done()
    assert hass.states.get("light.prime_eclairage").state == "off"
    hass.states.async_set("binary_sensor.prime_radar", "off")
    await hass.async_block_till_done()
    hass.states.async_set("binary_sensor.prime_radar", "on")
    await hass.async_block_till_done()
    assert hass.states.get("light.prime_eclairage").state == "on"


async def test_theme_effects_and_palette(hass: HomeAssistant, house, entry, hass_ws_client, freezer) -> None:
    on = async_mock_service(hass, "light", "turn_on")
    async_mock_service(hass, "light", "turn_off")
    client = await hass_ws_client(hass)
    prime, _hub, ids = house
    # A Govee table lamp with its native effects, on a device whose model is H6022
    cfg = er.async_get(hass).async_get(ids["bedside"]).config_entry_id
    device = dr.async_get(hass).async_get_or_create(
        config_entry_id=cfg, identifiers={("demo", "table")}, manufacturer="Govee", model="H6022"
    )
    table = er.async_get(hass).async_get_or_create("light", "demo", "table", device_id=device.id,
                                                   suggested_object_id="table", original_name="Table")
    er.async_get(hass).async_update_entity(table.entity_id, area_id=prime.id)
    hass.states.async_set(table.entity_id, "off", {"supported_color_modes": ["hs"], "effect_list": ["Venus", "Fire", "Milky\xa0Way"]})
    hass.states.async_set(ids["lamp"], "off", {"supported_color_modes": ["xy"]})
    await _ws(client, action="manage_area", area_id=prime.id, managed=True)
    await _ws(client, action="apply_labels", assignments=[
        {"entity_id": table.entity_id, "role": "ambient"},
        {"entity_id": ids["lamp"], "role": "ambient"},
    ])
    await _ws(client, action="room_control", area_id=prime.id, ambiance="spatial")
    msg = await _ws(client, action="power", area_id=prime.id, on=True)
    assert msg["success"], msg
    await hass.async_block_till_done()
    # The scene lamp first shows the theme colour, then (once accepted) its effect
    freezer.tick(timedelta(seconds=1))
    async_fire_time_changed(hass)
    await hass.async_block_till_done()
    table_calls = [c.data for c in on if c.data["entity_id"] == table.entity_id]
    assert "rgb_color" in table_calls[0] and "effect" not in table_calls[0]
    sent = {c.data["entity_id"]: c.data for c in on}
    assert sent[table.entity_id]["effect"] in ("Venus", "Milky\xa0Way")
    assert sent[ids["lamp"]]["rgb_color"] in ([0x5B, 0x2C, 0xFF], [0x9C, 0x4D, 0xFF])
    assert hass.states.get("select.prime_eclairage_ambiance").state == "Spatial"

    # Animation: after one period the RGB lamp moves along the palette
    before = len(on)
    freezer.tick(timedelta(seconds=95))
    async_fire_time_changed(hass)
    await hass.async_block_till_done()
    assert any("rgb_color" in c.data and "transition" in c.data for c in on[before:])


async def test_theme_wled_scene(hass: HomeAssistant, house, entry, hass_ws_client) -> None:
    on = async_mock_service(hass, "light", "turn_on")
    async_mock_service(hass, "light", "turn_off")
    selects = async_mock_service(hass, "select", "select_option")
    numbers = async_mock_service(hass, "number", "set_value")
    client = await hass_ws_client(hass)
    prime, _hub, ids = house
    reg = er.async_get(hass)
    cfg = reg.async_get(ids["bedside"]).config_entry_id
    device = dr.async_get(hass).async_get_or_create(
        config_entry_id=cfg, identifiers={("wled", "aabbcc")}, manufacturer="WLED", model="FOSS"
    )
    strip = reg.async_get_or_create("light", "wled", "aabbcc_0", device_id=device.id,
                                    suggested_object_id="strip", original_name="Strip")
    reg.async_update_entity(strip.entity_id, area_id=prime.id)
    palette = reg.async_get_or_create("select", "wled", "aabbcc_palette_0", device_id=device.id,
                                      suggested_object_id="strip_palette")
    speed = reg.async_get_or_create("number", "wled", "aabbcc_speed_0", device_id=device.id,
                                    suggested_object_id="strip_speed")
    intensity = reg.async_get_or_create("number", "wled", "aabbcc_intensity_0", device_id=device.id,
                                        suggested_object_id="strip_intensity")
    hass.states.async_set(strip.entity_id, "off", {"supported_color_modes": ["rgb"],
                                                   "effect_list": ["Solid", "Fire 2012", "Fire Flicker"]})
    hass.states.async_set(palette.entity_id, "Default", {"options": ["Default", "Fire", "Lava"]})
    hass.states.async_set(speed.entity_id, "128")
    hass.states.async_set(intensity.entity_id, "160")
    await _ws(client, action="manage_area", area_id=prime.id, managed=True)
    await _ws(client, action="apply_labels", assignments=[{"entity_id": strip.entity_id, "role": "ambient"}])
    await client.send_json_auto_id({"type": "avantium/module/get", "module": "themes"})
    found = (await client.receive_json())["result"]
    assert found["wled"]["lamps"][0]["entity_id"] == strip.entity_id
    assert "Lava" in found["wled"]["palettes"] and not found["families"]
    await _ws(client, action="room_control", area_id=prime.id, ambiance="cheminee")
    msg = await _ws(client, action="power", area_id=prime.id, on=True)
    assert msg["success"], msg
    await hass.async_block_till_done()
    sent = [c.data for c in on if c.data["entity_id"] == strip.entity_id][-1]
    assert sent["effect"] in ("Fire 2012", "Fire Flicker")
    expected = {"Fire 2012": ("Fire", 110, 160), "Fire Flicker": ("Lava", 80, 128)}[sent["effect"]]
    assert [c.data for c in selects] == [{"entity_id": palette.entity_id, "option": expected[0]}]
    values = {c.data["entity_id"]: c.data["value"] for c in numbers}
    assert values.get(speed.entity_id) == expected[1]
    assert intensity.entity_id not in values if expected[2] == 160 else values[intensity.entity_id] == expected[2]
    # Back to Naturel: the strip leaves its effect for Solid
    hass.states.async_set(strip.entity_id, "on", {"supported_color_modes": ["rgb"], "effect": sent["effect"],
                                                  "effect_list": ["Solid", "Fire 2012", "Fire Flicker"]})
    before = len(on)
    await _ws(client, action="room_control", area_id=prime.id, ambiance="naturel")
    async_fire_time_changed(hass, dt_util.utcnow() + timedelta(seconds=5))
    await hass.async_block_till_done()
    assert [c.data.get("effect") for c in on[before:] if c.data["entity_id"] == strip.entity_id][-1] == "Solid"


async def test_simulated_white(hass: HomeAssistant, house, entry, hass_ws_client, hass_admin_user) -> None:
    on = async_mock_service(hass, "light", "turn_on")
    async_mock_service(hass, "light", "turn_off")
    client = await hass_ws_client(hass)
    prime, ids = await _setup(hass, house, client)
    # The room lamp becomes an RGBW strip without adjustable white
    hass.states.async_set(ids["bedside"], "off", {"supported_color_modes": ["rgbw"]})
    await client.send_json_auto_id({"type": "avantium/module/get", "module": "rooms"})
    room = next(r for r in (await client.receive_json())["result"]["rooms"] if r["area_id"] == prime.id)
    lamp = next(e for e in room["equipment"] if e["entity_id"] == ids["bedside"])
    assert lamp["white_sim_capable"] and lamp["white_sim"] is None and lamp["rgbw"]
    msg = await _ws(client, action="set_white_sim", area_id=prime.id, entity_id=ids["bedside"], white_led_k=3000)
    assert msg["success"], msg
    room = next(r for r in msg["result"]["rooms"] if r["area_id"] == prime.id)
    assert next(e for e in room["equipment"] if e["entity_id"] == ids["bedside"])["white_sim"] == 3000
    await _ws(client, action="power", area_id=prime.id, on=True)
    await hass.async_block_till_done()
    sent = [c.data for c in on if c.data["entity_id"] == ids["bedside"]]
    assert sent and all("color_temp_kelvin" not in d for d in sent)
    assert any(len(d.get("rgbw_color", [])) == 4 for d in sent)
    assert not (await _ws(client, action="set_white_sim", area_id=prime.id, entity_id=ids["bedside"], white_led_k=1234))["success"]
    # Hardware setting: administrators only
    hass_admin_user.groups = []
    user = await hass_ws_client(hass)
    assert not (await _ws(user, action="set_white_sim", area_id=prime.id, entity_id=ids["bedside"], enabled=False))["success"]


async def test_non_admin_can_use_room(hass: HomeAssistant, house, entry, hass_ws_client, hass_admin_user) -> None:
    async_mock_service(hass, "light", "turn_on")
    client = await hass_ws_client(hass)
    prime, ids = await _setup(hass, house, client)
    hass_admin_user.groups = []
    user = await hass_ws_client(hass)
    msg = await _ws(user, action="power", area_id=prime.id, on=True)
    assert msg["success"]
    msg = await _ws(user, action="room_control", area_id=prime.id, control="manuel")
    assert msg["success"]
    # The white range is hardware configuration: administrators only
    msg = await _ws(user, action="set_prefs", area_id=prime.id, changes={"range_min_k": 2700})
    assert not msg["success"]
    msg = await _ws(user, action="reset_prefs", area_id=prime.id, keys=["range_max_k"])
    assert not msg["success"]
    msg = await _ws(user, action="set_prefs", area_id=prime.id, changes={"neutral_pct": 40})
    assert msg["success"]


async def test_themes_module(hass: HomeAssistant, entry, hass_ws_client, hass_admin_user) -> None:
    client = await hass_ws_client(hass)

    async def ws(**changes):
        await client.send_json_auto_id({"type": "avantium/module/update", "module": "themes", "changes": changes})
        return await client.receive_json()

    msg = await ws(action="save_theme", theme={"name": "Jardin", "icon": "mdi:flower", "color": "#2e7d32",
                                               "rgb": {"colors": ["#1b5e20", "#66bb6a"]}})
    assert msg["success"] and [t["id"] for t in msg["result"]["themes"]][-1] == "jardin"
    assert len(msg["result"]["defaults"]) >= 30
    # Disabled ambiances stay stored but leave the rooms' list.
    msg = await ws(action="enable_theme", id="miami", enabled=False)
    assert next(t for t in msg["result"]["themes"] if t["id"] == "miami")["enabled"] is False
    await client.send_json_auto_id({"type": "avantium/module/get", "module": "rooms"})
    ids = [a["id"] for a in (await client.receive_json())["result"]["ambiances"]]
    assert "miami" not in ids and "spatial" in ids
    msg = await ws(action="enable_all", enabled=True)
    assert all(t["enabled"] for t in msg["result"]["themes"])
    msg = await ws(action="delete_theme", id="spatial")
    assert "spatial" not in [t["id"] for t in msg["result"]["themes"]]
    msg = await ws(action="restore_defaults")
    assert "spatial" in [t["id"] for t in msg["result"]["themes"]]
    hass_admin_user.groups = []
    user = await hass_ws_client(hass)
    await user.send_json_auto_id({"type": "avantium/module/get", "module": "themes"})
    assert (await user.receive_json())["error"]["code"] == "unauthorized"


async def test_natural_light_moves_temperature_only(hass: HomeAssistant, house, entry, hass_ws_client, freezer) -> None:
    on = async_mock_service(hass, "light", "turn_on")
    client = await hass_ws_client(hass)
    prime, ids = await _setup(hass, house, client)
    await _ws(client, action="power", area_id=prime.id, on=True)
    hass.states.async_set(ids["bedside"], "on", {"supported_color_modes": ["color_temp"],
                                                 "min_color_temp_kelvin": 2000, "max_color_temp_kelvin": 6500})
    before = len(on)
    await _ws_nl(client, {"mode": "manuel"})
    await _ws_nl(client, {"manual_kelvin": 3500})
    await hass.async_block_till_done()
    freezer.tick(2)  # natural-light follow is paced (one per lamp per second)
    async_fire_time_changed(hass)
    await hass.async_block_till_done()
    follow = [c.data for c in on[before:]]
    # Never a state change: the colour moves, the level is only restated.
    assert follow and all(set(d) == {"entity_id", "brightness", "color_temp_kelvin", "transition"} for d in follow)


async def _ws_nl(client, changes):
    await client.send_json_auto_id({"type": "avantium/module/update", "module": "natural_light", "changes": changes})
    return await client.receive_json()


def _local(hour: int, minute: int = 0, day: int = 14):
    """A Monday (14/12/2026) in HA's time zone."""
    return dt_util.as_utc(datetime(2026, 12, day, hour, minute, tzinfo=dt_util.get_default_time_zone()))


EVERY_DAY = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")


def _schedule(presence, sleep=()):
    return {"presence": {d: [list(r) for r in presence] for d in EVERY_DAY},
            "sleep": {d: [list(r) for r in sleep] for d in EVERY_DAY}}


async def test_planning_presence_without_sensor(hass: HomeAssistant, house, entry, hass_ws_client, freezer) -> None:
    async_mock_service(hass, "light", "turn_on")
    async_mock_service(hass, "light", "turn_off")
    client = await hass_ws_client(hass)
    freezer.move_to(_local(9, 50))
    prime, _hub, ids = house
    await _ws(client, action="manage_area", area_id=prime.id, managed=True)
    await _ws(client, action="apply_labels", assignments=[{"entity_id": ids["bedside"], "role": "bedside"}])
    await _ws(client, action="set_prefs", area_id=prime.id, changes={"absence_delay_s": 0})
    await _ws(client, action="set_schedule", area_id=prime.id, schedule=_schedule([(600, 720)]))
    data = await _ws(client, action="set_presence", area_id=prime.id, present="planning")
    assert data["success"], data
    room = next(r for r in data["result"]["rooms"] if r["area_id"] == prime.id)
    assert room["manual_presence"] == "planning" and room["schedule_saved"]
    assert hass.states.get("light.prime_eclairage").state == "off"

    freezer.move_to(_local(10, 0, ))
    async_fire_time_changed(hass, _local(10, 0))
    await hass.async_block_till_done()
    assert hass.states.get("light.prime_eclairage").state == "on"
    engine = entry.runtime_data.modules["rooms"].engines[prime.id]
    assert "planning" in engine.reason and engine.snapshot()["presence_source"] == "planning"

    freezer.move_to(_local(12, 1))
    async_fire_time_changed(hass, _local(12, 1))
    await hass.async_block_till_done()
    assert hass.states.get("light.prime_eclairage").state == "off"


async def test_planning_helps_sensor(hass: HomeAssistant, house, entry, hass_ws_client, freezer) -> None:
    async_mock_service(hass, "light", "turn_on")
    async_mock_service(hass, "light", "turn_off")
    client = await hass_ws_client(hass)
    freezer.move_to(_local(10, 30))
    hass.states.async_set("binary_sensor.prime_radar", "on", {"device_class": "occupancy"})
    prime, ids = await _setup(hass, house, client)
    await _ws(client, action="set_bedroom", area_id=prime.id, bedroom=True)
    await _ws(client, action="set_prefs", area_id=prime.id, changes={"absence_delay_s": 60, "schedule_absence_factor": 3})
    engine = entry.runtime_data.modules["rooms"].engines[prime.id]

    # Not saved yet: the schedule does not interfere
    hass.states.async_set("binary_sensor.prime_radar", "off")
    await hass.async_block_till_done()
    assert engine.absence_delay() == 60

    await _ws(client, action="set_schedule", area_id=prime.id, schedule=_schedule([(600, 720)], sleep=[(0, 420), (1380, 1440)]))
    assert engine.absence_delay() == 180  # usual presence: longer delay

    # Sensor unavailable: the schedule takes over
    hass.states.async_set("binary_sensor.prime_radar", "unavailable")
    await hass.async_block_till_done()
    assert engine.presence() is True and engine.source == "secours"

    # Bedroom at night: automatic switch-on in Sommeil
    await _ws(client, action="power", area_id=prime.id, on=False)
    freezer.move_to(_local(23, 30))
    hass.states.async_set("binary_sensor.prime_radar", "off")
    await hass.async_block_till_done()
    hass.states.async_set("binary_sensor.prime_radar", "on")
    await hass.async_block_till_done()
    assert engine.state["on"] and engine.state["profile"] == "sommeil"


async def test_manual_presence_overrides_sensor_and_recent_ambiances(hass: HomeAssistant, house, entry, hass_ws_client) -> None:
    async_mock_service(hass, "light", "turn_on")
    async_mock_service(hass, "light", "turn_off")
    client = await hass_ws_client(hass)
    hass.states.async_set("binary_sensor.prime_radar", "off", {"device_class": "occupancy"})
    prime, _ids = await _setup(hass, house, client)

    data = await _ws(client, action="set_presence", area_id=prime.id, present=True)
    await hass.async_block_till_done()
    room = next(r for r in data["result"]["rooms"] if r["area_id"] == prime.id)
    assert room["manual_presence"] is True
    assert hass.states.get("light.prime_eclairage").state == "on"  # "Je suis là" beats the idle sensor

    data = await _ws(client, action="set_presence", area_id=prime.id, present=None)
    room = next(r for r in data["result"]["rooms"] if r["area_id"] == prime.id)
    assert room["manual_presence"] is None and room["engine"]["presence_source"] == "capteur"

    for amb in ("spatial", "blanc", "spatial", "miami"):
        data = await _ws(client, action="room_control", area_id=prime.id, ambiance=amb)
    room = next(r for r in data["result"]["rooms"] if r["area_id"] == prime.id)
    assert room["recent_ambiances"] == ["miami", "spatial", "blanc"]


async def test_natural_bedtime_and_simulated_wakeup(hass: HomeAssistant, house, entry, hass_ws_client, freezer) -> None:
    on = async_mock_service(hass, "light", "turn_on")
    off = async_mock_service(hass, "light", "turn_off")
    client = await hass_ws_client(hass)
    hass.states.async_set("binary_sensor.prime_radar", "on", {"device_class": "occupancy"})
    prime, ids = await _setup(hass, house, client)
    await _ws(client, action="set_bedroom", area_id=prime.id, bedroom=True)
    await hass.async_block_till_done()
    assert hass.states.get("switch.prime_sommeil").state == "off"
    hass.states.async_set(ids["bedside"], "on", {"brightness": 200, "color_temp_kelvin": 3200, "supported_color_modes": ["color_temp"]})

    # Natural bedtime: Endormissement, then Sommeil and everything off.
    data = await _ws(client, action="sleep", area_id=prime.id, on=True)
    room = next(r for r in data["result"]["rooms"] if r["area_id"] == prime.id)
    assert room["engine"]["phase"] == "endormissement"
    assert hass.states.get("switch.prime_sommeil").state == "on"
    freezer.tick(timedelta(minutes=5))
    async_fire_time_changed(hass)
    await hass.async_block_till_done()
    mid = [c for c in on if c.data["entity_id"] == ids["bedside"]][-1].data
    assert 0 < mid["brightness"] < 200 and mid["color_temp_kelvin"] < 3200
    freezer.tick(timedelta(minutes=6))
    async_fire_time_changed(hass)
    await hass.async_block_till_done()
    assert hass.states.get("light.prime_eclairage").state == "off"
    assert hass.states.get("switch.prime_sommeil").attributes["etat"] == "sommeil"
    assert off
    # Sommeil: presence never switches on.
    hass.states.async_set("binary_sensor.prime_radar", "off")
    hass.states.async_set("binary_sensor.prime_radar", "on")
    await hass.async_block_till_done()
    assert hass.states.get("light.prime_eclairage").state == "off"

    # Wake-up 07:00 / 20 min, played with the natural light's simulated clock.
    client = await hass_ws_client(hass)  # the clock moved: a fresh connection
    await _ws(client, action="set_prefs", area_id=prime.id, changes={"wakeup_enabled": True, "wakeup_time": "07:00", "wakeup_duration_min": 20})
    hass.states.async_set(ids["bedside"], "off", {"supported_color_modes": ["color_temp"]})
    count = len(on)
    await client.send_json_auto_id({"type": "avantium/module/update", "module": "natural_light", "changes": {"simulated_minute": 6 * 60 + 50}})
    await client.receive_json()
    await hass.async_block_till_done()
    assert hass.states.get("switch.prime_sommeil").attributes["etat"] == "reveil"
    assert len(on) > count and on[-1].data["color_temp_kelvin"] <= 3000  # warm first light

    # Back before 06:40: asleep again (the wake-up can be replayed).
    await client.send_json_auto_id({"type": "avantium/module/update", "module": "natural_light", "changes": {"simulated_minute": 6 * 60 + 30}})
    await client.receive_json()
    await hass.async_block_till_done()
    assert hass.states.get("switch.prime_sommeil").attributes["etat"] == "sommeil"

    # 07:00 reached: out of Sommeil, lights on in Naturel.
    for minute in (6 * 60 + 45, 7 * 60 + 1):
        await client.send_json_auto_id({"type": "avantium/module/update", "module": "natural_light", "changes": {"simulated_minute": minute}})
        await client.receive_json()
        await hass.async_block_till_done()
    assert hass.states.get("switch.prime_sommeil").state == "off"
    light = hass.states.get("light.prime_eclairage")
    assert light.state == "on" and light.attributes["etat"] == "standard"


async def test_off_lamp_gets_colour_before_brightness(hass: HomeAssistant, house, entry, hass_ws_client) -> None:
    on = async_mock_service(hass, "light", "turn_on")
    async_mock_service(hass, "light", "turn_off")
    client = await hass_ws_client(hass)
    hass.states.async_set("binary_sensor.prime_radar", "off", {"device_class": "occupancy"})
    prime, ids = await _setup(hass, house, client)
    bedside = hass.states.get(ids["bedside"])
    hass.states.async_set(ids["bedside"], "off", dict(bedside.attributes))
    on.clear()

    hass.states.async_set("binary_sensor.prime_radar", "on")
    await hass.async_block_till_done()
    first = [c.data for c in on if c.data["entity_id"] == ids["bedside"]]
    assert first[0]["brightness"] == 1 and first[0]["color_temp_kelvin"]
    assert len(first) == 1  # the real level waits for the colour to settle

    async_fire_time_changed(hass, dt_util.utcnow() + timedelta(seconds=1))
    await hass.async_block_till_done()
    calls = [c.data for c in on if c.data["entity_id"] == ids["bedside"]]
    assert len(calls) == 2
    assert calls[1]["brightness"] > 1 and calls[1]["transition"] == 1
    assert calls[1]["color_temp_kelvin"] == first[0]["color_temp_kelvin"]

    # Lit again with the same colour it last had: no need for the colour-first step.
    await _ws(client, action="set_prefs", area_id=prime.id, changes={"absence_delay_s": 0})
    hass.states.async_set("binary_sensor.prime_radar", "off")
    await hass.async_block_till_done()
    async_fire_time_changed(hass, dt_util.utcnow() + timedelta(seconds=2))
    await hass.async_block_till_done()
    assert hass.states.get("light.prime_eclairage").state == "off"
    hass.states.async_set(ids["bedside"], "off", dict(bedside.attributes))
    on.clear()
    hass.states.async_set("binary_sensor.prime_radar", "on")
    await hass.async_block_till_done()
    async_fire_time_changed(hass, dt_util.utcnow() + timedelta(seconds=5))
    await hass.async_block_till_done()
    calls = [c.data for c in on if c.data["entity_id"] == ids["bedside"]]
    assert len(calls) == 1 and calls[0]["brightness"] > 1, calls


def test_auto_power_calculation() -> None:
    from custom_components.avantium.core.room_light import PREF_DEFAULTS, auto_power, curve_value, validate_prefs

    prefs = dict(PREF_DEFAULTS)
    assert auto_power(prefs, 600, 10) == (None, "last")  # "Dernière valeur" first
    prefs = validate_prefs(prefs, {"auto_power_order": ["lux", "time", "last"],
                                   "auto_power_time_curve": [[1320, 40], [600, 80]],
                                   "auto_power_lux_curve": [[0, 100], [200, 20]]})
    assert prefs["auto_power_time_curve"] == [[600, 80], [1320, 40]]  # sorted
    assert auto_power(prefs, 600, 50) == (80, "lux")
    assert auto_power(prefs, 960, None) == (60, "time")  # no lux reading: next priority
    assert auto_power(prefs, 960, 900) == (20, "lux")  # flat beyond the last point
    # Around midnight: from 22:00 (40 %) back to 10:00 (80 %).
    assert curve_value([[600, 80], [1320, 40]], 0, wrap=1440) == 40 + 40 * 120 / 720
    prefs = validate_prefs(prefs, {"auto_power_order": ["time", "last", "lux"]})
    assert auto_power(prefs, None, 10) == (None, "last")
    assert validate_prefs(prefs, {"auto_power_order": ["lux", "time"]})["auto_power_order"] == ["lux", "time", "last", "both"]
    for bad in ({"auto_power_order": ["lux", "lux"]}, {"auto_power_order": ["soleil"]}, {"auto_power_lux_curve": [[0, 50]]},
                {"auto_power_time_curve": [[0, 50], [0, 60]]}, {"auto_power_lux_curve": [[0, 0], [10, 50]]}):
        try:
            validate_prefs(prefs, bad)
            raise AssertionError(f"accepted {bad}")
        except ValueError:
            pass


def test_auto_power_hour_times_brightness() -> None:
    from custom_components.avantium.core.room_light import PREF_DEFAULTS, auto_power, source_power, validate_prefs

    prefs = validate_prefs(dict(PREF_DEFAULTS), {"auto_power_order": ["both", "time", "last", "lux"],
                                                 "auto_power_time_curve": [[0, 60], [1439, 60]],
                                                 "auto_power_lux_curve": [[0, 100], [200, 0 + 20]]})
    assert auto_power(prefs, 1260, 100) == (36, "both")  # 60 % × 60 %
    assert auto_power(prefs, 1260, None) == (60, "time")  # no lux reading: next priority
    # The brightness share only rises, by 5 points or more.
    assert source_power(prefs, "both", 1260, 150, 60) == (36, 60)  # brighter: kept
    assert source_power(prefs, "both", 1260, 90, 60) == (36, 60)  # +4 points: kept
    assert source_power(prefs, "both", 1260, 50, 60) == (48, 80)  # darker: rises
    assert source_power(prefs, "lux", 1260, 0, 60) == (100, 100)


async def test_power_follows_while_lit(hass: HomeAssistant, house, entry, hass_ws_client, freezer) -> None:
    async_mock_service(hass, "light", "turn_on")
    async_mock_service(hass, "light", "turn_off")
    client = await hass_ws_client(hass)
    hass.states.async_set("binary_sensor.prime_radar", "off", {"device_class": "occupancy"})
    prime, ids = await _setup(hass, house, client)
    ent = er.async_get(hass).async_get_or_create("sensor", "demo", "prime_lux", suggested_object_id="prime_lux",
                                                 original_device_class="illuminance")
    er.async_get(hass).async_update_entity(ent.entity_id, area_id=prime.id)
    hass.states.async_set(ent.entity_id, "40", {"device_class": "illuminance"})
    await _ws(client, action="apply_labels", assignments=[{"entity_id": ent.entity_id, "role": "illuminance"}])
    await _ws(client, action="set_prefs", area_id=prime.id, changes={
        "auto_power_order": ["lux", "time", "last", "both"], "auto_power_lux_curve": [[0, 100], [200, 20]],
        "absence_delay_s": 0, "auto_power_follow": True})
    await hass.async_block_till_done()
    hass.states.async_set("binary_sensor.prime_radar", "on")
    await hass.async_block_till_done()
    bright = lambda: hass.states.get("light.prime_eclairage").attributes["brightness"]  # noqa: E731
    assert bright() == round(84 * 255 / 100)  # 40 lx → 84 %

    async def minute_later() -> None:
        freezer.tick(60)
        async_fire_time_changed(hass)
        await hass.async_block_till_done()

    hass.states.async_set(ent.entity_id, "150")  # the lamp lights the sensor: no going down
    await minute_later()
    assert bright() == round(84 * 255 / 100)
    hass.states.async_set(ent.entity_id, "0")  # night falls: up
    await minute_later()
    assert bright() == 255
    # « Auto variateur »: off after a hand on the dimmer, on again = computed at once.
    client = await hass_ws_client(hass)
    await _ws(client, action="dimmer", area_id=prime.id, level=20)
    await hass.async_block_till_done()
    assert hass.states.get("switch.prime_auto_variateur").state == "off"
    await hass.services.async_call("switch", "turn_on", {"entity_id": "switch.prime_auto_variateur"}, blocking=True)
    await hass.async_block_till_done()
    assert bright() == 255 and hass.states.get("switch.prime_auto_variateur").state == "on"
    await _ws(client, action="auto_power", area_id=prime.id, on=False)
    await hass.async_block_till_done()
    assert bright() == 255 and hass.states.get("switch.prime_auto_variateur").state == "off"
    # Turned off by hand (the pill): it stays by hand for the next switch-ons.
    await _ws(client, action="dimmer", area_id=prime.id, level=40)
    await _ws(client, action="auto_power", area_id=prime.id, on=False)
    await _ws(client, action="power", area_id=prime.id, on=False)
    hass.states.async_set("binary_sensor.prime_radar", "off")
    await hass.async_block_till_done()
    hass.states.async_set("binary_sensor.prime_radar", "on")
    await hass.async_block_till_done()
    assert bright() == round(40 * 255 / 100)
    assert hass.states.get("switch.prime_auto_variateur").state == "off"
    # Every automation back on at once: the power is computed again.
    await _ws(client, action="automations", area_id=prime.id, on=True)
    await hass.async_block_till_done()
    assert bright() == 255 and hass.states.get("switch.prime_auto_variateur").state == "on"
    # Re-evaluate: the dimmer value is forgotten, the automatic power comes back.
    client = await hass_ws_client(hass)
    await _ws(client, action="dimmer", area_id=prime.id, level=30)
    await hass.async_block_till_done()
    assert bright() == round(30 * 255 / 100)
    await hass.services.async_call("button", "press", {"entity_id": "button.prime_reevaluer"}, blocking=True)
    await hass.async_block_till_done()
    assert bright() == 255  # 0 lx → 100 %
    hass.states.async_set(ent.entity_id, "500")  # bright: re-evaluating turns it off
    await hass.async_block_till_done()
    await _ws(client, action="reevaluate")
    await hass.async_block_till_done()
    assert hass.states.get("light.prime_eclairage").state == "off"
    hass.states.async_set(ent.entity_id, "0")
    await _ws(client, action="reevaluate", area_id=prime.id)
    await hass.async_block_till_done()
    assert bright() == 255
    # The dimmer stops the adjustment until the room goes off.
    client = await hass_ws_client(hass)  # fresh socket after moving the clock
    await _ws(client, action="dimmer", area_id=prime.id, level=50)
    await hass.async_block_till_done()
    await minute_later()
    assert bright() == round(50 * 255 / 100)


async def test_presence_switch_on_uses_auto_power(hass: HomeAssistant, house, entry, hass_ws_client) -> None:
    async_mock_service(hass, "light", "turn_on")
    async_mock_service(hass, "light", "turn_off")
    client = await hass_ws_client(hass)
    hass.states.async_set("binary_sensor.prime_radar", "off", {"device_class": "occupancy"})
    prime, ids = await _setup(hass, house, client)
    ent = er.async_get(hass).async_get_or_create("sensor", "demo", "prime_lux", suggested_object_id="prime_lux",
                                                 original_device_class="illuminance")
    er.async_get(hass).async_update_entity(ent.entity_id, area_id=prime.id)
    hass.states.async_set(ent.entity_id, "40", {"device_class": "illuminance"})
    await _ws(client, action="apply_labels", assignments=[{"entity_id": ent.entity_id, "role": "illuminance"}])
    await _ws(client, action="set_prefs", area_id=prime.id, changes={
        "auto_power_order": ["lux", "time", "last"], "auto_power_lux_curve": [[0, 100], [200, 20]], "absence_delay_s": 0})
    await hass.async_block_till_done()

    hass.states.async_set("binary_sensor.prime_radar", "on")
    await hass.async_block_till_done()
    light = hass.states.get("light.prime_eclairage")
    assert light.state == "on" and light.attributes["brightness"] == round(84 * 255 / 100)  # 40 lx → 84 %

    # The dimmer wins until the room goes off.
    await _ws(client, action="dimmer", area_id=prime.id, level=50)
    await hass.async_block_till_done()
    assert hass.states.get("light.prime_eclairage").attributes["brightness"] == round(50 * 255 / 100)


async def test_simulated_hour_is_followed_quickly_and_paced(hass: HomeAssistant, house, entry, hass_ws_client, freezer) -> None:
    """Dragging the simulated hour must not flood a Zigbee bulb with 30 s fades."""
    on = async_mock_service(hass, "light", "turn_on")
    client = await hass_ws_client(hass)
    prime, ids = await _setup(hass, house, client)
    await _ws(client, action="power", area_id=prime.id, on=True)
    hass.states.async_set(ids["bedside"], "on", {"supported_color_modes": ["color_temp"],
                                                 "min_color_temp_kelvin": 1851, "max_color_temp_kelvin": 6500})
    await hass.async_block_till_done()
    freezer.tick(5)
    async_fire_time_changed(hass)
    await hass.async_block_till_done()
    before = len(on)
    for minute in range(9 * 60, 13 * 60, 20):
        await _ws_nl(client, {"simulated_minute": minute})
    await hass.async_block_till_done()
    sent = [c.data for c in on[before:] if c.data.get("entity_id") == ids["bedside"]]
    assert sent and len(sent) <= 2  # the rest is coalesced
    assert all(d["transition"] == 1 for d in sent)
    freezer.tick(2)
    async_fire_time_changed(hass)
    await hass.async_block_till_done()
    sent = [c.data for c in on[before:] if c.data.get("entity_id") == ids["bedside"]]
    last = sent[-1]["color_temp_kelvin"]
    # Same hour again: the lamp already has this temperature, nothing is sent.
    count = len(on)
    await _ws_nl(client, {"simulated_minute": 13 * 60 - 20})
    freezer.tick(2)
    async_fire_time_changed(hass)
    await hass.async_block_till_done()
    again = [c.data for c in on[count:] if c.data.get("entity_id") == ids["bedside"]
             and c.data.get("color_temp_kelvin") != last]
    assert not again
    # A level left halfway by the bulb is put back with the next update.
    brightness = sent[-1]["brightness"]
    hass.states.async_set(ids["bedside"], "on", {"supported_color_modes": ["color_temp"], "brightness": brightness + 10,
                                                 "min_color_temp_kelvin": 1851, "max_color_temp_kelvin": 6500})
    count = len(on)
    await _ws_nl(client, {"simulated_minute": 13 * 60 - 20})
    freezer.tick(2)
    async_fire_time_changed(hass)
    await hass.async_block_till_done()
    fixed = [c.data for c in on[count:] if c.data.get("entity_id") == ids["bedside"]]
    assert fixed and fixed[-1]["brightness"] == brightness


async def test_room_white_range_bounds_every_lamp(hass: HomeAssistant, house, entry, hass_ws_client) -> None:
    on = async_mock_service(hass, "light", "turn_on")
    async_mock_service(hass, "light", "turn_off")
    client = await hass_ws_client(hass)
    hass.states.async_set("binary_sensor.prime_radar", "off", {"device_class": "occupancy"})
    prime, ids = await _setup(hass, house, client)
    hass.states.async_set("binary_sensor.prime_radar", "on")
    await hass.async_block_till_done()
    assert hass.states.get("light.prime_eclairage").state == "on"

    on.clear()
    msg = await _ws(client, action="set_prefs", area_id=prime.id, changes={"range_min_k": 3000, "range_max_k": 3000})
    assert msg["success"]
    await hass.async_block_till_done()
    async_fire_time_changed(hass, dt_util.utcnow() + timedelta(seconds=5))  # commands to a lamp are paced
    await hass.async_block_till_done()
    sent = [c.data for c in on if c.data.get("entity_id") == ids["bedside"] and "color_temp_kelvin" in c.data]
    assert sent and sent[-1]["color_temp_kelvin"] == 3000

    # Blanc at 6000 K stays inside the room range too.
    on.clear()
    await _ws(client, action="set_prefs", area_id=prime.id, changes={"white_kelvin": 6000, "range_min_k": 2500, "range_max_k": 4000})
    await hass.async_block_till_done()
    async_fire_time_changed(hass, dt_util.utcnow() + timedelta(seconds=5))  # commands to a lamp are paced
    await hass.async_block_till_done()
    sent = [c.data for c in on if c.data.get("entity_id") == ids["bedside"] and "color_temp_kelvin" in c.data]
    assert sent and all(2500 <= d["color_temp_kelvin"] <= 4000 for d in sent)

    # The snapshot gives the range every lamp shares (the bedside: 2200–6500 K).
    room = next(r for r in msg["result"]["rooms"] if r["area_id"] == prime.id)
    assert room["white_common"] == [2200, 6500]

    # A minimum above the maximum is refused.
    msg = await _ws(client, action="set_prefs", area_id=prime.id, changes={"range_min_k": 5000, "range_max_k": 4000})
    assert not msg["success"]


async def test_lamp_back_gets_room_light(hass: HomeAssistant, house, entry, hass_ws_client) -> None:
    on = async_mock_service(hass, "light", "turn_on")
    async_mock_service(hass, "light", "turn_off")
    client = await hass_ws_client(hass)
    prime, ids = await _setup(hass, house, client)
    await _ws(client, action="power", area_id=prime.id, on=True)
    await hass.async_block_till_done()
    hass.states.async_set(ids["bedside"], "unavailable")
    await hass.async_block_till_done()
    before = len(on)
    hass.states.async_set(ids["bedside"], "on", {"supported_color_modes": ["color_temp"]})
    await hass.async_block_till_done()
    async_fire_time_changed(hass, dt_util.utcnow() + timedelta(seconds=5))  # paced commands
    await hass.async_block_till_done()
    assert any(c.data["entity_id"] == ids["bedside"] for c in on[before:])
    # A plain change of the lamp sends nothing
    before = len(on)
    hass.states.async_set(ids["bedside"], "on", {"supported_color_modes": ["color_temp"], "brightness": 10})
    await hass.async_block_till_done()
    assert len(on) == before


async def test_lamp_back_on_in_dark_room_is_switched_off(hass: HomeAssistant, house, entry, hass_ws_client) -> None:
    """A bulb that lights up by itself after a power cut goes off when the room is off."""
    async_mock_service(hass, "light", "turn_on")
    off = async_mock_service(hass, "light", "turn_off")
    client = await hass_ws_client(hass)
    prime, ids = await _setup(hass, house, client)
    await _ws(client, action="power", area_id=prime.id, on=False)
    await hass.async_block_till_done()
    hass.states.async_set(ids["bedside"], "unavailable")
    await hass.async_block_till_done()
    before = len(off)
    hass.states.async_set(ids["bedside"], "on", {"supported_color_modes": ["color_temp"], "brightness": 98})
    await hass.async_block_till_done()
    async_fire_time_changed(hass, dt_util.utcnow() + timedelta(seconds=5))
    await hass.async_block_till_done()
    assert any(ids["bedside"] in c.data["entity_id"] for c in off[before:])
    # Back but already off: nothing to send
    hass.states.async_set(ids["bedside"], "unavailable")
    await hass.async_block_till_done()
    before = len(off)
    hass.states.async_set(ids["bedside"], "off", {"supported_color_modes": ["color_temp"]})
    await hass.async_block_till_done()
    assert len(off) == before


async def test_try_draft_ambiance_then_back(hass: HomeAssistant, house, entry, hass_ws_client, freezer) -> None:
    """Editor « Essayer » : a draft ambiance lights the (dark) room 2 min, then goes back."""
    on = async_mock_service(hass, "light", "turn_on")
    off = async_mock_service(hass, "light", "turn_off")
    client = await hass_ws_client(hass)
    prime, _hub, ids = house
    hass.states.async_set(ids["lamp"], "off", {"supported_color_modes": ["xy"]})
    await _ws(client, action="manage_area", area_id=prime.id, managed=True)
    await _ws(client, action="apply_labels", assignments=[{"entity_id": ids["lamp"], "role": "ambient"}])
    await hass.async_block_till_done()
    draft = {"name": "Brouillon", "color": "#ff0000", "icon": "mdi:star",
             "rgb": {"colors": ["#ff0000", "#00ff00"], "animate": False, "period_s": 60}}
    await client.send_json_auto_id({"type": "avantium/module/update", "module": "themes",
                                    "changes": {"action": "try_theme", "area_id": prime.id, "theme": draft}})
    msg = await client.receive_json()
    assert msg["success"], msg
    await hass.async_block_till_done()
    assert any(c.data["entity_id"] == ids["lamp"] and c.data.get("rgb_color") == [255, 0, 0] for c in on)
    # Not saved, room still off
    assert "brouillon" not in [t["id"] for t in msg["result"]["themes"]]
    await client.send_json_auto_id({"type": "avantium/module/get", "module": "rooms"})
    rooms = (await client.receive_json())["result"]
    room = next(r for r in rooms["rooms"] if r["area_id"] == prime.id)
    assert room["engine"]["trial"]["name"] == "Brouillon" and room["engine"]["on"] is False
    before = len(off)
    freezer.tick(timedelta(seconds=121))
    async_fire_time_changed(hass)
    await hass.async_block_till_done()
    assert any(ids["lamp"] in c.data["entity_id"] for c in off[before:])
    await client.send_json_auto_id({"type": "avantium/module/get", "module": "rooms"})
    rooms = (await client.receive_json())["result"]
    assert next(r for r in rooms["rooms"] if r["area_id"] == prime.id)["engine"]["trial"] is None


async def test_theme_trial_switched_off(hass: HomeAssistant, house, entry, hass_ws_client) -> None:
    """« Essayer » switched off: the trial ends at once, the dark room goes dark again."""
    async_mock_service(hass, "light", "turn_on")
    off = async_mock_service(hass, "light", "turn_off")
    client = await hass_ws_client(hass)
    prime, _hub, ids = house
    hass.states.async_set(ids["lamp"], "off", {"supported_color_modes": ["xy"]})
    await _ws(client, action="manage_area", area_id=prime.id, managed=True)
    await _ws(client, action="apply_labels", assignments=[{"entity_id": ids["lamp"], "role": "ambient"}])
    await hass.async_block_till_done()
    draft = {"name": "Brouillon", "color": "#ff0000", "icon": "mdi:star",
             "rgb": {"colors": ["#ff0000"], "animate": False, "period_s": 60}}
    for changes in ({"action": "try_theme", "area_id": prime.id, "theme": draft},
                    {"action": "end_trial", "area_id": prime.id}):
        if changes["action"] == "end_trial":
            before = len(off)
        await client.send_json_auto_id({"type": "avantium/module/update", "module": "themes", "changes": changes})
        msg = await client.receive_json()
        assert msg["success"], msg
        await hass.async_block_till_done()
    assert any(ids["lamp"] in c.data["entity_id"] for c in off[before:])
    await client.send_json_auto_id({"type": "avantium/module/get", "module": "rooms"})
    rooms = (await client.receive_json())["result"]
    assert next(r for r in rooms["rooms"] if r["area_id"] == prime.id)["engine"]["trial"] is None


async def test_theme_effect_never_twice_in_a_row(hass: HomeAssistant, house, entry, hass_ws_client, freezer) -> None:
    """Choosing the same ambiance again draws a new effect for each lamp when it can."""
    on = async_mock_service(hass, "light", "turn_on")
    async_mock_service(hass, "light", "turn_off")
    client = await hass_ws_client(hass)
    prime, _hub, ids = house
    cfg = er.async_get(hass).async_get(ids["bedside"]).config_entry_id
    device = dr.async_get(hass).async_get_or_create(
        config_entry_id=cfg, identifiers={("demo", "table")}, manufacturer="Govee", model="H6022"
    )
    table = er.async_get(hass).async_get_or_create("light", "demo", "table", device_id=device.id,
                                                   suggested_object_id="table", original_name="Table")
    er.async_get(hass).async_update_entity(table.entity_id, area_id=prime.id)
    hass.states.async_set(table.entity_id, "off", {"supported_color_modes": ["hs"], "effect_list": ["Venus", "Fire", "Milky\xa0Way"]})
    await _ws(client, action="manage_area", area_id=prime.id, managed=True)
    await _ws(client, action="apply_labels", assignments=[{"entity_id": table.entity_id, "role": "ambient"}])
    await _ws(client, action="room_control", area_id=prime.id, ambiance="spatial")
    await _ws(client, action="power", area_id=prime.id, on=True)
    effects = []
    for _ in range(8):
        freezer.tick(timedelta(seconds=2))
        async_fire_time_changed(hass)
        await hass.async_block_till_done()
        effects.append([c.data["effect"] for c in on if c.data["entity_id"] == table.entity_id and "effect" in c.data][-1])
        await _ws(client, action="room_control", area_id=prime.id, ambiance="spatial")
    assert all(a != b for a, b in zip(effects, effects[1:])), effects


async def test_dimmer_keeps_the_scene(hass: HomeAssistant, house, entry, hass_ws_client, freezer) -> None:
    """A new level is no reason to change the scene: only the brightness moves."""
    on = async_mock_service(hass, "light", "turn_on")
    async_mock_service(hass, "light", "turn_off")
    client = await hass_ws_client(hass)
    prime, _hub, ids = house
    cfg = er.async_get(hass).async_get(ids["bedside"]).config_entry_id
    device = dr.async_get(hass).async_get_or_create(
        config_entry_id=cfg, identifiers={("demo", "table")}, manufacturer="Govee", model="H6022"
    )
    table = er.async_get(hass).async_get_or_create("light", "demo", "table", device_id=device.id,
                                                   suggested_object_id="table", original_name="Table")
    er.async_get(hass).async_update_entity(table.entity_id, area_id=prime.id)
    attrs = {"supported_color_modes": ["hs"], "effect_list": ["Venus", "Fire", "Milky\xa0Way"]}
    hass.states.async_set(table.entity_id, "off", attrs)
    await _ws(client, action="manage_area", area_id=prime.id, managed=True)
    await _ws(client, action="apply_labels", assignments=[{"entity_id": table.entity_id, "role": "ambient"}])
    await _ws(client, action="room_control", area_id=prime.id, ambiance="spatial")
    await _ws(client, action="power", area_id=prime.id, on=True)
    freezer.tick(timedelta(seconds=2))
    async_fire_time_changed(hass)
    await hass.async_block_till_done()
    first = [c.data["effect"] for c in on if c.data["entity_id"] == table.entity_id and "effect" in c.data][-1]
    hass.states.async_set(table.entity_id, "on", {**attrs, "effect": first})
    before = len(on)
    for level in (30, 70, 45):
        await _ws(client, action="dimmer", area_id=prime.id, level=level)
        freezer.tick(timedelta(seconds=2))
        async_fire_time_changed(hass)
        await hass.async_block_till_done()
    calls = [c.data for c in on[before:] if c.data["entity_id"] == table.entity_id]
    assert calls and all("effect" not in c for c in calls), calls
    # Off and on again: the same scene comes back.
    await _ws(client, action="power", area_id=prime.id, on=False)
    hass.states.async_set(table.entity_id, "off", attrs)
    await _ws(client, action="power", area_id=prime.id, on=True)
    freezer.tick(timedelta(seconds=2))
    async_fire_time_changed(hass)
    await hass.async_block_till_done()
    assert [c.data["effect"] for c in on if c.data["entity_id"] == table.entity_id and "effect" in c.data][-1] == first
    hass.states.async_set(table.entity_id, "on", {**attrs, "effect": first})
    # Choosing the ambiance again still draws a new scene.
    await _ws(client, action="room_control", area_id=prime.id, ambiance="spatial")
    freezer.tick(timedelta(seconds=2))
    async_fire_time_changed(hass)
    await hass.async_block_till_done()
    assert [c.data["effect"] for c in on if c.data["entity_id"] == table.entity_id and "effect" in c.data][-1] != first


async def test_lamps_with_the_same_scene_play_together(hass: HomeAssistant, house, entry, hass_ws_client, freezer) -> None:
    """Two Govee lamps with Night and Mysterious always play the same one, draw and rotation."""
    on = async_mock_service(hass, "light", "turn_on")
    async_mock_service(hass, "light", "turn_off")
    client = await hass_ws_client(hass)
    prime, _hub, ids = house
    cfg = er.async_get(hass).async_get(ids["bedside"]).config_entry_id
    lamps = []
    for key, model in (("table", "H6022"), ("plafond", "H1270")):
        device = dr.async_get(hass).async_get_or_create(
            config_entry_id=cfg, identifiers={("demo", key)}, manufacturer="Govee", model=model
        )
        entity = er.async_get(hass).async_get_or_create("light", "demo", key, device_id=device.id,
                                                        suggested_object_id=key, original_name=key)
        er.async_get(hass).async_update_entity(entity.entity_id, area_id=prime.id)
        hass.states.async_set(entity.entity_id, "off", {"supported_color_modes": ["hs"], "effect_list": ["Night", "Mysterious", "Fire"]})
        lamps.append(entity.entity_id)
    await _ws(client, action="manage_area", area_id=prime.id, managed=True)
    await _ws(client, action="apply_labels", assignments=[{"entity_id": e, "role": "ambient"} for e in lamps])
    await _ws(client, action="room_control", area_id=prime.id, ambiance="cinema")
    await _ws(client, action="power", area_id=prime.id, on=True)

    def last() -> list[str]:
        return [[c.data["effect"] for c in on if c.data["entity_id"] == e and "effect" in c.data][-1] for e in lamps]

    seen = []
    for _ in range(6):
        freezer.tick(timedelta(seconds=2))
        async_fire_time_changed(hass)
        await hass.async_block_till_done()
        a, b = last()
        assert a == b, (a, b)
        seen.append(a)
        await _ws(client, action="room_control", area_id=prime.id, ambiance="cinema")
    assert all(x != y for x, y in zip(seen, seen[1:])), seen
    # Rotation (60 min in Cinéma): still together, and a new scene.
    before = last()[0]
    freezer.tick(timedelta(minutes=61))
    async_fire_time_changed(hass)
    await hass.async_block_till_done()
    a, b = last()
    assert a == b != before, (a, b, before)


async def test_switch_off_never_followed_by_a_turn_on(hass: HomeAssistant, house, entry, hass_ws_client) -> None:
    """Plafonnier Lab (Seb, 17/12): switched off from the card, it lit up again.
    A turn_on still held back by the pacing, or still on its way to a slow cloud
    lamp, must never reach the lamp after the turn_off."""
    import asyncio

    calls: list[str] = []
    gate = asyncio.Event()

    async def slow_on(call) -> None:  # a Govee cloud lamp: seconds to answer
        await gate.wait()
        calls.append("on")

    async def off(call) -> None:
        calls.append("off")

    hass.services.async_register("light", "turn_on", slow_on)
    hass.services.async_register("light", "turn_off", off)
    client = await hass_ws_client(hass)
    hass.states.async_set("binary_sensor.prime_radar", "off", {"device_class": "occupancy"})
    prime, ids = await _setup(hass, house, client)
    await _ws(client, action="set_prefs", area_id=prime.id, changes={"absence_delay_s": 0})
    await _ws(client, action="power", area_id=prime.id, on=True)
    # Two dimmer moves in a row: the second one waits for the pacing gap.
    await _ws(client, action="dimmer", area_id=prime.id, level=40)
    await _ws(client, action="dimmer", area_id=prime.id, level=60)
    await _ws(client, action="power", area_id=prime.id, on=False)
    await hass.async_block_till_done(wait_background_tasks=False)
    assert "off" not in calls  # the turn_off waits for the turn_on still on its way
    gate.set()
    async_fire_time_changed(hass, dt_util.utcnow() + timedelta(seconds=5))
    await hass.async_block_till_done(wait_background_tasks=True)
    assert calls and calls[-1] == "off", calls
    assert hass.states.get("light.prime_eclairage").state == "off"


async def test_late_turn_on_switched_off_again(hass: HomeAssistant, house, entry, hass_ws_client) -> None:
    """Govee Cloud (Lab, 17/12 trace): the lamp reported our earlier turn_on after
    the room went off. It is switched off once more, and only once."""
    from homeassistant.core import Context

    async_mock_service(hass, "light", "turn_on")
    off = async_mock_service(hass, "light", "turn_off")
    client = await hass_ws_client(hass)
    hass.states.async_set("binary_sensor.prime_radar", "off", {"device_class": "occupancy"})
    prime, ids = await _setup(hass, house, client)
    engine = entry.runtime_data.modules["rooms"].engines[prime.id]
    await _ws(client, action="power", area_id=prime.id, on=True)
    await hass.async_block_till_done()
    ours = Context(id=engine._on_contexts[-1])
    await _ws(client, action="power", area_id=prime.id, on=False)
    await hass.async_block_till_done()
    sent = len(off)
    hass.states.async_set(ids["bedside"], "off")
    await hass.async_block_till_done()
    # A lamp lit by someone else is left alone.
    hass.states.async_set(ids["bedside"], "on", context=Context())
    await hass.async_block_till_done()
    assert len(off) == sent
    hass.states.async_set(ids["bedside"], "off")
    hass.states.async_set(ids["bedside"], "on", context=ours)  # our turn_on, late
    await hass.async_block_till_done()
    async_fire_time_changed(hass, dt_util.utcnow() + timedelta(seconds=1))  # pacing gap
    await hass.async_block_till_done()
    assert len(off) == sent + 1 and off[-1].data["entity_id"] == ids["bedside"]
    hass.states.async_set(ids["bedside"], "off")
    hass.states.async_set(ids["bedside"], "on", context=ours)  # only once
    await hass.async_block_till_done()
    async_fire_time_changed(hass, dt_util.utcnow() + timedelta(seconds=2))
    await hass.async_block_till_done()
    assert len(off) == sent + 1
