"""Actions offered to Home Assistant automations and scripts.

``avantium.set_mode_maison``: change the Mode Maison, e.g. back to Présent
when the smart lock is unlocked or the gate opens.
"""

from __future__ import annotations

import voluptuous as vol
from homeassistant.core import HomeAssistant, ServiceCall, callback
from homeassistant.exceptions import ServiceValidationError
from homeassistant.helpers import config_validation as cv

from .const import DOMAIN

SERVICE_SET_MODE = "set_mode_maison"
SET_MODE_SCHEMA = vol.Schema({
    vol.Required("mode"): cv.string,
    vol.Optional("retour"): vol.Any(cv.date, cv.datetime, cv.string),
})


@callback
def async_register_services(hass: HomeAssistant) -> None:
    async def _set_mode(call: ServiceCall) -> None:
        entries = hass.config_entries.async_loaded_entries(DOMAIN)
        if not entries:
            raise ServiceValidationError("Avantium n'est pas chargé")
        house = entries[0].runtime_data.modules["house"]
        try:
            await house.async_set_mode(call.data["mode"], call.data.get("retour"), source="automatisation")
        except ValueError as err:
            raise ServiceValidationError(str(err)) from err

    hass.services.async_register(DOMAIN, SERVICE_SET_MODE, _set_mode, schema=SET_MODE_SCHEMA)
