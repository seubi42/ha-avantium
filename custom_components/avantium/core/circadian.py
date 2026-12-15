"""Circadian colour temperature curve ("Lumière naturelle").

Principle
---------
The reference temperature follows the **elevation of the sun**, normalised by
the highest elevation of the day:

* below the twilight elevation (civil twilight, -6 deg by default) it is night:
  the reference stays at the warm minimum;
* between twilight and solar noon, progress ``x`` goes from 0 to 1, is eased
  in (``x² (2 - x)``: no corner when leaving the night) and the temperature
  rises from the minimum to the maximum along ``eased(x) ** gamma``;
* the afternoon is the mirror image, driven by the real sun.

Because the curve is normalised by the day's own noon elevation, it reaches the
maximum every day at solar noon, winter and summer alike, and moves smoothly
from one day to the next: no jump at midnight or between seasons.

Two offsets shift the morning rise and the evening fall in time (positive =
later). They are blended linearly around noon so the curve never jumps.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime, time, timedelta, tzinfo
from enum import StrEnum

from .solar import SolarModel

# Width of the window, around solar noon, where the morning offset fades into
# the evening offset.
OFFSET_BLEND = timedelta(minutes=60)
# Elevation band above twilight that is still called dawn / dusk.
DAWN_BAND_DEG = 6.0
# Rounding step of the published temperature.
KELVIN_STEP = 10


class CurveShape(StrEnum):
    """How fast the temperature rises after dawn."""

    SOFT = "douce"  # stays warm longer, cools down late in the morning
    BALANCED = "equilibree"  # proportional to the sun
    DYNAMIC = "dynamique"  # cools down quickly after dawn


SHAPE_GAMMA: dict[CurveShape, float] = {
    CurveShape.SOFT: 1.8,
    CurveShape.BALANCED: 1.0,
    CurveShape.DYNAMIC: 0.55,
}


class Phase(StrEnum):
    """Moment of the day, as reported to the UI."""

    NIGHT = "nuit"
    DAWN = "aube"
    DAY = "jour"
    DUSK = "crepuscule"


@dataclass(frozen=True, slots=True)
class CircadianParams:
    """User settings of the curve."""

    min_kelvin: int = 2200
    max_kelvin: int = 5500
    morning_offset_min: int = 0
    evening_offset_min: int = 0
    shape: CurveShape = CurveShape.BALANCED
    twilight_elevation: float = -6.0

    def __post_init__(self) -> None:
        if self.min_kelvin >= self.max_kelvin:
            raise ValueError("min_kelvin must be lower than max_kelvin")


@dataclass(frozen=True, slots=True)
class CircadianPoint:
    """Result of one evaluation."""

    moment: datetime
    kelvin: int
    progress: float  # 0 (night) .. 1 (solar noon)
    elevation: float  # real sun elevation, degrees
    phase: Phase


def _offset_at(moment: datetime, noon: datetime, params: CircadianParams) -> timedelta:
    """Offset to apply at ``moment``: morning before noon, evening after."""
    morning = timedelta(minutes=params.morning_offset_min)
    evening = timedelta(minutes=params.evening_offset_min)
    delta = moment - noon
    if delta <= -OFFSET_BLEND:
        return morning
    if delta >= OFFSET_BLEND:
        return evening
    weight = (delta + OFFSET_BLEND) / (2 * OFFSET_BLEND)
    return morning + (evening - morning) * weight


def _round_kelvin(value: float) -> int:
    return int(round(value / KELVIN_STEP) * KELVIN_STEP)


def compute(moment: datetime, solar: SolarModel, params: CircadianParams) -> CircadianPoint:
    """Reference colour temperature at an aware ``moment``."""
    if moment.tzinfo is None:
        raise ValueError("moment must be timezone aware")
    tz = moment.tzinfo
    noon = solar.noon(moment.date(), tz)
    noon_elevation = solar.elevation(noon)
    real_elevation = solar.elevation(moment)
    twilight = params.twilight_elevation

    span = noon_elevation - twilight
    if span <= 1.0:
        # Polar night: the sun never climbs meaningfully above twilight.
        return CircadianPoint(moment, params.min_kelvin, 0.0, real_elevation, Phase.NIGHT)

    shifted = moment - _offset_at(moment, noon, params)
    elevation = solar.elevation(shifted)
    progress = max(0.0, min(1.0, (elevation - twilight) / span))
    gamma = SHAPE_GAMMA[params.shape]
    # Ease-in: zero slope at twilight, so the curve leaves the night without
    # a corner, while it keeps its natural slope towards noon (no plateau).
    eased = progress * progress * (2 - progress)
    kelvin = params.min_kelvin + (params.max_kelvin - params.min_kelvin) * eased**gamma

    if progress <= 0.0:
        phase = Phase.NIGHT
    elif elevation < twilight + DAWN_BAND_DEG:
        phase = Phase.DAWN if moment < noon else Phase.DUSK
    else:
        phase = Phase.DAY

    return CircadianPoint(moment, _round_kelvin(kelvin), round(progress, 4), real_elevation, phase)


def day_curve(
    day: date,
    tz: tzinfo,
    solar: SolarModel,
    params: CircadianParams,
    step_minutes: int = 10,
) -> list[CircadianPoint]:
    """Sample the curve over a whole local day, midnight to midnight."""
    start = datetime.combine(day, time(0, 0), tzinfo=tz)
    points: list[CircadianPoint] = []
    for index in range(0, 24 * 60 + 1, step_minutes):
        points.append(compute(start + timedelta(minutes=index), solar, params))
    return points
