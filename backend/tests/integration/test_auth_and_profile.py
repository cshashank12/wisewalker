import os
import subprocess
import sys
from datetime import UTC, datetime, timedelta
from pathlib import Path

import jwt
import pytest
from app.api.v1.errors import AppError
from app.config import get_settings
from app.domain.pitss_fitt import age_adjusted_brisk_speed
from app.domain.types import LifestyleLevel, Sex
from app.domain.weight_predictor import calculate_bmr, calculate_tdee
from app.main import create_app
from app.security.auth import create_token, decode_token, hash_password, verify_password
from conftest import DEFAULT_EMAIL, DEFAULT_PASSWORD, register_and_auth
from fastapi.testclient import TestClient
from pydantic import ValidationError

BACKEND_DIR = Path(__file__).resolve().parents[2]
OTHER_SECRET = "some-other-signing-secret-0123456789-xyz"

PROFILE = {
    "display_name": "Asha",
    "age": 41,
    "sex": "female",
    "height_cm": 165.0,
    "starting_weight_kg": 82.0,
    "target_weight_kg": 72.0,
    "primary_goal": "weight_loss",
    "lifestyle_level": "sedentary",
}


def profile(**overrides):
    return {**PROFILE, **overrides}


def bearer(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def assert_error(response, status: int, code: str) -> dict:
    assert response.status_code == status, response.text
    body = response.json()
    assert set(body) == {"error"}
    error = body["error"]
    assert set(error) == {"code", "message", "details"}
    assert error["code"] == code
    assert isinstance(error["message"], str) and error["message"]
    assert isinstance(error["details"], list)
    return error


def register(client, email=DEFAULT_EMAIL, password=DEFAULT_PASSWORD):
    return client.post("/api/v1/auth/register", json={"email": email, "password": password})


def forge(settings, user_id: str, token_type: str, *, expires_in: timedelta, secret: str | None = None) -> str:
    now = datetime.now(UTC)
    claims = {"sub": user_id, "type": token_type, "iat": now - timedelta(hours=1), "exp": now + expires_in}
    return jwt.encode(claims, secret or settings.jwt_secret, algorithm=settings.jwt_algorithm)


def user_id_of(client, headers) -> str:
    return client.get("/api/v1/auth/me", headers=headers).json()["id"]


def delete_user(client, user_id: str) -> None:
    with client.app.state.db.session() as conn:
        conn.execute("DELETE FROM users WHERE id = ?", (user_id,))


# --- health & error envelope -------------------------------------------------


def test_health_returns_ok(client):
    response = client.get("/api/v1/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


def test_unknown_route_uses_error_envelope(client):
    assert_error(client.get("/api/v1/nope"), 404, "NOT_FOUND")


def test_wrong_method_uses_error_envelope(client):
    assert_error(client.delete("/api/v1/health"), 405, "METHOD_NOT_ALLOWED")


def test_malformed_json_is_a_validation_error(client):
    response = client.post("/api/v1/auth/login", content="{not json", headers={"Content-Type": "application/json"})
    assert_error(response, 422, "VALIDATION_ERROR")


def test_validation_details_name_the_field_without_echoing_input(client):
    response = client.post("/api/v1/auth/register", json={"email": "a@example.com", "password": "hunter2"})
    error = assert_error(response, 422, "VALIDATION_ERROR")
    assert error["details"][0]["loc"] == ["body", "password"]
    assert set(error["details"][0]) == {"loc", "message", "type"}
    assert "hunter2" not in response.text


def test_app_error_and_unhandled_exception_use_error_envelope(settings, fast_bcrypt):
    app = create_app(settings)

    @app.get("/teapot")
    def teapot():
        raise AppError(418, "TEAPOT", "Short and stout.", details=[{"spout": True}])

    @app.get("/boom")
    def boom():
        raise RuntimeError("database password is hunter2")

    with TestClient(app, raise_server_exceptions=False) as client:
        error = assert_error(client.get("/teapot"), 418, "TEAPOT")
        assert error["details"] == [{"spout": True}]
        crashed = client.get("/boom")
        assert_error(crashed, 500, "INTERNAL_ERROR")
        assert "hunter2" not in crashed.text


# --- registration ------------------------------------------------------------


def test_register_creates_user_and_returns_tokens(client, settings):
    response = register(client, "  New.User@Example.COM ")
    assert response.status_code == 201
    body = response.json()
    assert body["token_type"] == "bearer"
    assert body["user"]["email"] == "new.user@example.com"
    assert body["user"]["has_profile"] is False
    assert decode_token(body["access_token"], "access", settings) == body["user"]["id"]
    assert decode_token(body["refresh_token"], "refresh", settings) == body["user"]["id"]
    assert "password" not in response.text


def test_register_stores_only_a_bcrypt_hash(client):
    register(client, password="correct-horse-battery")
    with client.app.state.db.session() as conn:
        stored = conn.execute("SELECT password_hash FROM users").fetchone()[0]
    assert stored.startswith("$2") and "correct-horse-battery" not in stored


def test_register_duplicate_email_conflicts_case_insensitively(client):
    assert register(client, "dup@example.com").status_code == 201
    assert_error(register(client, "DUP@example.com"), 409, "EMAIL_EXISTS")


@pytest.mark.parametrize("password", ["1234567", "", "x" * 129])
def test_register_rejects_out_of_range_password_length(client, password):
    assert_error(register(client, password=password), 422, "VALIDATION_ERROR")


@pytest.mark.parametrize("password", ["12345678", "x" * 128])
def test_register_accepts_boundary_password_length(client, password):
    assert register(client, password=password).status_code == 201


@pytest.mark.parametrize(
    "email",
    [
        "",
        "plainaddress",
        "a@b",
        "a@@example.com",
        "a b@example.com",
        "@example.com",
        "a@.com",
        "a@example..com",
        ".a@example.com",
        "a.@example.com",
        "a..b@example.com",
        "a@-example.com",
        "a@exa_mple.com",
        "user@example\u212a.com",
        "x" * 65 + "@example.com",
        "a@" + "x" * 250 + ".com",
    ],
)
def test_register_rejects_invalid_email(client, email):
    assert_error(register(client, email), 422, "VALIDATION_ERROR")


def test_register_rejects_non_string_email_and_missing_body(client):
    assert_error(client.post("/api/v1/auth/register", json={"email": 5, "password": "long-enough-pw"}), 422, "VALIDATION_ERROR")
    assert_error(client.post("/api/v1/auth/register"), 422, "VALIDATION_ERROR")


# --- login -------------------------------------------------------------------


def test_login_returns_tokens_and_user(client, settings):
    registered = register(client).json()
    response = client.post("/api/v1/auth/login", json={"email": DEFAULT_EMAIL.upper(), "password": DEFAULT_PASSWORD})
    assert response.status_code == 200
    body = response.json()
    assert body["token_type"] == "bearer"
    assert body["user"] == {"id": registered["user"]["id"], "email": DEFAULT_EMAIL, "has_profile": False}
    assert decode_token(body["access_token"], "access", settings) == registered["user"]["id"]


def test_login_wrong_password_and_unknown_email_are_indistinguishable(client):
    register(client)
    wrong = client.post("/api/v1/auth/login", json={"email": DEFAULT_EMAIL, "password": "not-the-password"})
    unknown = client.post("/api/v1/auth/login", json={"email": "ghost@example.com", "password": DEFAULT_PASSWORD})
    wrong_error = assert_error(wrong, 401, "INVALID_CREDENTIALS")
    unknown_error = assert_error(unknown, 401, "INVALID_CREDENTIALS")
    assert wrong_error == unknown_error


def test_login_short_wrong_password_is_still_invalid_credentials(client):
    register(client)
    response = client.post("/api/v1/auth/login", json={"email": DEFAULT_EMAIL, "password": "x"})
    assert_error(response, 401, "INVALID_CREDENTIALS")


def test_long_passwords_are_fully_significant_beyond_bcrypt_72_byte_limit(client):
    shared = "a" * 72
    register(client, password=shared + "X" * 20)
    assert client.post("/api/v1/auth/login", json={"email": DEFAULT_EMAIL, "password": shared + "X" * 20}).status_code == 200
    other = client.post("/api/v1/auth/login", json={"email": DEFAULT_EMAIL, "password": shared + "Y" * 20})
    assert_error(other, 401, "INVALID_CREDENTIALS")


def test_has_profile_is_true_on_login_once_onboarded(client):
    headers = register_and_auth(client)
    assert client.put("/api/v1/profile", json=profile(), headers=headers).status_code == 200
    response = client.post("/api/v1/auth/login", json={"email": DEFAULT_EMAIL, "password": DEFAULT_PASSWORD})
    assert response.json()["user"]["has_profile"] is True


# --- refresh -----------------------------------------------------------------


def test_refresh_rotates_tokens(client, settings):
    registered = register(client).json()
    response = client.post("/api/v1/auth/refresh", json={"refresh_token": registered["refresh_token"]})
    assert response.status_code == 200
    body = response.json()
    assert set(body) == {"access_token", "refresh_token", "token_type"}
    assert body["token_type"] == "bearer"
    assert body["access_token"] != registered["access_token"]
    assert body["refresh_token"] != registered["refresh_token"]
    assert decode_token(body["refresh_token"], "refresh", settings) == registered["user"]["id"]
    assert client.get("/api/v1/auth/me", headers=bearer(body["access_token"])).status_code == 200


def test_refresh_rejects_an_access_token(client):
    registered = register(client).json()
    response = client.post("/api/v1/auth/refresh", json={"refresh_token": registered["access_token"]})
    assert_error(response, 401, "INVALID_TOKEN")


def test_refresh_rejects_garbage_expired_and_foreign_tokens(client, settings):
    user_id = register(client).json()["user"]["id"]
    bad_tokens = [
        "not-a-jwt",
        forge(settings, user_id, "refresh", expires_in=timedelta(minutes=-5)),
        forge(settings, user_id, "refresh", expires_in=timedelta(days=1), secret=OTHER_SECRET),
        jwt.encode({"sub": user_id, "type": "refresh", "exp": datetime.now(UTC) + timedelta(days=1)}, "", algorithm="none"),
        jwt.encode({"type": "refresh", "exp": datetime.now(UTC) + timedelta(days=1)}, settings.jwt_secret, algorithm="HS256"),
    ]
    for token in bad_tokens:
        assert_error(client.post("/api/v1/auth/refresh", json={"refresh_token": token}), 401, "INVALID_TOKEN")


def test_refresh_rejects_token_of_deleted_user(client):
    registered = register(client).json()
    delete_user(client, registered["user"]["id"])
    response = client.post("/api/v1/auth/refresh", json={"refresh_token": registered["refresh_token"]})
    assert_error(response, 401, "INVALID_TOKEN")


def test_refresh_requires_a_body(client):
    assert_error(client.post("/api/v1/auth/refresh", json={}), 422, "VALIDATION_ERROR")


# --- me & bearer enforcement -------------------------------------------------


def test_me_reflects_onboarding_status(client):
    headers = register_and_auth(client)
    me = client.get("/api/v1/auth/me", headers=headers)
    assert me.status_code == 200
    assert me.json()["email"] == DEFAULT_EMAIL
    assert me.json()["has_profile"] is False
    assert client.put("/api/v1/profile", json=profile(), headers=headers).status_code == 200
    assert client.get("/api/v1/auth/me", headers=headers).json()["has_profile"] is True


def test_me_requires_a_bearer_token(client):
    for headers in ({}, {"Authorization": "Basic dXNlcjpwYXNz"}, {"Authorization": "Bearer"}):
        error = assert_error(client.get("/api/v1/auth/me", headers=headers), 401, "NOT_AUTHENTICATED")
        assert error["details"] == []
    assert client.get("/api/v1/auth/me").headers["www-authenticate"] == "Bearer"


def test_me_rejects_refresh_garbage_and_deleted_user_tokens(client):
    registered = register(client).json()
    assert_error(client.get("/api/v1/auth/me", headers=bearer(registered["refresh_token"])), 401, "INVALID_TOKEN")
    assert_error(client.get("/api/v1/auth/me", headers=bearer("garbage")), 401, "INVALID_TOKEN")
    delete_user(client, registered["user"]["id"])
    assert_error(client.get("/api/v1/auth/me", headers=bearer(registered["access_token"])), 401, "INVALID_TOKEN")


# --- profile -----------------------------------------------------------------


def test_profile_endpoints_require_auth(client):
    assert_error(client.get("/api/v1/profile"), 401, "NOT_AUTHENTICATED")
    assert_error(client.put("/api/v1/profile", json=profile()), 401, "NOT_AUTHENTICATED")


def test_get_profile_before_onboarding_is_404(client, auth_headers):
    assert_error(client.get("/api/v1/profile", headers=auth_headers), 404, "PROFILE_NOT_FOUND")


def test_put_profile_creates_it_with_defaults_and_computed_metrics(client, auth_headers):
    response = client.put("/api/v1/profile", json=profile(), headers=auth_headers)
    assert response.status_code == 200
    body = response.json()
    expected_bmr = calculate_bmr(82.0, 165.0, 41, Sex.FEMALE)
    assert body["bmr"] == pytest.approx(expected_bmr)
    assert body["tdee"] == pytest.approx(calculate_tdee(expected_bmr, LifestyleLevel.SEDENTARY))
    assert body["age_target_brisk_kmh"] == age_adjusted_brisk_speed(41)
    assert body["display_name"] == "Asha"
    assert body["sex"] == "female"
    assert body["primary_goal"] == "weight_loss"
    assert body["lifestyle_level"] == "sedentary"
    assert (body["breakfast_time"], body["lunch_time"], body["dinner_time"]) == ("08:30", "13:30", "20:00")
    assert body["unit_system"] == "metric"
    assert "updated_at" in body
    assert client.get("/api/v1/profile", headers=auth_headers).json() == body


def test_put_profile_updates_existing_profile_and_recomputes(client, auth_headers):
    client.put("/api/v1/profile", json=profile(), headers=auth_headers)
    changed = profile(
        display_name="  Asha R  ",
        age=55,
        sex="male",
        starting_weight_kg=79.5,
        lifestyle_level="moderately_active",
        breakfast_time="07:15",
        unit_system="imperial",
    )
    response = client.put("/api/v1/profile", json=changed, headers=auth_headers)
    assert response.status_code == 200
    body = response.json()
    expected_bmr = calculate_bmr(79.5, 165.0, 55, Sex.MALE)
    assert body["display_name"] == "Asha R"
    assert body["breakfast_time"] == "07:15"
    assert body["unit_system"] == "imperial"
    assert body["bmr"] == pytest.approx(expected_bmr)
    assert body["tdee"] == pytest.approx(calculate_tdee(expected_bmr, LifestyleLevel.MODERATELY_ACTIVE))
    assert body["age_target_brisk_kmh"] == age_adjusted_brisk_speed(55)
    assert client.get("/api/v1/profile", headers=auth_headers).json() == body


def test_put_profile_accepts_numeric_bounds_inclusively(client, auth_headers):
    low = profile(age=13, height_cm=90.0, starting_weight_kg=25.0, target_weight_kg=25.0)
    high = profile(age=110, height_cm=250.0, starting_weight_kg=300.0, target_weight_kg=300.0)
    assert client.put("/api/v1/profile", json=low, headers=auth_headers).status_code == 200
    assert client.put("/api/v1/profile", json=high, headers=auth_headers).status_code == 200


@pytest.mark.parametrize(
    "overrides",
    [
        {"age": 8},
        {"age": 12},
        {"age": 111},
        {"age": 30.5},
        {"height_cm": 89.9},
        {"height_cm": 250.1},
        {"starting_weight_kg": 24.9},
        {"starting_weight_kg": 300.1},
        {"target_weight_kg": 24.9},
        {"target_weight_kg": 300.1},
        {"breakfast_time": "25:99"},
        {"breakfast_time": "24:00"},
        {"lunch_time": "08:60"},
        {"dinner_time": "8:30"},
        {"dinner_time": "2030"},
        {"breakfast_time": "08:30\n"},
        {"lunch_time": None},
        {"sex": "robot"},
        {"primary_goal": "world_domination"},
        {"lifestyle_level": "athlete"},
        {"unit_system": "furlongs"},
        {"display_name": ""},
        {"display_name": "   "},
        {"display_name": "x" * 81},
    ],
)
def test_put_profile_rejects_invalid_values(client, auth_headers, overrides):
    response = client.put("/api/v1/profile", json=profile(**overrides), headers=auth_headers)
    assert_error(response, 422, "VALIDATION_ERROR")
    assert client.get("/api/v1/profile", headers=auth_headers).status_code == 404


@pytest.mark.parametrize("missing", list(PROFILE))
def test_put_profile_requires_core_fields(client, auth_headers, missing):
    body = {key: value for key, value in PROFILE.items() if key != missing}
    assert_error(client.put("/api/v1/profile", json=body, headers=auth_headers), 422, "VALIDATION_ERROR")


def test_profiles_are_isolated_between_users(client):
    alice = register_and_auth(client, "alice@example.com", "alice-password-1")
    bob = register_and_auth(client, "bob@example.com", "bob-password-12")
    client.put("/api/v1/profile", json=profile(display_name="Alice"), headers=alice)
    assert_error(client.get("/api/v1/profile", headers=bob), 404, "PROFILE_NOT_FOUND")
    client.put("/api/v1/profile", json=profile(display_name="Bob", age=30), headers=bob)
    assert client.get("/api/v1/profile", headers=alice).json()["display_name"] == "Alice"
    assert client.get("/api/v1/profile", headers=bob).json()["age"] == 30
    assert client.get("/api/v1/auth/me", headers=alice).json()["email"] == "alice@example.com"
    assert user_id_of(client, alice) != user_id_of(client, bob)


# --- app factory & settings --------------------------------------------------


def test_importing_app_main_without_jwt_secret_does_not_crash(tmp_path):
    env = {"PATH": os.environ.get("PATH", "/usr/bin:/bin"), "PYTHONPATH": str(BACKEND_DIR)}
    for key in ("SYSTEMROOT", "WINDIR"):
        if key in os.environ:
            env[key] = os.environ[key]
    result = subprocess.run(
        [sys.executable, "-c", "from app.main import create_app, app; print('imported')"],
        env=env,
        cwd=tmp_path,
        capture_output=True,
        text=True,
        check=False,
    )
    assert result.returncode == 0, result.stderr
    assert "imported" in result.stdout


def test_app_without_settings_fails_fast_at_startup_when_jwt_secret_is_missing(monkeypatch, tmp_path):
    monkeypatch.delenv("JWT_SECRET", raising=False)
    monkeypatch.chdir(tmp_path)
    get_settings.cache_clear()
    app = create_app()
    with pytest.raises(ValidationError, match="jwt_secret"), TestClient(app):
        pass


def test_app_without_settings_resolves_environment_at_startup(monkeypatch, tmp_path, jwt_secret, fast_bcrypt):
    db_file = tmp_path / "lazy.db"
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{db_file}")
    get_settings.cache_clear()
    app = create_app()
    assert not db_file.exists()
    with TestClient(app) as client:
        assert client.get("/api/v1/health").json() == {"status": "ok"}
        assert register(client).status_code == 201
    assert db_file.exists()


def test_db_url_argument_overrides_settings_database_url(settings, fast_bcrypt, tmp_path):
    override = tmp_path / "override.db"
    with TestClient(create_app(settings, db_url=f"sqlite:///{override}")) as client:
        assert register(client).status_code == 201
    assert override.exists()
    assert not Path(settings.database_url.removeprefix("sqlite:///")).exists()


def test_in_memory_database_serves_authenticated_requests(settings, fast_bcrypt):
    with TestClient(create_app(settings, db_url="sqlite:///:memory:")) as client:
        headers = register_and_auth(client)
        assert client.put("/api/v1/profile", json=profile(), headers=headers).status_code == 200
        assert client.get("/api/v1/auth/me", headers=headers).json()["has_profile"] is True


def test_cors_allows_only_configured_origins(client):
    allowed = {"Origin": "http://localhost:5173", "Access-Control-Request-Method": "PUT"}
    preflight = client.options("/api/v1/profile", headers={**allowed, "Access-Control-Request-Headers": "authorization"})
    assert preflight.status_code == 200
    assert preflight.headers["access-control-allow-origin"] == "http://localhost:5173"
    simple = client.get("/api/v1/health", headers={"Origin": "http://localhost:5173"})
    assert simple.headers["access-control-allow-origin"] == "http://localhost:5173"
    foreign = client.get("/api/v1/health", headers={"Origin": "https://evil.example"})
    assert "access-control-allow-origin" not in foreign.headers


def test_cors_follows_settings_resolved_at_startup(monkeypatch, jwt_secret, tmp_path):
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{tmp_path / 'cors.db'}")
    monkeypatch.setenv("CORS_ORIGINS", '["https://app.walkwise.example"]')
    get_settings.cache_clear()
    with TestClient(create_app()) as client:
        ok = client.get("/api/v1/health", headers={"Origin": "https://app.walkwise.example"})
        assert ok.headers["access-control-allow-origin"] == "https://app.walkwise.example"
        default = client.get("/api/v1/health", headers={"Origin": "http://localhost:5173"})
        assert "access-control-allow-origin" not in default.headers


# --- security primitives -----------------------------------------------------


def test_password_hashing_round_trip_and_salting(fast_bcrypt):
    first, second = hash_password("s3cret-pass!"), hash_password("s3cret-pass!")
    assert first != second
    assert first.startswith("$2") and "s3cret-pass!" not in first
    assert verify_password("s3cret-pass!", first) is True
    assert verify_password("s3cret-pass?", first) is False


@pytest.mark.parametrize("stored", ["", "plaintext", "$2b$04$tooshort"])
def test_verify_password_returns_false_for_malformed_hashes(stored):
    assert verify_password("anything-at-all", stored) is False


def test_token_claims_and_lifetimes(settings):
    now = datetime.now(UTC)
    access = jwt.decode(create_token("user-1", "access", settings), settings.jwt_secret, algorithms=["HS256"])
    refresh = jwt.decode(create_token("user-1", "refresh", settings), settings.jwt_secret, algorithms=["HS256"])
    assert (access["sub"], access["type"]) == ("user-1", "access")
    assert (refresh["sub"], refresh["type"]) == ("user-1", "refresh")
    assert abs(access["exp"] - (now + timedelta(minutes=30)).timestamp()) < 5
    assert abs(refresh["exp"] - (now + timedelta(days=14)).timestamp()) < 5
    assert create_token("user-1", "access", settings) != create_token("user-1", "access", settings)


def test_decode_token_enforces_expected_type(settings):
    refresh = create_token("user-1", "refresh", settings)
    with pytest.raises(AppError) as excinfo:
        decode_token(refresh, "access", settings)
    assert (excinfo.value.status_code, excinfo.value.code) == (401, "INVALID_TOKEN")
    assert decode_token(refresh, "refresh", settings) == "user-1"
