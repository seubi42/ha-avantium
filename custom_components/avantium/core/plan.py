"""House plan: walls, rooms and openings drawn in the Avantium panel.

Pure validation, no Home Assistant import. Coordinates are plan units (the
editor's grid), the origin top-left. A room is a polygon linked to a Home
Assistant area; an opening (window or door) sits on a wall and may point to a
cover or a contact sensor, shown as a passive indicator on the plan.
"""

from __future__ import annotations

import math
from typing import Any

MAX_SIZE = 10000
MAX_ITEMS = 1000
OPENING_TYPES = ("window", "door")
DOOR_KINDS = ("swing", "sliding", "open")  # battante, coulissante, simple passage

MAX_FLOORS = 20

EMPTY_FLOOR: dict[str, Any] = {"id": "floor_1", "name": "Rez-de-chaussée", "width": 1000, "height": 1000, "grid": 20, "walls": [], "rooms": [], "openings": [], "lights": []}
EMPTY_PLAN: dict[str, Any] = {"floors": [EMPTY_FLOOR]}


def _num(value: Any, low: float, high: float, name: str) -> float:
    try:
        number = float(value)
    except (TypeError, ValueError) as err:
        raise ValueError(f"{name} : nombre attendu") from err
    if math.isnan(number) or math.isinf(number):
        raise ValueError(f"{name} : nombre attendu")
    return round(min(high, max(low, number)), 2)


def _text(value: Any, limit: int = 80) -> str:
    return str(value or "").strip()[:limit]


def _id(value: Any, prefix: str, index: int) -> str:
    text = _text(value, 40)
    return text or f"{prefix}_{index}"


def _items(plan: dict[str, Any], key: str) -> list[Any]:
    items = plan.get(key) or []
    if not isinstance(items, list):
        raise ValueError(f"{key} : liste attendue")
    if len(items) > MAX_ITEMS:
        raise ValueError(f"{key} : {MAX_ITEMS} éléments au plus")
    return items


def validate_plan(plan: Any) -> dict[str, Any]:
    """Clean a plan (one or more floors) sent by the editor or pasted.

    A single floor without ``floors`` (first format) is accepted as one floor.
    Raises ValueError.
    """
    if not isinstance(plan, dict):
        raise ValueError("Plan : objet attendu")
    floors = plan.get("floors")
    if floors is None:
        floors = [plan]
    if not isinstance(floors, list) or not floors:
        raise ValueError("Plan : au moins un étage")
    if len(floors) > MAX_FLOORS:
        raise ValueError(f"Plan : {MAX_FLOORS} étages au plus")
    out, seen = [], set()
    for i, floor in enumerate(floors):
        clean = validate_floor(floor, i)
        while clean["id"] in seen:
            clean["id"] += "_2"
        seen.add(clean["id"])
        out.append(clean)
    return {"floors": out}


def validate_floor(plan: Any, index: int = 0) -> dict[str, Any]:
    """Clean one floor: size, grid, walls, rooms, openings."""
    if not isinstance(plan, dict):
        raise ValueError("Étage : objet attendu")
    width = _num(plan.get("width", 1000), 100, MAX_SIZE, "Largeur")
    height = _num(plan.get("height", 1000), 100, MAX_SIZE, "Hauteur")
    grid = _num(plan.get("grid", 20), 1, 200, "Grille")

    def x(v: Any) -> float:
        return _num(v, -width, 2 * width, "x")

    def y(v: Any) -> float:
        return _num(v, -height, 2 * height, "y")

    walls = []
    for i, w in enumerate(_items(plan, "walls")):
        if not isinstance(w, dict):
            raise ValueError("Mur : objet attendu")
        wall = {"id": _id(w.get("id"), "wall", i), "x1": x(w.get("x1")), "y1": y(w.get("y1")), "x2": x(w.get("x2")), "y2": y(w.get("y2"))}
        if (wall["x1"], wall["y1"]) != (wall["x2"], wall["y2"]):
            walls.append(wall)

    rooms = []
    for i, r in enumerate(_items(plan, "rooms")):
        if not isinstance(r, dict):
            raise ValueError("Pièce : objet attendu")
        points = []
        for p in r.get("points") or []:
            if isinstance(p, dict):
                p = (p.get("x"), p.get("y"))
            if not isinstance(p, (list, tuple)) or len(p) != 2:
                raise ValueError("Pièce : points [x, y] attendus")
            points.append([x(p[0]), y(p[1])])
        if len(points) < 3:
            raise ValueError("Pièce : 3 points au moins")
        room = {"id": _id(r.get("id"), "room", i), "area_id": _text(r.get("area_id") or r.get("area"), 80), "points": points}
        if r.get("name"):
            room["name"] = _text(r["name"])
        rooms.append(room)

    openings = []
    for i, o in enumerate(_items(plan, "openings")):
        if not isinstance(o, dict):
            raise ValueError("Ouverture : objet attendu")
        kind = o.get("type", "window")
        if kind not in OPENING_TYPES:
            raise ValueError(f"Ouverture : type inconnu « {kind} »")
        opening = {
            "id": _id(o.get("id"), kind, i),
            "type": kind,
            "x": x(o.get("x")),
            "y": y(o.get("y")),
            "length": _num(o.get("length", 80), 5, max(width, height), "Longueur"),
            "angle": _num(o.get("angle", 0), -360, 360, "Angle"),
        }
        entity = _text(o.get("entity"), 255)
        if entity:
            if "." not in entity:
                raise ValueError(f"Ouverture : entité invalide « {entity} »")
            opening["entity"] = entity
        sensor = _text(o.get("sensor"), 255)
        if sensor and kind == "window":
            if not sensor.startswith("binary_sensor."):
                raise ValueError(f"Fenêtre : capteur binary_sensor attendu, pas « {sensor} »")
            opening["sensor"] = sensor
        if kind == "door":
            door = o.get("door", "swing") or "swing"
            if door not in DOOR_KINDS:
                raise ValueError(f"Porte : type inconnu « {door} »")
            if door != "swing":
                opening["door"] = door
        if o.get("flip"):
            opening["flip"] = True
        if o.get("label_flip"):
            opening["label_flip"] = True
        gap = _num(o.get("label_gap", 0), -40, 100, "Distance du pourcentage")
        if gap:
            opening["label_gap"] = gap
        openings.append(opening)

    lights = []
    for i, lamp in enumerate(_items(plan, "lights")):
        if not isinstance(lamp, dict):
            raise ValueError("Lampe : objet attendu")
        item = {"id": _id(lamp.get("id"), "light", i), "x": x(lamp.get("x")), "y": y(lamp.get("y"))}
        entity = _text(lamp.get("entity"), 255)
        if entity:
            if not entity.startswith("light."):
                raise ValueError(f"Lampe : entité light attendue, pas « {entity} »")
            item["entity"] = entity
        lights.append(item)

    return {
        "id": _id(plan.get("id"), "floor", index + 1),
        "name": _text(plan.get("name"), 40) or ("Rez-de-chaussée" if index == 0 else f"Étage {index}"),
        "width": width, "height": height, "grid": grid, "walls": walls, "rooms": rooms, "openings": openings,
        "lights": lights,
    }
