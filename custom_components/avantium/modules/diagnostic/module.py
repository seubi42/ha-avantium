"""Diagnostic module: a read-only view of every room engine.

For each managed room: the decision and its reason, the inputs that led to it
(presence and its source, lux against the threshold, habits of the week), the
pending timer, each lamp's actual state next to what the engine targets, the
last commands sent, and a journal of the latest decisions. Admin only; it owns
no settings and no entities.
"""

from __future__ import annotations

from typing import Any

from datetime import timedelta

from homeassistant.const import Platform
from homeassistant.core import callback
from homeassistant.helpers.entity import Entity
from homeassistant.helpers.event import async_track_time_interval
from homeassistant.util import dt as dt_util

from ...const import VERSION
from ...module import AvantiumModule
from .report import build_report
from .trace import Trace

LAMPS_REFRESH = timedelta(minutes=1)


class DiagnosticModule(AvantiumModule):
    key = "diagnostic"

    def __init__(self, runtime) -> None:
        super().__init__(runtime)
        self.trace_log = Trace(self.hass)
        self._unsub = None

    async def async_start(self) -> None:
        await self.trace_log.async_start()
        self._refresh_lamps()
        self._unsub = async_track_time_interval(self.hass, self._tick, LAMPS_REFRESH, name="avantium diagnostic lamps")
        rooms = self.runtime.modules.get("rooms")
        self._unsub_rooms = rooms.add_listener(self._rooms_changed) if rooms is not None else None
        self._soon = None

    async def async_stop(self) -> None:
        if self._unsub:
            self._unsub()
            self._unsub = None
        if getattr(self, "_unsub_rooms", None):
            self._unsub_rooms()
            self._unsub_rooms = None
        if getattr(self, "_soon", None):
            self._soon.cancel()
            self._soon = None
        await self.trace_log.async_stop()

    @callback
    def _rooms_changed(self) -> None:
        """A room changed (equipment confirmed…): lamps followed again a moment later."""
        if self._soon is None:
            def _run() -> None:
                self._soon = None
                self._refresh_lamps()
            self._soon = self.hass.loop.call_later(1, _run)

    @callback
    def _tick(self, _now) -> None:
        self._refresh_lamps()

    def _refresh_lamps(self) -> None:
        rooms = self.runtime.modules.get("rooms")
        if rooms is not None:
            try:
                self.trace_log.watch_lamps(rooms.managed_lamps())
            except Exception:  # noqa: BLE001 - rooms half set up: next minute
                pass

    def report(self, hours: int = 48) -> dict:
        """Rapport de diagnostic (panel download and HA diagnostics)."""
        self._refresh_lamps()
        return build_report(self.runtime, self.trace_log, hours)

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
        if action == "report":
            return self.report(int(changes.get("hours") or 48))
        if action == "clear_trace":
            self.trace_log.clear()
        elif action == "clear_journal":
            for area_id, engine in (rooms_module.engines.items() if rooms_module else []):
                if changes.get("area_id") in (None, area_id):
                    engine.journal.clear()
                    engine.commands.clear()
            if rooms_module is not None:
                rooms_module.journal_changed()
        else:
            raise ValueError(f"Action inconnue : {action}")
        return self.snapshot()
