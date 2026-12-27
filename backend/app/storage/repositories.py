"""User-scoped repositories over a SQLite or PostgreSQL DB-API connection.

Every query on user-owned data filters on ``user_id``, so one user can never read,
update or delete another user's rows. Each write method is a single transaction
(committed on success, rolled back on error). Timestamps are stored as fixed-width
UTC ISO-8601 text on SQLite and ``TIMESTAMP WITH TIME ZONE`` on PostgreSQL; naive
``datetime`` inputs are treated as UTC.
"""

import uuid
from collections.abc import Iterator, Mapping
from contextlib import contextmanager
from datetime import UTC, date, datetime
from enum import Enum
from typing import Any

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
from app.storage.dialect import (
    execute,
    fetchall,
    from_db_date,
    from_db_datetime,
    is_integrity_error,
    to_db_date,
    to_db_datetime,
)
from app.storage.models import (
    DailyHealthMetricsRecord,
    DailyStepsRecord,
    ExerciseLogRecord,
    UserProfileRecord,
    UserRecord,
    WeightLogRecord,
)

_PROFILE_REQUIRED = (
    "display_name",
    "age",
    "sex",
    "height_cm",
    "starting_weight_kg",
    "target_weight_kg",
    "primary_goal",
    "lifestyle_level",
)
_PROFILE_OPTIONAL = ("breakfast_time", "lunch_time", "dinner_time", "unit_system")

_EXERCISE_REQUIRED = (
    "exercise_slug",
    "exercise_name",
    "category",
    "duration_min",
    "computed_met",
    "met_minutes",
    "estimated_kcal",
    "timing_tag",
    "started_at",
    "ended_at",
)
_EXERCISE_OPTIONAL = ("speed_kmh", "incline_pct", "purpose_tag", "source", "cadence_spm", "external_event_id")
_EXERCISE_COLUMNS = (
    "id",
    "user_id",
    "exercise_slug",
    "exercise_name",
    "category",
    "duration_min",
    "speed_kmh",
    "incline_pct",
    "computed_met",
    "met_minutes",
    "estimated_kcal",
    "timing_tag",
    "purpose_tag",
    "started_at",
    "ended_at",
    "source",
    "cadence_spm",
    "external_event_id",
    "created_at",
)


class DuplicateEmailError(ValueError):
    """Raised when registering an email that already belongs to another user."""


def _new_id() -> str:
    return str(uuid.uuid4())


def _now_db(conn: Any) -> str | datetime:
    return to_db_datetime(conn, datetime.now(UTC))


def _plain(value: Any) -> Any:
    return value.value if isinstance(value, Enum) else value


def _check_fields(fields: Mapping[str, Any], allowed: tuple[str, ...], kind: str) -> None:
    unknown = sorted(set(fields) - set(allowed))
    if unknown:
        raise ValueError(f"Unknown {kind} field(s): {', '.join(unknown)}")


def _require_fields(fields: Mapping[str, Any], required: tuple[str, ...], kind: str) -> None:
    missing = [name for name in required if name not in fields]
    if missing:
        raise ValueError(f"Missing required {kind} field(s): {', '.join(missing)}")


@contextmanager
def _transaction(conn: Any) -> Iterator[None]:
    try:
        yield
        conn.commit()
    except BaseException:
        conn.rollback()
        raise


def _user_from_row(row: Any) -> UserRecord:
    return UserRecord(
        id=row["id"],
        email=row["email"],
        password_hash=row["password_hash"],
        created_at=from_db_datetime(row["created_at"]),
    )


def _profile_from_row(row: Any) -> UserProfileRecord:
    data = dict(row)
    data["updated_at"] = from_db_datetime(data["updated_at"])
    return UserProfileRecord(**data)


def _exercise_from_row(row: Any) -> ExerciseLogRecord:
    data = dict(row)
    for column in ("started_at", "ended_at", "created_at"):
        data[column] = from_db_datetime(data[column])
    return ExerciseLogRecord(**data)


def _weight_from_row(row: Any) -> WeightLogRecord:
    data = dict(row)
    data["recorded_date"] = from_db_date(data["recorded_date"])
    data["created_at"] = from_db_datetime(data["created_at"])
    return WeightLogRecord(**data)


