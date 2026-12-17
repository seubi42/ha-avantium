"""Themes (shown as "ambiances" in the interface): what each kind of lamp does in a theme.

A theme is global (configured once) and applied by every room with the lamps
it has. It holds one rule per *family* of lamp:

* **wled**: WLED strips (HA integration ``wled``) play native WLED scenes: an
  effect with a palette, a speed and an intensity, in random rotation;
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

from .theme_defaults import DEFAULT_IDS, DEFAULT_THEMES  # noqa: F401  (re-exported)

MIN_PERIOD_S = 30
MAX_PERIOD_S = 3600
MIN_ROTATE_MIN = 1
MAX_ROTATE_MIN = 240
COLOR_MODES = {"hs", "rgb", "rgbw", "rgbww", "xy"}
WLED = "wled"
MAX_WLED_SCENES = 12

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
        raise ValueError("L'ambiance doit avoir un nom (40 caractères au plus)")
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
    return {"id": theme_id, "name": name, "icon": icon, "color": color, "enabled": bool(data.get("enabled", True)),
            "rgb": rgb, "white": white, "models": models, "wled": validate_wled(data.get("wled"))}


def _byte(value: Any, name: str) -> int | None:
    """0..255 (WLED speed and intensity); None leaves the strip's own value."""
    return None if value is None else _number(value, 0, 255, name)


def validate_wled(data: Any) -> dict[str, Any]:
    """WLED rule: scenes (effect + palette + speed + intensity) and their rotation."""
    data = data or {}
    scenes = []
    for scene in data.get("scenes") or []:
        effect = str(scene.get("effect", "")).strip()
        if not effect:
            continue
        scenes.append({
            "effect": effect,
            "palette": str(scene.get("palette") or "").strip() or None,
            "speed": _byte(scene.get("speed"), "La vitesse"),
            "intensity": _byte(scene.get("intensity"), "L'intensité"),
        })
    if len(scenes) > MAX_WLED_SCENES:
        raise ValueError(f"{MAX_WLED_SCENES} scènes WLED au plus")
    return {
        "scenes": scenes,
        "rotate_min": _number(data.get("rotate_min", 10), MIN_ROTATE_MIN, MAX_ROTATE_MIN, "La rotation"),
    }


@dataclass(frozen=True, slots=True)
class Lamp:
    """What the engine knows about one lamp, from HA."""

    entity_id: str
    model: str | None
    color_modes: frozenset[str]
    effects: tuple[str, ...]
    platform: str | None = None  # HA integration of the entity (``wled``…)


def model_rule(theme: dict[str, Any], lamp: Lamp) -> dict[str, Any] | None:
    """Rule of the theme for this lamp's model, if its effects are available."""
    if not lamp.effects or lamp.platform == WLED:  # WLED strips have their own rule
        return None
    available = {norm(e) for e in lamp.effects}
    for rule in theme.get("models", []):
        if lamp.model and rule["model"].casefold() in lamp.model.casefold():
            if any(norm(e) in available for e in rule["effects"]):
                return rule
    return None


def pick_effect(rule: dict[str, Any], lamp: Lamp, current: str | None = None,
                rng: random.Random | None = None, keep: bool = False,
                prefer: frozenset[str] | set[str] = frozenset()) -> str | None:
    """A random effect of the rule, different from ``current`` when possible.

    With ``keep``, ``current`` stays when the rule still has it (a new level
    is no reason to change the scene). ``prefer`` (normalised names) holds
    what the other lamps of the room just took: a lamp that has the same scene
    takes it too, so lamps play together. Returns the lamp's own spelling.
    """
    rng = rng or random.Random()
    by_norm = {norm(e): e for e in lamp.effects}
    choices = [by_norm[norm(e)] for e in rule["effects"] if norm(e) in by_norm]
    if keep and current is not None and (same := [c for c in choices if norm(c) == norm(current)]):
        return same[0]
    if together := [c for c in choices if norm(c) in prefer]:
        return rng.choice(together)
    if len(choices) > 1 and current is not None:
        choices = [c for c in choices if norm(c) != norm(current)] or choices
    return rng.choice(choices) if choices else None


def wled_scenes(theme: dict[str, Any], lamp: Lamp) -> list[dict[str, Any]]:
    """Scenes of the theme this WLED strip can play (effect present on the strip)."""
    if lamp.platform != WLED or not lamp.effects:
        return []
    available = {norm(e) for e in lamp.effects}
    return [s for s in (theme.get("wled") or {}).get("scenes", []) if norm(s["effect"]) in available]


def pick_wled(theme: dict[str, Any], lamp: Lamp, current: str | None = None,
              rng: random.Random | None = None, keep: bool = False,
              prefer: frozenset[str] | set[str] = frozenset()) -> dict[str, Any] | None:
    """A random WLED scene, with a different effect from ``current`` when possible.

    With ``keep``, the scene of ``current`` stays when the theme still has it.
    The effect comes back in the strip's own spelling.
    """
    rng = rng or random.Random()
    scenes = wled_scenes(theme, lamp)
    if keep and current is not None and (same := [s for s in scenes if norm(s["effect"]) == norm(current)]):
        scenes = same[:1]
    elif together := [s for s in scenes if norm(s["effect"]) in prefer]:
        scenes = together  # same effect as the other strips of the room
    if len(scenes) > 1 and current is not None:
        scenes = [s for s in scenes if norm(s["effect"]) != norm(current)] or scenes
    if not scenes:
        return None
    scene = rng.choice(scenes)
    by_norm = {norm(e): e for e in lamp.effects}
    return {**scene, "effect": by_norm[norm(scene["effect"])]}


def family(theme: dict[str, Any], lamp: Lamp) -> str:
    """wled / model / rgb / white: which rule of the theme drives this lamp."""
    if wled_scenes(theme, lamp):
        return "wled"
    if model_rule(theme, lamp):
        return "model"
    if lamp.color_modes & COLOR_MODES:
        return "rgb"
    return "white"


def plan(theme: dict[str, Any], lamp: Lamp, index: int, step: int = 0,
         current_effect: str | None = None, rng: random.Random | None = None,
         keep: bool = False, prefer: frozenset[str] | set[str] = frozenset()) -> dict[str, Any] | None:
    """Attributes to send to one lamp (besides brightness); None = keep it off.

    For a WLED strip the ``wled`` key holds what goes to its sibling entities
    (palette select, speed and intensity numbers), not to the light.

    ``index`` spreads the palette over the lamps of the room, ``step`` moves it
    along at each animation period. ``keep``: the lamp keeps ``current_effect``
    when the theme still has it (level change, not a new draw); ``prefer``:
    effects the other lamps of the room just took (same name = played together).
    """
    kind = family(theme, lamp)
    if kind == "wled":
        scene = pick_wled(theme, lamp, current_effect, rng, keep, prefer)
        attrs: dict[str, Any] = {"effect": scene["effect"],
                                 "wled": {k: scene[k] for k in ("palette", "speed", "intensity")}}
        colors = theme["rgb"]["colors"]
        if colors and lamp.color_modes & COLOR_MODES:
            # Primary colour: effects such as Breathe, Candle or Solid use it.
            attrs["rgb_color"] = hex_to_rgb(colors[index % len(colors)])
        return attrs
    if kind == "model":
        effect = pick_effect(model_rule(theme, lamp), lamp, current_effect, rng, keep, prefer)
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
