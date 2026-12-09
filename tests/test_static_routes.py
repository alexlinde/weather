"""ExpoStaticFiles: extensionless routes resolve to the export's <route>.html."""

from fastapi import FastAPI
from fastapi.testclient import TestClient

from backend.main import ExpoStaticFiles


def _client(tmp_path):
    (tmp_path / "index.html").write_text("home")
    (tmp_path / "locations.html").write_text("locations")
    (tmp_path / "_expo").mkdir()
    (tmp_path / "_expo" / "app.js").write_text("js")
    (tmp_path / "_expo" / "static").mkdir()
    (tmp_path / "_expo" / "static" / "index-abc123.js").write_text("bundle")
    app = FastAPI()
    app.mount("/", ExpoStaticFiles(directory=tmp_path, html=True), name="web")
    return TestClient(app)


def test_root_and_route_html(tmp_path):
    c = _client(tmp_path)
    assert c.get("/").text == "home"
    assert c.get("/locations").text == "locations"
    assert c.get("/locations/").text == "locations"
    assert c.get("/_expo/app.js").text == "js"


def test_missing_paths_still_404(tmp_path):
    c = _client(tmp_path)
    assert c.get("/nope").status_code == 404
    assert c.get("/missing.js").status_code == 404


def test_cache_headers(tmp_path):
    c = _client(tmp_path)
    for url in ("/", "/locations", "/index.html"):
        assert c.get(url).headers["cache-control"] == "no-cache", url
    hashed = c.get("/_expo/static/index-abc123.js")
    assert hashed.text == "bundle"
    assert "immutable" in hashed.headers["cache-control"]
    assert "cache-control" not in c.get("/_expo/app.js").headers
