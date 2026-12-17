"""Presence, brightness and the automatic switch-on/off rules.

Mixed into :class:`RoomEngine` (``self`` is the engine)."""

from __future__ import annotations

from datetime import datetime, timedelta
import logging

from homeassistant.core import Event, callback
from homeassistant.helpers.event import async_call_later
from homeassistant.util import dt as dt_util

from ...core import schedule
from ...core.discovery import Kind, Role, active_equipment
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
        door = manual is None and self.door_active()
        if door and not sensors:
            # Door trigger only (WC without a presence sensor).
            self.source = "porte"
            return True
        if not sensors and manual is None and self.door_ready():
            # The door is the only detector: no movement for the hold time = empty.
            self.source = "porte"
            return False
        if not sensors or manual is not None:
            # No sensor, or the sensor is overridden by hand (Présent / Pièce vide / Planning).
            if manual == "planning":
                self.source = "planning"
                return self.habit("presence")
            self.source = "manuel" if manual is not None else None
            return manual
        states = [self.hass.states.get(eq.entity.entity_id) for eq in sensors]
        known = [s for s in states if s and s.state in ("on", "off")]
        if self.door_until is not None and any(s.state == "on" for s in known):
            self._end_door()  # the presence sensor has taken over
        elif door:
            # The door opened before the sensor saw anyone (or it is slow): a trigger more.
            self.source = "porte"
            return True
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

    # ---------------------------------------------------------- door trigger
    def door_sensors(self) -> list[str]:
        """Door contacts of the room (role Ouverture, not a window)."""
        room = self.room()
        if room is None:
            return []
        return [
            eq.entity.entity_id for eq in active_equipment(room, Kind.SECURITY)
            if eq.classification.role == Role.OPENING
            and eq.entity.entity_id.startswith("binary_sensor.")
            and eq.entity.device_class != "window"
        ]

    def door_ready(self) -> bool:
        """Door trigger switched on, with at least one door contact."""
        return bool(self.prefs()["door_trigger"]) and bool(self.door_sensors())

    def door_active(self) -> bool:
        """A door moved less than door_hold_s ago (trigger switched on)."""
        return self.door_until is not None and dt_util.now() < self.door_until and self.door_ready()

    @callback
    def door_moved(self, event: Event) -> None:
        """A door contact opened or closed: presence for the hold time."""
        old, new = event.data.get("old_state"), event.data.get("new_state")
        if old is None or new is None or old.state not in ("on", "off") or new.state not in ("on", "off") or old.state == new.state:
            return
        if not self.door_ready():
            return
        room = self.room()
        sensors = active_equipment(room, Kind.PRESENCE) if room else []
        if any((st := self.hass.states.get(eq.entity.entity_id)) and st.state == "on" for eq in sensors):
            return  # someone is already detected inside (going out, most likely)
        if not self.door_active():
            self._set_trigger(new.entity_id, new.name)
        hold = int(self.prefs()["door_hold_s"])
        self.door_until = dt_util.now() + timedelta(seconds=hold)
        self.door_last = new.name
        self._log("decision", f"{new.name} {'ouverte' if new.state == 'on' else 'fermée'} : pièce occupée pour {_duration(hold)}")
        if self._door_timer:
            self._door_timer()

        @callback
        def _end(_now: datetime | None = None) -> None:
            self._door_timer = None
            self.evaluate()

        self._door_timer = async_call_later(self.hass, hold + 1, _end)
        self.evaluate()

    # ------------------------------------------------------- trigger sensor
    def _note_trigger(self, event: Event) -> None:
        """A presence sensor went from off to on while nothing else saw anyone:
        it is the one that made the room occupied (handy with several sensors)."""
        old, new = event.data.get("old_state"), event.data.get("new_state")
        if new is None or new.state != "on" or (old is not None and old.state == "on"):
            return
        room = self.room()
        sensors = active_equipment(room, Kind.PRESENCE) if room else []
        if new.entity_id not in {eq.entity.entity_id for eq in sensors}:
            return
        others = [st for eq in sensors if eq.entity.entity_id != new.entity_id
                  and (st := self.hass.states.get(eq.entity.entity_id)) is not None]
        if any(st.state == "on" for st in others) or self.door_active():
            return  # the room was already occupied
        self._set_trigger(new.entity_id, new.name)

    def _set_trigger(self, entity_id: str, name: str) -> None:
        self.state["trigger"] = {"entity_id": entity_id, "name": name, "at": dt_util.now().isoformat()}
        self._log("presence", f"Présence détectée par {name}")
        self.module.save_engine_state(self.area_id, self.state)

    def _end_door(self) -> None:
        self.door_until = None
        if self._door_timer:
            self._door_timer()
            self._door_timer = None

    def _assist(self) -> bool:
        """The schedule helps a sensor only once the user has saved one."""
        return self.prefs()["schedule_assist"] and self.module.has_schedule(self.area_id)

    def absence_delay(self) -> int:
        """Absence delay, longer when a sensor says empty during usual presence."""
        prefs = self.prefs()
        if self.source == "porte":
            return 0  # the hold time already was the delay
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
