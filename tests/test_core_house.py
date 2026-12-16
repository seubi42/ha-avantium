"""Modes Maison: pure rules."""

from __future__ import annotations

from datetime import date, datetime, timezone

import pytest

from custom_components.avantium.core.house import (
    dark_outside,
    jitter,
    opening_open,
    pick_simulation,
    trigger_active,
    validate_mode,
    validate_settings,
)


def test_validate_mode_accepts_labels() -> None:
    assert validate_mode("Présent") == "present"
    assert validate_mode("ABSENT") == "absent"
    assert validate_mode("vacances") == "vacances"
    with pytest.raises(ValueError):
        validate_mode("nuit")


def test_validate_settings() -> None:
    s = validate_settings({}, {"leave_delay_min": 15, "return_triggers": ["lock.porte", "lock.porte", "cover.portail"]})
    assert s["leave_delay_min"] == 15 and s["return_triggers"] == ["lock.porte", "cover.portail"]
    with pytest.raises(ValueError):
        validate_settings({}, {"return_triggers": ["light.salon"]})
    with pytest.raises(ValueError):
        validate_settings({}, {"sim_max_rooms": 0})
    with pytest.raises(ValueError):
        validate_settings({}, {"auto_leave": 1})


def test_triggers_and_openings() -> None:
    assert trigger_active("person", "home") and not trigger_active("person", "not_home")
    assert trigger_active("lock", "unlocked") and not trigger_active("lock", "locked")
    assert trigger_active("cover", "opening") and not trigger_active("cover", "closed")
    assert trigger_active("binary_sensor", "on")
    assert trigger_active("event", "2026-12-16T08:00:00") and not trigger_active("event", "unknown")
    assert opening_open("binary_sensor", "on") and opening_open("lock", "unlocked") and not opening_open("lock", "locked")


def test_jitter_stable_per_day() -> None:
    day = date(2026, 12, 20)
    assert jitter(day, "living", 20) == jitter(day, "living", 20)
    assert 0 <= jitter(day, "living", 20) <= 20
    assert jitter(day, "living", 0) == 0


def test_pick_simulation_keeps_lit_rooms_and_caps() -> None:
    day = date(2026, 12, 20)
    assert pick_simulation(["a", "b", "c"], ["c"], 2, day)[0] == "c"
    assert len(pick_simulation(["a", "b", "c"], [], 2, day)) == 2
    assert pick_simulation(["a"], ["b"], 2, day) == ["a"]  # b no longer wanted
    assert pick_simulation(["a", "b", "c"], ["a", "b", "c"], 2, day) == ["a", "b"]


def test_dark_outside() -> None:
    tz = timezone.utc
    rise, sset = datetime(2026, 12, 20, 8, 30, tzinfo=tz), datetime(2026, 12, 20, 17, 0, tzinfo=tz)
    assert dark_outside(datetime(2026, 12, 20, 20, 0, tzinfo=tz), rise, sset)
    assert dark_outside(datetime(2026, 12, 20, 16, 45, tzinfo=tz), rise, sset)  # 20 min margin
    assert not dark_outside(datetime(2026, 12, 20, 12, 0, tzinfo=tz), rise, sset)
