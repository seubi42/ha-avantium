"""Physical controls of one room: each gesture of an ``event`` entity runs an action.

The mapping is kept by the rooms module (per room, per control). A gesture with
no stored choice uses the default guessed from its name (core/commands.py).
The last gesture received is kept for the panel's learning mode.
"""

from __future__ import annotations

import logging
from typing import TYPE_CHECKING, Any

from homeassistant.core import CALLBACK_TYPE, Event, callback
from homeassistant.helpers.event import async_track_state_change_event
from homeassistant.util import dt as dt_util

from ...core import commands as rules
from ...core.discovery import Kind, active_equipment
from ...core.room_light import Profile

if TYPE_CHECKING:
    from .engine import RoomEngine

_LOGGER = logging.getLogger(__name__)


class RoomCommands:
    def __init__(self, engine: RoomEngine) -> None:
        self.engine = engine
        self.hass = engine.hass
        self._unsub: CALLBACK_TYPE | None = None
        self._watched: tuple[str, ...] = ()
        self.last: dict[str, dict[str, str]] = {}  # entity_id → {type, at, action}
        # Rotary notches arriving while a change is being sent add up into one command.
        self._dim_pct = 0
        self._dimming = False

    def entity_ids(self) -> list[str]:
        room = self.engine.room()
        if not room:
            return []
        return [eq.entity.entity_id for eq in active_equipment(room, Kind.COMMAND) if eq.entity.domain == "event"]

    def event_types(self, entity_id: str) -> list[str]:
        st = self.hass.states.get(entity_id)
        types = st.attributes.get("event_types") if st else None
        return [str(t) for t in types] if isinstance(types, (list, tuple)) else []

    def mapping(self, entity_id: str) -> dict[str, str]:
        stored = self.engine.module.command_mapping(self.engine.area_id, entity_id)
        types = self.event_types(entity_id)
        # Gestures seen but not announced still keep their stored choice.
        for extra in stored:
            if extra not in types:
                types.append(extra)
        return rules.effective_mapping(types, stored, self._bedroom())

    def _bedroom(self) -> bool:
        room = self.engine.room()
        return bool(room and room.bedroom)

    @callback
    def async_watch(self) -> None:
        ids = tuple(sorted(self.entity_ids()))
        if ids == self._watched and (self._unsub or not ids):
            return
        self.async_stop()
        self._watched = ids
        if ids:
            self._unsub = async_track_state_change_event(self.hass, ids, self._async_event)

    @callback
    def async_stop(self) -> None:
        if self._unsub:
            self._unsub()
        self._unsub = None
        self._watched = ()

    @callback
    def _async_event(self, event: Event) -> None:
        new, old = event.data.get("new_state"), event.data.get("old_state")
        if new is None or new.state in ("unavailable", "unknown"):
            return
        if old is not None and old.state == "unavailable":
            return  # coming back online is not a press ("unknown" is: never pressed yet)
        if old is not None and new.state == old.state:
            return
        gesture = new.attributes.get("event_type")
        if not gesture:
            return
        entity_id = new.entity_id
        action = self.mapping(entity_id).get(str(gesture), rules.default_action(str(gesture), self._bedroom()))
        self.last[entity_id] = {"type": str(gesture), "at": dt_util.now().isoformat(), "action": action}
        name = new.attributes.get("friendly_name") or entity_id
        label = next((a[1] for a in rules.ACTIONS if a[0] == action), action)
        self.engine._log("commande", f"{name} : {gesture} → {label}")
        if action in rules.DIM_PCT:
            self._dim_pct += rules.dim_factor(str(gesture)) * rules.DIM_PCT[action]
            if not self._dimming:
                self._dimming = True
                self.hass.async_create_task(self._run_dim())
        else:
            self.hass.async_create_task(self._run(action))
        self.engine.module.notify()

    async def _run_dim(self) -> None:
        """Send the notches received so far as one change, then the ones that came meanwhile."""
        engine = self.engine
        engine._via = "geste"
        try:
            while self._dim_pct:
                pct, self._dim_pct = self._dim_pct, 0
                if not engine.state["on"]:
                    if pct > 0:
                        await engine.async_turn_on()
                    continue
                level = max(1, min(100, engine.level() + pct))
                await engine.async_turn_on(float(level))
        except (ValueError, KeyError) as err:
            engine._log("commande", f"Variateur impossible : {err}")
        finally:
            engine._via = None
            self._dimming = False
            self._dim_pct = 0

    async def _run(self, action: str) -> None:
        engine = self.engine
        engine._via = "geste"
        try:
            if action == "none":
                return
            if action == "toggle":
                if engine.state["on"]:
                    await engine.async_turn_off()
                else:
                    await engine.async_turn_on()
            elif action == "on":
                await engine.async_turn_on()
            elif action == "off":
                await engine.async_turn_off()
            elif action == "ambiance_next":
                ids = [a["id"] for a in engine.module.ambiances(engine.area_id, engine.state.get("ambiance"))]
                await engine.async_set(ambiance=rules.next_ambiance(engine.state.get("ambiance", ids[0]), ids))
                if not engine.state["on"]:
                    await engine.async_turn_on()
            elif action == "naturel":
                await engine.async_set(ambiance="naturel")
                if not engine.state["on"]:
                    await engine.async_turn_on()
            elif action == "sleep":
                if not self._bedroom() and not engine.state.get("asleep"):
                    return  # Sommeil only in a bedroom
                if engine.state.get("asleep") or engine.profile() is Profile.SLEEP:
                    await engine.async_stop_sleep()
                else:
                    await engine.async_start_sleep()
            elif action == "auto":
                await engine.async_set(control="manuel" if engine.state["control"] == "auto" else "auto")
            elif action == "reevaluate":
                await engine.async_reevaluate()
            elif action in ("house_toggle", "house_absent", "house_present", "all_off"):
                house = engine.module.runtime.modules.get("house")
                if house is None:
                    return
                if action == "all_off":
                    await house.async_all_off()
                    return
                if action == "house_toggle":
                    action = "house_present" if house.away() else "house_absent"
                await house.async_set_mode("present" if action == "house_present" else "absent", source="commande physique")
            elif action in ("covers_open", "covers_close", "covers_toggle"):
                if not engine.covers.entity_ids():
                    return
                if action == "covers_toggle":
                    pos = engine.covers.position()
                    action = "covers_close" if pos is None or pos > 0 else "covers_open"
                await engine.covers.async_manual("open_cover" if action == "covers_open" else "close_cover")
            elif action in ("screens_open", "screens_close", "screens_toggle"):
                if action == "screens_toggle":
                    await engine.screens.async_toggle()
                else:
                    await engine.screens.async_command("open_cover" if action == "screens_open" else "close_cover")
        except (ValueError, KeyError) as err:
            engine._log("commande", f"Action « {action} » impossible : {err}")
            _LOGGER.debug("Command %s failed in %s: %s", action, engine.area_id, err)
        finally:
            engine._via = None

    def snapshot(self) -> dict[str, Any]:
        return {
            eid: {"event_types": self.event_types(eid), "mapping": self.mapping(eid), "last": self.last.get(eid)}
            for eid in self.entity_ids()
        }
