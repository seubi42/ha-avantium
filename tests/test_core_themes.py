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


STRIP = Lamp("light.strip", "FOSS", frozenset({"rgb"}),
             ("Solid", "Twinklefox", "Noise Pal", "Meteor", "Fire 2012"), platform="wled")


def test_wled_family_and_scene():
    assert family(SPATIAL, STRIP) == "wled"
    attrs = plan(SPATIAL, STRIP, 1, rng=random.Random(2))
    assert attrs["effect"] in ("Twinklefox", "Noise Pal", "Meteor")
    assert set(attrs["wled"]) == {"palette", "speed", "intensity"}
    assert attrs["rgb_color"] == [0x9C, 0x4D, 0xFF]  # primary colour from the ambiance palette
    again = plan(SPATIAL, STRIP, 1, current_effect=attrs["effect"], rng=random.Random(2))
    assert again["effect"] != attrs["effect"]
    # No scene the strip knows: the palette rule takes over
    bare = Lamp("light.strip", "FOSS", frozenset({"rgb"}), ("Solid",), platform="wled")
    assert family(SPATIAL, bare) == "rgb"
    # A Govee model rule never applies to a WLED strip
    govee_named = Lamp("light.strip", "H6022", frozenset({"rgb"}), ("Venus",), platform="wled")
    assert family(SPATIAL, govee_named) == "rgb"


def test_every_ambiance_has_wled_scenes():
    for theme in DEFAULT_THEMES:
        assert theme["wled"]["scenes"], theme["id"]


def test_wled_validation():
    theme = validate_theme({"name": "X", "rgb": {"colors": ["#000000"]},
                            "wled": {"scenes": [{"effect": "Fire 2012", "palette": "", "speed": 200}, {"effect": " "}],
                                     "rotate_min": 5}}, set())
    assert theme["wled"] == {"scenes": [{"effect": "Fire 2012", "palette": None, "speed": 200, "intensity": None}],
                             "rotate_min": 5}
    with pytest.raises(ValueError):
        validate_theme({"name": "X", "rgb": {"colors": ["#000000"]},
                        "wled": {"scenes": [{"effect": "Fire 2012", "speed": 300}]}}, set())


def test_showpieces_ambiance():
    """« Chefs-d'œuvre » carries the art scenes of the Ceiling Light Ultra."""
    theme = next(t for t in DEFAULT_THEMES if t["id"] == "chefs_doeuvre")
    h1270 = next(r for r in theme["models"] if r["model"] == "H1270")
    assert {"Sunlit Golden Mountain", "Windmill"} <= set(h1270["effects"])
