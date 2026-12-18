"""Unreachable equipment of the rooms (12A): a silent bubble, like the batteries.

Mixed into :class:`RoomsModule`. A confirmed equipment of a managed room that
has been "unavailable" for 10 minutes or more is listed in the room data
(``unreachable``); the cards and the panel show a grey bubble only then, and
``sensor.avantium_injoignables`` counts them for your own automations. Checked
once a minute (and at every snapshot), so a short Wi-Fi or Zigbee hiccup never
shows.
"""

from __future__ import annotations

from datetime import datetime, timedelta
from typing import Any

from homeassistant.core import callback
from homeassistant.helpers.event import async_track_time_interval
from homeassistant.util import dt as dt_util

from ...core.discovery import ROLE_KIND, Kind, active_equipment

UNREACHABLE_AFTER = timedelta(minutes=10)
CHECK_EVERY = timedelta(minutes=1)
KIND_LABEL = {Kind.LIGHT: "lampe", Kind.PRESENCE: "présence", Kind.ILLUMINANCE: "luminosité", Kind.COVER: "volet", Kind.SCREEN: "moustiquaire",
              Kind.COMMAND: "commande", Kind.SECURITY: "ouverture", Kind.ALERT: "fuite"}


class UnreachableMixin:
    """Confirmed equipment that no longer answers."""

    def _unreach_init(self) -> None:
        self._unreachable: dict[str, list[dict[str, Any]]] = {}

    def _start_unreachable(self) -> None:
        self._unsubs.append(async_track_time_interval(self.hass, self._unreach_tick, CHECK_EVERY))
        self._check_unreachable()

    @callback
    def _unreach_tick(self, _now: datetime) -> None:
        if self._check_unreachable():
            self._notify()

    def _check_unreachable(self, now: datetime | None = None) -> bool:
        """Recompute every managed room's list; True when one changed."""
        now = now or dt_util.utcnow()
        found: dict[str, list[dict[str, Any]]] = {}
        for room in self.managed_rooms():
            items = []
            for eq in active_equipment(room):
                state = self.hass.states.get(eq.entity.entity_id)
                if state is None or state.state != "unavailable" or now - state.last_changed < UNREACHABLE_AFTER:
                    continue
                kind = ROLE_KIND.get(eq.classification.role)
                items.append({
                    "entity_id": eq.entity.entity_id,
                    "name": state.name or eq.entity.entity_id,
                    "kind": KIND_LABEL.get(kind, ""),
                    "since": dt_util.as_local(state.last_changed).isoformat(timespec="seconds"),
                })
            if items:
                found[room.area.id] = sorted(items, key=lambda i: i["name"].lower())
        changed = found != self._unreachable
        self._unreachable = found
        return changed

    def unreachable_room(self, area_id: str) -> list[dict[str, Any]]:
        return list(self._unreachable.get(area_id, []))

    def unreachable_all(self) -> list[dict[str, Any]]:
        """Every unreachable equipment of the house, with its room's name (sensor attributes)."""
        names = {room.area.id: room.area.name for room in self.managed_rooms()}
        return [{**item, "room": names.get(area, area)} for area, items in self._unreachable.items() for item in items]
