"""Air quality of the rooms (part of the rooms module).

Finds the air sensors of each room, follows them, and keeps each room's
levels (ok / warn / alert) with their hysteresis. The panel is told only when
a level changes: the values themselves are read live by the cards.

A sensor with a screen that shows its own comfort range (Sonoff SNZB-02D:
``number`` entities « Comfort humidity min/max », « Comfort temperature
min/max ») can receive the house's orange thresholds, room by room, so that
its screen says the same as Avantium.
"""

from __future__ import annotations

from typing import Any

from homeassistant.core import CALLBACK_TYPE, Event, callback
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.event import async_track_state_change_event

from ...const import DOMAIN, platform_of
from ...core import air

AIR_ACTIONS = frozenset({"set_air_settings", "reset_air_settings", "set_air_sensor", "set_air_sync"})
# number entities of a sensor's comfort range → house threshold they receive.
COMFORT_KEYS = {
    "comfort_humidity_min": "humidity_low_warn",
    "comfort_humidity_max": "humidity_high_warn",
    "comfort_temperature_min": "temperature_low_warn",
    "comfort_temperature_max": "temperature_high_warn",
}


class AirMixin:
    """Air sensors per room, house thresholds, comfort range of sensor screens."""

    def _air_init(self) -> None:
        # thresholds: house values; show: measure of a fine bubble;
        # rooms: hand choices per room (metric → entity_id or "none");
        # sync: rooms whose sensor screens receive the thresholds.
        self._air: dict[str, Any] = {"thresholds": dict(air.DEFAULTS), "show": air.DEFAULT_SHOW, "rooms": {}, "sync": []}
        self._air_levels: dict[str, dict[str, tuple[str, str | None]]] = {}
        self._air_sensors: dict[str, dict[str, air.AirEntity]] = {}
        self._air_watched: tuple[str, ...] = ()
        self._air_unsub: CALLBACK_TYPE | None = None

    def _load_air(self, stored: Any) -> None:
        stored = stored if isinstance(stored, dict) else {}
        try:
            thresholds = air.validate_thresholds({k: v for k, v in (stored.get("thresholds") or {}).items() if k in air.DEFAULTS})
        except (ValueError, TypeError):
            thresholds = dict(air.DEFAULTS)
        try:
            show = air.validate_show(stored.get("show", air.DEFAULT_SHOW))
        except ValueError:
            show = air.DEFAULT_SHOW
        if not stored.get("show_set"):
            show = air.DEFAULT_SHOW  # never chosen by hand: follows the default (0.45 saved « humidity »)
        rooms = {
            str(area): {m: str(e) for m, e in per.items() if m in air.METRICS and e}
            for area, per in (stored.get("rooms") or {}).items() if isinstance(per, dict)
        }
        self._air = {"thresholds": thresholds, "show": show, "show_set": bool(stored.get("show_set")), "rooms": {k: v for k, v in rooms.items() if v},
                     "sync": [str(a) for a in (stored.get("sync") or [])]}

    def _stop_air(self) -> None:
        if self._air_unsub is not None:
            self._air_unsub()
            self._air_unsub = None

    # ------------------------------------------------------------ discovery
    def _collect_air(self) -> list[air.AirEntity]:
        """Every sensor about the air (configuration and diagnostic ones left out)."""
        dev_reg = dr.async_get(self.hass)
        found: list[air.AirEntity] = []
        # Soil sensors in a pot (mode Végétaux) measure the pot, not the room.
        plants = self.runtime.modules.get("plants")
        potted = plants.plant_devices() if plants is not None else set()
        for entry in er.async_get(self.hass).entities.values():
            if entry.disabled_by or platform_of(entry) == DOMAIN or entry.entity_category is not None:
                continue
            if entry.device_id and entry.device_id in potted:
                continue
            domain = entry.entity_id.split(".", 1)[0]
            name = entry.name or entry.original_name or ""
            metric = air.metric_of(domain, entry.device_class or entry.original_device_class, entry.entity_id, name)
            if metric is None:
                continue
            device = dev_reg.async_get(entry.device_id) if entry.device_id else None
            state = self.hass.states.get(entry.entity_id)
            label = state.name if state else (name or entry.entity_id)
            found.append(air.AirEntity(
                entity_id=entry.entity_id,
                metric=metric,
                state=state.state if state else None,
                unit=(state.attributes.get("unit_of_measurement") if state else None) or entry.unit_of_measurement,
                device_id=entry.device_id,
                area_id=entry.area_id or (device.area_id if device else None),
                name=label,
            ))
        return found

    def _air_pick_all(self, found: list[air.AirEntity] | None = None) -> dict[str, dict[str, air.AirEntity]]:
        found = self._collect_air() if found is None else found
        return {
            room.area.id: picked
            for room in self.rooms()
            if (picked := air.pick(found, room.area.id, self._air["rooms"].get(room.area.id, {})))
        }

    def _air_refresh(self, found: list[air.AirEntity] | None = None) -> bool:
        """Recompute every room's levels; True when one changed."""
        self._air_sensors = self._air_pick_all(found)
        changed = False
        levels: dict[str, dict[str, tuple[str, str | None]]] = {}
        for area_id, sensors in self._air_sensors.items():
            result = air.evaluate(sensors, self._air["thresholds"], self._air_levels.get(area_id))
            levels[area_id] = {m: (r["level"], r["side"]) for m, r in result.items()}
        if levels != self._air_levels:
            changed = True
        self._air_levels = levels
        return changed

    @callback
    def _watch_air(self) -> None:
        """Follow the chosen sensors: the bubbles change colour by themselves."""
        found = self._collect_air()
        self._air_refresh(found)
        watched = tuple(sorted({s.entity_id for per in self._air_sensors.values() for s in per.values()}))
        if watched == self._air_watched and self._air_unsub is not None:
            return
        self._stop_air()
        self._air_watched = watched
        if watched:
            self._air_unsub = async_track_state_change_event(self.hass, list(watched), self._air_changed)

    @callback
    def _air_changed(self, event: Event) -> None:
        old, new = event.data.get("old_state"), event.data.get("new_state")
        if new is None or (old is not None and old.state == new.state):
            return
        if self._air_refresh():
            self._notify()  # only when a colour changes: the values are read live

    # ------------------------------------------------------------- snapshot
    def _air_room(self, area_id: str, found: list[air.AirEntity]) -> dict[str, Any]:
        """What the panel and the cards need about a room's air."""
        sensors = self._air_sensors.get(area_id, {})
        levels = self._air_levels.get(area_id, {})
        result = air.evaluate(sensors, self._air["thresholds"], levels)
        chosen = self._air["rooms"].get(area_id, {})
        return {
            "sensors": [
                {"metric": m, "entity_id": s.entity_id, "name": s.name, "unit": s.unit,
                 "auto": chosen.get(m) != s.entity_id, "index": m == air.VOC and air.voc_is_index(s.unit),
                 **result.get(m, {})}
                for m, s in ((m, sensors[m]) for m in air.METRICS if m in sensors)
            ],
            "none": [m for m, e in chosen.items() if e == air.NONE],
            "summary": air.summary(result, self._air["show"]),
            "comfort": self._comfort_entities(sensors),
            "sync": area_id in self._air["sync"],
        }

    @staticmethod
    def air_candidates(found: list[air.AirEntity]) -> dict[str, list[dict[str, Any]]]:
        """Every air sensor of the house, once, by metric (the panel sorts them per room)."""
        candidates: dict[str, list[dict[str, Any]]] = {}
        for e in found:
            candidates.setdefault(e.metric, []).append({"entity_id": e.entity_id, "name": e.name, "area_id": e.area_id})
        for per in candidates.values():
            per.sort(key=lambda c: c["name"].lower())
        return candidates

    def air_settings(self) -> dict[str, Any]:
        return {
            "thresholds": dict(self._air["thresholds"]),
            "defaults": dict(air.DEFAULTS),
            "ranges": {k: list(v) for k, v in air.RANGES.items()},
            "show": self._air["show"],
            "metrics": air.METRIC_INFO,
            "voc_index": list(air.VOC_INDEX),
        }

    # -------------------------------------------------------------- comfort
    def _comfort_entities(self, sensors: dict[str, air.AirEntity]) -> list[dict[str, Any]]:
        """Comfort range settings of the devices that measure the room's humidity or temperature."""
        devices = {s.device_id for m, s in sensors.items() if m in (air.HUMIDITY, air.TEMPERATURE) and s.device_id}
        if not devices:
            return []
        out = []
        for entry in er.async_get(self.hass).entities.values():
            if entry.device_id not in devices or entry.disabled_by or not entry.entity_id.startswith("number."):
                continue
            key = next((k for k in COMFORT_KEYS if entry.entity_id.endswith(k) or (entry.unique_id or "").endswith(k)), None)
            if key is None:
                continue
            state = self.hass.states.get(entry.entity_id)
            out.append({"entity_id": entry.entity_id, "key": key, "threshold": COMFORT_KEYS[key],
                        "state": state.state if state else None})
        return sorted(out, key=lambda c: c["key"])

    async def _air_sync(self, area_ids: list[str] | None = None) -> None:
        """Write the house's orange thresholds into the sensor screens of the rooms that want it."""
        if not self._air_sensors:
            self._air_refresh()
        for area_id in area_ids if area_ids is not None else list(self._air["sync"]):
            if area_id not in self._air["sync"]:
                continue
            for c in self._comfort_entities(self._air_sensors.get(area_id, {})):
                state = self.hass.states.get(c["entity_id"])
                if state is None or state.state in ("unavailable", "unknown"):
                    continue
                value = self._air["thresholds"][c["threshold"]]
                lo, hi = state.attributes.get("min"), state.attributes.get("max")
                if isinstance(lo, (int, float)):
                    value = max(value, lo)
                if isinstance(hi, (int, float)):
                    value = min(value, hi)
                try:
                    if abs(float(state.state) - value) < 0.05:
                        continue
                except ValueError:
                    pass
                await self.hass.services.async_call("number", "set_value", {"entity_id": c["entity_id"], "value": value}, blocking=False)

    # -------------------------------------------------------------- updates
    async def _air_action(self, action: str, changes: dict[str, Any]) -> None:
        if action == "set_air_settings":
            values = dict(changes.get("changes") or {})
            show = values.pop("show", None)
            self._air["thresholds"] = air.validate_thresholds(values, self._air["thresholds"])
            if show is not None:
                self._air["show"] = air.validate_show(show)
                self._air["show_set"] = True
        elif action == "reset_air_settings":
            keys = changes.get("keys")
            if keys:
                self._air["thresholds"] = air.validate_thresholds({k: air.DEFAULTS[k] for k in keys if k in air.DEFAULTS}, self._air["thresholds"])
            else:
                self._air["thresholds"] = dict(air.DEFAULTS)
                self._air["show"] = air.DEFAULT_SHOW
                self._air["show_set"] = False
        elif action == "set_air_sensor":
            area_id = self._room(changes["area_id"]).area.id
            metric = changes.get("metric")
            if metric not in air.METRICS:
                raise ValueError("Mesure inconnue")
            entity_id = changes.get("entity_id")
            per = self._air["rooms"].setdefault(area_id, {})
            if not entity_id:
                per.pop(metric, None)  # back to automatic
            elif entity_id == air.NONE:
                per[metric] = air.NONE
            else:
                if not any(e.entity_id == entity_id and e.metric == metric for e in self._collect_air()):
                    raise ValueError("Ce capteur ne mesure pas cela")
                per[metric] = str(entity_id)
            if not per:
                self._air["rooms"].pop(area_id, None)
        elif action == "set_air_sync":
            area_id = self._room(changes["area_id"]).area.id
            if changes.get("on"):
                if area_id not in self._air["sync"]:
                    self._air["sync"].append(area_id)
            elif area_id in self._air["sync"]:
                self._air["sync"].remove(area_id)
        self._save()
        self._air_levels = {}  # thresholds or sensors changed: no hysteresis carried over
        self._watch_air()
        if action in ("set_air_settings", "reset_air_settings"):
            await self._air_sync()
        elif action in ("set_air_sensor", "set_air_sync"):
            await self._air_sync([self._room(changes["area_id"]).area.id])
