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


# Simulated white: a colour lamp without adjustable white (WLED RGB or RGBW
# strip…) shows a temperature by mixing its channels.
SIMULATED_RANGE = (1800, 6500)
WHITE_LED_CHOICES = (0, 2700, 3000, 4000, 5000, 6500)  # 0 = no white LED (RGB only)


def simulated_white(kelvin: float, white_led_k: int, rgbw: bool) -> dict[str, list[int]]:
    """Colour to send for ``kelvin`` on a lamp without a white temperature.

    On an RGBW lamp the white LED (of temperature ``white_led_k``) carries as
    much of the light as it can, the RGB channels only add what it lacks
    (warmer or cooler): the cleanest white such a lamp can make. Without a
    white LED, the black body colour itself. Full scale: the level is sent
    apart, as brightness.
    """
    kelvin = max(SIMULATED_RANGE[0], min(SIMULATED_RANGE[1], kelvin))
    target = kelvin_to_rgb(kelvin)
    if not (rgbw and white_led_k):
        top = max(target) or 1
        return {"rgb_color": [round(c * 255 / top) for c in target]}
    led = kelvin_to_rgb(white_led_k)
    share = min(t / w for t, w in zip(target, led) if w)  # white kept under the target on every channel
    rest = [max(0.0, t - share * w) for t, w in zip(target, led)]
    channels = [*rest, share * 255]
    top = max(channels) or 1
    return {"rgbw_color": [round(c * 255 / top) for c in channels]}
