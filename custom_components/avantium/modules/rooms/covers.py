"""Shutters of one room: sun events, Sommeil, wake-up and manual override.

Driven by the room engine's clock (the natural light's simulated time when
there is one), so moving the simulated hour plays sunrise and sunset too.
Nothing moves at start-up (spec §15): the first tick only takes a reference.
"""

from __future__ import annotations

from datetime import datetime, timedelta
import logging
from typing import TYPE_CHECKING, Any

from homeassistant.const import SUN_EVENT_SUNRISE, SUN_EVENT_SUNSET
from homeassistant.core import CALLBACK_TYPE, Event, callback
from homeassistant.helpers.event import async_track_state_change_event, async_track_time_interval
from homeassistant.helpers.sun import get_astral_event_date
from homeassistant.util import dt as dt_util

from ...core import covers as rules
from ...core.discovery import Kind, active_equipment

if TYPE_CHECKING:
    from .engine import RoomEngine

_LOGGER = logging.getLogger(__name__)

RAMP_RECOVER_MAX = timedelta(hours=1)  # a move that ended longer ago than this is not finished after a restart
OWN_MOVE_GRACE = timedelta(seconds=120)  # state changes after our command are not a hand
SUPPORT_SET_POSITION = 4  # CoverEntityFeature.SET_POSITION


