"""House module: the Modes Maison (Présent, Absent, Vacances).

The rules are in ``core.house``; this module keeps the mode, listens to the
people and the "return" sensors, closes the shutters at nightfall while away,
reports the openings left open and, in Vacances, lights the rooms along their
weekly habits. The rooms read the mode from here (``RoomsModule.house_mode``).

Ways to change the mode: the panel's pills, the ``avantium-maison-card``,
``select.avantium_mode_maison``, the ``avantium.set_mode_maison`` action (for
automations: smart lock, gate…) and the physical controls' mapping.
"""

from __future__ import annotations

from collections.abc import Callable
from datetime import date, datetime, timedelta
import logging
from typing import Any

from homeassistant.components import persistent_notification
from homeassistant.components.select import SelectEntity
from homeassistant.const import EVENT_STATE_CHANGED, SUN_EVENT_SUNRISE, SUN_EVENT_SUNSET, Platform
from homeassistant.core import CALLBACK_TYPE, Event, callback
from homeassistant.exceptions import ServiceValidationError
from homeassistant.helpers.entity import Entity
from homeassistant.helpers.event import async_call_later, async_track_time_interval
from homeassistant.helpers.sun import get_astral_event_date
from homeassistant.util import dt as dt_util

from ...core import covers as cover_rules, schedule
from ...core.discovery import Kind, Role, active_equipment
from ...core.house import (
    ABSENT,
    MODE_INFO,
    MODES,
    PRESENT,
    VACANCES,
    dark_outside,
    is_away,
    jitter,
    opening_open,
    pick_simulation,
    trigger_active,
    validate_mode,
    validate_settings,
)
from ...entity import AvantiumEntity
from ...module import AvantiumModule

_LOGGER = logging.getLogger(__name__)

TICK = timedelta(minutes=1)
NOTIFICATION_ID = "avantium_ouvertures"
STATE_KEY = "house_state"  # store section of the live mode
VACATION_DEFAULT_DAYS = 7


