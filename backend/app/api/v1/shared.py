"""Helpers shared by the guidance, exercise and weight routers."""

from collections.abc import Iterable
from dataclasses import replace
from datetime import UTC, date, datetime, time, timedelta, timezone, tzinfo
from typing import Any

from app.api.v1.errors import AppError
from app.domain.types import ExerciseLogEntry
from app.storage.models import UserProfileRecord
from app.storage.repositories import ProfileRepository, WeightLogRepository

PROFILE_REQUIRED_MESSAGE = "Complete your profile to personalize your plan."


def require_profile(conn: Any, user_id: str) -> UserProfileRecord:
    """The user's profile, or a ``409 PROFILE_REQUIRED`` that routes the client to onboarding."""
    profile = ProfileRepository(conn).get_by_user_id(user_id)
    if profile is None:
        raise AppError(409, "PROFILE_REQUIRED", PROFILE_REQUIRED_MESSAGE)
    return profile


def current_weight_kg(conn: Any, user_id: str, profile: UserProfileRecord) -> float:
    """Latest logged weight, falling back to the weight entered at onboarding."""
    latest = WeightLogRepository(conn).get_latest(user_id)
    return latest.weight_kg if latest is not None else profile.starting_weight_kg


def as_utc(value: datetime) -> datetime:
    """Aware datetimes are converted to UTC; naive ones are taken to already be UTC."""
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


def resolve_local_tz(tz_offset_min: int | None) -> tzinfo:
    """The user's fixed UTC offset, or UTC when the client did not send one.

    `tz_offset_min` is minutes *east* of UTC, i.e. JavaScript's `-new Date().getTimezoneOffset()`
    (IST `+330`, US Pacific `-480`, Sydney summer `+660`).
    """
    return UTC if tz_offset_min is None else timezone(timedelta(minutes=tz_offset_min))


def local_now(now: datetime, tz: tzinfo) -> datetime:
    """The request's clock on the user's own wall clock."""
    return as_utc(now).astimezone(tz)


def localize_entries(entries: Iterable[ExerciseLogEntry], tz: tzinfo) -> list[ExerciseLogEntry]:
    """Exercise logs with `started_at` / `ended_at` on the user's clock, so `.date()` is their calendar day."""
    return [
        replace(
            entry,
            started_at=as_utc(entry.started_at).astimezone(tz),
            ended_at=as_utc(entry.ended_at).astimezone(tz),
        )
        for entry in entries
    ]


def start_of_day(day: date, tz: tzinfo = UTC) -> datetime:
    """Midnight at the start of `day` in `tz` (UTC unless the user's offset is known)."""
    return datetime.combine(day, time.min, tzinfo=tz)


def body_validation_error(field: str, message: str) -> AppError:
    """A `422 VALIDATION_ERROR` for a rule that needs more than the request body, in the standard details shape."""
    detail = {"loc": ["body", field], "message": message, "type": "value_error"}
    return AppError(422, "VALIDATION_ERROR", "Request validation failed.", [detail])
