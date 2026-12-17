"""Rapport de diagnostic: one JSON file that explains the last 48 h.

Built for someone who was not there: settings, every managed room (state,
inputs, lamps against their targets, journal), the trace (commands, lamp
changes and who caused them, errors), and the points worth checking, found
automatically (``findings``). Also served by Home Assistant's own
"Télécharger les diagnostics" (diagnostics.py).
"""

from __future__ import annotations

from collections import Counter, defaultdict
from datetime import datetime, timedelta
from typing import TYPE_CHECKING, Any

from homeassistant.const import __version__ as HA_VERSION
from homeassistant.util import dt as dt_util

from ...const import VERSION
from ...core.discovery import active_equipment

if TYPE_CHECKING:
    from ...runtime import AvantiumRuntime
    from .trace import Trace

GRACE = timedelta(minutes=2)  # a lamp may lag behind its room this long
LEVEL_GAP_PCT = 15
BURST_WINDOW = timedelta(minutes=10)
BURST_COMMANDS = 40  # commands to one lamp within the window
FLAP_SWITCHES = 8  # lamp switched on by Avantium within an hour
EXTERNAL_ON = 3  # lamp switched on from outside Avantium while its room was off

# Store sections that are big or private, left out of the report.
SKIPPED_SECTIONS = {"plan", "backup"}


def _parse(value: Any) -> datetime | None:
    return dt_util.parse_datetime(value) if isinstance(value, str) else None


def _ago(value: Any, now: datetime) -> timedelta | None:
    at = _parse(value)
    return now - at if at else None


def build_report(runtime: AvantiumRuntime, trace: Trace | None, hours: int = 48) -> dict[str, Any]:
    now = dt_util.now()
    rooms_module = runtime.modules.get("rooms")
    rooms: list[dict[str, Any]] = []
    if rooms_module is not None:
        for room in rooms_module.rooms():
            if not room.managed:
                continue
            engine = rooms_module.engines.get(room.area.id)
            item: dict[str, Any] = {
                "area_id": room.area.id,
                "name": room.area.name,
                "bedroom": room.bedroom,
                "validation": _safe(lambda r=room: rooms_module.validation(r)),
                "prefs": _safe(lambda a=room.area.id: rooms_module.prefs(a)),
                "unreachable": _safe(lambda a=room.area.id: rooms_module.unreachable_room(a)) or [],
                "equipment": [
                    {"entity_id": eq.entity.entity_id, "name": eq.entity.name, "role": str(eq.classification.role)}
                    for eq in active_equipment(room)
                ],
            }
            if engine is not None:
                item["engine"] = _safe(engine.diagnostic)
                item["snapshot"] = _safe(engine.snapshot)
            rooms.append(item)
    rooms.sort(key=lambda r: r["name"].lower())
    log = trace.snapshot(timedelta(hours=hours)) if trace else {"commands": [], "lamps": [], "errors": []}
    natural = runtime.modules.get("natural_light")
    report = {
        "rapport": "Avantium · rapport de diagnostic",
        "generated": now.isoformat(),
        "hours": hours,
        "version": VERSION,
        "home_assistant": HA_VERSION,
        "time_zone": str(dt_util.get_default_time_zone()),
        "trace_since": trace.started.isoformat() if trace else None,
        "simulating": _safe(rooms_module.simulating) if rooms_module else False,
        "clock": _safe(lambda: rooms_module.clock().isoformat()) if rooms_module else None,
        "reference_k": getattr(natural, "published_kelvin", None),
        "house": _safe(lambda: runtime.modules["house"].snapshot()) if "house" in runtime.modules else None,
        "settings": {k: v for k, v in runtime.store.sections().items() if k not in SKIPPED_SECTIONS},
        "rooms": rooms,
        "zigbee2mqtt": _safe(runtime.modules["installation"].zigbee2mqtt) if "installation" in runtime.modules else [],
        "trace": log,
    }
    report["findings"] = findings(report, now)
    report["summary"] = {
        "findings": Counter(f["level"] for f in report["findings"]),
        "commands": len(log["commands"]),
        "commands_failed": sum(1 for c in log["commands"] if c.get("error")),
        "lamp_changes": len(log["lamps"]),
        "external_changes": sum(1 for c in log["lamps"] if c.get("who") == "exterieur"),
        "errors": sum(e.get("count", 1) for e in log["errors"]),
    }
    return report


