"""Config flow: one AVANTIUM entry per Home Assistant.

All settings are edited from the AVANTIUM panel (admin only) or through the
configuration entities, so the flow only confirms the installation.
"""

from __future__ import annotations

from typing import Any

from homeassistant.config_entries import ConfigFlow, ConfigFlowResult

from .const import DOMAIN


class AvantiumConfigFlow(ConfigFlow, domain=DOMAIN):
    """Install AVANTIUM."""

    VERSION = 1

    async def async_step_user(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        if user_input is not None:
            return self.async_create_entry(title="AVANTIUM", data={})
        return self.async_show_form(step_id="user")
