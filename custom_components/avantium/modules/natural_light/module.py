"""Natural light module: computes and publishes the circadian reference.

Two modes:

* **auto**: the reference follows the sun (``core.circadian``). It is
  recomputed every ``interval_s`` seconds and republished only when it moved by
  at least ``min_variation_k``, so lamps are not commanded for invisible changes.
* **manuel**: the reference is fixed at ``manual_kelvin``. Switching to manual
  without giving a temperature freezes the current reference.

Simulation (test tool, auto mode only): the curve is evaluated at a chosen time
of the day instead of the real clock, and the result is published so lamps can
be watched following it. It lives in memory only: a restart of Home Assistant
always returns to the real time.

This module never turns a lamp on or off.
"""

from __future__ import annotations

from collections.abc import Callable
from datetime import datetime, time, timedelta
from enum import StrEnum
import logging
from typing import Any

from homeassistant.const import Platform
from homeassistant.core import CALLBACK_TYPE, callback
from homeassistant.helpers.entity import Entity
from homeassistant.helpers.event import async_track_time_interval
from homeassistant.util import dt as dt_util

from ...core.circadian import CircadianPoint, compute, day_curve
from ...core.color import kelvin_to_mired, kelvin_to_rgb, rgb_to_hex
from ...core.solar import AstralSolarModel
from ...module import AvantiumModule
from .settings import LIMITS, Mode, NaturalLightSettings

_LOGGER = logging.getLogger(__name__)

CURVE_STEP_MINUTES = 10
# Runtime-only change keys, accepted next to the settings.
SIMULATION_KEY = "simulated_minute"
SPEED_KEY = "simulation_speed"
SPEEDS = (0, 1, 2, 10, 60, 300, 900)  # simulated seconds per real second (0 = paused)


class Status(StrEnum):
    """Health / mode of the engine, shown by a diagnostic sensor."""

    AUTO = "auto"
    MANUAL = "manuel"
    SIMULATION = "simulation"
    DEGRADED = "degrade"


def _hex(kelvin: int) -> str:
    return rgb_to_hex(kelvin_to_rgb(kelvin))


