"""Base class of Avantium entities."""

from __future__ import annotations

from homeassistant.helpers.device_registry import DeviceEntryType, DeviceInfo
from homeassistant.helpers.entity import Entity

from .const import CORE_DEVICE_ID, DOMAIN, VERSION


class AvantiumEntity(Entity):
    """Common identity: unique ID, explicit entity ID, virtual device.

    Entities never hold business state: they read it from their module and
    are refreshed when the module notifies a change.
    """

    _attr_has_entity_name = True
    _attr_should_poll = False

    def __init__(self, platform: str, key: str) -> None:
        # The unique ID is what HA keys the registry on: renaming the entity
        # in the UI never loses its settings.
        self._attr_unique_id = f"{DOMAIN}_{key}"
        self._attr_translation_key = key
        # Suggested entity ID, as in the specification (§12). Only used the
        # first time; the user can rename it afterwards.
        self.entity_id = f"{platform}.{DOMAIN}_{key}"
        self._attr_device_info = DeviceInfo(
            identifiers={(DOMAIN, CORE_DEVICE_ID)},
            name="Avantium",
            manufacturer="Avantium",
            model="Moteur global",
            sw_version=VERSION,
            entry_type=DeviceEntryType.SERVICE,
        )
