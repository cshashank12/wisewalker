import sqlite3
from datetime import UTC, date, datetime, timedelta, timezone

import pytest
from app.config import Settings, get_settings
from app.domain.types import (
    ExerciseCategory,
    ExerciseLogEntry,
    LifestyleLevel,
    PrimaryGoal,
    ProfileSnapshot,
    Sex,
    TimingTag,
    WeightLogEntry,
)
from app.storage.database import (
    Database,
    get_database,
    get_db,
    init_db,
    parse_sqlite_path,
)
from app.storage.migrations import run_migrations
from app.storage.models import (
    ExerciseLogRecord,
    UserProfileRecord,
    UserRecord,
    WeightLogRecord,
)
from app.storage.repositories import (
    DuplicateEmailError,
    ExerciseLogRepository,
    ProfileRepository,
    UserRepository,
    WeightLogRepository,
)
from pydantic import ValidationError

# HS256 keys must be at least 32 characters (see Settings); these are test-only values.
TEST_SECRET = "test-secret-not-for-production-0123456789"
DOTENV_SECRET = "from-dotenv-secret-0123456789-abcdefgh"

PROFILE_FIELDS = {
    "display_name": "Asha",
    "age": 41,
    "sex": "female",
    "height_cm": 165.0,
    "starting_weight_kg": 82.0,
    "target_weight_kg": 72.0,
    "primary_goal": "weight_loss",
    "lifestyle_level": "sedentary",
}


def exercise_fields(**overrides):
    started = datetime(2026, 12, 9, 13, 45, tzinfo=UTC)
    fields = {
        "exercise_slug": "walk_stroll",
        "exercise_name": "Relaxed Walk",
        "category": "walk",
        "duration_min": 10.0,
        "speed_kmh": 4.2,
        "incline_pct": 0.0,
        "computed_met": 3.0,
        "met_minutes": 30.0,
        "estimated_kcal": 38.5,
        "timing_tag": "post_lunch",
        "purpose_tag": "post_meal_balance",
        "started_at": started,
        "ended_at": started + timedelta(minutes=10),
    }
    fields.update(overrides)
    return fields


def at(start: datetime, minutes: int = 10) -> dict:
    return {"started_at": start, "ended_at": start + timedelta(minutes=minutes)}


@pytest.fixture
def db():
    database = Database("sqlite:///:memory:")
    database.init_db()
    yield database
    database.close()


@pytest.fixture
def conn(db):
    return db.connect()


@pytest.fixture
def raw_conn():
    connection = sqlite3.connect(":memory:")
    yield connection
    connection.close()


@pytest.fixture
def user_a(conn):
    return UserRepository(conn).create("a@example.com", "hash-a")


@pytest.fixture
def user_b(conn):
    return UserRepository(conn).create("b@example.com", "hash-b")


def count(conn, table, **where):
    clause = " AND ".join(f"{col} = ?" for col in where) or "1 = 1"
    row = conn.execute(f"SELECT COUNT(*) FROM {table} WHERE {clause}", tuple(where.values()))
    return row.fetchone()[0]


# --- database url parsing & connections -------------------------------------


@pytest.mark.parametrize(
    ("url", "expected"),
    [
        ("sqlite:///:memory:", ":memory:"),
        ("sqlite://", ":memory:"),
        ("sqlite:///./walkwise.db", "./walkwise.db"),
        ("sqlite:///walkwise.db", "walkwise.db"),
        ("sqlite:////abs/path.db", "/abs/path.db"),
    ],
)
def test_parse_sqlite_path_supported_urls(url, expected):
    assert parse_sqlite_path(url) == expected


@pytest.mark.parametrize(
    "url",
    [
        "postgresql://u:p@localhost/walkwise",
        "postgresql+psycopg://u@h/db",
        "mysql://h/db",
        "walkwise.db",
        "sqlite:///",
    ],
)
def test_parse_sqlite_path_rejects_unsupported_urls(url):
    with pytest.raises(ValueError, match="sqlite"):
        parse_sqlite_path(url)


