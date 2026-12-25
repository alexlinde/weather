"""
In-memory LRU cache for CONUS frames (scipy.sparse CSR).

Each entry holds the 8 display-level grids, the precomputed 33-level composite,
the attached MRMS product grids and metadata. Tiles are derived on demand from these grids.
Falls back to disk_cache on LRU miss (sparse .npz).

The cache is bounded by entries (``TILT_CACHE_SIZE``) and by bytes
(``TILT_CACHE_MB``, CSR array bytes). On an active day a frame is ~110 MB in
memory, ~75 % of it the 8 display-level grids, which only the 3D / volume atlas
tiles read. So the display grids are loaded lazily (``get(ts, with_grids=True)``)
and, under byte pressure, dropped from the least recently used entries before
whole entries are evicted: the 2D data of the animation window (composite and
products) stays in memory.
"""

from __future__ import annotations

import logging
import os
import threading
from collections import OrderedDict
from typing import Any

import scipy.sparse as sp

logger = logging.getLogger(__name__)


def csr_nbytes(m: sp.spmatrix | None) -> int:
    """Bytes held by a CSR matrix's arrays (0 for None)."""
    if m is None:
        return 0
    return int(m.data.nbytes + m.indices.nbytes + m.indptr.nbytes)


def entry_nbytes(entry: dict[str, Any]) -> int:
    """Bytes held by a cache entry's grids (display levels if loaded, composite, products)."""
    n = csr_nbytes(entry.get("composite"))
    n += sum(csr_nbytes(m) for m in (entry.get("grids") or {}).values())
    n += sum(csr_nbytes(m) for m in (entry.get("products") or {}).values())
    return n


