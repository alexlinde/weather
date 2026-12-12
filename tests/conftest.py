"""Test-wide defaults: no forecast/observation logging unless a test enables it."""

import os

os.environ["FORECAST_LOG"] = "0"
