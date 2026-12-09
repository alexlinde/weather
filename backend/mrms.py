"""
MRMS data access: S3 client, file listing, download.

Low-level utilities used by pipeline.py (the primary data pipeline).
Fetch path: disk cache → S3 bucket (noaa-mrms-pds).
"""

from __future__ import annotations

import functools
import logging
import time

import boto3
import numpy as np
from botocore import UNSIGNED
from botocore.config import Config

from . import disk_cache

logger = logging.getLogger(__name__)

BUCKET = "noaa-mrms-pds"
EMPTY_BODY_RETRIES = 2      # NOAA sometimes serves 0 bytes while still writing a key
EMPTY_BODY_DELAY_S = 2.0


@functools.lru_cache(maxsize=1)
def _s3_client():
    return boto3.client(
        "s3", region_name="us-east-1", config=Config(signature_version=UNSIGNED)
    )


def list_latest_files(product: str, count: int = 10) -> list[str]:
    """
    List the most recent GRIB2 files for `product` in the MRMS S3 bucket.

    Scans today first, then yesterday, accumulating until we have `count`
    files so we span across the UTC day boundary.
    Returns up to `count` keys sorted newest-first.
    """
    from datetime import datetime, timedelta, timezone

    s3 = _s3_client()
    paginator = s3.get_paginator("list_objects_v2")
    now = datetime.now(timezone.utc)

    all_keys: list[str] = []
    for delta in range(3):
        day = now - timedelta(days=delta)
        date_str = day.strftime("%Y%m%d")
        prefix = f"{product}/{date_str}/"

        for page in paginator.paginate(Bucket=BUCKET, Prefix=prefix):
            for obj in page.get("Contents", []):
                key = obj["Key"]
                if key.endswith(".grib2.gz"):
                    all_keys.append(key)

        if len(all_keys) >= count:
            break

    all_keys.sort(reverse=True)
    return all_keys[:count]


def list_keys_since(product: str, since) -> list[str]:
    """List GRIB2 keys for *product* whose stamp is strictly after *since*.

    *since* is a timezone-aware UTC datetime. Uses ``StartAfter`` so each call
    only returns the recent tail of the day's listing (a handful of keys) rather
    than the whole day. Walks every UTC date from *since* to now. Returns keys
    sorted oldest-first.
    """
    from datetime import datetime, timedelta, timezone

    s3 = _s3_client()
    paginator = s3.get_paginator("list_objects_v2")
    now = datetime.now(timezone.utc)
    name = product.split("/")[-1]
    since_stamp = since.strftime("%Y%m%d-%H%M%S")

    keys: list[str] = []
    day = since.date()
    while day <= now.date():
        date_str = day.strftime("%Y%m%d")
        prefix = f"{product}/{date_str}/"
        kwargs = {"Bucket": BUCKET, "Prefix": prefix}
        if day == since.date():
            kwargs["StartAfter"] = f"{prefix}MRMS_{name}_{since_stamp}"
        for page in paginator.paginate(**kwargs):
            for obj in page.get("Contents", []):
                key = obj["Key"]
                if key.endswith(".grib2.gz"):
                    keys.append(key)
        day += timedelta(days=1)

    keys.sort()
    return keys


class S3KeyNotFound(Exception):
    """Raised when an S3 key does not exist (yet), or is not cached offline."""


def fetch_raw(s3_key: str, allow_download: bool = True) -> bytes:
    """
    Get raw compressed .grib2.gz bytes for a key.
    Checks disk cache first, falls back to S3 download (unless
    *allow_download* is False, e.g. DEV_MODE offline rebuilds).
    Raises S3KeyNotFound if the key doesn't exist in the bucket.

    An empty body (read while NOAA is still writing the object) is retried
    ``EMPTY_BODY_RETRIES`` times, never cached, and finally reported as
    S3KeyNotFound so callers treat it as "not available yet".
    """
    cached = disk_cache.get(s3_key)
    if cached:  # an empty cached file is never valid
        return cached
    if not allow_download:
        raise S3KeyNotFound(s3_key)

    logger.info("Downloading s3://%s/%s", BUCKET, s3_key)
    s3 = _s3_client()
    compressed = b""
    for attempt in range(1 + EMPTY_BODY_RETRIES):
        try:
            response = s3.get_object(Bucket=BUCKET, Key=s3_key)
        except s3.exceptions.NoSuchKey:
            raise S3KeyNotFound(s3_key)
        compressed = response["Body"].read()
        if compressed:
            break
        logger.warning("Empty body for %s (attempt %d)", s3_key, attempt + 1)
        if attempt < EMPTY_BODY_RETRIES:
            time.sleep(EMPTY_BODY_DELAY_S)
    if not compressed:
        raise S3KeyNotFound(s3_key)
    logger.info("Downloaded %d bytes", len(compressed))

    disk_cache.put(s3_key, compressed)
    return compressed


# ── Helpers ───────────────────────────────────────────────────────────────────


def mask_sentinel_values(data: np.ndarray, threshold: float = -30.0) -> np.ndarray:
    """Replace MRMS sentinel values (e.g. -999) with NaN, in-place."""
    data[data < threshold] = np.nan
    return data


