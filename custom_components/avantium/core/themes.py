"""Themes ("ambiances animées"): what each kind of lamp does in a theme.

A theme is global (configured once) and applied by every room with the lamps
it has. It holds one rule per *family* of lamp:

* **models**: lamps whose HA device model matches (e.g. Govee ``H6022``) play
  native effects from their own effect list, in random rotation;
* **rgb**: any colour lamp shows a palette, optionally animated by a slow
  cross-fade (one command per lamp per period at most, kind to Zigbee);
* **white**: lamps with white only get a fixed temperature, or stay off.

Pure logic: the room engine asks :func:`plan` what to send to one lamp.
"""

from __future__ import annotations

from dataclasses import dataclass
import random
import re
import unicodedata
from typing import Any

MIN_PERIOD_S = 30
MAX_PERIOD_S = 3600
MIN_ROTATE_MIN = 1
MAX_ROTATE_MIN = 240
COLOR_MODES = {"hs", "rgb", "rgbw", "rgbww", "xy"}

DEFAULT_THEMES: list[dict[str, Any]] = [
    {
        "id": "spatial", "name": "Spatial", "icon": "mdi:rocket-launch-outline", "color": "#7c4dff",
        "rgb": {"colors": ["#5b2cff", "#9c4dff", "#2a1b80"], "animate": True, "period_s": 90},
        "white": {"kelvin": 2700, "off": True},
        "models": [
            {"model": "H6022", "effects": ["Venus", "Uranus", "Jupiter", "Milky Way"], "rotate_min": 10},
            {"model": "H1270", "effects": ["Space", "Nebula", "Milky Way", "Planet", "Vast Cosmos"], "rotate_min": 15},
        ],
    },
    {
        "id": "cheminee", "name": "Cheminée", "icon": "mdi:fireplace", "color": "#ff7a1a",
        "rgb": {"colors": ["#ff6a00", "#ff8f1f", "#c43d00"], "animate": True, "period_s": 60},
        "white": {"kelvin": 2000, "off": False},
        "models": [
            {"model": "H6022", "effects": ["Fire"], "rotate_min": 30},
            {"model": "H1270", "effects": ["Fire", "Flame", "Winter Cottage"], "rotate_min": 20},
        ],
    },
    {
        "id": "miami", "name": "Miami", "icon": "mdi:palm-tree", "color": "#ff2d95",
        "rgb": {"colors": ["#ff2d95", "#00e5ff", "#ff8a3d", "#8a2be2", "#ffd23f"], "animate": True, "period_s": 30},
        "white": {"kelvin": 2700, "off": True},
        "models": [
            {"model": "H6022", "effects": ["Aurora", "Sunset Glow", "Rainbow", "Dreamlike"], "rotate_min": 2},
            {"model": "H1270", "effects": ["Neon City", "Cyber", "Sunset Beach", "Aurora", "Dance Party"], "rotate_min": 2},
        ],
    },
    {
        "id": "ocean", "name": "Océan", "icon": "mdi:waves", "color": "#1e88e5",
        "rgb": {"colors": ["#0077be", "#00a3cc", "#004e7c"], "animate": True, "period_s": 90},
        "white": {"kelvin": 4000, "off": True},
        "models": [
            {"model": "H6022", "effects": ["Ocean", "Wave", "Lake"], "rotate_min": 15},
            {"model": "H1270", "effects": ["Ocean", "Waterfall", "River", "Jellyfish"], "rotate_min": 15},
        ],
    },
]

_HEX = re.compile(r"^#[0-9a-fA-F]{6}$")


def norm(text: str) -> str:
    """Effect names compared loosely: Govee lists contain odd spaces."""
    text = unicodedata.normalize("NFKC", text.replace("Â\xa0", " ")).replace("\xa0", " ")
    return " ".join(text.split()).casefold()


def hex_to_rgb(value: str) -> list[int]:
    return [int(value[i : i + 2], 16) for i in (1, 3, 5)]


def _slug(text: str) -> str:
    text = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]+", "_", text.lower()).strip("_") or "theme"


def _number(value: Any, low: float, high: float, name: str) -> int:
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not low <= value <= high:
        raise ValueError(f"{name} doit être entre {low:g} et {high:g}")
    return int(round(value))


