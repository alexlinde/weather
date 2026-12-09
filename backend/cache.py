"""
In-memory LRU cache for CONUS frames (scipy.sparse CSR).

Each entry holds the 8 display-level grids, the precomputed 33-level composite,
the attached MRMS product grids and metadata. Tiles are derived on demand from these grids.
Falls back to disk_cache on LRU miss (~40ms load from sparse .npz).
"""

from __future__ import annotations

import logging
import os
import threading
from collections import OrderedDict
from typing import Any

import scipy.sparse as sp

logger = logging.getLogger(__name__)


class ConusTiltCache:
    """Thread-safe LRU for sparse tilt grid sets.

    Each entry: ``{"grids": {level: csr}, "composite": csr | None, "meta": dict,
    "products": {id: csr}, "product_revs": {id: rev}}``.
    ``composite`` is None only for legacy frames written before composites existed.
    Entries are replaced, never mutated, so readers holding one see a consistent
    snapshot.
    """

    def __init__(self, max_size: int = 30) -> None:
        self._max = max_size
        self._data: OrderedDict[str, dict[str, Any]] = OrderedDict()
        self._lock = threading.Lock()

    def get(self, timestamp: str) -> dict[str, Any] | None:
        """Get a cache entry, loading from disk on miss.

        Returns dict with keys: 'grids' (sparse), 'composite' (sparse or None)
        and 'meta'.
        """
        with self._lock:
            if timestamp in self._data:
                self._data.move_to_end(timestamp)
                return self._data[timestamp]

        from . import disk_cache
        result = disk_cache.get_tilt_grids(timestamp)
        if result is None:
            return None

        grids, meta = result
        products, revs = disk_cache.get_products(timestamp)
        entry = {
            "grids": grids, "meta": meta, "composite": disk_cache.get_composite(timestamp),
            "products": products, "product_revs": revs,
        }

        with self._lock:
            if timestamp in self._data:
                self._data.move_to_end(timestamp)
                return self._data[timestamp]
            if len(self._data) >= self._max:
                self._data.popitem(last=False)
            self._data[timestamp] = entry
        return entry

    def put(
        self,
        timestamp: str,
        grids: dict[str, sp.csr_matrix],
        meta: dict,
        composite: sp.csr_matrix | None = None,
    ) -> None:
        """Insert (or replace, when a frame is rebuilt) a frame entry.

        A rebuilt frame keeps its products: they are taken from the entry being
        replaced, or loaded from disk when the frame isn't in memory.
        """
        from . import disk_cache

        entry = {"grids": grids, "meta": meta, "composite": composite}
        with self._lock:
            old = self._data.get(timestamp)
            if old is not None:
                entry["products"] = old.get("products") or {}
                entry["product_revs"] = old.get("product_revs") or {}
                self._data[timestamp] = entry
                self._data.move_to_end(timestamp)
                return
            entry["products"], entry["product_revs"] = disk_cache.get_products(timestamp)
            if len(self._data) >= self._max:
                self._data.popitem(last=False)
            self._data[timestamp] = entry

    def set_product(self, timestamp: str, product_id: str, grid: sp.csr_matrix, rev: int) -> None:
        """Attach (or replace) one product of an in-memory frame. Frames not in
        memory pick it up from disk on their next load."""
        with self._lock:
            old = self._data.get(timestamp)
            if old is None:
                return
            entry = dict(old)
            entry["products"] = {**(old.get("products") or {}), product_id: grid}
            entry["product_revs"] = {**(old.get("product_revs") or {}), product_id: int(rev)}
            self._data[timestamp] = entry

    def drop(self, timestamp: str) -> None:
        with self._lock:
            self._data.pop(timestamp, None)

    def count(self) -> int:
        with self._lock:
            return len(self._data)

    def clear(self) -> None:
        with self._lock:
            self._data.clear()


# Module-level singleton
tilt_cache = ConusTiltCache(max_size=int(os.environ.get("TILT_CACHE_SIZE", "30")))
