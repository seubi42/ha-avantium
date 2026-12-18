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

import asyncio
from collections import deque
from collections.abc import Callable
from datetime import datetime, timedelta
import logging
import random
from typing import TYPE_CHECKING, Any

from homeassistant.core import CALLBACK_TYPE, Event, callback
from homeassistant.helpers.event import async_call_later, async_track_state_change_event, async_track_time_interval
from homeassistant.util import dt as dt_util

from ...core.discovery import Kind, Room, active_equipment
from ...core.room_light import Profile, normal_order, source_power
from ...core.themes import family, model_rule, norm, plan, waiting_color, wled_scenes
from ...core.transitions import LampPoint

from .commands import RoomCommands
from .covers import RoomCovers
from .screens import RoomScreens
from .engine_const import (
    NATUREL,
    BLANC,
    ANIMATION_TICK,
    SCHEDULE_TICK,
    CIRCADIAN_TRANSITION_S,
    FOLLOW_GAP_S,
    SIMULATION_TRANSITION_S,
    JOURNAL_MAX,
    COMMANDS_MAX,
    PRELIGHT_FADE_S,
    PRELIGHT_GAP_K,
    STATE_DEFAULTS,
)
from .engine_output import LampOutput

TRIAL_S = 120  # an ambiance tried from the editor stays this long
REOFF_WINDOW = timedelta(seconds=20)  # a late turn_on seen this long after the room went off
from .engine_presence import PresenceRules
from .engine_report import RoomReport
from .engine_sleep import SleepWake

if TYPE_CHECKING:
    from .module import RoomsModule


_LOGGER = logging.getLogger(__name__)


