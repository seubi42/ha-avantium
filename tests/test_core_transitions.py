"""Bedtime and wake-up curves (spec §8.2, §9)."""

from datetime import datetime, timezone

from custom_components.avantium.core.discovery import Role
from custom_components.avantium.core.transitions import (
    LampPoint,
    bedtime_frame,
    wakeup_frame,
    wakeup_progress,
    wakeup_window,
)

START = [
    LampPoint("light.ceiling", Role.CEILING, 80, 3500),
    LampPoint("light.bedside", Role.BEDSIDE, 40, 3500),
    LampPoint("light.off", Role.AMBIENT, 0, 3500),
]


def test_bedtime_fades_ceiling_first_and_warms() -> None:
    mid = {p.entity_id: p for p in bedtime_frame(START, 0.5, 2200)}
    assert mid["light.ceiling"].power == 20  # 80 × 0.5²
    assert mid["light.bedside"].power == 20  # 40 × 0.5
    assert mid["light.ceiling"].kelvin == 2200  # warm by half-time
    assert mid["light.off"].power == 0  # never switched on for the transition
    end = bedtime_frame(START, 1, 2200)
    assert all(p.power == 0 for p in end)
    assert bedtime_frame(START, 0, 2200)[0].power == 80


def test_wakeup_bedside_first_ceiling_late() -> None:
    target = [LampPoint("light.ceiling", Role.CEILING, 60, 3800), LampPoint("light.bedside", Role.BEDSIDE, 30, 3800)]
    early = {p.entity_id: p for p in wakeup_frame(target, 0.3)}
    assert early["light.ceiling"].power == 0
    assert 0 < early["light.bedside"].power < 30
    assert early["light.bedside"].kelvin < 3000  # still warm
    end = {p.entity_id: p for p in wakeup_frame(target, 1)}
    assert end["light.ceiling"].power == 60 and end["light.bedside"].power == 30
    assert end["light.bedside"].kelvin == 3800
    assert all(p.power == 0 for p in wakeup_frame(target, 0))


def test_wakeup_window_and_progress() -> None:
    tz = timezone.utc
    start, end = wakeup_window(datetime(2026, 12, 15, 6, 0, tzinfo=tz), "07:00", 20)
    assert (start.hour, start.minute, end.hour) == (6, 40, 7)
    assert wakeup_progress(datetime(2026, 12, 15, 6, 30, tzinfo=tz), "07:00", 20) is None
    assert wakeup_progress(datetime(2026, 12, 15, 6, 50, tzinfo=tz), "07:00", 20) == 0.5
    # after the end: the next wake-up is tomorrow
    assert wakeup_progress(datetime(2026, 12, 15, 7, 0, tzinfo=tz), "07:00", 20) is None
    # crossing midnight: 00:10 for 20 min starts the evening before
    assert wakeup_progress(datetime(2026, 12, 15, 23, 55, tzinfo=tz), "00:10", 20) == 0.25
