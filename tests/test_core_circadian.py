"""Pure tests of the circadian curve: no Home Assistant involved."""

from __future__ import annotations

from datetime import date, datetime
from zoneinfo import ZoneInfo

import pytest

from custom_components.avantium.core.circadian import (
    CircadianParams,
    CurveShape,
    Phase,
    compute,
    day_curve,
)
from custom_components.avantium.core.color import kelvin_to_mired, kelvin_to_rgb, rgb_to_hex
from custom_components.avantium.core.solar import AstralSolarModel

PARIS = ZoneInfo("Europe/Paris")
SOLAR = AstralSolarModel(48.8566, 2.3522)
DEFAULT = CircadianParams()


def at(day: date, hour: int, minute: int = 0) -> datetime:
    return datetime(day.year, day.month, day.day, hour, minute, tzinfo=PARIS)


@pytest.mark.parametrize("day", [date(2026, 6, 21), date(2026, 12, 21), date(2026, 3, 20)])
def test_night_is_warm_and_noon_is_cold(day: date) -> None:
    assert compute(at(day, 1), SOLAR, DEFAULT).kelvin == DEFAULT.min_kelvin
    assert compute(at(day, 1), SOLAR, DEFAULT).phase is Phase.NIGHT
    noon = SOLAR.noon(day, PARIS)
    point = compute(noon, SOLAR, DEFAULT)
    assert point.kelvin == DEFAULT.max_kelvin
    assert point.phase is Phase.DAY


def test_morning_rises_monotonically_and_evening_falls() -> None:
    day = date(2026, 12, 15)
    noon = SOLAR.noon(day, PARIS)
    curve = day_curve(day, PARIS, SOLAR, DEFAULT, step_minutes=5)
    morning = [p.kelvin for p in curve if p.moment <= noon]
    evening = [p.kelvin for p in curve if p.moment >= noon]
    assert morning == sorted(morning)
    assert evening == sorted(evening, reverse=True)


def test_no_jump_between_consecutive_days() -> None:
    end_of_day = compute(at(date(2026, 12, 15), 23, 59), SOLAR, DEFAULT)
    next_day = compute(at(date(2026, 12, 16), 0, 0), SOLAR, DEFAULT)
    assert end_of_day.kelvin == next_day.kelvin == DEFAULT.min_kelvin


def test_curve_is_smooth() -> None:
    curve = day_curve(date(2026, 6, 21), PARIS, SOLAR, DEFAULT, step_minutes=5)
    biggest_step = max(abs(a.kelvin - b.kelvin) for a, b in zip(curve, curve[1:]))
    assert biggest_step <= 150


def test_positive_morning_offset_delays_the_rise() -> None:
    day = date(2026, 12, 15)
    late = CircadianParams(morning_offset_min=60)
    moment = at(day, 9, 30)
    assert compute(moment, SOLAR, late).kelvin < compute(moment, SOLAR, DEFAULT).kelvin
    # The offset fades out around noon: noon itself is still the maximum.
    assert compute(SOLAR.noon(day, PARIS), SOLAR, late).kelvin >= DEFAULT.max_kelvin - 50


def test_positive_evening_offset_extends_the_day() -> None:
    day = date(2026, 6, 21)
    late = CircadianParams(evening_offset_min=60)
    moment = at(day, 20, 0)
    assert compute(moment, SOLAR, late).kelvin > compute(moment, SOLAR, DEFAULT).kelvin


def test_offsets_never_create_a_jump_at_noon() -> None:
    params = CircadianParams(morning_offset_min=120, evening_offset_min=-120)
    curve = day_curve(date(2026, 3, 20), PARIS, SOLAR, params, step_minutes=5)
    biggest_step = max(abs(a.kelvin - b.kelvin) for a, b in zip(curve, curve[1:]))
    assert biggest_step <= 200


def test_shapes_order_the_morning() -> None:
    moment = at(date(2026, 6, 21), 8, 0)
    soft = compute(moment, SOLAR, CircadianParams(shape=CurveShape.SOFT)).kelvin
    balanced = compute(moment, SOLAR, CircadianParams(shape=CurveShape.BALANCED)).kelvin
    dynamic = compute(moment, SOLAR, CircadianParams(shape=CurveShape.DYNAMIC)).kelvin
    assert soft < balanced < dynamic


def test_polar_night_stays_warm() -> None:
    svalbard = AstralSolarModel(78.22, 15.65)
    tz = ZoneInfo("Arctic/Longyearbyen")
    noon = svalbard.noon(date(2026, 12, 21), tz)
    point = compute(noon, svalbard, DEFAULT)
    assert point.kelvin == DEFAULT.min_kelvin
    assert point.phase is Phase.NIGHT


def test_dst_day_has_no_jump() -> None:
    curve = day_curve(date(2026, 3, 29), PARIS, SOLAR, DEFAULT, step_minutes=10)
    assert all(abs(a.kelvin - b.kelvin) <= 200 for a, b in zip(curve, curve[1:]))


def test_naive_datetime_is_rejected() -> None:
    with pytest.raises(ValueError):
        compute(datetime(2026, 12, 15, 12), SOLAR, DEFAULT)


def test_invalid_range_is_rejected() -> None:
    with pytest.raises(ValueError):
        CircadianParams(min_kelvin=5000, max_kelvin=3000)


def test_values_are_rounded_to_10k() -> None:
    curve = day_curve(date(2026, 12, 15), PARIS, SOLAR, DEFAULT, step_minutes=7)
    assert all(p.kelvin % 10 == 0 for p in curve)


def test_colour_helpers() -> None:
    warm = kelvin_to_rgb(2200)
    cold = kelvin_to_rgb(6500)
    assert warm[0] == 255 and warm[2] < warm[1]
    assert cold[2] >= 250
    assert rgb_to_hex((255, 136, 0)) == "#ff8800"
    assert kelvin_to_mired(5000) == 200


def test_simulated_white():
    from custom_components.avantium.core.color import simulated_white

    # RGB only: the black body colour at full scale
    assert simulated_white(6500, 0, False) == {"rgb_color": [255, 254, 250]}
    # RGBW with a 4000 K white LED: pure white LED at 4000 K, red/green added below, blue above
    assert simulated_white(4000, 4000, True) == {"rgbw_color": [0, 0, 0, 255]}
    warm = simulated_white(2700, 4000, True)["rgbw_color"]
    assert warm[3] == 255 and warm[0] > warm[1] > warm[2] == 0
    cold = simulated_white(6500, 4000, True)["rgbw_color"]
    assert cold[3] == 255 and cold[2] > cold[1] > cold[0] == 0
    # The white LED is ignored when told so, and the range is clamped
    assert "rgb_color" in simulated_white(3000, 0, True)
    assert simulated_white(1000, 3000, True) == simulated_white(1800, 3000, True)
