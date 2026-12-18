"""Plants module (mode Végétaux): pots on the plan, soil sensors, thirst.

A module apart from the rooms: nothing of it shows in the everyday use of the
rooms. The panel's leaf button switches to the Végétaux mode, where the plan
shows the pots and their soil moisture.

* Plants: name, soil sensor, profile (or thresholds « sur mesure »), position
  on a floor of the plan (``floor``, ``x``, ``y``; none until placed).
* Soil sensors are found on their own; the panel proposes the ones not yet in
  a pot (5C) and the admin confirms or ignores them.
* Waterings are noticed from a sudden rise of the moisture (8A).
* One notification a day when plants need water (optional), and one when a
  plant gets dry (9C). ``sensor.avantium_plantes_a_arroser`` counts them.
* Option: the « soif » threshold is written into the sensor's own warning
  setting (``number.*_soil_warning``, COOLO CS-201Z), like the Sonoff screens.
"""

from __future__ import annotations

import time
from collections.abc import Callable
from typing import Any

from homeassistant.components import persistent_notification
from homeassistant.const import Platform
from homeassistant.core import CALLBACK_TYPE, Event, callback
from homeassistant.helpers import area_registry as ar
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.entity import Entity
from homeassistant.helpers.event import async_track_state_change_event, async_track_time_change
from homeassistant.util import dt as dt_util

from ...const import DOMAIN, platform_of
from ...core import plants as p
from ...module import AvantiumModule
from .entities import PlantsToWaterSensor

REMIND_ID = "avantium_plantes_arroser"
DRY_ID = "avantium_plantes_seches"
READINGS_KEEP_S = 2 * 3600


def _inside(px: float, py: float, pts: list[list[float]]) -> bool:
    ok = False
    j = len(pts) - 1
    for i in range(len(pts)):
        xi, yi = pts[i]
        xj, yj = pts[j]
        if (yi > py) != (yj > py) and px < (xj - xi) * (py - yi) / ((yj - yi) or 1e-9) + xi:
            ok = not ok
        j = i
    return ok


