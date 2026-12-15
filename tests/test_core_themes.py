"""Themes: validation and what each lamp receives."""

import random

import pytest

from custom_components.avantium.core.themes import (
    DEFAULT_THEMES,
    Lamp,
    family,
    norm,
    plan,
    validate_theme,
)

SPATIAL = DEFAULT_THEMES[0]
TABLE = Lamp("light.table", "Govee Table Lamp 2 (H6022)", frozenset({"hs", "color_temp"}),
             ("Venus", "Uranus", "Jupiter", "Milky\xa0Way", "Fire"))
RGB = Lamp("light.bulb", "LCT015", frozenset({"xy", "color_temp"}), ())
WHITE = Lamp("light.white", None, frozenset({"color_temp"}), ())


def test_defaults_are_valid():
    for theme in DEFAULT_THEMES:
        assert validate_theme(theme, set()) == theme


def test_norm_handles_govee_spaces():
    assert norm("MilkyÂ\xa0Way") == norm("Milky Way") == "milky way"


def test_families():
    assert family(SPATIAL, TABLE) == "model"
    assert family(SPATIAL, RGB) == "rgb"
    assert family(SPATIAL, WHITE) == "white"
    other = Lamp("light.x", "H6022", frozenset({"hs"}), ("Fire",))
    assert family(SPATIAL, other) == "rgb"  # model matches but none of the effects exist


def test_plan():
    effect = plan(SPATIAL, TABLE, 0, rng=random.Random(1))["effect"]
    assert effect in ("Venus", "Uranus", "Jupiter", "Milky\xa0Way")  # lamp's own spelling
    assert plan(SPATIAL, TABLE, 0, current_effect=effect, rng=random.Random(1))["effect"] != effect
    assert plan(SPATIAL, RGB, 0)["rgb_color"] == [0x5B, 0x2C, 0xFF]
    assert plan(SPATIAL, RGB, 0, step=1)["rgb_color"] == [0x9C, 0x4D, 0xFF]
    assert plan(SPATIAL, WHITE, 0) is None  # white lamps off in Spatial
    assert plan(DEFAULT_THEMES[1], WHITE, 0) == {"color_temp_kelvin": 2000}


def test_validation():
    theme = validate_theme({"name": "Forêt", "rgb": {"colors": ["#00ff00"]}}, {"foret"})
    assert theme["id"] == "foret_2" and theme["rgb"]["period_s"] == 90
    with pytest.raises(ValueError):
        validate_theme({"name": "", "rgb": {"colors": ["#00ff00"]}}, set())
    with pytest.raises(ValueError):
        validate_theme({"name": "X", "rgb": {"colors": ["red"]}}, set())
    with pytest.raises(ValueError):
        validate_theme({"name": "X", "rgb": {"colors": ["#000000"], "period_s": 5}}, set())
