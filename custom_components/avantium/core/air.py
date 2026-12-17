"""Air quality of a room: which sensors, and whether the air is fine.

Pure logic, fed with plain snapshots of the HA registries and states. Avantium
finds on its own the sensors of each room (CO₂, VOC, formaldehyde, fine
particles, humidity, temperature), picks one per measure (a dedicated air
sensor first) and says, measure by measure, whether it is within the house's
recommendations: ``ok`` (green), ``warn`` (orange) or ``alert`` (red).

A bubble on the room shows temperature and humidity while everything is fine, and the
measure that needs attention otherwise. Thresholds come from the general
settings (house values, recommended defaults); each level ends only once the
value is back past its threshold by a small margin, so the bubble does not
flicker around it.
"""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass
from typing import Any

OK = "ok"
WARN = "warn"
ALERT = "alert"
RANK = {OK: 0, WARN: 1, ALERT: 2}

CO2 = "co2"
VOC = "voc"
HCHO = "hcho"
PM25 = "pm25"
HUMIDITY = "humidity"
TEMPERATURE = "temperature"
METRICS = (CO2, VOC, HCHO, PM25, HUMIDITY, TEMPERATURE)
NONE = "none"  # a room's choice: no sensor for this measure

# What each measure is, for the panel. Units are those of the thresholds.
METRIC_INFO: dict[str, dict[str, Any]] = {
    CO2: {"name": "CO₂", "long": "Dioxyde de carbone", "icon": "mdi:molecule-co2", "unit": "ppm"},
    VOC: {"name": "COV", "long": "Composés organiques volatils", "icon": "mdi:chemical-weapon", "unit": "ppb"},
    HCHO: {"name": "Formaldéhyde", "long": "Formaldéhyde", "icon": "mdi:flask-outline", "unit": "µg/m³"},
    PM25: {"name": "PM2,5", "long": "Particules fines", "icon": "mdi:blur", "unit": "µg/m³"},
    HUMIDITY: {"name": "Humidité", "long": "Humidité", "icon": "mdi:water-percent", "unit": "%"},
    TEMPERATURE: {"name": "Température", "long": "Température", "icon": "mdi:thermometer", "unit": "°C"},
}

# Recommended values (house defaults), each one changeable in Général.
#  CO₂: aérer above 1 000 ppm, must ventilate above 1 500 (HCSP / ANSES).
#  COV: Airthings-like scale, under 250 ppb is good, over 2 000 is poor.
#  Formaldéhyde: ANSES long-term guide 30 µg/m³, WHO 30-minute value 100.
#  PM2,5: WHO daily guide 15 µg/m³; 35 is the usual "unhealthy" mark.
#  Humidité: comfortable between 40 and 60 %; mould above 70, dry under 30.
#  Température: 17 °C in a bedroom to 26 °C, ADEME-like comfort.
DEFAULTS: dict[str, float] = {
    "co2_warn": 1000, "co2_alert": 1500,
    "voc_warn": 250, "voc_alert": 2000,
    "hcho_warn": 30, "hcho_alert": 100,
    "pm25_warn": 15, "pm25_alert": 35,
    "humidity_low_alert": 25, "humidity_low_warn": 35,
    "humidity_high_warn": 60, "humidity_high_alert": 70,
    "temperature_low_alert": 15, "temperature_low_warn": 17,
    "temperature_high_warn": 26, "temperature_high_alert": 28,
}
# (min, max, step) of each threshold in the panel.
RANGES: dict[str, tuple[float, float, float]] = {
    "co2": (500, 5000, 50),
    "voc": (50, 5000, 10),
    "hcho": (5, 300, 1),
    "pm25": (5, 150, 1),
    "humidity": (10, 95, 1),
    "temperature": (5, 40, 0.5),
}
# A level ends only once the value is back past its threshold by this much.
MARGINS: dict[str, float] = {CO2: 50, VOC: 10, HCHO: 2, PM25: 2, HUMIDITY: 1.5, TEMPERATURE: 0.3}
# VOC given as an index (Sensirion, 0-500, no unit): fixed scale.
VOC_INDEX = (150, 250)
CLIMATE = "climate"  # temperature and humidity side by side: « 21° 47% »
SHOW_CHOICES = (CLIMATE, HUMIDITY, TEMPERATURE, CO2, NONE)
DEFAULT_SHOW = CLIMATE

