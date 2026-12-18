"""What the room tells the panel: journal, Diagnostic, snapshot.

Mixed into :class:`RoomEngine` (``self`` is the engine)."""

from __future__ import annotations

import logging
from typing import Any

from homeassistant.util import dt as dt_util

from ...core.discovery import Kind, active_equipment
from ...core.room_light import Profile
from .engine_const import NATUREL, BLANC

_LOGGER = logging.getLogger(__name__)

# How a change is worded in the journal, after who caused it.
WHO = {"user": "à la main", "auto": "automatique", "geste": "par une commande",
       "maison": "mode Maison", "simulation": "simulation de présence"}


class RoomReport:
    """What the room tells the panel: journal, Diagnostic, snapshot."""

    def _log(self, kind: str, text: str) -> None:
        entry = {"at": dt_util.now().isoformat(), "kind": kind, "text": text}
        if self.module.simulating():
            entry["sim"] = self._now().strftime("%H:%M")
        ctx = self._context()
        if ctx:
            entry["ctx"] = ctx
        self.journal.appendleft(entry)
        self.module.journal_changed()

    def _context(self) -> dict[str, Any]:
        """What the engine saw when it decided: the "why" shown in the Historique.

        Never raises: a journal line must not break a decision (the room may be
        half set up, e.g. while recovering after a restart).
        """
        try:
            ctx: dict[str, Any] = {"on": bool(self.state["on"]), "control": self.state["control"]}
            presence = self.presence()
            if presence is not None:
                ctx["presence"] = presence
                ctx["source"] = self.source
                trigger = self.state.get("trigger")
                if presence and trigger and self.source in ("capteur", "porte"):
                    ctx["trigger"] = trigger["name"]  # the detector that made the room occupied
            lux = self.lux()
            if lux is not None:
                ctx["lux"] = round(lux)
                ctx["threshold"] = self.prefs()["lux_threshold"]
            if self.state["on"]:
                ctx["level"] = round(self.level())
                ctx["ambiance"] = self._ambiance_name(self.state["ambiance"])
                if (kelvin := self.applied_kelvin()) is not None:
                    ctx["kelvin"] = round(kelvin)
            if self.profile() is Profile.SLEEP:
                ctx["sleep"] = True
            ctx["who"] = self._who()
            return ctx
        except Exception:  # noqa: BLE001 - a journal line is best effort
            _LOGGER.debug("Journal context unavailable in %s", self.area_id, exc_info=True)
            return {}

    def _who(self) -> str:
        """Who caused the change: auto, user (panel, dashboard, HA) or a physical control."""
        if getattr(self, "_via", None):
            return self._via
        return self._last_source

    def _journal(self) -> None:
        """Log what changed since the last notification (state and reason)."""
        sig = {
            **{k: self.state[k] for k in ("on", "control", "ambiance", "profile", "asleep")},
            "transition": self.transition,
            "reason": self.reason,
        }
        last = self._last_sig
        self._last_sig = sig
        if last is None:
            self._log("start", f"Démarrage du moteur · {self.reason}")
            return
        who = WHO.get(self._who(), self._who())
        if sig["transition"] != last["transition"]:
            if sig["transition"] == "bedtime":
                self._log("phase", "Début du coucher naturel")
            elif sig["transition"] == "wakeup":
                self._log("phase", "Début du réveil naturel")
            else:
                self._log("phase", "Fin du réveil" if last["transition"] == "wakeup" else "Fin du coucher")
        if sig["on"] != last["on"]:
            self._log("power", f"{'Allumé' if sig['on'] else 'Éteint'} ({who})")
        if sig["control"] != last["control"]:
            self._log("mode", "Mode Auto" if sig["control"] == "auto" else "Mode Manuel")
        if sig["ambiance"] != last["ambiance"]:
            self._log("mode", f"Ambiance {self._ambiance_name(sig['ambiance'])}")
        if sig["profile"] != last["profile"]:
            self._log("mode", "Profil Sommeil" if sig["profile"] == str(Profile.SLEEP) else "Profil Standard")
        if sig["asleep"] != last["asleep"]:
            self._log("phase", "La pièce dort" if sig["asleep"] else "La pièce se réveille")
        if sig["reason"] != last["reason"]:
            self._log("decision", sig["reason"])

    def _ambiance_name(self, ambiance: str) -> str:
        if ambiance == NATUREL:
            return "Naturel"
        if ambiance == BLANC:
            return "Blanc"
        theme = self.theme() if ambiance == self.state["ambiance"] else None
        return theme.get("name", ambiance) if theme else ambiance

    def diagnostic(self) -> dict[str, Any]:
        """Everything that explains the room's behaviour, for the Diagnostic tab."""
        room = self.room()
        prefs = self.prefs()
        sensors = []
        for kind in (Kind.PRESENCE, Kind.ILLUMINANCE):
            for eq in active_equipment(room, kind) if room else []:
                state = self.hass.states.get(eq.entity.entity_id)
                sensors.append({
                    "entity_id": eq.entity.entity_id, "name": eq.entity.name, "kind": str(kind),
                    "state": state.state if state else "absent",
                    "unit": state.attributes.get("unit_of_measurement") if state else None,
                    "changed": state.last_changed.isoformat() if state else None,
                })
        lamps = []
        targets = {t["entity_id"]: t for t in self.module.room_targets(room, self.level(), self.profile())} if room else {}
        for eq in active_equipment(room, Kind.LIGHT) if room else []:
            state = self.hass.states.get(eq.entity.entity_id)
            attrs = state.attributes if state else {}
            bri = attrs.get("brightness")
            lamps.append({
                "entity_id": eq.entity.entity_id, "name": eq.entity.name,
                "role": str(eq.classification.role) if getattr(eq, "classification", None) else None,
                "state": state.state if state else "absent",
                "brightness_pct": round(bri / 2.55) if isinstance(bri, (int, float)) else None,
                "kelvin": attrs.get("color_temp_kelvin"),
                "effect": attrs.get("effect"),
                "target_pct": round(targets[eq.entity.entity_id]["brightness"] / 2.55) if eq.entity.entity_id in targets else None,
                "target_kelvin": targets.get(eq.entity.entity_id, {}).get("kelvin"),
            })
        lux = self.lux()
        presence = self.presence()
        return {
            "phase": self.phase(),
            "reason": self.reason,
            "state": dict(self.state),
            "ambiance_name": self._ambiance_name(self.state["ambiance"]),
            "level": self.level(),
            "presence": presence,
            "presence_source": self.source,
            "presence_trigger": self.state.get("trigger"),
            "habit_presence": self.habit("presence"),
            "habit_sleep": self.habit("sleep"),
            "lux": lux,
            "lux_threshold": prefs["lux_threshold"],
            "dark": self.dark(),
            "pending": self._pending_kind,
            "absence_delay_s": self.absence_delay(),
            "presence_delay_s": prefs["presence_delay_s"],
            "next_wakeup": (nw.isoformat() if (nw := self.next_wakeup()) else None),
            "transition_progress": self.transition_progress(),
            "animation": self._unsub_tick is not None,
            "effects": dict(self._effects),
            "sensors": sensors,
            "lamps": lamps,
            "covers": self.covers.snapshot() if self.covers.entity_ids() else None,
            "screens": self.screens.snapshot() if self.screens.entity_ids() else None,
            "commands_total": self.commands_total,
            "commands_coalesced": self.commands_coalesced,
            "commands_failed": self.commands_failed,
            "commands": list(self.commands),
            "journal": list(self.journal),
        }

    # ------------------------------------------------------------- snapshot

    def applied_kelvin(self) -> int | None:
        """Temperature the room's light really has now (Naturel: follows the dimmer); None for a theme."""
        profile = self.profile()
        if profile is Profile.STANDARD and self.state["ambiance"] not in (NATUREL, BLANC):
            return None
        override = self.prefs()["white_kelvin"] if self.state["ambiance"] == BLANC else None
        return self.module.room_kelvin(self.area_id, self.level(), profile, override)

    def snapshot(self) -> dict[str, Any]:
        theme = self.theme()
        return {
            **{k: self.state[k] for k in ("control", "on", "ambiance", "profile", "suspended", "asleep")},
            "phase": self.phase(),
            "transition_progress": self.transition_progress(),
            "transition_end": self._t_end.isoformat() if self.transition and self._t_end else None,
            "next_wakeup": (nw.isoformat() if (nw := self.next_wakeup()) else None),
            "level": self.level(),
            "auto_power": self.auto_power_state(),
            "auto_preview": self.auto_preview(),
            "auto_power_how": self._auto_how() if self.state.get("auto_source") else None,
            "kelvin": self.applied_kelvin(),
            "reason": self.reason,
            "presence": self.presence(),
            "presence_source": self.source,
            "presence_trigger": self.state.get("trigger"),
            "pending": self._pending_kind,
            "pending_until": self._pending_until.isoformat() if self._pending_until else None,
            "empty_since": self.empty_since.isoformat() if self.empty_since else None,
            "door_until": self.door_until.isoformat() if self.door_active() else None,
            "door_sensors": self.door_sensors(),
            "lux": self.lux(),
            "effects": dict(self._effects) if theme else {},
            "trial": self.trial(),
            "covers": self.covers.snapshot() if self.covers.entity_ids() else None,
            "screens": self.screens.snapshot() if self.screens.entity_ids() else None,
            "controls": self.controls.snapshot() or None,
        }