def test_connection_uses_row_factory_and_enforces_foreign_keys(conn):
    assert conn.row_factory is sqlite3.Row
    assert conn.execute("PRAGMA foreign_keys").fetchone()[0] == 1
    with pytest.raises(sqlite3.IntegrityError):
        conn.execute(
            "INSERT INTO user_profiles (id, user_id, display_name, age, sex, height_cm, starting_weight_kg,"
            " target_weight_kg, primary_goal, lifestyle_level, updated_at)"
            " VALUES ('p', 'missing-user', 'X', 30, 'male', 170, 80, 70, 'weight_loss', 'sedentary', 'now')"
        )


def test_in_memory_database_shares_one_connection_across_requests(db):
    first = db.connect()
    UserRepository(first).create("shared@example.com", "h")
    with db.session() as second:
        assert UserRepository(second).get_by_email("shared@example.com") is not None
    # the shared connection stays usable after a session ends
    assert UserRepository(db.connect()).get_by_email("shared@example.com") is not None


def test_file_database_persists_and_gives_independent_connections(tmp_path):
    database = Database(f"sqlite:///{tmp_path / 'walkwise.db'}")
    database.init_db()
    with database.session() as first:
        UserRepository(first).create("file@example.com", "h")
    with database.session() as second:
        assert UserRepository(second).get_by_email("file@example.com") is not None
        assert second.execute("PRAGMA foreign_keys").fetchone()[0] == 1
    first_conn, second_conn = database.connect(), database.connect()
    try:
        assert first_conn is not second_conn
    finally:
        first_conn.close()
        second_conn.close()


def test_session_rolls_back_on_error(db):
    with pytest.raises(RuntimeError):
        with db.session() as session:
            session.execute(
                "INSERT INTO users (id, email, password_hash, created_at) VALUES ('u', 'x@x.io', 'h', 'now')"
            )
            raise RuntimeError("boom")
    assert count(db.connect(), "users") == 0


def test_get_db_dependency_yields_connection_for_configured_database(tmp_path, monkeypatch):
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{tmp_path / 'dep.db'}")
    monkeypatch.setenv("JWT_SECRET", TEST_SECRET)
    get_settings.cache_clear()
    get_database.cache_clear()
    try:
        init_db()
        generator = get_db()
        dep_conn = next(generator)
        UserRepository(dep_conn).create("dep@example.com", "h")
        with pytest.raises(StopIteration):
            next(generator)
        with pytest.raises(sqlite3.ProgrammingError):
            dep_conn.execute("SELECT 1")
        with get_database().session() as fresh:
            assert UserRepository(fresh).get_by_email("dep@example.com") is not None
    finally:
        get_database().close()
        get_settings.cache_clear()
        get_database.cache_clear()


_SETTINGS_ENV_VARS = (
    "DATABASE_URL",
    "JWT_SECRET",
    "JWT_ALGORITHM",
    "ACCESS_TOKEN_MINUTES",
    "REFRESH_TOKEN_DAYS",
    "CORS_ORIGINS",
)


def _clear_settings_env(monkeypatch):
    for name in _SETTINGS_ENV_VARS:
        monkeypatch.delenv(name, raising=False)


def test_settings_requires_jwt_secret(monkeypatch):
    _clear_settings_env(monkeypatch)
    with pytest.raises(ValidationError) as excinfo:
        Settings(_env_file=None)
    assert "jwt_secret" in str(excinfo.value)


@pytest.mark.parametrize("blank", ["", "   ", "\t\n"])
def test_settings_rejects_blank_jwt_secret(monkeypatch, blank):
    _clear_settings_env(monkeypatch)
    monkeypatch.setenv("JWT_SECRET", blank)
    with pytest.raises(ValidationError):
        Settings(_env_file=None)


@pytest.mark.parametrize("short", ["x", "short-secret", "a" * 31])
def test_settings_rejects_jwt_secret_shorter_than_32_characters(monkeypatch, short):
    _clear_settings_env(monkeypatch)
    monkeypatch.setenv("JWT_SECRET", short)
    with pytest.raises(ValidationError, match="at least 32 characters"):
        Settings(_env_file=None)


