"""Sentry error monitoring, tracing and logs.

``init_sentry()`` is a no-op unless ``SENTRY_DSN`` is set, so tests and local dev
send nothing. Call it once, as early as possible (``main.py`` does, right after
loading ``.env``). See docs/CLOUD.md (Monitoring).
"""

from __future__ import annotations

import logging
import os
from typing import Any

logger = logging.getLogger(__name__)

# Production trace sample rate for API endpoints worth tracing.
API_TRACE_RATE = 0.1

# Prefixes (exact path or path + "/...") traced in production at API_TRACE_RATE.
_TRACED_PREFIXES = (
    "/api/weather",
    "/api/alerts",
    "/api/push",
    "/api/radar/nowcast",
)


def _dev_mode() -> bool:
    return os.getenv("DEV_MODE", "").lower() in ("1", "true", "yes")


def environment() -> str:
    return os.getenv("SENTRY_ENVIRONMENT") or ("development" if _dev_mode() else "production")


def release() -> str | None:
    return os.getenv("SENTRY_RELEASE") or os.getenv("GIT_SHA") or None


def _request_path(sampling_context: dict[str, Any]) -> str:
    scope = sampling_context.get("asgi_scope") or {}
    path = scope.get("path")
    if path:
        return str(path)
    # Fallback: span name is "GET /api/..." style.
    name = (sampling_context.get("transaction_context") or {}).get("name") or ""
    return name.split(" ", 1)[-1]


def traces_sampler(sampling_context: dict[str, Any]) -> float:
    """1.0 in development; in production 0.1 for the weather/alerts/push/nowcast
    APIs and 0 for everything else (radar tiles and ``*-raw`` bytes, overview,
    motion, ``/api/basemap``, static files, ``/health``, other endpoints)."""
    if environment() == "development":
        return 1.0
    path = _request_path(sampling_context)
    for prefix in _TRACED_PREFIXES:
        if path == prefix or path.startswith(prefix + "/"):
            return API_TRACE_RATE
    return 0.0


def init_sentry() -> bool:
    """Initialise Sentry if ``SENTRY_DSN`` is set. Returns whether it did."""
    dsn = os.getenv("SENTRY_DSN", "").strip()
    if not dsn:
        return False

    import sentry_sdk
    from sentry_sdk.integrations.logging import LoggingIntegration

    sentry_sdk.init(
        dsn=dsn,
        environment=environment(),
        release=release(),
        traces_sampler=traces_sampler,
        # SDK 3.x replaced send_default_pii with data_collection. Match
        # send_default_pii=False: no user identity / IPs, no request bodies,
        # sensitive header / cookie / query values scrubbed.
        data_collection={
            "user_info": False,
            "http_bodies": [],
            "stack_frame_variables": {"mode": "denylist"},
            "http_headers": {
                "request": {
                    "mode": "denylist",
                    "terms": ["forwarded", "-ip", "remote-", "via", "-user"],
                },
            },
            "cookies": {
                "mode": "denylist",
                "terms": ["forwarded", "-ip", "remote-", "via", "-user"],
            },
            "url_query_params": {
                "mode": "denylist",
                "terms": ["forwarded", "-ip", "remote-", "via", "-user"],
            },
        },
        # SDK 3.x has no enable_logs: the logging integration sends Sentry logs
        # (WARNING and up; INFO stays a breadcrumb only), and ERROR records
        # (logger.exception in the pollers / refresh task) become issues.
        integrations=[
            LoggingIntegration(
                level=logging.WARNING,
                breadcrumb_level=logging.INFO,
                event_level=logging.ERROR,
            ),
        ],
    )
    logger.info("Sentry enabled (environment=%s, release=%s)", environment(), release())
    return True
