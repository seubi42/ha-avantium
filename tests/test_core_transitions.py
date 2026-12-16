"""Bedtime and wake-up curves (spec §8.2, §9)."""

from datetime import datetime, timedelta, timezone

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


def test_wakeup_window_by_day() -> None:
    from custom_components.avantium.core.room_light import PREF_DEFAULTS, wake_time_on

    tz = timezone.utc
    prefs = {**PREF_DEFAULTS, "wakeup_schedule": "week", "wakeup_time": "06:30", "wakeup_weekend_time": "08:30"}
    at = lambda day: wake_time_on(prefs, day)  # noqa: E731
    # Friday 18/12/2026 evening: next wake-up is Saturday 08:30
    start, end = wakeup_window(datetime(2026, 12, 18, 20, 0, tzinfo=tz), at, 20)
    assert end == datetime(2026, 12, 19, 8, 30, tzinfo=tz) and start == end - timedelta(minutes=20)
    # Sunday evening: Monday 06:30
    assert wakeup_window(datetime(2026, 12, 20, 22, 0, tzinfo=tz), at, 20)[1] == datetime(2026, 12, 21, 6, 30, tzinfo=tz)
    # One time per day, no wake-up on Saturday and Sunday
    prefs = {**prefs, "wakeup_schedule": "days", "wakeup_days": ["07:00", "07:00", "07:00", "07:00", "06:00", "", ""]}
    assert wakeup_window(datetime(2026, 12, 18, 20, 0, tzinfo=tz), at, 20)[1] == datetime(2026, 12, 21, 7, 0, tzinfo=tz)
    assert wakeup_progress(datetime(2026, 12, 19, 7, 50, tzinfo=tz), at, 20) is None
    # Never: no wake-up at all
    prefs = {**prefs, "wakeup_days": [""] * 7}
    assert wakeup_window(datetime(2026, 12, 18, 20, 0, tzinfo=tz), at, 20) is None


def test_wakeup_prefs_validation() -> None:
    import pytest

    from custom_components.avantium.core.room_light import validate_prefs

    p = validate_prefs({}, {"wakeup_schedule": "days", "wakeup_days": ["6:5", "", "07:00", "07:00", "07:00", "09:00", ""]})
    assert p["wakeup_days"][0] == "06:05" and p["wakeup_days"][1] == ""
    with pytest.raises(ValueError):
        validate_prefs({}, {"wakeup_schedule": "nuit"})
    with pytest.raises(ValueError):
        validate_prefs({}, {"wakeup_days": ["07:00"] * 6})
