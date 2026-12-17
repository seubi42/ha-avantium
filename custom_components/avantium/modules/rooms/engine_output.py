"""Commands to the lamps: pacing, availability, the "colour first" switch-on.

Mixed into :class:`RoomEngine` (``self`` is the engine)."""

from __future__ import annotations

import asyncio

from datetime import datetime
import logging
from typing import Any

from homeassistant.core import Context, callback
from homeassistant.helpers import device_registry as dr, entity_registry as er
from homeassistant.helpers.event import async_call_later
from homeassistant.util import dt as dt_util

from ...core.color import simulated_white
from ...core.themes import WLED, Lamp
from ..themes.module import wled_sibling
from .engine_const import PRELIGHT_S, MIN_GAP_S

SERVICE_TIMEOUT_S = 20  # a lamp that does not answer: noted as refused
_LOGGER = logging.getLogger(__name__)
WLED_SOLID = "Solid"


class LampOutput:
    """Commands to the lamps: pacing, availability, the "colour first" switch-on."""

    def _lamp(self, entity_id: str) -> Lamp:
        state = self.hass.states.get(entity_id)
        attrs = state.attributes if state else {}
        entry = er.async_get(self.hass).async_get(entity_id)
        device = dr.async_get(self.hass).async_get(entry.device_id) if entry and entry.device_id else None
        return Lamp(
            entity_id=entity_id,
            model=device.model if device else None,
            color_modes=frozenset(attrs.get("supported_color_modes") or []),
            effects=tuple(attrs.get("effect_list") or []),
            platform=entry.platform if entry else None,
        )

    async def _wled_controls(self, entity_id: str, wanted: dict[str, Any]) -> None:
        """Palette, speed and intensity of a WLED scene, on the strip's sibling
        entities. Only what differs is sent; a palette the strip lacks is skipped."""
        palette = wanted.get("palette")
        if palette and (select := wled_sibling(self.hass, entity_id, "palette")):
            state = self.hass.states.get(select)
            options = (state.attributes.get("options") or []) if state else []
            if state is not None and palette in options and state.state != palette:
                await self.call_service("select", "select_option", {"entity_id": select, "option": palette})
        for key in ("speed", "intensity"):
            value = wanted.get(key)
            if value is None or not (number := wled_sibling(self.hass, entity_id, key)):
                continue
            state = self.hass.states.get(number)
            if state is None or state.state in ("unavailable", "unknown"):
                continue
            try:
                same = round(float(state.state)) == value
            except ValueError:
                same = False
            if not same:
                await self.call_service("number", "set_value", {"entity_id": number, "value": value})

    async def _call(self, service: str, data: dict[str, Any]) -> None:
        await self.call_service("light", service, data)

    def _available(self, entity_id: str) -> bool:
        """An unavailable lamp is skipped: it never blocks the room (spec §15.5)."""
        state = self.hass.states.get(entity_id)
        return state is not None and state.state not in ("unavailable", "unknown")

    def _raise_later(self, data: dict[str, Any]) -> None:
        """Second step of a colour-first lighting: the level, once the colour is set."""

        @callback
        def _raise(_now: datetime) -> None:
            if self.state["on"]:
                self.hass.async_create_task(self._call("turn_on", data))

        async_call_later(self.hass, PRELIGHT_S, _raise)

    async def call_service(
        self, domain: str, service: str, data: dict[str, Any], gap: float | None = None
    ) -> None:
        """Every command of the room goes through here (logged for the Diagnostic tab).

        Direct commands to one lamp are paced (Zigbee): within ``MIN_GAP_S`` of
        the previous one, only the latest is kept and sent when the gap is over.
        """
        entity = data.get("entity_id")
        if domain == "light" and isinstance(entity, str) and service == "turn_on" and "effect" not in data:
            # A WLED strip keeps playing its effect under a plain colour or white:
            # back to Solid when Avantium no longer plays a WLED scene on it.
            state = self.hass.states.get(entity)
            current = state.attributes.get("effect") if state else None
            if current and current != WLED_SOLID and (entry := er.async_get(self.hass).async_get(entity)) \
                    and entry.platform == WLED and WLED_SOLID in (state.attributes.get("effect_list") or []):
                data = {**data, "effect": WLED_SOLID}
                self._effects.pop(entity, None)
        if domain == "light" and isinstance(entity, str):
            if service == "turn_on" and data.get("color_temp_kelvin"):
                self._last_kelvin[entity] = int(data["color_temp_kelvin"])
                led = self.module.white_sim(self.area_id, entity)
                if led is not None:  # simulated white: the temperature becomes a channel mix
                    state = self.hass.states.get(entity)
                    rgbw = bool(state and "rgbw" in (state.attributes.get("supported_color_modes") or []))
                    data = {k: v for k, v in data.items() if k != "color_temp_kelvin"}
                    data.update(simulated_white(self._last_kelvin[entity], led, rgbw))
            elif service == "turn_on" and (data.get("effect") or data.get("rgb_color") or data.get("hs_color")):
                self._last_kelvin.pop(entity, None)
        # Timed steps (bedtime, wake-up, natural light) are already paced by their tick.
        if domain == "light" and isinstance(entity, str) and ("transition" not in data or gap):
            now = self.hass.loop.time()
            wait = (gap or MIN_GAP_S) - (now - self._last_sent.get(entity, float("-inf")))
            if wait > 0:
                if entity in self._queued:
                    self.commands_coalesced += 1
                self._queued[entity] = (service, data)
                if entity not in self._flush:

                    @callback
                    def _later(_now: datetime, e: str = entity) -> None:
                        self._flush_lamp(e)

                    self._flush[entity] = async_call_later(self.hass, wait, _later)
                return
            self._last_sent[entity] = now
        await self._send(domain, service, data)

    @callback
    def _drop_queued(self, entity_ids: list[str]) -> None:
        """Forget the paced commands still waiting for these lamps: once the
        room is switched off, a turn_on held back by the pacing must never be
        sent after the turn_off (the lamp would light up again)."""
        for entity_id in entity_ids:
            if (unsub := self._flush.pop(entity_id, None)) is not None:
                unsub()
            self._queued.pop(entity_id, None)

    @callback
    def _watch_late(self, entity_ids: list[str]) -> None:
        """The room goes off: a lamp lit again by a late turn_on of ours is caught."""
        self._reoff = set(entity_ids)
        self._off_at = dt_util.utcnow()

    @callback
    def _flush_lamp(self, entity_id: str) -> None:
        self._flush.pop(entity_id, None)
        queued = self._queued.pop(entity_id, None)
        if queued is not None:
            self._last_sent[entity_id] = self.hass.loop.time()
            self.hass.async_create_task(self._send("light", *queued))

    def _color_then_effect(self, color: dict[str, Any], effect: dict[str, Any]) -> None:
        """A scene lamp (Govee cloud…) takes seconds to start its effect: the theme's
        colour is shown first, and the effect is sent once that colour was accepted,
        so the two can never arrive in the wrong order."""
        entity_id = effect["entity_id"]

        async def _run() -> None:
            self._queued.pop(entity_id, None)
            self._last_sent[entity_id] = self.hass.loop.time()
            await self._send("light", "turn_on", color, blocking=True)
            if self.state["on"] and self._effects.get(entity_id) == effect.get("effect"):
                await self._call("turn_on", effect)

        self.hass.async_create_task(_run())

    async def _send(self, domain: str, service: str, data: dict[str, Any], blocking: bool = False) -> None:
        self.commands_total += 1
        entry = {"at": dt_util.now().isoformat(), "service": service if domain == "light" else f"{domain}.{service}",
                 **{k: v for k, v in data.items() if k != "entity_id"}}
        ids = data.get("entity_id")
        entry["entity_id"] = ids if isinstance(ids, str) else ", ".join(ids or [])
        trace = self.module.trace()
        context = trace.new_context() if trace else Context()
        if domain == "light" and service == "turn_on":
            self._on_contexts.append(context.id)
        self.commands.appendleft(entry)
        line = trace.command(self.area_id, entry, context) if trace else None

        # One lamp gets its commands in the order they were decided: a cloud lamp
        # (Govee…) can take seconds to answer, and a turn_off sent while a turn_on
        # is still on its way could otherwise be overtaken by it (the lamp would
        # go off, then light up again).
        lamps = ([ids] if isinstance(ids, str) else list(ids or [])) if domain == "light" else []
        before = {task for lamp in lamps if (task := self._inflight.get(lamp)) is not None and not task.done()}

        async def _run() -> None:
            if before:
                await asyncio.wait(before, timeout=SERVICE_TIMEOUT_S)
            try:
                async with asyncio.timeout(SERVICE_TIMEOUT_S):
                    await self.hass.services.async_call(domain, service, data, blocking=True, context=context)
            except Exception as err:  # noqa: BLE001 — one device must never block the room
                self.commands_failed += 1
                entry["error"] = str(err) or type(err).__name__
                if line is not None:
                    line["error"] = entry["error"]
                _LOGGER.warning("Avantium %s: %s.%s %s refusé : %s", self.area_id, domain, service, data, entry["error"])

        # Not waited for (the room goes on) unless blocking, but its error is still seen.
        task = self.hass.async_create_background_task(_run(), f"avantium {self.area_id} {service}")
        for lamp in lamps:
            self._inflight[lamp] = task
        if blocking:
            await task

    # ----------------------------------------------------------- diagnostic
