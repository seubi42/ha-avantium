"""Rooms module in a real (test) Home Assistant: registries and labels."""

from __future__ import annotations

import pytest
from homeassistant.core import HomeAssistant
from homeassistant.helpers import area_registry as ar, entity_registry as er, label_registry as lr
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.avantium.const import DOMAIN

from .test_integration import entry  # noqa: F401  (fixture)


@pytest.fixture
async def house(hass: HomeAssistant):
    """Area PRIME with a bedside lamp, a lamp, a radar, a shutter; HUB with a ceiling light."""
    area_reg = ar.async_get(hass)
    ent_reg = er.async_get(hass)
    prime = area_reg.async_create("PRIME")
    hub = area_reg.async_create("HUB")
    cfg = MockConfigEntry(domain="demo")
    cfg.add_to_hass(hass)

    def add(domain, uid, name, area, state="on", device_class=None, **attrs):
        entry = ent_reg.async_get_or_create(
            domain, "demo", uid, config_entry=cfg, suggested_object_id=uid,
            original_device_class=device_class, original_name=name,
        )
        ent_reg.async_update_entity(entry.entity_id, area_id=area.id)
        hass.states.async_set(entry.entity_id, state, {"friendly_name": name, **attrs})
        return entry.entity_id

    ids = {
        "bedside": add("light", "prime_chevet", "Chevet", prime, supported_color_modes=["color_temp"],
                       min_color_temp_kelvin=2200, max_color_temp_kelvin=6500),
        "lamp": add("light", "prime_lampe", "Lampe", prime, supported_color_modes=["brightness"]),
        "radar": add("binary_sensor", "prime_radar", "Radar", prime, device_class="occupancy"),
        "cover": add("cover", "prime_volet", "Volet", prime, state="open", supported_features=15),
        "hub": add("light", "hub_plafonnier", "Plafonnier", hub),
    }
    return prime, hub, ids


async def _ws(client, **changes):
    await client.send_json_auto_id({"type": "avantium/module/update", "module": "rooms", "changes": changes})
    return await client.receive_json()


async def test_discovery_snapshot(hass: HomeAssistant, house, entry, hass_ws_client) -> None:
    prime, hub, ids = house
    client = await hass_ws_client(hass)
    await client.send_json_auto_id({"type": "avantium/module/get", "module": "rooms"})
    data = (await client.receive_json())["result"]
    assert data["missing_labels"] == 16
    rooms = {r["name"]: r for r in data["rooms"]}
    assert rooms["PRIME"]["status"] == "candidate" and rooms["HUB"]["status"] == "candidate"
    eq = {e["entity_id"]: e for e in rooms["PRIME"]["equipment"]}
    assert eq[ids["bedside"]]["role"] == "bedside" and eq[ids["bedside"]]["source"] == "proposition"
    assert eq[ids["radar"]]["role"] == "presence"
    # AVANTIUM's own entities never show up
    assert not any(e["entity_id"].startswith("sensor.avantium") for r in data["rooms"] for e in r["equipment"])
    assert hass.states.get("sensor.avantium_pieces_gerees").state == "0"


