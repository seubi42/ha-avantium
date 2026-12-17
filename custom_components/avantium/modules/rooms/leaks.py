"""Water leak detectors of the rooms (role « Fuite d'eau »).

Mixed into :class:`RoomsModule`. The room data lists the detectors; the cards
read their state live and turn the room red. A leak also raises a Home
Assistant notification, dismissed by itself once everything is dry again.
"""

from __future__ import annotations

from typing import Any

from homeassistant.components import persistent_notification
from homeassistant.core import CALLBACK_TYPE, Event, callback
from homeassistant.helpers.event import async_track_state_change_event

from ...core.discovery import Kind, Room, active_equipment

LEAK_NOTIFICATION_ID = "avantium_fuite_eau"


class LeakMixin:
    """Water leak detectors: watch, notify, describe."""

    def _leak_init(self) -> None:
        self._leak_watched: tuple[str, ...] = ()
        self._leak_unsub: CALLBACK_TYPE | None = None
        self._leak_wet: frozenset[str] = frozenset()

    def _leak_sensors(self, room: Room) -> list[str]:
        return [eq.entity.entity_id for eq in active_equipment(room, Kind.ALERT)]

    def _leak_room(self, room: Room) -> list[dict[str, Any]]:
        """Detectors of a room, with their state (the cards follow the state live)."""
        found = []
        for entity_id in self._leak_sensors(room):
            state = self.hass.states.get(entity_id)
            found.append({
                "entity_id": entity_id,
                "name": state.name if state else entity_id,
                "wet": bool(state and state.state == "on"),
            })
        return found

    @callback
    def _watch_leaks(self) -> None:
        watched = tuple(sorted({eid for room in self.managed_rooms() for eid in self._leak_sensors(room)}))
        if watched != self._leak_watched or self._leak_unsub is None:
            self._stop_leaks()
            self._leak_watched = watched
            if watched:
                self._leak_unsub = async_track_state_change_event(self.hass, list(watched), self._leak_changed)
        self._leak_report()

    def _stop_leaks(self) -> None:
        if self._leak_unsub is not None:
            self._leak_unsub()
            self._leak_unsub = None

    @callback
    def _leak_changed(self, event: Event) -> None:
        old, new = event.data.get("old_state"), event.data.get("new_state")
        if new is None or (old is not None and old.state == new.state):
            return
        self._leak_report()
        self._notify()

    @callback
    def _leak_report(self) -> None:
        """Home Assistant notification while a detector says wet."""
        wet = []
        for room in self.managed_rooms():
            for entity_id in self._leak_sensors(room):
                state = self.hass.states.get(entity_id)
                if state is not None and state.state == "on":
                    wet.append((entity_id, state.name, room.area.name))
        ids = frozenset(eid for eid, _, _ in wet)
        if ids == self._leak_wet:
            return
        self._leak_wet = ids
        if not wet:
            persistent_notification.async_dismiss(self.hass, LEAK_NOTIFICATION_ID)
            return
        lines = "\n".join(f"- {name} ({room})" for _, name, room in wet)
        persistent_notification.async_create(
            self.hass,
            f"Un détecteur signale de l'eau :\n{lines}",
            title="Avantium · Fuite d'eau",
            notification_id=LEAK_NOTIFICATION_ID,
        )
