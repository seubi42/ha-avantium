"""Room discovery: which equipment is where, and what role it plays.

Pure logic, fed with plain snapshots of the HA registries. The convention
(specification §3.1):

* the **area** says *where* an equipment is;
* its **domain** (light, cover, sensor…) says *what it can do*;
* an Avantium **label** says *its role*.

An equipment without a role label is only *suggested*, from its domain,
device class and name, with a confidence and a human readable reason. It is
never controlled until the user validates it.
"""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass, field
from enum import StrEnum
import re
import unicodedata
from typing import Any


class Role(StrEnum):
    CEILING = "ceiling"
    BEDSIDE = "bedside"
    AMBIENT = "ambient"
    DESK = "desk"
    DECORATIVE = "decorative"
    PRESENCE = "presence"
    ILLUMINANCE = "illuminance"
    COVER = "cover"
    SCREEN = "screen"
    COMMAND = "command"
    OPENING = "opening"
    LOCK = "lock"
    LEAK = "leak"


class Kind(StrEnum):
    """Family of a role, used to group equipment in the UI."""

    LIGHT = "light"
    PRESENCE = "presence"
    ILLUMINANCE = "illuminance"
    COVER = "cover"
    SCREEN = "screen"  # mosquito screens: shown and driven by hand, never automated
    COMMAND = "command"
    SECURITY = "security"
    ALERT = "alert"


ROLE_KIND: dict[Role, Kind] = {
    Role.CEILING: Kind.LIGHT,
    Role.BEDSIDE: Kind.LIGHT,
    Role.AMBIENT: Kind.LIGHT,
    Role.DESK: Kind.LIGHT,
    Role.DECORATIVE: Kind.LIGHT,
    Role.PRESENCE: Kind.PRESENCE,
    Role.ILLUMINANCE: Kind.ILLUMINANCE,
    Role.COVER: Kind.COVER,
    Role.SCREEN: Kind.SCREEN,
    Role.COMMAND: Kind.COMMAND,
    Role.OPENING: Kind.SECURITY,
    Role.LOCK: Kind.SECURITY,
    Role.LEAK: Kind.ALERT,
}
# Contacts that say a door or a window is open.
OPENING_CLASSES = ("door", "window", "opening", "garage_door")


class Confidence(StrEnum):
    SURE = "sur"
    CHECK = "a_verifier"
    ASK = "a_preciser"


class Source(StrEnum):
    LABEL = "etiquette"
    SUGGESTION = "proposition"


@dataclass(frozen=True, slots=True)
class LabelSpec:
    """An Avantium label: its key, the ids it is recognised by, how it is created."""

    key: str  # "managed", "bedroom", "excluded" or a Role value
    spec_id: str  # id from the specification, accepted if the user made it by hand
    name: str  # name used when Avantium creates it
    icon: str
    color: str
    description: str

    @property
    def slug(self) -> str:
        return slugify(self.name)

    @property
    def ids(self) -> frozenset[str]:
        return frozenset({self.spec_id, self.slug})


