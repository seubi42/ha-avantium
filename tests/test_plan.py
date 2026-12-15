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
        "walls": [{"x1": 0, "y1": 0, "x2": 100, "y2": 0}, {"x1": 5, "y1": 5, "x2": 5, "y2": 5}],
        "rooms": [{"area": "salon", "points": [{"x": 0, "y": 0}, [100, 0], [100, 100]]}],
        "openings": [{"type": "window", "x": 50, "y": 0, "length": 40, "entity": "cover.salon"}],
    })
    assert len(plan["walls"]) == 1  # a zero-length wall is dropped
    assert plan["rooms"][0]["area_id"] == "salon" and plan["rooms"][0]["points"][0] == [0, 0]
    assert plan["openings"][0]["entity"] == "cover.salon" and plan["openings"][0]["id"]
    with pytest.raises(ValueError):
        validate_plan({"rooms": [{"points": [[0, 0], [1, 1]]}]})
    with pytest.raises(ValueError):
        validate_plan({"openings": [{"type": "porte-fenetre", "x": 0, "y": 0}]})


async def test_plan_set_import_and_rights(hass: HomeAssistant, entry, hass_ws_client, hass_admin_user) -> None:  # noqa: F811
    client = await hass_ws_client(hass)
    msg = await _plan(client)
    assert msg["result"]["plan"]["walls"] == [] and "areas" in msg["result"]

    text = (Path(__file__).parent / "plan_maison.yaml").read_text(encoding="utf-8")
    msg = await _plan(client, action="import_plan", text=text)
    plan = msg["result"]["plan"]
    assert (len(plan["walls"]), len(plan["rooms"]), len(plan["openings"])) == (30, 15, 26)
    assert entry.runtime_data.modules["plan"].plan == plan

    plan["walls"] = plan["walls"][:2]
    msg = await _plan(client, action="set_plan", plan=plan)
    assert len(msg["result"]["plan"]["walls"]) == 2

    msg = await _plan(client, action="import_plan", text="walls: [oops")
    assert not msg["success"]

    # Everyone reads the plan (dashboard card); only admins change it.
    hass_admin_user.groups = []
    user = await hass_ws_client(hass)
    assert (await _plan(user))["success"]
    assert not (await _plan(user, action="set_plan", plan=plan))["success"]