class NaturalLightModule(AvantiumModule):
    """Owner of the circadian settings and of the published reference."""

    key = "natural_light"

    def __init__(self, runtime) -> None:
        super().__init__(runtime)
        self.settings = NaturalLightSettings()
        self.point: CircadianPoint | None = None  # last curve evaluation
        self.published_kelvin: int | None = None  # value lamps follow
        self.simulated_minute: int | None = None  # None = real time
        self.simulation_speed = 0
        self._speed_change: int | None = None
        self._sim_seconds = 0.0
        self._unsub_play: CALLBACK_TYPE | None = None
        self.status = Status.DEGRADED
        self.error: str | None = None
        self._listeners: list[Callable[[], None]] = []
        self._unsub_timer: CALLBACK_TYPE | None = None
        self._entities: dict[Platform, list[Entity]] | None = None

    # ------------------------------------------------------------ lifecycle
    async def async_start(self) -> None:
        state = self.runtime.store.section(f"{self.key}_state")
        if isinstance(state.get("published_kelvin"), int):
            self.published_kelvin = state["published_kelvin"]
        stored = self.runtime.store.section(self.key)
        self.settings = NaturalLightSettings.from_dict(stored)
        if stored.get("enabled") is False and self.published_kelvin:
            # Migration from 0.1.0: "frozen" becomes manual at the frozen value.
            self.settings = self.settings.with_changes({"manual_kelvin": self.published_kelvin})
        self._refresh(force=True)
        self._schedule()

    async def async_stop(self) -> None:
        self._set_speed(0)
        if self._unsub_timer:
            self._unsub_timer()
            self._unsub_timer = None
        self._listeners.clear()

    def _schedule(self) -> None:
        if self._unsub_timer:
            self._unsub_timer()
        self._unsub_timer = async_track_time_interval(
            self.hass,
            self._async_tick,
            timedelta(seconds=self.settings.interval_s),
            name="avantium natural light",
        )

    @callback
    def _async_tick(self, _now: datetime) -> None:
        self._refresh()

    # ----------------------------------------------------- simulation play
    def _set_speed(self, speed: int) -> None:
        if self._unsub_play:
            self._unsub_play()
            self._unsub_play = None
        self.simulation_speed = speed if self.simulated_minute is not None else 0
        if self.simulation_speed:
            self._unsub_play = async_track_time_interval(
                self.hass, self._async_play, timedelta(seconds=1), name="avantium simulation"
            )

    @callback
    def _async_play(self, _now: datetime) -> None:
        """Simulated time running: the hour moves on by itself."""
        if self.simulated_minute is None:
            self._set_speed(0)
            return
        self._sim_seconds += self.simulation_speed
        steps, self._sim_seconds = divmod(self._sim_seconds, 60)
        self.simulated_minute = (self.simulated_minute + int(steps)) % (24 * 60)
        self._refresh(force=True)

    # ----------------------------------------------------------- computing
    def _solar(self) -> AstralSolarModel:
        config = self.hass.config
        return AstralSolarModel(config.latitude, config.longitude, config.elevation or 0)

    def now(self) -> datetime:
        """Avantium's clock: real time, or the simulated time of day (panel slider)."""
        return self._moment(self.simulated_minute)

    def _moment(self, simulated_minute: int | None) -> datetime:
        """Real now, or today at the simulated time of day."""
        now = dt_util.now()
        if simulated_minute is None:
            return now
        hours, minutes = divmod(simulated_minute, 60)
        seconds = int(self._sim_seconds) if simulated_minute == self.simulated_minute else 0
        return datetime.combine(now.date(), time(hours, minutes, seconds), tzinfo=now.tzinfo)

    def _refresh(self, force: bool = False) -> None:
        """Recompute and publish when the change is significant."""
        try:
            self.point = compute(
                self._moment(self.simulated_minute), self._solar(), self.settings.to_params()
            )
            self.error = None
        except Exception as err:  # noqa: BLE001 - never let the timer die
            _LOGGER.warning("Calcul de la lumière naturelle impossible : %s", err)
            self.error = str(err)
            self.status = Status.DEGRADED
            self._notify()
            return

        if self.settings.mode is Mode.MANUAL:
            self.status = Status.MANUAL
            self._publish(self.settings.manual_kelvin)
        else:
            self.status = Status.SIMULATION if self.simulated_minute is not None else Status.AUTO
            kelvin = self.point.kelvin
            if (
                force
                or self.published_kelvin is None
                or abs(kelvin - self.published_kelvin) >= self.settings.min_variation_k
            ):
                self._publish(kelvin)
        self._notify()

    def _publish(self, kelvin: int) -> None:
        if kelvin == self.published_kelvin:
            return
        self.published_kelvin = kelvin
        self.runtime.store.save_section(f"{self.key}_state", {"published_kelvin": kelvin})

    # ------------------------------------------------------------ settings
    def _split(self, changes: dict[str, Any]) -> tuple[dict[str, Any], bool, int | None]:
        """Separate the simulation (runtime only) from the persistent settings."""
        changes = dict(changes)
        has_sim = SIMULATION_KEY in changes
        minute = changes.pop(SIMULATION_KEY, None)
        speed = changes.pop(SPEED_KEY, None)
        if speed is not None and speed not in SPEEDS:
            raise ValueError("Vitesse de simulation inconnue")
        self._speed_change = speed
        if minute is not None:
            minute = int(minute)
            if not 0 <= minute < 24 * 60:
                raise ValueError("L'heure simulée doit être entre 00:00 et 23:59")
        return changes, has_sim, minute

    def _next_settings(self, changes: dict[str, Any]) -> NaturalLightSettings:
        if (
            changes.get("mode") == Mode.MANUAL
            and self.settings.mode is not Mode.MANUAL
            and "manual_kelvin" not in changes
            and self.published_kelvin is not None
        ):
            # "Figer" : passing to manual keeps the current reference.
            changes = {**changes, "manual_kelvin": self.published_kelvin}
        return self.settings.with_changes(changes)

    async def async_update(self, changes: dict[str, Any]) -> dict[str, Any]:
        settings_changes, has_sim, minute = self._split(changes)
        new_settings = self._next_settings(settings_changes)  # raises ValueError
        interval_changed = new_settings.interval_s != self.settings.interval_s
        if new_settings != self.settings:
            self.settings = new_settings
            self.runtime.store.save_section(self.key, new_settings.to_dict())
        if has_sim:
            self.simulated_minute = minute
            self._sim_seconds = 0.0
        if self._speed_change is not None:
            self._set_speed(int(self._speed_change))
        elif has_sim and minute is None:
            self._set_speed(0)
        if interval_changed:
            self._schedule()
        self._refresh(force=True)
        return self.snapshot()

    # ------------------------------------------------------------ listeners
    @callback
    def add_listener(self, listener: Callable[[], None]) -> Callable[[], None]:
        self._listeners.append(listener)

        @callback
        def remove() -> None:
            if listener in self._listeners:
                self._listeners.remove(listener)

        return remove

    def _notify(self) -> None:
        for listener in list(self._listeners):
            listener()

    # -------------------------------------------------------------- entities
    def entities(self, platform: Platform) -> list[Entity]:
        if self._entities is None:
            from .entities import build_entities  # local import: avoids a cycle

            self._entities = build_entities(self)
        return self._entities.get(platform, [])

    # ----------------------------------------------------------------- panel
    def snapshot(self) -> dict[str, Any]:
        return self._snapshot(self.settings, self.simulated_minute)

    def preview(self, changes: dict[str, Any]) -> dict[str, Any]:
        settings_changes, has_sim, minute = self._split(changes)
        simulated = minute if has_sim else self.simulated_minute
        return self._snapshot(self._next_settings(settings_changes), simulated, preview=True)

    def _snapshot(
        self,
        settings: NaturalLightSettings,
        simulated_minute: int | None,
        preview: bool = False,
    ) -> dict[str, Any]:
        real_now = dt_util.now()
        tz = real_now.tzinfo
        moment = self._moment(simulated_minute)
        solar = self._solar()
        params = settings.to_params()
        curve = day_curve(real_now.date(), tz, solar, params, CURVE_STEP_MINUTES)
        current = compute(moment, solar, params)
        if settings.mode is Mode.MANUAL:
            reference = settings.manual_kelvin
        elif preview:
            reference = current.kelvin
        else:
            reference = self.published_kelvin
        events = {
            name: value.isoformat() if value else None
            for name, value in solar.events(real_now.date(), tz).items()
        }
        return {
            "preview": preview,
            "settings": settings.to_dict(),
            "defaults": NaturalLightSettings().to_dict(),
            "limits": {
                key: {"min": lim.minimum, "max": lim.maximum, "step": lim.step, "unit": lim.unit}
                for key, lim in LIMITS.items()
            },
            "status": str(self.status),
            "error": self.error,
            "simulation": {
                "active": simulated_minute is not None,
                "minute": simulated_minute,
                "speed": self.simulation_speed if simulated_minute is not None else 0,
                "second": int(self._sim_seconds) if simulated_minute is not None and simulated_minute == self.simulated_minute else 0,
            },
            "real_minute": real_now.hour * 60 + real_now.minute,
            "now": {
                "minute": moment.hour * 60 + moment.minute,
                "kelvin": current.kelvin,
                "hex": _hex(current.kelvin),
                "elevation": round(current.elevation, 2),
                "phase": str(current.phase),
            },
            "reference": {
                "kelvin": reference,
                "hex": _hex(reference) if reference else None,
            },
            "events": events,
            "curve": [
                {
                    "minute": index * CURVE_STEP_MINUTES,
                    "kelvin": point.kelvin,
                    "hex": _hex(point.kelvin),
                    "elevation": round(point.elevation, 1),
                }
                for index, point in enumerate(curve)
            ],
        }

    # ------------------------------------------------------- entity helpers
    def reference_attributes(self) -> dict[str, Any]:
        """Attributes of the reference sensor (kept small for the recorder)."""
        if self.published_kelvin is None:
            return {}
        rgb = kelvin_to_rgb(self.published_kelvin)
        attributes: dict[str, Any] = {
            "mode": str(self.settings.mode),
            "rgb_color": list(rgb),
            "hex_color": rgb_to_hex(rgb),
            "mired": kelvin_to_mired(self.published_kelvin),
        }
        if self.simulated_minute is not None and self.settings.mode is Mode.AUTO:
            hours, minutes = divmod(self.simulated_minute, 60)
            attributes["heure_simulee"] = f"{hours:02d}:{minutes:02d}"
        if self.point is not None:
            attributes.update(
                phase=str(self.point.phase),
                progression=round(self.point.progress * 100),
                elevation_soleil=round(self.point.elevation, 1),
                temperature_calculee=self.point.kelvin,
            )
        return attributes
