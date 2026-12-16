"""Batteries and cells of the house: what needs replacing or recharging.

Pure logic, fed with plain snapshots of the HA registries and states. Avantium
finds on its own every device that reports its battery (``sensor`` with the
``battery`` device class, ``binary_sensor`` "battery low", "battery charging"),
groups the entities of one device, and says, room by room, which device needs
a hand. Nothing is shown while everything is fine: the watch stays silent.

A device is either on **cells** (``pile``: to replace) or on a **battery**
(``batterie``: to recharge), guessed from what it reports and changeable by
hand, or **ignored** (a phone that is recharged every day, for instance).

Battery Notes (``battery_notes`` integration), when present, gives the cell
reference (« 2× AAA ») and the last replacement date.
"""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass
from datetime import datetime
from typing import Any

PILE = "pile"
BATTERIE = "batterie"
IGNORE = "ignore"
KINDS = (PILE, BATTERIE, IGNORE)

OK = "ok"
LOW = "bas"
EMPTY = "vide"
CHARGING = "charge"
UNKNOWN = "inconnu"
ALERTS = (LOW, EMPTY)

DEFAULT_THRESHOLD = 20  # % at or under which a device needs a hand
THRESHOLD_RANGE = (5, 60)
EMPTY_AT = 5  # % at or under which it is about to stop
HYSTERESIS = 3  # an alert ends only above threshold + this (no flicker around it)
REPLACED_JUMP = 30  # a level rising by this much means new cells or a full charge
REF_MAX = 40

# Integrations whose devices are recharged every day: ignored unless chosen.
DAILY_CHARGE_PLATFORMS = frozenset({"mobile_app"})
BATTERY_NOTES = "battery_notes"
RECHARGEABLE_WORDS = ("recharge", "li-ion", "lithium-ion", "lipo", "integr", "intégr", "built")


@dataclass(frozen=True, slots=True)
class BatteryEntity:
    """One entity that says something about a device's battery."""

    entity_id: str
    role: str  # "level", "low", "charging", "type", "replaced"
    state: str | None  # None: no state yet
    device_id: str | None
    area_id: str | None
    device_name: str
    model: str = ""
    platform: str = ""


def role_of(domain: str, device_class: str | None, entity_id: str, platform: str) -> str | None:
    """What a registry entry tells about a battery, or None when nothing."""
    if platform == BATTERY_NOTES:
        if domain == "sensor" and entity_id.endswith("_battery_type"):
            return "type"
        if domain == "sensor" and entity_id.endswith("_battery_last_replaced"):
            return "replaced"
    if domain == "sensor" and device_class == "battery":
        return "level"
    if domain == "binary_sensor" and device_class == "battery":
        return "low"
    if domain == "binary_sensor" and device_class == "battery_charging":
        return "charging"
    return None


def _number(state: str | None) -> float | None:
    try:
        value = float(state)  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return None
    return value if 0 <= value <= 100 else None


def _known(state: str | None) -> bool:
    return state not in (None, "unavailable", "unknown", "")


def guess_kind(platform: str, charging: bool, ref: str) -> tuple[str, str]:
    """Cells, battery or ignored, with the reason shown to the user."""
    if platform in DAILY_CHARGE_PLATFORMS:
        return IGNORE, "Téléphone ou tablette, rechargé chaque jour"
    if charging:
        return BATTERIE, "L'appareil annonce quand il charge"
    low = ref.lower()
    if low and any(word in low for word in RECHARGEABLE_WORDS):
        return BATTERIE, f"Référence « {ref} »"
    return PILE, "Par défaut, pile à remplacer"


def status_of(level: float | None, low: bool | None, charging: bool | None,
              threshold: int, was_alert: bool = False) -> str:
    """ok, bas, vide, charge or inconnu. The level wins over the "low" flag."""
    if charging:
        return CHARGING
    if level is not None:
        if level <= EMPTY_AT:
            return EMPTY
        limit = threshold + (HYSTERESIS if was_alert else 0)
        return LOW if level <= limit else OK
    if low is True:
        return LOW
    if low is False:
        return OK
    return UNKNOWN


def validate_settings(changes: dict[str, Any]) -> dict[str, Any]:
    """Hand settings of one device: kind, cell reference, own threshold."""
    out: dict[str, Any] = {}
    if "kind" in changes:
        kind = changes["kind"]
        if kind is not None and kind not in KINDS:
            raise ValueError("Type : pile, batterie ou ignore")
        out["kind"] = kind
    if "ref" in changes:
        ref = str(changes["ref"] or "").strip()
        if len(ref) > REF_MAX:
            raise ValueError(f"Référence : {REF_MAX} caractères au plus")
        out["ref"] = ref
    if "threshold" in changes:
        out["threshold"] = validate_threshold(changes["threshold"], allow_none=True)
    return out


