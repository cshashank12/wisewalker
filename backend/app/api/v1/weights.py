"""Weigh-ins with an EWMA trend, the 12-week forecast and the live what-if simulator."""

from dataclasses import asdict
from datetime import date, datetime, timedelta, tzinfo
from typing import Annotated, Any

from fastapi import APIRouter, Query, Response

from app.api.v1.deps import ConnectionDep, NowDep, TzOffsetQuery
from app.api.v1.errors import AppError
from app.api.v1.schemas import (
    WeightForecastOut,
    WeightLogIn,
    WeightLogOut,
    WeightLogsOut,
    WeightSimulationIn,
)
from app.api.v1.shared import (
    body_validation_error,
    current_weight_kg,
    local_now,
    localize_entries,
    require_profile,
    resolve_local_tz,
)
from app.domain.types import WeightLogEntry
from app.domain.weight_predictor import compute_ewma_series, compute_simulation_extra_kcal, forecast_weight
from app.security.auth import CurrentUser
from app.storage.models import UserProfileRecord, WeightLogRecord
from app.storage.repositories import ExerciseLogRepository, ProfileRepository, WeightLogRepository

router = APIRouter(prefix="/weights", tags=["weights"])

# Someone east of UTC weighs in on a local date that is still tomorrow in UTC.
_FUTURE_SLACK = timedelta(days=1)


def _trend_by_date(entries: list[WeightLogEntry]) -> dict[date, float]:
    return {recorded: trend for recorded, _, trend in compute_ewma_series(entries)}


def _weight_out(record: WeightLogRecord, trend_kg: float) -> WeightLogOut:
    return WeightLogOut(
        id=record.id,
        recorded_date=record.recorded_date,
        weight_kg=record.weight_kg,
        trend_weight_kg=round(trend_kg, 2),
        note=record.note,
        source=record.source,
        created_at=record.created_at,
    )


def _forecast_today(today: date, entries: list[WeightLogEntry]) -> date:
    """The user's today, or the newest weigh-in date if that is already ahead of it.

    The forecast ignores weigh-ins dated after "today", so without this a morning weigh-in east
    of UTC (when the client sent no offset) would be dropped from the trend until UTC catches up.
    """
    allowed = [entry.recorded_date for entry in entries if entry.recorded_date <= today + _FUTURE_SLACK]
    return max([today, *allowed])


def _build_forecast(
    conn: Any,
    user_id: str,
    record: UserProfileRecord,
    now: datetime,
    tz: tzinfo,
    simulated_extra_kcal: float = 0.0,
) -> WeightForecastOut:
    profile = ProfileRepository(conn).to_domain(record)
    weight_repo = WeightLogRepository(conn)
    weight_entries = [weight_repo.to_domain(entry) for entry in weight_repo.list_for_user(user_id)]
    exercise_repo = ExerciseLogRepository(conn)
    # Local timestamps so the recent exercise burn is bucketed by the user's own calendar days.
    exercise_entries = localize_entries(
        (exercise_repo.to_domain(entry) for entry in exercise_repo.list_for_user(user_id)), tz
    )
    today = _forecast_today(local_now(now, tz).date(), weight_entries)

    forecast = forecast_weight(profile, weight_entries, exercise_entries, today, simulated_extra_kcal)
    return WeightForecastOut(
        **asdict(forecast),
        target_weight_kg=profile.target_weight_kg,
        extra_daily_kcal=forecast.simulated_extra_kcal_per_day,
    )


@router.get("", response_model=WeightLogsOut)
def list_weights(
    user: CurrentUser,
    conn: ConnectionDep,
    now: NowDep,
    days: Annotated[int, Query(ge=1, le=730)] = 90,
    tz_offset_min: TzOffsetQuery = None,
) -> WeightLogsOut:
    """Weigh-ins from the last `days` calendar days (today included), oldest first.

    Days follow the user's calendar when `tz_offset_min` is sent, UTC otherwise. The trend is smoothed
    over the user's whole history first and only then sliced to the window, so a shorter window never
    changes a trend value.
    """
    repo = WeightLogRepository(conn)
    records = repo.list_for_user(user.id)
    trends = _trend_by_date([repo.to_domain(record) for record in records])
    since = local_now(now, resolve_local_tz(tz_offset_min)).date() - timedelta(days=days - 1)
    return WeightLogsOut(
        logs=[_weight_out(record, trends[record.recorded_date]) for record in records if record.recorded_date >= since],
        current_trend_weight_kg=round(trends[records[-1].recorded_date], 2) if records else None,
    )


@router.post("", response_model=WeightLogOut, status_code=201)
def upsert_weight(body: WeightLogIn, user: CurrentUser, conn: ConnectionDep, now: NowDep) -> WeightLogOut:
    """Save the weigh-in for `recorded_date`; re-entering a day replaces it so the trend never double-counts it."""
    if body.recorded_date > now.date() + _FUTURE_SLACK:
        raise body_validation_error("recorded_date", "recorded_date cannot be in the future.")
    repo = WeightLogRepository(conn)
    record = repo.upsert_for_date(user.id, body.recorded_date, body.weight_kg, note=body.note, source=body.source)
    trends = _trend_by_date([repo.to_domain(entry) for entry in repo.list_for_user(user.id)])
    return _weight_out(record, trends[record.recorded_date])


@router.get("/forecast", response_model=WeightForecastOut)
def get_forecast(
    user: CurrentUser, conn: ConnectionDep, now: NowDep, tz_offset_min: TzOffsetQuery = None
) -> WeightForecastOut:
    """12-week forecast starting on the user's today (`tz_offset_min`, UTC when omitted)."""
    return _build_forecast(conn, user.id, require_profile(conn, user.id), now, resolve_local_tz(tz_offset_min))


@router.post("/simulate", response_model=WeightForecastOut)
def simulate(
    body: WeightSimulationIn,
    user: CurrentUser,
    conn: ConnectionDep,
    now: NowDep,
    tz_offset_min: TzOffsetQuery = None,
) -> WeightForecastOut:
    """What-if forecast: the same model plus the extra daily kcal of the habits in the request."""
    record = require_profile(conn, user.id)
    extra_kcal = compute_simulation_extra_kcal(
        current_weight_kg(conn, user.id, record),
        body.daily_walks_count,
        body.walk_duration_min,
        body.walk_speed_kmh,
        body.daily_snacks_count,
        body.snack_slug,
    )
    return _build_forecast(conn, user.id, record, now, resolve_local_tz(tz_offset_min), extra_kcal)


@router.delete("/{log_id}", status_code=204)
def delete_weight(log_id: str, user: CurrentUser, conn: ConnectionDep) -> Response:
    if not WeightLogRepository(conn).delete_for_user(user.id, log_id):
        raise AppError(404, "WEIGHT_LOG_NOT_FOUND", "Weight log not found.")
    return Response(status_code=204)
