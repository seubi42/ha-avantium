"""Virtual equipment module (Général › Installation › Matériel virtuel).

A short catalogue of fake lamps (RGB + white), smart plugs and roller
shutters that an administrator switches on one by one, to try Avantium
without real hardware. Each one is a real Home Assistant entity with its own
device: it goes in a room like any other, and the rooms treat it as
equipment (see ``const.platform_of``). Switched off, its entity and device
are removed from Home Assistant; its room is kept for the next time.

Administrators only.
"""

from __future__ import annotations

from collections.abc import Callable
import logging
from typing import Any

from homeassistant.const import Platform
from homeassistant.core import CALLBACK_TYPE, Event, callback
from homeassistant.helpers import area_registry as ar
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.entity import Entity

from ...const import DOMAIN, VIRTUAL_UID_PREFIX
from ...module import AvantiumModule
from .entities import ENTITY_TYPES, MODELS, VirtualEntity

_LOGGER = logging.getLogger(__name__)

PLATFORM_OF_KIND: dict[str, Platform] = {
    "light": Platform.LIGHT,
    "outlet": Platform.SWITCH,
    "cover": Platform.COVER,
    "screen": Platform.COVER,
}

# The catalogue, in the panel's order: id -> (kind, name).
CATALOGUE: dict[str, tuple[str, str]] = {
    **{f"lampe_{n}": ("light", f"Lampe virtuelle {n}") for n in range(1, 5)},
    **{f"prise_{n}": ("outlet", f"Prise virtuelle {n}") for n in range(1, 4)},
    **{f"volet_{n}": ("cover", f"Volet virtuel {n}") for n in range(1, 4)},
    **{f"moustiquaire_{n}": ("screen", f"Moustiquaire virtuelle {n}") for n in range(1, 3)},
}


