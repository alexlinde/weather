"""
Radar product registry: reflectivity plus the MRMS severe-weather products.

Every product is a single 2D field on the shared 0.01° CONUS grid
(3500×7000, the reflectivity grid), stored per frame as a sparse CSR matrix of
physical values where **sparse zero = no data**. Tiles and overviews encode it
to one byte per pixel with the product's codec:

    byte 0       → no data
    byte 1..255  → value = offset + (byte − 1) × scale

    encode: byte = clip(round((v − offset) / scale) + 1, 1, 255)

Reflectivity keeps its historical encoding (``byte = round((dBZ + 30) × 2)``,
clipped to 0..255), which decodes with the same formula using
offset −29.5 / scale 0.5 (byte b → b/2 − 30). Its encoder is the original one,
so reflectivity bytes are bit-identical to before products existed.

A product with ``categories`` is categorical: its values are codes, not a
quantity. The codec maps code n to byte n, colors and names come from the
categories (``ramp`` and ``legend`` are empty), and codes are never averaged or
max-pooled: the overview takes the prevailing category (``tiles.py``) and the
client samples with nearest filtering.

Products are attached to reflectivity frames (see ``pipeline.sync_products``):
``exact`` products carry the reflectivity volume stamp (matched within ±15 s),
``nearest`` products are on their own even-minute cadence (nearest within 60 s).

The backend is the single source of truth: ``GET /api/radar/products`` serves
:func:`public_registry` (everything except the internal S3 / alignment / mask
fields), including the color-ramp stops (physical units) and legend ticks.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal

import numpy as np

ProductId = str
Align = Literal["exact", "nearest"]

EXACT_MATCH_S = 15.0
NEAREST_MATCH_S = 60.0

MM_PER_IN = 25.4
FT_PER_KM = 3280.84


# ── Codec ────────────────────────────────────────────────────────────────────


def encode_dbz(grid: np.ndarray) -> np.ndarray:
    """Historical reflectivity encoding: round((dBZ + 30) * 2), 0 = no echo.

    Kept verbatim (including clipping to 0, not 1) so reflectivity tile bytes
    never change. NaN and exact zero are "no echo".
    """
    mask = np.isnan(grid) | (grid == 0)
    encoded = np.where(mask, 0.0, np.round((grid + 30.0) * 2.0))
    np.clip(encoded, 0, 255, out=encoded)
    return encoded.astype(np.uint8)


@dataclass(frozen=True)
class Codec:
    """Byte ↔ physical value mapping. ``value = offset + (byte - 1) * scale``."""

    offset: float
    scale: float
    legacy_dbz: bool = False  # reflectivity: use the historical encoder verbatim

    def encode(self, values: np.ndarray) -> np.ndarray:
        """Encode physical values to uint8; NaN and 0 → 0 (no data)."""
        if self.legacy_dbz:
            return encode_dbz(values)
        mask = np.isnan(values) | (values == 0)
        enc = np.round((values - self.offset) / self.scale) + 1.0
        np.clip(enc, 1, 255, out=enc)
        enc[mask] = 0
        return enc.astype(np.uint8)

    def decode(self, byte: np.ndarray) -> np.ndarray:
        """Decode bytes to physical values (byte 0 → NaN)."""
        b = np.asarray(byte, dtype=np.float64)
        return np.where(b == 0, np.nan, self.offset + (b - 1.0) * self.scale)


# ── Registry entries ─────────────────────────────────────────────────────────


@dataclass(frozen=True)
class RampStop:
    """Color at a physical value. Colors interpolate linearly between stops;
    below the first stop is transparent, above the last stop clamps."""

    value: float
    r: int
    g: int
    b: int
    a: float = 255.0  # may be fractional so linear alpha curves interpolate exactly


@dataclass(frozen=True)
class LegendTick:
    value: float  # physical (codec) units
    label: str    # in display units


@dataclass(frozen=True)
class Category:
    """One class of a categorical product: the codes it groups, name and color."""

    codes: tuple[int, ...]
    label: str
    r: int
    g: int
    b: int


@dataclass(frozen=True)
class Product:
    id: ProductId
    label: str
    units: str                    # codec / storage units
    display_units: str
    codec: Codec
    interpolate: Literal["advect", "none"]
    ramp: tuple[RampStop, ...]
    legend: tuple[LegendTick, ...]
    display_scale: float = 1.0    # display = value * display_scale + display_offset
    display_offset: float = 0.0
    decimals: int = 0             # readout precision in display units
    description: str = ""
    ramp_source: str = ""
    categories: tuple[Category, ...] = ()  # set = categorical (see the module docstring)
    # Internal (not served):
    s3_product: str | None = None          # e.g. "CONUS/MESH_00.50"; None = reflectivity
    align: Align | None = None
    resolution_deg: float = 0.01           # 0.005 products are 2×2 max-pooled to 0.01°
    nodata_op: Literal["lt", "le"] = "lt"  # value <op> nodata_value → no data
    nodata_value: float = 0.0

    @property
    def is_reflectivity(self) -> bool:
        return self.s3_product is None

    @property
    def match_window_s(self) -> float:
        return EXACT_MATCH_S if self.align == "exact" else NEAREST_MATCH_S

    def mask_nodata(self, grid: np.ndarray) -> np.ndarray:
        """Set no-data cells (per this product's rule, and NaN) to 0, in place.

        Products use −3 (no coverage) and −1 (no data) sentinels, so the
        reflectivity ``mask_sentinel_values`` (< −30) must not be used here.
        """
        if self.nodata_op == "le":
            bad = grid <= self.nodata_value
        else:
            bad = grid < self.nodata_value
        bad |= np.isnan(grid)
        grid[bad] = 0.0
        return grid


def _stops(*rows: tuple) -> tuple[RampStop, ...]:
    return tuple(RampStop(*row) for row in rows)


def _ticks(*rows: tuple[float, str]) -> tuple[LegendTick, ...]:
    return tuple(LegendTick(v, lbl) for v, lbl in rows)


# Reflectivity: apps/mobile/features/radar/colors.ts (NWS_DBZ_COLORS +
# createColorRampData). Each band interpolates to the next band's color; the
# 65–75 band is flat; < 5 dBZ transparent; alpha = clamp(100 + (dBZ−10)·3.1,
# 100, 255), which is linear between 10 and 60 dBZ, so stops reproduce it.
def _dbz_alpha(dbz: float) -> float:
    return min(255.0, max(100.0, 100.0 + (dbz - 10.0) * (155.0 / 50.0)))


_NWS_DBZ = [
    (5, 64, 192, 64), (10, 48, 160, 48), (15, 0, 144, 0), (20, 0, 120, 0),
    (25, 255, 255, 0), (30, 230, 180, 0), (35, 255, 100, 0), (40, 255, 0, 0),
    (45, 200, 0, 0), (50, 180, 0, 120), (55, 150, 0, 200), (60, 255, 255, 255),
    (65, 200, 200, 255), (75, 200, 200, 255),
]

REFLECTIVITY = Product(
    id="reflectivity",
    label="Reflectivity",
    units="dBZ",
    display_units="dBZ",
    codec=Codec(offset=-29.5, scale=0.5, legacy_dbz=True),
    interpolate="advect",
    ramp=tuple(RampStop(v, r, g, b, _dbz_alpha(v)) for v, r, g, b in _NWS_DBZ),
    legend=_ticks(*[(v, f"{v}") for v in range(5, 80, 5)]),
    description="Composite reflectivity: max over all 33 MRMS levels",
    ramp_source="apps/mobile/features/radar/colors.ts (NWS reflectivity scale)",
)

# MRMS product ramps: numeric stops from the AWIPS II colormaps in Unidata's
# awips2 mirror, branch unidata_23.4.3 (commit fbdb795e), converted from the
# style rules' display-unit ranges back to the product's native units:
#   colormaps:   edexOsgi/com.raytheon.uf.common.dataplugin.grid/utility/
#                common_static/base/colormaps/mrms/<name>.cmap
#   style rules: edexOsgi/com.raytheon.uf.edex.plugin.grid/utility/
#                common_static/base/styleRules/gridImageryStyleRules.xml
# 256-entry maps were subsampled to their band endpoints plus a few interior
# points; band breaks are pairs of stops a fraction of a unit apart (render as
# linear interpolation; at codec resolution they are steps). AWIPS's leading
# transparent / black entries are dropped: below the first stop = transparent.
_AWIPS = "Unidata/awips2@unidata_23.4.3 colormaps/mrms/"

MESH = Product(
    id="mesh",
    label="Hail (MESH)",
    description="Maximum Estimated Size of Hail",
    units="mm",
    display_units="in",
    display_scale=1 / MM_PER_IN,
    decimals=2,
    codec=Codec(offset=0.0, scale=0.3),       # 0–76.2 mm (3 in)
    interpolate="advect",
    ramp=_stops(  # mrmsHail.cmap, range 0–4 in
        (0.4, 10, 251, 255), (6.35, 9, 192, 255), (12.7, 8, 128, 255), (25.0, 5, 4, 255),
        (25.4, 12, 255, 8), (38.1, 7, 192, 5), (50.4, 2, 130, 2),
        (50.8, 255, 251, 3), (59.93, 164, 161, 2), (63.1, 132, 129, 2),
        (63.5, 255, 123, 0), (75.8, 132, 64, 0),
        (76.2, 255, 0, 0), (88.11, 133, 0, 0),
        (88.5, 251, 0, 255), (94.46, 133, 0, 136),
        (94.85, 255, 255, 255), (98.42, 219, 219, 219), (101.2, 255, 255, 255),
    ),
    legend=_ticks(*[(v * MM_PER_IN, f"{v:g}") for v in (0.25, 0.5, 1, 1.5, 2, 2.5, 3)]),
    ramp_source=_AWIPS + "mrmsHail.cmap",
    s3_product="CONUS/MESH_00.50",
    align="exact",
    nodata_op="le",
    nodata_value=-0.5,
)

VIL = Product(
    id="vil",
    label="VIL",
    description="Vertically Integrated Liquid",
    units="kg/m²",
    display_units="kg/m²",
    decimals=0,
    codec=Codec(offset=0.0, scale=0.3),       # 0–76.2 kg/m²
    interpolate="advect",
    ramp=_stops(  # mrmsVIL.cmap, range −34–82 (transparent below ~10)
        (9.95, 3, 129, 255), (15.84, 3, 53, 255), (19.47, 3, 6, 255),
        (19.92, 3, 255, 3), (24.91, 3, 213, 3), (34.42, 2, 132, 2),
        (34.88, 255, 251, 3), (40.77, 255, 201, 2), (49.38, 255, 127, 1),
        (49.83, 255, 0, 0), (56.62, 225, 0, 0), (63.88, 193, 0, 0),
        (64.33, 251, 0, 255), (70.22, 188, 36, 218), (73.84, 149, 58, 194),
        (74.3, 211, 211, 211), (78.38, 193, 193, 193), (81.55, 255, 255, 255),
    ),
    legend=_ticks(*[(v, f"{v}") for v in (10, 20, 30, 40, 50, 60, 70)]),
    ramp_source=_AWIPS + "mrmsVIL.cmap",
    s3_product="CONUS/VIL_00.50",
    align="exact",
    nodata_op="lt",
    nodata_value=0.0,
)

ECHOTOP18 = Product(
    id="echotop18",
    label="Echo tops",
    description="18 dBZ echo top height",
    units="km",
    display_units="kft",
    display_scale=FT_PER_KM / 1000.0,
    decimals=0,
    codec=Codec(offset=0.0, scale=0.1),       # 0–25.4 km (83 kft)
    interpolate="advect",
    ramp=_stops(  # mrmsEchoTops.cmap, range 0–70 kft
        (0.08, 128, 128, 128), (3.33, 63, 193, 195), (6.0, 9, 247, 251),
        (6.17, 2, 0, 128), (7.5, 2, 0, 184), (9.25, 3, 0, 252),
        (9.33, 1, 128, 1), (10.67, 1, 187, 1), (12.08, 2, 251, 2),
        (12.17, 128, 125, 1), (13.34, 177, 174, 1), (15.09, 251, 247, 2),
        (15.17, 128, 0, 0), (16.67, 191, 0, 0), (18.09, 251, 0, 0),
        (18.17, 191, 191, 191), (19.34, 240, 240, 240),
        (19.67, 188, 0, 191), (20.67, 227, 0, 231), (21.25, 255, 255, 255),
    ),
    legend=_ticks(*[(v / (FT_PER_KM / 1000.0), f"{v}") for v in (10, 20, 30, 40, 50, 60, 70)]),
    ramp_source=_AWIPS + "mrmsEchoTops.cmap",
    s3_product="CONUS/EchoTop_18_00.50",
    align="exact",
    nodata_op="lt",
    nodata_value=0.0,
)

ROTATION60 = Product(
    id="rotation60",
    label="Rotation (60 min)",
    description="60-minute rotation track (max 0–2 km AGL azimuthal shear)",
    units="0.001 s⁻¹",
    display_units="0.001 s⁻¹",
    decimals=1,
    codec=Codec(offset=0.5, scale=0.25),      # 0.5–64
    interpolate="none",
    ramp=_stops(  # mrmsRotation.cmap, range 0–0.025 s⁻¹
        (0.1, 32, 32, 32), (1.95, 73, 73, 73), (4.39, 126, 126, 126),
        (4.49, 128, 125, 1), (5.86, 162, 159, 1), (7.81, 212, 209, 2), (9.38, 252, 248, 2),
        (9.47, 128, 0, 0), (11.72, 185, 0, 0), (14.06, 245, 0, 0),
        (14.84, 255, 20, 27), (17.19, 255, 140, 143), (18.75, 255, 220, 221),
        (19.53, 251, 255, 255), (21.88, 144, 254, 255), (24.9, 0, 225, 255),
    ),
    legend=_ticks(*[(v, f"{v}") for v in (2, 5, 10, 15, 20, 25)]),
    ramp_source=_AWIPS + "mrmsRotation.cmap",
    s3_product="CONUS/RotationTrack60min_00.50",
    align="nearest",
    resolution_deg=0.005,
    nodata_op="lt",
    nodata_value=0.5,
)

QPE1H = Product(
    id="qpe1h",
    label="Rain (1 h)",
    description="1-hour radar-only precipitation accumulation",
    units="mm",
    display_units="in",
    display_scale=1 / MM_PER_IN,
    decimals=2,
    codec=Codec(offset=0.0, scale=0.5),       # 0–127 mm (5 in)
    interpolate="none",
    ramp=_stops(  # mrmsQPEDP.cmap via the rule's non-linear dataMapping (edges ±1–4 entries)
        (0.4, 168, 168, 168), (2.3, 128, 128, 128), (6.3, 96, 96, 96),
        (6.7, 5, 251, 255), (11.6, 5, 196, 200), (16.4, 4, 208, 101), (19.6, 4, 249, 14),
        (26.5, 7, 150, 5), (26.8, 22, 141, 20), (29.5, 129, 75, 130), (32.6, 251, 0, 255),
        (38.7, 181, 45, 135), (44.8, 15, 4, 247), (51.3, 50, 0, 150), (52.2, 62, 15, 141),
        (59.5, 165, 141, 68), (65.4, 255, 251, 3), (75.4, 255, 182, 1), (105.2, 255, 11, 0),
        (152.6, 173, 0, 0), (155.6, 178, 15, 15), (198.6, 249, 239, 239),
        (201.7, 255, 255, 255), (251.6, 215, 215, 215), (303.6, 255, 255, 255),
    ),
    legend=_ticks(*[(v * MM_PER_IN, f"{v:g}") for v in (0.1, 0.25, 0.5, 1, 2, 3, 4)]),
    ramp_source=_AWIPS + "mrmsQPEDP.cmap",
    s3_product="CONUS/RadarOnly_QPE_01H_00.00",
    align="nearest",
    nodata_op="lt",
    nodata_value=0.0,
)

PRECIPTYPE = Product(
    id="preciptype",
    label="Rain / snow",
    description="Precipitation type at the ground, from radar and model temperature",
    units="",
    display_units="",
    codec=Codec(offset=1.0, scale=1.0),       # byte = code
    interpolate="none",
    ramp=(),
    legend=(),
    # Colors: our own (not AWIPS), picked to stay apart from each other and from
    # both basemaps at the default opacity, also with protan, deutan and tritan vision.
    # In order of precedence when an overview pixel is tied: the later one wins.
    categories=(
        Category((1, 10, 91), "Rain", 28, 112, 52),   # warm / cool stratiform, tropical stratiform
        Category((6, 96), "Convective rain", 249, 160, 6),   # convective, tropical convective
        Category((3,), "Snow", 56, 114, 250),
        Category((7,), "Rain and hail", 212, 17, 147),
    ),
    s3_product="CONUS/PrecipFlag_00.00",
    align="nearest",
    nodata_op="le",                           # -3 no coverage, 0 no precipitation
    nodata_value=0.0,
)

PRODUCT_LIST: list[Product] = [REFLECTIVITY, MESH, VIL, ECHOTOP18, ROTATION60, QPE1H, PRECIPTYPE]
PRODUCTS: dict[ProductId, Product] = {p.id: p for p in PRODUCT_LIST}
assert len(PRODUCTS) == len(PRODUCT_LIST)


# ── Stamp alignment ──────────────────────────────────────────────────────────


def match_key(
    frame_dt, candidates: list[tuple[object, str]], align: Align,
) -> str | None:
    """Pick the product key for a reflectivity frame.

    *candidates* are ``(datetime, key)`` pairs. ``exact`` products must be within
    ±15 s of the frame stamp, ``nearest`` products within ±60 s. The closest
    key wins (ties → the earlier key). Returns None when nothing is in range.
    """
    window = EXACT_MATCH_S if align == "exact" else NEAREST_MATCH_S
    best: tuple[float, object, str] | None = None
    for dt, key in candidates:
        d = abs((dt - frame_dt).total_seconds())
        if d > window:
            continue
        cand = (d, dt, key)
        if best is None or cand[:2] < best[:2]:
            best = cand
    return best[2] if best else None


# ── Grid pooling (0.005° → 0.01°) ────────────────────────────────────────────


def pool_to_grid(fine: np.ndarray, fine_md: dict, coarse_md: dict) -> np.ndarray:
    """Max-pool a finer lat/lon grid onto the coarse (reflectivity) grid.

    The grids must share their outer edges and the coarse spacing must be an
    integer multiple k of the fine spacing; each k×k block of fine cells then
    maps onto exactly one coarse cell. RotationTrack (0.005°, first cell centre
    N 54.9975 / W −129.9975) and reflectivity (0.01°, N 54.995 / W −129.995)
    both have their outer edge at N 55.0 / W −130.0, so fine rows/cols (2i, 2i+1)
    pool into coarse row/col i.

    Values must already be masked (no data = 0, valid values > 0), so max is
    the right reduction (worst rotation in the coarse cell).
    """
    fdj, fdi = float(fine_md["Dj"]), float(fine_md["Di"])
    cdj, cdi = float(coarse_md["Dj"]), float(coarse_md["Di"])
    kj, ki = cdj / fdj, cdi / fdi
    k = int(round(kj))
    if abs(kj - k) > 1e-6 or abs(ki - k) > 1e-6 or k < 1:
        raise ValueError(f"spacing {fdj}/{fdi} does not divide {cdj}/{cdi}")
    tol = min(fdj, fdi) / 10
    fine_n_edge = float(fine_md["north"]) + fdj / 2
    coarse_n_edge = float(coarse_md["north"]) + cdj / 2
    fine_w_edge = float(fine_md["west"]) - fdi / 2
    coarse_w_edge = float(coarse_md["west"]) - cdi / 2
    if abs(fine_n_edge - coarse_n_edge) > tol or abs(fine_w_edge - coarse_w_edge) > tol:
        raise ValueError(
            f"grid edges differ: N {fine_n_edge} vs {coarse_n_edge}, "
            f"W {fine_w_edge} vs {coarse_w_edge}"
        )
    nj, ni = int(coarse_md["Nj"]), int(coarse_md["Ni"])
    if fine.shape != (nj * k, ni * k):
        raise ValueError(f"fine shape {fine.shape} is not {k}× coarse {(nj, ni)}")
    if k == 1:
        return fine
    return fine.reshape(nj, k, ni, k).max(axis=(1, 3))


def same_grid(md: dict, ref: dict) -> bool:
    """True when a decoded product grid is the reference (frame) grid."""
    try:
        return (
            int(md["Nj"]) == int(ref["Nj"]) and int(md["Ni"]) == int(ref["Ni"])
            and abs(float(md["north"]) - float(ref["north"])) < 1e-4
            and abs(float(md["west"]) - float(ref["west"])) < 1e-4
            and abs(float(md["Dj"]) - float(ref["Dj"])) < 1e-7
            and abs(float(md["Di"]) - float(ref["Di"])) < 1e-7
        )
    except (KeyError, TypeError, ValueError):
        return False


# ── Public registry (served by /api/radar/products) ──────────────────────────


def public_registry() -> list[dict]:
    out = []
    for p in PRODUCT_LIST:
        out.append({
            "id": p.id,
            "label": p.label,
            "description": p.description,
            "units": p.units,
            "display_units": p.display_units,
            "display_scale": p.display_scale,
            "display_offset": p.display_offset,
            "decimals": p.decimals,
            "codec": {"offset": p.codec.offset, "scale": p.codec.scale},
            "interpolate": p.interpolate,
            "ramp": [
                {"value": s.value, "r": s.r, "g": s.g, "b": s.b, "a": s.a} for s in p.ramp
            ],
            "legend": [{"value": t.value, "label": t.label} for t in p.legend],
            "ramp_source": p.ramp_source,
            "categories": [
                {"codes": list(c.codes), "label": c.label, "r": c.r, "g": c.g, "b": c.b}
                for c in p.categories
            ] or None,
        })
    return out


def mrms_products() -> list[Product]:
    """Registry entries fetched from S3 (everything except reflectivity)."""
    return [p for p in PRODUCT_LIST if not p.is_reflectivity]
