"""Colour helpers: Kelvin to RGB, mired, hex."""

from __future__ import annotations

import math


def kelvin_to_rgb(kelvin: float) -> tuple[int, int, int]:
    """Approximate the sRGB colour of a black body at ``kelvin``.

    Tanner Helland's fit, accurate enough for UI previews (1000 K to 40000 K).
    It is never sent to a lamp: lamps receive the Kelvin value itself.
    """
    temp = max(1000.0, min(40000.0, kelvin)) / 100.0

    if temp <= 66:
        red = 255.0
        green = 99.4708025861 * math.log(temp) - 161.1195681661
        blue = 0.0 if temp <= 19 else 138.5177312231 * math.log(temp - 10) - 305.0447927307
    else:
        red = 329.698727446 * ((temp - 60) ** -0.1332047592)
        green = 288.1221695283 * ((temp - 60) ** -0.0755148492)
        blue = 255.0

    def clamp(value: float) -> int:
        return int(round(max(0.0, min(255.0, value))))

    return clamp(red), clamp(green), clamp(blue)


def rgb_to_hex(rgb: tuple[int, int, int]) -> str:
    """Format an RGB triplet as ``#rrggbb``."""
    return "#{:02x}{:02x}{:02x}".format(*rgb)


def kelvin_to_mired(kelvin: float) -> int:
    """Convert Kelvin to mired (micro reciprocal degrees)."""
    return int(round(1_000_000 / kelvin))
