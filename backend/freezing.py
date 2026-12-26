"""
Freezing level (0 °C height, m above sea level) on the MRMS grid.

MRMS ``Model_0degC_Height_00.50``: an hourly model analysis on the radar grid,
published ~85 min after its valid time. It is smooth (the model is ~13 km), so
only every ``STEP``-th cell is kept (~2 MB). Kept fresh after each radar frame
(``nowcast.start_warm``) and on use, in the background: only a caller that asks to
wait, before there is any grid, waits for a download.
"""

from __future__ import annotations

import gzip
import logging
import os
import threading
import time
from dataclasses import dataclass
from datetime import datetime, timezone

import numpy as np

logger = logging.getLogger(__name__)

PRODUCT = "CONUS/Model_0degC_Height_00.50"
STEP = 5
CHECK_S = 600.0       # look for a newer file at most this often
MAX_AGE_S = 6 * 3600  # an older analysis is not shown as current


@dataclass(frozen=True)
class FreezingLevel:
    valid: datetime
    grid: np.ndarray  # int16 m above sea level, -1 = none; every STEP-th cell, north-first
    north: float
    west: float
    step_deg: float

    def heights_m(self, lats, lons) -> np.ndarray:
        """Height at each point (nearest kept cell, ~2.5 km at most away); NaN = unknown or off the grid."""
        r = np.round((self.north - np.asarray(lats, float)) / self.step_deg).astype(np.int64)
        c = np.round((np.asarray(lons, float) - self.west) / self.step_deg).astype(np.int64)
        nj, ni = self.grid.shape
        ok = (r >= 0) & (r < nj) & (c >= 0) & (c < ni)
        out = np.full(r.shape, np.nan)
        out[ok] = self.grid[r[ok], c[ok]]
        out[out < 0] = np.nan
        return out


_lock = threading.Lock()        # one download at a time
_state: dict = {"key": None, "level": None, "checked": float("-inf")}


def _offline() -> bool:
    return os.getenv("DEV_MODE", "").lower() in ("1", "true", "yes")


def _load(key: str, offline: bool) -> FreezingLevel:
    from .grib2.decoder import decode_grib2
    from .mrms import fetch_raw
    from .pipeline import _decode_sem

    raw = fetch_raw(key, allow_download=not offline)
    with _decode_sem:  # shared GRIB2 decode budget (memory)
        md, grid = decode_grib2(gzip.decompress(raw))
        kept = np.nan_to_num(grid[::STEP, ::STEP], nan=-1.0)
    return FreezingLevel(
        valid=datetime.fromisoformat(md["timestamp"].replace("Z", "+00:00")),
        grid=np.where(kept < 0, -1, np.round(kept)).astype(np.int16),
        north=float(md["north"]), west=float(md["west"]), step_deg=float(md["Di"]) * STEP,
    )


def _refresh() -> None:
    """Load the newest file if it isn't the one at hand. Never raises."""
    from . import disk_cache
    from .mrms import list_latest_files

    with _lock:
        if time.monotonic() - _state["checked"] < CHECK_S:
            return
        try:
            offline = _offline()
            keys = sorted(disk_cache.list_raw_product_keys(PRODUCT))[-1:] if offline else list_latest_files(PRODUCT, 1)
            if keys and keys[0] != _state["key"]:
                _state.update(level=_load(keys[0], offline), key=keys[0])
        except Exception:
            logger.warning("Freezing level unavailable", exc_info=True)
        _state["checked"] = time.monotonic()


def latest(wait: bool = False) -> FreezingLevel | None:
    """The newest analysis, or None when there is none from the last MAX_AGE_S.
    *wait*: with nothing loaded yet, load it now (may queue behind a frame build)."""
    if time.monotonic() - _state["checked"] >= CHECK_S:
        if wait and _state["level"] is None:
            _refresh()
        elif not _lock.locked():
            threading.Thread(target=_refresh, daemon=True, name="freezing-level").start()
    level = _state["level"]
    if level is None:
        return None
    age = (datetime.now(timezone.utc) - level.valid).total_seconds()
    return level if age <= MAX_AGE_S or _offline() else None


def clear_cache() -> None:
    with _lock:
        _state.update(key=None, level=None, checked=float("-inf"))
