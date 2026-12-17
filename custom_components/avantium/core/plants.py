"""Plants (mode Végétaux): soil sensors, plant profiles and thirst.

Pure logic, no Home Assistant import. A plant is a pot drawn on the house plan
and linked to a soil moisture sensor (COOLO CS-201Z through Zigbee2MQTT, for
example: ``sensor.*_soil_moisture``, device class ``moisture``, in %). Its
thresholds come from a profile (Tropicale, Cactus…) unless the plant is set
« sur mesure ».

Status of a plant, from its soil moisture ``m`` (%):

* ``dry`` (sec)          m ≤ dry
* ``thirst`` (soif)      m ≤ thirst
* ``wet`` (trop d'eau)   m ≥ wet
* ``watered``            m ≥ wet, but watered less than ``rest_hours`` ago: the
                         soil is always soaked for a while after a watering, it
                         is no reason to worry (« Vient d'être arrosée »)
* ``ok``                 otherwise
* ``unknown``            no value

A status ends only once the value is back past its threshold by ``MARGIN``
points, so the pot does not flicker around it. A sudden rise of the moisture
(``WATERING_RISE`` points within ``WATERING_WINDOW_S``) is a watering.
"""

from __future__ import annotations

import math
import re
from collections.abc import Iterable
from dataclasses import dataclass
from typing import Any

OK = "ok"
THIRST = "thirst"
DRY = "dry"
WET = "wet"
WATERED = "watered"
UNKNOWN = "unknown"
STATUSES = (OK, THIRST, DRY, WET, WATERED, UNKNOWN)
# Most urgent first: the order of lists and the colour of a room.
URGENCY = {DRY: 0, THIRST: 1, WET: 2, UNKNOWN: 3, WATERED: 4, OK: 4}
NEEDS_WATER = (THIRST, DRY)

STATUS_TEXT = {OK: "Tout va bien", THIRST: "Soif", DRY: "Sec", WET: "Trop d'eau", WATERED: "Vient d'être arrosée", UNKNOWN: "Pas de mesure"}
MARGIN = 2.0
WATERING_RISE = 15.0
WATERING_WINDOW_S = 3600
WATERING_GAP_S = 3 * 3600  # two waterings closer than this are one
WATERING_KEEP = 12

KEYS = ("thirst", "dry", "wet", "cold")
# (min, max, step) of each threshold.
RANGES: dict[str, tuple[float, float, float]] = {
    "thirst": (2, 80, 1),
    "dry": (0, 70, 1),
    "wet": (20, 100, 1),
    "cold": (0, 25, 0.5),
}
# Profiles offered by default: what kind of plant, and how thirsty it is.
DEFAULT_PROFILES: dict[str, dict[str, Any]] = {
    "verte": {"name": "Plante verte", "icon": "mdi:sprout", "hint": "Pothos, ficus, monstera…", "thirst": 25, "dry": 12, "wet": 75, "cold": 12},
    "tropicale": {"name": "Tropicale", "icon": "mdi:palm-tree", "hint": "Calathea, fougère, alocasia…", "thirst": 30, "dry": 15, "wet": 80, "cold": 15},
    "cactus": {"name": "Cactus, succulente", "icon": "mdi:cactus", "hint": "Aime sécher entre deux arrosages", "thirst": 8, "dry": 3, "wet": 50, "cold": 7},
    "fleurie": {"name": "Plante fleurie", "icon": "mdi:flower-outline", "hint": "Orchidée, anthurium, géranium…", "thirst": 35, "dry": 20, "wet": 80, "cold": 12},
    "aromatique": {"name": "Aromatique", "icon": "mdi:leaf", "hint": "Basilic, menthe, persil…", "thirst": 40, "dry": 25, "wet": 85, "cold": 10},
}
DEFAULT_PROFILE = "verte"

DEFAULT_SETTINGS: dict[str, Any] = {
    "remind": False,          # one notification a day when a plant needs water
    "remind_time": "18:00",
    "dry_alert": True,        # a notification as soon as a plant is dry (once)
    "sync_warning": False,    # write the « soif » threshold into the sensor's own warning setting
    "rest_hours": 24,         # after a watering, « trop d'eau » waits this long (0: never waits)
}
REST_HOURS_MAX = 72

MAX_PLANTS = 200
NAME_MAX = 40


@dataclass(frozen=True)
class SoilEntity:
    """A soil moisture sensor found in Home Assistant."""

    entity_id: str
    name: str
    device_id: str | None
    area_id: str | None


# ------------------------------------------------------------------ discovery
_SOIL_WORDS = re.compile(r"soil|sol\b|_sol_|substrat|plant", re.IGNORECASE)