async def test_assistant_flow(hass: HomeAssistant, house, entry, hass_ws_client) -> None:
    prime, _hub, ids = house
    client = await hass_ws_client(hass)

    msg = await _ws(client, action="create_labels")
    assert msg["success"] and msg["result"]["missing_labels"] == 0
    assert lr.async_get(hass).async_get_label("avantium_piece_geree") is not None

    msg = await _ws(client, action="manage_area", area_id=prime.id, managed=True)
    msg = await _ws(client, action="set_bedroom", area_id=prime.id, bedroom=True)
    room = next(r for r in msg["result"]["rooms"] if r["area_id"] == prime.id)
    assert room["managed"] and room["bedroom"] and room["status"] == "geree"
    assert room["checks"][0]["level"] == "bloquant"
    await hass.async_block_till_done()
    assert hass.states.get("sensor.avantium_pieces_gerees").state == "1"

    # Validation refused while no light is confirmed
    msg = await _ws(client, action="validate_room", area_id=prime.id)
    assert not msg["success"]

    msg = await _ws(client, action="apply_labels", assignments=[
        {"entity_id": ids["bedside"], "role": "bedside"},
        {"entity_id": ids["lamp"], "role": "excluded"},
        {"entity_id": ids["radar"], "role": "presence"},
        {"entity_id": ids["cover"], "role": "cover"},
    ])
    room = next(r for r in msg["result"]["rooms"] if r["area_id"] == prime.id)
    assert room["counts"] == {"light": 1, "presence": 1, "illuminance": 0, "cover": 1, "screen": 0, "command": 0, "security": 0, "alert": 0}
    assert room["pending"] == 0
    assert er.async_get(hass).async_get(ids["lamp"]).labels == {"avantium_exclu"}

    msg = await _ws(client, action="validate_room", area_id=prime.id)
    room = next(r for r in msg["result"]["rooms"] if r["area_id"] == prime.id)
    assert room["validation"] == "validee"

    # Confirming one more equipment later is not a reason to validate again
    msg = await _ws(client, action="apply_labels", assignments=[{"entity_id": ids["lamp"], "role": "ceiling"}])
    room = next(r for r in msg["result"]["rooms"] if r["area_id"] == prime.id)
    assert room["validation"] == "validee"

    # Changing a role afterwards asks for a new validation
    msg = await _ws(client, action="apply_labels", assignments=[{"entity_id": ids["bedside"], "role": "ceiling"}])
    room = next(r for r in msg["result"]["rooms"] if r["area_id"] == prime.id)
    assert room["validation"] == "a_revalider"

    # Role change keeps the user's own labels
    lr.async_get(hass).async_create("Perso")
    er.async_get(hass).async_update_entity(ids["radar"], labels={"perso", "avantium_presence"})
    await _ws(client, action="apply_labels", assignments=[{"entity_id": ids["radar"], "role": None}])
    assert er.async_get(hass).async_get(ids["radar"]).labels == {"perso"}


async def test_spec_label_ids_are_recognised(hass: HomeAssistant, house, entry, hass_ws_client) -> None:
    prime, _hub, ids = house
    label_reg = lr.async_get(hass)
    # Labels made by hand with the specification ids are reused, not duplicated.
    label = label_reg.async_create("avantium_managed")
    assert label.label_id == "avantium_managed"
    client = await hass_ws_client(hass)
    msg = await _ws(client, action="manage_area", area_id=prime.id, managed=True)
    assert ar.async_get(hass).async_get_area(prime.id).labels == {"avantium_managed"}
    assert next(l for l in msg["result"]["labels"] if l["key"] == "managed")["label_id"] == "avantium_managed"


async def test_validation_survives_reload(hass: HomeAssistant, house, entry, hass_ws_client) -> None:
    prime, _hub, ids = house
    client = await hass_ws_client(hass)
    await _ws(client, action="manage_area", area_id=prime.id, managed=True)
    await _ws(client, action="apply_labels", assignments=[{"entity_id": ids["bedside"], "role": "bedside"}])
    await _ws(client, action="validate_room", area_id=prime.id)
    assert await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()
    rooms = hass.config_entries.async_loaded_entries(DOMAIN)[0].runtime_data.modules["rooms"]
    room = next(r for r in rooms.rooms() if r.area.id == prime.id)
    assert rooms.validation(room) == "validee"


async def test_unknown_action(hass: HomeAssistant, entry, hass_ws_client) -> None:
    client = await hass_ws_client(hass)
    msg = await _ws(client, action="nope")
    assert not msg["success"] and msg["error"]["code"] == "invalid"