def test_settings_accepts_a_32_character_jwt_secret(monkeypatch):
    _clear_settings_env(monkeypatch)
    monkeypatch.setenv("JWT_SECRET", "s" * 32)
    assert Settings(_env_file=None).jwt_secret == "s" * 32


def test_settings_loads_jwt_secret_from_env_with_other_defaults(monkeypatch):
    _clear_settings_env(monkeypatch)
    monkeypatch.setenv("JWT_SECRET", TEST_SECRET)
    settings = Settings(_env_file=None)
    assert settings.jwt_secret == TEST_SECRET
    assert settings.database_url == "sqlite:///./walkwise.db"
    assert settings.jwt_algorithm == "HS256"
    assert settings.access_token_minutes == 30
    assert settings.refresh_token_days == 14
    assert settings.cors_origins == [
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "https://localhost",
        "http://localhost",
        "capacitor://localhost",
    ]


def test_settings_loads_jwt_secret_from_dotenv_file(monkeypatch, tmp_path):
    _clear_settings_env(monkeypatch)
    env_file = tmp_path / ".env"
    env_file.write_text(f"JWT_SECRET={DOTENV_SECRET}\nUNRELATED_KEY=ignored\n")
    settings = Settings(_env_file=env_file)
    assert settings.jwt_secret == DOTENV_SECRET


# --- migrations ---------------------------------------------------------------


def test_run_migrations_creates_schema_and_is_idempotent(raw_conn):
    conn = raw_conn
    assert run_migrations(conn) == ["0001_initial_schema", "0002_daily_steps", "0003_daily_health_metrics"]
    assert run_migrations(conn) == []
    tables = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type = 'table'")}
    assert {
        "users",
        "user_profiles",
        "exercise_logs",
        "weight_logs",
        "daily_steps",
        "daily_health_metrics",
        "schema_migrations",
    } <= tables
    assert conn.execute("SELECT version FROM schema_migrations ORDER BY version").fetchall() == [
        ("0001_initial_schema",),
        ("0002_daily_steps",),
        ("0003_daily_health_metrics",),
    ]
    indexes = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type = 'index'")}
    assert {
        "ix_exercise_logs_user_started_at",
        "ix_weight_logs_user_recorded_date",
        "ix_daily_steps_user_recorded_date",
        "ix_daily_health_metrics_user_recorded_date",
    } <= indexes


def test_run_migrations_applies_in_filename_order_and_only_new_files(tmp_path, raw_conn):
    (tmp_path / "0002_second.sql").write_text("CREATE TABLE second (id INTEGER);")
    (tmp_path / "0001_first.sql").write_text("CREATE TABLE first (id INTEGER);")
    conn = raw_conn
    assert run_migrations(conn, tmp_path) == ["0001_first", "0002_second"]
    (tmp_path / "0003_third.sql").write_text("CREATE TABLE third (id INTEGER);")
    assert run_migrations(conn, tmp_path) == ["0003_third"]


def test_run_migrations_refuses_a_missing_directory_instead_of_booting_without_tables(tmp_path, raw_conn):
    missing = tmp_path / "no-such-migrations"
    with pytest.raises(FileNotFoundError, match="no-such-migrations"):
        run_migrations(raw_conn, missing)
    tables = {r[0] for r in raw_conn.execute("SELECT name FROM sqlite_master WHERE type = 'table'")}
    assert tables == set()


def test_failed_migration_is_rolled_back_entirely(tmp_path, raw_conn):
    (tmp_path / "0001_bad.sql").write_text(
        "CREATE TABLE half_done (id INTEGER);\nCREATE TABLE half_done (id INTEGER);"
    )
    conn = raw_conn
    with pytest.raises(sqlite3.OperationalError):
        run_migrations(conn, tmp_path)
    tables = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type = 'table'")}
    assert "half_done" not in tables
    assert conn.execute("SELECT COUNT(*) FROM schema_migrations").fetchone()[0] == 0