def is_soil(domain: str, device_class: str | None, entity_id: str, name: str = "", unit: str | None = None) -> bool:
    """Is this entity a soil moisture sensor?

    A ``sensor`` (never a ``binary_sensor``: water leak detectors also use the
    ``moisture`` class) in %, of class ``moisture``, or named after the soil.
    """
    if domain != "sensor":
        return False
    if unit not in (None, "%"):
        return False
    text = f"{entity_id} {name}"
    if device_class == "moisture":
        return True
    return "moisture" in text.lower() and bool(_SOIL_WORDS.search(text))


# ------------------------------------------------------------------ values
def number(state: Any) -> float | None:
    try:
        value = float(state)
    except (TypeError, ValueError):
        return None
    return None if math.isnan(value) or math.isinf(value) else value


def status_of(moisture: float | None, t: dict[str, float], previous: str | None = None, resting: bool = False) -> str:
    """Status of a plant, with hysteresis from the previous one.

    ``resting``: watered less than ``rest_hours`` ago; too much water is then
    expected and reads as ``watered``.
    """
    if moisture is None:
        return UNKNOWN
    m = moisture
    if m <= t["dry"] or (previous == DRY and m <= t["dry"] + MARGIN):
        return DRY
    if m <= t["thirst"] or (previous in (DRY, THIRST) and m <= t["thirst"] + MARGIN):
        return THIRST
    if m >= t["wet"] or (previous in (WET, WATERED) and m >= t["wet"] - MARGIN):
        return WATERED if resting else WET
    return OK


def resting(last_watered: float | None, now: float, rest_hours: float) -> bool:
    """Is the plant still in its rest after a watering (timestamps in seconds)?"""
    return bool(rest_hours) and last_watered is not None and 0 <= now - last_watered < rest_hours * 3600


def is_cold(temperature: float | None, t: dict[str, float]) -> bool:
    return temperature is not None and temperature < t["cold"]


def advice(status: str, cold: bool = False) -> str:
    """One sentence on what to do."""
    text = {
        DRY: "Terre sèche : à arroser sans attendre.",
        THIRST: "La terre s'assèche : arrosez bientôt.",
        WET: "Trop d'eau : attendez que la terre sèche, videz la soucoupe.",
        WATERED: "Arrosée récemment : la terre est encore gorgée d'eau, c'est normal. Rien à faire.",
        OK: "Humidité idéale.",
        UNKNOWN: "Le capteur ne donne pas de mesure.",
    }[status]
    return f"{text} Elle a un peu froid ici." if cold else text


def watering(readings: Iterable[tuple[float, float]], now: float, last: float | None = None) -> bool:
    """Did the moisture just jump up (a watering)?

    ``readings``: (timestamp, value) pairs, the newest last. A watering is a rise
    of at least ``WATERING_RISE`` points from the lowest value of the last hour,
    and not within ``WATERING_GAP_S`` of the previous one.
    """
    points = [(t, v) for t, v in readings if now - t <= WATERING_WINDOW_S]
    if len(points) < 2:
        return False
    if last is not None and now - last < WATERING_GAP_S:
        return False
    newest = points[-1][1]
    return newest - min(v for _, v in points[:-1]) >= WATERING_RISE


# ------------------------------------------------------------------ validation
def _num(value: Any, key: str) -> float:
    lo, hi, step = RANGES[key]
    v = number(value)
    if v is None:
        raise ValueError(f"{key} : nombre attendu")
    v = round(round(v / step) * step, 2)
    if v < lo or v > hi:
        raise ValueError(f"{key} : entre {lo:g} et {hi:g}")
    return v


def validate_thresholds(values: dict[str, Any], base: dict[str, float]) -> dict[str, float]:
    """Thresholds after ``values`` changes some of ``base``. Raises ValueError."""
    out = {k: float(base[k]) for k in KEYS}
    for key, value in (values or {}).items():
        if key not in KEYS:
            raise ValueError(f"Réglage inconnu : {key}")
        out[key] = _num(value, key)
    if not out["dry"] < out["thirst"]:
        raise ValueError("Le seuil « sec » doit rester sous le seuil « soif »")
    if not out["thirst"] + 5 <= out["wet"]:
        raise ValueError("Le seuil « trop d'eau » doit dépasser « soif » d'au moins 5 points")
    return out


def thresholds_of(profile: dict[str, Any]) -> dict[str, float]:
    return {k: float(profile[k]) for k in KEYS}


