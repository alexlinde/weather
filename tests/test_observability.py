"""Sentry setup: off without a DSN, and the production/development trace sampler."""

import io
import logging

import httpx
import pytest

from backend import observability


def _ctx(path):
    return {"asgi_scope": {"path": path}, "transaction_context": {"name": f"GET {path}"}}


def test_init_skipped_without_dsn(monkeypatch):
    monkeypatch.delenv("SENTRY_DSN", raising=False)
    assert observability.init_sentry() is False


def test_environment_and_release(monkeypatch):
    monkeypatch.delenv("SENTRY_ENVIRONMENT", raising=False)
    monkeypatch.delenv("DEV_MODE", raising=False)
    assert observability.environment() == "production"
    monkeypatch.setenv("DEV_MODE", "1")
    assert observability.environment() == "development"
    monkeypatch.setenv("SENTRY_ENVIRONMENT", "staging")
    assert observability.environment() == "staging"
    monkeypatch.delenv("SENTRY_RELEASE", raising=False)
    monkeypatch.setenv("GIT_SHA", "abc1234")
    assert observability.release() == "abc1234"
    monkeypatch.setenv("SENTRY_RELEASE", "r1")
    assert observability.release() == "r1"


@pytest.mark.parametrize(
    "path,rate",
    [
        ("/api/weather/current", 0.1),
        ("/api/alerts/active", 0.1),
        ("/api/push/register", 0.1),
        ("/api/radar/nowcast", 0.1),
        ("/api/radar/composite-raw/2026/5/3/4.bin", 0.0),
        ("/api/radar/overview-raw", 0.0),
        ("/api/basemap/streets-v2-dark/3/1/2.png", 0.0),
        ("/health", 0.0),
        ("/index.html", 0.0),
    ],
)
def test_sampler_production(monkeypatch, path, rate):
    monkeypatch.delenv("SENTRY_ENVIRONMENT", raising=False)
    monkeypatch.delenv("DEV_MODE", raising=False)
    assert observability.traces_sampler(_ctx(path)) == rate


def test_sampler_development_samples_everything(monkeypatch):
    monkeypatch.setenv("DEV_MODE", "1")
    monkeypatch.delenv("SENTRY_ENVIRONMENT", raising=False)
    assert observability.traces_sampler(_ctx("/api/radar/composite-raw/x")) == 1.0


def test_sampler_falls_back_to_span_name(monkeypatch):
    monkeypatch.delenv("DEV_MODE", raising=False)
    monkeypatch.delenv("SENTRY_ENVIRONMENT", raising=False)
    assert observability.traces_sampler({"transaction_context": {"name": "GET /api/weather/forecast"}}) == 0.1


# ── API key redaction ────────────────────────────────────────────────────────

KEY = "0123456789abcdef0123456789abcdef"


@pytest.fixture
def redacting(monkeypatch):
    monkeypatch.setenv("WU_API_KEY", KEY)
    before = logging.getLogRecordFactory()
    logging.setLogRecordFactory(logging.LogRecord)
    observability.install_log_redaction()
    stream = io.StringIO()
    handler = logging.StreamHandler(stream)
    log = logging.getLogger("redaction-test")
    log.addHandler(handler)
    log.setLevel(logging.INFO)
    log.propagate = False
    yield log, stream
    log.removeHandler(handler)
    logging.setLogRecordFactory(before)


def test_httpx_style_request_line_is_redacted(redacting):
    log, out = redacting
    url = httpx.URL(f"https://api.weather.com/v2/pws?stationId=X&apiKey={KEY}&units=e")
    log.info('HTTP Request: %s %s "%s %d %s"', "GET", url, "HTTP/1.1", 200, "OK")
    assert out.getvalue() == (
        "HTTP Request: GET https://api.weather.com/v2/pws?stationId=X&apiKey=REDACTED&units=e "
        '"HTTP/1.1 200 OK"\n'
    )


def test_unknown_keys_in_urls_and_known_keys_anywhere_are_redacted(redacting):
    log, out = redacting
    log.info("tile https://api.maptiler.com/1/2.png?key=abcXYZ done")
    log.info("header %(h)s", {"h": f"Bearer {KEY}"})
    assert out.getvalue() == (
        "tile https://api.maptiler.com/1/2.png?key=REDACTED done\nheader Bearer REDACTED\n"
    )


def test_tracebacks_are_redacted(redacting):
    log, out = redacting
    try:
        raise ValueError(f"401 for url 'https://x.test/?apiKey={KEY}'")
    except ValueError:
        log.exception("fetch failed")
    assert KEY not in out.getvalue()
    assert "ValueError: 401 for url 'https://x.test/?apiKey=REDACTED'" in out.getvalue()


def test_clean_records_are_untouched(redacting):
    log, out = redacting
    log.info("%s took %.1fs, %d frames", "refresh", 1.25, 3)
    assert out.getvalue() == "refresh took 1.2s, 3 frames\n"


def test_uvicorn_access_args_keep_their_shape(redacting):
    record = logging.getLogger("uvicorn.access").makeRecord(
        "uvicorn.access", logging.INFO, "f", 1, '%s - "%s %s HTTP/%s" %d',
        ("1.2.3.4:5", "GET", f"/x?key={KEY}", "1.1", 200), None,
    )
    assert record.args == ("1.2.3.4:5", "GET", "/x?key=REDACTED", "1.1", 200)


def test_sentry_events_are_redacted(monkeypatch):
    monkeypatch.setenv("WU_API_KEY", KEY)
    event = {"exception": {"values": [{"value": f"url ?apiKey={KEY}", "n": 1}]}, "tags": [KEY]}
    assert observability.redact_deep(event) == {
        "exception": {"values": [{"value": "url ?apiKey=REDACTED", "n": 1}]}, "tags": ["REDACTED"],
    }