def test_database_init_db_is_idempotent(db):
    assert db.init_db() == []


# --- users --------------------------------------------------------------------


def test_user_create_normalizes_email_and_round_trips(conn):
    users = UserRepository(conn)
    created = users.create("  Mixed.Case@Example.COM ", "argon-hash")
    assert isinstance(created, UserRecord)
    assert created.email == "mixed.case@example.com"
    assert created.password_hash == "argon-hash"
    assert len(created.id) == 36
    assert created.created_at.tzinfo is not None
    assert users.get_by_email("MIXED.case@example.com") == created
    assert users.get_by_id(created.id) == created
    assert users.get_by_email("nobody@example.com") is None
    assert users.get_by_id("missing") is None


def test_user_duplicate_email_is_rejected_case_insensitively(conn, user_a):
    with pytest.raises(DuplicateEmailError):
        UserRepository(conn).create("A@Example.com", "other")
    assert count(conn, "users") == 1


# --- profiles -----------------------------------------------------------------


def test_profile_upsert_inserts_with_defaults_then_updates_in_place(conn, user_a):
    profiles = ProfileRepository(conn)
    assert profiles.get_by_user_id(user_a.id) is None

    created = profiles.upsert(user_a.id, **PROFILE_FIELDS)
    assert isinstance(created, UserProfileRecord)
    assert created.user_id == user_a.id
    assert (created.breakfast_time, created.lunch_time, created.dinner_time) == ("08:30", "13:30", "20:00")
    assert created.unit_system == "metric"

    updated = profiles.upsert(user_a.id, display_name="Asha K", dinner_time="19:15", unit_system="imperial")
    assert updated.id == created.id
    assert updated.display_name == "Asha K"
    assert updated.dinner_time == "19:15"
    assert updated.unit_system == "imperial"
    assert updated.age == 41  # untouched fields are preserved
    assert updated.updated_at >= created.updated_at
    assert count(conn, "user_profiles") == 1
    assert profiles.get_by_user_id(user_a.id) == updated


def test_profile_upsert_accepts_enum_values(conn, user_a):
    fields = {
        **PROFILE_FIELDS,
        "sex": Sex.FEMALE,
        "primary_goal": PrimaryGoal.DAILY_HABIT,
        "lifestyle_level": LifestyleLevel.LIGHTLY_ACTIVE,
    }
    record = ProfileRepository(conn).upsert(user_a.id, **fields)
    assert (record.sex, record.primary_goal, record.lifestyle_level) == ("female", "daily_habit", "lightly_active")


def test_profile_first_upsert_requires_all_mandatory_fields(conn, user_a):
    partial = {k: v for k, v in PROFILE_FIELDS.items() if k != "age"}
    with pytest.raises(ValueError, match="age"):
        ProfileRepository(conn).upsert(user_a.id, **partial)
    assert count(conn, "user_profiles") == 0


def test_profile_upsert_rejects_unknown_fields(conn, user_a):
    with pytest.raises(ValueError, match="bogus"):
        ProfileRepository(conn).upsert(user_a.id, **PROFILE_FIELDS, bogus=1)
    with pytest.raises(ValueError, match=r"field\(s\): id"):
        ProfileRepository(conn).upsert(user_a.id, **PROFILE_FIELDS, id="forged")


def test_profiles_are_isolated_between_users(conn, user_a, user_b):
    profiles = ProfileRepository(conn)
    profiles.upsert(user_a.id, **PROFILE_FIELDS)
    assert profiles.get_by_user_id(user_b.id) is None

    other = profiles.upsert(user_b.id, **{**PROFILE_FIELDS, "display_name": "Ben"})
    assert other.user_id == user_b.id
    assert profiles.get_by_user_id(user_a.id).display_name == "Asha"
    assert profiles.get_by_user_id(user_b.id).display_name == "Ben"
    assert count(conn, "user_profiles") == 2


