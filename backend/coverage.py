"""
What radar can't see above a place.

The beam rises with distance and mountains block it, so the lowest height any
radar covers is often thousands of feet above the ground (Truckee: 2.75 km above
sea level, ~950 m above the ground). "No echo" says nothing about the air below.
The frame volume separates "covered, no echo" from "not covered" at each level.
"""

from __future__ import annotations

from functools import lru_cache

import numpy as np
from pydantic import BaseModel, Field

from .volume import NO_COVERAGE, VolumeReader

# When a dry radar can't be read as "nothing is falling": the unseen layer is at least BLIND_GAP_M deep and radar
# sees only air below freezing (shallow snow clouds stay under it; warm-season storms are deep enough to show), or it
# is so deep that ordinary rain clouds fit in it.
BLIND_GAP_M = 600
DEEP_BLIND_GAP_M = 2000


class RadarCoverage(BaseModel):
    ground_m: int = Field(description="Ground height, metres above sea level")
    lowest_m: int | None = Field(description="Lowest height a radar covers, metres above sea level; null = none does")
    gap_m: int | None = Field(description="Depth of the layer above the ground no radar covers, metres; null = all of it")
    freezing_m: int | None = Field(description="Freezing level, metres above sea level; null = unknown")
    may_miss_precip: bool = Field(description="Precipitation could fall here without showing on radar")


def may_miss_precip(lowest_m: float | None, gap_m: float | None, freezing_m: float | None) -> bool:
    if lowest_m is None or gap_m is None or gap_m >= DEEP_BLIND_GAP_M:
        return True
    return gap_m >= BLIND_GAP_M and freezing_m is not None and lowest_m >= freezing_m


@lru_cache(maxsize=4096)
def _lowest_m(timestamp: str, rev: int, lat: float, lon: float) -> int | None:
    """Lowest covered level above a point in one frame. Raises FileNotFoundError without a volume."""
    from . import disk_cache

    path = disk_cache.volume_path(timestamp)
    if path is None:
        raise FileNotFoundError(timestamp)
    with VolumeReader(path) as vol:
        covered = vol.sample(np.array([lat]), np.array([lon]))[:, 0] != NO_COVERAGE
        return vol.heights_m[int(covered.argmax())] if covered.any() else None


def coverage_at(lat: float, lon: float) -> RadarCoverage | None:
    """Coverage in the newest frame that has all its levels; None when none has."""
    from . import disk_cache, freezing
    from .terrain import heights_m

    lat, lon = round(lat, 2), round(lon, 2)
    for e in reversed(disk_cache.list_tilt_grid_timestamps()):
        if not e.get("has_volume"):
            continue
        try:
            lowest = _lowest_m(e["timestamp"], int(e.get("rev") or 0), lat, lon)
        except FileNotFoundError:  # pruned or being rebuilt
            continue
        ground = float(heights_m([lat], [lon])[0])
        gap = None if lowest is None else max(0.0, lowest - ground)
        level = freezing.latest()
        fz = float(level.heights_m([lat], [lon])[0]) if level is not None else float("nan")
        fz_m = None if np.isnan(fz) else round(fz)
        return RadarCoverage(ground_m=round(ground), lowest_m=lowest, gap_m=None if gap is None else round(gap),
                             freezing_m=fz_m, may_miss_precip=may_miss_precip(lowest, gap, fz_m))
    return None
