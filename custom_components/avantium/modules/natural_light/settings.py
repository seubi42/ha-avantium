"""Settings of the natural light module, with their bounds and validation."""

from __future__ import annotations

from dataclasses import asdict, dataclass, fields, replace
from enum import StrEnum
from typing import Any

from ...core.circadian import CircadianParams, CurveShape


class Mode(StrEnum):
    """Automatic (follows the sun) or manual (fixed temperature)."""

    AUTO = "auto"
    MANUAL = "manuel"


@dataclass(frozen=True, slots=True)
class Limit:
    """Bounds of a numeric setting, shared by the entities and the panel."""

    minimum: float
    maximum: float
    step: float
    unit: str


LIMITS: dict[str, Limit] = {
    "manual_kelvin": Limit(1500, 6500, 50, "K"),
    "min_kelvin": Limit(1500, 4000, 50, "K"),
    "max_kelvin": Limit(3000, 6500, 50, "K"),
    "interval_s": Limit(30, 3600, 30, "s"),
    "min_variation_k": Limit(10, 500, 10, "K"),
    "morning_offset_min": Limit(-120, 120, 5, "min"),
    "evening_offset_min": Limit(-120, 120, 5, "min"),
}


@dataclass(frozen=True, slots=True)
class NaturalLightSettings:
    """What the user can tune. Defaults follow the specification (§4.1)."""

    mode: Mode = Mode.AUTO
    manual_kelvin: int = 4000
    min_kelvin: int = 2200
    max_kelvin: int = 5500
    interval_s: int = 300
    min_variation_k: int = 50
    morning_offset_min: int = 0
    evening_offset_min: int = 0
    shape: CurveShape = CurveShape.BALANCED

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> NaturalLightSettings:
        """Build from stored data; unknown or invalid values fall back to defaults."""
        data = dict(data)
        if "enabled" in data:  # version 0.1.0 stored a boolean
            data["mode"] = Mode.AUTO if data.pop("enabled") else Mode.MANUAL
        try:
            return cls().with_changes(data)
        except ValueError:
            return cls()

    def to_dict(self) -> dict[str, Any]:
        data = asdict(self)
        data["shape"] = str(self.shape)
        data["mode"] = str(self.mode)
        return data

    def with_changes(self, changes: dict[str, Any]) -> NaturalLightSettings:
        """Return a validated copy. Raises ValueError with a readable message."""
        known = {f.name for f in fields(self)}
        clean: dict[str, Any] = {}
        for key, value in changes.items():
            if key not in known:
                raise ValueError(f"Réglage inconnu : {key}")
            if key == "mode":
                try:
                    clean[key] = Mode(value)
                except ValueError as err:
                    raise ValueError(f"Mode inconnu : {value}") from err
            elif key == "shape":
                try:
                    clean[key] = CurveShape(value)
                except ValueError as err:
                    raise ValueError(f"Forme de courbe inconnue : {value}") from err
            else:
                limit = LIMITS[key]
                number = int(round(float(value)))
                if not limit.minimum <= number <= limit.maximum:
                    raise ValueError(
                        f"{key} doit être entre {limit.minimum:g} et {limit.maximum:g} {limit.unit}"
                    )
                clean[key] = number
        result = replace(self, **clean)
        if result.max_kelvin - result.min_kelvin < 500:
            raise ValueError(
                "La température maximale doit dépasser la minimale d'au moins 500 K"
            )
        return result

    def to_params(self) -> CircadianParams:
        return CircadianParams(
            min_kelvin=self.min_kelvin,
            max_kelvin=self.max_kelvin,
            morning_offset_min=self.morning_offset_min,
            evening_offset_min=self.evening_offset_min,
            shape=self.shape,
        )
