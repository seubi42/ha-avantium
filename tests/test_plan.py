"""House plan: validation, storage, import, access rights."""

from __future__ import annotations

from pathlib import Path

import pytest
from homeassistant.core import HomeAssistant

from custom_components.avantium.core.plan import validate_plan

from .test_integration import entry  # noqa: F401


async def _plan(client, **changes):
    if changes:
        await client.send_json_auto_id({"type": "avantium/module/update", "module": "plan", "changes": changes})
    else:
        await client.send_json_auto_id({"type": "avantium/module/get", "module": "plan"})
    return await client.receive_json()


def test_validate_plan() -> None:
    plan = validate_plan({
        "name": "Bas",
        "walls": [{"x1": 0, "y1": 0, "x2": 100, "y2": 0}, {"x1": 5, "y1": 5, "x2": 5, "y2": 5}],
        "rooms": [{"area": "salon", "points": [{"x": 0, "y": 0}, [100, 0], [100, 100]]}],
        "openings": [{"type": "window", "x": 50, "y": 0, "length": 40, "entity": "cover.salon"}],
    })
    floor = plan["floors"][0]  # a single floor (first format) becomes one floor
    assert floor["name"] == "Bas" and floor["id"]
    assert len(floor["walls"]) == 1  # a zero-length wall is dropped
    assert floor["rooms"][0]["area_id"] == "salon" and floor["rooms"][0]["points"][0] == [0, 0]
    assert floor["openings"][0]["entity"] == "cover.salon" and floor["openings"][0]["id"]
    two = validate_plan({"floors": [{"id": "a"}, {"id": "a", "name": "Étage"}]})
    assert [f["id"] for f in two["floors"]] == ["a", "a_2"]
    with pytest.raises(ValueError):
        validate_plan({"rooms": [{"points": [[0, 0], [1, 1]]}]})
    with pytest.raises(ValueError):
        validate_plan({"openings": [{"type": "porte-fenetre", "x": 0, "y": 0}]})


async def test_plan_set_import_and_rights(hass: HomeAssistant, entry, hass_ws_client, hass_admin_user) -> None:  # noqa: F811
    client = await hass_ws_client(hass)
    msg = await _plan(client)
    assert msg["result"]["plan"]["floors"][0]["walls"] == [] and "areas" in msg["result"]

    text = (Path(__file__).parent / "plan_maison.yaml").read_text(encoding="utf-8")
    msg = await _plan(client, action="import_plan", text=text)
    plan = msg["result"]["plan"]
    floor = plan["floors"][0]
    assert (len(floor["walls"]), len(floor["rooms"]), len(floor["openings"])) == (30, 15, 26)
    assert entry.runtime_data.modules["plan"].plan == plan

    plan["floors"][0]["walls"] = floor["walls"][:2]
    plan["floors"].append({"name": "Étage", "walls": [{"x1": 0, "y1": 0, "x2": 10, "y2": 0}]})
    msg = await _plan(client, action="set_plan", plan=plan)
    floors = msg["result"]["plan"]["floors"]
    assert len(floors[0]["walls"]) == 2 and floors[1]["name"] == "Étage"

    msg = await _plan(client, action="import_plan", text="walls: [oops")
    assert not msg["success"]

    # Everyone reads the plan (dashboard card); only admins change it.
    hass_admin_user.groups = []
    user = await hass_ws_client(hass)
    assert (await _plan(user))["success"]
    assert not (await _plan(user, action="set_plan", plan=plan))["success"]


def test_plan_lights():
    from custom_components.avantium.core.plan import validate_plan

    plan = validate_plan({"rooms": [], "lights": [{"x": 10, "y": 20, "entity": "light.salon"}, {"x": 5, "y": 5}]})
    lights = plan["floors"][0]["lights"]
    assert lights[0]["entity"] == "light.salon" and "entity" not in lights[1]
    import pytest

    with pytest.raises(ValueError):
        validate_plan({"lights": [{"x": 1, "y": 1, "entity": "cover.volet"}]})


def test_window_label_settings():
    from custom_components.avantium.core.plan import validate_plan

    floor = {"id": "f", "name": "RDC", "width": 1000, "height": 800, "grid": 20, "walls": [], "rooms": [], "lights": [],
             "openings": [{"id": "w", "type": "window", "x": 10, "y": 10, "length": 100, "angle": 0, "entity": "cover.a",
                           "label_flip": True, "label_gap": 500}, {"id": "w2", "type": "window", "x": 10, "y": 10, "length": 100, "angle": 0, "label_gap": 0}]}
    plan = validate_plan({"floors": [floor]})
    w, w2 = plan["floors"][0]["openings"]
    assert w["label_flip"] is True and w["label_gap"] == 100
    assert "label_gap" not in w2 and "label_flip" not in w2


def test_door_kinds():
    """Swinging (default, not stored), sliding and plain-passage doors."""
    def door(**extra):
        return {"type": "door", "x": 10, "y": 10, "length": 80, "angle": 0, **extra}

    floor = {"id": "f", "name": "RDC", "width": 1000, "height": 800, "grid": 20, "walls": [], "rooms": [], "lights": [],
             "openings": [door(), door(door="sliding", flip=True), door(door="open"), door(door="swing")]}
    swing, sliding, passage, explicit = validate_plan({"floors": [floor]})["floors"][0]["openings"]
    assert "door" not in swing and "door" not in explicit
    assert sliding["door"] == "sliding" and sliding["flip"] is True
    assert passage["door"] == "open"
    floor["openings"] = [door(door="revolving")]
    with pytest.raises(ValueError):
        validate_plan({"floors": [floor]})


def test_window_contact_sensor():
    """A window may carry a contact sensor (red icon when open); a door never does."""
    def opening(**extra):
        return {"x": 10, "y": 10, "length": 80, "angle": 0, **extra}

    floor = {"id": "f", "name": "RDC", "width": 1000, "height": 800, "grid": 20, "walls": [], "rooms": [], "lights": [],
             "openings": [opening(type="window", entity="cover.a", sensor="binary_sensor.fenetre"),
                          opening(type="door", entity="binary_sensor.porte", sensor="binary_sensor.x")]}
    window, door = validate_plan({"floors": [floor]})["floors"][0]["openings"]
    assert window["sensor"] == "binary_sensor.fenetre"
    assert "sensor" not in door
    floor["openings"] = [opening(type="window", sensor="cover.a")]
    with pytest.raises(ValueError):
        validate_plan({"floors": [floor]})
