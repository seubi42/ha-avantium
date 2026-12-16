"""Presence, brightness and the automatic switch-on/off rules.

Mixed into :class:`RoomEngine` (``self`` is the engine)."""

from __future__ import annotations

from datetime import datetime, timedelta
import logging

from homeassistant.core import callback
from homeassistant.helpers.event import async_call_later
from homeassistant.util import dt as dt_util

from ...core import schedule
from ...core.discovery import Kind, active_equipment
from .engine_const import _duration

_LOGGER = logging.getLogger(__name__)


class PresenceRules:
    """Presence, brightness and the automatic switch-on/off rules."""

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
        if self.module.house_away():
            # Modes Maison: detection switches nothing on or off (a hand still works).
            self._cancel_pending()
            self.reason = self.module.house_reason(self.area_id)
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
        if presence is False:
            self.empty_since = self.empty_since or dt_util.now()
        else:
            self.empty_since = None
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
        self._pending_until = dt_util.now() + timedelta(seconds=delay) if delay > 0 else None

        @callback
        def _fire(_now: datetime | None = None) -> None:
            self._pending = None
            self._pending_kind = None
            self._pending_until = None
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
        self._pending_until = None

    # ------------------------------------------------------------- commands
