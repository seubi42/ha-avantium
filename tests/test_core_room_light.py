"""Room light engine against the examples of the specification."""

import pytest

from custom_components.avantium.core.room_light import (
    ROLE_DEFAULTS,
    Profile,
    ZoneSetting,
    local_temperature,
    to_brightness,
    validate_prefs,
    validate_zone,
    zone_power,
    zone_setting,
)


def test_l01_standard_ratios():
    # Standard 80 %, ratios 100/50/25 → 80/40/20 %
    assert [zone_power(80, ZoneSetting(r, 0)) for r in (100, 50, 25)] == [80, 40, 20]


def test_l04_ratio_zero_and_threshold():
    assert zone_power(100, ZoneSetting(0, 0)) == 0
    assert zone_power(90, ZoneSetting(100, 95)) == 0


@pytest.mark.parametrize(
    ("level", "ceiling_l", "bedside", "strip"),
    [(0, 0, 0, 0), (20, 0, 3, 0), (30, 0, 4.5, 0), (50, 0, 7.5, 2.57),
     (70, 0, 10.5, 5.14), (90, 1, 13.5, 7.71), (100, 1.5, 15, 9)],
)
def test_prime_sleep_table(level, ceiling_l, bedside, strip):
    sleep = {role: d[Profile.SLEEP] for role, d in ROLE_DEFAULTS.items()}
    assert zone_power(level, sleep["ceiling"], 15) == pytest.approx(ceiling_l, abs=0.01)
    assert zone_power(level, sleep["bedside"], 15) == pytest.approx(bedside, abs=0.01)
    assert zone_power(level, sleep["ambient"], 15) == pytest.approx(strip, abs=0.01)


def test_local_temperature():
    assert local_temperature(4000, 60) == 4000
    assert local_temperature(4000, 0) == 2800
    assert local_temperature(4000, 100) == 4800
    assert local_temperature(4000, 30) == 3400


def test_brightness_conversion():
    assert to_brightness(100) == 255
    assert to_brightness(0.1) == 0


def test_prefs_validation():
    prefs = validate_prefs({}, {"neutral_pct": 50, "wakeup_time": "6:5"})
    assert prefs["neutral_pct"] == 50 and prefs["wakeup_time"] == "06:05"
    assert prefs["sleep_ceiling"] == 15
    with pytest.raises(ValueError):
        validate_prefs({}, {"neutral_pct": 99})
    with pytest.raises(ValueError):
        validate_prefs({}, {"dimmer_temperature": 1})
    with pytest.raises(ValueError):
        validate_prefs({}, {"nope": 1})


def test_zone_settings():
    assert zone_setting("bedside", None, Profile.SLEEP) == ZoneSetting(100, 0)
    assert zone_setting("bedside", {"sommeil": [40, 10]}, Profile.SLEEP) == ZoneSetting(40, 10)
    with pytest.raises(ValueError):
        validate_zone(50, 96)
