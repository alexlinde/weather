"""Ground height grid and the terrain endpoint."""

import numpy as np
import pytest
from fastapi.testclient import TestClient

from backend import main, terrain
from backend.volume import section_line


@pytest.mark.parametrize("name, lat, lon, known, tol", [
    ("Truckee", 39.328, -120.183, 1773, 60),
    ("Lake Tahoe", 39.10, -120.03, 1897, 20),
    ("Denver airport", 39.86, -104.67, 1655, 25),
    ("Leadville", 39.25, -106.29, 3096, 60),
    ("Oklahoma City airport", 35.39, -97.60, 395, 25),
    ("Miami", 25.79, -80.29, 2, 20),
    ("Atlantic", 35.0, -70.0, 0, 0),
])
def test_known_heights(name, lat, lon, known, tol):
    assert terrain.heights_m([lat], [lon])[0] == pytest.approx(known, abs=tol)


def test_grid_matches_the_radar_grid():
    g = terrain._grid()
    assert g.shape == (3500, 7000) and g.dtype == np.uint8


def test_interpolates_between_cells_and_clamps_off_the_grid(monkeypatch):
    monkeypatch.setattr(terrain, "_grid", lambda: np.array([[0, 100], [200, 255]], dtype=np.uint8))
    n, w = terrain.NORTH, terrain.WEST
    out = terrain.heights_m([n, n, n - 0.01, n - 0.005, n + 5, n - 5], [w, w + 0.005, w + 0.01, w, w - 5, w + 5])
    assert out == pytest.approx([0, 1000, 5100, 2000, 0, 5100], abs=1e-6)


def test_terrain_endpoint_matches_the_slice_columns():
    c = TestClient(main.app)
    line = dict(lat1=39.6, lon1=-121.2, lat2=39.1, lon2=-119.4)  # across the Sierra crest
    r = c.get("/api/radar/terrain", params=line)
    lats, _, length = section_line(*line.values())
    assert r.status_code == 200 and r.headers["cache-control"] == "public, max-age=86400"
    body = r.json()
    assert len(body["heights_m"]) == len(lats) and body["length_km"] == pytest.approx(length)
    assert max(body["heights_m"]) > 2200 and min(body["heights_m"]) < 1500
    assert len(c.get("/api/radar/terrain", params={**line, "lat2": 39.6, "lon2": -121.2}).json()["heights_m"]) == 1
    assert c.get("/api/radar/terrain", params={**line, "lat2": 30.0}).status_code == 400
    assert c.get("/api/radar/terrain", params={**line, "lat2": 95.0}).status_code == 422
