"""/api/config minAppVersion: from MIN_APP_VERSION; unset, empty or malformed -> null."""

import logging

import pytest
from fastapi.testclient import TestClient

from backend import main


def _get(monkeypatch, value):
    if value is None:
        monkeypatch.delenv("MIN_APP_VERSION", raising=False)
    else:
        monkeypatch.setenv("MIN_APP_VERSION", value)
    r = TestClient(main.app).get("/api/config")
    assert r.status_code == 200
    return r.json()


def test_set(monkeypatch):
    assert _get(monkeypatch, "1.2.0")["minAppVersion"] == "1.2.0"
    assert _get(monkeypatch, " 2 ")["minAppVersion"] == "2"


@pytest.mark.parametrize("value", [None, "", "  "])
def test_unset_or_empty(monkeypatch, value):
    assert _get(monkeypatch, value)["minAppVersion"] is None


@pytest.mark.parametrize("value", ["abc", "1.2.x", "v1.2", "1..2", "1.2.", "1.2.0-beta"])
def test_malformed_is_null_and_warns(monkeypatch, caplog, value):
    main._warned_min_version.discard(value)
    with caplog.at_level(logging.WARNING):
        assert _get(monkeypatch, value)["minAppVersion"] is None
    assert "MIN_APP_VERSION" in caplog.text


def test_other_keys_kept(monkeypatch):
    cfg = _get(monkeypatch, "1.0")
    assert {"stadia_api_key", "maptiler_api_key", "default_station"} <= cfg.keys()