LABELS: tuple[LabelSpec, ...] = (
    LabelSpec("managed", "avantium_managed", "Avantium · Pièce gérée", "mdi:home-lightbulb-outline", "indigo", "Pièce prise en charge par Avantium"),
    LabelSpec("bedroom", "avantium_bedroom", "Avantium · Chambre", "mdi:bed-outline", "indigo", "Pièce avec Sommeil et Réveil"),
    LabelSpec(Role.CEILING, "avantium_light_ceiling", "Avantium · Plafonnier", "mdi:ceiling-light-outline", "amber", "Rôle : plafonnier"),
    LabelSpec(Role.BEDSIDE, "avantium_light_bedside", "Avantium · Chevet", "mdi:lamp-outline", "amber", "Rôle : chevet"),
    LabelSpec(Role.AMBIENT, "avantium_light_ambient", "Avantium · Indirect", "mdi:led-strip-variant", "amber", "Rôle : éclairage indirect, bandeau"),
    LabelSpec(Role.DESK, "avantium_light_desk", "Avantium · Bureau", "mdi:desk-lamp", "amber", "Rôle : lampe de bureau"),
    LabelSpec(Role.DECORATIVE, "avantium_light_decorative", "Avantium · Décoration", "mdi:string-lights", "amber", "Rôle : éclairage décoratif"),
    LabelSpec(Role.PRESENCE, "avantium_presence", "Avantium · Présence", "mdi:motion-sensor", "green", "Rôle : capteur de présence"),
    LabelSpec(Role.ILLUMINANCE, "avantium_illuminance", "Avantium · Luminosité", "mdi:brightness-5", "green", "Rôle : mesure de luminosité (lux)"),
    LabelSpec(Role.COVER, "avantium_cover", "Avantium · Volet", "mdi:window-shutter", "blue", "Rôle : volet roulant"),
    LabelSpec(Role.SCREEN, "avantium_screen", "Avantium · Moustiquaire", "mdi:grid", "blue", "Rôle : moustiquaire, jamais pilotée automatiquement"),
    LabelSpec(Role.COMMAND, "avantium_rotary", "Avantium · Commande", "mdi:knob", "purple", "Rôle : variateur ou bouton physique"),
    LabelSpec(Role.OPENING, "avantium_opening", "Avantium · Ouverture", "mdi:door-sensor", "cyan", "Rôle : capteur d'ouverture de porte ou de fenêtre"),
    LabelSpec(Role.LOCK, "avantium_lock", "Avantium · Serrure", "mdi:lock-outline", "cyan", "Rôle : serrure connectée"),
    LabelSpec(Role.LEAK, "avantium_leak", "Avantium · Fuite d'eau", "mdi:water-alert-outline", "red", "Rôle : détecteur de fuite d'eau"),
    LabelSpec("excluded", "avantium_excluded", "Avantium · Exclu", "mdi:cancel", "grey", "Jamais piloté par Avantium"),
)
LABELS_BY_KEY: dict[str, LabelSpec] = {spec.key: spec for spec in LABELS}
# Generic "light zone" label of the specification: a light with no precise role.
GENERIC_LIGHT_IDS = frozenset({"avantium_light"})


def slugify(text: str) -> str:
    """Same idea as HA's slugify: ascii, lower case, underscores."""
    text = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]+", "_", text.lower()).strip("_")


@dataclass(frozen=True, slots=True)
class AreaInfo:
    id: str
    name: str
    labels: frozenset[str] = frozenset()
    icon: str | None = None  # the area's icon in Home Assistant


@dataclass(frozen=True, slots=True)
class EntityInfo:
    entity_id: str
    registry_id: str
    name: str
    area_id: str | None
    labels: frozenset[str] = frozenset()
    device_class: str | None = None
    platform: str = ""
    available: bool = True
    attributes: dict[str, Any] = field(default_factory=dict)

    @property
    def domain(self) -> str:
        return self.entity_id.split(".", 1)[0]


@dataclass(frozen=True, slots=True)
class Classification:
    role: Role | None
    source: Source | None
    confidence: Confidence
    reason: str
    excluded: bool = False


@dataclass(frozen=True, slots=True)
class Equipment:
    entity: EntityInfo
    classification: Classification
    capabilities: tuple[str, ...]


@dataclass(frozen=True, slots=True)
class Room:
    area: AreaInfo
    managed: bool
    bedroom: bool
    equipment: tuple[Equipment, ...]


# Name keywords, tested on the accent-free lower-case name and entity id.
_LIGHT_KEYWORDS: tuple[tuple[Role, Confidence, tuple[str, ...]], ...] = (
    (Role.BEDSIDE, Confidence.SURE, ("chevet", "bedside", "nightstand")),
    (Role.DESK, Confidence.SURE, ("bureau", "desk")),
    (Role.DECORATIVE, Confidence.SURE, ("deco", "guirlande", "sapin", "decorative")),
    (Role.AMBIENT, Confidence.SURE, ("ruban", "bandeau", "strip", "indirect", "ambiance", "ambient")),
    (Role.CEILING, Confidence.SURE, ("plafonnier", "plafond", "suspension", "ceiling", "spot")),
    (Role.AMBIENT, Confidence.CHECK, ("lampadaire", "floor", "applique", "led")),
)
_COMMAND_KEYWORDS = ("rotary", "encodeur", "variateur", "bouton", "button", "remote", "telecommande", "dimmer")
_LIGHTISH = ("lampe", "lamp", "light", "lumiere", "eclairage")


def _words(entity: EntityInfo) -> str:
    return slugify(f"{entity.name} {entity.entity_id}")


def _has(text: str, keywords: Iterable[str]) -> str | None:
    for keyword in keywords:
        if keyword in text:
            return keyword
    return None


def label_role(labels: frozenset[str]) -> Role | None:
    for spec in LABELS:
        if isinstance(spec.key, Role) and labels & spec.ids:
            return spec.key
    return None


