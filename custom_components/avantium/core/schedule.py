"""Weekly habits of a room: when someone is usually there, when they sleep.

A schedule has two layers, ``presence`` and ``sleep``. Each layer maps a day
(``mon`` … ``sun``) to ranges of minutes ``[start, end)`` with
``0 <= start < end <= 1440``, on a 30-minute grid. A night that crosses
midnight is simply two ranges on two days (23:00–24:00, then 00:00–07:00).

Used by the room engine:

* rooms without presence sensor, in "planning" mode: presence = habit;
* rooms with a sensor: fallback when the sensor is unavailable, longer
  absence delay during habitual presence;
* bedrooms: switch-on during sleep hours uses the Sommeil profile.

Pure logic, no Home Assistant import.
"""

from __future__ import annotations

from datetime import datetime, timedelta
from typing import Any

DAYS = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")
LAYERS = ("presence", "sleep")
SLOT_MIN = 30
MAX_RANGES = 12
WEEK_MIN = 7 * 1440

Ranges = list[list[int]]
Schedule = dict[str, dict[str, Ranges]]


def _r(*pairs: str) -> Ranges:
    """Ranges from "HH:MM-HH:MM" strings (for templates)."""
    out = []
    for pair in pairs:
        start, end = pair.split("-")
        out.append([_minutes(start), _minutes(end)])
    return out


def _minutes(text: str) -> int:
    h, m = text.split(":")
    return int(h) * 60 + int(m)


def _week(weekday: Ranges, weekend: Ranges) -> dict[str, Ranges]:
    return {d: [list(r) for r in (weekday if i < 5 else weekend)] for i, d in enumerate(DAYS)}


def _nights(weekday_end: str, weekend_end: str, bedtime: str, weekend_bedtime: str) -> dict[str, Ranges]:
    """Sleep from bedtime to wake-up, split at midnight."""
    days: dict[str, Ranges] = {d: [] for d in DAYS}
    for i, d in enumerate(DAYS):
        # morning part: depends on the night before (Sunday night = workday)
        end = weekday_end if i < 5 else weekend_end
        days[d].append([0, _minutes(end)])
        # evening part: Friday and Saturday nights are weekend nights
        start = _minutes(weekend_bedtime if d in ("fri", "sat") else bedtime)
        if 0 < start < 1440:  # 00:00 = after midnight: nothing this evening
            days[d].append([start, 1440])
    return days


TEMPLATES: dict[str, dict[str, Any]] = {
    "travail": {
        "name": "Semaine de travail",
        "description": "Matin et soir en semaine, journée entière le week-end.",
        "presence": _week(_r("06:30-08:30", "18:00-23:00"), _r("08:30-23:30")),
        "sleep": _nights("06:30", "08:30", "23:00", "00:00"),
    },
    "teletravail": {
        "name": "Télétravail",
        "description": "Présent toute la journée, pause déjeuner comprise.",
        "presence": _week(_r("07:00-23:00"), _r("08:30-23:30")),
        "sleep": _nights("07:00", "08:30", "23:00", "00:00"),
    },
    "bureau": {
        "name": "Bureau",
        "description": "Du lundi au vendredi, 7 h - 12 h et 13 h - 17 h ; vide le week-end.",
        "presence": _week(_r("07:00-12:00", "13:00-17:00"), []),
        "sleep": {d: [] for d in DAYS},
    },
    "repas": {
        "name": "Heures des repas",
        "description": "Petit-déjeuner, déjeuner et dîner (cuisine, salle à manger).",
        "presence": _week(_r("07:00-08:00", "12:00-13:00", "19:00-21:00"), _r("08:30-10:00", "12:00-14:00", "19:00-21:30")),
        "sleep": {d: [] for d in DAYS},
    },
    "vide": {
        "name": "Vide",
        "description": "Repartir d'une semaine blanche.",
        "presence": {d: [] for d in DAYS},
        "sleep": {d: [] for d in DAYS},
    },
}

def empty() -> Schedule:
    return {layer: {d: [] for d in DAYS} for layer in LAYERS}


def default() -> Schedule:
    tpl = TEMPLATES["travail"]
    return {layer: {d: [list(r) for r in tpl[layer][d]] for d in DAYS} for layer in LAYERS}


def _merge(ranges: Ranges) -> Ranges:
    out: Ranges = []
    for start, end in sorted(ranges):
        if out and start <= out[-1][1]:
            out[-1][1] = max(out[-1][1], end)
        else:
            out.append([start, end])
    return out


def validate(data: Any) -> Schedule:
    """Clean a schedule sent by the panel, or raise ValueError."""
    if not isinstance(data, dict):
        raise ValueError("Planning invalide")
    clean = empty()
    for layer in LAYERS:
        days = data.get(layer) or {}
        if not isinstance(days, dict):
            raise ValueError("Planning invalide")
        for day in DAYS:
            ranges = days.get(day) or []
            if not isinstance(ranges, list) or len(ranges) > 48:
                raise ValueError("Planning invalide")
            cleaned = []
            for item in ranges:
                if (not isinstance(item, (list, tuple)) or len(item) != 2
                        or not all(isinstance(v, int) and not isinstance(v, bool) for v in item)):
                    raise ValueError("Plage invalide")
                start, end = item
                if not 0 <= start < end <= 1440 or start % SLOT_MIN or end % SLOT_MIN:
                    raise ValueError("Les plages vont de 00:00 à 24:00, par demi-heure")
                cleaned.append([start, end])
            merged = _merge(cleaned)
            if len(merged) > MAX_RANGES:
                raise ValueError(f"{MAX_RANGES} plages au plus par jour")
            clean[layer][day] = merged
    return clean


def _week_minute(when: datetime) -> int:
    return when.weekday() * 1440 + when.hour * 60 + when.minute


def _in(layer: dict[str, Ranges], week_minute: int) -> bool:
    day = DAYS[(week_minute // 1440) % 7]
    minute = week_minute % 1440
    return any(start <= minute < end for start, end in layer.get(day, []))


def is_empty(schedule: Schedule, layer: str) -> bool:
    return not any(schedule.get(layer, {}).get(d) for d in DAYS)


def active(schedule: Schedule, layer: str, when: datetime) -> bool:
    """Is ``when`` (local time) inside a range of the layer?"""
    return _in(schedule.get(layer, {}), _week_minute(when))


def next_change(schedule: Schedule, layer: str, when: datetime) -> datetime | None:
    """Next time the layer switches state, within a week (None: never)."""
    ranges = schedule.get(layer, {})
    start = _week_minute(when)
    now = _in(ranges, start)
    # boundaries are on the 30-min grid: test each next slot start
    first = (start // SLOT_MIN + 1) * SLOT_MIN
    for wm in range(first, start + WEEK_MIN + 1, SLOT_MIN):
        if _in(ranges, wm % WEEK_MIN) != now:
            delta = wm - start
            return (when + timedelta(minutes=delta)).replace(second=0, microsecond=0)
    return None


def status(schedule: Schedule, when: datetime) -> dict[str, Any]:
    """What the schedule says now, for the panel and the engine."""
    out: dict[str, Any] = {}
    for layer in LAYERS:
        change = next_change(schedule, layer, when)
        out[layer] = active(schedule, layer, when)
        out[f"{layer}_until"] = change.isoformat() if change else None
    return out