class VirtualModule(AvantiumModule):
    key = "virtual"

    async def async_start(self) -> None:
        self._listeners: list[Callable[[], None]] = []
        stored = self.runtime.store.section(self.key)
        self._enabled: set[str] = {i for i in stored.get("enabled") or [] if i in CATALOGUE}
        self._areas: dict[str, str] = {
            k: v for k, v in (stored.get("areas") or {}).items() if k in CATALOGUE and isinstance(v, str)
        }
        self._entities: dict[str, VirtualEntity] = {}
        self._initial: dict[Platform, list[Entity]] = {}
        for item_id in self._enabled:
            entity = self._make(item_id)
            self._initial.setdefault(PLATFORM_OF_KIND[CATALOGUE[item_id][0]], []).append(entity)
        # Left over from a crash between "switched off" and "removed": tidy up.
        for item_id in set(CATALOGUE) - self._enabled:
            self._remove_from_registries(item_id)
        self._unsub: CALLBACK_TYPE = self.hass.bus.async_listen(
            dr.EVENT_DEVICE_REGISTRY_UPDATED, self._device_updated
        )

    async def async_stop(self) -> None:
        self._unsub()
        self._listeners.clear()

    def entities(self, platform: Platform) -> list[Entity]:
        return self._initial.pop(platform, [])

    # ------------------------------------------------------------- listeners
    def add_listener(self, listener: Callable[[], None]) -> Callable[[], None]:
        self._listeners.append(listener)

        def remove() -> None:
            if listener in self._listeners:
                self._listeners.remove(listener)

        return remove

    def _notify(self) -> None:
        for listener in list(self._listeners):
            listener()

    @callback
    def _device_updated(self, event: Event) -> None:
        device = dr.async_get(self.hass).async_get(event.data.get("device_id", ""))
        if device is None or any(i[0] == DOMAIN and i[1].startswith(VIRTUAL_UID_PREFIX) for i in device.identifiers):
            self._notify()  # a room changed in Home Assistant's own device page

    # --------------------------------------------------------------- helpers
    def _device(self, item_id: str) -> dr.DeviceEntry | None:
        """The item's device (HA 2026.3+ lookup, older HA fallback)."""
        reg = dr.async_get(self.hass)
        identifier = (DOMAIN, f"{VIRTUAL_UID_PREFIX}{item_id}")
        if hasattr(reg, "async_get_device_by_identifier"):
            return reg.async_get_device_by_identifier(identifier, self.runtime.entry.entry_id)
        return next((d for d in reg.devices.values() if identifier in d.identifiers), None)

    def _entity_id(self, item_id: str) -> str | None:
        platform = PLATFORM_OF_KIND[CATALOGUE[item_id][0]]
        return er.async_get(self.hass).async_get_entity_id(platform, DOMAIN, f"{VIRTUAL_UID_PREFIX}{item_id}")

    def _make(self, item_id: str) -> VirtualEntity:
        kind, name = CATALOGUE[item_id]
        area = ar.async_get(self.hass).async_get_area(self._areas.get(item_id, ""))
        entity = ENTITY_TYPES[kind]({"id": item_id, "kind": kind, "name": name, "area_name": area.name if area else None})
        self._entities[item_id] = entity
        return entity

    def _remove_from_registries(self, item_id: str) -> None:
        if entity_id := self._entity_id(item_id):
            er.async_get(self.hass).async_remove(entity_id)
        if device := self._device(item_id):
            dr.async_get(self.hass).async_remove_device(device.id)

    def _save(self) -> None:
        self.runtime.store.save_section(self.key, {"enabled": sorted(self._enabled), "areas": dict(self._areas)})

    def _set(self, item_id: str, enabled: bool) -> None:
        if enabled == (item_id in self._enabled):
            return
        if enabled:
            self._enabled.add(item_id)
            self.runtime.async_add_entities(PLATFORM_OF_KIND[CATALOGUE[item_id][0]], [self._make(item_id)])
            _LOGGER.info("Matériel virtuel : %s ajouté", CATALOGUE[item_id][1])
        else:
            self._enabled.discard(item_id)
            if (device := self._device(item_id)) is not None:
                # Its room in Home Assistant comes back with it next time.
                if device.area_id:
                    self._areas[item_id] = device.area_id
                else:
                    self._areas.pop(item_id, None)
            self._remove_from_registries(item_id)
            self._entities.pop(item_id, None)
            _LOGGER.info("Matériel virtuel : %s retiré", CATALOGUE[item_id][1])

    # ----------------------------------------------------------------- panel
    def snapshot(self) -> dict[str, Any]:
        items = []
        for item_id, (kind, name) in CATALOGUE.items():
            device = self._device(item_id) if item_id in self._enabled else None
            items.append({
                "id": item_id,
                "kind": kind,
                "name": (device.name_by_user or device.name) if device else name,
                "model": MODELS[kind],
                "enabled": item_id in self._enabled,
                "entity_id": self._entity_id(item_id) if item_id in self._enabled else None,
                "device_id": device.id if device else None,
                "area_id": device.area_id if device else self._areas.get(item_id),
            })
        return {"items": items}

    async def async_update(self, changes: dict[str, Any]) -> dict[str, Any]:
        action = changes.get("action")
        if action == "set":
            item_id = changes.get("id")
            if item_id not in CATALOGUE:
                raise ValueError(f"Matériel virtuel inconnu : {item_id}")
            self._set(item_id, bool(changes.get("enabled")))
        elif action == "set_all":
            kind = changes.get("kind")
            for item_id, (item_kind, _name) in CATALOGUE.items():
                if kind in (None, item_kind):
                    self._set(item_id, bool(changes.get("enabled")))
        elif action == "area":
            item_id = changes.get("id")
            if item_id not in CATALOGUE:
                raise ValueError(f"Matériel virtuel inconnu : {item_id}")
            area_id = changes.get("area_id") or None
            if area_id and ar.async_get(self.hass).async_get_area(area_id) is None:
                raise ValueError("Pièce inconnue")
            if area_id:
                self._areas[item_id] = area_id
            else:
                self._areas.pop(item_id, None)
            if device := self._device(item_id):
                dr.async_get(self.hass).async_update_device(device.id, area_id=area_id)
        else:
            raise ValueError(f"Action inconnue : {action}")
        self._save()
        self._notify()
        return self.snapshot()
