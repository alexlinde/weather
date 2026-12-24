"""Sentry error monitoring, tracing and logs.

``init_sentry()`` is a no-op unless ``SENTRY_DSN`` is set, so tests and local dev
send nothing. Call it once, as early as possible (``main.py`` does, right after
loading ``.env``). See docs/CLOUD.md (Monitoring).
"""

from __future__ import annotations

import logging
import os
import re
import traceback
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


# ── API key redaction ───────────────────────────────────────────────────────

REDACTED = "REDACTED"
_SECRET_ENV = ("WU_API_KEY", "MAPTILER_API_KEY", "STADIA_API_KEY")
_SECRET_PARAM = re.compile(r"((?:api_?key|access_token|token|key)=)[^&\s\"'<>#)]+", re.IGNORECASE)


def redact(text: str) -> str:
    """``text`` without API keys: the configured keys' values anywhere, and the value
    of any key / token query parameter."""
    for name in _SECRET_ENV:
        value = os.getenv(name, "").strip()
        if len(value) >= 8:  # never a short placeholder that could match ordinary text
            text = text.replace(value, REDACTED)
    return _SECRET_PARAM.sub(rf"\1{REDACTED}", text) if "=" in text else text


def _redact_arg(arg: Any) -> Any:
    """A log argument, replaced by its redacted text only if that differs (httpx passes URL objects)."""
    if arg is None or isinstance(arg, (int, float)):
        return arg
    text = str(arg)
    clean = redact(text)
    return arg if clean == text else clean


def redact_deep(value: Any) -> Any:
    """``value`` (JSON-like) with every string redacted."""
    if isinstance(value, str):
        return redact(value)
    if isinstance(value, dict):
        return {k: redact_deep(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return type(value)(redact_deep(v) for v in value)
    return value


def install_log_redaction() -> None:
    """Redact API keys in every log record as it is created, whatever logger or handler
    it goes to (httpx logs each request's full URL at INFO; tracebacks quote URLs too)."""
    base = logging.getLogRecordFactory()
    if getattr(base, "redacts", False):
        return

    def factory(*args: Any, **kwargs: Any) -> logging.LogRecord:
        record = base(*args, **kwargs)
        try:
            if isinstance(record.msg, (str, Exception)):
                record.msg = _redact_arg(record.msg)
            # Args stay separate: uvicorn's access formatter unpacks them.
            if isinstance(record.args, dict):
                record.args = {k: _redact_arg(v) for k, v in record.args.items()}
            elif record.args:
                record.args = tuple(_redact_arg(a) for a in record.args)
            if record.exc_info and record.exc_info[0] is not None:
                # Formatters reuse exc_text instead of formatting the exception themselves.
                record.exc_text = redact("".join(traceback.format_exception(*record.exc_info)).rstrip())
        except Exception:  # noqa: BLE001 - logging must never fail; drop the text rather than leak it
            record.msg, record.args, record.exc_info = "(log message could not be redacted)", (), None
        return record

    factory.redacts = True  # type: ignore[attr-defined]
    logging.setLogRecordFactory(factory)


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
        before_send=lambda event, _hint: redact_deep(event),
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