def _daily_steps_from_row(row: Any) -> DailyStepsRecord:
    data = dict(row)
    data["recorded_date"] = from_db_date(data["recorded_date"])
    data["synced_at"] = from_db_datetime(data["synced_at"])
    return DailyStepsRecord(**data)


def _daily_health_metrics_from_row(row: Any) -> DailyHealthMetricsRecord:
    data = dict(row)
    data["recorded_date"] = from_db_date(data["recorded_date"])
    data["synced_at"] = from_db_datetime(data["synced_at"])
    return DailyHealthMetricsRecord(**data)


class UserRepository:
    def __init__(self, conn: Any) -> None:
        self._conn = conn

    def get_by_email(self, email: str) -> UserRecord | None:
        rows = fetchall(self._conn, "SELECT * FROM users WHERE email = ?", (email.strip().lower(),))
        return _user_from_row(rows[0]) if rows else None

    def get_by_id(self, user_id: str) -> UserRecord | None:
        rows = fetchall(self._conn, "SELECT * FROM users WHERE id = ?", (user_id,))
        return _user_from_row(rows[0]) if rows else None

    def create(self, email: str, password_hash: str) -> UserRecord:
        normalized = email.strip().lower()
        user_id = _new_id()
        try:
            with _transaction(self._conn):
                execute(
                    self._conn,
                    "INSERT INTO users (id, email, password_hash, created_at) VALUES (?, ?, ?, ?)",
                    (user_id, normalized, password_hash, _now_db(self._conn)),
                )
        except Exception as exc:
            if is_integrity_error(exc) and self.get_by_email(normalized) is not None:
                raise DuplicateEmailError(f"Email already registered: {normalized}") from exc
            raise
        return self.get_by_id(user_id)


class ProfileRepository:
    def __init__(self, conn: Any) -> None:
        self._conn = conn

    def get_by_user_id(self, user_id: str) -> UserProfileRecord | None:
        rows = fetchall(self._conn, "SELECT * FROM user_profiles WHERE user_id = ?", (user_id,))
        return _profile_from_row(rows[0]) if rows else None

    def upsert(self, user_id: str, **fields: Any) -> UserProfileRecord:
        """Create the user's profile, or update the given fields of the existing one."""
        _check_fields(fields, _PROFILE_REQUIRED + _PROFILE_OPTIONAL, "profile")
        values = {name: _plain(value) for name, value in fields.items()}
        # Column names below come from the whitelist above, never from caller input.
        if self.get_by_user_id(user_id) is None:
            _require_fields(values, _PROFILE_REQUIRED, "profile")
            columns = ["id", "user_id", *values, "updated_at"]
            # ON CONFLICT covers a concurrent first upsert for the same user.
            updates = ", ".join(f"{name} = excluded.{name}" for name in [*values, "updated_at"])
            sql = (
                f"INSERT INTO user_profiles ({', '.join(columns)}) VALUES ({', '.join('?' * len(columns))}) "
                f"ON CONFLICT (user_id) DO UPDATE SET {updates}"
            )
            params: list[Any] = [_new_id(), user_id, *values.values(), _now_db(self._conn)]
        else:
            assignments = ", ".join(f"{name} = ?" for name in [*values, "updated_at"])
            sql = f"UPDATE user_profiles SET {assignments} WHERE user_id = ?"
            params = [*values.values(), _now_db(self._conn), user_id]
        with _transaction(self._conn):
            execute(self._conn, sql, params)
        return self.get_by_user_id(user_id)

    def to_domain(self, record: UserProfileRecord) -> ProfileSnapshot:
        return ProfileSnapshot(
            display_name=record.display_name,
            age=record.age,
            sex=Sex(record.sex),
            height_cm=record.height_cm,
            starting_weight_kg=record.starting_weight_kg,
            target_weight_kg=record.target_weight_kg,
            primary_goal=PrimaryGoal(record.primary_goal),
            lifestyle_level=LifestyleLevel(record.lifestyle_level),
            breakfast_time=record.breakfast_time,
            lunch_time=record.lunch_time,
            dinner_time=record.dinner_time,
            unit_system=record.unit_system,
        )


