"""Entities of the rooms module."""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

from homeassistant.components.button import ButtonEntity
from homeassistant.components.sensor import SensorEntity, SensorStateClass
from homeassistant.const import Platform
from homeassistant.helpers import area_registry as ar
from homeassistant.helpers.entity import Entity
from homeassistant.util import dt as dt_util

from ...entity import AvantiumEntity

if TYPE_CHECKING:
    from .module import RoomsModule


class ManagedRoomsSensor(AvantiumEntity, SensorEntity):
    """Number of rooms Avantium manages, with their names and validation."""

    _attr_icon = "mdi:home-lightbulb-outline"
    _attr_state_class = SensorStateClass.MEASUREMENT
    _attr_native_unit_of_measurement = "pièces"

    def __init__(self, module: RoomsModule) -> None:
        super().__init__(Platform.SENSOR.value, "pieces_gerees")
        self.module = module

    async def async_added_to_hass(self) -> None:
        self.async_on_remove(self.module.add_listener(self.async_write_ha_state))

    @property
    def native_value(self) -> int:
        return len(self.module.managed_rooms())

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        rooms = self.module.managed_rooms()
        return {
            "pieces": [room.area.name for room in rooms],
            "validees": [room.area.name for room in rooms if self.module.validation(room) == "validee"],
        }


class BatteriesToChangeSensor(AvantiumEntity, SensorEntity):
    """Cells to change and batteries to charge in the whole house (for your own automations)."""

    _attr_icon = "mdi:battery-alert-variant-outline"
    _attr_state_class = SensorStateClass.MEASUREMENT
    _attr_native_unit_of_measurement = "appareils"

    def __init__(self, module: RoomsModule) -> None:
        super().__init__(Platform.SENSOR.value, "piles_a_changer")
        self.module = module

    async def async_added_to_hass(self) -> None:
        self.async_on_remove(self.module.add_listener(self.async_write_ha_state))

    def _items(self) -> list[dict[str, Any]]:
        return [i for i in self.module.battery_items() if i.get("alert")]

    @property
    def native_value(self) -> int:
        return len(self._items())

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        items = self._items()
        return {
            "appareils": [i["name"] for i in items],
            "pieces": sorted({area.name for i in items if i.get("area_id") and (area := ar.async_get(self.hass).async_get_area(i["area_id"]))}),
            "a_recharger": [i["name"] for i in items if i.get("kind") == "batterie"],
            "vides": [i["name"] for i in items if i.get("status") == "vide"],
        }


class UnreachableSensor(AvantiumEntity, SensorEntity):
    """Confirmed equipment of the managed rooms unavailable for 10 minutes or more."""

    _attr_icon = "mdi:lan-disconnect"
    _attr_state_class = SensorStateClass.MEASUREMENT
    _attr_native_unit_of_measurement = "appareils"

    def __init__(self, module: RoomsModule) -> None:
        super().__init__(Platform.SENSOR.value, "injoignables")
        self.module = module

    async def async_added_to_hass(self) -> None:
        self.async_on_remove(self.module.add_listener(self.async_write_ha_state))

    @property
    def native_value(self) -> int:
        return len(self.module.unreachable_all())

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        items = self.module.unreachable_all()
        return {
            "appareils": [f"{i['room']} · {i['name']}" for i in items],
            "entites": [i["entity_id"] for i in items],
            "pieces": sorted({i["room"] for i in items}),
        }


class ReevaluateHouseButton(AvantiumEntity, ButtonEntity):
    """Decide again in every room: on or off, with the automatic power."""

    _attr_icon = "mdi:refresh-auto"

    def __init__(self, module: RoomsModule) -> None:
        super().__init__(Platform.BUTTON.value, "reevaluer")
        self.module = module

    async def async_press(self) -> None:
        for engine in list(self.module.engines.values()):
            await engine.async_reevaluate()


def build_entities(module: RoomsModule) -> dict[Platform, list[Entity]]:
    return {
        Platform.SENSOR: [ManagedRoomsSensor(module), BatteriesToChangeSensor(module), UnreachableSensor(module)],
        Platform.BUTTON: [ReevaluateHouseButton(module)],
    }


# ------------------------------------------------------------ room entities
from homeassistant.components.light import ATTR_BRIGHTNESS, ColorMode, LightEntity  # noqa: E402
from homeassistant.components.select import SelectEntity  # noqa: E402
from homeassistant.components.switch import SwitchEntity  # noqa: E402
from homeassistant.helpers.device_registry import DeviceInfo  # noqa: E402

from ...const import DOMAIN  # noqa: E402
from ...core.discovery import Kind, Room, active_equipment, slugify  # noqa: E402