def test_profile_to_domain_matches_profile_snapshot(conn, user_a):
    profiles = ProfileRepository(conn)
    record = profiles.upsert(user_a.id, **PROFILE_FIELDS, lunch_time="12:45")
    assert profiles.to_domain(record) == ProfileSnapshot(
        display_name="Asha",
        age=41,
        sex=Sex.FEMALE,
        height_cm=165.0,
        starting_weight_kg=82.0,
        target_weight_kg=72.0,
        primary_goal=PrimaryGoal.WEIGHT_LOSS,
        lifestyle_level=LifestyleLevel.SEDENTARY,
        breakfast_time="08:30",
        lunch_time="12:45",
        dinner_time="20:00",
        unit_system="metric",
    )


# --- exercise logs --------------------------------------------------------------


def test_exercise_create_returns_new_record(conn, user_a):
    logs = ExerciseLogRepository(conn)
    record, created = logs.create_or_get_idempotent(user_a.id, **exercise_fields())
    assert created is True
    assert isinstance(record, ExerciseLogRecord)
    assert record.user_id == user_a.id
    assert record.exercise_slug == "walk_stroll"
    assert record.source == "manual_web"
    assert record.cadence_spm is None
    assert record.external_event_id is None
    assert record.started_at == datetime(2026, 12, 9, 13, 45, tzinfo=UTC)
    assert record.created_at.tzinfo is not None


def test_exercise_defaults_incline_and_speed(conn, user_a):
    fields = exercise_fields()
    del fields["incline_pct"], fields["speed_kmh"]
    record, _ = ExerciseLogRepository(conn).create_or_get_idempotent(user_a.id, **fields)
    assert record.incline_pct == 0.0
    assert record.speed_kmh is None


def test_exercise_external_event_id_is_idempotent_per_user(conn, user_a, user_b):
    logs = ExerciseLogRepository(conn)
    first, created_first = logs.create_or_get_idempotent(
        user_a.id, **exercise_fields(external_event_id="android-evt-1", source="android_auto", cadence_spm=104)
    )
    again, created_again = logs.create_or_get_idempotent(
        user_a.id, **exercise_fields(external_event_id="android-evt-1", duration_min=99.0)
    )
    assert (created_first, created_again) == (True, False)
    assert again == first
    assert again.duration_min == 10.0  # replay does not mutate the original
    assert count(conn, "exercise_logs", user_id=user_a.id) == 1

    theirs, created_other = logs.create_or_get_idempotent(
        user_b.id, **exercise_fields(external_event_id="android-evt-1")
    )
    assert created_other is True
    assert theirs.id != first.id
    assert theirs.user_id == user_b.id
    assert count(conn, "exercise_logs") == 2


def test_exercise_without_external_event_id_never_dedupes(conn, user_a):
    logs = ExerciseLogRepository(conn)
    _, first_created = logs.create_or_get_idempotent(user_a.id, **exercise_fields())
    _, second_created = logs.create_or_get_idempotent(user_a.id, **exercise_fields())
    assert (first_created, second_created) == (True, True)
    assert count(conn, "exercise_logs", user_id=user_a.id) == 2


def test_exercise_purpose_tag_defaults_to_profile_primary_goal(conn, user_a):
    logs = ExerciseLogRepository(conn)
    fields = exercise_fields()
    del fields["purpose_tag"]
    with pytest.raises(ValueError, match="purpose_tag"):
        logs.create_or_get_idempotent(user_a.id, **fields)
    assert count(conn, "exercise_logs") == 0

    ProfileRepository(conn).upsert(user_a.id, **{**PROFILE_FIELDS, "primary_goal": "cardio_stamina"})
    record, _ = logs.create_or_get_idempotent(user_a.id, **fields)
    assert record.purpose_tag == "cardio_stamina"


def test_exercise_rejects_missing_and_unknown_fields(conn, user_a):
    logs = ExerciseLogRepository(conn)
    fields = exercise_fields()
    del fields["estimated_kcal"]
    with pytest.raises(ValueError, match="estimated_kcal"):
        logs.create_or_get_idempotent(user_a.id, **fields)
    with pytest.raises(ValueError, match="bogus"):
        logs.create_or_get_idempotent(user_a.id, **exercise_fields(bogus=True))


