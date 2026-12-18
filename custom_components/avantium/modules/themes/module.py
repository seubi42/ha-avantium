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

from ...const import DOMAIN, platform_of
from ...core.theme_defaults import EFFECTS_ADDED_0_59, EFFECTS_REMOVED_0_59, effect_keys, wled_rule
from ...core.themes import DEFAULT_IDS, DEFAULT_THEMES, WLED, validate_theme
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
        migrated = False
        for theme in self.themes:
            theme.setdefault("enabled", True)
            if "wled" not in theme:  # before v0.38: supplied ambiances get their WLED scenes
                rotate = next((r["rotate_min"] for r in theme.get("models", [])), 10)
                theme["wled"] = wled_rule(theme["id"], rotate)
                migrated = True
        # Ambiances supplied by a newer version are proposed once (never again after a delete).
        seeded = set(stored.get("seeded") or ({t["id"] for t in self.themes} if "themes" in stored else DEFAULT_IDS))
        ids = {t["id"] for t in self.themes}
        added = [copy.deepcopy(t) for t in DEFAULT_THEMES if t["id"] not in seeded and t["id"] not in ids]
        self.themes.extend(added)
        self._seeded = sorted(seeded | set(DEFAULT_IDS))
        migrated |= self._seed_effects(stored)
        if added or migrated or "seeded" not in stored:
            self._store()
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

    def _seed_effects(self, stored: dict[str, Any]) -> bool:
        """Govee effects added to a supplied ambiance reach the stored copy once.

        An effect the user removed later is not put back (`seeded_effects`
        remembers what was already proposed). True when something changed.
        """
        defaults = effect_keys(DEFAULT_THEMES)
        if "seeded_effects" in stored:
            seeded = set(stored["seeded_effects"])
            removed: set[str] = set()
        elif "themes" in stored:  # store older than v0.59
            seeded = defaults - EFFECTS_ADDED_0_59
            removed = EFFECTS_REMOVED_0_59
        else:  # fresh install: the defaults are already there
            seeded, removed = set(defaults), set()
        changed = "seeded_effects" not in stored
        by_id = {t["id"]: t for t in self.themes}
        for key in sorted(defaults - seeded):
            theme_id, model, effect = key.split("|", 2)
            rule = next((r for r in by_id.get(theme_id, {}).get("models", []) if r.get("model") == model), None)
            # A deleted ambiance or model rule stays deleted.
            if rule is not None and effect not in rule["effects"]:
                rule["effects"].append(effect)
                changed = True
        for key in removed:
            theme_id, model, effect = key.split("|", 2)
            theme = by_id.get(theme_id)
            for rule in list((theme or {}).get("models", [])):
                if rule.get("model") == model and effect in rule.get("effects", []):
                    rule["effects"].remove(effect)
                    if not rule["effects"]:
                        theme["models"].remove(rule)
                    changed = True
        self._seeded_effects = sorted(seeded | defaults)
        return changed

    def _store(self) -> None:
        self.runtime.store.save_section(self.key, {"themes": self.themes, "seeded": self._seeded,
                                                   "seeded_effects": self._seeded_effects})

    def _save(self) -> None:
        self._store()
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
        elif action == "try_theme":
            # A draft from the editor, shown in one room until « Essayer » is
            # switched off, or for 2 minutes at most (not saved).
            data = dict(changes.get("theme") or {})
            existing = {t["id"] for t in self.themes if t["id"] != data.get("id")}
            data.pop("id", None)
            theme = validate_theme(data, existing)
            rooms = self.runtime.modules.get("rooms")
            if rooms is None:
                raise ValueError("Module des pièces absent")
            await rooms.async_try_theme(str(changes.get("area_id", "")), theme)
            return self.snapshot()
        elif action == "end_trial":
            # « Essayer » switched off: the room's own light comes back now.
            rooms = self.runtime.modules.get("rooms")
            if rooms is None:
                raise ValueError("Module des pièces absent")
            await rooms.async_end_trial(str(changes.get("area_id", "")))
            return self.snapshot()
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
            if not effects or entry is None or platform_of(entry) in (DOMAIN, WLED) or not entry.device_id:
                continue  # groups and Avantium's own lights have no model; WLED has its own rule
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

    def wled(self) -> dict[str, Any]:
        """WLED strips in HA, with the effects and palettes they offer.

        Effects come from the light, palettes from the strip's palette select
        (unique id ``<mac>_palette_<segment>``, as the HA integration names it).
        """
        ent_reg = er.async_get(self.hass)
        area_reg = ar.async_get(self.hass)
        rooms = self.runtime.modules.get("rooms")
        managed = {
            eq.entity.entity_id
            for room in (rooms.managed_rooms() if rooms else [])
            for eq in room.equipment
            if not eq.classification.excluded
        }
        lamps: list[dict[str, Any]] = []
        effects: list[str] = []
        palettes: list[str] = []
        for state in self.hass.states.async_all("light"):
            entry = ent_reg.async_get(state.entity_id)
            if entry is None or entry.platform != WLED or not state.attributes.get("effect_list"):
                continue  # the main light of a multi-segment strip has no effect
            for effect in state.attributes["effect_list"]:
                if effect not in effects:
                    effects.append(effect)
            if select := wled_sibling(self.hass, state.entity_id, "palette"):
                sel = self.hass.states.get(select)
                for option in (sel.attributes.get("options") or []) if sel else []:
                    if option not in palettes:
                        palettes.append(option)
            area_id = entry.area_id
            if not area_id and entry.device_id:
                device = dr.async_get(self.hass).async_get(entry.device_id)
                area_id = device.area_id if device else None
            area = area_reg.async_get_area(area_id) if area_id else None
            lamps.append({"entity_id": state.entity_id, "name": state.name,
                          "room": area.name if area else None, "managed": state.entity_id in managed})
        return {"lamps": lamps, "effects": effects, "palettes": palettes}

    def snapshot(self) -> dict[str, Any]:
        return {"themes": self.themes, "families": self.families(), "wled": self.wled(), "defaults": DEFAULT_IDS}


def wled_sibling(hass, entity_id: str, key: str) -> str | None:
    """Entity of a WLED segment's palette / speed / intensity, or None.

    The HA integration names the segment light ``<mac>_<segment>`` and its
    controls ``<mac>_<key>_<segment>`` (key: palette, speed, intensity).
    """
    ent_reg = er.async_get(hass)
    entry = ent_reg.async_get(entity_id)
    if entry is None or entry.platform != WLED or "_" not in (entry.unique_id or ""):
        return None
    mac, _, segment = entry.unique_id.rpartition("_")
    domain = "select" if key == "palette" else "number"
    return ent_reg.async_get_entity_id(domain, WLED, f"{mac}_{key}_{segment}")