class HouseModule(AvantiumModule):
    """Owner of the house mode."""

    key = "house"
    user_readable = True
    # Everyday use: change the mode, switch everything off. Settings: administrators.
    user_actions = frozenset({"set_mode", "all_off"})

    def __init__(self, runtime) -> None:
        super().__init__(runtime)
        self.mode = PRESENT
        self.since: str | None = None
        self.until: str | None = None  # Vacances: back to Présent at this time
        self.source: str | None = None  # who changed the mode last
        self.settings: dict[str, Any] = validate_settings({}, {})
        self.sim_lit: list[str] = []  # rooms lit by the presence simulation
        self._listeners: list[Callable[[], None]] = []
        self._unsubs: list[CALLBACK_TYPE] = []
        self._leave_timer: CALLBACK_TYPE | None = None
        self._leave_at: datetime | None = None
        self._last_clock: datetime | None = None
        self._notified: frozenset[str] = frozenset()
        self._busy = False
        self._entities: list[Entity] | None = None

    # ------------------------------------------------------------ lifecycle
    async def async_start(self) -> None:
        # Settings (part of a backup) apart from the live mode (never restored).
        stored = {**self.runtime.store.section(STATE_KEY), "settings": self.runtime.store.section(self.key).get("settings")}
        try:
            self.mode = validate_mode(stored.get("mode", PRESENT))
        except ValueError:
            self.mode = PRESENT
        self.since = stored.get("since")
        self.until = stored.get("until") if self.mode == VACANCES else None
        self.source = stored.get("source")
        try:
            self.settings = validate_settings({}, dict(stored.get("settings") or {}))
        except ValueError:
            self.settings = validate_settings({}, {})
        self.sim_lit = [str(a) for a in stored.get("sim_lit") or []]
        self._unsubs.append(self.hass.bus.async_listen(EVENT_STATE_CHANGED, self._async_state_changed))
        self._unsubs.append(async_track_time_interval(self.hass, self._async_tick, TICK, name="avantium maison"))

    async def async_stop(self) -> None:
        for unsub in self._unsubs:
            unsub()
        self._unsubs.clear()
        self._cancel_leave()
        self._listeners.clear()

    def entities(self, platform: Platform) -> list[Entity]:
        if platform is not Platform.SELECT:
            return []
        if self._entities is None:
            self._entities = [HouseModeSelect(self)]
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
        self.runtime.store.save_section(self.key, {"settings": self.settings})
        self.runtime.store.save_section(STATE_KEY, {
            "mode": self.mode, "since": self.since, "until": self.until, "source": self.source,
            "sim_lit": self.sim_lit,
        })

    # --------------------------------------------------------------- helpers
    def _rooms(self):
        return self.runtime.modules.get("rooms")

    def away(self) -> bool:
        return is_away(self.mode)

    def _clock(self) -> datetime:
        rooms = self._rooms()
        return rooms.clock() if rooms is not None else dt_util.now()

    def openings(self) -> list[dict[str, Any]]:
        """Openings and locks of the managed rooms that are open right now."""
        rooms = self._rooms()
        found = []
        for room in rooms.managed_rooms() if rooms is not None else []:
            for eq in active_equipment(room, Kind.SECURITY):
                state = self.hass.states.get(eq.entity.entity_id)
                domain = eq.entity.entity_id.split(".", 1)[0]
                if state is None or not opening_open(domain, state.state):
                    continue
                found.append({
                    "entity_id": eq.entity.entity_id,
                    "name": state.name,
                    "area_id": room.area.id,
                    "room": room.area.name,
                    "kind": "lock" if eq.classification.role == Role.LOCK or domain == "lock" else "opening",
                })
        return found

    def _security_ids(self) -> set[str]:
        rooms = self._rooms()
        return {
            eq.entity.entity_id
            for room in (rooms.managed_rooms() if rooms is not None else [])
            for eq in active_equipment(room, Kind.SECURITY)
        }

    def _persons(self) -> list[Any]:
        return self.hass.states.async_all("person")

    def _log_rooms(self, text: str) -> None:
        rooms = self._rooms()
        for engine in (rooms.engines.values() if rooms is not None else []):
            engine.log("maison", text)

    # ----------------------------------------------------------------- mode
    async def async_set_mode(self, mode: Any, until: Any = None, source: str = "panneau") -> None:
        """Change the house mode. ``until`` (Vacances): return date or date-time."""
        mode = validate_mode(mode)
        until_dt = self._parse_until(until) if mode == VACANCES else None
        if mode == VACANCES and until_dt is None:
            until_dt = (dt_util.now() + timedelta(days=VACATION_DEFAULT_DAYS)).replace(hour=18, minute=0, second=0, microsecond=0)
        if until_dt is not None and until_dt <= dt_util.now():
            raise ValueError("La date de retour est déjà passée")
        new_until = until_dt.isoformat(timespec="minutes") if until_dt else None
        if mode == self.mode and new_until == self.until:
            return
        was_away = self.away()
        previous = self.mode
        self.mode = mode
        self.until = new_until
        self.source = source
        if previous != mode:
            self.since = dt_util.now().isoformat(timespec="seconds")
        self._cancel_leave()
        self._save()
        label = MODE_INFO[mode]["label"]
        extra = f" · retour le {dt_util.as_local(until_dt):%d/%m à %H:%M}" if until_dt else ""
        _LOGGER.info("Avantium: mode Maison %s (%s)", label, source)
        if previous != mode:
            self._log_rooms(f"Maison : mode {label} ({source}){extra}")
        rooms = self._rooms()
        engines = list(rooms.engines.values()) if rooms is not None else []
        if is_away(mode) and not was_away:
            for engine in engines:
                await engine.async_house_leave()
            if self.settings["covers_close_on_leave"]:
                for engine in engines:
                    await engine.covers.async_house_move("close", "Départ : fermeture des volets")
            self._report_openings(force=True)
        elif not is_away(mode) and was_away:
            await self._stop_simulation()
            self._dismiss()
            for engine in engines:
                await engine.async_house_return()
        elif mode == ABSENT and previous == VACANCES:
            await self._stop_simulation()
        for entity in self._entities or []:
            entity.async_write_ha_state()
        if rooms is not None:
            rooms.notify()
        self._notify()
        if mode == VACANCES:
            await self._simulate()

    @staticmethod
    def _parse_until(until: Any) -> datetime | None:
        if until in (None, ""):
            return None
        if isinstance(until, datetime):
            value = until
        elif isinstance(until, date):
            value = datetime(until.year, until.month, until.day, 18, 0)  # a day alone: back in the evening
        else:
            text = str(until)
            day = dt_util.parse_date(text) if len(text) <= 10 else None
            value = datetime(day.year, day.month, day.day, 18, 0) if day else dt_util.parse_datetime(text)
            if value is None:
                raise ValueError("Date de retour invalide (AAAA-MM-JJ ou AAAA-MM-JJTHH:MM)")
        if value.tzinfo is None:
            value = value.replace(tzinfo=dt_util.get_default_time_zone())
        return value

    async def async_all_off(self) -> None:
        """« Tout éteindre »: every managed room off, as by hand."""
        rooms = self._rooms()
        for engine in list(rooms.engines.values()) if rooms is not None else []:
            if engine.state["on"]:
                await engine.async_turn_off()

    # ------------------------------------------------------- people, sensors
    @callback
    def _async_state_changed(self, event: Event) -> None:
        entity_id: str = event.data.get("entity_id", "")
        domain = entity_id.split(".", 1)[0]
        new = event.data.get("new_state")
        old = event.data.get("old_state")
        if new is None:
            return
        if domain == "person":
            self._check_auto_leave()
        if self.away() and not self._busy and self._is_return(entity_id, domain, old, new):
            self._busy = True
            self.hass.async_create_task(self._async_return(f"retour : {new.name}"))
        if domain in ("binary_sensor", "lock") and entity_id in self._security_ids():
            if self.away():
                self._report_openings()
            self._notify()

    def _is_return(self, entity_id: str, domain: str, old, new) -> bool:
        watched = entity_id in self.settings["return_triggers"] or (domain == "person" and self.settings["return_on_person"])
        if not watched or not trigger_active(domain, new.state):
            return False
        if domain == "event":
            return old is not None and old.state != new.state
        return old is None or (not trigger_active(domain, old.state) and old.state not in ("unknown", "unavailable"))

    async def _async_return(self, source: str) -> None:
        try:
            await self.async_set_mode(PRESENT, source=source)
        finally:
            self._busy = False

    @callback
    def _check_auto_leave(self) -> None:
        """Leave automatically once nobody is home for a while (option)."""
        if not self.settings["auto_leave"] or self.away():
            self._cancel_leave()
            return
        persons = self._persons()
        known = [s for s in persons if s.state not in ("unknown", "unavailable")]
        if not persons or len(known) != len(persons) or any(s.state == "home" for s in known):
            self._cancel_leave()
            return
        if self._leave_timer is not None:
            return
        delay = self.settings["leave_delay_min"] * 60
        self._leave_at = dt_util.now() + timedelta(seconds=delay)

        @callback
        def _fire(_now: datetime | None = None) -> None:
            self._leave_timer = None
            self._leave_at = None
            self.hass.async_create_task(self.async_set_mode(ABSENT, source="plus personne à la maison"))

        self._leave_timer = async_call_later(self.hass, delay, _fire)
        self._notify()

    def _cancel_leave(self) -> None:
        if self._leave_timer is not None:
            self._leave_timer()
        self._leave_timer = None
        self._leave_at = None

    # ------------------------------------------------------------- openings
    def _report_openings(self, force: bool = False) -> None:
        """HA notification listing what is left open while away (gardien)."""
        if not self.away() or not self.settings["alert_openings"]:
            return
        open_now = self.openings()
        ids = frozenset(o["entity_id"] for o in open_now)
        if not ids:
            if self._notified:
                self._dismiss()
            return
        if not force and ids <= self._notified:
            self._notified = ids
            return
        self._notified = ids
        lines = "\n".join(f"- {o['name']} ({o['room']})" for o in open_now)
        label = MODE_INFO[self.mode]["label"]
        persistent_notification.async_create(
            self.hass,
            f"La maison est en mode {label} et ceci est resté ouvert :\n{lines}",
            title=f"Avantium · {label}",
            notification_id=NOTIFICATION_ID,
        )

    def _dismiss(self) -> None:
        self._notified = frozenset()
        persistent_notification.async_dismiss(self.hass, NOTIFICATION_ID)

    # ------------------------------------------------------------ the clock
    async def _async_tick(self, _now: datetime | None = None) -> None:
        if self.mode == VACANCES and self.until:
            until = dt_util.parse_datetime(self.until)
            if until is not None and dt_util.now() >= until:
                await self.async_set_mode(PRESENT, source="fin des vacances")
                return
        now = self._clock()
        previous, self._last_clock = self._last_clock, now
        if self.away() and previous is not None and timedelta(0) < now - previous < timedelta(hours=2):
            await self._covers_tick(previous, now)
        if self.mode == VACANCES:
            await self._simulate()

    async def _covers_tick(self, previous: datetime, now: datetime) -> None:
        """Shutters whose own rule does not run (not automatic, or paused by a hand):
        closed at nightfall while away; in Vacances also opened at sunrise."""
        rooms = self._rooms()
        for engine in list(rooms.engines.values()) if rooms is not None else []:
            covers = engine.covers
            if not covers.entity_ids() or (covers.auto() and not covers.overridden(now)):
                continue
            event = cover_rules.crossed(previous, now, covers.moments(now))
            if event == cover_rules.CLOSE and self.settings["covers_close_at_night"]:
                await covers.async_house_move("close", f"Mode {MODE_INFO[self.mode]['label']} : fermeture des volets à la nuit tombée")
            elif event == cover_rules.OPEN and self.mode == VACANCES and self.settings["sim_enabled"]:
                await covers.async_house_move("open", "Vacances : ouverture des volets au lever du soleil")

    # ------------------------------------------------- presence simulation
    def _sun(self, now: datetime) -> tuple[datetime | None, datetime | None]:
        day = now.date()
        return (
            get_astral_event_date(self.hass, SUN_EVENT_SUNRISE, day),
            get_astral_event_date(self.hass, SUN_EVENT_SUNSET, day),
        )

    def simulation_wanted(self, now: datetime) -> list[str]:
        """Rooms whose habits (shifted for today) say someone would be there now, after dark."""
        rooms = self._rooms()
        if rooms is None or not dark_outside(now, *self._sun(now)):
            return []
        wanted = []
        for area_id in sorted(rooms.engines):
            shift = jitter(now.date(), area_id, self.settings["sim_jitter_min"], self.since or "")
            moment = now - timedelta(minutes=shift)
            habits = rooms.schedule(area_id)
            if schedule.active(habits, "presence", moment) and not schedule.active(habits, "sleep", moment):
                wanted.append(area_id)
        return wanted

    async def _simulate(self) -> None:
        rooms = self._rooms()
        if rooms is None:
            return
        if self.mode != VACANCES or not self.settings["sim_enabled"]:
            await self._stop_simulation()
            return
        now = self._clock()
        lit = [a for a in self.sim_lit if a in rooms.engines]
        target = pick_simulation(self.simulation_wanted(now), lit, self.settings["sim_max_rooms"], now.date(), self.since or "")
        if target == lit and lit == self.sim_lit:
            return
        for area_id in lit:
            if area_id not in target:
                await rooms.engines[area_id].async_turn_off(source="simulation")
        for area_id in target:
            if area_id not in lit:
                await rooms.engines[area_id].async_turn_on(source="simulation")
        self.sim_lit = target
        self._save()
        self._notify()

    async def _stop_simulation(self) -> None:
        if not self.sim_lit:
            return
        rooms = self._rooms()
        for area_id in self.sim_lit:
            engine = rooms.engines.get(area_id) if rooms is not None else None
            if engine is not None and engine.state["on"]:
                await engine.async_turn_off(source="simulation")
        self.sim_lit = []
        self._save()

    # -------------------------------------------------------------- panel
    def snapshot(self) -> dict[str, Any]:
        persons = self._persons()
        openings = self.openings()
        info = MODE_INFO[self.mode]
        return {
            "mode": self.mode,
            "label": info["label"],
            "icon": info["icon"],
            "since": self.since,
            "until": self.until,
            "source": self.source,
            "modes": [{"id": m, **MODE_INFO[m]} for m in MODES],
            "settings": dict(self.settings),
            "openings": openings,
            "alerts": openings if self.away() and self.settings["alert_openings"] else [],
            "persons": {
                "total": len(persons),
                "home": [s.name for s in persons if s.state == "home"],
            },
            "leave_at": self._leave_at.isoformat() if self._leave_at else None,
            "simulation": list(self.sim_lit) if self.mode == VACANCES else [],
            "simulation_names": self._names(self.sim_lit) if self.mode == VACANCES else [],
        }

    def _names(self, area_ids: list[str]) -> list[str]:
        from homeassistant.helpers import area_registry as ar

        reg = ar.async_get(self.hass)
        return [(area.name if (area := reg.async_get_area(a)) else a) for a in area_ids]

    async def async_update(self, changes: dict[str, Any]) -> dict[str, Any]:
        action = changes.get("action")
        if action == "set_mode":
            await self.async_set_mode(changes.get("mode"), changes.get("until"), source=str(changes.get("source") or "panneau")[:40])
        elif action == "all_off":
            await self.async_all_off()
        elif action == "set_settings":
            self.settings = validate_settings(self.settings, dict(changes.get("changes") or {}))
            self._save()
            self._check_auto_leave()
            if self.mode == VACANCES:
                await self._simulate()
        elif action == "reset_settings":
            self.settings = validate_settings({}, {})
            self._save()
            self._check_auto_leave()
        else:
            raise ValueError(f"Action inconnue : {action}")
        self._notify()
        return self.snapshot()


class HouseModeSelect(AvantiumEntity, SelectEntity):
    """select.avantium_mode_maison: Présent / Absent / Vacances."""

    _attr_options = list(MODES)

    def __init__(self, module: HouseModule) -> None:
        super().__init__(Platform.SELECT.value, "mode_maison")
        self.module = module

    @property
    def icon(self) -> str:
        return MODE_INFO[self.module.mode]["icon"]

    @property
    def current_option(self) -> str:
        return self.module.mode

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        return {
            "depuis": self.module.since,
            "retour": self.module.until,
            "origine": self.module.source,
            "ouvertures": [o["entity_id"] for o in self.module.openings()],
        }

    async def async_added_to_hass(self) -> None:
        self.async_on_remove(self.module.add_listener(self.async_write_ha_state))

    async def async_select_option(self, option: str) -> None:
        try:
            await self.module.async_set_mode(option, source="entité")
        except ValueError as err:
            raise ServiceValidationError(str(err)) from err
