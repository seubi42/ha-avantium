"""Avantium: room automation engine for Home Assistant."""

from __future__ import annotations

from homeassistant.core import HomeAssistant
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.typing import ConfigType

from .const import DOMAIN, PLATFORMS
from .panel import async_register_panel, async_unregister_panel
from .runtime import AvantiumConfigEntry, AvantiumRuntime
from .services import async_register_services
from .websocket import async_register_websocket_commands

CONFIG_SCHEMA = cv.config_entry_only_config_schema(DOMAIN)


async def async_setup(hass: HomeAssistant, config: ConfigType) -> bool:
    """Actions for automations (they exist even before the entry is loaded)."""
    async_register_services(hass)
    return True


async def async_setup_entry(hass: HomeAssistant, entry: AvantiumConfigEntry) -> bool:
    """Start the engine, its entities and the admin panel."""
    runtime = AvantiumRuntime(hass, entry)
    await runtime.async_setup()
    entry.runtime_data = runtime

    async_register_websocket_commands(hass)
    await async_register_panel(hass)
    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
    return True


async def async_unload_entry(hass: HomeAssistant, entry: AvantiumConfigEntry) -> bool:
    """Stop everything: no timer or listener may survive an unload."""
    unloaded = await hass.config_entries.async_unload_platforms(entry, PLATFORMS)
    if unloaded:
        async_unregister_panel(hass)
        await entry.runtime_data.async_unload()
    return unloaded
