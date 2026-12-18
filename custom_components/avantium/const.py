"""Constants shared by the whole integration."""

from __future__ import annotations

from typing import Final

from homeassistant.const import Platform

DOMAIN: Final = "avantium"
VERSION: Final = "0.59.10"

PLATFORMS: Final = [Platform.BUTTON, Platform.LIGHT, Platform.NUMBER, Platform.SELECT, Platform.SENSOR, Platform.SWITCH]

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