# What the bubble says when a measure is out of its recommendations.
ADVICE: dict[tuple[str, str], str] = {
    (CO2, "high"): "Aérez la pièce quelques minutes",
    (VOC, "high"): "Aérez : produits ménagers, peinture, cuisson ou parfums en dégagent",
    (HCHO, "high"): "Aérez : meubles neufs, colles et bougies en dégagent",
    (PM25, "high"): "Particules fines : aérez si l'air dehors est meilleur, ou lancez un purificateur",
    (HUMIDITY, "high"): "Trop humide : aérez, ventilez après la douche ou la cuisine",
    (HUMIDITY, "low"): "Air trop sec : baissez un peu le chauffage ou humidifiez",
    (TEMPERATURE, "high"): "Trop chaud : fermez les volets au soleil, aérez quand il fait plus frais",
    (TEMPERATURE, "low"): "Trop froid pour la pièce",
}
SHORT: dict[tuple[str, str], str] = {
    (CO2, "high"): "Aérer", (VOC, "high"): "COV élevés", (HCHO, "high"): "Formaldéhyde",
    (PM25, "high"): "Particules", (HUMIDITY, "high"): "Trop humide", (HUMIDITY, "low"): "Air sec",
    (TEMPERATURE, "high"): "Trop chaud", (TEMPERATURE, "low"): "Trop froid",
}

HCHO_WORDS = ("formald", "hcho", "ch2o")
# Temperature or humidity of a machine, not of the room (3D printer, chip…).
MACHINE_WORDS = frozenset({"ams", "sechage", "séchage", "drying", "nozzle", "buse", "bed", "plateau",
                           "chamber", "cpu", "soc", "chip", "processor", "processeur", "internal", "interne"})
VOC_CLASSES = ("volatile_organic_compounds", "volatile_organic_compounds_parts")


@dataclass(frozen=True, slots=True)
class AirEntity:
    """One sensor that measures something about the air."""

    entity_id: str
    metric: str
    state: str | None
    unit: str | None
    device_id: str | None
    area_id: str | None
    name: str


def metric_of(domain: str, device_class: str | None, entity_id: str, name: str = "") -> str | None:
    """What a sensor measures, or None when it is not about the air."""
    if domain != "sensor":
        return None
    text = f"{entity_id} {name}".lower()
    if any(word in text for word in HCHO_WORDS):
        return HCHO  # no device class for it in Home Assistant
    if device_class == "carbon_dioxide":
        return CO2
    if device_class in VOC_CLASSES:
        return VOC
    if device_class == "pm25":
        return PM25
    if device_class in ("humidity", "temperature"):
        words = set(text.replace(".", " ").replace("_", " ").replace("-", " ").split())
        if words & MACHINE_WORDS:
            return None
        return HUMIDITY if device_class == "humidity" else TEMPERATURE
    return None


def value_of(metric: str, state: str | None, unit: str | None) -> float | None:
    """The reading in the thresholds' unit, None when there is none."""
    try:
        value = float(state)  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return None
    u = (unit or "").strip().lower().replace("μ", "µ")
    if metric == TEMPERATURE and u in ("°f", "f"):
        return (value - 32) * 5 / 9
    if metric == HCHO:
        if u == "mg/m³" or u == "mg/m3":
            return value * 1000
        if u == "ppm":
            return value * 1230
        if u == "ppb":
            return value * 1.23
    if metric == VOC:
        if u == "ppm":
            return value * 1000
        if u in ("µg/m³", "µg/m3", "ug/m3"):
            return value / 4.5
        if u in ("mg/m³", "mg/m3"):
            return value * 1000 / 4.5
    if metric == PM25 and u in ("mg/m³", "mg/m3"):
        return value * 1000
    return value


def voc_is_index(unit: str | None) -> bool:
    return not (unit or "").strip()


def validate_thresholds(changes: dict[str, Any], current: dict[str, float] | None = None) -> dict[str, float]:
    """House thresholds after ``changes``; raises ValueError when they do not hold."""
    out = dict(current or DEFAULTS)
    for key, value in changes.items():
        if key not in DEFAULTS:
            raise ValueError(f"Seuil inconnu : {key}")
        metric = key.split("_", 1)[0]
        low, high, _step = RANGES[metric]
        if isinstance(value, bool) or not isinstance(value, (int, float)) or not low <= value <= high:
            raise ValueError(f"{METRIC_INFO[metric]['name']} : de {fmt(low)} à {fmt(high)} {METRIC_INFO[metric]['unit']}")
        out[key] = float(value)
    for metric in (CO2, VOC, HCHO, PM25):
        if out[f"{metric}_warn"] > out[f"{metric}_alert"]:
            raise ValueError(f"{METRIC_INFO[metric]['name']} : le seuil orange doit rester sous le rouge")
    for metric in (HUMIDITY, TEMPERATURE):
        la, lw, hw, ha = (out[f"{metric}_{k}"] for k in ("low_alert", "low_warn", "high_warn", "high_alert"))
        if not la <= lw < hw <= ha:
            raise ValueError(f"{METRIC_INFO[metric]['name']} : les seuils doivent se suivre (rouge bas ≤ orange bas < orange haut ≤ rouge haut)")
    return out


def validate_show(value: Any) -> str:
    if value not in SHOW_CHOICES:
        raise ValueError("Valeur affichée : climate, humidity, temperature, co2 ou none")
    return str(value)


