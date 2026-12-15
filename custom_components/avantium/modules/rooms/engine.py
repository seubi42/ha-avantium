"""Room engine: decides when a room's lights are on, and what they show.

One engine per managed room. Two independent settings, as in the panel:

* **control**: ``auto`` (presence and lux decide) or ``manuel`` (the engine
  never switches the lights on or off by itself);
* **ambiance**: ``naturel`` (follows the natural light), ``blanc`` (fixed
  white) or the id of a global theme (palette, animation, native effects).

Automatic rules (specification §7): presence + dark enough → on, after the
presence delay; confirmed absence → off, after the absence delay. A room is
never switched off because of its own light. Switching the lights off by hand
while someone is there suspends the automatic switch-on until the room has
been empty.

Commands are kept few: brightness and colour are sent once per change, the
natural light only updates the temperature, animations are paced (one command
per lamp per period at most).
"""

from __future__ import annotations

from collections import deque
from collections.abc import Callable
from datetime import datetime, timedelta
import logging
import random
from typing import TYPE_CHECKING, Any

from homeassistant.core import CALLBACK_TYPE, Event, callback
from homeassistant.helpers import device_registry as dr, entity_registry as er
from homeassistant.helpers.event import (
    async_call_later,
    async_track_state_change_event,
    async_track_time_interval,
)
from homeassistant.util import dt as dt_util

from ...core import schedule
from ...core.discovery import Kind, Room, active_equipment
from ...core.room_light import Profile, auto_power
from ...core.themes import Lamp, family, model_rule, plan
from ...core.transitions import LampPoint, bedtime_frame, wakeup_frame, wakeup_progress, wakeup_window

from .commands import RoomCommands
from .covers import RoomCovers

if TYPE_CHECKING:
    from .module import RoomsModule

_LOGGER = logging.getLogger(__name__)

NATUREL = "naturel"
BLANC = "blanc"
ANIMATION_TICK = timedelta(seconds=30)
SCHEDULE_TICK = timedelta(minutes=1)
CIRCADIAN_TRANSITION_S = 30
TRANSITION_TICK = timedelta(seconds=20)  # one command per lamp per tick during bedtime / wake-up
JOURNAL_MAX = 60  # decisions kept per room for the Diagnostic tab
COMMANDS_MAX = 15  # last light commands kept per room
PRELIGHT_S = 0.6  # an off lamp is first lit at 1/255 in the right colour, then raised
PRELIGHT_FADE_S = 1  # soft rise to its level, once the colour is right
PRELIGHT_GAP_K = 150  # below this gap with the lamp's last known colour, it is lit directly
MIN_GAP_S = 0.4  # one command per lamp at most this often; in between, only the latest is kept

STATE_DEFAULTS: dict[str, Any] = {
    "control": "auto",
    "on": False,
    "ambiance": NATUREL,
    "profile": str(Profile.STANDARD),
    "suspended": False,
    "asleep": False,  # voluntary Sommeil (spec §8.1): presence never switches the lights on
    "wake_done": None,  # date of the last wake-up, one per day (§9.1)
    "covers_override": None,  # shutters paused by a hand until this time (§10)
    "t_kind": None,  # bedtime / wake-up running, kept to recover from a restart (§15.4)
    "t_end": None,
    "wake_exit_at": None,  # wake-up cut by a restart: leave Sommeil at this time, no light
}


