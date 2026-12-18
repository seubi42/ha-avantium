"""Physical controls: what each gesture of a button or a rotary does.

A control is an HA ``event`` entity (ESPHome, Zigbee2MQTT, Matter, IKEA…): each
press fires a state change whose ``event_type`` names the gesture. Avantium
maps every gesture to one room action. Nothing here talks to Home Assistant.
"""

from __future__ import annotations

from typing import Any

# id, label, icon: the actions a gesture can trigger, in the order shown.
ACTIONS: tuple[tuple[str, str, str], ...] = (
    ("none", "Rien", "mdi:minus"),
    ("toggle", "Allumer / éteindre", "mdi:lightbulb-on-outline"),
    ("on", "Allumer", "mdi:lightbulb-on"),
    ("off", "Éteindre", "mdi:lightbulb-off-outline"),
    ("brighter_5", "Plus fort (+5 %)", "mdi:brightness-6"),
    ("dimmer_5", "Moins fort (−5 %)", "mdi:brightness-4"),
    ("brighter", "Plus fort (+10 %)", "mdi:brightness-7"),
    ("dimmer", "Moins fort (−10 %)", "mdi:brightness-5"),
    ("ambiance_next", "Ambiance suivante", "mdi:palette-outline"),
    ("naturel", "Ambiance Naturel", "mdi:white-balance-sunny"),
    ("sleep", "Sommeil (marche / arrêt)", "mdi:weather-night"),
    ("auto", "Auto / Manuel", "mdi:autorenew"),
    ("reevaluate", "Réévaluer (présence et puissance)", "mdi:refresh-auto"),
    ("covers_toggle", "Volets : ouvrir / fermer", "mdi:window-shutter"),
    ("covers_open", "Volets : ouvrir", "mdi:window-shutter-open"),
    ("covers_close", "Volets : fermer", "mdi:window-shutter"),
    ("screens_toggle", "Moustiquaires : ouvrir / fermer", "mdi:grid"),
    ("screens_open", "Moustiquaires : ouvrir", "mdi:grid-off"),
    ("screens_close", "Moustiquaires : fermer", "mdi:grid"),
    ("house_toggle", "Maison : Absent / Présent", "mdi:home-switch-outline"),
    ("house_absent", "Maison : mode Absent", "mdi:home-export-outline"),
    ("house_present", "Maison : mode Présent", "mdi:home-account"),
    ("all_off", "Tout éteindre (maison)", "mdi:home-lightbulb-outline"),
)
ACTION_IDS = frozenset(a[0] for a in ACTIONS)
# Change of the room dimmer, in %, for each brighter / dimmer action.
DIM_PCT = {"brighter_5": 5, "dimmer_5": -5, "brighter": 10, "dimmer": -10}

# Usual gesture names, accent-free lower case, by family. The first match wins.
_DEFAULTS: tuple[tuple[str, tuple[str, ...]], ...] = (
    ("ambiance_next", ("double", "multi_press_2", "press_2", "2_click", "click_2")),
    ("sleep", ("long", "hold")),
    ("brighter_5", ("rotate_right", "clockwise", "turn_right", "up", "plus", "increase", "brightness_move_up", "brightness_step_up")),
    ("dimmer_5", ("rotate_left", "counter", "anticlockwise", "turn_left", "down", "minus", "decrease", "brightness_move_down", "brightness_step_down")),
    ("none", ("release", "stop", "triple", "multi_press_3")),
    ("toggle", ("press", "single", "click", "short", "toggle", "on", "off", "initial")),
)
# Rotation speed in the gesture name (Philips Hue dial style: *_step, *_slow, *_fast):
# how many brighter / dimmer steps one event is worth.
FAST_FACTOR = 3


def dim_factor(event_type: str) -> int:
    """Steps one rotation event stands for: ``*_fast`` counts for several notches."""
    return FAST_FACTOR if event_type.lower().endswith("fast") else 1


# Event types that come right after another gesture and must not act twice.
_FOLLOW_UPS = ("short_release", "long_release", "release", "stop", "up_release")


# Sommeil only exists in bedrooms: elsewhere its gesture brings back Naturel.
NOT_BEDROOM_SLEEP = "naturel"


def default_action(event_type: str, bedroom: bool = True) -> str:
    """Best guess for a gesture, from its name (Sommeil only in a bedroom)."""
    action = _guess(event_type)
    return NOT_BEDROOM_SLEEP if action == "sleep" and not bedroom else action


def _guess(event_type: str) -> str:
    name = event_type.lower().replace("-", "_").replace(" ", "_")
    if any(name == f or name.endswith(f"_{f}") for f in _FOLLOW_UPS) or name.endswith("_release"):
        return "none"
    for action, keys in _DEFAULTS:
        if any(k in name for k in keys):
            return action
    return "none"


def effective_mapping(event_types: list[str], stored: dict[str, str] | None, bedroom: bool = True) -> dict[str, str]:
    """The action of each gesture: the stored choice, else the default guess.

    Outside a bedroom, Sommeil is never run: a stored « sleep » falls back to the default.
    """
    stored = stored or {}
    out = {}
    for t in event_types:
        action = stored.get(t, default_action(t, bedroom))
        out[t] = default_action(t, bedroom) if action == "sleep" and not bedroom else action
    return out


def validate_mapping(mapping: Any) -> dict[str, str]:
    if not isinstance(mapping, dict):
        raise ValueError("mapping : objet geste → action attendu")
    clean: dict[str, str] = {}
    for gesture, action in list(mapping.items())[:64]:
        if not isinstance(gesture, str) or not gesture or len(gesture) > 64:
            raise ValueError("Geste invalide")
        if action not in ACTION_IDS:
            raise ValueError(f"Action inconnue : {action}")
        clean[gesture] = action
    return clean


def next_ambiance(current: str, ambiances: list[str]) -> str:
    """The ambiance after ``current`` in the list, looping."""
    if not ambiances:
        return current
    if current not in ambiances:
        return ambiances[0]
    return ambiances[(ambiances.index(current) + 1) % len(ambiances)]
