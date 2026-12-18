"""Virtual lamps, plugs and shutters.

They behave like real hardware: their own device (to put in a room like any
other), a state kept across restarts, a shutter that takes its time to move.
Nothing tells Home Assistant (or Avantium's rooms) that they are not real,
apart from the device's model.
"""

from __future__ import annotations

from datetime import timedelta
from typing import Any

from homeassistant.components.cover import (
    ATTR_POSITION,
    CoverDeviceClass,
    CoverEntity,
    CoverEntityFeature,
)
from homeassistant.components.light import (
    ATTR_BRIGHTNESS,
    ATTR_COLOR_TEMP_KELVIN,
    ATTR_HS_COLOR,
    ColorMode,
    LightEntity,
    LightEntityFeature,
)
from homeassistant.components.switch import SwitchDeviceClass, SwitchEntity
from homeassistant.const import STATE_ON
from homeassistant.core import CALLBACK_TYPE, callback
from homeassistant.helpers.device_registry import DeviceInfo
from homeassistant.helpers.event import async_track_time_interval
from homeassistant.helpers.restore_state import RestoreEntity

from ...const import DOMAIN, VERSION, VIRTUAL_UID_PREFIX

MIN_KELVIN = 2000
MAX_KELVIN = 6500
# A full shutter travel (0 -> 100 %) takes this long, in steps of one second.
COVER_TRAVEL_S = 20
COVER_STEP = timedelta(seconds=1)

MODELS = {
    "light": "Lampe RGB virtuelle",
    "outlet": "Prise connectée virtuelle",
    "cover": "Volet roulant virtuel",
    "screen": "Moustiquaire virtuelle",
}


class VirtualEntity(RestoreEntity):
    """Common identity: one device per piece of equipment, named like it."""

    _attr_has_entity_name = True
    _attr_name = None  # the entity takes the device's name
    _attr_should_poll = False

    def __init__(self, item: dict[str, Any]) -> None:
        self.item_id = item["id"]
        self._attr_unique_id = f"{VIRTUAL_UID_PREFIX}{item['id']}"
        self._attr_device_info = DeviceInfo(
            identifiers={(DOMAIN, f"{VIRTUAL_UID_PREFIX}{item['id']}")},
            name=item["name"],
            manufacturer="Avantium",
            model=MODELS[item["kind"]],
            sw_version=VERSION,
            suggested_area=item.get("area_name"),
        )


class VirtualLight(VirtualEntity, LightEntity):
    """Colour lamp: RGB and white (2000-6500 K), dimmable, accepts transitions."""

    _attr_supported_color_modes = {ColorMode.COLOR_TEMP, ColorMode.HS}
    _attr_supported_features = LightEntityFeature.TRANSITION
    _attr_min_color_temp_kelvin = MIN_KELVIN
    _attr_max_color_temp_kelvin = MAX_KELVIN

    def __init__(self, item: dict[str, Any]) -> None:
        super().__init__(item)
        self._attr_is_on = False
        self._attr_brightness = 255
        self._attr_color_mode = ColorMode.COLOR_TEMP
        self._attr_color_temp_kelvin = 2700
        self._attr_hs_color = None

    async def async_added_to_hass(self) -> None:
        await super().async_added_to_hass()
        if (last := await self.async_get_last_state()) is None:
            return
        attrs = last.attributes
        self._attr_is_on = last.state == STATE_ON
        if isinstance(attrs.get(ATTR_BRIGHTNESS), (int, float)):
            self._attr_brightness = int(attrs[ATTR_BRIGHTNESS])
        if attrs.get("color_mode") == ColorMode.HS and attrs.get(ATTR_HS_COLOR):
            self._attr_color_mode = ColorMode.HS
            self._attr_hs_color = tuple(attrs[ATTR_HS_COLOR])
        elif isinstance(attrs.get(ATTR_COLOR_TEMP_KELVIN), (int, float)):
            self._attr_color_temp_kelvin = int(attrs[ATTR_COLOR_TEMP_KELVIN])

    async def async_turn_on(self, **kwargs: Any) -> None:
        self._attr_is_on = True
        if ATTR_BRIGHTNESS in kwargs:
            self._attr_brightness = max(1, int(kwargs[ATTR_BRIGHTNESS]))
        if ATTR_COLOR_TEMP_KELVIN in kwargs:
            kelvin = int(kwargs[ATTR_COLOR_TEMP_KELVIN])
            self._attr_color_temp_kelvin = min(MAX_KELVIN, max(MIN_KELVIN, kelvin))
            self._attr_color_mode = ColorMode.COLOR_TEMP
            self._attr_hs_color = None
        elif ATTR_HS_COLOR in kwargs:
            self._attr_hs_color = tuple(kwargs[ATTR_HS_COLOR])
            self._attr_color_mode = ColorMode.HS
        self.async_write_ha_state()

    async def async_turn_off(self, **kwargs: Any) -> None:
        self._attr_is_on = False
        self.async_write_ha_state()


