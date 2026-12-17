"""Home Assistant's « Télécharger les diagnostics »: the Avantium diagnostic report."""

from __future__ import annotations

from typing import Any

from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant


async def async_get_config_entry_diagnostics(hass: HomeAssistant, entry: ConfigEntry) -> dict[str, Any]:
    diagnostic = entry.runtime_data.modules.get("diagnostic")
    if diagnostic is None:
        return {"erreur": "Module de diagnostic absent"}
    return diagnostic.report()
