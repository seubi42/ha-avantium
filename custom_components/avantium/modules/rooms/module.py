"""Rooms module: discovery of areas and equipment, labels, validation.

Reads the Home Assistant registries (areas, devices, entities, labels), hands
plain snapshots to ``core.discovery`` and exposes the result to the panel.
Every change it makes goes through standard HA labels, so what the panel shows
is also visible (and editable) in Home Assistant's own settings.

Nothing is controlled at this stage: a validated room is only recorded, ready
for the room engine.
"""

from __future__ import annotations

from collections.abc import Callable
from datetime import datetime
import re
from typing import Any

from homeassistant.const import Platform
from homeassistant.core import CALLBACK_TYPE, Event, callback
from homeassistant.helpers import (
    area_registry as ar,
    device_registry as dr,
    entity_registry as er,
    label_registry as lr,
)
from homeassistant.helpers.entity import Entity
from homeassistant.helpers.event import async_track_state_change_event
from homeassistant.helpers.storage import Store
from homeassistant.util import dt as dt_util

from ...const import DOMAIN, platform_of
from ...core.discovery import (
    LABELS,
    LABELS_BY_KEY,
    ROLE_KIND,
    AreaInfo,
    EntityInfo,
    Equipment,
    Kind,
    Level,
    Role,
    Room,
    active_equipment,
    discover,
    pending_equipment,
    role_map,
    room_checks,
)
from ...core import batteries, schedule
from ...core.commands import validate_mapping
from ...core.color import SIMULATED_RANGE, WHITE_LED_CHOICES
from ...core.room_light import (
    GROUP_OF,
    PREF_DEFAULTS,
    PREF_GROUPS,
    Profile,
    clamp_kelvin,
    common_range,
    lamp_ranges,
    local_temperature,
    to_brightness,
    validate_prefs,
    validate_zone,
    zone_power,
    zone_setting,
)
from ...module import AvantiumModule
from .air import AIR_ACTIONS, AirMixin
from .leaks import LeakMixin
from .unreachable import UnreachableMixin
from .engine import RoomEngine
from .engine_const import BLANC, JOURNAL_KEEP, JOURNAL_MAX, JOURNAL_SAVE_DELAY_S, NATUREL

CURVE_STEP = 5  # dimmer step of the distribution preview, in %
DEFAULT_REFERENCE_K = 4000
RECENT_MAX = 4  # recent ambiances kept per room
# Journal of every room's decisions, apart from the settings: it changes often
# and is not part of a backup (.storage/avantium.journal).
JOURNAL_STORE_KEY = f"{DOMAIN}.journal"
JOURNAL_STORE_VERSION = 1

# Look of the dashboard cards ("Apparence", Général tab): the house style every
# card follows unless its editor says "Sur mesure".
APPEARANCE_CHOICES: dict[str, tuple[str, ...]] = {
    "forme": ("pilule", "doux", "net"),
    "fond": ("plein", "verre", "teinte"),
    "accent": ("lumiere", "ambiance", "fixe"),
    "densite": ("confort", "compact", "mural"),
    # Shutter buttons: one capsule ↑ ■ ↓ or three round buttons.
    "boutons": ("capsule", "ronds"),
    # Shutters and screens in one grouped card: from 2 devices (auto), always, never.
    "volets": ("auto", "groupes", "separes"),
}
APPEARANCE_DEFAULTS: dict[str, str] = {
    "forme": "pilule", "fond": "plein", "accent": "lumiere", "densite": "confort", "couleur": "#ffb547",
    "boutons": "capsule", "volets": "auto",
}
_HEX_COLOR = re.compile(r"^#[0-9a-fA-F]{6}$")


def validate_appearance(current: dict[str, Any], changes: dict[str, Any]) -> dict[str, str]:
    """The house card style after ``changes`` (unknown keys or values refused)."""
    values = {**APPEARANCE_DEFAULTS, **current}
    for key, value in changes.items():
        if key == "couleur":
            if not isinstance(value, str) or not _HEX_COLOR.match(value):
                raise ValueError("La couleur doit être au format #rrggbb")
        elif key not in APPEARANCE_CHOICES:
            raise ValueError(f"Réglage d'apparence inconnu : {key}")
        elif value not in APPEARANCE_CHOICES[key]:
            raise ValueError(f"Valeur inconnue pour {key} : {value}")
        values[key] = value
    return values

ROLE_NAMES: dict[str, str] = {
    Role.CEILING: "Plafonnier",
    Role.BEDSIDE: "Chevet",
    Role.AMBIENT: "Indirect",
    Role.DESK: "Bureau",
    Role.DECORATIVE: "Décoration",
    Role.PRESENCE: "Présence",
    Role.ILLUMINANCE: "Luminosité",
    Role.COVER: "Volet",
    Role.SCREEN: "Moustiquaire",
    Role.COMMAND: "Commande",
    Role.OPENING: "Ouverture",
    Role.LOCK: "Serrure",
    Role.LEAK: "Fuite d'eau",
}
KIND_NAMES: dict[str, str] = {
    Kind.LIGHT: "Éclairage",
    Kind.PRESENCE: "Présence",
    Kind.ILLUMINANCE: "Luminosité",
    Kind.COVER: "Volets",
    Kind.SCREEN: "Moustiquaires",
    Kind.COMMAND: "Commandes",
    Kind.SECURITY: "Ouvertures et serrures",
    Kind.ALERT: "Alertes",
}
# Every label id that carries a role or the exclusion, on an entity.
_ROLE_LABEL_IDS = frozenset().union(
    *(spec.ids for spec in LABELS if isinstance(spec.key, Role) or spec.key == "excluded")
)
_REGISTRY_EVENTS = (
    ar.EVENT_AREA_REGISTRY_UPDATED,
    dr.EVENT_DEVICE_REGISTRY_UPDATED,
    er.EVENT_ENTITY_REGISTRY_UPDATED,
    lr.EVENT_LABEL_REGISTRY_UPDATED,
)


