"""Entities of the natural light module (specification §12.2)."""

from __future__ import annotations

from dataclasses import dataclass
from typing import TYPE_CHECKING, Any

from homeassistant.components.number import NumberEntity, NumberMode
from homeassistant.components.select import SelectEntity
from homeassistant.components.sensor import (
    SensorDeviceClass,
    SensorEntity,
    SensorStateClass,
)
from homeassistant.components.switch import SwitchEntity
from homeassistant.const import EntityCategory, Platform
from homeassistant.exceptions import ServiceValidationError
from homeassistant.helpers.entity import Entity

from ...core.circadian import CurveShape
from ...entity import AvantiumEntity
from .settings import LIMITS, Mode

if TYPE_CHECKING:
    from .module import NaturalLightModule


class _NaturalLightEntity(AvantiumEntity):
    """Refreshes itself whenever the module publishes a change."""

    def __init__(self, module: NaturalLightModule, platform: Platform, key: str) -> None:
        super().__init__(platform.value, key)
        self.module = module

    async def async_added_to_hass(self) -> None:
        self.async_on_remove(self.module.add_listener(self.async_write_ha_state))

    async def _async_apply(self, changes: dict[str, Any]) -> None:
        try:
            await self.module.async_update(changes)
        except ValueError as err:
            raise ServiceValidationError(str(err)) from err


class ReferenceTemperatureSensor(_NaturalLightEntity, SensorEntity):
    """The colour temperature every room in Naturel follows."""

    _attr_native_unit_of_measurement = "K"
    _attr_state_class = SensorStateClass.MEASUREMENT
    _attr_suggested_display_precision = 0
    _attr_icon = "mdi:sun-thermometer-outline"
    _unrecorded_attributes = frozenset(
        {"progression", "elevation_soleil", "temperature_calculee", "phase"}
    )

    @property
    def native_value(self) -> int | None:
        return self.module.published_kelvin

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        return self.module.reference_attributes()


class StatusSensor(_NaturalLightEntity, SensorEntity):
    """Auto / manuel / simulation / dégradé."""

    _attr_device_class = SensorDeviceClass.ENUM
    _attr_options = ["auto", "manuel", "simulation", "degrade"]
    _attr_entity_category = EntityCategory.DIAGNOSTIC
    _attr_icon = "mdi:heart-pulse"

    @property
    def native_value(self) -> str:
        return str(self.module.status)

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        return {"erreur": self.module.error} if self.module.error else {}


class NaturalLightSwitch(_NaturalLightEntity, SwitchEntity):
    """ON: automatic (follows the sun). OFF: manual, frozen at the current value."""

    _attr_icon = "mdi:theme-light-dark"

    @property
    def is_on(self) -> bool:
        return self.module.settings.mode is Mode.AUTO

    async def async_turn_on(self, **kwargs: Any) -> None:
        await self._async_apply({"mode": Mode.AUTO.value})

    async def async_turn_off(self, **kwargs: Any) -> None:
        await self._async_apply({"mode": Mode.MANUAL.value})


@dataclass(frozen=True, slots=True)
class NumberSpec:
    setting: str
    key: str
    icon: str


NUMBERS: tuple[NumberSpec, ...] = (
    NumberSpec("manual_kelvin", "eclairage_temperature_couleur_manuelle", "mdi:thermometer-lines"),
    NumberSpec("min_kelvin", "eclairage_temperature_couleur_min", "mdi:thermometer-low"),
    NumberSpec("max_kelvin", "eclairage_temperature_couleur_max", "mdi:thermometer-high"),
    NumberSpec("interval_s", "eclairage_circadien_intervalle", "mdi:timer-refresh-outline"),
    NumberSpec("min_variation_k", "eclairage_circadien_variation_min", "mdi:delta"),
    NumberSpec("morning_offset_min", "eclairage_circadien_decalage_matin", "mdi:weather-sunset-up"),
    NumberSpec("evening_offset_min", "eclairage_circadien_decalage_soir", "mdi:weather-sunset-down"),
)


class SettingNumber(_NaturalLightEntity, NumberEntity):
    """One numeric setting, bounded like in the panel."""

    _attr_entity_category = EntityCategory.CONFIG
    _attr_mode = NumberMode.BOX

    def __init__(self, module: NaturalLightModule, spec: NumberSpec) -> None:
        super().__init__(module, Platform.NUMBER, spec.key)
        limit = LIMITS[spec.setting]
        self._setting = spec.setting
        self._attr_icon = spec.icon
        self._attr_native_min_value = limit.minimum
        self._attr_native_max_value = limit.maximum
        self._attr_native_step = limit.step
        self._attr_native_unit_of_measurement = limit.unit

    @property
    def native_value(self) -> float:
        return getattr(self.module.settings, self._setting)

    async def async_set_native_value(self, value: float) -> None:
        await self._async_apply({self._setting: value})


class ShapeSelect(_NaturalLightEntity, SelectEntity):
    """Douce / équilibrée / dynamique."""

    _attr_entity_category = EntityCategory.CONFIG
    _attr_options = [shape.value for shape in CurveShape]
    _attr_icon = "mdi:chart-bell-curve-cumulative"

    @property
    def current_option(self) -> str:
        return self.module.settings.shape.value

    async def async_select_option(self, option: str) -> None:
        await self._async_apply({"shape": option})


def build_entities(module: NaturalLightModule) -> dict[Platform, list[Entity]]:
    return {
        Platform.SENSOR: [
            ReferenceTemperatureSensor(module, Platform.SENSOR, "eclairage_temperature_couleur"),
            StatusSensor(module, Platform.SENSOR, "eclairage_circadien_etat"),
        ],
        Platform.SWITCH: [NaturalLightSwitch(module, Platform.SWITCH, "eclairage_circadien")],
        Platform.NUMBER: [SettingNumber(module, spec) for spec in NUMBERS],
        Platform.SELECT: [ShapeSelect(module, Platform.SELECT, "eclairage_circadien_forme")],
    }
