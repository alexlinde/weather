"""Test-wide defaults: no forecast/observation logging unless a test enables it."""

import os

import pytest

os.environ["FORECAST_LOG"] = "0"


@pytest.fixture(autouse=True)
def _no_freezing_level_download(monkeypatch):
    """The freezing level is fetched from NOAA on use: tests never do (test_coverage.py brings its own files)."""
    from backend import freezing

    monkeypatch.setattr(freezing, "_refresh", lambda: None)
