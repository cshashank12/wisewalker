"""Shared API test fixtures.

``client`` is a ``TestClient`` over a fresh app backed by its own SQLite file, so tests never
share state. Task 6+ API tests can ``from conftest import register_and_auth`` (or use the
``auth_headers`` fixture) to get an authenticated user in one line. App modules are imported
lazily so a broken import cannot take down unrelated unit-test collection.
"""

import pytest

TEST_JWT_SECRET = "pytest-only-jwt-secret-0123456789-abcdef"  # >= 32 chars: no weak-key warnings
DEFAULT_EMAIL = "user@example.com"
DEFAULT_PASSWORD = "correct-horse-battery"


@pytest.fixture
def jwt_secret(monkeypatch):
    from app.config import get_settings

    monkeypatch.setenv("JWT_SECRET", TEST_JWT_SECRET)
    get_settings.cache_clear()
    yield TEST_JWT_SECRET
    get_settings.cache_clear()


@pytest.fixture
def fast_bcrypt(monkeypatch):
    """bcrypt's minimum cost factor keeps the suite fast; production uses the module default."""
    from app.security import auth

    monkeypatch.setattr(auth, "BCRYPT_ROUNDS", 4)


@pytest.fixture
def settings(jwt_secret, tmp_path):
    from app.config import Settings

    return Settings(jwt_secret=jwt_secret, database_url=f"sqlite:///{tmp_path / 'walkwise-test.db'}")


@pytest.fixture
def client(settings, fast_bcrypt):
    from app.main import create_app
    from fastapi.testclient import TestClient

    with TestClient(create_app(settings)) as test_client:
        yield test_client


def register_and_auth(client, email: str = DEFAULT_EMAIL, password: str = DEFAULT_PASSWORD) -> dict[str, str]:
    """Register a user and return ready-to-use ``Authorization`` headers for them."""
    response = client.post("/api/v1/auth/register", json={"email": email, "password": password})
    assert response.status_code == 201, response.text
    return {"Authorization": f"Bearer {response.json()['access_token']}"}


@pytest.fixture
def auth_headers(client):
    return register_and_auth(client)