class PlantsModule(AvantiumModule):
    key = "plants"
    user_readable = True

    def __init__(self, runtime) -> None:
        super().__init__(runtime)
        self.profiles: dict[str, dict[str, Any]] = p.validate_profiles({})
        self.plants: list[dict[str, Any]] = []
        self.settings: dict[str, Any] = dict(p.DEFAULT_SETTINGS)
        self.ignored: list[str] = []
        self._status: dict[str, str] = {}
        self._readings: dict[str, list[tuple[float, float]]] = {}
        self._listeners: list[Callable[[], None]] = []
        self._watch_unsub: CALLBACK_TYPE | None = None
        self._watched: tuple[str, ...] = ()
        self._remind_unsub: CALLBACK_TYPE | None = None
        self._dry_notified: frozenset[str] = frozenset()
        self._entities: list[Entity] | None = None

    # ------------------------------------------------------------ lifecycle
    async def async_start(self) -> None:
        stored = self.runtime.store.section(self.key)
        self.profiles = p.validate_profiles(stored.get("profiles"))
        self.plants = p.validate_plants(stored.get("plants"), self.profiles)
        try:
            self.settings = p.validate_settings({}, dict(stored.get("settings") or {}))
        except ValueError:
            self.settings = dict(p.DEFAULT_SETTINGS)
        self.ignored = [str(e) for e in stored.get("ignored") or []]
        self._watch()
        self._schedule_reminder()
        self._air_refresh()
        await self._sync_warnings()

    async def async_stop(self) -> None:
        if self._watch_unsub is not None:
            self._watch_unsub()
            self._watch_unsub = None
        if self._remind_unsub is not None:
            self._remind_unsub()
            self._remind_unsub = None
        self._listeners.clear()

    def entities(self, platform: Platform) -> list[Entity]:
        if platform is not Platform.SENSOR:
            return []
        if self._entities is None:
            self._entities = [PlantsToWaterSensor(self)]
        return list(self._entities)

    def add_listener(self, listener: Callable[[], None]) -> Callable[[], None]:
        self._listeners.append(listener)

        def remove() -> None:
            if listener in self._listeners:
                self._listeners.remove(listener)

        return remove

    def _notify(self) -> None:
        for listener in list(self._listeners):
            listener()

    def _save(self) -> None:
        self.runtime.store.save_section(self.key, {
            "profiles": {pid: {k: prof[k] for k in (*p.KEYS, "name")} for pid, prof in self.profiles.items()},
            "plants": self.plants,
            "settings": self.settings,
            "ignored": self.ignored,
        })

    # ------------------------------------------------------------ discovery
    def soil_sensors(self) -> list[p.SoilEntity]:
        """Every soil moisture sensor of Home Assistant."""
        dev_reg = dr.async_get(self.hass)
        found: list[p.SoilEntity] = []
        for entry in er.async_get(self.hass).entities.values():
            if entry.disabled_by or platform_of(entry) == DOMAIN:
                continue
            domain = entry.entity_id.split(".", 1)[0]
            name = entry.name or entry.original_name or ""
            state = self.hass.states.get(entry.entity_id)
            unit = (state.attributes.get("unit_of_measurement") if state else None) or entry.unit_of_measurement
            if not p.is_soil(domain, entry.device_class or entry.original_device_class, entry.entity_id, name, unit):
                continue
            device = dev_reg.async_get(entry.device_id) if entry.device_id else None
            label = (device.name_by_user or device.name) if device else None
            found.append(p.SoilEntity(
                entity_id=entry.entity_id,
                name=label or (state.name if state else name or entry.entity_id),
                device_id=entry.device_id,
                area_id=entry.area_id or (device.area_id if device else None),
            ))
        return sorted(found, key=lambda s: s.name.lower())

    def plant_devices(self) -> set[str]:
        """Devices of the sensors planted in a pot: the air module leaves them out
        (the air temperature of a soil sensor is the pot's, not the room's)."""
        reg = er.async_get(self.hass)
        out = set()
        for plant in self.plants:
            entry = reg.async_get(plant["sensor"]) if plant["sensor"] else None
            if entry and entry.device_id:
                out.add(entry.device_id)
        return out

    def _siblings(self, entity_id: str | None) -> dict[str, str]:
        """Other entities of the sensor's device: air temperature, humidity, battery, warning."""
        if not entity_id:
            return {}
        reg = er.async_get(self.hass)
        entry = reg.async_get(entity_id)
        if entry is None or not entry.device_id:
            return {}
        out: dict[str, str] = {}
        for other in er.async_entries_for_device(reg, entry.device_id):
            if other.disabled_by or other.entity_id == entity_id:
                continue
            dc = other.device_class or other.original_device_class
            eid = other.entity_id
            if eid.startswith("sensor.") and dc == "temperature":
                out.setdefault("temperature", eid)
            elif eid.startswith("sensor.") and dc == "humidity":
                out.setdefault("humidity", eid)
            elif eid.startswith("sensor.") and dc == "battery":
                out.setdefault("battery", eid)
            elif eid.startswith("number.") and (eid.endswith("soil_warning") or (other.unique_id or "").endswith("soil_warning")):
                out.setdefault("warning", eid)
        return out

    def _area_of(self, plant: dict[str, Any]) -> str | None:
        """Room of a pot: where it is drawn on the plan, otherwise its sensor's room."""
        plan = getattr(self.runtime.modules.get("plan"), "plan", None) or {}
        if plant["floor"] and plant["x"] is not None:
            for floor in plan.get("floors") or []:
                if floor.get("id") != plant["floor"]:
                    continue
                for room in floor.get("rooms") or []:
                    if room.get("area_id") and len(room.get("points") or []) > 2 and _inside(plant["x"], plant["y"], room["points"]):
                        return room["area_id"]
        if plant["sensor"]:
            entry = er.async_get(self.hass).async_get(plant["sensor"])
            if entry:
                if entry.area_id:
                    return entry.area_id
                device = dr.async_get(self.hass).async_get(entry.device_id) if entry.device_id else None
                if device:
                    return device.area_id
        return None

    # ------------------------------------------------------------ live state
    def _moisture(self, plant: dict[str, Any]) -> float | None:
        state = self.hass.states.get(plant["sensor"]) if plant["sensor"] else None
        return p.number(state.state) if state else None

    def _temperature(self, plant: dict[str, Any], sib: dict[str, str]) -> float | None:
        state = self.hass.states.get(sib["temperature"]) if sib.get("temperature") else None
        return p.number(state.state) if state else None

    @staticmethod
    def _last_watered(plant: dict[str, Any]) -> float | None:
        last = dt_util.parse_datetime(plant["waterings"][-1]) if plant.get("waterings") else None
        return last.timestamp() if last else None

    def _rest_until(self, plant: dict[str, Any]) -> str | None:
        """End of the rest after the last watering (14A), while it lasts."""
        last = self._last_watered(plant)
        rest_s = self.settings.get("rest_hours", 0) * 3600
        if last is None or not rest_s or time.time() >= last + rest_s:
            return None
        return dt_util.utc_from_timestamp(last + rest_s).isoformat()

    def _refresh_status(self) -> bool:
        """Recompute every plant's status; True when one changed."""
        new = {}
        now = time.time()
        for plant in self.plants:
            t = p.thresholds(plant, self.profiles)
            rest = p.resting(self._last_watered(plant), now, self.settings.get("rest_hours", 0))
            new[plant["id"]] = p.status_of(self._moisture(plant), t, self._status.get(plant["id"]), rest)
        changed = new != self._status
        self._status = new
        return changed

    def to_water(self) -> list[dict[str, Any]]:
        """Plants that need water, the driest first."""
        out = [pl for pl in self.plants if self._status.get(pl["id"]) in p.NEEDS_WATER]
        return sorted(out, key=lambda pl: (p.URGENCY[self._status[pl["id"]]], pl["name"].lower()))

    @callback
    def _watch(self) -> None:
        self._refresh_status()
        self._dry_report(initial=True)
        watched = tuple(sorted({pl["sensor"] for pl in self.plants if pl["sensor"]}))
        if watched == self._watched and self._watch_unsub is not None:
            return
        if self._watch_unsub is not None:
            self._watch_unsub()
            self._watch_unsub = None
        self._watched = watched
        if watched:
            self._watch_unsub = async_track_state_change_event(self.hass, list(watched), self._changed)

    @callback
    def _changed(self, event: Event) -> None:
        old, new = event.data.get("old_state"), event.data.get("new_state")
        if new is None or (old is not None and old.state == new.state):
            return
        value = p.number(new.state)
        now = time.time()
        saved = False
        if value is not None:
            for plant in self.plants:
                if plant["sensor"] != new.entity_id:
                    continue
                readings = [r for r in self._readings.get(plant["id"], []) if now - r[0] <= READINGS_KEEP_S]
                readings.append((now, value))
                self._readings[plant["id"]] = readings
                last = dt_util.parse_datetime(plant["waterings"][-1]) if plant["waterings"] else None
                if p.watering(readings, now, last.timestamp() if last else None):
                    plant["waterings"] = (plant["waterings"] + [dt_util.now().isoformat(timespec="seconds")])[-p.WATERING_KEEP:]
                    saved = True
        if saved:
            self._save()
        changed = self._refresh_status()
        if changed:
            self._dry_report()
            if not self.to_water():
                persistent_notification.async_dismiss(self.hass, REMIND_ID)
        if changed or saved:
            self._notify()

    # --------------------------------------------------------- notifications
    @callback
    def _dry_report(self, initial: bool = False) -> None:
        """A notification as soon as a plant gets dry, dismissed once all are watered."""
        dry = frozenset(pl["id"] for pl in self.plants if self._status.get(pl["id"]) == p.DRY)
        if not dry:
            if self._dry_notified:
                persistent_notification.async_dismiss(self.hass, DRY_ID)
            self._dry_notified = frozenset()
            return
        if initial:
            # After a restart: no new notification for plants already dry before.
            self._dry_notified = dry
            return
        if dry <= self._dry_notified:
            self._dry_notified = dry
            return
        self._dry_notified = dry
        if not self.settings["dry_alert"]:
            return
        names = [pl["name"] for pl in self.plants if pl["id"] in dry]
        persistent_notification.async_create(
            self.hass,
            f"Terre sèche, à arroser sans attendre : {', '.join(names)}.",
            title="Avantium · Végétaux",
            notification_id=DRY_ID,
        )

    def _schedule_reminder(self) -> None:
        if self._remind_unsub is not None:
            self._remind_unsub()
            self._remind_unsub = None
        if not self.settings["remind"]:
            persistent_notification.async_dismiss(self.hass, REMIND_ID)
            return
        hour, minute = (int(v) for v in self.settings["remind_time"].split(":"))
        self._remind_unsub = async_track_time_change(self.hass, self._remind, hour=hour, minute=minute, second=0)

    @callback
    def _remind(self, _now=None) -> None:
        """The daily reminder: one notification, only when something needs water."""
        self._refresh_status()
        plants = self.to_water()
        if not plants:
            return
        lines = "\n".join(
            f"- {pl['name']}{f' ({room})' if (room := self._area_name(self._area_of(pl))) else ''} : {p.STATUS_TEXT[self._status[pl['id']]].lower()}"
            for pl in plants
        )
        n = len(plants)
        persistent_notification.async_create(
            self.hass,
            f"{n} plante{'s' if n > 1 else ''} à arroser :\n{lines}",
            title="Avantium · Végétaux",
            notification_id=REMIND_ID,
        )

    def _area_name(self, area_id: str | None) -> str | None:
        area = ar.async_get(self.hass).async_get_area(area_id) if area_id else None
        return area.name if area else None

    # ------------------------------------------------------- sensor settings
    async def _sync_warnings(self, plants: list[dict[str, Any]] | None = None) -> None:
        """Write each plant's « soif » threshold into its sensor's warning setting."""
        if not self.settings["sync_warning"]:
            return
        for plant in plants if plants is not None else self.plants:
            target = self._siblings(plant["sensor"]).get("warning")
            state = self.hass.states.get(target) if target else None
            if state is None or state.state in ("unavailable", "unknown"):
                continue
            value = p.thresholds(plant, self.profiles)["thirst"]
            lo, hi = state.attributes.get("min"), state.attributes.get("max")
            if isinstance(lo, (int, float)):
                value = max(value, lo)
            if isinstance(hi, (int, float)):
                value = min(value, hi)
            current = p.number(state.state)
            if current is not None and abs(current - value) < 0.5:
                continue
            await self.hass.services.async_call("number", "set_value", {"entity_id": target, "value": value}, blocking=False)

    def _air_refresh(self) -> None:
        """Planted sensors leave the rooms' air: tell the rooms module."""
        rooms = self.runtime.modules.get("rooms")
        watch = getattr(rooms, "_watch_air", None)
        if watch is not None:
            watch()
            rooms._notify()

    # -------------------------------------------------------------- snapshot
    def snapshot(self) -> dict[str, Any]:
        self._refresh_status()
        used = {pl["sensor"] for pl in self.plants if pl["sensor"]}
        sensors = self.soil_sensors()
        out_plants = []
        for plant in self.plants:
            sib = self._siblings(plant["sensor"])
            t = p.thresholds(plant, self.profiles)
            status = self._status.get(plant["id"], p.UNKNOWN)
            temperature = self._temperature(plant, sib)
            cold = p.is_cold(temperature, t)
            area = self._area_of(plant)
            out_plants.append({
                **plant,
                "thresholds": t,
                "status": status,
                "status_text": p.STATUS_TEXT[status],
                "advice": p.advice(status, cold),
                "cold": cold,
                "moisture": self._moisture(plant),
                "entities": sib,
                "area_id": area,
                "area_name": self._area_name(area),
                "last_watered": plant["waterings"][-1] if plant["waterings"] else None,
                "rest_until": self._rest_until(plant),
            })
        out_plants.sort(key=lambda pl: (p.URGENCY[pl["status"]], pl["name"].lower()))
        return {
            "plants": out_plants,
            "to_water": len(self.to_water()),
            "profiles": self.profiles,
            "default_profiles": p.DEFAULT_PROFILES,
            "settings": self.settings,
            "ranges": {k: list(v) for k, v in p.RANGES.items()},
            "sensors": [
                {"entity_id": s.entity_id, "name": s.name, "area_id": s.area_id, "area_name": self._area_name(s.area_id),
                 "used": s.entity_id in used, "ignored": s.entity_id in self.ignored}
                for s in sensors
            ],
            "candidates": [
                {"entity_id": s.entity_id, "name": s.name, "area_id": s.area_id, "area_name": self._area_name(s.area_id)}
                for s in sensors if s.entity_id not in used and s.entity_id not in self.ignored
            ],
        }

    # --------------------------------------------------------------- updates
    def _plant(self, plant_id: Any) -> dict[str, Any]:
        for plant in self.plants:
            if plant["id"] == plant_id:
                return plant
        raise ValueError("Plante inconnue")

    def _check_sensor(self, entity_id: Any, plant_id: str | None = None) -> str | None:
        if not entity_id:
            return None
        if not any(s.entity_id == entity_id for s in self.soil_sensors()):
            raise ValueError("Ce n'est pas un capteur d'humidité du sol")
        if any(pl["sensor"] == entity_id and pl["id"] != plant_id for pl in self.plants):
            raise ValueError("Ce capteur est déjà dans un autre pot")
        return str(entity_id)

    async def async_update(self, changes: dict[str, Any]) -> dict[str, Any]:
        action = changes.get("action")
        touched: list[dict[str, Any]] | None = None
        if action == "add_plant":
            if len(self.plants) >= p.MAX_PLANTS:
                raise ValueError(f"{p.MAX_PLANTS} plantes au plus")
            sensor = self._check_sensor(changes.get("sensor"))
            name = str(changes.get("name") or "").strip()
            if not name and sensor:
                name = next((s.name for s in self.soil_sensors() if s.entity_id == sensor), "")
            raw = {**{k: changes.get(k) for k in ("profile", "floor", "x", "y")}, "name": name or "Plante", "sensor": sensor,
                   "id": p.new_id(name or "plante", (pl["id"] for pl in self.plants))}
            plant = p.validate_plant(raw, self.profiles)
            self.plants.append(plant)
            if sensor in self.ignored:
                self.ignored.remove(sensor)
            touched = [plant]
        elif action == "update_plant":
            plant = self._plant(changes.get("id"))
            values = dict(changes.get("changes") or {})
            unknown = set(values) - {"name", "sensor", "profile", "custom", "floor", "x", "y"}
            if unknown:
                raise ValueError(f"Réglage inconnu : {', '.join(sorted(unknown))}")
            if "sensor" in values:
                values["sensor"] = self._check_sensor(values["sensor"], plant["id"])
            merged = {**plant, **values}
            if "custom" in values and values["custom"] is True:
                # « Sur mesure »: start from the profile's values.
                merged["custom"] = p.thresholds_of(self.profiles.get(merged["profile"]) or self.profiles[p.DEFAULT_PROFILE])
            elif isinstance(values.get("custom"), dict) and plant.get("custom"):
                merged["custom"] = {**plant["custom"], **values["custom"]}
            elif isinstance(values.get("custom"), dict):
                merged["custom"] = {**p.thresholds_of(self.profiles.get(merged["profile"]) or self.profiles[p.DEFAULT_PROFILE]), **values["custom"]}
            cleaned = p.validate_plant(merged, self.profiles)
            plant.clear()
            plant.update(cleaned)
            self._status.pop(plant["id"], None)
            touched = [plant]
        elif action == "remove_plant":
            plant = self._plant(changes.get("id"))
            self.plants.remove(plant)
            self._status.pop(plant["id"], None)
            self._readings.pop(plant["id"], None)
        elif action == "ignore_sensor":
            entity_id = str(changes.get("entity_id") or "")
            if changes.get("on", True):
                if entity_id and entity_id not in self.ignored:
                    self.ignored.append(entity_id)
            elif entity_id in self.ignored:
                self.ignored.remove(entity_id)
        elif action == "set_profile":
            pid = changes.get("id")
            if pid not in self.profiles:
                raise ValueError("Profil inconnu")
            values = dict(changes.get("changes") or {})
            name = values.pop("name", None)
            prof = self.profiles[pid]
            t = p.validate_thresholds(values, p.thresholds_of(prof))
            prof.update(t)
            if name is not None:
                prof["name"] = str(name).strip()[:p.NAME_MAX] or p.DEFAULT_PROFILES[pid]["name"]
            touched = [pl for pl in self.plants if pl["profile"] == pid and not pl["custom"]]
        elif action == "reset_profiles":
            ids = changes.get("ids") or list(self.profiles)
            for pid in ids:
                if pid in p.DEFAULT_PROFILES:
                    self.profiles[pid] = dict(p.DEFAULT_PROFILES[pid])
            touched = [pl for pl in self.plants if pl["profile"] in ids and not pl["custom"]]
        elif action == "set_settings":
            before = dict(self.settings)
            self.settings = p.validate_settings(dict(changes.get("changes") or {}), self.settings)
            if (before["remind"], before["remind_time"]) != (self.settings["remind"], self.settings["remind_time"]):
                self._schedule_reminder()
            if self.settings["sync_warning"] and not before["sync_warning"]:
                touched = list(self.plants)
        else:
            raise ValueError(f"Action inconnue : {action}")
        self._save()
        self._watch()
        if action in ("add_plant", "remove_plant", "update_plant"):
            self._air_refresh()
        if touched:
            await self._sync_warnings(touched)
        self._notify()
        return self.snapshot()