def classify(entity: EntityInfo) -> Classification:
    """Role of an equipment: from its label, else a suggestion."""
    if entity.labels & LABELS_BY_KEY["excluded"].ids:
        return Classification(None, Source.LABEL, Confidence.SURE, "Exclu par étiquette", excluded=True)

    role = label_role(entity.labels)
    if role is not None:
        return Classification(role, Source.LABEL, Confidence.SURE, "Rôle donné par étiquette")

    text = _words(entity)
    domain = entity.domain
    generic_light = bool(entity.labels & GENERIC_LIGHT_IDS)

    if domain == "light" or (domain == "switch" and (generic_light or _has(text, _LIGHTISH))):
        for candidate, confidence, keywords in _LIGHT_KEYWORDS:
            if keyword := _has(text, keywords):
                if domain == "switch":
                    confidence = Confidence.CHECK
                return Classification(
                    candidate, Source.SUGGESTION, confidence, f"Nom contenant « {keyword} »"
                )
        if domain == "switch":
            return Classification(
                Role.AMBIENT, Source.SUGGESTION, Confidence.CHECK,
                "Prise ou interrupteur qui semble commander une lampe",
            )
        return Classification(
            Role.AMBIENT, Source.SUGGESTION, Confidence.CHECK,
            "Lampe de la pièce : rôle non deviné d'après son nom",
        )

    if domain == "switch":
        return Classification(
            None, Source.SUGGESTION, Confidence.ASK,
            "Une prise peut alimenter une lampe ou autre chose : à vous de dire",
        )

    if domain == "binary_sensor":
        if entity.device_class in ("occupancy", "presence"):
            return Classification(
                Role.PRESENCE, Source.SUGGESTION, Confidence.SURE, "Capteur de type occupation"
            )
        if entity.device_class == "motion":
            return Classification(
                Role.PRESENCE, Source.SUGGESTION, Confidence.CHECK,
                "Détecteur de mouvement : il ne voit pas une personne immobile",
            )
        if entity.device_class in OPENING_CLASSES:
            return Classification(
                Role.OPENING, Source.SUGGESTION, Confidence.SURE, "Capteur d'ouverture (porte ou fenêtre)"
            )
        if entity.device_class == "moisture":
            return Classification(
                Role.LEAK, Source.SUGGESTION, Confidence.SURE, "Détecteur de fuite d'eau"
            )
        return Classification(None, None, Confidence.ASK, "Capteur sans rôle Avantium")

    if domain == "lock":
        return Classification(Role.LOCK, Source.SUGGESTION, Confidence.SURE, "Serrure connectée")

    if domain == "sensor" and entity.device_class == "illuminance":
        return Classification(
            Role.ILLUMINANCE, Source.SUGGESTION, Confidence.SURE, "Capteur de luminosité (lux)"
        )

    if domain == "cover":
        if _has(text, ("moustiquaire",)):
            return Classification(Role.SCREEN, Source.SUGGESTION, Confidence.SURE, "Nom contenant « moustiquaire »")
        if entity.device_class in (None, "shutter", "blind", "shade", "curtain", "awning"):
            return Classification(Role.COVER, Source.SUGGESTION, Confidence.SURE, "Volet ou store")
        return Classification(
            None, None, Confidence.ASK, "Porte ou portail : jamais piloté automatiquement"
        )

    if domain in ("event", "sensor") and (keyword := _has(text, _COMMAND_KEYWORDS)):
        return Classification(
            Role.COMMAND, Source.SUGGESTION, Confidence.CHECK, f"Nom contenant « {keyword} »"
        )

    return Classification(None, None, Confidence.ASK, "Pas utile à Avantium")


def capabilities(entity: EntityInfo) -> tuple[str, ...]:
    """What the equipment really announces, in short French phrases."""
    attrs = entity.attributes
    caps: list[str] = []
    if entity.domain == "light":
        modes = set(attrs.get("supported_color_modes") or [])
        if "color_temp" in modes:
            low = attrs.get("min_color_temp_kelvin")
            high = attrs.get("max_color_temp_kelvin")
            caps.append(f"Blanc {low}–{high} K" if low and high else "Blanc réglable")
        if modes & {"hs", "rgb", "rgbw", "rgbww", "xy"}:
            caps.append("Couleur")
        if modes and modes <= {"brightness"}:
            caps.append("Luminosité seule")
        if modes == {"onoff"}:
            caps.append("Marche / arrêt")
        if effects := attrs.get("effect_list"):
            caps.append(f"{len(effects)} effets")
        if modes and "color_temp" not in modes and modes & {"hs", "rgb", "rgbw", "rgbww", "xy"}:
            caps.append("Pas de blanc réglable")
    elif entity.domain == "cover":
        features = attrs.get("supported_features") or 0
        if features & 4:
            caps.append("Position 0–100")
        if features & 8:
            caps.append("Stop")
        if not features & 4:
            caps.append("Ouvrir / fermer seulement")
    elif entity.domain == "switch":
        caps.append("Marche / arrêt")
    return tuple(caps)