def test_exercise_list_is_chronological_filtered_and_user_scoped(conn, user_a, user_b):
    logs = ExerciseLogRepository(conn)
    base = datetime(2026, 12, 7, 8, 0, tzinfo=UTC)
    late, _ = logs.create_or_get_idempotent(user_a.id, **exercise_fields(**at(base + timedelta(days=2))))
    early, _ = logs.create_or_get_idempotent(user_a.id, **exercise_fields(**at(base)))
    mid, _ = logs.create_or_get_idempotent(user_a.id, **exercise_fields(**at(base + timedelta(days=1))))
    logs.create_or_get_idempotent(user_b.id, **exercise_fields(**at(base + timedelta(hours=1))))

    assert [r.id for r in logs.list_for_user(user_a.id)] == [early.id, mid.id, late.id]
    assert [r.id for r in logs.list_for_user(user_a.id, since_dt=base + timedelta(days=1))] == [mid.id, late.id]
    assert len(logs.list_for_user(user_b.id)) == 1
    assert logs.list_for_user("nobody") == []


def test_exercise_list_orders_mixed_timezones_and_ties(conn, user_a):
    logs = ExerciseLogRepository(conn)
    ist = timezone(timedelta(hours=5, minutes=30))
    # 13:30+05:30 is 08:00 UTC, so it must sort before 09:00 UTC despite the larger wall-clock hour.
    nine_utc, _ = logs.create_or_get_idempotent(
        user_a.id, **exercise_fields(**at(datetime(2026, 12, 9, 9, 0, tzinfo=UTC)))
    )
    eight_utc_in_ist, _ = logs.create_or_get_idempotent(
        user_a.id, **exercise_fields(**at(datetime(2026, 12, 9, 13, 30, tzinfo=ist)))
    )
    tie_first, _ = logs.create_or_get_idempotent(user_a.id, **exercise_fields())
    tie_second, _ = logs.create_or_get_idempotent(user_a.id, **exercise_fields())

    ordered = [r.id for r in logs.list_for_user(user_a.id)]
    assert ordered[:2] == [eight_utc_in_ist.id, nine_utc.id]
    assert ordered.index(tie_first.id) < ordered.index(tie_second.id)
    assert eight_utc_in_ist.started_at == datetime(2026, 12, 9, 8, 0, tzinfo=UTC)


def test_exercise_delete_is_scoped_to_owner(conn, user_a, user_b):
    logs = ExerciseLogRepository(conn)
    record, _ = logs.create_or_get_idempotent(user_a.id, **exercise_fields())
    assert logs.delete_for_user(user_b.id, record.id) is False
    assert count(conn, "exercise_logs", id=record.id) == 1
    assert logs.delete_for_user(user_a.id, record.id) is True
    assert logs.delete_for_user(user_a.id, record.id) is False
    assert count(conn, "exercise_logs") == 0


def test_exercise_to_domain_matches_exercise_log_entry(conn, user_a):
    logs = ExerciseLogRepository(conn)
    record, _ = logs.create_or_get_idempotent(user_a.id, **exercise_fields())
    started = datetime(2026, 12, 9, 13, 45, tzinfo=UTC)
    assert logs.to_domain(record) == ExerciseLogEntry(
        exercise_slug="walk_stroll",
        exercise_name="Relaxed Walk",
        category=ExerciseCategory.WALK,
        duration_min=10.0,
        speed_kmh=4.2,
        incline_pct=0.0,
        computed_met=3.0,
        met_minutes=30.0,
        estimated_kcal=38.5,
        timing_tag=TimingTag.POST_LUNCH,
        purpose_tag=PrimaryGoal.POST_MEAL_BALANCE,
        started_at=started,
        ended_at=started + timedelta(minutes=10),
    )


# --- weight logs ----------------------------------------------------------------


