"""Constants shared by the whole integration."""

from __future__ import annotations

from typing import Any, Final

from homeassistant.const import Platform

DOMAIN: Final = "avantium"
VERSION: Final = "0.66.1"

PLATFORMS: Final = [Platform.BUTTON, Platform.COVER, Platform.LIGHT, Platform.NUMBER, Platform.SELECT, Platform.SENSOR, Platform.SWITCH]

# Persistent storage (.storage/avantium.settings), written through HA's Store.
STORAGE_KEY: Final = f"{DOMAIN}.settings"
STORAGE_VERSION: Final = 1
SAVE_DELAY_S: Final = 2.0

# Admin panel.
PANEL_URL_PATH: Final = "avantium"
PANEL_TITLE: Final = "Avantium"
PANEL_ICON: Final = "avantium:logo"  # panel/frontend/cards/avantium-icons.js
PANEL_ELEMENT: Final = "avantium-panel"
STATIC_URL: Final = "/avantium_static"

# Virtual device that carries the global entities.
CORE_DEVICE_ID: Final = "avantium_core"

# Virtual equipment (Général › Installation › Matériel virtuel): fake lamps,
# plugs and shutters made by Avantium for testing. Their unique IDs start with
# this prefix, and the rest of Avantium sees them as hardware from another
# integration, exactly like the real thing.
VIRTUAL_UID_PREFIX: Final = "virtual_"
VIRTUAL_PLATFORM: Final = "avantium_virtual"


def platform_of(entry: Any) -> str:
    """Integration of a registry entry, as Avantium must see it.

    Avantium's own entities are never equipment (no recursion), but its
    virtual equipment is: it reports a platform of its own.
    """
    if entry.platform == DOMAIN and (entry.unique_id or "").startswith(VIRTUAL_UID_PREFIX):
        return VIRTUAL_PLATFORM
    return entry.platform
