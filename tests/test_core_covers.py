"""Pure shutter rules."""

from datetime import datetime, timedelta

from custom_components.avantium.core.covers import CLOSE, OPEN, crossed, daylight, desired, events, wake_position

D = datetime(2026, 12, 15)
SUN = [(D.replace(hour=8, minute=30) + timedelta(days=i), D.replace(hour=17, minute=0) + timedelta(days=i)) for i in (-1, 0, 1)]


def test_events_and_crossing() -> None:
    moments = events(SUN, 15, -30)
    assert (D.replace(hour=8, minute=45), OPEN) in moments and (D.replace(hour=16, minute=30), CLOSE) in moments
    assert crossed(D.replace(hour=8), D.replace(hour=9), moments) == OPEN
    assert crossed(D.replace(hour=9), D.replace(hour=10), moments) is None
    # A big jump only applies the latest event, never a replay.
    assert crossed(D.replace(hour=7), D.replace(hour=18), moments) == CLOSE
    assert crossed(D.replace(hour=18), D.replace(hour=7), moments) is None  # backwards


def test_desired_and_wake_steps() -> None:
    moments = events(SUN, 0, 0)
    noon = D.replace(hour=12)
    assert daylight(noon, moments) and desired(noon, moments, asleep=False) == OPEN
    assert desired(noon, moments, asleep=True) == CLOSE
    assert desired(D.replace(hour=22), moments, asleep=False) == CLOSE
    assert desired(D.replace(hour=6), moments, asleep=False) == CLOSE
    assert [wake_position(p) for p in (0, 0.1, 0.3, 0.5, 0.74, 1)] == [0, 25, 50, 50, 75, 100]