class ExerciseLogRepository:
    def __init__(self, conn: Any) -> None:
        self._conn = conn

    def create_or_get_idempotent(self, user_id: str, **fields: Any) -> tuple[ExerciseLogRecord, bool]:
        """Insert a log, or return the user's existing log with the same ``external_event_id``.

        Returns ``(record, created)``. Logs without an ``external_event_id`` are never deduplicated.
        """
        _check_fields(fields, _EXERCISE_REQUIRED + _EXERCISE_OPTIONAL, "exercise log")
        _require_fields(fields, _EXERCISE_REQUIRED, "exercise log")
        values = {name: _plain(value) for name, value in fields.items()}

        external_event_id = values.get("external_event_id")
        if external_event_id is not None:
            existing = self._get_by_external_event_id(user_id, external_event_id)
            if existing is not None:
                return existing, False

        purpose_tag = values.get("purpose_tag")
        if purpose_tag is None:
            profile = ProfileRepository(self._conn).get_by_user_id(user_id)
            if profile is None:
                raise ValueError("purpose_tag is required when the user has no profile to default it from")
            purpose_tag = profile.primary_goal

        log_id = _new_id()
        row = {
            **values,
            "id": log_id,
            "user_id": user_id,
            "purpose_tag": purpose_tag,
            "speed_kmh": values.get("speed_kmh"),
            "incline_pct": 0.0 if values.get("incline_pct") is None else values["incline_pct"],
            "source": values.get("source") or "manual_web",
            "cadence_spm": values.get("cadence_spm"),
            "external_event_id": external_event_id,
            "started_at": to_db_datetime(self._conn, values["started_at"]),
            "ended_at": to_db_datetime(self._conn, values["ended_at"]),
            "created_at": _now_db(self._conn),
        }
        try:
            with _transaction(self._conn):
                execute(
                    self._conn,
                    f"INSERT INTO exercise_logs ({', '.join(_EXERCISE_COLUMNS)}) "
                    f"VALUES ({', '.join('?' * len(_EXERCISE_COLUMNS))})",
                    tuple(row[column] for column in _EXERCISE_COLUMNS),
                )
        except Exception as exc:
            # Lost a race against a concurrent insert of the same external_event_id.
            if is_integrity_error(exc) and external_event_id is not None:
                existing = self._get_by_external_event_id(user_id, external_event_id)
                if existing is not None:
                    return existing, False
            raise
        return self._get(user_id, log_id), True

    def list_for_user(self, user_id: str, since_dt: datetime | None = None) -> list[ExerciseLogRecord]:
        sql = "SELECT * FROM exercise_logs WHERE user_id = ?"
        params: tuple[Any, ...] = (user_id,)
        if since_dt is not None:
            sql += " AND started_at >= ?"
            params += (to_db_datetime(self._conn, since_dt),)
        sql += " ORDER BY started_at ASC, created_at ASC"
        return [_exercise_from_row(row) for row in fetchall(self._conn, sql, params)]

    def delete_for_user(self, user_id: str, log_id: str) -> bool:
        with _transaction(self._conn):
            cursor = execute(self._conn, "DELETE FROM exercise_logs WHERE id = ? AND user_id = ?", (log_id, user_id))
        return cursor.rowcount > 0

    def to_domain(self, record: ExerciseLogRecord) -> ExerciseLogEntry:
        return ExerciseLogEntry(
            exercise_slug=record.exercise_slug,
            exercise_name=record.exercise_name,
            category=ExerciseCategory(record.category),
            duration_min=record.duration_min,
            speed_kmh=record.speed_kmh,
            incline_pct=record.incline_pct,
            computed_met=record.computed_met,
            met_minutes=record.met_minutes,
            estimated_kcal=record.estimated_kcal,
            timing_tag=TimingTag(record.timing_tag),
            purpose_tag=PrimaryGoal(record.purpose_tag),
            started_at=record.started_at,
            ended_at=record.ended_at,
        )

    def _get(self, user_id: str, log_id: str) -> ExerciseLogRecord | None:
        rows = fetchall(self._conn, "SELECT * FROM exercise_logs WHERE id = ? AND user_id = ?", (log_id, user_id))
        return _exercise_from_row(rows[0]) if rows else None

    def _get_by_external_event_id(self, user_id: str, external_event_id: str) -> ExerciseLogRecord | None:
        rows = fetchall(
            self._conn,
            "SELECT * FROM exercise_logs WHERE user_id = ? AND external_event_id = ?",
            (user_id, external_event_id),
        )
        return _exercise_from_row(rows[0]) if rows else None