class RoomCovers:
    def __init__(self, engine: RoomEngine) -> None:
        self.engine = engine
        self.hass = engine.hass
        self._last: datetime | None = None
        self._own_until = dt_util.utcnow()
        self._wake_pos = 0
        self._ramp: dict[str, Any] | None = None  # sunrise/sunset move in steps
        self._unsub_ramp: CALLBACK_TYPE | None = None
        self._unsub: CALLBACK_TYPE | None = None
        self._watched: tuple[str, ...] = ()

    # ---------------------------------------------------------------- inputs
    def entity_ids(self) -> list[str]:
        room = self.engine.room()
        return [eq.entity.entity_id for eq in active_equipment(room, Kind.COVER)] if room else []

    def prefs(self) -> dict[str, Any]:
        return self.engine.prefs()

    def auto(self) -> bool:
        return bool(self.prefs()["covers_auto"])

    def override_until(self) -> datetime | None:
        raw = self.engine.state.get("covers_override")
        return dt_util.parse_datetime(raw) if raw else None

    def overridden(self, now: datetime) -> bool:
        until = self.override_until()
        return until is not None and now < until

    def moments(self, now: datetime) -> list[tuple[datetime, str]]:
        prefs = self.prefs()
        sun = []
        for day in (-1, 0, 1):
            date = (now + timedelta(days=day)).date()
            rise = get_astral_event_date(self.hass, SUN_EVENT_SUNRISE, date)
            sset = get_astral_event_date(self.hass, SUN_EVENT_SUNSET, date)
            if rise and sset:
                sun.append((rise, sset))
        return rules.events(sun, prefs["covers_open_offset_min"], prefs["covers_close_offset_min"])

    def position(self) -> int | None:
        """Average position, only when every shutter reports one (spec §10)."""
        values = []
        for entity_id in self.entity_ids():
            state = self.hass.states.get(entity_id)
            pos = state.attributes.get("current_position") if state else None
            if not isinstance(pos, (int, float)):
                return None
            values.append(pos)
        return round(sum(values) / len(values)) if values else None

    def status(self) -> str:
        states = {s.state for e in self.entity_ids() if (s := self.hass.states.get(e))}
        if not states:
            return "inconnu"
        return states.pop() if len(states) == 1 else "mixte"

    # ------------------------------------------------------------- watching
    @callback
    def async_watch(self) -> None:
        ids = tuple(sorted(self.entity_ids()))
        if ids == self._watched and (self._unsub or not ids):
            return
        if self._unsub:
            self._unsub()
            self._unsub = None
        self._watched = ids
        if ids:
            self._unsub = async_track_state_change_event(self.hass, ids, self._async_changed)

    @callback
    def async_stop(self) -> None:
        # Shutdown: the running move stays in the engine state, resumed at the next start.
        self._ramp = None
        if self._unsub_ramp:
            self._unsub_ramp()
            self._unsub_ramp = None
        if self._unsub:
            self._unsub()
        self._unsub = None

    @callback
    def _async_changed(self, event: Event) -> None:
        old, new = event.data.get("old_state"), event.data.get("new_state")
        if old is None or new is None or new.state in ("unavailable", "unknown"):
            return
        moved = old.state != new.state or old.attributes.get("current_position") != new.attributes.get("current_position")
        if moved and dt_util.utcnow() > self._own_until:
            self.set_override("Volet bougé à la main")
        else:
            self.engine.notify_covers()

    # -------------------------------------------------------------- actions
    def set_override(self, why: str) -> None:
        self._stop_ramp()
        until = self.engine.clock_now() + timedelta(minutes=self.prefs()["covers_override_min"])
        self.engine.state["covers_override"] = until.isoformat()
        self.engine.log("covers", f"{why} : automatisme des volets en pause jusqu'à {until:%H:%M}")
        self.engine.save_and_notify()

    async def async_resume(self) -> None:
        """« Reprendre Auto »: apply the current rule, never replay old events."""
        self.engine.state["covers_override"] = None
        self.engine.log("covers", "Volets : reprise de l'automatisme")
        await self._apply_desired(self.engine.clock_now(), "reprise")
        self.engine.save_and_notify()

    async def async_manual(self, service: str, position: int | None = None, entity_id: str | None = None) -> None:
        """A command from the panel or a card: executed, then automation pauses."""
        ids = self.entity_ids()
        if entity_id is not None:
            if entity_id not in ids:
                raise ValueError("Ce volet n'appartient pas à la pièce")
            ids = [entity_id]
        data: dict[str, Any] = {}
        if service == "set_cover_position":
            if position is None or not 0 <= position <= 100:
                raise ValueError("Position entre 0 et 100")
            data["position"] = int(position)
        elif service not in ("open_cover", "close_cover", "stop_cover"):
            raise ValueError(f"Commande de volet inconnue : {service}")
        await self._call(service, data, ids, own=False)
        self.set_override("Commande manuelle")

    async def async_house_move(self, kind: str, why: str) -> None:
        """Modes Maison: close (or open) every shutter of the room, whatever its own rule."""
        if not self.entity_ids():
            return
        self._stop_ramp()
        self.engine.log("covers", why)
        await self._call("close_cover" if kind == "close" else "open_cover")

    async def async_on_sleep(self) -> None:
        now = self.engine.clock_now()
        if self.entity_ids() and self.auto() and not self.overridden(now) and self.prefs()["covers_close_on_sleep"]:
            self.engine.log("covers", "Sommeil : fermeture des volets")
            self._stop_ramp()
            await self._call("close_cover")

    async def async_wake(self, progress: float, end: bool = False) -> None:
        """Wake-up: open with the sunrise steps, only after sunrise (spec §9.2, W01–W06)."""
        now = self.engine.clock_now()
        if not self.entity_ids() or not self.auto() or not self.prefs()["covers_wake_open"] or self.overridden(now):
            return
        if not rules.daylight(now, self.moments(now)):
            return
        if self._wake_pos or (progress <= 0 and not end):
            return  # already opening: the ramp brings them to 100 %
        # Same steps as a sunrise opening (« crans à l'ouverture »).
        self._wake_pos = 1
        self.engine.log("covers", "Réveil : ouverture des volets" + self._steps_text(rules.OPEN))
        await self._start_ramp(rules.OPEN, now)

    async def async_recover(self) -> None:
        """A sunrise/sunset move cut by a restart: resume it (or finish it if its time is up)."""
        saved = self.engine.state.get("covers_ramp")
        if not saved or self._ramp:
            return
        self.engine.state["covers_ramp"] = None
        start = dt_util.parse_datetime(saved.get("start") or "")
        kind = saved.get("kind")
        now = self.engine.clock_now()
        if start is None or kind not in (rules.OPEN, rules.CLOSE) or not self.entity_ids() or not self.auto() or self.overridden(now):
            self.engine.save_and_notify()
            return
        steps, duration = self._steps(kind)
        elapsed = (now - start).total_seconds()
        what = "ouverture" if kind == rules.OPEN else "fermeture"
        if elapsed < 0 or now - start > timedelta(seconds=duration) + RAMP_RECOVER_MAX:
            self.engine.save_and_notify()
            return
        if elapsed >= duration:
            self.engine.log("covers", f"Redémarrage : fin de la {what} des volets interrompue")
            await self._call("open_cover" if kind == rules.OPEN else "close_cover")
            self.engine.save_and_notify()
            return
        self.engine.log("covers", f"Redémarrage : reprise de la {what} des volets ({self._notch_text(kind, elapsed)})")
        await self._start_ramp(kind, now, start=start)

    def wake_reset(self) -> None:
        self._wake_pos = 0

    async def async_tick(self) -> None:
        """Called on each clock tick of the engine (real minute or simulation)."""
        now = self.engine.clock_now()
        previous, self._last = self._last, now
        if not self.entity_ids() or previous is None:
            return
        if now < previous or now - previous > timedelta(days=2):
            return  # simulated clock moved back, or a long gap: no replay
        until = self.override_until()
        if until is not None:
            if now < until:
                return
            self.engine.state["covers_override"] = None
            self.engine.log("covers", "Fin de la pause des volets : application de la règle actuelle")
            await self._apply_desired(now, "fin de pause")
            self.engine.save_and_notify()
            return
        if not self.auto():
            self._stop_ramp()
            return
        event = rules.crossed(previous, now, self.moments(now))
        if event == rules.CLOSE:
            self.engine.log("covers", "Coucher du soleil : fermeture des volets" + self._steps_text(rules.CLOSE))
            await self._start_ramp(rules.CLOSE, now)
        elif event == rules.OPEN:
            if self.engine.state["asleep"] or self.engine.transition:
                self.engine.log("covers", "Lever du soleil : la pièce dort, volets laissés fermés")
            else:
                self.engine.log("covers", "Lever du soleil : ouverture des volets" + self._steps_text(rules.OPEN))
                await self._start_ramp(rules.OPEN, now)
        elif self._ramp:
            await self._ramp_step(now)

    # ------------------------------------------------- sunrise/sunset in steps
    def _steps(self, kind: str) -> tuple[int, float]:
        p = self.prefs()
        if kind == rules.OPEN:
            return int(p["covers_open_steps"]), float(p["covers_open_duration_min"]) * 60
        return int(p["covers_close_steps"]), float(p["covers_close_duration_min"]) * 60

    def _steps_text(self, kind: str) -> str:
        steps, duration = self._steps(kind)
        return f" en {steps} crans sur {round(duration / 60)} min" if steps > 1 else ""

    def _notch_text(self, kind: str, elapsed: float) -> str:
        steps, duration = self._steps(kind)
        pos = rules.ramp_position(kind, elapsed, steps, duration)
        done = round((pos if kind == rules.OPEN else 100 - pos) * steps / 100)
        return f"cran {done}/{steps}, {pos} %"

    async def _start_ramp(self, kind: str, now: datetime, start: datetime | None = None) -> None:
        steps, _duration = self._steps(kind)
        if steps <= 1:
            self._stop_ramp()
            await self._call("open_cover" if kind == rules.OPEN else "close_cover")
            return
        self._stop_ramp()
        start = start or now
        self._ramp = {"kind": kind, "start": start, "sent": None}
        # Kept in the engine state: a restart in the middle resumes the move.
        self.engine.state["covers_ramp"] = {"kind": kind, "start": start.isoformat()}
        self.engine.save_and_notify()
        # Ticks of a second while the ramp runs: no notch is missed between
        # the engine's minute ticks (real time or simulated time).
        self._unsub_ramp = async_track_time_interval(
            self.hass, self._async_ramp_tick, timedelta(seconds=1), name=f"avantium {self.engine.area_id} volets"
        )
        await self._ramp_step(now)

    async def _async_ramp_tick(self, _now: datetime) -> None:
        await self._ramp_step(self.engine.clock_now())

    def _stop_ramp(self) -> None:
        if self._ramp is not None and self.engine.state.get("covers_ramp"):
            self.engine.state["covers_ramp"] = None
            self.engine.save_and_notify()
        self._ramp = None
        if self._unsub_ramp:
            self._unsub_ramp()
            self._unsub_ramp = None

    async def _ramp_step(self, now: datetime) -> None:
        ramp = self._ramp
        if ramp is None:
            return
        steps, duration = self._steps(ramp["kind"])
        elapsed = (now - ramp["start"]).total_seconds()
        if elapsed < 0:
            self._stop_ramp()
            return
        target = rules.ramp_position(ramp["kind"], elapsed, steps, duration)
        if target != ramp["sent"]:
            first = ramp["sent"] is None
            ramp["sent"] = target
            if not first:
                # Every notch goes to the Historique, not only the start.
                self.engine.log("covers", f"Volets : {self._notch_text(ramp['kind'], elapsed)}")
            await self._ramp_move(ramp["kind"], target, first)
        if elapsed >= duration:
            self._stop_ramp()

    async def _ramp_move(self, kind: str, position: int, first: bool) -> None:
        for entity_id in self.entity_ids():
            state = self.hass.states.get(entity_id)
            features = int(state.attributes.get("supported_features", 0)) if state else 0
            if features & SUPPORT_SET_POSITION:
                await self._call("set_cover_position", {"position": position}, [entity_id])
            elif first:
                # No position: one plain move at the start.
                await self._call("open_cover" if kind == rules.OPEN else "close_cover", {}, [entity_id])

    async def _apply_desired(self, now: datetime, why: str) -> None:
        self._stop_ramp()
        if not self.auto() or not self.entity_ids():
            return
        want = rules.desired(now, self.moments(now), bool(self.engine.state["asleep"]))
        await self._call("open_cover" if want == rules.OPEN else "close_cover")

    # ------------------------------------------------------------- commands
    async def _move_to(self, position: int) -> None:
        for entity_id in self.entity_ids():
            state = self.hass.states.get(entity_id)
            features = int(state.attributes.get("supported_features", 0)) if state else 0
            if features & SUPPORT_SET_POSITION:
                await self._call("set_cover_position", {"position": position}, [entity_id])
            elif not state or state.state not in ("open", "opening"):
                # No position: a single plain opening (spec §10).
                await self._call("open_cover", {}, [entity_id])

    async def _call(self, service: str, data: dict[str, Any] | None = None, ids: list[str] | None = None, own: bool = True) -> None:
        ids = ids or self.entity_ids()
        if not ids:
            return
        if own:
            self._own_until = dt_util.utcnow() + OWN_MOVE_GRACE
        else:
            self._own_until = dt_util.utcnow()  # a manual command is a hand, not ours
        await self.engine.call_service("cover", service, {"entity_id": ids, **(data or {})})

    def snapshot(self) -> dict[str, Any]:
        now = self.engine.clock_now()
        until = self.override_until()
        moments = self.moments(now) if self.entity_ids() else []
        upcoming = next(((when, kind) for when, kind in moments if when > now), None)
        return {
            "entities": self.entity_ids(),
            "auto": self.auto(),
            "override_until": until.isoformat() if until and now < until else None,
            "position": self.position(),
            "status": self.status(),
            "next_event": {"at": dt_util.as_local(upcoming[0]).isoformat(), "kind": upcoming[1]} if upcoming else None,
            "control": "desactive" if not self.auto() else "pause" if until and now < until else "auto",
        }