class _RoomEntity(Entity):
    """Entity of one room: its own device, named after the area."""

    _attr_has_entity_name = True
    _attr_should_poll = False

    def __init__(self, module, engine, room: Room, platform: Platform, key: str, suffix: str) -> None:
        self.module = module
        self.engine = engine
        self._attr_unique_id = f"{DOMAIN}_room_{room.area.id}_{key}"
        self._attr_translation_key = key
        self.entity_id = f"{platform.value}.{slugify(room.area.name)}_{suffix}"
        self._attr_device_info = DeviceInfo(
            identifiers={(DOMAIN, f"room_{room.area.id}")},
            name=room.area.name,
            manufacturer="Avantium",
            model="Pièce",
            suggested_area=room.area.name,
        )

    async def async_added_to_hass(self) -> None:
        self.async_on_remove(self.engine.add_listener(self.async_write_ha_state))

    async def _run(self, coro) -> None:
        try:
            await coro
        except ValueError as err:
            from homeassistant.exceptions import ServiceValidationError

            raise ServiceValidationError(str(err)) from err


class RoomLight(_RoomEntity, LightEntity):
    """The whole room as one light: on/off and the room dimmer (spec §12.6)."""

    _attr_color_mode = ColorMode.BRIGHTNESS
    _attr_supported_color_modes = {ColorMode.BRIGHTNESS}
    _attr_icon = "mdi:home-lightbulb-outline"

    def __init__(self, module, engine, room: Room) -> None:
        super().__init__(module, engine, room, Platform.LIGHT, "piece_eclairage", "eclairage")

    @property
    def is_on(self) -> bool:
        return bool(self.engine.state["on"])

    @property
    def brightness(self) -> int:
        return round(self.engine.level() * 255 / 100)

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        snap = self.engine.snapshot()
        return {"controle": snap["control"], "ambiance": snap["ambiance"], "profil": snap["profile"], "etat": snap["phase"], "raison": snap["reason"]}

    async def async_turn_on(self, **kwargs: Any) -> None:
        level = kwargs[ATTR_BRIGHTNESS] * 100 / 255 if ATTR_BRIGHTNESS in kwargs else None
        await self._run(self.engine.async_turn_on(level))

    async def async_turn_off(self, **kwargs: Any) -> None:
        await self._run(self.engine.async_turn_off())


class AmbianceSelect(_RoomEntity, SelectEntity):
    """Naturel, Blanc or one of the global themes."""

    _attr_icon = "mdi:palette-outline"

    def __init__(self, module, engine, room: Room) -> None:
        super().__init__(module, engine, room, Platform.SELECT, "piece_ambiance", "eclairage_ambiance")

    @property
    def options(self) -> list[str]:
        return [a["name"] for a in self.module.ambiances(self.engine.area_id, self.engine.state["ambiance"])]

    @property
    def current_option(self) -> str | None:
        return next((a["name"] for a in self.module.ambiances(self.engine.area_id, self.engine.state["ambiance"]) if a["id"] == self.engine.state["ambiance"]), None)

    async def async_select_option(self, option: str) -> None:
        ambiance = next((a["id"] for a in self.module.ambiances() if a["name"] == option), None)
        if ambiance is None:
            raise ValueError(f"Ambiance inconnue : {option}")
        await self._run(self.engine.async_set(ambiance=ambiance))


class AutoSwitch(_RoomEntity, SwitchEntity):
    """Automatic lighting on presence (ON) or manual control (OFF)."""

    _attr_icon = "mdi:motion-sensor"

    def __init__(self, module, engine, room: Room) -> None:
        super().__init__(module, engine, room, Platform.SWITCH, "piece_auto", "eclairage_auto")

    @property
    def is_on(self) -> bool:
        return self.engine.state["control"] == "auto"

    async def async_turn_on(self, **kwargs: Any) -> None:
        await self._run(self.engine.async_set(control="auto"))

    async def async_turn_off(self, **kwargs: Any) -> None:
        await self._run(self.engine.async_set(control="manuel"))


class AutoPowerSwitch(_RoomEntity, SwitchEntity):
    """« Auto variateur »: the power follows the automatic switch-on rules (hour, brightness)."""

    _attr_icon = "mdi:brightness-auto"

    def __init__(self, module, engine, room: Room) -> None:
        super().__init__(module, engine, room, Platform.SWITCH, "piece_auto_variateur", "auto_variateur")

    @property
    def available(self) -> bool:
        return self.engine.auto_power_state() is not None

    @property
    def is_on(self) -> bool:
        return bool(self.engine.auto_power_state())

    async def async_turn_on(self, **kwargs: Any) -> None:
        await self._run(self.engine.async_set_auto_power(True))

    async def async_turn_off(self, **kwargs: Any) -> None:
        await self._run(self.engine.async_set_auto_power(False))


