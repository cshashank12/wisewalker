"""Tests for PostgreSQL URL/dialect helpers, readiness checks, security headers, and SPA static serving."""

from datetime import UTC, date, datetime
from unittest.mock import MagicMock

import pytest
from app.config import Settings
from app.main import create_app
from app.storage.database import Database, detect_backend, normalize_postgres_url
from app.storage.dialect import adapt_sql, from_db_date, from_db_datetime, to_db_date, to_db_datetime
from fastapi.testclient import TestClient

TEST_SECRET = "cloud-readiness-test-secret-0123456789-abc"


@pytest.mark.parametrize(
    ("url", "expected"),
    [
        ("postgresql://u:p@host:5432/walkwise", "postgresql://u:p@host:5432/walkwise"),
        ("postgres://u:p@host:5432/walkwise?sslmode=require", "postgresql://u:p@host:5432/walkwise?sslmode=require"),
        ("postgresql+psycopg://u:p@/db?host=/cloudsql/p:r:i", "postgresql://u:p@/db?host=/cloudsql/p:r:i"),
    ],
)
def test_normalize_postgres_url_accepts_common_schemes(url, expected):
    assert normalize_postgres_url(url) == expected
    assert detect_backend(url) == "postgres"


@pytest.mark.parametrize("url", ["sqlite:///:memory:", "sqlite:///./walkwise.db", "sqlite://"])
def test_detect_backend_sqlite(url):
    assert detect_backend(url) == "sqlite"


@pytest.mark.parametrize("url", ["mysql://h/db", "postgresql://", "postgres://", "walkwise.db"])
def test_detect_backend_rejects_invalid_urls(url):
    with pytest.raises(ValueError):
        detect_backend(url)


def test_database_postgres_initializes_lazily():
    db = Database("postgres://u:p@unreachable.invalid:5432/walkwise")
    assert db.backend == "postgres"
    assert db.path is None
    db.close()


def test_dialect_helpers_handle_postgres_style_connection():
    fake_pg = MagicMock()
    assert adapt_sql(fake_pg, "SELECT * FROM users WHERE id = ? AND email = ?") == (
        "SELECT * FROM users WHERE id = %s AND email = %s"
    )
    now = datetime(2026, 12, 26, 10, 0, tzinfo=UTC)
    assert isinstance(to_db_datetime(fake_pg, now), datetime)
    assert from_db_datetime(now.replace(tzinfo=None)) == now
    assert from_db_datetime(now.isoformat()) == now

    today = date(2026, 12, 26)
    assert to_db_date(fake_pg, today) == today
    assert from_db_date(today) == today
    assert from_db_date("2026-12-26") == today


def test_health_ready_and_security_headers(client):
    response = client.get("/api/v1/health/ready")
    assert response.status_code == 200
    assert response.json() == {"status": "ok"}
    assert response.headers.get("x-content-type-options") == "nosniff"
    assert response.headers.get("referrer-policy") == "strict-origin-when-cross-origin"


def test_health_ready_returns_503_when_database_fails(client, monkeypatch):
    def boom():
        raise RuntimeError("connection lost")

    monkeypatch.setattr(client.app.state.db, "ping", boom)
    response = client.get("/api/v1/health/ready")
    assert response.status_code == 503
    assert response.json()["error"]["code"] == "DB_UNAVAILABLE"


def test_spa_static_serving_and_api_404_isolation(tmp_path):
    static_dir = tmp_path / "dist"
    assets_dir = static_dir / "assets"
    assets_dir.mkdir(parents=True)
    (static_dir / "index.html").write_text("<html><body>WalkWise SPA</body></html>", encoding="utf-8")
    (assets_dir / "app-abc123.js").write_text("console.log('walkwise');", encoding="utf-8")
    (tmp_path / "secret.txt").write_text("do-not-leak", encoding="utf-8")

    settings = Settings(
        jwt_secret=TEST_SECRET,
        database_url=f"sqlite:///{tmp_path / 'spa.db'}",
        static_dir=str(static_dir),
    )
    with TestClient(create_app(settings)) as spa_client:
        root = spa_client.get("/")
        assert root.status_code == 200
        assert "WalkWise SPA" in root.text
        assert root.headers.get("cache-control") == "no-cache"

        deep_route = spa_client.get("/today")
        assert deep_route.status_code == 200
        assert "WalkWise SPA" in deep_route.text

        asset = spa_client.get("/assets/app-abc123.js")
        assert asset.status_code == 200
        assert "walkwise" in asset.text
        assert "immutable" in asset.headers.get("cache-control", "")

        traversal = spa_client.get("/%2e%2e/secret.txt")
        assert "do-not-leak" not in traversal.text

        missing_api = spa_client.get("/api/v1/does-not-exist")
        assert missing_api.status_code == 404
        assert missing_api.json()["error"]["code"] == "NOT_FOUND"

        unknown_api_root = spa_client.get("/api/unknown")
        assert unknown_api_root.status_code == 404
        assert unknown_api_root.json()["error"]["code"] == "NOT_FOUND"

        health = spa_client.get("/api/v1/health")
        assert health.status_code == 200
        assert health.json() == {"status": "ok"}
