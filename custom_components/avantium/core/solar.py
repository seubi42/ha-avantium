"""Sun position model, wrapping astral (already a Home Assistant dependency)."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime, tzinfo
from typing import Protocol

from astral import Observer
from astral import sun as astral_sun


class SolarModel(Protocol):
    """What the circadian engine needs to know about the sun."""

    def elevation(self, moment: datetime) -> float:
        """Sun elevation in degrees at an aware datetime."""

    def noon(self, day: date, tz: tzinfo) -> datetime:
        """Solar noon of a local date."""


@dataclass(frozen=True, slots=True)
class AstralSolarModel:
    """Real sun, computed from the location configured in Home Assistant."""

    latitude: float
    longitude: float
    altitude: float = 0.0

    @property
    def _observer(self) -> Observer:
        return Observer(self.latitude, self.longitude, self.altitude)

    def elevation(self, moment: datetime) -> float:
        return float(astral_sun.elevation(self._observer, moment))

    def noon(self, day: date, tz: tzinfo) -> datetime:
        return astral_sun.noon(self._observer, day, tzinfo=tz)

    def events(self, day: date, tz: tzinfo) -> dict[str, datetime | None]:
        """Dawn, sunrise, noon, sunset, dusk of a local date (None if absent)."""
        result: dict[str, datetime | None] = {}
        for name, func in (
            ("dawn", astral_sun.dawn),
            ("sunrise", astral_sun.sunrise),
            ("noon", astral_sun.noon),
            ("sunset", astral_sun.sunset),
            ("dusk", astral_sun.dusk),
        ):
            try:
                result[name] = func(self._observer, day, tzinfo=tz)
            except ValueError:  # polar day or night: the event never happens
                result[name] = None
        return result