class SleepSwitch(_RoomEntity, SwitchEntity):
    """Sommeil (bedrooms): ON starts the natural bedtime, OFF leaves Sommeil (spec §12.3)."""

    _attr_icon = "mdi:weather-night"

    def __init__(self, module, engine, room: Room) -> None:
        super().__init__(module, engine, room, Platform.SWITCH, "piece_sommeil", "sommeil")

    @property
    def is_on(self) -> bool:
        return self.engine.phase() in ("endormissement", "sommeil")

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        return {"etat": self.engine.phase()}

    async def async_turn_on(self, **kwargs: Any) -> None:
        await self._run(self.engine.async_start_sleep())

    async def async_turn_off(self, **kwargs: Any) -> None:
        await self._run(self.engine.async_stop_sleep())


class WakeupSwitch(_RoomEntity, SwitchEntity):
    """Natural wake-up programmed (bedrooms)."""

    _attr_icon = "mdi:weather-sunset-up"

    def __init__(self, module, engine, room: Room) -> None:
        super().__init__(module, engine, room, Platform.SWITCH, "piece_reveil", "reveil_actif")

    @property
    def is_on(self) -> bool:
        return bool(self.engine.prefs()["wakeup_enabled"])

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        prefs = self.engine.prefs()
        nxt = self.engine.next_wakeup()
        return {"heure": dt_util.as_local(nxt).strftime("%H:%M") if nxt else prefs["wakeup_time"], "duree_min": prefs["wakeup_duration_min"], "prochain": nxt.isoformat() if nxt else None}

    async def async_turn_on(self, **kwargs: Any) -> None:
        await self._run(self._set(True))

    async def async_turn_off(self, **kwargs: Any) -> None:
        await self._run(self._set(False))

    async def _set(self, on: bool) -> None:
        self.module.set_prefs(self.engine.area_id, {"wakeup_enabled": on})


class CoversAutoSwitch(_RoomEntity, SwitchEntity):
    """Automatic shutters allowed (rooms with shutters, spec §12)."""

    _attr_icon = "mdi:window-shutter-auto"

    def __init__(self, module, engine, room: Room) -> None:
        super().__init__(module, engine, room, Platform.SWITCH, "piece_volets_auto", "volets_auto")

    @property
    def is_on(self) -> bool:
        return bool(self.engine.prefs()["covers_auto"])

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        snap = self.engine.covers.snapshot()
        return {"controle": snap["control"], "pause_jusqu_a": snap["override_until"], "prochain": snap["next_event"]}

    async def async_turn_on(self, **kwargs: Any) -> None:
        await self._run(self._set(True))

    async def async_turn_off(self, **kwargs: Any) -> None:
        await self._run(self._set(False))

    async def _set(self, on: bool) -> None:
        self.module.set_prefs(self.engine.area_id, {"covers_auto": on})


class ReevaluateButton(_RoomEntity, ButtonEntity):
    """Decide again as if someone had just come in (on/off and automatic power)."""

    _attr_icon = "mdi:refresh-auto"

    def __init__(self, module, engine, room: Room) -> None:
        super().__init__(module, engine, room, Platform.BUTTON, "piece_reevaluer", "reevaluer")

    async def async_added_to_hass(self) -> None:
        return  # stateless

    async def async_press(self) -> None:
        await self._run(self.engine.async_reevaluate())


class PresenceTriggerSensor(_RoomEntity, SensorEntity):
    """Detector that made the room occupied last time (presence from false to true)."""

    _attr_icon = "mdi:motion-sensor"

    def __init__(self, module, engine, room: Room) -> None:
        super().__init__(module, engine, room, Platform.SENSOR, "piece_presence_declencheur", "presence_declencheur")

    @property
    def native_value(self) -> str | None:
        trigger = self.engine.state.get("trigger")
        return trigger["name"] if trigger else None

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        trigger = self.engine.state.get("trigger") or {}
        return {"entity_id": trigger.get("entity_id"), "depuis": trigger.get("at")}


def has_detector(engine, room: Room) -> bool:
    """The room has a presence sensor or a door contact."""
    return bool(active_equipment(room, Kind.PRESENCE)) or bool(engine.door_sensors())


def optional_switches(module, engine, room: Room) -> list[Entity]:
    """Switches that exist only when the room has the matching feature."""
    out: list[Entity] = []
    if room.bedroom:
        out += [SleepSwitch(module, engine, room), WakeupSwitch(module, engine, room)]
    if engine.covers.entity_ids():
        out.append(CoversAutoSwitch(module, engine, room))
    return out


def build_room_entities(module, engine, room: Room) -> dict[Platform, list[Entity]]:
    switches: list[Entity] = [AutoSwitch(module, engine, room), AutoPowerSwitch(module, engine, room), *optional_switches(module, engine, room)]
    return {
        Platform.BUTTON: [ReevaluateButton(module, engine, room)],
        Platform.LIGHT: [RoomLight(module, engine, room)],
        Platform.SELECT: [AmbianceSelect(module, engine, room)],
        Platform.SENSOR: [PresenceTriggerSensor(module, engine, room)] if has_detector(engine, room) else [],
        Platform.SWITCH: switches,
    }