def validate_threshold(value: Any, allow_none: bool = False) -> int | None:
    if value is None and allow_none:
        return None
    low, high = THRESHOLD_RANGE
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not low <= value <= high:
        raise ValueError(f"Seuil d'alerte : de {low} à {high} %")
    return int(value)


def build(
    entities: Iterable[BatteryEntity],
    settings: dict[str, dict[str, Any]],
    threshold: int,
    alerts: frozenset[str] = frozenset(),
    replaced: dict[str, str] | None = None,
    acked: frozenset[str] = frozenset(),
) -> list[dict[str, Any]]:
    """One item per device that reports its battery, sorted by urgency then name.

    ``alerts``: ids already in alert (hysteresis); ``replaced``: id → ISO date
    recorded by Avantium; ``acked``: ids marked « c'est fait » whose device has
    not reported a new level yet (their bubble stays hidden meanwhile).
    """
    replaced = replaced or {}
    groups: dict[str, list[BatteryEntity]] = {}
    for entity in entities:
        groups.setdefault(entity.device_id or entity.entity_id, []).append(entity)
    items: list[dict[str, Any]] = []
    for item_id, group in groups.items():
        by_role: dict[str, list[BatteryEntity]] = {}
        for entity in group:
            by_role.setdefault(entity.role, []).append(entity)
        if not by_role.get("level") and not by_role.get("low"):
            continue  # Battery Notes alone, or a charging flag alone: nothing to watch
        # The device's own level first; Battery Notes' copy only when it is alone.
        levels = sorted(by_role.get("level", []), key=lambda e: e.platform == BATTERY_NOTES)
        level = next((v for e in levels if (v := _number(e.state)) is not None), None)
        lows = [e for e in by_role.get("low", []) if _known(e.state)]
        low = any(e.state == "on" for e in lows) if lows else None
        chargers = [e for e in by_role.get("charging", []) if _known(e.state)]
        charging = any(e.state == "on" for e in chargers) if chargers else None
        notes_ref = next((e.state for e in by_role.get("type", []) if _known(e.state)), "") or ""
        notes_replaced = next((e.state for e in by_role.get("replaced", []) if _known(e.state)), None)
        own = settings.get(item_id, {})
        ref = own.get("ref") or notes_ref
        main = next((e for e in group if e.role in ("level", "low") and e.platform != BATTERY_NOTES), group[0])
        guessed, reason = guess_kind(main.platform, bool(by_role.get("charging")), ref)
        kind = own.get("kind") or guessed
        item_threshold = own.get("threshold") or threshold
        watched = [e for e in group if e.role in ("level", "low")]
        available = any(_known(e.state) for e in watched)
        status = status_of(level, low, charging, item_threshold, item_id in alerts)
        items.append({
            "id": item_id,
            "device_id": main.device_id,
            "name": main.device_name,
            "model": main.model,
            "area_id": main.area_id,
            "level": None if level is None else round(level),
            "low": low,
            "charging": charging,
            "available": available,
            "status": status,
            "alert": kind != IGNORE and status in ALERTS and item_id not in acked,
            "acked": item_id in acked and status in ALERTS,
            "kind": kind,
            "kind_auto": "kind" not in own or own.get("kind") is None,
            "kind_reason": reason,
            "ref": ref,
            "ref_auto": bool(notes_ref) and not own.get("ref"),
            "threshold": item_threshold,
            "threshold_own": own.get("threshold"),
            "replaced_at": replaced.get(item_id) or notes_replaced,
            "entities": sorted(e.entity_id for e in watched),
        })
    order = {EMPTY: 0, LOW: 1, UNKNOWN: 2, CHARGING: 3, OK: 4}
    return sorted(items, key=lambda i: (not i["alert"], i["kind"] == IGNORE, order[i["status"]], i["name"].lower()))


def summary(items: Iterable[dict[str, Any]]) -> dict[str, Any] | None:
    """The room's bubble: None while nothing needs a hand."""
    alerts = [i for i in items if i["alert"]]
    if not alerts:
        return None
    n = len(alerts)
    piles = sum(i["kind"] == PILE for i in alerts)
    if piles == n:
        text = f"{n} pile{'s' if n > 1 else ''} à changer"
    elif piles == 0:
        text = f"{n} batterie{'s' if n > 1 else ''} à recharger"
    else:
        text = f"{n} piles ou batteries"
    return {
        "count": n,
        "level": EMPTY if any(i["status"] == EMPTY for i in alerts) else LOW,
        "kind": PILE if piles == n else BATTERIE if piles == 0 else "mixte",
        "text": text,
        "names": [i["name"] for i in alerts],
    }


def replacement(previous: float | None, current: float | None) -> bool:
    """New cells or a full charge: the level jumped up."""
    return previous is not None and current is not None and current - previous >= REPLACED_JUMP


def iso(now: datetime) -> str:
    return now.isoformat(timespec="seconds")