def validate_profiles(stored: Any) -> dict[str, dict[str, Any]]:
    """The profiles, each starting from its defaults (bad values dropped)."""
    stored = stored if isinstance(stored, dict) else {}
    out: dict[str, dict[str, Any]] = {}
    for pid, default in DEFAULT_PROFILES.items():
        mine = stored.get(pid) if isinstance(stored.get(pid), dict) else {}
        try:
            t = validate_thresholds({k: mine[k] for k in KEYS if k in mine}, thresholds_of(default))
        except ValueError:
            t = thresholds_of(default)
        name = str(mine.get("name") or "").strip()[:NAME_MAX] or default["name"]
        out[pid] = {**default, **t, "name": name}
    return out


def validate_time(value: Any) -> str:
    text = str(value or "").strip()
    m = re.fullmatch(r"(\d{1,2}):(\d{2})", text)
    if not m or int(m.group(1)) > 23 or int(m.group(2)) > 59:
        raise ValueError("Heure attendue, au format HH:MM")
    return f"{int(m.group(1)):02d}:{m.group(2)}"


def validate_settings(values: dict[str, Any], base: dict[str, Any]) -> dict[str, Any]:
    out = {**DEFAULT_SETTINGS, **(base or {})}
    for key, value in (values or {}).items():
        if key not in DEFAULT_SETTINGS:
            raise ValueError(f"Réglage inconnu : {key}")
        if key == "remind_time":
            out[key] = validate_time(value)
        elif key == "rest_hours":
            v = number(value)
            if v is None or not 0 <= v <= REST_HOURS_MAX:
                raise ValueError(f"Repos après arrosage : entre 0 et {REST_HOURS_MAX} h")
            out[key] = int(round(v))
        else:
            out[key] = bool(value)
    return out


def _coord(value: Any) -> float | None:
    v = number(value)
    if v is None:
        return None
    return round(min(10000.0, max(-10000.0, v)), 1)


def validate_plant(raw: Any, profiles: dict[str, Any], index: int = 0) -> dict[str, Any]:
    """Clean one plant. Raises ValueError."""
    if not isinstance(raw, dict):
        raise ValueError("Plante : objet attendu")
    pid = re.sub(r"[^\w-]", "", str(raw.get("id") or ""))[:40] or f"plante_{index + 1}"
    name = str(raw.get("name") or "").strip()[:NAME_MAX] or "Plante"
    sensor = str(raw.get("sensor") or "").strip() or None
    if sensor and not sensor.startswith("sensor."):
        raise ValueError("Le capteur d'une plante est une entité sensor")
    profile = str(raw.get("profile") or DEFAULT_PROFILE)
    if profile not in profiles:
        profile = DEFAULT_PROFILE
    custom = raw.get("custom")
    custom = validate_thresholds(custom, thresholds_of(profiles[profile])) if isinstance(custom, dict) else None
    x, y = _coord(raw.get("x")), _coord(raw.get("y"))
    floor = str(raw.get("floor") or "").strip()[:40] or None
    if x is None or y is None or floor is None:
        x = y = None
        floor = None
    waterings = [str(w) for w in (raw.get("waterings") or []) if isinstance(w, str)][-WATERING_KEEP:]
    return {"id": pid, "name": name, "sensor": sensor, "profile": profile, "custom": custom,
            "floor": floor, "x": x, "y": y, "waterings": waterings}


def validate_plants(raw: Any, profiles: dict[str, Any]) -> list[dict[str, Any]]:
    """Every plant, ids unique; a broken one is dropped."""
    items = raw if isinstance(raw, list) else []
    out: list[dict[str, Any]] = []
    seen: set[str] = set()
    for i, item in enumerate(items[:MAX_PLANTS]):
        try:
            plant = validate_plant(item, profiles, i)
        except ValueError:
            continue
        base, n = plant["id"], 2
        while plant["id"] in seen:
            plant["id"] = f"{base}_{n}"
            n += 1
        seen.add(plant["id"])
        out.append(plant)
    return out


def new_id(name: str, taken: Iterable[str]) -> str:
    """A readable id for a new plant: its name, then a number when taken."""
    base = re.sub(r"[^a-z0-9]+", "_", name.lower().translate(str.maketrans("àâäéèêëîïôöùûüç", "aaaeeeeiioouuuc"))).strip("_")[:30] or "plante"
    taken = set(taken)
    pid, n = base, 2
    while pid in taken:
        pid = f"{base}_{n}"
        n += 1
    return pid


def thresholds(plant: dict[str, Any], profiles: dict[str, Any]) -> dict[str, float]:
    """The thresholds a plant follows: its own (sur mesure) or its profile's."""
    if plant.get("custom"):
        return dict(plant["custom"])
    return thresholds_of(profiles.get(plant["profile"]) or profiles[DEFAULT_PROFILE])
