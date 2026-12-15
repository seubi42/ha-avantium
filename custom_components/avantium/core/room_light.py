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
    "wakeup_duration_min": 20,
    "wakeup_power": 60,
    "presence_delay_s": 0,
    "absence_delay_s": 120,
    # Power when presence turns the room on (Standard profile).
    "auto_power_mode": "last",
    "auto_power_day": 80,
    "auto_power_night": 35,
    "auto_power_min": 20,
    "auto_power_max": 100,
    "auto_power_lux_bright": 200,
    "lux_threshold": 50,
    "white_kelvin": 3500,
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
}
# Blocks of preferences that a room can take from the house defaults
# ("Maison") or set for itself ("Sur mesure"). Other keys are always the room's.
PREF_GROUPS: dict[str, tuple[str, ...]] = {
    "variateur": ("dimmer_temperature", "neutral_pct", "warm_offset_k", "cool_offset_k"),
    "sommeil": ("sleep_ceiling", "sleep_kelvin", "sleep_duration_min"),
    "reveil": ("wakeup_enabled", "wakeup_time", "wakeup_duration_min", "wakeup_power"),
    "presence": ("lux_threshold", "presence_delay_s", "absence_delay_s"),
    "allumage": ("auto_power_mode", "auto_power_day", "auto_power_night", "auto_power_min", "auto_power_max", "auto_power_lux_bright"),
    "volets": (
        "covers_auto", "covers_open_offset_min", "covers_close_offset_min", "covers_override_min",
        "covers_close_on_sleep", "covers_wake_open", "covers_open_steps", "covers_open_duration_min",
        "covers_close_steps", "covers_close_duration_min",
    ),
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
    "lux_threshold": Limit(0, 10000),
    "auto_power_day": Limit(1, 100),
    "auto_power_night": Limit(1, 100),
    "auto_power_min": Limit(1, 100),
    "auto_power_max": Limit(1, 100),
    "auto_power_lux_bright": Limit(10, 2000),
    "white_kelvin": Limit(1500, 6500),
    "schedule_absence_factor": Limit(1, 10),
    "covers_open_offset_min": Limit(-120, 120),
    "covers_close_offset_min": Limit(-120, 120),
    "covers_override_min": Limit(1, 1440),
    "covers_open_steps": Limit(1, 10),
    "covers_open_duration_min": Limit(1, 120),
    "covers_close_steps": Limit(1, 10),
    "covers_close_duration_min": Limit(1, 120),
}


AUTO_POWER_MODES = ("last", "time", "lux")
# Sun elevation (degrees) over which "Selon l'heure" goes from night to day power.
TWILIGHT_LOW, TWILIGHT_HIGH = -6.0, 6.0


def auto_power(prefs: dict[str, Any], elevation: float | None, lux: float | None) -> int | None:
    """Power for an automatic switch-on, or None to keep the last dimmer value.

    * ``time``: night power below civil twilight, day power above the sun's
      +6°, a smooth blend in between (follows sunrise and sunset).
    * ``lux``: the darker the room, the stronger (``min`` at the "bright"
      lux value and above, ``max`` in the dark); without a reading, ``time``.
    """
    mode = prefs.get("auto_power_mode", "last")
    if mode == "lux" and lux is not None:
        bright = max(1.0, float(prefs["auto_power_lux_bright"]))
        share = min(1.0, max(0.0, lux / bright))
        low, high = prefs["auto_power_min"], prefs["auto_power_max"]
        return round(high - (high - low) * share)
    if mode in ("time", "lux") and elevation is not None:
        share = min(1.0, max(0.0, (elevation - TWILIGHT_LOW) / (TWILIGHT_HIGH - TWILIGHT_LOW)))
        night, day = prefs["auto_power_night"], prefs["auto_power_day"]
        return round(night + (day - night) * share)
    return None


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
        elif key == "auto_power_mode":
            if value not in AUTO_POWER_MODES:
                raise ValueError("Mode d'allumage inconnu")
        elif key == "wakeup_time":
            try:
                hours, minutes = (int(x) for x in str(value).split(":"))
            except ValueError as err:
                raise ValueError("Heure de réveil invalide (HH:MM)") from err
            if not (0 <= hours < 24 and 0 <= minutes < 60):
                raise ValueError("Heure de réveil invalide (HH:MM)")
            value = f"{hours:02d}:{minutes:02d}"
        else:
            limit = PREF_LIMITS[key]
            if isinstance(value, bool) or not isinstance(value, (int, float)):
                raise ValueError(f"{key} doit être un nombre")
            if not limit.low <= value <= limit.high:
                raise ValueError(f"{key} doit être entre {limit.low:g} et {limit.high:g}")
            value = int(round(value))
        result[key] = value
    return result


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
