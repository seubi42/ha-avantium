"""Number platform: collects the number entities of every AVANTIUM module."""

from __future__ import annotations

from homeassistant.const import Platform
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback

from .runtime import AvantiumConfigEntry


async def async_setup_entry(
    hass: HomeAssistant,
    entry: AvantiumConfigEntry,
    async_add_entities: AddConfigEntryEntitiesCallback,
) -> None:
    entry.runtime_data.setup_platform(Platform.NUMBER, async_add_entities)
