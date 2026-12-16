"""Diagnostic module: a read-only view of every room engine.

For each managed room: the decision and its reason, the inputs that led to it
(presence and its source, lux against the threshold, habits of the week), the
pending timer, each lamp's actual state next to what the engine targets, the
last commands sent, and a journal of the latest decisions. Admin only; it owns
no settings and no entities.
"""

from __future__ import annotations

from typing import Any

from homeassistant.const import Platform
from homeassistant.helpers.entity import Entity
from homeassistant.util import dt as dt_util

from ...const import VERSION
from ...module import AvantiumModule


class DiagnosticModule(AvantiumModule):
    key = "diagnostic"

    async def async_start(self) -> None:
        return None

    async def async_stop(self) -> None:
        return None

    def entities(self, platform: Platform) -> list[Entity]:
        return []

    def snapshot(self) -> dict[str, Any]:
        rooms_module = self.runtime.modules.get("rooms")
        natural = self.runtime.modules.get("natural_light")
        rooms = []
        if rooms_module is not None:
            for room in rooms_module.rooms():
                if not room.managed:
                    continue
                engine = rooms_module.engines.get(room.area.id)
                rooms.append({
                    "area_id": room.area.id,
                    "name": room.area.name,
                    "bedroom": room.bedroom,
                    "engine": engine.diagnostic() if engine else None,
                })
        return {
            "version": VERSION,
            "now": dt_util.now().isoformat(),
            "clock": rooms_module.clock().isoformat() if rooms_module else None,
            "simulating": rooms_module.simulating() if rooms_module else False,
            "reference_k": getattr(natural, "published_kelvin", None),
            "rooms": sorted(rooms, key=lambda r: r["name"].lower()),
        }

    async def async_update(self, changes: dict[str, Any]) -> dict[str, Any]:
        action = changes.get("action")
        rooms_module = self.runtime.modules.get("rooms")
        if action == "clear_journal":
            for area_id, engine in (rooms_module.engines.items() if rooms_module else []):
                if changes.get("area_id") in (None, area_id):
                    engine.journal.clear()
                    engine.commands.clear()
            if rooms_module is not None:
                rooms_module.journal_changed()
        else:
            raise ValueError(f"Action inconnue : {action}")
        return self.snapshot()