async def test_prefs_zones_and_dimmer(hass: HomeAssistant, house, entry, hass_ws_client) -> None:
    from pytest_homeassistant_custom_component.common import async_mock_service

    prime, _hub, ids = house
    on_calls = async_mock_service(hass, "light", "turn_on")
    off_calls = async_mock_service(hass, "light", "turn_off")
    client = await hass_ws_client(hass)
    await _ws(client, action="manage_area", area_id=prime.id, managed=True)
    msg = await _ws(client, action="apply_labels", assignments=[
        {"entity_id": ids["bedside"], "role": "bedside"},
        {"entity_id": ids["lamp"], "role": "ceiling"},
    ])
    room = next(r for r in msg["result"]["rooms"] if r["area_id"] == prime.id)
    assert room["prefs"]["neutral_pct"] == 60 and room["prefs"]["wakeup_enabled"] is False
    bedside = next(e for e in room["equipment"] if e["entity_id"] == ids["bedside"])
    assert bedside["zone"]["sommeil"]["ratio"] == 100 and not bedside["zone"]["sommeil"]["custom"]
    assert bedside["zone"]["standard"]["curve"][-1] == 50

    msg = await _ws(client, action="set_prefs", area_id=prime.id, changes={"neutral_pct": 50, "dimmer_temperature": False})
    room = next(r for r in msg["result"]["rooms"] if r["area_id"] == prime.id)
    assert room["prefs"]["neutral_pct"] == 50
    assert not (await _ws(client, action="set_prefs", area_id=prime.id, changes={"neutral_pct": 5}))["success"]

    msg = await _ws(client, action="set_zone", area_id=prime.id, entity_id=ids["bedside"], profile="standard", ratio=40, threshold=10)
    room = next(r for r in msg["result"]["rooms"] if r["area_id"] == prime.id)
    bedside = next(e for e in room["equipment"] if e["entity_id"] == ids["bedside"])
    assert bedside["zone"]["standard"] | {"curve": None} == {"ratio": 40, "threshold": 10, "custom": True, "curve": None}

    # Sleep profile at 20 %: bedside alone (100 % × 15 % × 0.2 = 3 %), ceiling stays off
    await _ws(client, action="dimmer", area_id=prime.id, level=20, profile="sommeil")
    await hass.async_block_till_done()
    assert [c.data["entity_id"] for c in on_calls] == [ids["bedside"]]
    assert on_calls[0].data["brightness"] == round(3 * 255 / 100)
    assert on_calls[0].data["color_temp_kelvin"] == 2200
    assert [c.data["entity_id"] for c in off_calls] == [ids["lamp"]]
    rooms = entry.runtime_data.modules["rooms"]
    assert rooms.prefs(prime.id)["sleep_power"] == 20
    assert rooms.engines[prime.id].snapshot()["kelvin"] == 2200  # Sommeil: the applied temperature

    # Naturel with the dimmer driving the temperature: warmer than the reference at a low level.
    await _ws(client, action="set_prefs", area_id=prime.id, changes={"dimmer_temperature": True})
    await _ws(client, action="dimmer", area_id=prime.id, level=10, profile="standard")
    engine = rooms.engines[prime.id]
    assert engine.snapshot()["kelvin"] < rooms._reference()

    msg = await _ws(client, action="reset_zone", area_id=prime.id, entity_id=ids["bedside"])
    room = next(r for r in msg["result"]["rooms"] if r["area_id"] == prime.id)
    assert next(e for e in room["equipment"] if e["entity_id"] == ids["bedside"])["zone"]["standard"]["ratio"] == 50


async def test_manual_presence(hass: HomeAssistant, house, entry, hass_ws_client) -> None:
    prime, _hub, _ids = house
    client = await hass_ws_client(hass)
    await _ws(client, action="manage_area", area_id=prime.id, managed=True)
    msg = await _ws(client, action="set_presence", area_id=prime.id, present=True)
    assert next(r for r in msg["result"]["rooms"] if r["area_id"] == prime.id)["manual_presence"] is True
    msg = await _ws(client, action="set_presence", area_id=prime.id, present=None)
    assert next(r for r in msg["result"]["rooms"] if r["area_id"] == prime.id)["manual_presence"] is None


async def test_reset_prefs_block(hass: HomeAssistant, house, entry, hass_ws_client) -> None:
    prime, _hub, _ids = house
    client = await hass_ws_client(hass)
    await _ws(client, action="manage_area", area_id=prime.id, managed=True)
    await _ws(client, action="set_prefs", area_id=prime.id, changes={"neutral_pct": 30, "lux_threshold": 200})
    msg = await _ws(client, action="reset_prefs", area_id=prime.id, keys=["neutral_pct", "warm_offset_k"])
    room = next(r for r in msg["result"]["rooms"] if r["area_id"] == prime.id)
    assert room["prefs"]["neutral_pct"] == msg["result"]["pref_defaults"]["neutral_pct"]
    assert room["prefs"]["lux_threshold"] == 200  # other blocks untouched
    msg = await _ws(client, action="reset_prefs", area_id=prime.id, keys=["nope"])
    assert not msg["success"]


