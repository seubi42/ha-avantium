"""Entities of the plants module."""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

from homeassistant.components.sensor import SensorEntity, SensorStateClass
from homeassistant.const import Platform

from ...entity import AvantiumEntity

if TYPE_CHECKING:
    from .module import PlantsModule


class PlantsToWaterSensor(AvantiumEntity, SensorEntity):
    """How many plants need water, and which (for your own automations)."""

    _attr_icon = "mdi:watering-can-outline"
    _attr_state_class = SensorStateClass.MEASUREMENT
    _attr_native_unit_of_measurement = "plantes"

    def __init__(self, module: PlantsModule) -> None:
        super().__init__(Platform.SENSOR.value, "plantes_a_arroser")
        self.module = module

    async def async_added_to_hass(self) -> None:
        self.async_on_remove(self.module.add_listener(self.async_write_ha_state))

    @property
    def native_value(self) -> int:
        return len(self.module.to_water())

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        plants = self.module.to_water()
        return {
            "plantes": [pl["name"] for pl in plants],
            "seches": [pl["name"] for pl in plants if self.module._status.get(pl["id"]) == "dry"],
            "suivies": len(self.module.plants),
        }