class WeightLogRepository:
    def __init__(self, conn: Any) -> None:
        self._conn = conn

    def upsert_for_date(
        self,
        user_id: str,
        recorded_date: date,
        weight_kg: float,
        note: str | None = None,
        source: str = "manual_web",
    ) -> WeightLogRecord:
        """Record the user's weight for a day; re-entering the same day replaces that day's row."""
        day = to_db_date(self._conn, recorded_date)
        with _transaction(self._conn):
            execute(
                self._conn,
                "INSERT INTO weight_logs (id, user_id, recorded_date, weight_kg, note, source, created_at) "
                "VALUES (?, ?, ?, ?, ?, ?, ?) "
                "ON CONFLICT (user_id, recorded_date) DO UPDATE SET "
                "weight_kg = excluded.weight_kg, note = excluded.note, source = excluded.source",
                (_new_id(), user_id, day, weight_kg, note, source, _now_db(self._conn)),
            )
        rows = fetchall(
            self._conn, "SELECT * FROM weight_logs WHERE user_id = ? AND recorded_date = ?", (user_id, day)
        )
        return _weight_from_row(rows[0])

    def list_for_user(self, user_id: str, since_date: date | None = None) -> list[WeightLogRecord]:
        sql = "SELECT * FROM weight_logs WHERE user_id = ?"
        params: tuple[Any, ...] = (user_id,)
        if since_date is not None:
            sql += " AND recorded_date >= ?"
            params += (to_db_date(self._conn, since_date),)
        sql += " ORDER BY recorded_date ASC, created_at ASC"
        return [_weight_from_row(row) for row in fetchall(self._conn, sql, params)]

    def get_latest(self, user_id: str) -> WeightLogRecord | None:
        rows = fetchall(
            self._conn,
            "SELECT * FROM weight_logs WHERE user_id = ? ORDER BY recorded_date DESC, created_at DESC LIMIT 1",
            (user_id,),
        )
        return _weight_from_row(rows[0]) if rows else None

    def delete_for_user(self, user_id: str, log_id: str) -> bool:
        with _transaction(self._conn):
            cursor = execute(self._conn, "DELETE FROM weight_logs WHERE id = ? AND user_id = ?", (log_id, user_id))
        return cursor.rowcount > 0

    def to_domain(self, record: WeightLogRecord) -> WeightLogEntry:
        return WeightLogEntry(recorded_date=record.recorded_date, weight_kg=record.weight_kg)


class DailyStepsRepository:
    def __init__(self, conn: Any) -> None:
        self._conn = conn

    def upsert_many(
        self,
        user_id: str,
        entries: list[tuple[date, int, str]],
    ) -> list[DailyStepsRecord]:
        """Upsert one or more ``(recorded_date, steps, source)`` rows atomically for ``user_id``."""
        if not entries:
            return []
        synced_at = _now_db(self._conn)
        dates: list[date] = []
        with _transaction(self._conn):
            for recorded_date, steps, source in entries:
                day = to_db_date(self._conn, recorded_date)
                execute(
                    self._conn,
                    "INSERT INTO daily_steps (id, user_id, recorded_date, steps, source, synced_at) "
                    "VALUES (?, ?, ?, ?, ?, ?) "
                    "ON CONFLICT (user_id, recorded_date) DO UPDATE SET "
                    "steps = excluded.steps, source = excluded.source, synced_at = excluded.synced_at",
                    (_new_id(), user_id, day, steps, source, synced_at),
                )
                dates.append(recorded_date)
        return self.list_for_user(user_id, since_date=min(dates))

    def list_for_user(self, user_id: str, since_date: date | None = None) -> list[DailyStepsRecord]:
        sql = "SELECT * FROM daily_steps WHERE user_id = ?"
        params: tuple[Any, ...] = (user_id,)
        if since_date is not None:
            sql += " AND recorded_date >= ?"
            params += (to_db_date(self._conn, since_date),)
        sql += " ORDER BY recorded_date ASC"
        return [_daily_steps_from_row(row) for row in fetchall(self._conn, sql, params)]

    def get_for_date(self, user_id: str, recorded_date: date) -> DailyStepsRecord | None:
        rows = fetchall(
            self._conn,
            "SELECT * FROM daily_steps WHERE user_id = ? AND recorded_date = ?",
            (user_id, to_db_date(self._conn, recorded_date)),
        )
        return _daily_steps_from_row(rows[0]) if rows else None