def fmt(value: float) -> str:
    return f"{value:g}".replace(".", ",")


def _high(value: float, warn: float, alert: float, margin: float, prev: str) -> str:
    if value >= alert or (prev == ALERT and value > alert - margin):
        return ALERT
    if value >= warn or (prev in (WARN, ALERT) and value > warn - margin):
        return WARN
    return OK


def level_of(metric: str, value: float, thresholds: dict[str, float],
             prev: str = OK, prev_side: str | None = None, index: bool = False) -> tuple[str, str | None]:
    """(level, side) of one reading; side is "high", "low" or None when fine."""
    margin = MARGINS[metric]
    if metric == VOC and index:
        level = _high(value, VOC_INDEX[0], VOC_INDEX[1], 10, prev)
        return level, ("high" if level != OK else None)
    if metric in (CO2, VOC, HCHO, PM25):
        level = _high(value, thresholds[f"{metric}_warn"], thresholds[f"{metric}_alert"], margin, prev)
        return level, ("high" if level != OK else None)
    t = {k: thresholds[f"{metric}_{k}"] for k in ("low_alert", "low_warn", "high_warn", "high_alert")}
    high = _high(value, t["high_warn"], t["high_alert"], margin, prev if prev_side == "high" else OK)
    if high != OK:
        return high, "high"
    low = _high(-value, -t["low_warn"], -t["low_alert"], margin, prev if prev_side == "low" else OK)
    return low, ("low" if low != OK else None)


def pick(candidates: Iterable[AirEntity], area_id: str, chosen: dict[str, str]) -> dict[str, AirEntity]:
    """One sensor per measure for a room.

    ``chosen``: the room's hand choices (metric → entity_id, or "none"). By
    default, a sensor of the room, the device that measures the most things
    about the air first (a dedicated air sensor beats a thermostat's probe).
    """
    all_ = list(candidates)
    by_id = {e.entity_id: e for e in all_}
    per_device: dict[str, int] = {}
    for e in all_:
        if e.device_id:
            per_device[e.device_id] = per_device.get(e.device_id, 0) + 1
    out: dict[str, AirEntity] = {}
    for metric in METRICS:
        own = chosen.get(metric)
        if own == NONE:
            continue
        if own and own in by_id and by_id[own].metric == metric:
            out[metric] = by_id[own]
            continue
        here = [e for e in all_ if e.metric == metric and e.area_id == area_id]
        if here:
            # A sensor that answers first, then the one whose device measures the most.
            out[metric] = min(here, key=lambda e: (value_of(metric, e.state, e.unit) is None,
                                                  -per_device.get(e.device_id or "", 0), e.entity_id))
    return out


def evaluate(sensors: dict[str, AirEntity], thresholds: dict[str, float],
             previous: dict[str, tuple[str, str | None]] | None = None) -> dict[str, dict[str, Any]]:
    """Level of each measure of a room (unreadable sensors are left out of the levels)."""
    previous = previous or {}
    out: dict[str, dict[str, Any]] = {}
    for metric, sensor in sensors.items():
        value = value_of(metric, sensor.state, sensor.unit)
        index = metric == VOC and voc_is_index(sensor.unit)
        if value is None:
            out[metric] = {"level": None, "side": None, "value": None}
            continue
        prev, side = previous.get(metric, (OK, None))
        level, side = level_of(metric, value, thresholds, prev, side, index)
        out[metric] = {"level": level, "side": side, "value": round(value, 1)}
    return out


def summary(levels: dict[str, dict[str, Any]], show: str) -> dict[str, Any] | None:
    """The room's bubble, None when the room has no air sensor at all.

    ``metric`` is the measure the bubble shows: the worst one out of its
    recommendations, otherwise the one chosen in Général (temperature and
    humidity together by default, ``climate``, or the one of the two the room has).
    """
    if not levels:
        return None
    issues = sorted(
        ({"metric": m, "level": l["level"], "side": l["side"],
          "short": SHORT[(m, l["side"])], "advice": ADVICE[(m, l["side"])]}
         for m, l in levels.items() if l["level"] in (WARN, ALERT)),
        key=lambda i: (-RANK[i["level"]], METRICS.index(i["metric"])),
    )
    readable = [m for m in METRICS if m in levels and levels[m]["level"] is not None]
    if issues:
        metric = issues[0]["metric"]
    elif show == NONE:
        metric = None
    elif show == CLIMATE and HUMIDITY in readable and TEMPERATURE in readable:
        metric = CLIMATE
    else:
        metric = show if show in readable else next((m for m in (HUMIDITY, TEMPERATURE) if m in readable), readable[0] if readable else None)
    return {
        "level": issues[0]["level"] if issues else OK,
        "metric": metric,
        "issues": issues,
        "text": " · ".join(i["short"] for i in issues) if issues else "Air sain",
    }
