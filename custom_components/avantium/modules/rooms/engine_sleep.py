"""Natural bedtime and wake-up: the timed transitions of a bedroom.

Mixed into :class:`RoomEngine` (``self`` is the engine)."""

from __future__ import annotations

from datetime import datetime, timedelta
import logging
from typing import Any

from homeassistant.helpers.event import async_track_time_interval
from homeassistant.util import dt as dt_util

from ...core.discovery import Kind, active_equipment
from ...core.room_light import Profile, clamp_kelvin, wake_time_on
from ...core.transitions import LampPoint, bedtime_frame, wakeup_frame, wakeup_progress, wakeup_window
from .engine_const import NATUREL, TRANSITION_TICK

_LOGGER = logging.getLogger(__name__)


class SleepWake:
    """Natural bedtime and wake-up: the timed transitions of a bedroom."""

    def _now(self) -> datetime:
        return self.module.clock()

    def _next_wake_text(self) -> str:
        nxt = self.next_wakeup()
        return f" · réveil à {dt_util.as_local(nxt):%H:%M}" if nxt else ""

    def _wake_at(self):
        """Wake-up time of a given day, from the room's réveil settings."""
        prefs = self.prefs()
        return lambda day: wake_time_on(prefs, day)

    def _end_transition(self) -> None:
        self.state["t_kind"] = self.state["t_end"] = None
        if self._unsub_transition:
            self._unsub_transition()
        self._unsub_transition = None
        self.transition = None
        self._t_points = []
        self._t_dark = False

    def _start_ticks(self) -> None:
        if not self._unsub_transition:
            self._unsub_transition = async_track_time_interval(
                self.hass, self._async_transition_tick, TRANSITION_TICK, name=f"avantium {self.area_id} transition"
            )

    async def _async_transition_tick(self, _now: datetime) -> None:
        await self.async_clock(TRANSITION_TICK.total_seconds())

    def _current_points(self) -> list[LampPoint]:
        """What the lamps really show now (start of a bedtime)."""
        room = self.room()
        points = []
        for eq in active_equipment(room, Kind.LIGHT) if room else []:
            state = self.hass.states.get(eq.entity.entity_id)
            on = state is not None and state.state == "on"
            attrs = state.attributes if state else {}
            power = (attrs.get("brightness") or 255) * 100 / 255 if on else 0.0
            kelvin = attrs.get("color_temp_kelvin") or (self.prefs()["sleep_kelvin"] if on else None)
            points.append(LampPoint(eq.entity.entity_id, eq.classification.role, power, kelvin))
        return points

    def _wake_points(self) -> list[LampPoint]:
        room = self.room()
        if room is None:
            return []
        roles = {eq.entity.entity_id: eq.classification.role for eq in active_equipment(room, Kind.LIGHT)}
        return [
            LampPoint(t["entity_id"], roles.get(t["entity_id"]), t["power"], t["kelvin"])
            for t in self.module.room_targets(room, self.prefs()["wakeup_power"], Profile.STANDARD)
        ]

    async def async_start_sleep(self) -> None:
        """Natural bedtime (spec §8.2). All off already: Sommeil at once."""
        self._end_transition()
        self._cancel_pending()
        self._stop_animation()
        self._effects.clear()
        start = self._current_points()
        self.state["asleep"] = True
        await self.covers.async_on_sleep()
        if not any(p.power > 0 for p in start):
            await self._finish_bedtime()
            return
        self.transition = "bedtime"
        self._t_points = start
        self._t_start = self._now()
        self._t_end = self._t_start + timedelta(minutes=self.prefs()["sleep_duration_min"])
        self.state["t_kind"], self.state["t_end"] = "bedtime", self._t_end.isoformat()
        self.state["wake_exit_at"] = None
        self._start_ticks()
        self.evaluate()
        self._changed()
        await self._send_frame(bedtime_frame(start, 0, self.prefs()["sleep_kelvin"]), 2)

    async def async_stop_sleep(self) -> None:
        """Explicit exit from Sommeil: back to Standard, the automatic rules resume."""
        self._end_transition()
        self.state["asleep"] = False
        self.state["profile"] = str(Profile.STANDARD)
        self.state["wake_exit_at"] = None
        self._mark_wake_done()
        if self.state["on"]:
            await self.async_apply()
        self.evaluate()
        self._changed()

    async def _finish_bedtime(self) -> None:
        self._end_transition()
        self.state["on"] = False
        self.state["asleep"] = True
        self.state["profile"] = str(Profile.SLEEP)
        room = self.room()
        ids = [eq.entity.entity_id for eq in active_equipment(room, Kind.LIGHT)] if room else []
        if ids:
            await self._call("turn_off", {"entity_id": ids})
        self.evaluate()
        self._changed()

    def _mark_wake_done(self) -> None:
        if not self.module.simulating():
            self.state["wake_done"] = self._now().date().isoformat()

    async def _start_wakeup(self, start: datetime, end: datetime) -> None:
        self.transition = "wakeup"
        self.covers.wake_reset()
        self._t_start, self._t_end = start, end
        self.state["t_kind"], self.state["t_end"] = "wakeup", end.isoformat()
        self._t_dark = self.presence() is False or self.module.house_away()  # nobody there: no light (§9.2)
        self._t_points = [] if self._t_dark else self._wake_points()
        self._start_ticks()
        self.evaluate()
        self._changed()

    async def _finish_wakeup(self) -> None:
        dark = self._t_dark
        await self.covers.async_wake(1, end=True)
        self._end_transition()
        self.state["asleep"] = False
        self.state["profile"] = str(Profile.STANDARD)
        self._mark_wake_done()
        if not dark:
            self.state["on"] = True
            self.state["ambiance"] = NATUREL
            self.module.remember_level(self.area_id, Profile.STANDARD, self.prefs()["wakeup_power"])
            await self.async_apply()
        self.evaluate()
        self._changed()

    async def async_clock(self, step_s: float = 2) -> None:
        """Advance shutters, bedtime and wake-up to Avantium's clock (real or simulated)."""
        await self.covers.async_tick()
        await self.async_follow_auto_power()
        now = self._now()
        prefs = self.prefs()
        exit_at = self.state.get("wake_exit_at")
        if exit_at and not self.transition and now >= dt_util.parse_datetime(exit_at):
            # Wake-up cut by a restart: leave Sommeil at the planned time, without light (§15.4).
            self.state["wake_exit_at"] = None
            self.state["asleep"] = False
            self.state["profile"] = str(Profile.STANDARD)
            self.evaluate()
            self._changed()
            return
        if self.transition == "bedtime":
            total = (self._t_end - self._t_start).total_seconds()
            t = (now - self._t_start).total_seconds() / total if total else 1
            if t >= 1:
                await self._finish_bedtime()
            else:
                await self._send_frame(bedtime_frame(self._t_points, max(t, 0), prefs["sleep_kelvin"]), step_s)
                self._notify_only()
            return
        if self.transition == "wakeup":
            if now >= self._t_end:
                await self._finish_wakeup()
            elif now < self._t_start:
                # The simulated clock went back before the wake-up: asleep again, lights off.
                points = self._t_points
                self._end_transition()
                if points:
                    await self._call("turn_off", {"entity_id": [p.entity_id for p in points]})
                self.evaluate()
                self._changed()
            else:
                t = (now - self._t_start) / (self._t_end - self._t_start)
                await self.covers.async_wake(t)
                if self._t_points:
                    await self._send_frame(wakeup_frame(self._t_points, t), step_s)
                self._notify_only()
            return
        room = self.room()
        if not (self.state["asleep"] and prefs["wakeup_enabled"] and room and room.bedroom):
            return
        if wakeup_progress(now, self._wake_at(), prefs["wakeup_duration_min"]) is None:
            return
        start, end = wakeup_window(now, self._wake_at(), prefs["wakeup_duration_min"])
        if self.state.get("wake_done") == end.date().isoformat() and not self.module.simulating():
            return
        await self._start_wakeup(start, end)
        await self.async_clock(step_s)

    async def _send_frame(self, frame: list[LampPoint], step_s: float) -> None:
        for point in frame:
            if not self._available(point.entity_id):
                continue
            if point.power <= 0:
                state = self.hass.states.get(point.entity_id)
                if state is not None and state.state == "on":
                    await self._call("turn_off", {"entity_id": point.entity_id, "transition": round(step_s)})
                continue
            data: dict[str, Any] = {
                "entity_id": point.entity_id,
                "brightness": max(1, round(point.power * 255 / 100)),
                "transition": round(step_s),
            }
            state = self.hass.states.get(point.entity_id)
            modes = (state.attributes.get("supported_color_modes") or []) if state else []
            if point.kelvin and "color_temp" not in modes and self.module.white_sim(self.area_id, point.entity_id) is not None:
                data["color_temp_kelvin"] = clamp_kelvin(point.kelvin, self.prefs())  # mixed in call_service
            elif point.kelvin and "color_temp" in modes:
                kelvin = clamp_kelvin(point.kelvin, self.prefs())
                low = state.attributes.get("min_color_temp_kelvin") or kelvin
                high = state.attributes.get("max_color_temp_kelvin") or kelvin
                data["color_temp_kelvin"] = max(low, min(high, kelvin))
            await self._call("turn_on", data)

    def next_wakeup(self) -> datetime | None:
        prefs = self.prefs()
        room = self.room()
        if not prefs["wakeup_enabled"] or room is None or not room.bedroom:
            return None
        window = wakeup_window(self._now(), self._wake_at(), prefs["wakeup_duration_min"])
        return window[1] if window else None

    def phase(self) -> str:
        """Standard, Endormissement, Sommeil, Réveil (spec §5)."""
        if self.transition == "bedtime":
            return "endormissement"
        if self.transition == "wakeup":
            return "reveil"
        return "sommeil" if self.state["asleep"] else "standard"

    def transition_progress(self) -> float | None:
        if not self.transition or not self._t_start or not self._t_end:
            return None
        total = (self._t_end - self._t_start).total_seconds()
        return max(0.0, min(1.0, (self._now() - self._t_start).total_seconds() / total)) if total else 1.0

    # ----------------------------------------------------------- rendering
