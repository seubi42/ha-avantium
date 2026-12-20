"""Room light engine: power of each lamp and local colour temperature.

Pure functions (specification §6.2 and §6.3), so they are tested against the
examples of the specification without Home Assistant.

* **Power**: the room dimmer ``v`` (0–100) is shared by every lamp. Each lamp
  has, per profile, a *ratio* (its share of the light) and a *threshold* (the
  dimmer position where it comes in). ``M`` caps the profile (100 % Standard,
  15 % Sommeil by default).
* **Temperature**: around the global natural light reference ``G``, the dimmer
  warms the light below the neutral point and cools it above.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date
from enum import StrEnum
from typing import Any

from .discovery import Role


class Profile(StrEnum):
    STANDARD = "standard"
    SLEEP = "sommeil"


@dataclass(frozen=True, slots=True)
class ZoneSetting:
    ratio: float  # 0–100 %
    threshold: float  # 0–95 %


# Specification §3.3: initial values per role, never overwritten once customised.
ROLE_DEFAULTS: dict[str, dict[Profile, ZoneSetting]] = {
    Role.CEILING: {Profile.STANDARD: ZoneSetting(100, 0), Profile.SLEEP: ZoneSetting(10, 70)},
    Role.BEDSIDE: {Profile.STANDARD: ZoneSetting(50, 0), Profile.SLEEP: ZoneSetting(100, 0)},
    Role.AMBIENT: {Profile.STANDARD: ZoneSetting(25, 0), Profile.SLEEP: ZoneSetting(60, 30)},
    Role.DESK: {Profile.STANDARD: ZoneSetting(80, 0), Profile.SLEEP: ZoneSetting(0, 0)},
    Role.DECORATIVE: {Profile.STANDARD: ZoneSetting(30, 0), Profile.SLEEP: ZoneSetting(20, 50)},
}
FALLBACK = {Profile.STANDARD: ZoneSetting(50, 0), Profile.SLEEP: ZoneSetting(0, 0)}

MAX_THRESHOLD = 95


def zone_power(level: float, zone: ZoneSetting, ceiling: float = 100) -> float:
    """Target power of one lamp, in % (0 = off). Specification §6.3."""
    if level <= 0 or zone.ratio <= 0 or level <= zone.threshold:
        return 0.0
    return ceiling * (zone.ratio / 100) * (level - zone.threshold) / (100 - zone.threshold)


def local_temperature(
    reference: float, level: float, neutral: float = 60, warm: float = 1200, cool: float = 800
) -> int:
    """Colour temperature of the room for dimmer ``level``. Specification §6.2."""
    if level <= neutral:
        value = reference - warm * (1 - level / neutral)
    else:
        value = reference + cool * (level - neutral) / (100 - neutral)
    return int(round(value))


def to_brightness(power: float) -> int:
    """% → HA brightness 0–255. A lamp below 1/255 stays off (§6.3)."""
    return max(0, min(255, round(power * 255 / 100)))


# ------------------------------------------------------------- preferences
@dataclass(frozen=True, slots=True)
class Limit:
    low: float
    high: float
    kind: type = int


PREF_DEFAULTS: dict[str, Any] = {
    "dimmer_temperature": True,
    "neutral_pct": 60,
    "warm_offset_k": 1200,
    "cool_offset_k": 800,
    "standard_power": 65,
    "sleep_power": 25,
    "sleep_ceiling": 15,
    "sleep_kelvin": 2200,
    "sleep_duration_min": 10,
    "wakeup_enabled": False,
    "wakeup_time": "07:00",
    # Wake-up by day: "same" (one time every day), "week" (weekdays + weekend)
    # or "days" (one time per day, "" = no wake-up that day, Monday first).
    "wakeup_schedule": "same",
    "wakeup_weekend_time": "08:30",
    "wakeup_days": ["07:00", "07:00", "07:00", "07:00", "07:00", "08:30", "08:30"],
    "wakeup_duration_min": 20,
    "wakeup_power": 60,
    "presence_delay_s": 0,
    "absence_delay_s": 120,
    # A door contact of the room counts as a presence for door_hold_s after it
    # opens or closes (WC without a window…). Room only, never a house default.
    "door_trigger": False,
    "door_hold_s": 300,
    # Power when presence turns the room on (Standard profile): sources tried
    # in this order, then two curves of [x, %] points.
    "auto_power_order": ["last", "time", "lux", "both"],
    # Keep adjusting the power while the room stays lit (hour freely, brightness only upwards).
    "auto_power_follow": False,
    "auto_power_time_curve": [[0, 30], [420, 50], [600, 80], [1080, 80], [1320, 40]],
    "auto_power_lux_curve": [[0, 100], [50, 70], [200, 25], [500, 10]],
    "lux_threshold": 50,
    "white_kelvin": 3500,
    # White range of the room: every temperature sent to its lamps stays inside
    # (the full scale by default; each lamp then uses its own limits).
    "range_min_k": 1500,
    "range_max_k": 6500,
    "schedule_assist": True,
    "schedule_sleep_profile": True,
    "schedule_absence_factor": 3,
    # Shutters (spec §10).
    "covers_auto": True,
    "covers_open_offset_min": 0,
    "covers_close_offset_min": 0,
    "covers_override_min": 120,
    "covers_close_on_sleep": True,
    "covers_wake_open": True,
    "covers_open_steps": 1,
    "covers_open_duration_min": 10,
    "covers_close_steps": 1,
    "covers_close_duration_min": 10,
    # Display of the room's shutters and screens: the house style (Général ›
    # Apparence), grouped in one card, or one card each. Room only.
    "covers_grouped": "maison",
    # Sections of the room page (Pilotage) and of the detailed room card, in
    # order: shown or not, and foldable (a tap on the title folds it).
    "pilot_sections": [
        {"id": "eclairage", "show": True, "fold": False},
        {"id": "volets", "show": True, "fold": True},
        {"id": "moustiquaires", "show": True, "fold": True},
        {"id": "ambiances", "show": True, "fold": False},
        {"id": "a_venir", "show": True, "fold": True},
    ],
}
COVERS_GROUPED = ("maison", "groupes", "separes")
PILOT_SECTIONS = ("eclairage", "volets", "moustiquaires", "ambiances", "a_venir")


def validate_sections(value: Any) -> list[dict[str, Any]]:
    """Sections in the given order; unknown ids dropped, missing ones added at the end."""
    if not isinstance(value, list):
        raise ValueError("Sections du Pilotage : une liste est attendue")
    defaults = {item["id"]: item for item in PREF_DEFAULTS["pilot_sections"]}
    out: list[dict[str, Any]] = []
    for item in value:
        if not isinstance(item, dict) or item.get("id") not in defaults or any(x["id"] == item["id"] for x in out):
            continue
        base = defaults[item["id"]]
        out.append({"id": item["id"], "show": bool(item.get("show", base["show"])), "fold": bool(item.get("fold", base["fold"]))})
    out += [dict(item) for item in PREF_DEFAULTS["pilot_sections"] if not any(x["id"] == item["id"] for x in out)]
    return out
# Blocks of preferences that a room can take from the house defaults
# ("Maison") or set for itself ("Sur mesure"). Other keys are always the room's.
PREF_GROUPS: dict[str, tuple[str, ...]] = {
    "variateur": ("dimmer_temperature", "neutral_pct", "warm_offset_k", "cool_offset_k"),
    "sommeil": ("sleep_ceiling", "sleep_kelvin", "sleep_duration_min"),
    "reveil": ("wakeup_enabled", "wakeup_time", "wakeup_schedule", "wakeup_weekend_time", "wakeup_days", "wakeup_duration_min", "wakeup_power"),
    "presence": ("presence_delay_s", "absence_delay_s"),
    "allumage": ("lux_threshold", "auto_power_follow", "auto_power_order", "auto_power_time_curve", "auto_power_lux_curve"),
    "volets": (
        "covers_auto", "covers_open_offset_min", "covers_close_offset_min", "covers_override_min",
        "covers_close_on_sleep", "covers_wake_open", "covers_open_steps", "covers_open_duration_min",
        "covers_close_steps", "covers_close_duration_min",
    ),
    "affichage": ("pilot_sections",),
}
GROUP_OF: dict[str, str] = {key: group for group, keys in PREF_GROUPS.items() for key in keys}

PREF_LIMITS: dict[str, Limit] = {
    "neutral_pct": Limit(10, 90),
    "warm_offset_k": Limit(0, 3000),
    "cool_offset_k": Limit(0, 3000),
    "standard_power": Limit(0, 100),
    "sleep_power": Limit(0, 100),
    "sleep_ceiling": Limit(1, 100),
    "sleep_kelvin": Limit(1500, 6500),
    "sleep_duration_min": Limit(1, 60),
    "wakeup_duration_min": Limit(1, 120),
    "wakeup_power": Limit(1, 100),
    "presence_delay_s": Limit(0, 60),
    "absence_delay_s": Limit(0, 3600),
    "door_hold_s": Limit(30, 3600),
    "lux_threshold": Limit(0, 10000),
    "white_kelvin": Limit(1500, 6500),
    "range_min_k": Limit(1500, 6500),
    "range_max_k": Limit(1500, 6500),
    "schedule_absence_factor": Limit(1, 10),
    "covers_open_offset_min": Limit(-120, 120),
    "covers_close_offset_min": Limit(-120, 120),
    "covers_override_min": Limit(1, 1440),
    "covers_open_steps": Limit(1, 10),
    "covers_open_duration_min": Limit(1, 120),
    "covers_close_steps": Limit(1, 10),
    "covers_close_duration_min": Limit(1, 120),
}


AUTO_POWER_SOURCES = ("last", "time", "lux", "both")
# The brightness share only rises during a lit period, by at least this many points
# (the sensor also sees the lamps: going down would make the light oscillate).
LUX_RISE_MARGIN = 5
# Curve keys → highest x: minutes of the day, or lux.
CURVES: dict[str, int] = {"auto_power_time_curve": 1440, "auto_power_lux_curve": 1000}
CURVE_POINTS = (2, 12)


def validate_curve(value: Any, x_max: int) -> list[list[int]]:
    """2 to 12 points [x, %], x in 0..x_max (distinct, sorted), % in 1..100."""
    if not isinstance(value, list) or not CURVE_POINTS[0] <= len(value) <= CURVE_POINTS[1]:
        raise ValueError(f"Une courbe a de {CURVE_POINTS[0]} à {CURVE_POINTS[1]} points")
    points = []
    for point in value:
        if not isinstance(point, (list, tuple)) or len(point) != 2 or any(isinstance(v, bool) or not isinstance(v, (int, float)) for v in point):
            raise ValueError("Point de courbe invalide")
        x, pct = int(round(point[0])), int(round(point[1]))
        if not 0 <= x <= x_max or not 1 <= pct <= 100:
            raise ValueError("Point de courbe hors limites")
        points.append([x, pct])
    points.sort()
    if len({x for x, _ in points}) != len(points):
        raise ValueError("Deux points de la courbe sont au même endroit")
    return points


def curve_value(points: list[list[int]], x: float, *, wrap: int | None = None) -> float:
    """Straight lines between the points; flat beyond the ends, or around the
    clock when ``wrap`` (minutes in a day) is given."""
    pts = sorted(points)
    if wrap:
        pts = [[pts[-1][0] - wrap, pts[-1][1]], *pts, [pts[0][0] + wrap, pts[0][1]]]
    if x <= pts[0][0]:
        return pts[0][1]
    for (x0, y0), (x1, y1) in zip(pts, pts[1:]):
        if x <= x1:
            return y0 + (y1 - y0) * (x - x0) / (x1 - x0) if x1 != x0 else y1
    return pts[-1][1]


def auto_power(prefs: dict[str, Any], minute: float | None, lux: float | None) -> tuple[int | None, str]:
    """Power for an automatic switch-on and the source used.

    Sources are tried in ``auto_power_order``: ``lux`` needs a reading,
    ``time`` the clock, ``both`` both of them (hour × share given by the
    brightness), ``last`` always answers (None = keep the dimmer value).
    """
    for source in normal_order(prefs.get("auto_power_order")):
        power, _part = source_power(prefs, source, minute, lux, None)
        if source == "last" or power is not None:
            return power, source
    return None, "last"


def normal_order(order: Any) -> list[str]:
    """Saved order completed with the sources added since (at the end)."""
    known = [s for s in (order or []) if s in AUTO_POWER_SOURCES]
    return known + [s for s in AUTO_POWER_SOURCES if s not in known]


def source_power(
    prefs: dict[str, Any], source: str, minute: float | None, lux: float | None, lux_part: float | None
) -> tuple[int | None, float | None]:
    """Power given by one source and the brightness share it used.

    ``lux_part`` is the share already reached during this lit period: the
    new share only replaces it when higher by ``LUX_RISE_MARGIN`` or more.
    """
    if source == "last":
        return None, None
    if source == "time":
        if minute is None:
            return None, None
        return round(curve_value(prefs["auto_power_time_curve"], minute % 1440, wrap=1440)), None
    if lux is None or (source == "both" and minute is None):
        return None, None
    part = curve_value(prefs["auto_power_lux_curve"], lux)
    if lux_part is not None and part < lux_part + LUX_RISE_MARGIN:
        part = lux_part
    if source == "lux":
        return round(part), part
    hour = curve_value(prefs["auto_power_time_curve"], minute % 1440, wrap=1440)
    return max(1, round(hour * part / 100)), part


WAKEUP_SCHEDULES = ("same", "week", "days")


def _hhmm(value: Any) -> str:
    try:
        hours, minutes = (int(x) for x in str(value).split(":"))
    except ValueError as err:
        raise ValueError("Heure de réveil invalide (HH:MM)") from err
    if not (0 <= hours < 24 and 0 <= minutes < 60):
        raise ValueError("Heure de réveil invalide (HH:MM)")
    return f"{hours:02d}:{minutes:02d}"


def wake_time_on(prefs: dict[str, Any], day: date) -> str | None:
    """Wake-up time of a day (the day the wake-up ends), None: no wake-up that day."""
    mode = prefs.get("wakeup_schedule", "same")
    if mode == "week":
        return prefs["wakeup_time"] if day.weekday() < 5 else prefs.get("wakeup_weekend_time") or prefs["wakeup_time"]
    if mode == "days":
        days = prefs.get("wakeup_days") or []
        return (days[day.weekday()] or None) if len(days) == 7 else prefs["wakeup_time"]
    return prefs["wakeup_time"]


def validate_prefs(current: dict[str, Any], changes: dict[str, Any]) -> dict[str, Any]:
    """Return ``current`` with ``changes`` applied, or raise ValueError."""
    result = {**PREF_DEFAULTS, **current}
    for key, value in changes.items():
        if key not in PREF_DEFAULTS:
            raise ValueError(f"Réglage inconnu : {key}")
        default = PREF_DEFAULTS[key]
        if isinstance(default, bool):
            if not isinstance(value, bool):
                raise ValueError(f"{key} doit être vrai ou faux")
        elif key == "auto_power_order":
            if not isinstance(value, list) or len(set(value)) != len(value) or not set(value) <= set(AUTO_POWER_SOURCES):
                raise ValueError("Ordre des priorités invalide")
            value = normal_order(value)
        elif key in CURVES:
            value = validate_curve(value, CURVES[key])
        elif key in ("wakeup_time", "wakeup_weekend_time"):
            value = _hhmm(value)
        elif key == "wakeup_schedule":
            if value not in WAKEUP_SCHEDULES:
                raise ValueError("Réveil : same, week ou days")
        elif key == "pilot_sections":
            value = validate_sections(value)
        elif key == "covers_grouped":
            if value not in COVERS_GROUPED:
                raise ValueError("Affichage des volets : maison, groupes ou separes")
        elif key == "wakeup_days":
            if not isinstance(value, list) or len(value) != 7:
                raise ValueError("Réveil : une heure par jour, du lundi au dimanche")
            value = [_hhmm(v) if v else "" for v in value]
        else:
            limit = PREF_LIMITS[key]
            if isinstance(value, bool) or not isinstance(value, (int, float)):
                raise ValueError(f"{key} doit être un nombre")
            if not limit.low <= value <= limit.high:
                raise ValueError(f"{key} doit être entre {limit.low:g} et {limit.high:g}")
            value = int(round(value))
        result[key] = value
    if result["range_min_k"] > result["range_max_k"]:
        raise ValueError("Le minimum de la plage de blanc dépasse son maximum")
    return result


KELVIN_SCALE = (1500, 6500)


def lamp_ranges(attrs_list: list[dict[str, Any]]) -> list[tuple[int, int]]:
    """White range of each lamp that has one (min, max in K)."""
    ranges = []
    for attrs in attrs_list:
        if "color_temp" not in (attrs.get("supported_color_modes") or []):
            continue
        low, high = attrs.get("min_color_temp_kelvin"), attrs.get("max_color_temp_kelvin")
        if low and high:
            ranges.append((int(low), int(high)))
    return ranges


def common_range(ranges: list[tuple[int, int]]) -> tuple[int, int] | None:
    """The temperatures every lamp can show, clipped to the scale; None if they do not overlap."""
    if not ranges:
        return None
    low = max(KELVIN_SCALE[0], max(r[0] for r in ranges))
    high = min(KELVIN_SCALE[1], min(r[1] for r in ranges))
    return (low, high) if low <= high else None


def clamp_kelvin(kelvin: int, prefs: dict[str, Any]) -> int:
    """A temperature brought inside the room's white range."""
    return max(prefs["range_min_k"], min(prefs["range_max_k"], int(kelvin)))


def zone_setting(role: str | None, stored: dict[str, Any] | None, profile: Profile) -> ZoneSetting:
    """Stored (customised) value, else the role default."""
    if stored and profile in stored:
        ratio, threshold = stored[profile]
        return ZoneSetting(ratio, threshold)
    return ROLE_DEFAULTS.get(role or "", FALLBACK)[profile]


def validate_zone(ratio: Any, threshold: Any) -> ZoneSetting:
    for name, value, high in (("Ratio", ratio, 100), ("Seuil", threshold, MAX_THRESHOLD)):
        if isinstance(value, bool) or not isinstance(value, (int, float)) or not 0 <= value <= high:
            raise ValueError(f"{name} doit être entre 0 et {high} %")
    return ZoneSetting(int(round(ratio)), int(round(threshold)))
