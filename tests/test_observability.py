"""Sentry setup: off without a DSN, and the production/development trace sampler."""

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