async def test_ambiance_order(hass: HomeAssistant, house, entry, hass_ws_client) -> None:
    prime, _hub, _ids = house
    client = await hass_ws_client(hass)
    await _ws(client, action="manage_area", area_id=prime.id, managed=True)
    msg = await _ws(client, action="set_ambiance_order", area_id=prime.id, order=["blanc", "naturel", "blanc"])
    room = next(r for r in msg["result"]["rooms"] if r["area_id"] == prime.id)
    assert room["ambiance_order"] == ["blanc", "naturel"]  # duplicates dropped
    msg = await _ws(client, action="set_ambiance_order", area_id=prime.id, order=[])
    room = next(r for r in msg["result"]["rooms"] if r["area_id"] == prime.id)
    assert room["ambiance_order"] == []
    msg = await _ws(client, action="set_ambiance_order", area_id=prime.id, order="blanc")
    assert not msg["success"]


async def test_ambiance_hidden(hass: HomeAssistant, house, entry, hass_ws_client) -> None:
    prime, _hub, _ids = house
    client = await hass_ws_client(hass)
    await _ws(client, action="manage_area", area_id=prime.id, managed=True)
    msg = await _ws(client, action="set_ambiance_hidden", area_id=prime.id, hidden=["miami", "miami", "blanc"])
    assert msg["success"], msg
    room = next(r for r in msg["result"]["rooms"] if r["area_id"] == prime.id)
    assert room["ambiance_hidden"] == ["miami", "blanc"]
    every = [a["id"] for a in msg["result"]["ambiances"]]
    msg = await _ws(client, action="set_ambiance_hidden", area_id=prime.id, hidden=every)
    assert not msg["success"]  # at least one ambiance stays
    msg = await _ws(client, action="set_ambiance_hidden", area_id=prime.id, hidden=[])
    room = next(r for r in msg["result"]["rooms"] if r["area_id"] == prime.id)
    assert room["ambiance_hidden"] == []


async def test_assign_entity_from_another_room(hass: HomeAssistant, house, entry, hass_ws_client) -> None:
    prime, hub, ids = house
    client = await hass_ws_client(hass)
    await _ws(client, action="manage_area", area_id=prime.id, managed=True)
    # The HUB ceiling light is moved into PRIME and confirmed as a ceiling light.
    msg = await _ws(client, action="assign_entity", entity_id=ids["hub"], area_id=prime.id, role="ceiling")
    assert msg["success"], msg
    assert er.async_get(hass).async_get(ids["hub"]).area_id == prime.id
    room = next(r for r in msg["result"]["rooms"] if r["area_id"] == prime.id)
    eq = next(e for e in room["equipment"] if e["entity_id"] == ids["hub"])
    assert eq["source"] == "etiquette" and eq["role"] == "ceiling"
    # An entity already in the room keeps its area and only gets its role.
    msg = await _ws(client, action="assign_entity", entity_id=ids["cover"], area_id=prime.id, role="cover")
    assert msg["success"], msg
    # A role is required, and unknown rooms are refused.
    msg = await _ws(client, action="assign_entity", entity_id=ids["lamp"], area_id=prime.id, role="")
    assert not msg["success"]
    msg = await _ws(client, action="assign_entity", entity_id=ids["lamp"], area_id="nowhere", role="ambient")
    assert not msg["success"]


async def test_card_appearance(hass: HomeAssistant, house, entry, hass_ws_client) -> None:
    client = await hass_ws_client(hass)
    await client.send_json_auto_id({"type": "avantium/module/get", "module": "rooms"})
    data = (await client.receive_json())["result"]
    assert data["appearance"]["forme"] == "pilule" and data["appearance"]["densite"] == "confort"
    assert all(a.get("palette") for a in data["ambiances"])
    msg = await _ws(client, action="set_appearance", changes={"fond": "verre", "accent": "fixe", "couleur": "#112233"})
    assert msg["success"], msg
    assert msg["result"]["appearance"] == {"forme": "pilule", "fond": "verre", "accent": "fixe", "densite": "confort", "couleur": "#112233", "boutons": "capsule", "volets": "auto"}
    # Unknown keys, values and colours are refused, the style is kept.
    for bad in ({"fond": "bois"}, {"taille": "xl"}, {"couleur": "rouge"}):
        msg = await _ws(client, action="set_appearance", changes=bad)
        assert not msg["success"]
    msg = await _ws(client, action="reset_appearance")
    assert msg["result"]["appearance"]["fond"] == "plein"