class VirtualOutlet(VirtualEntity, SwitchEntity):
    """Smart plug: on / off."""

    _attr_device_class = SwitchDeviceClass.OUTLET

    def __init__(self, item: dict[str, Any]) -> None:
        super().__init__(item)
        self._attr_is_on = False

    async def async_added_to_hass(self) -> None:
        await super().async_added_to_hass()
        if (last := await self.async_get_last_state()) is not None:
            self._attr_is_on = last.state == STATE_ON

    async def async_turn_on(self, **kwargs: Any) -> None:
        self._attr_is_on = True
        self.async_write_ha_state()

    async def async_turn_off(self, **kwargs: Any) -> None:
        self._attr_is_on = False
        self.async_write_ha_state()


class VirtualCover(VirtualEntity, CoverEntity):
    """Roller shutter with a position, moving at 5 % a second like a real motor."""

    _attr_device_class = CoverDeviceClass.SHUTTER
    _attr_supported_features = (
        CoverEntityFeature.OPEN | CoverEntityFeature.CLOSE | CoverEntityFeature.STOP | CoverEntityFeature.SET_POSITION
    )

    def __init__(self, item: dict[str, Any]) -> None:
        super().__init__(item)
        self._position = 100
        self._target: int | None = None
        self._unsub: CALLBACK_TYPE | None = None

    async def async_added_to_hass(self) -> None:
        await super().async_added_to_hass()
        last = await self.async_get_last_state()
        if last is not None and isinstance(last.attributes.get("current_position"), (int, float)):
            self._position = int(last.attributes["current_position"])

    async def async_will_remove_from_hass(self) -> None:
        self._halt()

    @property
    def current_cover_position(self) -> int:
        return self._position

    @property
    def is_closed(self) -> bool:
        return self._position == 0

    @property
    def is_opening(self) -> bool:
        return self._target is not None and self._target > self._position

    @property
    def is_closing(self) -> bool:
        return self._target is not None and self._target < self._position

    def _halt(self) -> None:
        self._target = None
        if self._unsub is not None:
            self._unsub()
            self._unsub = None

    def _move_to(self, target: int) -> None:
        target = max(0, min(100, int(target)))
        if target == self._position:
            self._halt()
            self.async_write_ha_state()
            return
        self._target = target
        if self._unsub is None:
            self._unsub = async_track_time_interval(self.hass, self._step, COVER_STEP)
        self.async_write_ha_state()

    @callback
    def _step(self, _now: Any) -> None:
        if self._target is None:
            self._halt()
            return
        step = 100 // COVER_TRAVEL_S
        if self._target > self._position:
            self._position = min(self._target, self._position + step)
        else:
            self._position = max(self._target, self._position - step)
        if self._position == self._target:
            self._halt()
        self.async_write_ha_state()

    async def async_open_cover(self, **kwargs: Any) -> None:
        self._move_to(100)

    async def async_close_cover(self, **kwargs: Any) -> None:
        self._move_to(0)

    async def async_stop_cover(self, **kwargs: Any) -> None:
        self._halt()
        self.async_write_ha_state()

    async def async_set_cover_position(self, **kwargs: Any) -> None:
        self._move_to(kwargs[ATTR_POSITION])


class VirtualScreen(VirtualCover):
    """Motorised mosquito screen: same motor as the shutter, shown as a screen."""

    _attr_device_class = CoverDeviceClass.SHADE


ENTITY_TYPES: dict[str, type[VirtualEntity]] = {
    "light": VirtualLight,
    "outlet": VirtualOutlet,
    "cover": VirtualCover,
    "screen": VirtualScreen,
}