def _safe(fn) -> Any:
    try:
        return fn()
    except Exception as err:  # noqa: BLE001 - a report is best effort
        return {"erreur": f"{type(err).__name__}: {err}"}


def findings(report: dict[str, Any], now: datetime) -> list[dict[str, Any]]:
    """Points worth checking, most serious first: 'bug' (likely), 'attention', 'info'."""
    out: list[dict[str, Any]] = []

    def add(level: str, title: str, detail: str, room: str | None = None, **data: Any) -> None:
        out.append({"level": level, "room": room, "title": title, "detail": detail, **({"data": data} if data else {})})

    trace = report["trace"]
    last_cmd: dict[str, datetime] = {}
    for c in trace["commands"]:
        for eid in str(c.get("entity_id", "")).split(", "):
            at = _parse(c.get("at"))
            if eid and at and (eid not in last_cmd or at > last_cmd[eid]):
                last_cmd[eid] = at

    for room in report["rooms"]:
        name = room["name"]
        eng = room.get("engine")
        snap = room.get("snapshot") or {}
        if room.get("validation") == "a_revalider":
            add("attention", "Pièce à revalider", "Un équipement confirmé a disparu ou changé de rôle.", name)
        if not isinstance(eng, dict) or "erreur" in eng:
            add("bug", "Moteur de la pièce absent ou en erreur", str(eng.get("erreur") if isinstance(eng, dict) else "pas de moteur"), name)
            continue
        on = bool(eng["state"].get("on"))
        trial = snap.get("trial")
        transition = eng.get("transition_progress") is not None
        for lamp in eng.get("lamps", []):
            eid, state = lamp["entity_id"], lamp["state"]
            quiet = now - last_cmd[eid] if eid in last_cmd else None
            changed = None
            if state not in ("unavailable", "unknown", "absent"):
                changed = _lamp_changed(trace, eid)
            settled = (quiet is None or quiet > GRACE) and (changed is None or now - changed > GRACE)
            if not on and not trial and state == "on" and settled:
                add("bug", "Lampe allumée alors que la pièce est éteinte", f"{lamp['name']} ({eid}) est allumée à {lamp.get('brightness_pct')} %.", name, entity_id=eid)
            elif on and state == "off" and (lamp.get("target_pct") or 0) > 0 and settled:
                add("bug", "Lampe éteinte alors que la pièce est allumée", f"{lamp['name']} ({eid}) devrait être à {lamp.get('target_pct')} %.", name, entity_id=eid)
            elif on and state == "on" and not trial and not transition and settled and lamp.get("brightness_pct") is not None and lamp.get("target_pct") is not None \
                    and abs(lamp["brightness_pct"] - lamp["target_pct"]) > LEVEL_GAP_PCT and eng["state"].get("ambiance") in ("naturel", "blanc"):
                add("attention", "Puissance d'une lampe loin de sa cible", f"{lamp['name']} : {lamp['brightness_pct']} % pour une cible de {lamp['target_pct']} %.", name, entity_id=eid)
        for sensor in eng.get("sensors", []):
            if sensor["state"] in ("unavailable", "unknown", "absent"):
                add("attention", "Capteur indisponible", f"{sensor['name']} ({sensor['entity_id']}) : {sensor['state']}.", name, entity_id=sensor["entity_id"])
        for item in room.get("unreachable") or []:
            add("attention", "Appareil injoignable", f"{item.get('name')} ({item.get('entity_id')}) depuis {item.get('since')}.", name)
        if (late := _ago(snap.get("pending_until"), now)) and late > GRACE:
            add("bug", "Minuterie en retard", f"« {snap.get('pending')} » aurait dû se déclencher il y a {int(late.total_seconds() // 60)} min.", name)
        if (late := _ago(snap.get("transition_end"), now)) and late > timedelta(minutes=5):
            add("bug", "Transition bloquée", f"Coucher ou réveil censé finir il y a {int(late.total_seconds() // 60)} min.", name)
        if trial and (late := _ago(trial.get("until"), now)) and late > GRACE:
            add("bug", "Essai d'ambiance qui ne finit pas", f"« {trial.get('name')} » devait finir il y a {int(late.total_seconds() // 60)} min.", name)
        if eng.get("commands_failed"):
            add("attention", "Commandes refusées par Home Assistant", f"{eng['commands_failed']} commande(s) refusée(s) depuis le démarrage.", name)

    # Commands: refused, and bursts on one lamp
    refused = Counter(c.get("entity_id") for c in trace["commands"] if c.get("error"))
    for eid, n in refused.most_common(5):
        sample = next(c["error"] for c in trace["commands"] if c.get("error") and c.get("entity_id") == eid)
        add("attention", "Commande refusée", f"{eid} : {n} refus, dernier : {sample}", None, entity_id=eid)
    per_lamp: dict[str, list[datetime]] = defaultdict(list)
    for c in trace["commands"]:
        at = _parse(c.get("at"))
        if at:
            per_lamp[c.get("entity_id", "")].append(at)
    for eid, times in per_lamp.items():
        times.sort()
        start, worst = 0, 0
        for i, at in enumerate(times):
            while at - times[start] > BURST_WINDOW:
                start += 1
            worst = max(worst, i - start + 1)
        if worst >= BURST_COMMANDS:
            add("attention", "Rafale de commandes", f"{eid} : {worst} commandes en 10 min (Zigbee saturé ?).", None, entity_id=eid)

    # Lamp changes: switched on from outside while the room was off, on/off loops
    rooms_by_id = {r["area_id"]: r for r in report["rooms"]}
    outside = Counter()
    switches: dict[str, list[datetime]] = defaultdict(list)
    for change in trace["lamps"]:
        if change.get("who") == "exterieur" and change.get("to") == "on" and change.get("from") not in ("unavailable", "unknown", None):
            outside[change["entity_id"]] += 1
        if change.get("who") == "avantium" and change.get("to") == "on" and (at := _parse(change.get("at"))):
            switches[change.get("area") or ""].append(at)
    for eid, n in outside.most_common(5):
        if n >= EXTERNAL_ON:
            add("info", "Lampe allumée hors d'Avantium", f"{eid} : {n} fois (autre automatisation, appli du fabricant, interrupteur ?).", None, entity_id=eid)
    for area, times in switches.items():
        times.sort()
        start, worst = 0, 0
        for i, at in enumerate(times):
            while at - times[start] > timedelta(hours=1):
                start += 1
            worst = max(worst, i - start + 1)
        if worst >= FLAP_SWITCHES:
            name = rooms_by_id.get(area, {}).get("name", area)
            add("attention", "Allumages en boucle", f"{worst} allumages en une heure : présence qui clignote ou délai d'absence trop court ?", name)

    # Zigbee2MQTT without availability: an unplugged lamp stays "on" and is never reported
    bridges = report.get("zigbee2mqtt")
    for bridge in bridges if isinstance(bridges, list) else []:
        for option in bridge.get("options", []):
            if option["key"] == "availability" and not option["ok"]:
                add("attention", "Disponibilité Zigbee2MQTT désactivée",
                    f"Sur « {bridge['base']} », une lampe débranchée reste « allumée » dans Home Assistant et n'est jamais signalée. "
                    "À activer dans Avantium › Général › Installation.", None, base=bridge["base"])
        if bridge.get("restart_required"):
            add("info", "Zigbee2MQTT attend un redémarrage", f"« {bridge['base']} » : un réglage changé ne prendra effet qu'après son redémarrage.", None, base=bridge["base"])

    # Errors logged by Avantium or the panel
    for err in trace["errors"][:10]:
        level = "bug" if err.get("level") in ("error", "critical") else "attention"
        count = f" ({err['count']} fois)" if err.get("count", 1) > 1 else ""
        add(level, f"Erreur {'du panneau' if err.get('source') == 'panneau' else 'du serveur'}{count}", err["text"][:300], None, where=err.get("where"), at=err.get("at"))

    order = {"bug": 0, "attention": 1, "info": 2}
    out.sort(key=lambda f: order.get(f["level"], 3))
    return out


def _lamp_changed(trace: dict[str, Any], entity_id: str) -> datetime | None:
    for change in trace["lamps"]:  # newest first
        if change.get("entity_id") == entity_id:
            return _parse(change.get("at"))
    return None