class RoomsModule(AirMixin, LeakMixin, UnreachableMixin, AvantiumModule):
    """Owner of the rooms view and of the validated room equipment."""

    key = "rooms"
    user_readable = True
    # Everyday use of a room, open to every user. Labels, rooms managed and
    # validation stay with administrators.
    user_actions = frozenset(
        {"set_prefs", "set_custom", "set_zone", "reset_zone", "dimmer", "set_presence", "power", "room_control", "set_schedule", "sleep", "reset_prefs", "set_ambiance_order", "set_ambiance_hidden", "cover", "screen", "resume_covers", "reevaluate", "auto_power", "automations", "set_my_appearance", "reset_my_appearance", "battery_replaced"}
    )
    # Actions that act for the user who sends them: the websocket adds their id.
    user_scoped_actions = frozenset({"set_my_appearance", "reset_my_appearance"})

    # Hardware limits of a room (white range): set in the room's hardware
    # configuration, so by administrators only.
    admin_prefs = frozenset({"range_min_k", "range_max_k"})

    def allowed(self, is_admin: bool, changes: dict[str, Any] | None = None) -> bool:
        if not super().allowed(is_admin, changes):
            return False
        if is_admin or changes is None:
            return True
        if changes.get("action") == "reevaluate" and not changes.get("area_id"):
            return False  # the whole house: admin only
        touched = set(changes.get("changes") or {}) | set(changes.get("keys") or [])
        return not touched & self.admin_prefs

    def __init__(self, runtime) -> None:
        super().__init__(runtime)
        self._validated: dict[str, dict[str, Any]] = {}
        self._prefs: dict[str, dict[str, Any]] = {}
        self._house: dict[str, Any] = {}  # house defaults of the grouped preferences
        self._custom: dict[str, list[str]] = {}  # per room: groups set "sur mesure"
        self._presence: dict[str, bool | str] = {}  # manual override: True / False / "planning" (none = sensor)
        self._recent: dict[str, list[str]] = {}  # last ambiances chosen per room, newest first
        self._order: dict[str, list[str]] = {}  # ambiance order chosen per room (dashboard tiles)
        self._hidden: dict[str, list[str]] = {}  # ambiances a room does not offer
        self._schedules: dict[str, schedule.Schedule] = {}
        self._engine_state: dict[str, dict[str, Any]] = {}
        self._journal_store: Store[dict[str, Any]] = Store(self.hass, JOURNAL_STORE_VERSION, JOURNAL_STORE_KEY)
        self._stored_journal: dict[str, list[dict[str, Any]]] = {}
        self.engines: dict[str, RoomEngine] = {}
        self._room_entities: dict[str, list[Entity]] = {}
        self._rooms: list[Room] | None = None
        self._listeners: list[Callable[[], None]] = []
        self._unsubs: list[CALLBACK_TYPE] = []
        self._entities: dict[Platform, list[Entity]] | None = None
        # Batteries and cells: house threshold, hand settings per device,
        # replacement dates and last levels seen (to spot new cells).
        self._batt: dict[str, Any] = {"threshold": batteries.DEFAULT_THRESHOLD, "devices": {}, "replaced": {}, "levels": {}, "acked": []}
        self._batt_alerts: frozenset[str] = frozenset()
        self._batt_ids: dict[str, str] = {}  # watched entity -> device (item) id
        self._batt_watched: tuple[str, ...] = ()
        self._batt_unsub: CALLBACK_TYPE | None = None
        self._air_init()
        self._leak_init()
        self._unreach_init()

    # ------------------------------------------------------------ lifecycle
    async def async_start(self) -> None:
        stored = self.runtime.store.section(self.key)
        self._validated = dict(stored.get("validated", {}))
        self._prefs = dict(stored.get("prefs", {}))
        self._house = {k: v for k, v in (stored.get("house") or {}).items() if k in GROUP_OF}
        try:
            self._appearance = validate_appearance({}, dict(stored.get("appearance") or {}))
        except ValueError:
            self._appearance = dict(APPEARANCE_DEFAULTS)
        # Personal card style of each HA user who chose one (none = house style).
        self._user_appearance = {}
        for user_id, look in (stored.get("user_appearance") or {}).items():
            try:
                self._user_appearance[str(user_id)] = validate_appearance({}, dict(look or {}))
            except ValueError:
                continue
        if "custom" in stored:
            self._custom = {k: [g for g in v if g in PREF_GROUPS] for k, v in stored["custom"].items()}
        else:
            # Before house defaults existed, every room was on its own: keep what was changed.
            self._custom = {
                area: [g for g, keys in PREF_GROUPS.items() if any(k in p and p[k] != PREF_DEFAULTS[k] for k in keys)]
                for area, p in self._prefs.items()
            }
        self._presence = dict(stored.get("presence", {}))
        self._recent = {k: list(v)[:RECENT_MAX] for k, v in (stored.get("recent") or {}).items()}
        self._schedules = {k: schedule.validate(v) for k, v in (stored.get("schedules") or {}).items()}
        self._order = {k: [str(i) for i in v] for k, v in (stored.get("order") or {}).items() if v}
        self._hidden = {k: [str(i) for i in v] for k, v in (stored.get("hidden") or {}).items() if v}
        self._commands: dict[str, dict[str, dict[str, str]]] = {
            area: {eid: dict(m) for eid, m in per.items() if isinstance(m, dict)}
            for area, per in (stored.get("commands") or {}).items() if isinstance(per, dict)
        }
        self._engine_state = dict(stored.get("state", {}))
        self._load_batteries(stored.get("batteries"))
        self._load_air(stored.get("air"))
        await self._load_journal()
        for event_type in _REGISTRY_EVENTS:
            self._unsubs.append(self.hass.bus.async_listen(event_type, self._async_registry_changed))
        natural = self.runtime.modules.get("natural_light")
        if natural is not None:
            self._unsubs.append(natural.add_listener(self._natural_light_changed))
        self._sync_engines()
        self._watch_batteries()
        self._watch_air()
        self._watch_leaks()
        self._start_unreachable()
        self.hass.async_create_task(self._air_sync())

    @callback
    def _natural_light_changed(self) -> None:
        for engine in self.engines.values():
            self.hass.async_create_task(engine.async_follow_natural_light())
            self.hass.async_create_task(engine.async_clock())
        # The reference changed: shown kelvins and levels move with it.
        self._notify()

    def clock(self) -> datetime:
        """Avantium's clock: the natural light's simulated time when there is one."""
        natural = self.runtime.modules.get("natural_light")
        return natural.now() if natural is not None and hasattr(natural, "now") else dt_util.now()

    def simulating(self) -> bool:
        natural = self.runtime.modules.get("natural_light")
        return getattr(natural, "simulated_minute", None) is not None

    @callback
    def themes_changed(self) -> None:
        """A theme was edited: rooms showing it re-apply it."""
        for engine in self.engines.values():
            if engine.state["on"] and engine.theme() is not None:
                self.hass.async_create_task(engine.async_apply())
        self._notify()

    @callback
    def _sync_engines(self) -> None:
        """One engine (and its entities) per managed room, no more."""
        managed = {room.area.id: room for room in self.managed_rooms()}
        for area_id in list(self.engines):
            if area_id not in managed:
                self.engines.pop(area_id).async_stop()
                self._remove_room_entities(area_id)
        for area_id, room in managed.items():
            if area_id in self.engines:
                self.engines[area_id].async_watch()
                self._sync_bedroom_entities(area_id, room)
                continue
            engine = RoomEngine(self, area_id, self._engine_state.get(area_id, {}))
            self.engines[area_id] = engine
            engine.async_start()
            from .entities import build_room_entities  # local import: avoids a cycle

            entities = build_room_entities(self, engine, room)
            self._room_entities[area_id] = [e for group in entities.values() for e in group]
            for platform, group in entities.items():
                self.runtime.async_add_entities(platform, group)

    def _sync_bedroom_entities(self, area_id: str, room: Room) -> None:
        """Sommeil/Réveil (bedrooms), Auto volets (rooms with shutters) and the
        presence trigger (rooms with a detector) follow the room."""
        from .entities import (  # local import: avoids a cycle
            CoversAutoSwitch,
            PresenceTriggerSensor,
            SleepSwitch,
            WakeupSwitch,
            has_detector,
            optional_switches,
        )

        current = self._room_entities.setdefault(area_id, [])
        engine = self.engines[area_id]
        wanted = {type(e) for e in optional_switches(self, engine, room)}
        have = {type(e): e for e in current if isinstance(e, (SleepSwitch, WakeupSwitch, CoversAutoSwitch))}
        new = [e for e in optional_switches(self, engine, room) if type(e) not in have]
        if new:
            current.extend(new)
            self.runtime.async_add_entities(Platform.SWITCH, new)
        # « Déclencheur de présence »: rooms with a presence sensor or a door contact.
        trigger = next((e for e in current if isinstance(e, PresenceTriggerSensor)), None)
        if trigger is None and has_detector(engine, room):
            trigger = PresenceTriggerSensor(self, engine, room)
            current.append(trigger)
            self.runtime.async_add_entities(Platform.SENSOR, [trigger])
        elif trigger is not None and not has_detector(engine, room):
            have[PresenceTriggerSensor] = trigger
        ent_reg = er.async_get(self.hass)
        for kind, entity in have.items():
            if kind not in wanted:
                current.remove(entity)
                if entity.entity_id and ent_reg.async_get(entity.entity_id):
                    ent_reg.async_remove(entity.entity_id)

    def _remove_room_entities(self, area_id: str) -> None:
        ent_reg = er.async_get(self.hass)
        for entity in self._room_entities.pop(area_id, []):
            if entity.entity_id and ent_reg.async_get(entity.entity_id):
                ent_reg.async_remove(entity.entity_id)

    # ------------------------------------------------------ engine helpers
    def room_or_none(self, area_id: str) -> Room | None:
        return next((r for r in self.rooms() if r.area.id == area_id), None)

    def manual_presence(self, area_id: str) -> bool | str | None:
        return self._presence.get(area_id)

    def house_mode(self) -> str:
        """The Mode Maison (present, absent, vacances)."""
        house = self.runtime.modules.get("house")
        return house.mode if house is not None else "present"

    def house_away(self) -> bool:
        return self.house_mode() != "present"

    def house_reason(self, area_id: str, leaving: bool = False) -> str:
        """Why the room does nothing by itself while the house is away."""
        mode = self.house_mode()
        house = self.runtime.modules.get("house")
        if mode == "vacances":
            if house is not None and area_id in house.sim_lit:
                return "Vacances : simulation de présence (habitudes de la pièce)"
            return "Vacances : éteint" if leaving else "Vacances : la détection n'allume rien"
        return "Mode Absent : éteint" if leaving else "Mode Absent : la détection n'allume rien"

    def has_schedule(self, area_id: str) -> bool:
        """Has the room's schedule been saved at least once?"""
        return area_id in self._schedules

    def schedule(self, area_id: str) -> schedule.Schedule:
        """Weekly habits of the room (the "travail" template until edited)."""
        return self._schedules.get(area_id) or schedule.default()

    def house_prefs(self) -> dict[str, Any]:
        return {**PREF_DEFAULTS, **self._house}

    def _make_custom(self, area_id: str, group: str) -> None:
        """A block goes "sur mesure": it starts from the house values."""
        custom = self._custom.setdefault(area_id, [])
        if group in custom:
            return
        custom.append(group)
        house = self.house_prefs()
        stored = self._prefs.setdefault(area_id, {})
        for key in PREF_GROUPS[group]:
            stored[key] = house[key]

    def set_custom(self, area_id: str, group: str, custom: bool) -> None:
        if group not in PREF_GROUPS:
            raise ValueError(f"Bloc inconnu : {group}")
        if custom:
            self._make_custom(area_id, group)
        elif group in self._custom.get(area_id, []):
            self._custom[area_id].remove(group)
        self._save()
        self._refresh_engine(area_id)

    def set_house_prefs(self, changes: dict[str, Any]) -> None:
        unknown = [k for k in changes if k not in GROUP_OF]
        if unknown:
            raise ValueError(f"Réglage non commun à la maison : {unknown[0]}")
        values = validate_prefs(self._house, changes)
        self._house = {k: values[k] for k in GROUP_OF if k in self._house or k in changes}
        self._save()
        for area_id in list(self.engines):
            self._refresh_engine(area_id)

    def reset_house_prefs(self, keys: list[str]) -> None:
        unknown = [k for k in keys if k not in GROUP_OF]
        if unknown:
            raise ValueError(f"Réglage non commun à la maison : {unknown[0]}")
        for key in keys:
            self._house.pop(key, None)
        self._save()
        for area_id in list(self.engines):
            self._refresh_engine(area_id)

    def _refresh_engine(self, area_id: str) -> None:
        if engine := self.engines.get(area_id):
            engine.evaluate()
            engine._changed()

    def set_prefs(self, area_id: str, changes: dict[str, Any]) -> None:
        for key in changes:
            if key in GROUP_OF:
                self._make_custom(area_id, GROUP_OF[key])
        current = self._prefs.get(area_id, {})
        values = validate_prefs({k: v for k, v in current.items() if k not in ("zones", "white_sim")}, changes)
        self._prefs[area_id] = {**values, "zones": current.get("zones", {}), "white_sim": current.get("white_sim", {})}
        self._save()
        if engine := self.engines.get(area_id):
            engine.evaluate()
            engine._changed()

    def remember_level(self, area_id: str, profile: Profile, level: float) -> None:
        prefs = self._prefs.setdefault(area_id, {})
        prefs["standard_power" if profile is Profile.STANDARD else "sleep_power"] = int(round(level))
        self._save()

    def save_engine_state(self, area_id: str, state: dict[str, Any]) -> None:
        self._engine_state[area_id] = {k: state[k] for k in ("control", "on", "ambiance", "profile", "suspended", "asleep", "wake_done",
                                                     "covers_override", "covers_ramp", "t_kind", "t_end", "wake_exit_at", "auto_level",
                                                     "auto_source", "auto_lux_part", "auto_lux", "power_manual", "trigger") if k in state}
        self._save()

    def notify(self) -> None:
        self._notify()

    # ------------------------------------------------------------ journal
    async def _load_journal(self) -> None:
        """Last 48 h of each room's decisions, as saved before the restart."""
        try:
            data = await self._journal_store.async_load() or {}
        except Exception:  # noqa: BLE001 - a broken journal file must not stop the rooms
            data = {}
        limit = dt_util.now() - JOURNAL_KEEP
        self._stored_journal = {}
        rooms = data.get("rooms") if isinstance(data, dict) else None
        for area_id, entries in (rooms.items() if isinstance(rooms, dict) else []):
            kept = []
            for entry in entries if isinstance(entries, list) else []:
                at = dt_util.parse_datetime(entry.get("at", "")) if isinstance(entry, dict) else None
                if at is not None and at >= limit and isinstance(entry.get("text"), str):
                    kept.append(entry)
            if kept:
                self._stored_journal[area_id] = kept[:JOURNAL_MAX]

    def trace(self):
        """The 48 h diagnostic trace (None before the Diagnostic module starts)."""
        diagnostic = self.runtime.modules.get("diagnostic")
        return getattr(diagnostic, "trace_log", None)

    def managed_lamps(self) -> dict[str, str]:
        """entity_id -> area_id of every lamp confirmed in a managed room."""
        lamps: dict[str, str] = {}
        for room in self.rooms():
            if room.managed:
                for eq in active_equipment(room, Kind.LIGHT):
                    lamps[eq.entity.entity_id] = room.area.id
        return lamps

    def stored_journal(self, area_id: str) -> list[dict[str, Any]]:
        """Saved journal of a room (newest first), handed once to its new engine."""
        return self._stored_journal.pop(area_id, [])

    def _journal_data(self) -> dict[str, Any]:
        rooms = {area_id: list(engine.journal) for area_id, engine in self.engines.items() if engine.journal}
        # A room whose engine is not running (yet) keeps its saved lines.
        for area_id, entries in self._stored_journal.items():
            rooms.setdefault(area_id, entries)
        return {"rooms": rooms}

    def journal_changed(self) -> None:
        """A journal line was added (or the journal cleared): save it soon, and tell
        the open Historique / Diagnostic views (the push is debounced)."""
        self._journal_store.async_delay_save(self._journal_data, JOURNAL_SAVE_DELAY_S)
        self._notify()

    def history(self, area_id: str) -> dict[str, Any]:
        """The room's Historique: what happened and why, newest first (every user)."""
        engine = self._engine(area_id)
        area = ar.async_get(self.hass).async_get_area(area_id)
        return {
            "area_id": area_id,
            "name": area.name if area else area_id,
            "now": dt_util.now().isoformat(),
            "simulating": self.simulating(),
            "keep_hours": int(JOURNAL_KEEP.total_seconds() // 3600),
            "entries": list(engine.journal),
        }

    async def async_try_theme(self, area_id: str, theme: dict[str, Any]) -> None:
        """Ambiance editor: show a draft in one room for a while."""
        await self._engine(self._room(area_id).area.id).async_try_theme(theme)

    async def async_end_trial(self, area_id: str) -> None:
        """Ambiance editor: « Essayer » switched off, the room's light comes back."""
        await self._engine(self._room(area_id).area.id).async_end_trial()

    def _engine(self, area_id: str) -> RoomEngine:
        engine = self.engines.get(area_id)
        if engine is None:
            raise ValueError("Cette pièce n'est pas gérée par Avantium")
        return engine

    async def async_stop(self) -> None:
        for unsub in self._unsubs:
            unsub()
        self._unsubs.clear()
        if self._batt_unsub is not None:
            self._batt_unsub()
            self._batt_unsub = None
        self._stop_air()
        self._stop_leaks()
        for engine in self.engines.values():
            engine.async_stop()
        await self._journal_store.async_save(self._journal_data())
        self.engines.clear()
        self._listeners.clear()

    @callback
    def _async_registry_changed(self, event: Event) -> None:
        if event.event_type == ar.EVENT_AREA_REGISTRY_UPDATED and event.data.get("action") == "remove":
            self._purge(event.data.get("area_id"))
        self._rooms = None
        self._sync_engines()
        self._watch_batteries()
        self._watch_air()
        self._watch_leaks()
        self._notify()

    def add_listener(self, listener: Callable[[], None]) -> Callable[[], None]:
        self._listeners.append(listener)

        def remove() -> None:
            if listener in self._listeners:
                self._listeners.remove(listener)

        return remove

    def _notify(self) -> None:
        for listener in list(self._listeners):
            listener()

    # ----------------------------------------------------------- batteries
    def _load_batteries(self, stored: Any) -> None:
        stored = stored if isinstance(stored, dict) else {}
        try:
            threshold = batteries.validate_threshold(stored.get("threshold", batteries.DEFAULT_THRESHOLD))
        except ValueError:
            threshold = batteries.DEFAULT_THRESHOLD
        devices = {}
        for item_id, own in (stored.get("devices") or {}).items():
            try:
                devices[str(item_id)] = {k: v for k, v in batteries.validate_settings(dict(own or {})).items() if v not in (None, "")}
            except (ValueError, TypeError):
                continue
        self._batt = {
            "threshold": threshold,
            "devices": {k: v for k, v in devices.items() if v},
            "replaced": {str(k): str(v) for k, v in (stored.get("replaced") or {}).items()},
            "levels": {str(k): v for k, v in (stored.get("levels") or {}).items() if isinstance(v, (int, float))},
            "acked": [str(k) for k in (stored.get("acked") or [])],
        }

    def _collect_batteries(self) -> list[batteries.BatteryEntity]:
        """Every entity that tells about a battery, diagnostic ones included."""
        dev_reg = dr.async_get(self.hass)
        found: list[batteries.BatteryEntity] = []
        for entry in er.async_get(self.hass).entities.values():
            if entry.disabled_by or platform_of(entry) == DOMAIN:
                continue
            domain = entry.entity_id.split(".", 1)[0]
            role = batteries.role_of(domain, entry.device_class or entry.original_device_class, entry.entity_id, entry.platform)
            if role is None:
                continue
            device = dev_reg.async_get(entry.device_id) if entry.device_id else None
            state = self.hass.states.get(entry.entity_id)
            found.append(batteries.BatteryEntity(
                entity_id=entry.entity_id,
                role=role,
                state=state.state if state else None,
                device_id=entry.device_id,
                area_id=entry.area_id or (device.area_id if device else None),
                device_name=(device.name_by_user or device.name) if device and (device.name_by_user or device.name)
                else (state.name if state else entry.name or entry.original_name or entry.entity_id),
                model=" ".join(x for x in ((device.manufacturer or ""), (device.model or "")) if x) if device else "",
                platform=entry.platform,
            ))
        return found

    def battery_items(self) -> list[dict[str, Any]]:
        """Devices on cells or battery, everywhere in the house, with their status."""
        found = self._collect_batteries()
        items = batteries.build(found, self._batt["devices"], self._batt["threshold"],
                                self._batt_alerts, self._batt["replaced"], frozenset(self._batt["acked"]))
        self._batt_alerts = frozenset(i["id"] for i in items if i["status"] in batteries.ALERTS)
        self._batt_ids = {e.entity_id: e.device_id or e.entity_id for e in found}
        return items

    @callback
    def _watch_batteries(self) -> None:
        """Follow the battery entities: the room bubbles appear and go by themselves."""
        found = self._collect_batteries()
        self._batt_ids = {e.entity_id: e.device_id or e.entity_id for e in found}
        watched = tuple(sorted(e.entity_id for e in found if e.role in ("level", "low", "charging")))
        if watched == self._batt_watched and self._batt_unsub is not None:
            return
        if self._batt_unsub is not None:
            self._batt_unsub()
            self._batt_unsub = None
        self._batt_watched = watched
        if watched:
            self._batt_unsub = async_track_state_change_event(self.hass, list(watched), self._battery_changed)

    @callback
    def _battery_changed(self, event: Event) -> None:
        old, new = event.data.get("old_state"), event.data.get("new_state")
        if new is None or (old is not None and old.state == new.state):
            return  # attributes only: nothing a bubble shows
        item_id = self._batt_ids.get(new.entity_id)
        if item_id in self._batt["acked"] and new.state not in ("unavailable", "unknown"):
            self._batt["acked"].remove(item_id)  # a fresh report: it speaks for itself again
            self._save()
        if item_id and (new.attributes.get("device_class") == "battery") and new.entity_id.startswith("sensor."):
            try:
                level = float(new.state)
            except ValueError:
                level = None
            if level is not None:
                previous = self._batt["levels"].get(item_id)
                if batteries.replacement(previous, level):
                    self._batt["replaced"][item_id] = batteries.iso(dt_util.now())
                if previous != round(level):
                    self._batt["levels"][item_id] = round(level)
                    self._save()
        self._notify()

    # ------------------------------------------------------------ discovery
    def _collect(self) -> tuple[list[AreaInfo], list[EntityInfo]]:
        area_reg = ar.async_get(self.hass)
        dev_reg = dr.async_get(self.hass)
        ent_reg = er.async_get(self.hass)
        areas = [
            AreaInfo(area.id, area.name, frozenset(area.labels), area.icon)
            for area in area_reg.async_list_areas()
        ]
        entities: list[EntityInfo] = []
        for entry in ent_reg.entities.values():
            if entry.disabled_by or entry.entity_category is not None:
                continue
            area_id = entry.area_id
            if area_id is None and entry.device_id and (device := dev_reg.async_get(entry.device_id)):
                area_id = device.area_id
            state = self.hass.states.get(entry.entity_id)
            entities.append(EntityInfo(
                entity_id=entry.entity_id,
                registry_id=entry.id,
                name=state.name if state else (entry.name or entry.original_name or entry.entity_id),
                area_id=area_id,
                labels=frozenset(entry.labels),
                device_class=entry.device_class or entry.original_device_class,
                platform=platform_of(entry),
                available=state is not None and state.state != "unavailable",
                attributes=dict(state.attributes) if state else {},
            ))
        return areas, entities

    def rooms(self) -> list[Room]:
        if self._rooms is None:
            self._rooms = discover(*self._collect(), own_platform=DOMAIN)
        return self._rooms

    def _room(self, area_id: str) -> Room:
        for room in self.rooms():
            if room.area.id == area_id:
                return room
        raise ValueError(f"Pièce inconnue : {area_id}")

    def managed_rooms(self) -> list[Room]:
        return [room for room in self.rooms() if room.managed]

    # --------------------------------------------------------------- labels
    def _existing_label(self, key: str) -> str | None:
        label_reg = lr.async_get(self.hass)
        for label_id in sorted(LABELS_BY_KEY[key].ids):
            if label_reg.async_get_label(label_id):
                return label_id
        return None

    def _ensure_label(self, key: str) -> str:
        if label_id := self._existing_label(key):
            return label_id
        spec = LABELS_BY_KEY[key]
        entry = lr.async_get(self.hass).async_create(
            spec.name, color=spec.color, icon=spec.icon, description=spec.description
        )
        return entry.label_id

    def _set_area_label(self, area_id: str, key: str, on: bool) -> None:
        area_reg = ar.async_get(self.hass)
        area = area_reg.async_get_area(area_id)
        if area is None:
            raise ValueError(f"Pièce inconnue : {area_id}")
        labels = set(area.labels) - LABELS_BY_KEY[key].ids
        if on:
            labels.add(self._ensure_label(key))
        if labels != set(area.labels):
            area_reg.async_update(area_id, labels=labels)

    def _set_entity_role(self, entity_id: str, role: str | None) -> None:
        """role: a Role value, "excluded", or None to remove Avantium's role."""
        ent_reg = er.async_get(self.hass)
        entry = ent_reg.async_get(entity_id)
        if entry is None:
            raise ValueError(f"Entité inconnue : {entity_id}")
        if role is not None and role != "excluded" and role not in Role.__members__.values():
            raise ValueError(f"Rôle inconnu : {role}")
        labels = set(entry.labels) - _ROLE_LABEL_IDS
        if role is not None:
            labels.add(self._ensure_label(role if role == "excluded" else Role(role)))
        if labels != set(entry.labels):
            ent_reg.async_update_entity(entity_id, labels=labels)

    def _assign_entity(self, entity_id: str, area_id: str, role: str | None) -> None:
        """Put an entity in a room (if it lives elsewhere) and give it a role."""
        if ar.async_get(self.hass).async_get_area(area_id) is None:
            raise ValueError(f"Pièce inconnue : {area_id}")
        ent_reg = er.async_get(self.hass)
        entry = ent_reg.async_get(entity_id)
        if entry is None:
            raise ValueError(f"Entité inconnue : {entity_id}")
        if not role or role == "excluded":
            raise ValueError("Choisissez un rôle pour cet équipement.")
        current = entry.area_id
        if current is None and entry.device_id:
            device = dr.async_get(self.hass).async_get(entry.device_id)
            current = device.area_id if device else None
        if current != area_id:
            ent_reg.async_update_entity(entity_id, area_id=area_id)
        self._set_entity_role(entity_id, role)
        self._rooms = None

    # ------------------------------------------------------------- backup
    def labels_backup(self) -> dict[str, Any]:
        """Managed rooms, bedrooms and equipment roles: they live in HA labels, not in the store."""
        areas: dict[str, dict[str, bool]] = {}
        for area in ar.async_get(self.hass).async_list_areas():
            flags = {key: bool(set(area.labels) & LABELS_BY_KEY[key].ids) for key in ("managed", "bedroom")}
            if any(flags.values()):
                areas[area.id] = flags
        entities: dict[str, str] = {}
        role_specs = [spec for spec in LABELS if spec.key not in ("managed", "bedroom")]
        for entry in er.async_get(self.hass).entities.values():
            if not entry.labels & _ROLE_LABEL_IDS:
                continue
            spec = next((sp for sp in role_specs if entry.labels & sp.ids), None)
            if spec is not None:
                entities[entry.entity_id] = str(spec.key)
        return {"areas": areas, "entities": entities}

    def restore_labels(self, data: dict[str, Any]) -> dict[str, list[str]]:
        """Put the labels of a backup back; what this house does not have is skipped and listed."""
        areas = data.get("areas") if isinstance(data.get("areas"), dict) else {}
        entities = data.get("entities") if isinstance(data.get("entities"), dict) else {}
        area_reg = ar.async_get(self.hass)
        missing: dict[str, list[str]] = {"areas": [], "entities": []}
        for area in area_reg.async_list_areas():
            flags = areas.get(area.id) or {}
            for key in ("managed", "bedroom"):
                self._set_area_label(area.id, key, bool(flags.get(key)))
        missing["areas"] = [a for a in areas if area_reg.async_get_area(a) is None]
        ent_reg = er.async_get(self.hass)
        for entry in list(ent_reg.entities.values()):
            if entry.labels & _ROLE_LABEL_IDS and entry.entity_id not in entities:
                self._set_entity_role(entry.entity_id, None)
        for entity_id, role in entities.items():
            if ent_reg.async_get(entity_id) is None:
                missing["entities"].append(entity_id)
                continue
            try:
                self._set_entity_role(entity_id, role)
            except ValueError:
                missing["entities"].append(entity_id)
        self._rooms = None
        return missing

    # -------------------------------------------------------------- updates
    async def async_update(self, changes: dict[str, Any]) -> dict[str, Any]:
        action = changes.get("action")
        if action == "create_labels":
            for spec in LABELS:
                self._ensure_label(spec.key)
        elif action == "manage_area":
            self._set_area_label(changes["area_id"], "managed", bool(changes.get("managed", True)))
            if not changes.get("managed", True):
                self._set_area_label(changes["area_id"], "bedroom", False)
                self._forget(changes["area_id"])
        elif action == "set_bedroom":
            self._set_area_label(changes["area_id"], "bedroom", bool(changes.get("bedroom", True)))
        elif action == "assign_entity":
            self._assign_entity(changes["entity_id"], changes["area_id"], changes.get("role"))
        elif action == "apply_labels":
            for item in changes.get("assignments", []):
                self._set_entity_role(item["entity_id"], item.get("role"))
        elif action == "validate_room":
            self._rooms = None
            room = self._room(changes["area_id"])
            if not room.managed:
                raise ValueError("Ajoutez d'abord la pièce à Avantium.")
            if any(c.level is Level.BLOCKING for c in room_checks(room)):
                raise ValueError("La pièce a encore un point bloquant.")
            self._validated[room.area.id] = {
                "at": dt_util.now().isoformat(timespec="seconds"),
                "roles": role_map(room),
            }
            self._save()
        elif action == "set_prefs":
            self.set_prefs(self._room(changes["area_id"]).area.id, changes.get("changes", {}))
        elif action in ("set_zone", "reset_zone"):
            room = self._room(changes["area_id"])
            eq = self._equipment(room, changes["entity_id"])
            prefs = self._prefs.setdefault(room.area.id, {})
            zones = prefs.setdefault("zones", {})
            if action == "reset_zone":
                zones.pop(eq.entity.registry_id, None)
            else:
                profile = Profile(changes["profile"])
                zone = validate_zone(changes["ratio"], changes["threshold"])
                zones.setdefault(eq.entity.registry_id, {})[str(profile)] = [zone.ratio, zone.threshold]
            self._save()
        elif action == "set_white_sim":
            # Hardware: a colour lamp without adjustable white shows the room's
            # temperatures by mixing its channels (admin only).
            room = self._room(changes["area_id"])
            eq = self._equipment(room, changes["entity_id"])
            sims = self._prefs.setdefault(room.area.id, {}).setdefault("white_sim", {})
            if not changes.get("enabled", True):
                sims.pop(eq.entity.registry_id, None)
            else:
                if not white_sim_capable(self.hass.states.get(eq.entity.entity_id)):
                    raise ValueError("Cette lampe a déjà un blanc réglable, ou pas de couleur")
                led = changes.get("white_led_k", 0)
                if led not in WHITE_LED_CHOICES:
                    raise ValueError("LED blanche : 0 (aucune), 2700, 3000, 4000, 5000 ou 6500 K")
                sims[eq.entity.registry_id] = led
            self._save()
        elif action == "dimmer":
            room = self._room(changes["area_id"])
            level = changes.get("level")
            if isinstance(level, bool) or not isinstance(level, (int, float)) or not 0 <= level <= 100:
                raise ValueError("Le variateur va de 0 à 100 %")
            profile = Profile(changes.get("profile", Profile.STANDARD))
            engine = self._engine(room.area.id)
            if engine.profile() is not profile:
                engine.state["profile"] = str(profile)
            await engine.async_turn_on(float(level))
        elif action == "power":
            engine = self._engine(self._room(changes["area_id"]).area.id)
            if changes.get("on"):
                await engine.async_turn_on()
            else:
                await engine.async_turn_off()
        elif action == "room_control":
            engine = self._engine(self._room(changes["area_id"]).area.id)
            await engine.async_set(**{k: changes[k] for k in ("control", "ambiance", "profile") if k in changes})
        elif action == "reset_prefs":
            area_id = self._room(changes["area_id"]).area.id
            keys = changes.get("keys") or []
            unknown = [k for k in keys if k not in PREF_DEFAULTS]
            if unknown:
                raise ValueError(f"Réglage inconnu : {unknown[0]}")
            if changes.get("zones"):
                self._prefs.setdefault(area_id, {})["zones"] = {}
            # A grouped block goes back to the house values; other keys to the defaults.
            for group in {GROUP_OF[k] for k in keys if k in GROUP_OF}:
                if group in self._custom.get(area_id, []):
                    self._custom[area_id].remove(group)
            self.set_prefs(area_id, {k: PREF_DEFAULTS[k] for k in keys if k not in GROUP_OF})
        elif action == "automations":
            await self._engine(self._room(changes["area_id"]).area.id).async_set_automations(bool(changes.get("on")))
        elif action == "auto_power":
            await self._engine(self._room(changes["area_id"]).area.id).async_set_auto_power(bool(changes.get("on")))
        elif action == "reevaluate":
            # One room, or the whole house (admin) without area_id.
            if changes.get("area_id"):
                engines = [self._engine(self._room(changes["area_id"]).area.id)]
            else:
                engines = list(self.engines.values())
            for engine in engines:
                await engine.async_reevaluate()
        elif action == "set_custom":
            self.set_custom(self._room(changes["area_id"]).area.id, str(changes.get("group")), bool(changes.get("custom")))
        elif action == "set_appearance":
            self._appearance = validate_appearance(self._appearance, changes.get("changes", {}))
            self._save()
        elif action == "reset_appearance":
            self._appearance = dict(APPEARANCE_DEFAULTS)
            self._save()
        elif action == "set_my_appearance":
            user_id = changes.get("user_id")
            if not user_id:
                raise ValueError("Utilisateur inconnu")
            # A first personal style starts from the house style.
            base = self._user_appearance.get(user_id, self._appearance)
            self._user_appearance[user_id] = validate_appearance(base, changes.get("changes", {}))
            self._save()
        elif action == "reset_my_appearance":
            if self._user_appearance.pop(str(changes.get("user_id")), None) is not None:
                self._save()
        elif action == "set_house_prefs":
            self.set_house_prefs(changes.get("changes", {}))
            for engine in self.engines.values():
                await engine.async_apply()
        elif action == "reset_house_prefs":
            self.reset_house_prefs(list(changes.get("keys") or []))
            for engine in self.engines.values():
                await engine.async_apply()
        elif action == "cover":
            engine = self._engine(self._room(changes["area_id"]).area.id)
            await engine.covers.async_manual(str(changes.get("service")), changes.get("position"), changes.get("entity_id"))
        elif action == "screen":
            engine = self._engine(self._room(changes["area_id"]).area.id)
            await engine.screens.async_command(str(changes.get("service")), changes.get("position"), changes.get("entity_id"))
        elif action == "resume_covers":
            engine = self._engine(self._room(changes["area_id"]).area.id)
            await engine.covers.async_resume()
        elif action == "set_ambiance_order":
            area_id = self._room(changes["area_id"]).area.id
            order = changes.get("order") or []
            if not isinstance(order, list) or not all(isinstance(i, str) for i in order):
                raise ValueError("order doit être une liste d'identifiants d'ambiance")
            order = list(dict.fromkeys(order))[:64]
            if order:
                self._order[area_id] = order
            else:
                self._order.pop(area_id, None)
            self._save()
            self._notify()
        elif action == "set_ambiance_hidden":
            area_id = self._room(changes["area_id"]).area.id
            hidden = changes.get("hidden") or []
            if not isinstance(hidden, list) or not all(isinstance(i, str) for i in hidden):
                raise ValueError("hidden doit être une liste d'identifiants d'ambiance")
            hidden = list(dict.fromkeys(hidden))[:64]
            if len([a for a in self.ambiances() if a["id"] not in hidden]) < 1:
                raise ValueError("Gardez au moins une ambiance pour la pièce")
            if hidden:
                self._hidden[area_id] = hidden
            else:
                self._hidden.pop(area_id, None)
            self._save()
            self._notify()
        elif action == "sleep":
            room = self._room(changes["area_id"])
            engine = self._engine(room.area.id)
            if changes.get("on"):
                await engine.async_start_sleep()
            else:
                await engine.async_stop_sleep()
        elif action == "set_presence":
            room = self._room(changes["area_id"])
            present = changes.get("present")
            if present is None:
                self._presence.pop(room.area.id, None)
            elif isinstance(present, bool) or present == "planning":
                self._presence[room.area.id] = present
            else:
                raise ValueError("present doit être vrai, faux, planning ou vide")
            self._save()
            if engine := self.engines.get(room.area.id):
                engine.evaluate()
        elif action == "set_schedule":
            room = self._room(changes["area_id"])
            self._schedules[room.area.id] = schedule.validate(changes.get("schedule"))
            self._save()
            if engine := self.engines.get(room.area.id):
                engine.evaluate()
        elif action == "set_command":
            room = self._room(changes["area_id"])
            entity_id = str(changes.get("entity_id"))
            if not any(eq.entity.entity_id == entity_id for eq in active_equipment(room, Kind.COMMAND)):
                raise ValueError("Cette commande n'appartient pas à la pièce")
            mapping = validate_mapping(changes.get("mapping"))
            per = self._commands.setdefault(room.area.id, {})
            if mapping:
                per[entity_id] = mapping
            else:
                per.pop(entity_id, None)
            self._save()
        elif action == "set_battery":
            # Hardware: cells or battery, reference, own threshold (admin only).
            item_id = str(changes.get("id") or "")
            if item_id not in set(self._batt_ids.values()):
                raise ValueError("Appareil à pile inconnu")
            own = {**self._batt["devices"].get(item_id, {}), **batteries.validate_settings(changes.get("changes") or {})}
            own = {k: v for k, v in own.items() if v not in (None, "")}
            if own:
                self._batt["devices"][item_id] = own
            else:
                self._batt["devices"].pop(item_id, None)
            self._save()
        elif action == "set_battery_threshold":
            self._batt["threshold"] = batteries.validate_threshold(changes.get("threshold"))
            self._save()
        elif action == "battery_replaced":
            item_id = str(changes.get("id") or "")
            if item_id not in set(self._batt_ids.values()):
                raise ValueError("Appareil à pile inconnu")
            # Done by hand: the bubble goes until the device reports again.
            self._batt["replaced"][item_id] = batteries.iso(dt_util.now())
            if item_id not in self._batt["acked"]:
                self._batt["acked"].append(item_id)
            self._save()
        elif action in AIR_ACTIONS:
            await self._air_action(action, changes)
        elif action == "invalidate_room":
            self._forget(changes["area_id"])
        else:
            raise ValueError(f"Action inconnue : {action}")
        self._rooms = None
        self._sync_engines()
        if action in ("set_prefs", "set_custom", "reset_prefs", "set_zone", "reset_zone", "set_white_sim") and (engine := self.engines.get(changes["area_id"])):
            await engine.async_apply()
            engine.evaluate()
        self._notify()
        return self.snapshot()

    def _equipment(self, room: Room, entity_id: str) -> Equipment:
        for eq in room.equipment:
            if eq.entity.entity_id == entity_id:
                return eq
        raise ValueError(f"Équipement inconnu dans la pièce : {entity_id}")

    # --------------------------------------------------------- light engine
    def prefs(self, area_id: str) -> dict[str, Any]:
        stored = self._prefs.get(area_id, {})
        custom = self._custom.get(area_id, [])
        own = {k: v for k, v in stored.items() if k not in ("zones", "white_sim") and (k not in GROUP_OF or GROUP_OF[k] in custom)}
        return {**self.house_prefs(), **own}

    def _zone(self, area_id: str, eq: Equipment, profile: Profile):
        stored = self._prefs.get(area_id, {}).get("zones", {}).get(eq.entity.registry_id)
        return zone_setting(str(eq.classification.role), stored, profile)

    def _reference(self) -> int:
        natural = self.runtime.modules.get("natural_light")
        return getattr(natural, "published_kelvin", None) or DEFAULT_REFERENCE_K

    def room_kelvin(self, area_id: str, level: float, profile: Profile, kelvin_override: int | None = None) -> int:
        """Colour temperature the room applies at ``level`` (before each lamp's own limits)."""
        prefs = self.prefs(area_id)
        if profile is Profile.SLEEP:
            kelvin = prefs["sleep_kelvin"]
        elif kelvin_override is not None:
            kelvin = kelvin_override
        elif prefs["dimmer_temperature"]:
            kelvin = local_temperature(
                self._reference(), level, prefs["neutral_pct"], prefs["warm_offset_k"], prefs["cool_offset_k"]
            )
        else:
            kelvin = self._reference()
        return clamp_kelvin(kelvin, prefs)

    def room_targets(
        self, room: Room, level: float, profile: Profile, kelvin_override: int | None = None
    ) -> list[dict[str, Any]]:
        """What each active lamp of the room should receive for ``level``."""
        prefs = self.prefs(room.area.id)
        ceiling = 100 if profile is Profile.STANDARD else prefs["sleep_ceiling"]
        kelvin = self.room_kelvin(room.area.id, level, profile, kelvin_override)
        targets = []
        for eq in active_equipment(room, Kind.LIGHT):
            power = zone_power(level, self._zone(room.area.id, eq, profile), ceiling)
            state = self.hass.states.get(eq.entity.entity_id)
            attrs = state.attributes if state else {}
            lamp_k = None
            if "color_temp" in (attrs.get("supported_color_modes") or []):
                low = attrs.get("min_color_temp_kelvin") or kelvin
                high = attrs.get("max_color_temp_kelvin") or kelvin
                lamp_k = max(low, min(high, kelvin))
            elif self.white_sim(room.area.id, eq.entity.entity_id) is not None:
                lamp_k = max(SIMULATED_RANGE[0], min(SIMULATED_RANGE[1], kelvin))
            targets.append({
                "entity_id": eq.entity.entity_id,
                "power": round(power, 2),
                "brightness": to_brightness(power),
                "kelvin": lamp_k,
            })
        return targets

    def white_common(self, room: Room) -> list[int] | None:
        """White range every active lamp of the room can show (None: none, or no overlap)."""
        attrs = [self._white_attrs(room.area.id, eq.entity.entity_id, state.attributes)
                 for eq in active_equipment(room, Kind.LIGHT)
                 if (state := self.hass.states.get(eq.entity.entity_id))]
        common = common_range(lamp_ranges(attrs))
        return list(common) if common else None

    def white_sim(self, area_id: str, entity_id: str) -> int | None:
        """White LED temperature of a lamp in simulated white (0: RGB only), None when off."""
        entry = er.async_get(self.hass).async_get(entity_id)
        if entry is None:
            return None
        led = self._prefs.get(area_id, {}).get("white_sim", {}).get(entry.id)
        if led is None or not white_sim_capable(self.hass.states.get(entity_id)):
            return None
        return led

    def _white_attrs(self, area_id: str, entity_id: str, attrs: Any) -> Any:
        """A lamp in simulated white counts as a white lamp of SIMULATED_RANGE."""
        if self.white_sim(area_id, entity_id) is None:
            return attrs
        return {"supported_color_modes": ["color_temp"],
                "min_color_temp_kelvin": SIMULATED_RANGE[0], "max_color_temp_kelvin": SIMULATED_RANGE[1]}

    def _purge(self, area_id: str | None) -> None:
        """A deleted area leaves nothing behind (its engine stops in _sync_engines)."""
        if not area_id:
            return
        for store in (self._validated, self._prefs, self._custom, self._presence, self._engine_state, self._schedules, self._recent, self._order, self._hidden):
            store.pop(area_id, None)
        self._save()

    def _forget(self, area_id: str) -> None:
        if self._validated.pop(area_id, None) is not None:
            self._save()

    def _save(self) -> None:
        self.runtime.store.save_section(self.key, {
            "validated": self._validated, "prefs": self._prefs,
            "presence": self._presence, "state": self._engine_state,
            "schedules": self._schedules, "recent": self._recent,
            "order": self._order, "hidden": self._hidden, "commands": self._commands,
            "house": self._house, "custom": self._custom,
            "appearance": self._appearance,
            "user_appearance": self._user_appearance,
            "batteries": self._batt,
            "air": self._air,
        })

    def for_user(self, snapshot: dict[str, Any], user_id: str | None) -> dict[str, Any]:
        """The snapshot as one user sees it: their own card style, if they chose one."""
        own = self._user_appearance.get(user_id or "")
        house = snapshot.get("appearance", dict(self._appearance))
        return {
            **snapshot,
            "appearance_house": house,
            "my_appearance": dict(own) if own else None,
            "appearance_users": len(self._user_appearance),
            "appearance": dict(own) if own else house,
        }

    def command_mapping(self, area_id: str, entity_id: str) -> dict[str, str]:
        """Gestures chosen by hand for a control (the others use their default)."""
        return dict(self._commands.get(area_id, {}).get(entity_id, {}))

    def note_ambiance(self, area_id: str, ambiance: str) -> None:
        """Remember an ambiance chosen in the room (for the dashboard's recent tiles)."""
        recent = [a for a in self._recent.get(area_id, []) if a != ambiance]
        self._recent[area_id] = [ambiance, *recent][:RECENT_MAX]
        self._save()

    # ------------------------------------------------------------ snapshot
    def validation(self, room: Room) -> str:
        """non_validee, validee, or a_revalider when a confirmed equipment changed since.

        Only what was validated counts: a validated equipment that disappeared or
        changed role. Equipment confirmed later, or new suggestions, are not a
        reason to validate again (they show as "nouveautés").
        """
        stored = self._validated.get(room.area.id)
        if not stored:
            return "non_validee"
        current = role_map(room)
        changed = any(current.get(rid) != role for rid, role in (stored.get("roles") or {}).items())
        return "a_revalider" if changed else "validee"

    def snapshot(self) -> dict[str, Any]:
        self._rooms = None
        rooms = self.rooms()
        label_reg = lr.async_get(self.hass)
        labels = []
        for spec in LABELS:
            existing = next((i for i in sorted(spec.ids) if label_reg.async_get_label(i)), None)
            labels.append({
                "key": str(spec.key), "name": spec.name, "icon": spec.icon, "color": spec.color,
                "description": spec.description, "label_id": existing, "exists": existing is not None,
            })
        by_area: dict[str, list[dict[str, Any]]] = {}
        for item in self.battery_items():
            if item["area_id"]:
                by_area.setdefault(item["area_id"], []).append(item)
        air_found = self._collect_air()
        self._air_refresh(air_found)
        self._check_unreachable()
        data = [{**self._room_data(room, by_area.get(room.area.id, [])), "air": self._air_room(room.area.id, air_found)} for room in rooms]
        for item in data:
            if not item["managed"]:
                # Not driven by Avantium: only what the Configuration needs.
                for key in ("schedule", "schedule_now"):
                    item.pop(key, None)
        return {
            "labels": labels,
            "missing_labels": sum(not label["exists"] for label in labels),
            "roles": [
                {"key": str(role), "name": ROLE_NAMES[role], "kind": str(ROLE_KIND[role]),
                 "icon": LABELS_BY_KEY[role].icon}
                for role in Role
            ],
            "kinds": KIND_NAMES,
            "ambiances": self.ambiances(),
            "schedule_templates": schedule.TEMPLATES,
            "pref_defaults": self.house_prefs(),
            "factory_defaults": PREF_DEFAULTS,
            "house_prefs": self.house_prefs(),
            "appearance": dict(self._appearance),
            "appearance_defaults": APPEARANCE_DEFAULTS,
            "house_mode": self.house_mode(),
            "clock_minute": (lambda now: now.hour * 60 + now.minute)(self.clock()),
            "pref_groups": PREF_GROUPS,
            "battery_threshold": self._batt["threshold"],
            "battery_range": list(batteries.THRESHOLD_RANGE),
            "air_settings": self.air_settings(),
            "air_candidates": self.air_candidates(air_found),
            "rooms": data,
            "stats": {
                "managed": sum(r["managed"] for r in data),
                "validated": sum(r["validation"] == "validee" for r in data),
                "candidates": sum(r["status"] == "candidate" for r in data),
                "pending": sum(r["pending"] for r in data if r["managed"]),
            },
        }

    def ambiances(self, area_id: str | None = None, keep: str | None = None) -> list[dict[str, Any]]:
        """Naturel, Blanc and the enabled global ambiances.

        With ``area_id``: without the ones this room hides, in its own order;
        ``keep`` (the room's current ambiance) stays listed even when hidden.
        """
        themes_module = self.runtime.modules.get("themes")
        themes = themes_module.enabled() if themes_module else []
        if keep and themes_module and keep not in {t["id"] for t in themes} and (current := themes_module.get(keep)):
            themes = [*themes, current]  # disabled since the room chose it: still shown as current
        listed = self._all_ambiances(themes)
        if area_id is None:
            return listed
        hidden = set(self._hidden.get(area_id, [])) - {keep}
        order = {aid: i for i, aid in enumerate(self._order.get(area_id, []))}
        shown = [a for a in listed if a["id"] not in hidden]
        return sorted(shown, key=lambda a: order.get(a["id"], len(order))) or listed

    @staticmethod
    def _all_ambiances(themes: list[dict[str, Any]]) -> list[dict[str, Any]]:
        return [
            {"id": NATUREL, "name": "Naturel", "icon": "mdi:white-balance-sunny", "color": "#ffcc80",
             "palette": ["#ff9e4f", "#ffcc80", "#fff1dc", "#dfe9ff"]},
            {"id": BLANC, "name": "Blanc", "icon": "mdi:lightbulb-on-outline", "color": "#e0e0e0",
             "palette": ["#ffe2bd", "#fff6ec", "#f2f5ff"]},
            *({"id": t["id"], "name": t["name"], "icon": t["icon"], "color": t["color"],
               "palette": list((t.get("rgb") or {}).get("colors") or [t["color"]])} for t in themes),
        ]

    def _room_data(self, room: Room, battery_items: list[dict[str, Any]] | None = None) -> dict[str, Any]:
        lights = [eq for eq in room.equipment if eq.classification.role and ROLE_KIND[eq.classification.role] is Kind.LIGHT]
        if room.managed:
            status = "geree"
        elif lights:
            status = "candidate"
        else:
            status = "autre"
        counts = {str(kind): len(active_equipment(room, kind)) for kind in Kind}
        stored = self._validated.get(room.area.id) or {}
        return {
            "area_id": room.area.id,
            "name": room.area.name,
            "managed": room.managed,
            "bedroom": room.bedroom,
            "icon": room.area.icon,  # the area's own icon in Home Assistant
            "status": status,
            "validation": self.validation(room),
            "validated_at": stored.get("at"),
            "counts": counts,
            "pending": len(pending_equipment(room)),
            "checks": [{"level": str(c.level), "text": c.text} for c in room_checks(room)],
            "equipment": [self._equipment_data(eq, room) for eq in room.equipment],
            "prefs": self.prefs(room.area.id),
            "custom_groups": list(self._custom.get(room.area.id, [])),
            "reference_k": self._reference(),
            "white_common": self.white_common(room),
            "manual_presence": self._presence.get(room.area.id),
            "recent_ambiances": self._recent.get(room.area.id, []),
            "ambiance_order": self._order.get(room.area.id, []),
            "ambiance_hidden": self._hidden.get(room.area.id, []),
            "schedule": self.schedule(room.area.id),
            "schedule_saved": self.has_schedule(room.area.id),
            "schedule_now": schedule.status(self.schedule(room.area.id), dt_util.now()),
            "engine": engine.snapshot() if (engine := self.engines.get(room.area.id)) else None,
            "engine_entities": [e.entity_id for e in self._room_entities.get(room.area.id, []) if e.entity_id],
            "device_id": self._room_device_id(room.area.id),
            "curve_step": CURVE_STEP,
            "batteries": battery_items or [],
            "battery_alert": batteries.summary(battery_items or []),
            "leaks": self._leak_room(room),
            "unreachable": self.unreachable_room(room.area.id),
            "windows": self._window_room(room),
        }

    def _room_device_id(self, area_id: str) -> str | None:
        """Id of the room's own device (HA 2026.3+ lookup, older HA fallback)."""
        reg = dr.async_get(self.hass)
        identifier = (DOMAIN, f"room_{area_id}")
        if hasattr(reg, "async_get_device_by_identifier"):
            device = reg.async_get_device_by_identifier(identifier, self.runtime.entry.entry_id)
        else:  # HA before the per-entry lookups: async_get_devices does not exist either
            device = next((d for d in reg.devices.values() if identifier in d.identifiers), None)
        return device.id if device else None

    def _equipment_data(self, eq: Equipment, room: Room) -> dict[str, Any]:
        c = eq.classification
        zone = None
        if c.role and ROLE_KIND[c.role] is Kind.LIGHT:
            stored = self._prefs.get(room.area.id, {}).get("zones", {}).get(eq.entity.registry_id) or {}
            prefs = self.prefs(room.area.id)
            zone = {}
            for profile in Profile:
                setting = self._zone(room.area.id, eq, profile)
                ceiling = 100 if profile is Profile.STANDARD else prefs["sleep_ceiling"]
                zone[str(profile)] = {
                    "ratio": setting.ratio,
                    "threshold": setting.threshold,
                    "custom": str(profile) in stored,
                    "curve": [round(zone_power(v, setting, ceiling), 2) for v in range(0, 101, CURVE_STEP)],
                }
        state = self.hass.states.get(eq.entity.entity_id)
        return {
            "entity_id": eq.entity.entity_id,
            "name": eq.entity.name,
            "domain": eq.entity.domain,
            "role": str(c.role) if c.role else None,
            "kind": str(ROLE_KIND[c.role]) if c.role else None,
            "source": str(c.source) if c.source else None,
            "confidence": str(c.confidence),
            "reason": c.reason,
            "excluded": c.excluded,
            "capabilities": list(eq.capabilities),
            "device_class": eq.entity.device_class,
            "available": eq.entity.available,
            "state": state.state if state else None,
            "zone": zone,
            "white_sim": self.white_sim(room.area.id, eq.entity.entity_id),
            "white_sim_capable": white_sim_capable(state),
            "rgbw": bool(state and "rgbw" in (state.attributes.get("supported_color_modes") or [])),
        }

    # -------------------------------------------------------------- entities
    def entities(self, platform: Platform) -> list[Entity]:
        if self._entities is None:
            from .entities import build_entities  # local import: avoids a cycle

            self._entities = build_entities(self)
        return self._entities.get(platform, [])


def white_sim_capable(state: Any) -> bool:
    """A colour lamp without adjustable white: simulated white is possible."""
    modes = set((state.attributes.get("supported_color_modes") or []) if state else [])
    return "color_temp" not in modes and bool(modes & {"hs", "rgb", "rgbw", "rgbww", "xy"})
