"""Weekly habits: validation, activity, next change."""

from __future__ import annotations

from datetime import datetime

import pytest

from custom_components.avantium.core import schedule as sc


def _sched(presence=None, sleep=None):
    data = sc.empty()
    for day, ranges in (presence or {}).items():
        data["presence"][day] = ranges
    for day, ranges in (sleep or {}).items():
        data["sleep"][day] = ranges
    return data


def test_validate_merges_and_rejects() -> None:
    clean = sc.validate(_sched({"mon": [[720, 780], [420, 480], [480, 510]]}))
    assert clean["presence"]["mon"] == [[420, 510], [720, 780]]
    with pytest.raises(ValueError):
        sc.validate(_sched({"mon": [[400, 480]]}))  # not on the 30-min grid
    with pytest.raises(ValueError):
        sc.validate(_sched({"mon": [[480, 420]]}))
    with pytest.raises(ValueError):
        sc.validate({"presence": {"mon": [["07:00", "08:00"]]}})


def test_active_and_next_change() -> None:
    data = _sched({"mon": [[420, 480], [720, 780]]})
    monday = datetime(2026, 12, 14, 7, 15)  # a Monday
    assert sc.active(data, "presence", monday)
    assert sc.next_change(data, "presence", monday) == datetime(2026, 12, 14, 8, 0)
    assert not sc.active(data, "presence", datetime(2026, 12, 14, 9, 0))
    assert sc.next_change(data, "presence", datetime(2026, 12, 14, 9, 0)) == datetime(2026, 12, 14, 12, 0)
    # after the last range of the week: next Monday 07:00
    assert sc.next_change(data, "presence", datetime(2026, 12, 15, 10, 0)) == datetime(2026, 12, 21, 7, 0)
    assert sc.next_change(sc.empty(), "presence", monday) is None


def test_templates_are_valid_and_cross_midnight() -> None:
    for tpl in sc.TEMPLATES.values():
        sc.validate({"presence": tpl["presence"], "sleep": tpl["sleep"]})
    work = sc.default()
    assert sc.active(work, "sleep", datetime(2026, 12, 14, 23, 30))  # Monday night
    assert sc.active(work, "sleep", datetime(2026, 12, 15, 3, 0))  # Tuesday early morning
    assert not sc.active(work, "sleep", datetime(2026, 12, 15, 7, 0))
    assert sc.active(work, "sleep", datetime(2026, 12, 19, 8, 0))  # Saturday lie-in
    status = sc.status(work, datetime(2026, 12, 14, 7, 0))
    assert status["presence"] and status["presence_until"].startswith("2026-12-14T08:30")


def test_weekend_nights_after_midnight() -> None:
    work = sc.default()
    assert not sc.active(work, "sleep", datetime(2026, 12, 18, 15, 0))  # Friday afternoon
    assert not sc.active(work, "sleep", datetime(2026, 12, 18, 23, 30))  # Friday night out
    assert sc.active(work, "sleep", datetime(2026, 12, 19, 1, 0))  # Saturday 1 am
