"""Modes Maison: Présent, Absent, Vacances. Pure rules, no Home Assistant.

A mode is a state of the whole house, above the rooms. Each room keeps its own
engine (presence, natural light, ambiances); the mode only changes what it is
allowed to do:

* **Présent**: everything as usual.
* **Absent** ("gardien"): every managed lamp goes off, detection switches
  nothing on, a hand on a button still works. Shutters close at nightfall
  (and, optionally, when leaving). Openings left open are reported.
* **Vacances**: Absent, plus a house that looks lived in: each room lights
  up during its usual presence ranges (weekly habits), shifted at random by a
  few minutes, never more than a few rooms at once. Back to Présent by itself
  on the return date.

Leaving is done by hand (panel, card, entity, physical control, automation);
coming back is automatic when a person gets home or a "return" sensor fires
(entrance motion, lock, gate…). Leaving automatically when nobody is left is
an option, off by default.
"""

from __future__ import annotations

from datetime import date, datetime, timedelta
import random
from typing import Any

PRESENT = "present"
ABSENT = "absent"
VACANCES = "vacances"
MODES: tuple[str, ...] = (PRESENT, ABSENT, VACANCES)
MODE_INFO: dict[str, dict[str, str]] = {
    PRESENT: {"label": "Présent", "icon": "mdi:home-account"},
    ABSENT: {"label": "Absent", "icon": "mdi:home-export-outline"},
    VACANCES: {"label": "Vacances", "icon": "mdi:island"},
}

SETTINGS_DEFAULTS: dict[str, Any] = {
    # Absent
    "covers_close_on_leave": False,  # close every shutter when leaving
    "covers_close_at_night": True,  # close every shutter at nightfall while away
    "alert_openings": True,  # report the openings left open (plan + HA notification)
    # Coming back / leaving
    "return_on_person": True,  # a person (HA Compagnon app) gets home: Présent
    "return_triggers": [],  # sensors that mean "someone is coming in"
    "auto_leave": False,  # nobody left at home for leave_delay_min: Absent
    "leave_delay_min": 10,
    # Vacances: presence simulation
    "sim_enabled": True,
    "sim_max_rooms": 2,
    "sim_jitter_min": 20,
}
LIMITS: dict[str, tuple[int, int]] = {
    "leave_delay_min": (1, 120),
    "sim_max_rooms": (1, 6),
    "sim_jitter_min": (0, 60),
}
TRIGGER_DOMAINS = ("binary_sensor", "lock", "cover", "person", "device_tracker", "input_boolean", "switch", "event")
TRIGGERS_MAX = 20


def validate_settings(current: dict[str, Any], changes: dict[str, Any]) -> dict[str, Any]:
    """``current`` with ``changes`` applied, or ValueError."""
    result = {**SETTINGS_DEFAULTS, **current}
    for key, value in changes.items():
        if key not in SETTINGS_DEFAULTS:
            raise ValueError(f"Réglage inconnu : {key}")
        default = SETTINGS_DEFAULTS[key]
        if isinstance(default, bool):
            if not isinstance(value, bool):
                raise ValueError(f"{key} doit être vrai ou faux")
        elif key == "return_triggers":
            if not isinstance(value, list) or not all(isinstance(v, str) for v in value):
                raise ValueError("Liste d'entités attendue")
            value = list(dict.fromkeys(value))[:TRIGGERS_MAX]
            bad = [v for v in value if v.split(".", 1)[0] not in TRIGGER_DOMAINS or "." not in v]
            if bad:
                raise ValueError(f"Entité non prise en charge pour le retour : {bad[0]}")
        else:
            low, high = LIMITS[key]
            if isinstance(value, bool) or not isinstance(value, (int, float)) or not low <= value <= high:
                raise ValueError(f"{key} doit être entre {low} et {high}")
            value = int(round(value))
        result[key] = value
    return result


def validate_mode(mode: Any) -> str:
    """Accepts the ids and the French labels (Présent, absent…)."""
    if isinstance(mode, str):
        key = mode.strip().lower().replace("é", "e")
        if key in MODES:
            return key
    raise ValueError(f"Mode Maison inconnu : {mode} (present, absent ou vacances)")


def is_away(mode: str) -> bool:
    return mode != PRESENT


def trigger_active(domain: str, state: str) -> bool:
    """Does this state mean "someone is coming in"?"""
    if domain in ("person", "device_tracker"):
        return state == "home"
    if domain == "lock":
        return state in ("unlocked", "unlocking", "open", "opening")
    if domain == "cover":
        return state in ("open", "opening")
    if domain == "event":
        return state not in ("unknown", "unavailable", "")
    return state == "on"


def opening_open(domain: str, state: str) -> bool:
    """An opening (door, window) or a lock left open."""
    if domain == "lock":
        return state in ("unlocked", "open", "opening", "unlocking")
    return state == "on"


def jitter(day: date, area_id: str, max_min: int, seed: str = "") -> int:
    """Random shift of a room's habits for one day, stable during that day."""
    if max_min <= 0:
        return 0
    return random.Random(f"{day.isoformat()}|{area_id}|{seed}").randint(0, max_min)


def pick_simulation(wanted: list[str], lit: list[str], max_rooms: int, day: date, seed: str = "") -> list[str]:
    """Rooms to light now: those already lit and still wanted first, then the
    others in a daily random order, up to ``max_rooms``."""
    keep = [a for a in lit if a in wanted][:max_rooms]
    others = [a for a in wanted if a not in keep]
    random.Random(f"{day.isoformat()}|order|{seed}").shuffle(others)
    return keep + others[: max(0, max_rooms - len(keep))]


def dark_outside(now: datetime, sunrise: datetime | None, sunset: datetime | None, margin_min: int = 20) -> bool:
    """Is it dark enough outside for a lived-in house to have its lights on?
    (From ``margin_min`` before sunset to ``margin_min`` after sunrise.)"""
    if sunrise is None or sunset is None:
        return now.hour >= 18 or now.hour < 7
    margin = timedelta(minutes=margin_min)
    return now < sunrise + margin or now > sunset - margin
