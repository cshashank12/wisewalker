"""Curated micro-exercise catalog, on-demand recommendations and the user's exercise log."""

from datetime import timedelta
from typing import Annotated

from fastapi import APIRouter, Query, Response

from app.api.v1.deps import ConnectionDep, NowDep, TzOffsetQuery
from app.api.v1.errors import AppError
from app.api.v1.schemas import (
    ExerciseCatalogItemOut,
    ExerciseCatalogOut,
    ExerciseLogIn,
    ExerciseLogOut,
    ExerciseLogsOut,
    ExerciseRecommendationOut,
    RecommendationsOut,
    RecommendIn,
)
from app.api.v1.shared import (
    as_utc,
    body_validation_error,
    current_weight_kg,
    local_now,
    localize_entries,
    require_profile,
    resolve_local_tz,
    start_of_day,
)
from app.domain.met_engine import EXERCISE_CATALOG, calculate_session_metrics, get_catalog_item, resolve_exercise_met
from app.domain.pitss_fitt import determine_sustainability_tier
from app.domain.recommender import recommend_micro_exercises
from app.domain.types import ExerciseCategory, PrimaryGoal
from app.security.auth import CurrentUser
from app.storage.repositories import ExerciseLogRepository, ProfileRepository

router = APIRouter(prefix="/exercises", tags=["exercises"])

CUSTOM_EXERCISE_NAME = "Custom Move"
CUSTOM_EXERCISE_CATEGORY = ExerciseCategory.MICRO_BURST
_TIER_WINDOW_DAYS = 14


@router.get("/catalog", response_model=ExerciseCatalogOut)
def get_catalog() -> ExerciseCatalogOut:
    """The ten curated Phase 1 moves. Public: it is static reference data."""
    return ExerciseCatalogOut(items=[ExerciseCatalogItemOut.model_validate(item) for item in EXERCISE_CATALOG])


@router.post("/recommend", response_model=RecommendationsOut)
def recommend(
    body: RecommendIn,
    user: CurrentUser,
    conn: ConnectionDep,
    now: NowDep,
    tz_offset_min: TzOffsetQuery = None,
) -> RecommendationsOut:
    """Top three moves for the slot; the habit stage comes from the 14 days before the user's own today."""
    record = require_profile(conn, user.id)
    profile = ProfileRepository(conn).to_domain(record)
    weight_kg = current_weight_kg(conn, user.id, record)
    tz = resolve_local_tz(tz_offset_min)
    today = local_now(now, tz).date()

    repo = ExerciseLogRepository(conn)
    since = start_of_day(today - timedelta(days=_TIER_WINDOW_DAYS), tz)
    recent_logs = localize_entries((repo.to_domain(entry) for entry in repo.list_for_user(user.id, since_dt=since)), tz)
    tier, _ = determine_sustainability_tier(recent_logs, today)

    recommendations = recommend_micro_exercises(
        profile, weight_kg, body.available_minutes, body.timing_tag, tier, body.low_impact_only
    )
    return RecommendationsOut(
        recommendations=[ExerciseRecommendationOut.model_validate(item) for item in recommendations]
    )


@router.get("/logs", response_model=ExerciseLogsOut)
def list_logs(
    user: CurrentUser,
    conn: ConnectionDep,
    now: NowDep,
    days: Annotated[int, Query(ge=1, le=365)] = 30,
    tz_offset_min: TzOffsetQuery = None,
) -> ExerciseLogsOut:
    """The user's logs from the last `days` calendar days (today included), oldest first.

    Days follow the user's calendar when `tz_offset_min` is sent, UTC otherwise.
    """
    tz = resolve_local_tz(tz_offset_min)
    since = start_of_day(local_now(now, tz).date() - timedelta(days=days - 1), tz)
    records = ExerciseLogRepository(conn).list_for_user(user.id, since_dt=since)
    return ExerciseLogsOut(logs=[ExerciseLogOut.model_validate(record) for record in records])


@router.post("/logs", response_model=ExerciseLogOut, status_code=201)
def create_log(
    body: ExerciseLogIn, response: Response, user: CurrentUser, conn: ConnectionDep, now: NowDep
) -> ExerciseLogOut:
    """Log a completed move. MET, MET-minutes and kcal are computed here, never taken from the client.

    Replaying an `external_event_id` returns the already stored log with `200` instead of inserting again.
    """
    profile = require_profile(conn, user.id)

    catalog_item = get_catalog_item(body.exercise_slug)
    if catalog_item is not None:
        if body.category is not None and body.category is not catalog_item.category:
            raise body_validation_error("category", f"{catalog_item.slug} is a {catalog_item.category.value} exercise.")
        category = catalog_item.category
        exercise_name = body.exercise_name or catalog_item.name
    else:
        category = body.category or CUSTOM_EXERCISE_CATEGORY
        exercise_name = body.exercise_name or CUSTOM_EXERCISE_NAME

    duration = timedelta(minutes=body.duration_min)
    started_at = as_utc(body.started_at) if body.started_at is not None else None
    ended_at = as_utc(body.ended_at) if body.ended_at is not None else None
    if started_at is None and ended_at is None:
        ended_at = as_utc(now)
        started_at = ended_at - duration
    elif started_at is None:
        started_at = ended_at - duration
    elif ended_at is None:
        ended_at = started_at + duration
    elif ended_at < started_at:
        raise body_validation_error("ended_at", "ended_at must not be before started_at.")

    computed_met, effective_speed = resolve_exercise_met(body.exercise_slug, category, body.speed_kmh, body.incline_pct)
    met_minutes, estimated_kcal, _ = calculate_session_metrics(
        computed_met, current_weight_kg(conn, user.id, profile), body.duration_min
    )

    record, created = ExerciseLogRepository(conn).create_or_get_idempotent(
        user.id,
        exercise_slug=body.exercise_slug,
        exercise_name=exercise_name,
        category=category,
        duration_min=body.duration_min,
        speed_kmh=effective_speed,
        incline_pct=body.incline_pct,
        computed_met=computed_met,
        met_minutes=met_minutes,
        estimated_kcal=estimated_kcal,
        timing_tag=body.timing_tag,
        purpose_tag=body.purpose_tag or PrimaryGoal(profile.primary_goal),
        started_at=started_at,
        ended_at=ended_at,
        source=body.source,
        cadence_spm=body.cadence_spm,
        external_event_id=body.external_event_id,
    )
    if not created:
        response.status_code = 200
    return ExerciseLogOut.model_validate(record)


@router.delete("/logs/{log_id}", status_code=204)
def delete_log(log_id: str, user: CurrentUser, conn: ConnectionDep) -> Response:
    if not ExerciseLogRepository(conn).delete_for_user(user.id, log_id):
        raise AppError(404, "LOG_NOT_FOUND", "Exercise log not found.")
    return Response(status_code=204)