class ConusTiltCache:
    """Thread-safe LRU for sparse tilt grid sets, bounded by entries and bytes.

    Each entry: ``{"grids": {level: csr} | None, "composite": csr | None, "meta": dict,
    "products": {id: csr}, "product_revs": {id: rev}}``.
    ``grids`` is None when the display levels are not loaded (2D-only entry);
    ask for them with ``get(ts, with_grids=True)``.
    ``composite`` is None only for legacy frames written before composites existed.
    Entries are replaced, never mutated, so readers holding one see a consistent
    snapshot.
    """

    def __init__(self, max_size: int | None = 30, max_bytes: int | None = None) -> None:
        self._max = max_size
        self._max_bytes = max_bytes
        self._data: OrderedDict[str, dict[str, Any]] = OrderedDict()
        self._sizes: dict[str, int] = {}
        self._bytes = 0
        self._lock = threading.Lock()

    # ── internals (call with the lock held) ──────────────────────────────────

    def _set(self, timestamp: str, entry: dict[str, Any]) -> None:
        self._bytes -= self._sizes.get(timestamp, 0)
        n = entry_nbytes(entry)
        self._data[timestamp] = entry
        self._sizes[timestamp] = n
        self._bytes += n

    def _pop(self, timestamp: str) -> None:
        self._data.pop(timestamp, None)
        self._bytes -= self._sizes.pop(timestamp, 0)

    def _over_bytes(self) -> bool:
        return self._max_bytes is not None and self._bytes > self._max_bytes

    def _enforce(self, keep: str | None) -> None:
        """Evict until within bounds; never evicts *keep* (the entry being served).

        Entry cap: oldest entries go first. Byte cap: first the display grids of
        the least recently used entries are dropped, then whole entries.
        """
        if self._max is not None:
            for ts in list(self._data):
                if len(self._data) <= self._max:
                    break
                if ts != keep:
                    self._pop(ts)
        if not self._over_bytes():
            return
        for ts in list(self._data):
            if not self._over_bytes():
                return
            e = self._data[ts]
            if ts != keep and e.get("grids") is not None:
                self._set(ts, {**e, "grids": None})
        for ts in list(self._data):
            if not self._over_bytes():
                return
            if ts != keep:
                self._pop(ts)

    def _insert(self, timestamp: str, entry: dict[str, Any]) -> None:
        self._set(timestamp, entry)
        self._data.move_to_end(timestamp)
        self._enforce(keep=timestamp)

    # ── public API ───────────────────────────────────────────────────────────

    def get(self, timestamp: str, with_grids: bool = False) -> dict[str, Any] | None:
        """Get a cache entry, loading from disk on miss.

        Returns dict with keys: 'grids' (sparse; None unless loaded — always
        loaded with *with_grids*), 'composite' (sparse or None), 'meta',
        'products' and 'product_revs'.
        """
        with self._lock:
            entry = self._data.get(timestamp)
            if entry is not None:
                self._data.move_to_end(timestamp)
                if not with_grids or entry.get("grids") is not None:
                    return entry

        from . import disk_cache

        if entry is None:
            return self._load(timestamp, with_grids)

        # In memory without its display grids: load and attach them.
        result = disk_cache.get_tilt_grids(timestamp)
        if result is None:
            return None
        grids, meta = result
        with self._lock:
            cur = self._data.get(timestamp)
            if cur is not None and cur.get("grids") is not None:
                self._data.move_to_end(timestamp)
                return cur
            base = cur if cur is not None else entry
            if base["meta"].get("rev") != meta.get("rev"):
                # Rebuilt meanwhile: serve the grids with their own meta, uncached.
                return {**base, "grids": grids, "meta": meta}
            full = {**base, "grids": grids}
            self._insert(timestamp, full)
            return full

    def _load(self, timestamp: str, with_grids: bool) -> dict[str, Any] | None:
        from . import disk_cache

        if with_grids:
            result = disk_cache.get_tilt_grids(timestamp)
            if result is None:
                return None
            grids, meta = result
        else:
            # Same servability rule as a full load: meta and at least one level grid.
            meta = disk_cache.get_meta(timestamp)
            if meta is None or not disk_cache.list_available_tilts(timestamp):
                return None
            grids = None

        products, revs = disk_cache.get_products(timestamp)
        entry = {
            "grids": grids, "meta": meta, "composite": disk_cache.get_composite(timestamp),
            "products": products, "product_revs": revs,
        }

        with self._lock:
            cur = self._data.get(timestamp)
            if cur is not None and (not with_grids or cur.get("grids") is not None):
                self._data.move_to_end(timestamp)
                return cur
            self._insert(timestamp, entry)
        return entry

    def put(
        self,
        timestamp: str,
        grids: dict[str, sp.csr_matrix] | None,
        meta: dict,
        composite: sp.csr_matrix | None = None,
    ) -> None:
        """Insert (or replace, when a frame is rebuilt) a frame entry.

        *grids* None: the display grids stay on disk until ``get(ts, with_grids=True)``.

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
                self._insert(timestamp, entry)
                return
        products, revs = disk_cache.get_products(timestamp)
        with self._lock:
            old = self._data.get(timestamp)
            if old is not None:  # loaded meanwhile: its products are as fresh
                products = old.get("products") or {}
                revs = old.get("product_revs") or {}
            entry["products"], entry["product_revs"] = products, revs
            self._insert(timestamp, entry)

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
            self._set(timestamp, entry)
            self._enforce(keep=None)

    def touch(self, timestamp: str) -> None:
        """Mark an in-memory frame as most recently used (never loads it)."""
        with self._lock:
            if timestamp in self._data:
                self._data.move_to_end(timestamp)

    def drop(self, timestamp: str) -> None:
        with self._lock:
            self._pop(timestamp)

    def count(self) -> int:
        with self._lock:
            return len(self._data)

    @property
    def nbytes(self) -> int:
        """CSR bytes held by the cached entries."""
        with self._lock:
            return self._bytes

    def clear(self) -> None:
        with self._lock:
            self._data.clear()
            self._sizes.clear()
            self._bytes = 0


def _env_int(name: str, default: int | None) -> int | None:
    v = os.environ.get(name, "").strip()
    return int(v) if v else default


_TILT_CACHE_MB = _env_int("TILT_CACHE_MB", 3072)

# Module-level singleton
tilt_cache = ConusTiltCache(
    max_size=_env_int("TILT_CACHE_SIZE", 30),
    max_bytes=None if _TILT_CACHE_MB is None else _TILT_CACHE_MB * 1024 * 1024,
)