class RoomEngine(PresenceRules, SleepWake, LampOutput, RoomReport):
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
        self.empty_since: datetime | None = None  # presence false since (plan alert)
        self._pending: CALLBACK_TYPE | None = None  # delayed on / off
        self._pending_kind: str | None = None
        self._pending_until: datetime | None = None  # when the pending switch fires
        # Door trigger: a door contact that moved counts as a presence until then.
        self.door_until: datetime | None = None
        self.door_last: str | None = None  # name of the last door that moved
        self._door_timer: CALLBACK_TYPE | None = None
        self._watched: tuple[str, ...] = ()
        self._step = 0
        self._last_step = dt_util.utcnow()
        self._effects: dict[str, str] = {}
        # Last effect sent to each lamp, kept when _effects is cleared (a click on
        # the same ambiance again): the next draw avoids it when it can.
        self._played: dict[str, str] = {}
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
        # Ambiance tried from the editor (draft, not saved): shown for a while,
        # then the room goes back to what it was.
        self._trial: dict[str, Any] | None = None
        self._trial_unsub: CALLBACK_TYPE | None = None
        self._trial_until: datetime | None = None
        # Diagnostic: what the engine decided, and what it sent.
        # The journal survives a restart (rooms module, avantium.journal): kept
        # for the room's Historique, for every user.
        self.journal: deque[dict[str, Any]] = deque(module.stored_journal(area_id), maxlen=JOURNAL_MAX)
        self._via: str | None = None  # "geste" while a physical control acts
        self.commands: deque[dict[str, Any]] = deque(maxlen=COMMANDS_MAX)
        self.commands_total = 0
        self.commands_failed = 0
        self._last_sig: dict[str, Any] | None = None
        self._last_source = "auto"
        self.covers = RoomCovers(self)
        self.screens = RoomScreens(self)
        self.controls = RoomCommands(self)
        self.commands_coalesced = 0
        self._last_sent: dict[str, float] = {}
        self._queued: dict[str, tuple[str, dict[str, Any]]] = {}
        self._flush: dict[str, CALLBACK_TYPE] = {}
        self._inflight: dict[str, asyncio.Task[None]] = {}  # last command sent to each lamp
        # A cloud lamp (Govee…) can report a turn_on of ours after the room went off
        # (Lab, 17/12): such a lamp is switched off once more, for a short while.
        self._on_contexts: deque[str] = deque(maxlen=60)
        self._reoff: set[str] = set()
        self._off_at: datetime | None = None

    # ------------------------------------------------------------ lifecycle
    @callback
    def async_start(self) -> None:
        self._recover()
        self.async_watch()
        self.covers.async_watch()
        self.hass.async_create_task(self.covers.async_recover(), f"avantium {self.area_id} reprise volets")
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
        for unsub in (self._unsub_states, self._unsub_tick, self._pending, self._unsub_minute, self._unsub_transition, self._door_timer):
            if unsub:
                unsub()
        self._unsub_states = self._unsub_tick = self._pending = self._unsub_minute = self._unsub_transition = None
        self._door_timer = None
        if self._trial_unsub:
            self._trial_unsub()
        self._trial = self._trial_unsub = self._trial_until = None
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
            for kind in (Kind.PRESENCE, Kind.ILLUMINANCE, Kind.LIGHT)
            for eq in (active_equipment(room, kind) if room else [])
        )) + tuple(self.door_sensors())
        if ids == self._watched and self._unsub_states:
            return
        if self._unsub_states:
            self._unsub_states()
            self._unsub_states = None
        self._watched = ids
        if ids:
            self._unsub_states = async_track_state_change_event(self.hass, ids, self._async_sensor_changed)

    @callback
    def _async_sensor_changed(self, event: Event) -> None:
        entity_id = event.data.get("entity_id", "")
        if entity_id.startswith("light."):
            if self._late_turn_on(event):
                return
            # A lamp back after a power cut or a reboot (a WLED strip restarts on
            # its boot preset…) gets the room's light again.
            old, new = event.data.get("old_state"), event.data.get("new_state")
            back = (old is None or old.state in ("unavailable", "unknown")) and new is not None \
                and new.state not in ("unavailable", "unknown")
            if back and not self.transition:
                if self.state["on"]:
                    self._log("decision", f"{new.name} de nouveau joignable : lumière de la pièce renvoyée")
                    self.hass.async_create_task(self.async_apply())
                elif new.state == "on":
                    # Many bulbs light up on their own after a power cut: the room
                    # is off, so the lamp goes off too.
                    self._log("decision", f"{new.name} rallumée seule après une coupure : éteinte (la pièce est éteinte)")
                    self.hass.async_create_task(self._call("turn_off", {"entity_id": new.entity_id}))
            return
        if entity_id in self.door_sensors():
            self.door_moved(event)
            return
        self._note_trigger(event)
        self.evaluate()

    @callback
    def _late_turn_on(self, event: Event) -> bool:
        """A lamp lit by one of our turn_on commands after the room went off: the
        command reached it late (cloud lamp). Switched off again, once per lamp."""
        old, new = event.data.get("old_state"), event.data.get("new_state")
        entity_id = event.data.get("entity_id", "")
        if self.lit() or self.transition or entity_id not in self._reoff or self._off_at is None:
            return False
        if dt_util.utcnow() - self._off_at > REOFF_WINDOW:
            self._reoff.clear()
            return False
        if old is None or new is None or old.state != "off" or new.state != "on" or new.context.id not in self._on_contexts:
            return False
        self._reoff.discard(entity_id)
        self._log("decision", f"{new.name} rallumée par une commande arrivée en retard : éteinte de nouveau")
        self.hass.async_create_task(self._call("turn_off", {"entity_id": entity_id}))
        return True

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
        if self._trial is not None:
            return Profile.STANDARD
        return Profile(self.state["profile"])

    def lit(self) -> bool:
        """Lamps driven by the room: on, or an ambiance being tried."""
        return bool(self.state["on"] or self._trial is not None)

    def level(self) -> int:
        prefs = self.prefs()
        if self.profile() is Profile.STANDARD and self.state.get("auto_level") is not None:
            # Power chosen at the automatic switch-on (hour or brightness), until off or the dimmer.
            return self.state["auto_level"]
        return prefs["sleep_power" if self.profile() is Profile.SLEEP else "standard_power"]

    def _say(self, text: str) -> str:
        """Reason worded after the presence source."""
        if self.source == "planning":
            return text.replace("présence détectée", "présence prévue au planning").replace("Absence", "Fin de plage du planning").replace("Personne", "Hors planning")
        if self.source == "porte":
            return text.replace("présence détectée", "porte").replace("Présence détectée", "Porte").replace("Absence", "Plus de mouvement de porte").replace("Personne", "Porte immobile")
        if self.source == "secours":
            return f"{text} (capteur indisponible, planning)"
        return text

    def theme(self) -> dict[str, Any] | None:
        if self._trial is not None:
            return self._trial
        if self.state["ambiance"] in (NATUREL, BLANC):
            return None
        themes = self.module.runtime.modules.get("themes")
        return themes.get(self.state["ambiance"]) if themes else None

    # ------------------------------------------------------------ automatic
    async def async_turn_on(self, level: float | None = None, source: str = "user") -> None:
        self._last_source = source
        self._drop_trial()
        if source == "user":
            self._interrupt()
        if level is not None:
            if level <= 0:
                await self.async_turn_off(source)
                return
            self.module.remember_level(self.area_id, self.profile(), level)
            self._clear_auto()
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
                self._clear_auto()
                power = None if self.state.get("power_manual") else self._auto_power(first=True)
                if power is not None:
                    self.reason += f" · {power} % ({self._auto_how()})"
        elif source == "simulation":
            self._clear_auto()
            self.reason = "Vacances : simulation de présence (habitudes de la pièce)"
        await self.async_apply()
        self._changed()

    # ------------------------------------------------------------ modes Maison
    async def async_house_leave(self) -> None:
        """The house goes Absent / Vacances: everything off, nobody sleeps here any more."""
        if self.transition:
            self._end_transition()
        self._cancel_pending()
        self.state["asleep"] = False
        self.state["profile"] = str(Profile.STANDARD)
        self.state["wake_exit_at"] = None
        self.state["suspended"] = False
        if self.state["on"]:
            await self.async_turn_off(source="maison")
        else:
            self.evaluate()
            self._changed()

    async def async_house_return(self) -> None:
        """Back to Présent: the automatic rules decide again (someone just came in)."""
        self._last_source = "maison"
        self.state["suspended"] = False
        self.evaluate()
        self._changed()

    # ------------------------------------------------------- automatic power
    def _clear_auto(self) -> None:
        for key in ("auto_level", "auto_source", "auto_lux_part", "auto_lux"):
            self.state.pop(key, None)

    def _auto_power(self, *, first: bool = False) -> int | None:
        """Power from the first source that answers (switch-on), or from the
        source kept since then (adjustment). Stores it as the room level."""
        now = self.module.clock()
        minute = now.hour * 60 + now.minute + now.second / 60
        lux = self.lux()
        prefs = self.prefs()
        if first:
            sources = normal_order(prefs.get("auto_power_order"))
        else:
            sources = [self.state.get("auto_source")]
        for source in sources:
            if source is None:
                return None
            power, part = source_power(prefs, source, minute, lux, None if first else self.state.get("auto_lux_part"))
            if source == "last":
                return None
            if power is None:
                continue
            self.state["auto_level"] = power
            self.state["auto_source"] = source
            if part is not None:
                self.state["auto_lux_part"] = round(part, 1)
                self.state["auto_lux"] = round(lux)
            return power
        return None

    def _auto_how(self) -> str:
        source = self.state.get("auto_source")
        lux = self.state.get("auto_lux")
        if source == "lux":
            return f"{lux} lx"
        if source == "both":
            return f"heure × {self.state.get('auto_lux_part', 0):.0f} % à {lux} lx"
        return f"à {self.module.clock():%H:%M}"

    def auto_power_state(self) -> bool | None:
        """Automatic power (« Auto variateur »): None when no source can give one
        (« Dernière valeur » first, or Sommeil), else whether it drives the level.
        Off between a hand on the dimmer and the switch-off; a lit-off room is on."""
        if self.profile() is not Profile.STANDARD:
            return None
        order = normal_order(self.prefs().get("auto_power_order"))
        if order[0] == "last":
            return None
        if self.state.get("power_manual"):
            return False
        if not self.state["on"]:
            return True
        return self.state.get("auto_source") is not None

    def auto_preview(self) -> int | None:
        """Power the automatic rules would give now (shown on the dimmer when set by hand)."""
        if self.auto_power_state() is None:
            return None
        now = self.module.clock()
        minute = now.hour * 60 + now.minute + now.second / 60
        lux = self.lux()
        prefs = self.prefs()
        for source in normal_order(prefs.get("auto_power_order")):
            if source == "last":
                return None
            power, _part = source_power(prefs, source, minute, lux, None)
            if power is not None:
                return power
        return None

    async def async_set_auto_power(self, on: bool) -> None:
        """Pill « Auto »: on = compute the power now (and at every automatic switch-on);
        off = the level stays set by hand, also for the next switch-ons, until turned on again.
        (A hand on the dimmer only sets it by hand until the room goes off.)"""
        self.state["power_manual"] = not on
        if not self.state["on"]:
            self.module.save_engine_state(self.area_id, self.state)
            self._changed()
            return
        if on:
            self._clear_auto()
            power = self._auto_power(first=True)
            if power is None:
                raise ValueError("Aucune source de puissance disponible (capteur de luminosité ou heure)")
            self.reason = f"Puissance automatique : {power} % ({self._auto_how()})"
            await self.async_apply()
        elif self.state.get("auto_level") is not None:
            self.module.remember_level(self.area_id, self.profile(), self.state["auto_level"])
            self._clear_auto()
            self.reason = "Puissance réglée à la main"
        self._changed()

    async def async_set_automations(self, on: bool) -> None:
        """Every automation of the room at once: switching on/off, power, shutters."""
        await self.async_set(control="auto" if on else "manuel")
        await self.async_set_auto_power(on)
        if self.covers.entity_ids():
            self.module.set_prefs(self.area_id, {"covers_auto": on})
            if on:
                await self.covers.async_resume()
        self._changed()

    async def async_reevaluate(self) -> None:
        """Decide again as if someone had just come in: on or off, and the
        automatic power (the dimmer value and a hand switch-off are forgotten)."""
        if self.state["control"] != "auto" or self.state["asleep"] or self.transition or self.module.house_away():
            self.evaluate()
            return
        self._cancel_pending()
        self.state["suspended"] = False
        presence = self.presence()
        if presence is True and self.dark():
            await self.async_turn_on(source="auto")
            self.reason = "Réévalué · " + self.reason
        elif presence is not None and self.state["on"]:
            await self.async_turn_off(source="auto")
            self.reason = "Réévalué : éteint (" + ("assez de lumière" if presence else "personne") + ")"
        else:
            self.evaluate()
        self._changed()

    async def async_follow_auto_power(self) -> None:
        """Adjust the power chosen at the automatic switch-on while the room
        stays lit, when the room asks for it (until the dimmer is touched)."""
        if not (self.state["on"] and self.state.get("auto_level") is not None and self.state.get("auto_source")):
            return
        if self.transition or self.profile() is not Profile.STANDARD or not self.prefs().get("auto_power_follow"):
            return
        before = self.state["auto_level"]
        power = self._auto_power()
        if power is None or abs(power - before) < 2:
            if power is not None and power != before:
                self.state["auto_level"] = before
            return
        self.reason = f"Puissance ajustée : {power} % ({self._auto_how()})"
        await self.async_apply()
        self._changed()

    async def async_turn_off(self, source: str = "user") -> None:
        self._last_source = source
        if source == "user":
            self._interrupt()
        self._cancel_pending()
        self._stop_animation()
        was_on = self.state["on"] or self._drop_trial()
        self.state["on"] = False
        self._clear_auto()
        if source == "user" and self.state["control"] == "auto" and self.presence():
            self.state["suspended"] = True
            self.reason = "Éteint à la main : se rallumera après une absence"
        elif source == "auto":
            self.reason = "Absence confirmée : éteint"
        elif source == "maison":
            self.reason = self.module.house_reason(self.area_id, leaving=True)
        elif source == "simulation":
            self.reason = "Vacances : fin de la plage simulée"
        room = self.room()
        ids = [eq.entity.entity_id for eq in active_equipment(room, Kind.LIGHT)] if room else []
        self._drop_queued(ids)
        self._watch_late(ids)
        if ids and (was_on or source == "user"):
            await self._call("turn_off", {"entity_id": ids})
        self._changed()

    async def async_set(self, **changes: Any) -> None:
        """control / ambiance / profile from the panel or the entities."""
        tried = self._drop_trial()
        if tried and not self.state["on"]:
            await self._lamps_off()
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
        if self.state["on"] and (tried or {"ambiance", "profile"} & changes.keys()):
            self._stop_animation()
            self._effects.clear()
            await self.async_apply()
        self.evaluate()
        self._changed()

    # ------------------------------------------------------- ambiance trial
    async def async_try_theme(self, theme: dict[str, Any], seconds: int = TRIAL_S) -> None:
        """Show a draft ambiance in the room for a while, then go back."""
        if self.room() is None:
            raise ValueError("Pièce inconnue")
        if self._trial_unsub:
            self._trial_unsub()
        self._trial = theme
        self._trial_until = dt_util.utcnow() + timedelta(seconds=seconds)
        self._stop_animation()
        self._effects.clear()
        self._log("decision", f"Essai de l'ambiance « {theme['name']} » pendant {max(1, round(seconds / 60))} min")

        async def _end(_now: datetime) -> None:
            self._trial_unsub = None
            await self.async_end_trial()

        self._trial_unsub = async_call_later(self.hass, seconds, _end)
        await self.async_apply()
        self._notify_trial()

    async def async_end_trial(self) -> None:
        """End of the trial: the room's own light comes back (or the lamps go off)."""
        if not self._drop_trial():
            return
        self._log("decision", "Fin de l'essai d'ambiance : retour à l'éclairage de la pièce")
        if self.state["on"]:
            await self.async_apply()
        else:
            await self._lamps_off()
        self._notify_trial()

    def _drop_trial(self) -> bool:
        """Forget a running trial (a hand on the room wins); True if there was one."""
        if self._trial is None:
            return False
        if self._trial_unsub:
            self._trial_unsub()
        self._trial = self._trial_unsub = self._trial_until = None
        self._stop_animation()
        self._effects.clear()
        return True

    async def _lamps_off(self) -> None:
        room = self.room()
        ids = [eq.entity.entity_id for eq in active_equipment(room, Kind.LIGHT)] if room else []
        self._drop_queued(ids)
        self._watch_late(ids)
        if ids:
            await self._call("turn_off", {"entity_id": ids})

    def _notify_trial(self) -> None:
        for listener in list(self._listeners):
            listener()
        self.module.notify()

    def trial(self) -> dict[str, Any] | None:
        if self._trial is None or self._trial_until is None:
            return None
        return {"name": self._trial["name"], "until": self._trial_until.isoformat()}

    # ------------------------------------------------- bedtime and wake-up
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

    async def async_apply(self) -> None:
        """Send the room's current light (power + colour/effect) to its lamps."""
        room = self.room()
        if room is None or not self.lit():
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
        picked: set[str] = set()  # scenes taken this round: same name = played together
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
                # Same ambiance still playing (new level, room re-applied): each
                # lamp keeps its scene and its rotation timer; lit again, it
                # comes back with the same scene. A new draw comes with the
                # rotation or when the ambiance is chosen again (Seb, 17/12).
                kept = self._effects.get(entity_id)
                attrs = plan(theme, lamp, index, self._step, self._last_effect(entity_id), self._rng,
                             keep=kept is not None, prefer=picked)
                if attrs is not None and attrs.get("effect"):
                    picked.add(norm(attrs["effect"]))
                keep = kept is not None and attrs is not None and attrs.get("effect") == kept
                if attrs is None:
                    await self._call("turn_off", {"entity_id": entity_id})
                    continue
                if "wled" in attrs:
                    wled = attrs.pop("wled")
                    if keep and entity_id in self._next_effect:
                        await self._call("turn_on", {**data, "effect": attrs["effect"]})  # level only
                        continue
                    self._effects[entity_id] = self._played[entity_id] = attrs["effect"]
                    self._next_effect[entity_id] = dt_util.utcnow() + timedelta(minutes=theme["wled"]["rotate_min"])
                    # Effect first, then its palette / speed / intensity (local, fast).
                    await self._call("turn_on", {**data, **attrs})
                    await self._wled_controls(entity_id, wled)
                    continue
                elif attrs.get("effect"):
                    state = self.hass.states.get(entity_id)
                    running = state is not None and state.state == "on" and state.attributes.get("effect") == attrs["effect"]
                    if keep and running and entity_id in self._next_effect:
                        await self._call("turn_on", data)  # level only: the scene keeps playing
                        continue
                    self._effects[entity_id] = self._played[entity_id] = attrs["effect"]
                    rule = model_rule(theme, lamp)
                    self._next_effect[entity_id] = dt_util.utcnow() + timedelta(minutes=rule["rotate_min"])
                    color = None if running else waiting_color(theme, lamp, index)
                    if color is not None:
                        self._color_then_effect({**data, **color}, {**data, **attrs})
                        continue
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

    async def async_follow_natural_light(self) -> None:
        """New natural light reference: only the temperature moves (spec §6.1)."""
        if self._trial is not None or not self.state["on"] or self.state["ambiance"] != NATUREL or self.profile() is not Profile.STANDARD:
            return
        room = self.room()
        if room is None:
            return
        # A simulated hour moves fast: short transitions, so a Zigbee bulb is not
        # stuck restarting a 30 s fade on every update; one command per lamp per
        # second at most, and none when its (clamped) temperature did not change.
        transition = SIMULATION_TRANSITION_S if self.module.simulating() else CIRCADIAN_TRANSITION_S
        for target in self.module.room_targets(room, self.level(), Profile.STANDARD):
            eid = target["entity_id"]
            state = self.hass.states.get(eid)
            if not (target["kelvin"] and target["brightness"] and state and state.state == "on"):
                continue
            # The level is sent again with the colour: on many Zigbee bulbs a new
            # transition halts the one in progress, which could strand the level
            # halfway (e.g. 38 % instead of 34 %).
            level_ok = abs((state.attributes.get("brightness") or 0) - target["brightness"]) <= 3
            if self._last_kelvin.get(eid) == int(target["kelvin"]) and level_ok:
                continue
            await self.call_service("light", "turn_on", {
                "entity_id": eid,
                "brightness": target["brightness"],
                "color_temp_kelvin": target["kelvin"],
                "transition": transition,
            }, gap=FOLLOW_GAP_S)

    # ------------------------------------------------------------ animation
    def _start_animation(self) -> None:
        if not self._unsub_tick:
            self._last_step = dt_util.utcnow()
            self._unsub_tick = async_track_time_interval(
                self.hass, self._async_tick, ANIMATION_TICK, name=f"avantium {self.area_id} animation"
            )

    def _last_effect(self, entity_id: str) -> str | None:
        """Effect the lamp plays now (or played last), for a draw that avoids it."""
        if entity_id in self._effects:
            return self._effects[entity_id]
        if entity_id in self._played:
            return self._played[entity_id]
        state = self.hass.states.get(entity_id)  # after a restart: what the lamp shows
        return state.attributes.get("effect") if state is not None and state.state == "on" else None

    def _stop_animation(self) -> None:
        if self._unsub_tick:
            self._unsub_tick()
            self._unsub_tick = None
        self._next_effect.clear()

    async def _async_tick(self, now: datetime) -> None:
        theme = self.theme()
        room = self.room()
        if not theme or not self.lit() or room is None or self.profile() is not Profile.STANDARD:
            self._stop_animation()
            return
        period = theme["rgb"]["period_s"]
        advance = theme["rgb"]["animate"] and (now - self._last_step).total_seconds() >= period - 1
        if advance:
            self._step += 1
            self._last_step = now
        targets = {t["entity_id"]: t for t in self.module.room_targets(room, self.level(), Profile.STANDARD)}
        picked: set[str] = set()  # scenes taken in this tick: same name = played together
        for index, (entity_id, target) in enumerate(targets.items()):
            if not target["brightness"] or not self._available(entity_id):
                continue
            lamp = self._lamp(entity_id)
            kind = family(theme, lamp)
            if kind == "rgb" and advance:
                attrs = plan(theme, lamp, index, self._step)
                await self._call("turn_on", {"entity_id": entity_id, **attrs, "transition": round(period * 0.8)})
            elif kind == "wled" and now >= self._next_effect.get(entity_id, now):
                attrs = plan(theme, lamp, index, self._step, self._last_effect(entity_id), self._rng, prefer=picked)
                picked.add(norm(attrs["effect"]))
                wled = attrs.pop("wled")
                self._next_effect[entity_id] = now + timedelta(minutes=theme["wled"]["rotate_min"])
                if len(wled_scenes(theme, lamp)) > 1:  # a single scene keeps playing
                    self._effects[entity_id] = self._played[entity_id] = attrs["effect"]
                    await self._call("turn_on", {"entity_id": entity_id, **attrs})
                    await self._wled_controls(entity_id, wled)
            elif kind == "model" and now >= self._next_effect.get(entity_id, now):
                attrs = plan(theme, lamp, index, self._step, self._last_effect(entity_id), self._rng, prefer=picked)
                if attrs.get("effect"):
                    picked.add(norm(attrs["effect"]))
                self._effects[entity_id] = self._played[entity_id] = attrs["effect"]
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
