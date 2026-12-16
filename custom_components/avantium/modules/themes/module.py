"""Themes module: global list of themes, shared by every room.

Seeded with a few ready-made themes on first run. The panel edits them; the
room engine reads them when a room's ambiance is a theme. Admin only.
"""

from __future__ import annotations

from collections.abc import Callable
import copy
from typing import Any

from homeassistant.const import Platform
from homeassistant.helpers import area_registry as ar, device_registry as dr, entity_registry as er
from homeassistant.helpers.entity import Entity

from ...const import DOMAIN
from ...core.themes import DEFAULT_IDS, DEFAULT_THEMES, validate_theme
from ...module import AvantiumModule


class ThemesModule(AvantiumModule):
    key = "themes"

    def __init__(self, runtime) -> None:
        super().__init__(runtime)
        self.themes: list[dict[str, Any]] = []
        self._listeners: list[Callable[[], None]] = []

    async def async_start(self) -> None:
        stored = self.runtime.store.section(self.key)
        self.themes = stored.get("themes") if "themes" in stored else copy.deepcopy(DEFAULT_THEMES)
        for theme in self.themes:
            theme.setdefault("enabled", True)
        # Ambiances supplied by a newer version are proposed once (never again after a delete).
        seeded = set(stored.get("seeded") or ({t["id"] for t in self.themes} if "themes" in stored else DEFAULT_IDS))
        ids = {t["id"] for t in self.themes}
        added = [copy.deepcopy(t) for t in DEFAULT_THEMES if t["id"] not in seeded and t["id"] not in ids]
        self.themes.extend(added)
        self._seeded = sorted(seeded | set(DEFAULT_IDS))
        if added or "seeded" not in stored:
            self.runtime.store.save_section(self.key, {"themes": self.themes, "seeded": self._seeded})
        if (rooms := self.runtime.modules.get("rooms")) is not None:
            self._listeners.append(rooms.themes_changed)

    async def async_stop(self) -> None:
        self._listeners.clear()

    def entities(self, platform: Platform) -> list[Entity]:
        return []

    def add_listener(self, listener: Callable[[], None]) -> Callable[[], None]:
        self._listeners.append(listener)
        return lambda: self._listeners.remove(listener) if listener in self._listeners else None

    def enabled(self) -> list[dict[str, Any]]:
        """Ambiances offered in the rooms (the disabled ones are kept, hidden)."""
        return [t for t in self.themes if t.get("enabled", True)]

    def get(self, theme_id: str) -> dict[str, Any] | None:
        return next((t for t in self.themes if t["id"] == theme_id), None)

    def _save(self) -> None:
        self.runtime.store.save_section(self.key, {"themes": self.themes, "seeded": self._seeded})
        for listener in list(self._listeners):
            listener()

    async def async_update(self, changes: dict[str, Any]) -> dict[str, Any]:
        action = changes.get("action")
        if action == "save_theme":
            data = changes.get("theme") or {}
            existing = {t["id"] for t in self.themes if t["id"] != data.get("id")}
            if data.get("id") and not self.get(data["id"]):
                raise ValueError("Ambiance inconnue")
            theme = validate_theme(data, existing)
            index = next((i for i, t in enumerate(self.themes) if t["id"] == theme["id"]), None)
            if index is None:
                self.themes.append(theme)
            else:
                self.themes[index] = theme
        elif action == "enable_theme":
            theme = self.get(changes.get("id", ""))
            if theme is None:
                raise ValueError("Ambiance inconnue")
            theme["enabled"] = bool(changes.get("enabled", True))
        elif action == "enable_all":
            for theme in self.themes:
                theme["enabled"] = bool(changes.get("enabled", True))
        elif action == "delete_theme":
            self.themes = [t for t in self.themes if t["id"] != changes.get("id")]
        elif action == "move_theme":
            theme = self.get(changes.get("id", ""))
            if theme is None:
                raise ValueError("Ambiance inconnue")
            index = self.themes.index(theme)
            target = max(0, min(len(self.themes) - 1, index + (1 if changes.get("down") else -1)))
            self.themes.insert(target, self.themes.pop(index))
        elif action == "restore_defaults":
            ids = {t["id"] for t in self.themes}
            self.themes.extend(copy.deepcopy(t) for t in DEFAULT_THEMES if t["id"] not in ids)
        else:
            raise ValueError(f"Action inconnue : {action}")
        self._save()
        return self.snapshot()

    def families(self) -> list[dict[str, Any]]:
        """Every light with native effects in HA, grouped by device model.

        Lamps outside a managed room are listed too (``managed`` False), so a
        theme can be prepared before the lamp is placed in a room.
        """
        ent_reg = er.async_get(self.hass)
        dev_reg = dr.async_get(self.hass)
        area_reg = ar.async_get(self.hass)
        rooms = self.runtime.modules.get("rooms")
        managed = {
            eq.entity.entity_id
            for room in (rooms.managed_rooms() if rooms else [])
            for eq in room.equipment
            if not eq.classification.excluded
        }
        groups: dict[str, dict[str, Any]] = {}
        for state in self.hass.states.async_all("light"):
            effects = list(state.attributes.get("effect_list") or [])
            entry = ent_reg.async_get(state.entity_id)
            if not effects or entry is None or entry.platform == DOMAIN or not entry.device_id:
                continue  # groups and Avantium's own lights have no model
            device = dev_reg.async_get(entry.device_id)
            if device is None or not device.model:
                continue
            area_id = entry.area_id or device.area_id
            area = area_reg.async_get_area(area_id) if area_id else None
            group = groups.setdefault(device.model, {
                "model": device.model,
                "manufacturer": device.manufacturer,
                "effects": effects,
                "lamps": [],
                "managed": False,
            })
            in_room = state.entity_id in managed
            group["managed"] = group["managed"] or in_room
            group["lamps"].append({
                "entity_id": state.entity_id,
                "name": state.name,
                "room": area.name if area else None,
                "managed": in_room,
            })
        return sorted(groups.values(), key=lambda g: (not g["managed"], g["model"]))

    def snapshot(self) -> dict[str, Any]:
        return {"themes": self.themes, "families": self.families(), "defaults": DEFAULT_IDS}
