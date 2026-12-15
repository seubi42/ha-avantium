"""Shutter rules (specification §10), pure functions.

Convention of Home Assistant: position 0 = closed, 100 = open.

* sunset + offset   → close, whatever the presence or the sleep;
* sunrise + offset  → open, unless the room sleeps (it stays closed until the
  programmed wake-up);
* Sommeil starts    → close;
* wake-up after sunrise → open in a few steps (never many close positions);
* wake-up before sunrise → stay closed (they open at the next allowed event);
* a hand on a shutter → automation paused for a while, then the *current*
  rule is applied again, old events are never replayed.
"""

from __future__ import annotations

from datetime import datetime, timedelta
import math

OPEN = "open"
CLOSE = "close"
WAKE_STEPS = 4  # legacy fixed wake-up steps (the wake-up now uses the opening ramp)


def events(
    sun: list[tuple[datetime, datetime]], open_offset_min: int, close_offset_min: int
) -> list[tuple[datetime, str]]:
    """Open / close moments from (sunrise, sunset) pairs, sorted."""
    out: list[tuple[datetime, str]] = []
    for sunrise, sunset in sun:
        out.append((sunrise + timedelta(minutes=open_offset_min), OPEN))
        out.append((sunset + timedelta(minutes=close_offset_min), CLOSE))
    return sorted(out)


def crossed(previous: datetime, now: datetime, moments: list[tuple[datetime, str]]) -> str | None:
    """The latest event in ``(previous, now]``: only that one is applied."""
    if now <= previous:
        return None
    hits = [kind for when, kind in moments if previous < when <= now]
    return hits[-1] if hits else None


def daylight(now: datetime, moments: list[tuple[datetime, str]]) -> bool:
    """Between an opening moment and the next closing one?"""
    last = [kind for when, kind in moments if when <= now]
    return bool(last) and last[-1] == OPEN


def desired(now: datetime, moments: list[tuple[datetime, str]], asleep: bool) -> str:
    """Where the shutters should be right now, by the rules alone."""
    return OPEN if daylight(now, moments) and not asleep else CLOSE


def ramp_position(kind: str, elapsed_s: float, steps: int, duration_s: float) -> int:
    """Position of a sunrise/sunset move made in ``steps`` notches over ``duration_s``.

    Opening in 3 steps: 33 % at once, 67 % after half the duration, 100 % at
    the end. Closing mirrors it (67 %, 33 %, 0 %). One step = a plain move.
    """
    steps = max(1, int(steps))
    if steps == 1 or duration_s <= 0:
        done = steps
    else:
        done = min(steps, 1 + int(max(0.0, elapsed_s) // (duration_s / (steps - 1))))
    opened = round(done * 100 / steps)
    return opened if kind == OPEN else 100 - opened


def wake_position(progress: float, steps: int = WAKE_STEPS) -> int:
    """Opening of the wake-up in a few steps: 0 before it starts, then 25/50/75/100."""
    if progress <= 0:
        return 0
    return min(100, math.ceil(progress * steps) * 100 // steps)