def is_ignored(entity: EntityInfo, own_platform: str) -> bool:
    """Avantium's own entities are never candidates (no recursion)."""
    return entity.platform == own_platform


def discover(
    areas: Iterable[AreaInfo],
    entities: Iterable[EntityInfo],
    own_platform: str = "avantium",
) -> list[Room]:
    """Group useful equipment by area and classify it."""
    managed_ids = LABELS_BY_KEY["managed"].ids
    bedroom_ids = LABELS_BY_KEY["bedroom"].ids
    by_area: dict[str, list[Equipment]] = {}
    for entity in entities:
        if entity.area_id is None or is_ignored(entity, own_platform):
            continue
        classification = classify(entity)
        if classification.role is None and not classification.excluded and classification.source is None:
            continue  # not useful to Avantium: not shown at all
        by_area.setdefault(entity.area_id, []).append(
            Equipment(entity, classification, capabilities(entity))
        )
    rooms = [
        Room(
            area=area,
            managed=bool(area.labels & managed_ids),
            bedroom=bool(area.labels & bedroom_ids),
            equipment=tuple(sorted(by_area.get(area.id, []), key=lambda e: e.entity.name.lower())),
        )
        for area in areas
    ]
    return sorted(rooms, key=lambda r: (not r.managed, r.area.name.lower()))


# --------------------------------------------------------------- room checks
class Level(StrEnum):
    BLOCKING = "bloquant"
    WARNING = "conseil"
    OK = "ok"


@dataclass(frozen=True, slots=True)
class Check:
    level: Level
    text: str


def active_equipment(room: Room, kind: Kind | None = None) -> list[Equipment]:
    """Equipment Avantium will use: role given by label, not excluded."""
    return [
        eq for eq in room.equipment
        if eq.classification.source is Source.LABEL
        and eq.classification.role is not None
        and (kind is None or ROLE_KIND[eq.classification.role] is kind)
    ]


def pending_equipment(room: Room) -> list[Equipment]:
    """Equipment found in the room but not confirmed by a label yet."""
    return [
        eq for eq in room.equipment
        if eq.classification.source is not Source.LABEL and not eq.classification.excluded
    ]


def room_checks(room: Room) -> list[Check]:
    """What to fix or know before a room is activated, most serious first."""
    checks: list[Check] = []
    lights = active_equipment(room, Kind.LIGHT)
    presence = active_equipment(room, Kind.PRESENCE)
    if not lights:
        checks.append(Check(Level.BLOCKING, "Aucune lampe confirmée : Avantium n'aurait rien à piloter."))
    if pending := pending_equipment(room):
        n = len(pending)
        checks.append(Check(
            Level.WARNING,
            f"{n} équipement{'s' if n > 1 else ''} trouvé{'s' if n > 1 else ''} sans étiquette : "
            "ajoutez-les ou excluez-les pour lever le doute.",
        ))
    if not presence:
        checks.append(Check(Level.WARNING, "Pas de capteur de présence : l'allumage et l'extinction resteront manuels."))
    elif all(eq.entity.device_class == "motion" for eq in presence):
        checks.append(Check(
            Level.WARNING,
            "Seulement des détecteurs de mouvement : une personne immobile peut être prise pour une absence.",
        ))
    no_white = [eq.entity.name for eq in lights if "Pas de blanc réglable" in eq.capabilities or "Luminosité seule" in eq.capabilities or "Marche / arrêt" in eq.capabilities]
    if no_white:
        checks.append(Check(
            Level.WARNING,
            f"Sans blanc réglable, ne suivront pas la lumière naturelle : {', '.join(no_white)}.",
        ))
    unavailable = [eq.entity.name for eq in active_equipment(room) if not eq.entity.available]
    if unavailable:
        checks.append(Check(Level.WARNING, f"Indisponible en ce moment : {', '.join(unavailable)}."))
    if room.bedroom and not active_equipment(room, Kind.COVER):
        checks.append(Check(Level.WARNING, "Chambre sans volet : le réveil naturel n'utilisera que les lampes."))
    if not checks:
        checks.append(Check(Level.OK, "Tout est en ordre."))
    return checks


def role_map(room: Room) -> dict[str, str]:
    """registry id → role of the equipment Avantium will use (for validation)."""
    return {
        eq.entity.registry_id: str(eq.classification.role)
        for eq in active_equipment(room)
    }