def validate_theme(data: dict[str, Any], existing_ids: set[str]) -> dict[str, Any]:
    """Clean a theme sent by the panel, or raise ValueError."""
    name = str(data.get("name", "")).strip()
    if not name or len(name) > 40:
        raise ValueError("Le thème doit avoir un nom (40 caractères au plus)")
    color = str(data.get("color", "#7c4dff"))
    if not _HEX.match(color):
        raise ValueError("Couleur invalide (format #rrggbb)")
    icon = str(data.get("icon") or "mdi:palette-outline")
    if not icon.startswith("mdi:"):
        raise ValueError("Icône invalide (format mdi:nom)")
    theme_id = data.get("id") or _slug(name)
    if not data.get("id"):
        base, n = theme_id, 2
        while theme_id in existing_ids or theme_id in ("naturel", "blanc"):
            theme_id, n = f"{base}_{n}", n + 1

    rgb_in = data.get("rgb") or {}
    colors = [str(c) for c in rgb_in.get("colors") or []]
    if not 1 <= len(colors) <= 8 or not all(_HEX.match(c) for c in colors):
        raise ValueError("La palette doit avoir de 1 à 8 couleurs #rrggbb")
    rgb = {
        "colors": colors,
        "animate": bool(rgb_in.get("animate", True)),
        "period_s": _number(rgb_in.get("period_s", 90), MIN_PERIOD_S, MAX_PERIOD_S, "La période"),
    }
    white_in = data.get("white") or {}
    white = {
        "kelvin": _number(white_in.get("kelvin", 2700), 1500, 6500, "La température"),
        "off": bool(white_in.get("off", False)),
    }
    models = []
    for rule in data.get("models") or []:
        model = str(rule.get("model", "")).strip()
        effects = [str(e) for e in rule.get("effects") or [] if str(e).strip()]
        if not model or not effects:
            continue
        models.append({
            "model": model,
            "effects": effects,
            "rotate_min": _number(rule.get("rotate_min", 10), MIN_ROTATE_MIN, MAX_ROTATE_MIN, "La rotation"),
        })
    return {"id": theme_id, "name": name, "icon": icon, "color": color, "rgb": rgb, "white": white, "models": models}


@dataclass(frozen=True, slots=True)
class Lamp:
    """What the engine knows about one lamp, from HA."""

    entity_id: str
    model: str | None
    color_modes: frozenset[str]
    effects: tuple[str, ...]


def model_rule(theme: dict[str, Any], lamp: Lamp) -> dict[str, Any] | None:
    """Rule of the theme for this lamp's model, if its effects are available."""
    if not lamp.effects:
        return None
    available = {norm(e) for e in lamp.effects}
    for rule in theme.get("models", []):
        if lamp.model and rule["model"].casefold() in lamp.model.casefold():
            if any(norm(e) in available for e in rule["effects"]):
                return rule
    return None


def pick_effect(rule: dict[str, Any], lamp: Lamp, current: str | None = None,
                rng: random.Random | None = None) -> str | None:
    """A random effect of the rule, different from ``current`` when possible.

    Returns the lamp's own spelling of the effect name.
    """
    rng = rng or random.Random()
    by_norm = {norm(e): e for e in lamp.effects}
    choices = [by_norm[norm(e)] for e in rule["effects"] if norm(e) in by_norm]
    if len(choices) > 1 and current is not None:
        choices = [c for c in choices if norm(c) != norm(current)] or choices
    return rng.choice(choices) if choices else None


def family(theme: dict[str, Any], lamp: Lamp) -> str:
    """model / rgb / white: which rule of the theme drives this lamp."""
    if model_rule(theme, lamp):
        return "model"
    if lamp.color_modes & COLOR_MODES:
        return "rgb"
    return "white"


def plan(theme: dict[str, Any], lamp: Lamp, index: int, step: int = 0,
         current_effect: str | None = None, rng: random.Random | None = None) -> dict[str, Any] | None:
    """Attributes to send to one lamp (besides brightness); None = keep it off.

    ``index`` spreads the palette over the lamps of the room, ``step`` moves it
    along at each animation period.
    """
    kind = family(theme, lamp)
    if kind == "model":
        effect = pick_effect(model_rule(theme, lamp), lamp, current_effect, rng)
        return {"effect": effect}
    if kind == "rgb":
        colors = theme["rgb"]["colors"]
        return {"rgb_color": hex_to_rgb(colors[(index + step) % len(colors)])}
    if theme["white"]["off"]:
        return None
    if "color_temp" in lamp.color_modes:
        return {"color_temp_kelvin": theme["white"]["kelvin"]}
    return {}


def waiting_color(theme: dict[str, Any], lamp: Lamp, index: int) -> dict[str, Any] | None:
    """Colour shown on a scene lamp while its effect starts (None: not a colour lamp)."""
    if not lamp.color_modes & COLOR_MODES:
        return None
    colors = theme["rgb"]["colors"]
    return {"rgb_color": hex_to_rgb(colors[index % len(colors)])} if colors else None