class RoomEngine:
    """Lighting brain of one room."""

    def __init__(self, module: RoomsModule, area_id: str, stored: dict[str, Any]) -> None:
        self.module = module
        self.hass = module.hass
        self.area_id = area_id
        self.state: dict[str, Any] = {**STATE_DEFAULTS, **stored}
        self.reason = "En attente"
        self._listeners: list[Callable[[], None]] = []
        self._unsub_states: CALLBACK_TYPE | None = None
        self._unsub_tick: CALLBACK_TYPE | None = None
        self._unsub_minute: CALLBACK_TYPE | None = None
        self._habits: tuple[bool, bool] | None = None
        self.source: str | None = None  # where presence came from
        self._pending: CALLBACK_TYPE | None = None  # delayed on / off
        self._pending_kind: str | None = None
        self._watched: tuple[str, ...] = ()
        self._step = 0
        self._last_step = dt_util.utcnow()
        self._effects: dict[str, str] = {}
        # Last colour temperature each lamp had (sent by us or seen while on):
        # HA forgets it once the lamp is off.
        self._last_kelvin: dict[str, int] = {}
        self._next_effect: dict[str, datetime] = {}
        self._rng = random.Random()
        # Bedtime / wake-up in progress (not persisted: a restart never replays one, §15.4).
        self.transition: str | None = None  # "bedtime" | "wakeup"
        self._t_start: datetime | None = None
        self._t_end: datetime | None = None
        self._t_points: list[LampPoint] = []
        self._t_dark = False  # wake-up in an empty room: no light, only the exit from Sommeil
        self._unsub_transition: CALLBACK_TYPE | None = None
        # Diagnostic: what the engine decided, and what it sent (not persisted).
        self.journal: deque[dict[str, Any]] = deque(maxlen=JOURNAL_MAX)
        self.commands: deque[dict[str, Any]] = deque(maxlen=COMMANDS_MAX)
        self.commands_total = 0
        self.commands_failed = 0
        self._last_sig: dict[str, Any] | None = None
        self._last_source = "auto"
        self.covers = RoomCovers(self)
        self.controls = RoomCommands(self)
        self.commands_coalesced = 0
        self._last_sent: dict[str, float] = {}
        self._queued: dict[str, tuple[str, dict[str, Any]]] = {}
        self._flush: dict[str, CALLBACK_TYPE] = {}

    # ------------------------------------------------------------ lifecycle
    @callback
    def async_start(self) -> None:
        self._recover()
        self.async_watch()
        self.covers.async_watch()
        self._unsub_minute = async_track_time_interval(self.hass, self._async_minute, SCHEDULE_TICK)
        if self.state["on"] and self.theme():
            self._start_animation()
        self.evaluate()

    def _recover(self) -> None:
        """A bedtime or wake-up was cut by a restart (spec §15.4): never replay it."""
        kind = self.state.get("t_kind")
        if not kind:
            return
        end = dt_util.parse_datetime(self.state["t_end"]) if self.state.get("t_end") else None
        self.state["t_kind"] = self.state["t_end"] = None
        now = self._now()
        if kind == "bedtime":
            self.state["asleep"] = True
            self.state["profile"] = str(Profile.SLEEP)
            if end is not None and now < end:
                self.state["control"] = "manuel"
                self._log("phase", "Coucher interrompu par un redémarrage : Sommeil manuel, sans reprise")
            else:
                self._log("phase", "Coucher interrompu par un redémarrage : Sommeil")
        elif kind == "wakeup":
            if end is not None:
                self.state["wake_done"] = end.date().isoformat()
            if end is not None and now < end:
                self.state["wake_exit_at"] = end.isoformat()
                self._log("phase", f"Réveil interrompu par un redémarrage : pas de rallumage, sortie du Sommeil à {dt_util.as_local(end):%H:%M}")
            else:
                self.state["asleep"] = False
                self.state["profile"] = str(Profile.STANDARD)
                self._log("phase", "Réveil interrompu par un redémarrage : sortie du Sommeil")
        self.module.save_engine_state(self.area_id, self.state)

    @callback
    def async_stop(self) -> None:
        for unsub in (self._unsub_states, self._unsub_tick, self._pending, self._unsub_minute, self._unsub_transition):
            if unsub:
                unsub()
        self._unsub_states = self._unsub_tick = self._pending = self._unsub_minute = self._unsub_transition = None
        self.covers.async_stop()
        self.controls.async_stop()
        for unsub in self._flush.values():
            unsub()
        self._flush.clear()
        self._queued.clear()
        self._listeners.clear()

    @callback
    def async_watch(self) -> None:
        """(Re)subscribe to the presence and lux sensors (shutters, controls) of the room."""
        self.covers.async_watch()
        self.controls.async_watch()
        room = self.room()
        ids = tuple(sorted(
            eq.entity.entity_id
            for kind in (Kind.PRESENCE, Kind.ILLUMINANCE)
            for eq in (active_equipment(room, kind) if room else [])
        ))
        if ids == self._watched and self._unsub_states:
            return
        if self._unsub_states:
            self._unsub_states()
            self._unsub_states = None
        self._watched = ids
        if ids:
            self._unsub_states = async_track_state_change_event(self.hass, ids, self._async_sensor_changed)

    @callback
    def _async_sensor_changed(self, _event: Event) -> None:
        self.evaluate()

    @callback
    def _async_minute(self, _now: datetime | None = None) -> None:
        """Re-evaluate when the weekly habits switch (start or end of a range)."""
        habits = (self.habit("presence"), self.habit("sleep"))
        if habits != self._habits:
            self._habits = habits
            self.evaluate()
        self.hass.async_create_task(self.async_clock())

    def add_listener(self, listener: Callable[[], None]) -> Callable[[], None]:
        self._listeners.append(listener)
        return lambda: self._listeners.remove(listener) if listener in self._listeners else None

    def _changed(self) -> None:
        self._journal()
        self.module.save_engine_state(self.area_id, self.state)
        for listener in list(self._listeners):
            listener()
        self.module.notify()

    # --------------------------------------------------------------- inputs
    def room(self) -> Room | None:
        return self.module.room_or_none(self.area_id)

    def prefs(self) -> dict[str, Any]:
        return self.module.prefs(self.area_id)

    def profile(self) -> Profile:
        return Profile(self.state["profile"])

    def level(self) -> int:
        prefs = self.prefs()
        if self.profile() is Profile.STANDARD and self.state.get("auto_level") is not None:
            # Power chosen at the automatic switch-on (hour or brightness), until off or the dimmer.
            return self.state["auto_level"]
        return prefs["sleep_power" if self.profile() is Profile.SLEEP else "standard_power"]

    def habit(self, layer: str) -> bool:
        """Does the weekly schedule say "usually" right now?"""
        return schedule.active(self.module.schedule(self.area_id), layer, dt_util.now())

    def presence(self) -> bool | None:
        """Someone there? Sets :attr:`source`: capteur, manuel, planning, secours."""
        room = self.room()
        self.source = None
        if room is None:
            return None
        sensors = active_equipment(room, Kind.PRESENCE)
        manual = self.module.manual_presence(self.area_id)
        if not sensors or manual is not None:
            # No sensor, or the sensor is overridden by hand (Présent / Pièce vide / Planning).
            if manual == "planning":
                self.source = "planning"
                return self.habit("presence")
            self.source = "manuel" if manual is not None else None
            return manual
        states = [self.hass.states.get(eq.entity.entity_id) for eq in sensors]
        known = [s for s in states if s and s.state in ("on", "off")]
        if not known:
            if self._assist() and not schedule.is_empty(self.module.schedule(self.area_id), "presence"):
                self.source = "secours"
                return self.habit("presence")
            return None
        self.source = "capteur"
        return any(s.state == "on" for s in known)

    def _say(self, text: str) -> str:
        """Reason worded after the presence source."""
        if self.source == "planning":
            return text.replace("présence détectée", "présence prévue au planning").replace("Absence", "Fin de plage du planning").replace("Personne", "Hors planning")
        if self.source == "secours":
            return f"{text} (capteur indisponible, planning)"
        return text

    def lux(self) -> float | None:
        room = self.room()
        values = []
        for eq in active_equipment(room, Kind.ILLUMINANCE) if room else []:
            state = self.hass.states.get(eq.entity.entity_id)
            try:
                values.append(float(state.state))
            except (AttributeError, TypeError, ValueError):
                continue
        return sum(values) / len(values) if values else None

    def dark(self) -> bool:
        lux = self.lux()
        return lux is None or lux < self.prefs()["lux_threshold"]

    def theme(self) -> dict[str, Any] | None:
        if self.state["ambiance"] in (NATUREL, BLANC):
            return None
        themes = self.module.runtime.modules.get("themes")
        return themes.get(self.state["ambiance"]) if themes else None

    # ------------------------------------------------------------ automatic
    @callback
    def evaluate(self) -> None:
        """Apply the automatic rules (control = auto only)."""
        if self.transition == "bedtime":
            self._cancel_pending()
            self.reason = "Endormissement en cours"
            self._notify_only()
            return
        if self.transition == "wakeup":
            self._cancel_pending()
            self.reason = "Réveil en cours" if not self._t_dark else "Réveil : pièce vide, pas de lumière"
            self._notify_only()
            return
        if self.state["asleep"]:
            self._cancel_pending()
            self.reason = "Sommeil : la présence n'allume rien" + self._next_wake_text()
            self._notify_only()
            return
        if self.state["control"] != "auto":
            self._cancel_pending()
            self.reason = "Manuel : Avantium n'allume ni n'éteint seul"
            self._notify_only()
            return
        presence = self.presence()
        if presence is True:
            if self._pending_kind == "off":
                self._cancel_pending()
            if self.state["on"]:
                self.reason = self._say("Allumé : présence détectée")
            elif self.state["suspended"]:
                self.reason = "Éteint à la main : se rallumera après une absence"
            elif not self.dark():
                self.reason = f"Assez de lumière ({self.lux():.0f} lx) : pas d'allumage"
            elif self._pending_kind != "on":
                delay = self.prefs()["presence_delay_s"]
                self.reason = self._say("Présence détectée : allumage")
                self._schedule("on", delay)
        elif presence is False:
            if self._pending_kind == "on":
                self._cancel_pending()
            if self.state["suspended"]:
                self.state["suspended"] = False
                self.module.save_engine_state(self.area_id, self.state)
            if self.state["on"] and self._pending_kind != "off":
                delay = self.absence_delay()
                self.reason = self._say(f"Absence : extinction dans {_duration(delay)}" if delay else "Absence : extinction")
                self._schedule("off", delay)
            elif not self.state["on"]:
                self.reason = self._say("Personne : éteint")
        else:
            self.reason = "Présence inconnue : rien n'est décidé"
        self._notify_only()

    def _assist(self) -> bool:
        """The schedule helps a sensor only once the user has saved one."""
        return self.prefs()["schedule_assist"] and self.module.has_schedule(self.area_id)

    def absence_delay(self) -> int:
        """Absence delay, longer when a sensor says empty during usual presence."""
        prefs = self.prefs()
        delay = prefs["absence_delay_s"]
        if self.source == "capteur" and self._assist() and self.habit("presence"):
            delay *= prefs["schedule_absence_factor"]
        return int(delay)

    def _notify_only(self) -> None:
        self._journal()
        for listener in list(self._listeners):
            listener()

    def _schedule(self, kind: str, delay: float) -> None:
        self._cancel_pending()
        self._pending_kind = kind

        @callback
        def _fire(_now: datetime | None = None) -> None:
            self._pending = None
            self._pending_kind = None
            if kind == "on":
                self.hass.async_create_task(self.async_turn_on(source="auto"))
            else:
                self.hass.async_create_task(self.async_turn_off(source="auto"))

        if delay <= 0:
            _fire()
        else:
            self._pending = async_call_later(self.hass, delay, _fire)

    def _cancel_pending(self) -> None:
        if self._pending:
            self._pending()
        self._pending = None
        self._pending_kind = None

    # ------------------------------------------------------------- commands
    async def async_turn_on(self, level: float | None = None, source: str = "user") -> None:
        self._last_source = source
        if source == "user":
            self._interrupt()
        if level is not None:
            if level <= 0:
                await self.async_turn_off(source)
                return
            self.module.remember_level(self.area_id, self.profile(), level)
            self.state.pop("auto_level", None)
        self.state["on"] = True
        self.state["suspended"] = False
        if source == "auto":
            room = self.room()
            if room and room.bedroom and self.prefs()["schedule_sleep_profile"] and self.module.has_schedule(self.area_id):
                self.state["profile"] = str(Profile.SLEEP if self.habit("sleep") else Profile.STANDARD)
            self.reason = self._say("Allumé : présence détectée")
            if self.state["profile"] == str(Profile.SLEEP):
                self.reason += " · profil Sommeil (heures de sommeil)"
            elif level is None:
                prefs = self.prefs()
                lux = self.lux() if prefs["auto_power_mode"] == "lux" else None
                power = auto_power(prefs, self.module.sun_elevation(), lux)
                if power is None:
                    self.state.pop("auto_level", None)
                else:
                    self.state["auto_level"] = power
                    how = f"{lux:.0f} lx" if lux is not None else "selon l'heure"
                    self.reason += f" · {power} % ({how})"
        await self.async_apply()
        self._changed()

    async def async_turn_off(self, source: str = "user") -> None:
        self._last_source = source
        if source == "user":
            self._interrupt()
        self._cancel_pending()
        self._stop_animation()
        was_on = self.state["on"]
        self.state["on"] = False
        self.state.pop("auto_level", None)
        if source == "user" and self.state["control"] == "auto" and self.presence():
            self.state["suspended"] = True
            self.reason = "Éteint à la main : se rallumera après une absence"
        elif source == "auto":
            self.reason = "Absence confirmée : éteint"
        room = self.room()
        ids = [eq.entity.entity_id for eq in active_equipment(room, Kind.LIGHT)] if room else []
        if ids and (was_on or source == "user"):
            await self._call("turn_off", {"entity_id": ids})
        self._changed()

    async def async_set(self, **changes: Any) -> None:
        """control / ambiance / profile from the panel or the entities."""
        for key, value in changes.items():
            if key == "control" and value not in ("auto", "manuel"):
                raise ValueError("Contrôle : auto ou manuel")
            if key == "profile":
                value = str(Profile(value))
            if key == "ambiance" and value not in (NATUREL, BLANC):
                themes = self.module.runtime.modules.get("themes")
                if not themes or not themes.get(value):
                    raise ValueError(f"Ambiance inconnue : {value}")
            self.state[key] = value
        if "ambiance" in changes:
            self.module.note_ambiance(self.area_id, changes["ambiance"])
        if "control" in changes and changes["control"] == "auto":
            self.state["suspended"] = False
        if self.state["on"] and ({"ambiance", "profile"} & changes.keys()):
            self._stop_animation()
            self._effects.clear()
            await self.async_apply()
        self.evaluate()
        self._changed()

    # ------------------------------------------------- bedtime and wake-up
    def _now(self) -> datetime:
        return self.module.clock()

    def _next_wake_text(self) -> str:
        prefs = self.prefs()
        return f" · réveil à {prefs['wakeup_time']}" if prefs["wakeup_enabled"] else ""

    def _interrupt(self) -> None:
        """A hand on the light during a transition (spec §8.3, §9.3)."""
        if self.transition == "bedtime":
            self._end_transition()
            self.state["asleep"] = True
            self.state["profile"] = str(Profile.SLEEP)
            self.state["control"] = "manuel"
        elif self.transition == "wakeup":
            self._end_transition()
            self.state["asleep"] = False
            self.state["profile"] = str(Profile.STANDARD)
            self._mark_wake_done()

    def _end_transition(self) -> None:
        self.state["t_kind"] = self.state["t_end"] = None
        if self._unsub_transition:
            self._unsub_transition()
        self._unsub_transition = None
        self.transition = None
        self._t_points = []
        self._t_dark = False

    def _start_ticks(self) -> None:
        if not self._unsub_transition:
            self._unsub_transition = async_track_time_interval(
                self.hass, self._async_transition_tick, TRANSITION_TICK, name=f"avantium {self.area_id} transition"
            )

    async def _async_transition_tick(self, _now: datetime) -> None:
        await self.async_clock(TRANSITION_TICK.total_seconds())

    def _current_points(self) -> list[LampPoint]:
        """What the lamps really show now (start of a bedtime)."""
        room = self.room()
        points = []
        for eq in active_equipment(room, Kind.LIGHT) if room else []:
            state = self.hass.states.get(eq.entity.entity_id)
            on = state is not None and state.state == "on"
            attrs = state.attributes if state else {}
            power = (attrs.get("brightness") or 255) * 100 / 255 if on else 0.0
            kelvin = attrs.get("color_temp_kelvin") or (self.prefs()["sleep_kelvin"] if on else None)
            points.append(LampPoint(eq.entity.entity_id, eq.classification.role, power, kelvin))
        return points

    def _wake_points(self) -> list[LampPoint]:
        room = self.room()
        if room is None:
            return []
        roles = {eq.entity.entity_id: eq.classification.role for eq in active_equipment(room, Kind.LIGHT)}
        return [
            LampPoint(t["entity_id"], roles.get(t["entity_id"]), t["power"], t["kelvin"])
            for t in self.module.room_targets(room, self.prefs()["wakeup_power"], Profile.STANDARD)
        ]

    async def async_start_sleep(self) -> None:
        """Natural bedtime (spec §8.2). All off already: Sommeil at once."""
        self._end_transition()
        self._cancel_pending()
        self._stop_animation()
        self._effects.clear()
        start = self._current_points()
        self.state["asleep"] = True
        await self.covers.async_on_sleep()
        if not any(p.power > 0 for p in start):
            await self._finish_bedtime()
            return
        self.transition = "bedtime"
        self._t_points = start
        self._t_start = self._now()
        self._t_end = self._t_start + timedelta(minutes=self.prefs()["sleep_duration_min"])
        self.state["t_kind"], self.state["t_end"] = "bedtime", self._t_end.isoformat()
        self.state["wake_exit_at"] = None
        self._start_ticks()
        self.evaluate()
        self._changed()
        await self._send_frame(bedtime_frame(start, 0, self.prefs()["sleep_kelvin"]), 2)

    async def async_stop_sleep(self) -> None:
        """Explicit exit from Sommeil: back to Standard, the automatic rules resume."""
        self._end_transition()
        self.state["asleep"] = False
        self.state["profile"] = str(Profile.STANDARD)
        self.state["wake_exit_at"] = None
        self._mark_wake_done()
        if self.state["on"]:
            await self.async_apply()
        self.evaluate()
        self._changed()

    async def _finish_bedtime(self) -> None:
        self._end_transition()
        self.state["on"] = False
        self.state["asleep"] = True
        self.state["profile"] = str(Profile.SLEEP)
        room = self.room()
        ids = [eq.entity.entity_id for eq in active_equipment(room, Kind.LIGHT)] if room else []
        if ids:
            await self._call("turn_off", {"entity_id": ids})
        self.evaluate()
        self._changed()

    def _mark_wake_done(self) -> None:
        if not self.module.simulating():
            self.state["wake_done"] = self._now().date().isoformat()

    async def _start_wakeup(self, start: datetime, end: datetime) -> None:
        self.transition = "wakeup"
        self.covers.wake_reset()
        self._t_start, self._t_end = start, end
        self.state["t_kind"], self.state["t_end"] = "wakeup", end.isoformat()
        self._t_dark = self.presence() is False  # confirmed absence: no light (§9.2)
        self._t_points = [] if self._t_dark else self._wake_points()
        self._start_ticks()
        self.evaluate()
        self._changed()

    async def _finish_wakeup(self) -> None:
        dark = self._t_dark
        await self.covers.async_wake(1, end=True)
        self._end_transition()
        self.state["asleep"] = False
        self.state["profile"] = str(Profile.STANDARD)
        self._mark_wake_done()
        if not dark:
            self.state["on"] = True
            self.state["ambiance"] = NATUREL
            self.module.remember_level(self.area_id, Profile.STANDARD, self.prefs()["wakeup_power"])
            await self.async_apply()
        self.evaluate()
        self._changed()

    async def async_clock(self, step_s: float = 2) -> None:
        """Advance shutters, bedtime and wake-up to Avantium's clock (real or simulated)."""
        await self.covers.async_tick()
        now = self._now()
        prefs = self.prefs()
        exit_at = self.state.get("wake_exit_at")
        if exit_at and not self.transition and now >= dt_util.parse_datetime(exit_at):
            # Wake-up cut by a restart: leave Sommeil at the planned time, without light (§15.4).
            self.state["wake_exit_at"] = None
            self.state["asleep"] = False
            self.state["profile"] = str(Profile.STANDARD)
            self.evaluate()
            self._changed()
            return
        if self.transition == "bedtime":
            total = (self._t_end - self._t_start).total_seconds()
            t = (now - self._t_start).total_seconds() / total if total else 1
            if t >= 1:
                await self._finish_bedtime()
            else:
                await self._send_frame(bedtime_frame(self._t_points, max(t, 0), prefs["sleep_kelvin"]), step_s)
                self._notify_only()
            return
        if self.transition == "wakeup":
            if now >= self._t_end:
                await self._finish_wakeup()
            elif now < self._t_start:
                # The simulated clock went back before the wake-up: asleep again, lights off.
                points = self._t_points
                self._end_transition()
                if points:
                    await self._call("turn_off", {"entity_id": [p.entity_id for p in points]})
                self.evaluate()
                self._changed()
            else:
                t = (now - self._t_start) / (self._t_end - self._t_start)
                await self.covers.async_wake(t)
                if self._t_points:
                    await self._send_frame(wakeup_frame(self._t_points, t), step_s)
                self._notify_only()
            return
        room = self.room()
        if not (self.state["asleep"] and prefs["wakeup_enabled"] and room and room.bedroom):
            return
        if wakeup_progress(now, prefs["wakeup_time"], prefs["wakeup_duration_min"]) is None:
            return
        start, end = wakeup_window(now, prefs["wakeup_time"], prefs["wakeup_duration_min"])
        if self.state.get("wake_done") == end.date().isoformat() and not self.module.simulating():
            return
        await self._start_wakeup(start, end)
        await self.async_clock(step_s)

    async def _send_frame(self, frame: list[LampPoint], step_s: float) -> None:
        for point in frame:
            if not self._available(point.entity_id):
                continue
            if point.power <= 0:
                state = self.hass.states.get(point.entity_id)
                if state is not None and state.state == "on":
                    await self._call("turn_off", {"entity_id": point.entity_id, "transition": round(step_s)})
                continue
            data: dict[str, Any] = {
                "entity_id": point.entity_id,
                "brightness": max(1, round(point.power * 255 / 100)),
                "transition": round(step_s),
            }
            state = self.hass.states.get(point.entity_id)
            modes = (state.attributes.get("supported_color_modes") or []) if state else []
            if point.kelvin and "color_temp" in modes:
                low = state.attributes.get("min_color_temp_kelvin") or point.kelvin
                high = state.attributes.get("max_color_temp_kelvin") or point.kelvin
                data["color_temp_kelvin"] = max(low, min(high, point.kelvin))
            await self._call("turn_on", data)

    def next_wakeup(self) -> datetime | None:
        prefs = self.prefs()
        room = self.room()
        if not prefs["wakeup_enabled"] or room is None or not room.bedroom:
            return None
        return wakeup_window(self._now(), prefs["wakeup_time"], prefs["wakeup_duration_min"])[1]

    def phase(self) -> str:
        """Standard, Endormissement, Sommeil, Réveil (spec §5)."""
        if self.transition == "bedtime":
            return "endormissement"
        if self.transition == "wakeup":
            return "reveil"
        return "sommeil" if self.state["asleep"] else "standard"

    def transition_progress(self) -> float | None:
        if not self.transition or not self._t_start or not self._t_end:
            return None
        total = (self._t_end - self._t_start).total_seconds()
        return max(0.0, min(1.0, (self._now() - self._t_start).total_seconds() / total)) if total else 1.0

    # ----------------------------------------------------------- rendering
    def _lamp(self, entity_id: str) -> Lamp:
        state = self.hass.states.get(entity_id)
        attrs = state.attributes if state else {}
        entry = er.async_get(self.hass).async_get(entity_id)
        device = dr.async_get(self.hass).async_get(entry.device_id) if entry and entry.device_id else None
        return Lamp(
            entity_id=entity_id,
            model=device.model if device else None,
            color_modes=frozenset(attrs.get("supported_color_modes") or []),
            effects=tuple(attrs.get("effect_list") or []),
        )

    async def _call(self, service: str, data: dict[str, Any]) -> None:
        await self.call_service("light", service, data)

    def _available(self, entity_id: str) -> bool:
        """An unavailable lamp is skipped: it never blocks the room (spec §15.5)."""
        state = self.hass.states.get(entity_id)
        return state is not None and state.state not in ("unavailable", "unknown")

    async def async_apply(self) -> None:
        """Send the room's current light (power + colour/effect) to its lamps."""
        room = self.room()
        if room is None or not self.state["on"]:
            return
        prefs = self.prefs()
        profile = self.profile()
        theme = self.theme() if profile is Profile.STANDARD else None
        override = prefs["white_kelvin"] if self.state["ambiance"] == BLANC else None
        targets = self.module.room_targets(room, self.level(), profile, kelvin_override=override)
        # Colour first: a lamp that is off would light up in its old colour and
        # then shift (power and colour often reach it as two messages). It is lit
        # at the lowest level in the right colour, then raised in a soft fade.
        prelit: set[str] = set()
        if not theme:
            for target in targets:
                state = self.hass.states.get(target["entity_id"])
                if state is not None and state.state == "on" and state.attributes.get("color_temp_kelvin"):
                    self._last_kelvin[target["entity_id"]] = int(state.attributes["color_temp_kelvin"])
                last = self._last_kelvin.get(target["entity_id"])
                close = last is not None and target["kelvin"] and abs(last - target["kelvin"]) < PRELIGHT_GAP_K
                if target["kelvin"] and target["brightness"] > 1 and state is not None and state.state == "off" and not close:
                    prelit.add(target["entity_id"])
                    await self._call("turn_on", {"entity_id": target["entity_id"], "brightness": 1, "color_temp_kelvin": target["kelvin"]})
        for index, target in enumerate(targets):
            entity_id = target["entity_id"]
            if not self._available(entity_id):
                continue
            if target["brightness"] == 0:
                await self._call("turn_off", {"entity_id": entity_id})
                continue
            data: dict[str, Any] = {"entity_id": entity_id, "brightness": target["brightness"]}
            if theme:
                lamp = self._lamp(entity_id)
                attrs = plan(theme, lamp, index, self._step, self._effects.get(entity_id), self._rng)
                if attrs is None:
                    await self._call("turn_off", {"entity_id": entity_id})
                    continue
                if attrs.get("effect"):
                    self._effects[entity_id] = attrs["effect"]
                    rule = model_rule(theme, lamp)
                    self._next_effect[entity_id] = dt_util.utcnow() + timedelta(minutes=rule["rotate_min"])
                data.update(attrs)
            elif target["kelvin"]:
                data["color_temp_kelvin"] = target["kelvin"]
                if entity_id in prelit:
                    data["transition"] = PRELIGHT_FADE_S
                    self._raise_later(data)
                    continue
            await self._call("turn_on", data)
        if theme:
            self._start_animation()

    def _raise_later(self, data: dict[str, Any]) -> None:
        """Second step of a colour-first lighting: the level, once the colour is set."""

        @callback
        def _raise(_now: datetime) -> None:
            if self.state["on"]:
                self.hass.async_create_task(self._call("turn_on", data))

        async_call_later(self.hass, PRELIGHT_S, _raise)

    async def async_follow_natural_light(self) -> None:
        """New natural light reference: only the temperature moves (spec §6.1)."""
        if not self.state["on"] or self.state["ambiance"] != NATUREL or self.profile() is not Profile.STANDARD:
            return
        room = self.room()
        if room is None:
            return
        for target in self.module.room_targets(room, self.level(), Profile.STANDARD):
            state = self.hass.states.get(target["entity_id"])
            if target["kelvin"] and target["brightness"] and state and state.state == "on":
                await self._call("turn_on", {
                    "entity_id": target["entity_id"],
                    "color_temp_kelvin": target["kelvin"],
                    "transition": CIRCADIAN_TRANSITION_S,
                })

    # ------------------------------------------------------------ animation
    def _start_animation(self) -> None:
        if not self._unsub_tick:
            self._last_step = dt_util.utcnow()
            self._unsub_tick = async_track_time_interval(
                self.hass, self._async_tick, ANIMATION_TICK, name=f"avantium {self.area_id} animation"
            )

    def _stop_animation(self) -> None:
        if self._unsub_tick:
            self._unsub_tick()
            self._unsub_tick = None
        self._next_effect.clear()

    async def _async_tick(self, now: datetime) -> None:
        theme = self.theme()
        room = self.room()
        if not theme or not self.state["on"] or room is None or self.profile() is not Profile.STANDARD:
            self._stop_animation()
            return
        period = theme["rgb"]["period_s"]
        advance = theme["rgb"]["animate"] and (now - self._last_step).total_seconds() >= period - 1
        if advance:
            self._step += 1
            self._last_step = now
        targets = {t["entity_id"]: t for t in self.module.room_targets(room, self.level(), Profile.STANDARD)}
        for index, (entity_id, target) in enumerate(targets.items()):
            if not target["brightness"] or not self._available(entity_id):
                continue
            lamp = self._lamp(entity_id)
            kind = family(theme, lamp)
            if kind == "rgb" and advance:
                attrs = plan(theme, lamp, index, self._step)
                await self._call("turn_on", {"entity_id": entity_id, **attrs, "transition": round(period * 0.8)})
            elif kind == "model" and now >= self._next_effect.get(entity_id, now):
                attrs = plan(theme, lamp, index, self._step, self._effects.get(entity_id), self._rng)
                self._effects[entity_id] = attrs["effect"]
                self._next_effect[entity_id] = now + timedelta(minutes=model_rule(theme, lamp)["rotate_min"])
                await self._call("turn_on", {"entity_id": entity_id, **attrs})

    # ------------------------------------------------- helpers for covers
    def clock_now(self) -> datetime:
        return self._now()

    def log(self, kind: str, text: str) -> None:
        self._log(kind, text)

    def save_and_notify(self) -> None:
        self._changed()

    def notify_covers(self) -> None:
        self._notify_only()

    async def call_service(self, domain: str, service: str, data: dict[str, Any]) -> None:
        """Every command of the room goes through here (logged for the Diagnostic tab).

        Direct commands to one lamp are paced (Zigbee): within ``MIN_GAP_S`` of
        the previous one, only the latest is kept and sent when the gap is over.
        """
        entity = data.get("entity_id")
        if domain == "light" and isinstance(entity, str):
            if service == "turn_on" and data.get("color_temp_kelvin"):
                self._last_kelvin[entity] = int(data["color_temp_kelvin"])
            elif service == "turn_on" and (data.get("effect") or data.get("rgb_color") or data.get("hs_color")):
                self._last_kelvin.pop(entity, None)
        # Timed steps (bedtime, wake-up, natural light) are already paced by their tick.
        if domain == "light" and isinstance(entity, str) and "transition" not in data:
            now = self.hass.loop.time()
            wait = MIN_GAP_S - (now - self._last_sent.get(entity, float("-inf")))
            if wait > 0:
                if entity in self._queued:
                    self.commands_coalesced += 1
                self._queued[entity] = (service, data)
                if entity not in self._flush:

                    @callback
                    def _later(_now: datetime, e: str = entity) -> None:
                        self._flush_lamp(e)

                    self._flush[entity] = async_call_later(self.hass, wait, _later)
                return
            self._last_sent[entity] = now
        await self._send(domain, service, data)

    @callback
    def _flush_lamp(self, entity_id: str) -> None:
        self._flush.pop(entity_id, None)
        queued = self._queued.pop(entity_id, None)
        if queued is not None:
            self._last_sent[entity_id] = self.hass.loop.time()
            self.hass.async_create_task(self._send("light", *queued))

    async def _send(self, domain: str, service: str, data: dict[str, Any]) -> None:
        self.commands_total += 1
        entry = {"at": dt_util.now().isoformat(), "service": service if domain == "light" else f"{domain}.{service}",
                 **{k: v for k, v in data.items() if k != "entity_id"}}
        ids = data.get("entity_id")
        entry["entity_id"] = ids if isinstance(ids, str) else ", ".join(ids or [])
        try:
            await self.hass.services.async_call(domain, service, data, blocking=False)
        except Exception as err:  # noqa: BLE001 — one device must never block the room
            self.commands_failed += 1
            entry["error"] = str(err)
            _LOGGER.warning("AVANTIUM %s: %s.%s %s refusé : %s", self.area_id, domain, service, data, err)
        self.commands.appendleft(entry)

    # ----------------------------------------------------------- diagnostic
    def _log(self, kind: str, text: str) -> None:
        entry = {"at": dt_util.now().isoformat(), "kind": kind, "text": text}
        if self.module.simulating():
            entry["sim"] = self._now().strftime("%H:%M")
        self.journal.appendleft(entry)

    def _journal(self) -> None:
        """Log what changed since the last notification (state and reason)."""
        sig = {
            **{k: self.state[k] for k in ("on", "control", "ambiance", "profile", "asleep")},
            "transition": self.transition,
            "reason": self.reason,
        }
        last = self._last_sig
        self._last_sig = sig
        if last is None:
            self._log("start", f"Démarrage du moteur · {self.reason}")
            return
        who = {"user": "à la main", "auto": "automatique"}.get(self._last_source, self._last_source)
        if sig["transition"] != last["transition"]:
            if sig["transition"] == "bedtime":
                self._log("phase", "Début du coucher naturel")
            elif sig["transition"] == "wakeup":
                self._log("phase", "Début du réveil naturel")
            else:
                self._log("phase", "Fin du réveil" if last["transition"] == "wakeup" else "Fin du coucher")
        if sig["on"] != last["on"]:
            self._log("power", f"{'Allumé' if sig['on'] else 'Éteint'} ({who})")
        if sig["control"] != last["control"]:
            self._log("mode", "Mode Auto" if sig["control"] == "auto" else "Mode Manuel")
        if sig["ambiance"] != last["ambiance"]:
            self._log("mode", f"Ambiance {self._ambiance_name(sig['ambiance'])}")
        if sig["profile"] != last["profile"]:
            self._log("mode", "Profil Sommeil" if sig["profile"] == str(Profile.SLEEP) else "Profil Standard")
        if sig["asleep"] != last["asleep"]:
            self._log("phase", "La pièce dort" if sig["asleep"] else "La pièce se réveille")
        if sig["reason"] != last["reason"]:
            self._log("decision", sig["reason"])

    def _ambiance_name(self, ambiance: str) -> str:
        if ambiance == NATUREL:
            return "Naturel"
        if ambiance == BLANC:
            return "Blanc"
        theme = self.theme() if ambiance == self.state["ambiance"] else None
        return theme.get("name", ambiance) if theme else ambiance

    def diagnostic(self) -> dict[str, Any]:
        """Everything that explains the room's behaviour, for the Diagnostic tab."""
        room = self.room()
        prefs = self.prefs()
        sensors = []
        for kind in (Kind.PRESENCE, Kind.ILLUMINANCE):
            for eq in active_equipment(room, kind) if room else []:
                state = self.hass.states.get(eq.entity.entity_id)
                sensors.append({
                    "entity_id": eq.entity.entity_id, "name": eq.entity.name, "kind": str(kind),
                    "state": state.state if state else "absent",
                    "unit": state.attributes.get("unit_of_measurement") if state else None,
                    "changed": state.last_changed.isoformat() if state else None,
                })
        lamps = []
        targets = {t["entity_id"]: t for t in self.module.room_targets(room, self.level(), self.profile())} if room else {}
        for eq in active_equipment(room, Kind.LIGHT) if room else []:
            state = self.hass.states.get(eq.entity.entity_id)
            attrs = state.attributes if state else {}
            bri = attrs.get("brightness")
            lamps.append({
                "entity_id": eq.entity.entity_id, "name": eq.entity.name,
                "role": str(eq.classification.role) if getattr(eq, "classification", None) else None,
                "state": state.state if state else "absent",
                "brightness_pct": round(bri / 2.55) if isinstance(bri, (int, float)) else None,
                "kelvin": attrs.get("color_temp_kelvin"),
                "effect": attrs.get("effect"),
                "target_pct": round(targets[eq.entity.entity_id]["brightness"] / 2.55) if eq.entity.entity_id in targets else None,
                "target_kelvin": targets.get(eq.entity.entity_id, {}).get("kelvin"),
            })
        lux = self.lux()
        presence = self.presence()
        return {
            "phase": self.phase(),
            "reason": self.reason,
            "state": dict(self.state),
            "ambiance_name": self._ambiance_name(self.state["ambiance"]),
            "level": self.level(),
            "presence": presence,
            "presence_source": self.source,
            "habit_presence": self.habit("presence"),
            "habit_sleep": self.habit("sleep"),
            "lux": lux,
            "lux_threshold": prefs["lux_threshold"],
            "dark": self.dark(),
            "pending": self._pending_kind,
            "absence_delay_s": self.absence_delay(),
            "presence_delay_s": prefs["presence_delay_s"],
            "next_wakeup": (nw.isoformat() if (nw := self.next_wakeup()) else None),
            "transition_progress": self.transition_progress(),
            "animation": self._unsub_tick is not None,
            "effects": dict(self._effects),
            "sensors": sensors,
            "lamps": lamps,
            "covers": self.covers.snapshot() if self.covers.entity_ids() else None,
            "commands_total": self.commands_total,
            "commands_coalesced": self.commands_coalesced,
            "commands_failed": self.commands_failed,
            "commands": list(self.commands),
            "journal": list(self.journal),
        }

    # ------------------------------------------------------------- snapshot
    def applied_kelvin(self) -> int | None:
        """Temperature the room's light really has now (Naturel: follows the dimmer); None for a theme."""
        profile = self.profile()
        if profile is Profile.STANDARD and self.state["ambiance"] not in (NATUREL, BLANC):
            return None
        override = self.prefs()["white_kelvin"] if self.state["ambiance"] == BLANC else None
        return self.module.room_kelvin(self.area_id, self.level(), profile, override)

    def snapshot(self) -> dict[str, Any]:
        theme = self.theme()
        return {
            **{k: self.state[k] for k in ("control", "on", "ambiance", "profile", "suspended", "asleep")},
            "phase": self.phase(),
            "transition_progress": self.transition_progress(),
            "transition_end": self._t_end.isoformat() if self.transition and self._t_end else None,
            "next_wakeup": (nw.isoformat() if (nw := self.next_wakeup()) else None),
            "level": self.level(),
            "kelvin": self.applied_kelvin(),
            "reason": self.reason,
            "presence": self.presence(),
            "presence_source": self.source,
            "lux": self.lux(),
            "effects": dict(self._effects) if theme else {},
            "covers": self.covers.snapshot() if self.covers.entity_ids() else None,
            "controls": self.controls.snapshot() or None,
        }


def _duration(seconds: float) -> str:
    seconds = int(seconds)
    if seconds < 60:
        return f"{seconds} s"
    minutes, rest = divmod(seconds, 60)
    return f"{minutes} min" + (f" {rest} s" if rest else "")
