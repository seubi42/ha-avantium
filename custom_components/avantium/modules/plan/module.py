"""Plan module: one house plan (walls, rooms, openings) kept by Avantium.

Drawn in the panel's Plan tab (administrators), read by the
``custom:avantium-plan-card`` dashboard card (every user). It owns no entity:
the card colours each room from the rooms module and reads covers and contact
sensors straight from Home Assistant.
"""

from __future__ import annotations

from typing import Any

import yaml
from homeassistant.const import Platform
from homeassistant.helpers import area_registry as ar
from homeassistant.helpers.entity import Entity

from ...core.plan import EMPTY_PLAN, validate_plan
from ...module import AvantiumModule


class PlanModule(AvantiumModule):
    key = "plan"
    user_readable = True

    async def async_start(self) -> None:
        stored = self.runtime.store.section(self.key).get("plan")
        try:
            self.plan = validate_plan(stored) if stored else dict(EMPTY_PLAN)
        except ValueError:
            self.plan = dict(EMPTY_PLAN)

    async def async_stop(self) -> None:
        return None

    def entities(self, platform: Platform) -> list[Entity]:
        return []

    def snapshot(self) -> dict[str, Any]:
        areas = ar.async_get(self.hass).async_list_areas()
        return {
            "plan": self.plan,
            "areas": sorted(({"area_id": a.id, "name": a.name} for a in areas), key=lambda a: a["name"].lower()),
        }

    async def async_update(self, changes: dict[str, Any]) -> dict[str, Any]:
        action = changes.get("action")
        if action == "set_plan":
            plan = validate_plan(changes.get("plan"))
        elif action == "import_plan":
            # Pasted text: the plan as YAML or JSON (JSON is YAML).
            try:
                data = yaml.safe_load(str(changes.get("text") or ""))
            except yaml.YAMLError as err:
                raise ValueError(f"Texte illisible : {err}") from err
            if isinstance(data, dict) and isinstance(data.get("plan"), dict):
                data = data["plan"]
            plan = validate_plan(data)
        else:
            raise ValueError(f"Action inconnue : {action}")
        self.plan = plan
        self.runtime.store.save_section(self.key, {"plan": plan})
        rooms = self.runtime.modules.get("rooms")
        if rooms is not None:
            rooms._notify()  # window sensors set on a shutter show on the room cards
        return self.snapshot()
