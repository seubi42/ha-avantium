"""Backup module: save every Avantium setting to a file, and restore it.

The file is plain JSON, made in the panel ("Sauvegarde" tab, administrators):
rooms (hardware, preferences, plannings, physical controls), house defaults,
natural light, ambiances and the house plan. Home Assistant's own backups
already contain Avantium; this file is for keeping a copy at hand, going back
after a bad change, or moving to another Home Assistant.

Restoring is done in two steps: the panel first sends the file to ``inspect``
(what it contains, what does not match this house), then to ``restore`` with
the parts to bring back. The current settings are kept aside first, so the
restore can be undone once. The entry is then reloaded: every module starts
again from the restored settings, exactly as after a restart.
"""

from __future__ import annotations

import copy
from typing import Any

from homeassistant.const import Platform
from homeassistant.helpers import area_registry as ar
from homeassistant.helpers.entity import Entity
from homeassistant.helpers.storage import Store
from homeassistant.util import dt as dt_util

from ...const import DOMAIN, VERSION
from ...core.plan import validate_plan
from ...module import AvantiumModule

FORMAT = "avantium-backup"
FORMAT_VERSION = 1

# Parts of a backup, in the panel's order: store section -> label.
PARTS: dict[str, str] = {
    "rooms": "Pièces",
    "natural_light": "Lumière naturelle",
    "themes": "Ambiances",
    "plan": "Plan de la maison",
}
# Managed rooms, bedrooms and equipment roles are HA labels, not store data:
# they travel in the file under this key and come back with the "rooms" part.
LABELS = "labels"

PREVIOUS_KEY = f"{DOMAIN}.backup_previous"
PREVIOUS_VERSION = 1


def _summary(sections: dict[str, Any], area_names: dict[str, str]) -> dict[str, Any]:
    """What a set of settings holds, in words the panel can show."""
    rooms = sections.get("rooms") or {}
    labels = sections.get(LABELS) or {}
    managed = [a for a, f in (labels.get("areas") or {}).items() if isinstance(f, dict) and f.get("managed")]
    room_ids = managed if LABELS in sections else list(rooms.get("validated") or {})
    themes = (sections.get("themes") or {}).get("themes") or []
    plan = (sections.get("plan") or {}).get("plan") or {}
    floors = plan.get("floors") if isinstance(plan, dict) else None
    return {
        "parts": [key for key in PARTS if key in sections],
        "rooms": sorted(
            ({"area_id": a, "name": area_names.get(a), "found": a in area_names} for a in room_ids),
            key=lambda r: (not r["found"], (r["name"] or r["area_id"]).lower()),
        ),
        "schedules": sum(1 for s in (rooms.get("schedules") or {}).values() if s),
        "controls": sum(len(per) for per in (rooms.get("commands") or {}).values() if isinstance(per, dict)),
        "custom_prefs": sum(len(g) for g in (rooms.get("custom") or {}).values() if isinstance(g, list)),
        "ambiances": len(themes) if isinstance(themes, list) else 0,
        "floors": len(floors) if isinstance(floors, list) else 0,
        "roles": len(labels.get("entities") or {}),
    }


def check_backup(backup: Any) -> dict[str, Any]:
    """Sections of a backup file, cleaned; ValueError with a readable message otherwise."""
    if not isinstance(backup, dict) or backup.get("format") != FORMAT:
        raise ValueError("Ce fichier n'est pas une sauvegarde Avantium")
    if not isinstance(backup.get("format_version"), int) or backup["format_version"] > FORMAT_VERSION:
        raise ValueError("Sauvegarde faite par une version plus récente d'Avantium : mettez Avantium à jour d'abord")
    sections = backup.get("sections")
    if not isinstance(sections, dict):
        raise ValueError("Sauvegarde incomplète : aucun réglage trouvé")
    cleaned: dict[str, Any] = {}
    for key, value in sections.items():
        if key not in PARTS and key != LABELS:
            continue  # a part this version does not know: left out
        if not isinstance(value, dict):
            raise ValueError(f"Sauvegarde abîmée : partie « {PARTS.get(key, 'Pièces')} » illisible")
        cleaned[key] = copy.deepcopy(value)
    themes = cleaned.get("themes", {}).get("themes")
    if themes is not None and (not isinstance(themes, list) or not all(isinstance(t, dict) and t.get("id") for t in themes)):
        raise ValueError("Sauvegarde abîmée : ambiances illisibles")
    if (plan := cleaned.get("plan", {}).get("plan")) is not None:
        try:
            validate_plan(plan)
        except ValueError as err:
            raise ValueError(f"Sauvegarde abîmée : plan de la maison illisible ({err})") from err
    labels = cleaned.get(LABELS)
    if labels is not None and not all(isinstance(labels.get(k, {}), dict) for k in ("areas", "entities")):
        raise ValueError("Sauvegarde abîmée : pièces gérées et rôles illisibles")
    if not set(cleaned) - {LABELS}:
        raise ValueError("Sauvegarde vide : aucun réglage à restaurer")
    return cleaned


