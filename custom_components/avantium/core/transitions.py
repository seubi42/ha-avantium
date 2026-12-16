"""Natural bedtime and wake-up: pure curves (specification §8.2 and §9).

No Home Assistant here. The engine gives a progress ``t`` (0 → 1) and the
lamps' start or target values; these functions give what each lamp shows.

* **Bedtime**: from the lamps' current power, everything warms towards the
  sleep temperature and fades out. Ceiling-like lamps go first
  (``P0 × (1-t)²``), bedside lamps last (``P0 × (1-t)``).
* **Wake-up**: from off, bedside and indirect lamps rise first, very warm,
  towards the wake-up target; the ceiling joins in the last part.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta

from .discovery import Role

WAKE_START_K = 2000  # very warm first light
WAKE_FLOOR = 1.0  # % : a lamp that has started stays visible
CEILING_JOIN = 0.6  # the ceiling joins the wake-up after 60 % of it
LATE_ROLES = frozenset({Role.CEILING, Role.DESK})


@dataclass(frozen=True, slots=True)
class LampPoint:
    """One lamp: power in % (0–100) and colour temperature (None: no white)."""

    entity_id: str
    role: str | None
    power: float
    kelvin: int | None


def _clamp(t: float) -> float:
    return max(0.0, min(1.0, t))


def _mix(a: float, b: float, t: float) -> float:
    return a + (b - a) * t


def bedtime_frame(start: list[LampPoint], t: float, sleep_kelvin: int) -> list[LampPoint]:
    """Lamps at progress ``t`` of the bedtime. A lamp off at the start stays off."""
    t = _clamp(t)
    warm = _clamp(t * 2)  # the colour is warm by half-time
    frame = []
    for lamp in start:
        if lamp.power <= 0:
            frame.append(LampPoint(lamp.entity_id, lamp.role, 0.0, lamp.kelvin))
            continue
        fade = (1 - t) if lamp.role == Role.BEDSIDE else (1 - t) ** 2
        kelvin = round(_mix(lamp.kelvin, sleep_kelvin, warm)) if lamp.kelvin else None
        frame.append(LampPoint(lamp.entity_id, lamp.role, round(lamp.power * fade, 2), kelvin))
    return frame


def wakeup_frame(target: list[LampPoint], t: float) -> list[LampPoint]:
    """Lamps at progress ``t`` of the wake-up, towards ``target`` (reached at t = 1)."""
    t = _clamp(t)
    frame = []
    for lamp in target:
        if lamp.power <= 0 or t <= 0:
            frame.append(LampPoint(lamp.entity_id, lamp.role, 0.0, lamp.kelvin))
            continue
        if lamp.role in LATE_ROLES:
            share = _clamp((t - CEILING_JOIN) / (1 - CEILING_JOIN)) ** 2
        else:
            share = t ** 1.5
        power = lamp.power * share
        if 0 < power < WAKE_FLOOR and share > 0:
            power = WAKE_FLOOR
        kelvin = round(_mix(min(WAKE_START_K, lamp.kelvin), lamp.kelvin, t)) if lamp.kelvin else None
        frame.append(LampPoint(lamp.entity_id, lamp.role, round(power, 2), kelvin))
    return frame


def parse_hhmm(value: str) -> time:
    hours, minutes = (int(x) for x in value.split(":"))
    return time(hours, minutes)


WakeAt = str | Callable[[date], str | None]


def wakeup_window(now: datetime, at: WakeAt, duration_min: int) -> tuple[datetime, datetime] | None:
    """The wake-up around ``now``: the one running, else the next one.

    ``at``: one time for every day, or a function giving the time of a day
    (None: no wake-up that day). A wake-up that crosses midnight belongs to the
    day of its end (§9.1). None when no day of the coming week has one.
    """
    time_of = (lambda _day: at) if isinstance(at, str) else at
    duration = timedelta(minutes=duration_min)
    for offset in range(9):
        day = now.date() + timedelta(days=offset)
        text = time_of(day)
        if not text:
            continue
        end = _at(day, parse_hhmm(text), now)
        if now < end:
            return end - duration, end
    return None


def _at(day: date, at: time, like: datetime) -> datetime:
    return datetime.combine(day, at, tzinfo=like.tzinfo)


def wakeup_progress(now: datetime, at: WakeAt, duration_min: int) -> float | None:
    """Progress (0 → 1) when ``now`` is inside today's wake-up window, else None."""
    window = wakeup_window(now, at, duration_min)
    if window is None:
        return None
    start, end = window
    if now < start:
        return None
    return _clamp((now - start) / (end - start))
