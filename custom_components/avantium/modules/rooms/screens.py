"""Mosquito screens of one room: driven by hand only.

A screen (label « Avantium · Moustiquaire ») is a ``cover`` that no automation
ever moves: not the sun, not Sommeil or the wake-up, not the house modes.
Moving one never pauses the shutters' automation, and it does not count in
their average position. The panel, the cards and the physical controls send
commands here; the cards read the live states from Home Assistant.
"""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

from ...core.discovery import Kind, active_equipment

if TYPE_CHECKING:
    from .engine import RoomEngine

SERVICES = ("open_cover", "close_cover", "stop_cover", "set_cover_position")


class RoomScreens:
    def __init__(self, engine: RoomEngine) -> None:
        self.engine = engine
        self.hass = engine.hass

    def entity_ids(self) -> list[str]:
        room = self.engine.room()
        return [eq.entity.entity_id for eq in active_equipment(room, Kind.SCREEN)] if room else []

    def position(self) -> int | None:
        """Average position, only when every screen reports one."""
        values = []
        for entity_id in self.entity_ids():
            state = self.hass.states.get(entity_id)
            pos = state.attributes.get("current_position") if state else None
            if not isinstance(pos, (int, float)):
                if state is None or state.state not in ("open", "closed"):
                    return None
                pos = 100 if state.state == "open" else 0
            values.append(pos)
        return round(sum(values) / len(values)) if values else None

    async def async_command(self, service: str, position: int | None = None, entity_id: str | None = None) -> None:
        ids = self.entity_ids()
        if entity_id is not None:
            if entity_id not in ids:
                raise ValueError("Cette moustiquaire n'appartient pas à la pièce")
            ids = [entity_id]
        if not ids:
            return
        if service not in SERVICES:
            raise ValueError(f"Commande de moustiquaire inconnue : {service}")
        data: dict[str, Any] = {"entity_id": ids}
        if service == "set_cover_position":
            if position is None or not 0 <= position <= 100:
                raise ValueError("Position entre 0 et 100")
            data["position"] = int(position)
        word = {"open_cover": "ouverture", "close_cover": "fermeture", "stop_cover": "arrêt"}.get(service, f"position {data.get('position')} %")
        self.engine.log("covers", f"Moustiquaire{'s' if len(ids) > 1 else ''} : {word}")
        await self.engine.call_service("cover", service, data)

    async def async_toggle(self) -> None:
        pos = self.position()
        await self.async_command("close_cover" if pos is None or pos > 0 else "open_cover")

    def snapshot(self) -> dict[str, Any]:
        return {"entities": self.entity_ids(), "position": self.position()}