class BackupModule(AvantiumModule):
    key = "backup"

    def __init__(self, runtime) -> None:
        super().__init__(runtime)
        self._previous_store: Store[dict[str, Any]] = Store(self.hass, PREVIOUS_VERSION, PREVIOUS_KEY)
        self._previous: dict[str, Any] | None = None
        self._restoring = False

    async def async_start(self) -> None:
        self._previous = await self._previous_store.async_load()

    async def async_stop(self) -> None:
        return None

    def entities(self, platform: Platform) -> list[Entity]:
        return []

    def _area_names(self) -> dict[str, str]:
        return {area.id: area.name for area in ar.async_get(self.hass).async_list_areas()}

    def _current(self) -> dict[str, Any]:
        """Every setting as it is now, defaults included (a part never changed is still saved)."""
        sections = {k: copy.deepcopy(v) for k, v in self.runtime.store.sections().items() if k in PARTS}
        natural = self.runtime.modules.get("natural_light")
        if "natural_light" not in sections and getattr(natural, "settings", None) is not None:
            sections["natural_light"] = natural.settings.to_dict()
        rooms = self.runtime.modules.get("rooms")
        if rooms is not None:
            sections.setdefault("rooms", {})  # rooms set up through labels only
            sections[LABELS] = rooms.labels_backup()
        return sections

    def export(self) -> dict[str, Any]:
        """The backup file's content."""
        sections = self._current()
        return {
            "format": FORMAT,
            "format_version": FORMAT_VERSION,
            "version": VERSION,
            "exported_at": dt_util.now().isoformat(),
            "summary": _summary(sections, self._area_names()),
            "sections": sections,
        }

    def snapshot(self) -> dict[str, Any]:
        names = self._area_names()
        previous = None
        if self._previous and isinstance(self._previous.get("sections"), dict):
            previous = {
                "saved_at": self._previous.get("saved_at"),
                "version": self._previous.get("version"),
                "summary": _summary(self._previous["sections"], names),
            }
        return {
            "version": VERSION,
            "parts": [{"key": k, "name": v} for k, v in PARTS.items()],
            "summary": _summary(self._current(), names),
            "previous": previous,
        }

    async def async_update(self, changes: dict[str, Any]) -> dict[str, Any]:
        action = changes.get("action")
        if action == "export":
            return {**self.snapshot(), "backup": self.export()}
        if action == "inspect":
            sections = check_backup(changes.get("backup"))
            backup = changes["backup"]
            return {
                **self.snapshot(),
                "inspect": {
                    "version": backup.get("version"),
                    "exported_at": backup.get("exported_at"),
                    "summary": _summary(sections, self._area_names()),
                },
            }
        if action == "restore":
            sections = check_backup(changes.get("backup"))
            parts = changes.get("parts") or [k for k in sections if k in PARTS]
            if not isinstance(parts, list) or not all(p in PARTS for p in parts):
                raise ValueError("Parties à restaurer inconnues")
            chosen = {k: v for k, v in sections.items() if k in parts or (k == LABELS and "rooms" in parts)}
            if not set(chosen) & set(PARTS):
                raise ValueError("Rien à restaurer : choisissez au moins une partie présente dans le fichier")
            missing = await self._async_apply(chosen, keep_previous=True)
            return {"restored": sorted(k for k in chosen if k in PARTS), "missing": missing, "reloading": True}
        if action == "undo":
            if not self._previous or not isinstance(self._previous.get("sections"), dict):
                raise ValueError("Aucune restauration à annuler")
            missing = await self._async_apply(copy.deepcopy(self._previous["sections"]), keep_previous=False, replace_all=True)
            return {"restored": sorted(PARTS), "missing": missing, "reloading": True, "undone": True}
        raise ValueError(f"Action inconnue : {action}")

    async def _async_apply(
        self, sections: dict[str, Any], *, keep_previous: bool, replace_all: bool = False
    ) -> dict[str, list[str]]:
        """Write the settings, keep the old ones aside, and reload Avantium.

        Returns the rooms and entities of the backup this house does not have.
        """
        if self._restoring:
            raise ValueError("Une restauration est déjà en cours")
        self._restoring = True
        store = self.runtime.store
        current = store.sections()
        if keep_previous:
            self._previous = {
                "saved_at": dt_util.now().isoformat(),
                "version": VERSION,
                "sections": self._current(),
            }
            await self._previous_store.async_save(self._previous)
        else:
            self._previous = None
            await self._previous_store.async_remove()
        labels = sections.pop(LABELS, None)
        data = {k: v for k, v in current.items() if k not in PARTS} if replace_all else dict(current)
        data.update(sections)
        if "natural_light" in sections:
            data.pop("natural_light_state", None)  # recomputed from the restored settings
        await store.async_replace(data)
        missing: dict[str, list[str]] = {"areas": [], "entities": []}
        rooms = self.runtime.modules.get("rooms")
        if labels is not None and rooms is not None:
            missing = rooms.restore_labels(labels)
        self.hass.config_entries.async_schedule_reload(self.runtime.entry.entry_id)
        return missing