def test_weight_same_day_upsert_replaces_instead_of_duplicating(conn, user_a):
    weights = WeightLogRepository(conn)
    day = date(2026, 12, 9)
    first = weights.upsert_for_date(user_a.id, day, 78.5)
    second = weights.upsert_for_date(user_a.id, day, 77.9, note="after walk", source="android_auto")

    assert count(conn, "weight_logs", user_id=user_a.id) == 1
    assert second.id == first.id
    assert second.weight_kg == 77.9
    assert second.note == "after walk"
    assert second.source == "android_auto"
    assert second.recorded_date == day
    assert second.created_at == first.created_at
    assert [r.weight_kg for r in weights.list_for_user(user_a.id)] == [77.9]


def test_weight_upsert_defaults_and_second_day_adds_row(conn, user_a):
    weights = WeightLogRepository(conn)
    first = weights.upsert_for_date(user_a.id, date(2026, 12, 8), 79.0)
    weights.upsert_for_date(user_a.id, date(2026, 12, 9), 78.6)
    assert isinstance(first, WeightLogRecord)
    assert first.note is None
    assert first.source == "manual_web"
    assert count(conn, "weight_logs", user_id=user_a.id) == 2


def test_weight_same_date_for_different_users_does_not_collide(conn, user_a, user_b):
    weights = WeightLogRepository(conn)
    day = date(2026, 12, 9)
    weights.upsert_for_date(user_a.id, day, 78.5)
    weights.upsert_for_date(user_b.id, day, 90.1)
    assert weights.get_latest(user_a.id).weight_kg == 78.5
    assert weights.get_latest(user_b.id).weight_kg == 90.1
    assert count(conn, "weight_logs") == 2


def test_weight_list_latest_and_since_date(conn, user_a):
    weights = WeightLogRepository(conn)
    assert weights.get_latest(user_a.id) is None
    for day, kg in [(date(2026, 12, 9), 78.0), (date(2026, 12, 1), 80.0), (date(2026, 12, 5), 79.0)]:
        weights.upsert_for_date(user_a.id, day, kg)

    assert [r.recorded_date for r in weights.list_for_user(user_a.id)] == [
        date(2026, 12, 1),
        date(2026, 12, 5),
        date(2026, 12, 9),
    ]
    assert [r.weight_kg for r in weights.list_for_user(user_a.id, since_date=date(2026, 12, 5))] == [79.0, 78.0]
    assert weights.get_latest(user_a.id).recorded_date == date(2026, 12, 9)


def test_weight_logs_are_isolated_between_users(conn, user_a, user_b):
    weights = WeightLogRepository(conn)
    record = weights.upsert_for_date(user_a.id, date(2026, 12, 9), 78.5)
    assert weights.list_for_user(user_b.id) == []
    assert weights.get_latest(user_b.id) is None
    assert weights.delete_for_user(user_b.id, record.id) is False
    assert count(conn, "weight_logs", id=record.id) == 1
    assert weights.delete_for_user(user_a.id, record.id) is True
    assert weights.delete_for_user(user_a.id, record.id) is False


def test_weight_to_domain_matches_weight_log_entry(conn, user_a):
    weights = WeightLogRepository(conn)
    record = weights.upsert_for_date(user_a.id, date(2026, 12, 9), 78.5)
    assert weights.to_domain(record) == WeightLogEntry(recorded_date=date(2026, 12, 9), weight_kg=78.5)


# --- cascade --------------------------------------------------------------------


def test_deleting_a_user_cascades_to_all_owned_rows(conn, user_a, user_b):
    for user, kg in ((user_a, 78.5), (user_b, 90.0)):
        ProfileRepository(conn).upsert(user.id, **PROFILE_FIELDS)
        ExerciseLogRepository(conn).create_or_get_idempotent(user.id, **exercise_fields())
        WeightLogRepository(conn).upsert_for_date(user.id, date(2026, 12, 9), kg)

    conn.execute("DELETE FROM users WHERE id = ?", (user_a.id,))
    conn.commit()

    for table in ("user_profiles", "exercise_logs", "weight_logs"):
        assert count(conn, table, user_id=user_a.id) == 0
        assert count(conn, table, user_id=user_b.id) == 1