class DailyHealthMetricsRepository:
    def __init__(self, conn: Any) -> None:
        self._conn = conn

    def upsert_many(
        self,
        user_id: str,
        entries: list[dict[str, Any]],
    ) -> list[DailyHealthMetricsRecord]:
        """Upsert daily Health Connect metrics atomically and mirror ``steps`` to ``daily_steps``."""
        if not entries:
            return []
        synced_at = _now_db(self._conn)
        dates: list[date] = []
        with _transaction(self._conn):
            for entry in entries:
                recorded_date: date = entry["recorded_date"]
                day = to_db_date(self._conn, recorded_date)
                steps = int(entry["steps"])
                floors = float(entry["floors_climbed"])
                distance_m = float(entry["distance_meters"])
                active_kcal = float(entry["active_kcal"])
                avg_speed = entry.get("avg_speed_kmh")
                hourly_json = entry.get("hourly_steps_json")
                source = entry.get("source") or "health_connect"

                execute(
                    self._conn,
                    "INSERT INTO daily_health_metrics "
                    "(id, user_id, recorded_date, steps, floors_climbed, distance_meters, active_kcal, "
                    "avg_speed_kmh, hourly_steps_json, source, synced_at) "
                    "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) "
                    "ON CONFLICT (user_id, recorded_date) DO UPDATE SET "
                    "steps = excluded.steps, "
                    "floors_climbed = excluded.floors_climbed, "
                    "distance_meters = excluded.distance_meters, "
                    "active_kcal = excluded.active_kcal, "
                    "avg_speed_kmh = COALESCE(excluded.avg_speed_kmh, daily_health_metrics.avg_speed_kmh), "
                    "hourly_steps_json = COALESCE(excluded.hourly_steps_json, daily_health_metrics.hourly_steps_json), "
                    "source = excluded.source, "
                    "synced_at = excluded.synced_at",
                    (
                        _new_id(),
                        user_id,
                        day,
                        steps,
                        floors,
                        distance_m,
                        active_kcal,
                        avg_speed,
                        hourly_json,
                        source,
                        synced_at,
                    ),
                )
                execute(
                    self._conn,
                    "INSERT INTO daily_steps (id, user_id, recorded_date, steps, source, synced_at) "
                    "VALUES (?, ?, ?, ?, ?, ?) "
                    "ON CONFLICT (user_id, recorded_date) DO UPDATE SET "
                    "steps = excluded.steps, source = excluded.source, synced_at = excluded.synced_at",
                    (_new_id(), user_id, day, steps, source, synced_at),
                )
                dates.append(recorded_date)
        return self.list_for_user(user_id, since_date=min(dates))

    def list_for_user(self, user_id: str, since_date: date | None = None) -> list[DailyHealthMetricsRecord]:
        sql = "SELECT * FROM daily_health_metrics WHERE user_id = ?"
        params: tuple[Any, ...] = (user_id,)
        if since_date is not None:
            sql += " AND recorded_date >= ?"
            params += (to_db_date(self._conn, since_date),)
        sql += " ORDER BY recorded_date ASC"
        return [_daily_health_metrics_from_row(row) for row in fetchall(self._conn, sql, params)]

    def get_for_date(self, user_id: str, recorded_date: date) -> DailyHealthMetricsRecord | None:
        rows = fetchall(
            self._conn,
            "SELECT * FROM daily_health_metrics WHERE user_id = ? AND recorded_date = ?",
            (user_id, to_db_date(self._conn, recorded_date)),
        )
        return _daily_health_metrics_from_row(rows[0]) if rows else None