async def test_personal_appearance(hass: HomeAssistant, house, entry, hass_ws_client, hass_read_only_access_token) -> None:
    admin = await hass_ws_client(hass)
    other = await hass_ws_client(hass, hass_read_only_access_token)
    await _ws(admin, action="set_appearance", changes={"fond": "verre"})
    # A user who is not an admin follows the house style until they choose their own.
    await other.send_json_auto_id({"type": "avantium/module/get", "module": "rooms"})
    data = (await other.receive_json())["result"]
    assert data["my_appearance"] is None and data["appearance"]["fond"] == "verre"
    msg = await _ws(other, action="set_appearance", changes={"fond": "plein"})
    assert not msg["success"]  # the house style stays with admins
    # Their own style starts from the house style; the id sent by the client is ignored.
    msg = await _ws(other, action="set_my_appearance", changes={"densite": "mural"}, user_id="someone-else")
    assert msg["success"], msg
    res = msg["result"]
    assert res["my_appearance"]["densite"] == "mural" and res["my_appearance"]["fond"] == "verre"
    assert res["appearance"] == res["my_appearance"] and res["appearance_house"]["densite"] == "confort"
    assert res["appearance_users"] == 1
    msg = await _ws(other, action="set_my_appearance", changes={"densite": "geant"})
    assert not msg["success"]
    # The admin still sees the house style, and changing it does not touch the personal one.
    msg = await _ws(admin, action="set_appearance", changes={"forme": "net"})
    assert msg["result"]["my_appearance"] is None and msg["result"]["appearance"]["forme"] == "net"
    await other.send_json_auto_id({"type": "avantium/module/get", "module": "rooms"})
    data = (await other.receive_json())["result"]
    assert data["appearance"]["forme"] == "pilule" and data["appearance"]["densite"] == "mural"
    # Back to the house style.
    msg = await _ws(other, action="reset_my_appearance")
    assert msg["result"]["my_appearance"] is None and msg["result"]["appearance"]["forme"] == "net"


async def test_house_defaults_and_custom_blocks(hass: HomeAssistant, house, entry, hass_ws_client) -> None:
    prime, hub, _ids = house
    client = await hass_ws_client(hass)
    await _ws(client, action="manage_area", area_id=prime.id, managed=True)
    await _ws(client, action="manage_area", area_id=hub.id, managed=True)

    def room(msg, area):
        return next(r for r in msg["result"]["rooms"] if r["area_id"] == area)

    # A house default reaches every room that follows the house.
    msg = await _ws(client, action="set_house_prefs", changes={"covers_open_steps": 3})
    assert msg["success"], msg
    assert room(msg, prime.id)["prefs"]["covers_open_steps"] == 3 and room(msg, hub.id)["prefs"]["covers_open_steps"] == 3
    # Changing a block in one room makes it "sur mesure", starting from the house values.
    msg = await _ws(client, action="set_prefs", area_id=prime.id, changes={"covers_close_steps": 2})
    p = room(msg, prime.id)
    assert "volets" in p["custom_groups"] and p["prefs"]["covers_open_steps"] == 3 and p["prefs"]["covers_close_steps"] == 2
    msg = await _ws(client, action="set_house_prefs", changes={"covers_open_steps": 5})
    assert room(msg, prime.id)["prefs"]["covers_open_steps"] == 3 and room(msg, hub.id)["prefs"]["covers_open_steps"] == 5
    # Back to the house.
    msg = await _ws(client, action="set_custom", area_id=prime.id, group="volets", custom=False)
    assert room(msg, prime.id)["prefs"]["covers_open_steps"] == 5 and room(msg, prime.id)["prefs"]["covers_close_steps"] == 1
    msg = await _ws(client, action="reset_house_prefs", keys=["covers_open_steps"])
    assert room(msg, hub.id)["prefs"]["covers_open_steps"] == 1
    # Room-only settings are refused as house defaults.
    msg = await _ws(client, action="set_house_prefs", changes={"standard_power": 40})
    assert not msg["success"]
