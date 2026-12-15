"""Versioned persistent storage of AVANTIUM settings.

Everything lives in one HA ``Store`` (``.storage/avantium.settings``), one key
per module. Writes are debounced so that dragging a slider does not hammer the
disk, and HA writes the file atomically.
"""

from __future__ import annotations

from typing import Any

from homeassistant.core import HomeAssistant
from homeassistant.helpers.storage import Store

from .const import SAVE_DELAY_S, STORAGE_KEY, STORAGE_VERSION


class AvantiumStore:
    """Thin wrapper around ``Store`` holding a dict of module sections."""

    def __init__(self, hass: HomeAssistant) -> None:
        self._store: Store[dict[str, Any]] = Store(hass, STORAGE_VERSION, STORAGE_KEY)
        self._data: dict[str, Any] = {}

    async def async_load(self) -> None:
        self._data = await self._store.async_load() or {}

    def section(self, key: str) -> dict[str, Any]:
        """Stored data of one module (empty dict on first run)."""
        return dict(self._data.get(key, {}))

    def save_section(self, key: str, data: dict[str, Any]) -> None:
        """Replace a module's data and schedule a debounced write."""
        self._data[key] = data
        self._store.async_delay_save(lambda: self._data, SAVE_DELAY_S)

    async def async_flush(self) -> None:
        """Write pending changes now (used on unload)."""
        await self._store.async_save(self._data)
