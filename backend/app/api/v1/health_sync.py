"""Full Android Health Connect sync: daily steps, floors climbed, distance, active kcal, hourly ladder, and workouts."""

import json
from datetime import timedelta
from typing import Annotated, Any

from fastapi import APIRouter, Query

from app.api.v1.deps import ConnectionDep, NowDep, TzOffsetQuery
from app.api.v1.schemas import (
    DailyHealthMetricOut,
    HealthMetricsListOut,
    HealthMetricsSyncIn,
    HealthMetricsSyncOut,
    HealthWorkoutIn,
)
from app.api.v1.shared import as_utc, body_validation_error, current_weight_kg, local_now, resolve_local_tz
from app.domain.met_engine import calculate_session_metrics, get_catalog_item, resolve_exercise_met
from app.domain.types import ExerciseCategory, PrimaryGoal, TimingTag
from app.security.auth import CurrentUser
from app.storage.models import DailyHealthMetricsRecord
from app.storage.repositories import (
    DailyHealthMetricsRepository,
    ExerciseLogRepository,
    ProfileRepository,
)

router = APIRouter(prefix="/health-sync", tags=["health-sync"])

_FUTURE_SLACK = timedelta(days=1)
_WALK_WORKOUT_TYPES = {"walking", "hiking", "running", "runningTreadmill", "wheelchairWalkPace"}


def _to_out(record: DailyHealthMetricsRecord) -> DailyHealthMetricOut:
    hourly: list[int] | None = None
    if record.hourly_steps_json:
        try:
            parsed = json.loads(record.hourly_steps_json)
            if isinstance(parsed, list) and len(parsed) == 24:
                hourly = [int(v) for v in parsed]
        except (ValueError, TypeError):
            hourly = None
    return DailyHealthMetricOut(
        recorded_date=record.recorded_date,
        steps=record.steps,
        floors_climbed=round(record.floors_climbed, 1),
        distance_meters=round(record.distance_meters, 1),
        active_kcal=round(record.active_kcal, 1),
        avg_speed_kmh=round(record.avg_speed_kmh, 2) if record.avg_speed_kmh is not None else None,
        hourly_steps=hourly,
        source=record.source,
        synced_at=record.synced_at,
    )


def _match_walk_slug(speed_kmh: float | None, workout_type: str) -> tuple[str, str]:
    if workout_type == "hiking":
        return "walk_power", "Health Connect Hike"
    if speed_kmh is None:
        return "walk_steady", "Health Connect Walk"
    if speed_kmh < 4.0:
        return "walk_stroll", "Gentle Stroll (Health Connect)"
    if speed_kmh < 5.0:
        return "walk_steady", "Steady Walk (Health Connect)"
    if speed_kmh < 6.0:
        return "walk_brisk", "Brisk Walk (Health Connect)"
    return "walk_power", "Power Walk (Health Connect)"


def _infer_timing_tag(local_hour: int) -> TimingTag:
    if 6 <= local_hour <= 10:
        return TimingTag.POST_BREAKFAST
    if 12 <= local_hour <= 15:
        return TimingTag.POST_LUNCH
    if 19 <= local_hour <= 22:
        return TimingTag.POST_DINNER
    return TimingTag.OTHER


def _build_list_out(records: list[DailyHealthMetricsRecord], today_date: Any) -> HealthMetricsListOut:
    logs = [_to_out(r) for r in records]
    today_item = next((item for item in logs if item.recorded_date == today_date), None)
    speeds = [item.avg_speed_kmh for item in logs if item.avg_speed_kmh is not None]
    recent_avg_speed = round(sum(speeds) / len(speeds), 2) if speeds else None
    last_synced = max((r.synced_at for r in records), default=None)
    return HealthMetricsListOut(
        logs=logs,
        today=today_item,
        recent_avg_speed_kmh=recent_avg_speed,
        last_synced_at=last_synced,
    )


def _import_workouts(
    conn: Any,
    user_id: str,
    workouts: list[HealthWorkoutIn],
    tz: Any,
) -> tuple[int, int]:
    """Import walking/hiking/running workouts idempotently into ``exercise_logs``."""
    profile = ProfileRepository(conn).get_by_user_id(user_id)
    if profile is None or not workouts:
        return 0, len(workouts)

    weight_kg = current_weight_kg(conn, user_id, profile)
    repo = ExerciseLogRepository(conn)
    imported = 0
    skipped = 0

    for workout in workouts:
        if workout.workout_type not in _WALK_WORKOUT_TYPES:
            skipped += 1
            continue
        started = as_utc(workout.started_at)
        ended = as_utc(workout.ended_at)
        if ended < started:
            skipped += 1
            continue
        speed_kmh: float | None = None
        if workout.distance_meters is not None and workout.distance_meters > 0 and workout.duration_min > 0:
            raw_speed = (workout.distance_meters / 1000.0) / (workout.duration_min / 60.0)
            if 1.0 <= raw_speed <= 12.0:
                speed_kmh = round(raw_speed, 2)

        slug, fallback_name = _match_walk_slug(speed_kmh, workout.workout_type)
        catalog_item = get_catalog_item(slug)
        category = catalog_item.category if catalog_item is not None else ExerciseCategory.WALK
        computed_met, effective_speed = resolve_exercise_met(slug, category, speed_kmh, 0.0)
        met_minutes, estimated_kcal, _ = calculate_session_metrics(computed_met, weight_kg, workout.duration_min)
        if workout.kcal is not None and workout.kcal > 0:
            estimated_kcal = round(workout.kcal, 1)

        local_start = started.astimezone(tz)
        _, created = repo.create_or_get_idempotent(
            user_id,
            exercise_slug=slug,
            exercise_name=fallback_name,
            category=category,
            duration_min=round(workout.duration_min, 1),
            speed_kmh=effective_speed,
            incline_pct=0.0,
            computed_met=computed_met,
            met_minutes=met_minutes,
            estimated_kcal=estimated_kcal,
            timing_tag=_infer_timing_tag(local_start.hour),
            purpose_tag=PrimaryGoal(profile.primary_goal),
            started_at=started,
            ended_at=ended,
            source="health_connect",
            external_event_id=f"hc-workout-{workout.platform_id}",
        )
        if created:
            imported += 1
        else:
            skipped += 1

    return imported, skipped


@router.get("/daily", response_model=HealthMetricsListOut)
def list_daily_health(
    user: CurrentUser,
    conn: ConnectionDep,
    now: NowDep,
    days: Annotated[int, Query(ge=1, le=90)] = 7,
    tz_offset_min: TzOffsetQuery = None,
) -> HealthMetricsListOut:
    """Return daily Health Connect metrics (steps, floors, distance, active kcal, hourly ladder)."""
    tz = resolve_local_tz(tz_offset_min)
    today = local_now(now, tz).date()
    since = today - timedelta(days=days - 1)
    records = DailyHealthMetricsRepository(conn).list_for_user(user.id, since_date=since)
    return _build_list_out(records, today)


@router.post("/daily", response_model=HealthMetricsSyncOut)
def sync_daily_health(
    body: HealthMetricsSyncIn,
    user: CurrentUser,
    conn: ConnectionDep,
    now: NowDep,
    tz_offset_min: TzOffsetQuery = None,
) -> HealthMetricsSyncOut:
    """Upsert daily Health Connect metrics and idempotently import walking workouts into the Pace Ladder/log."""
    max_date = now.date() + _FUTURE_SLACK
    for idx, entry in enumerate(body.entries):
        if entry.recorded_date > max_date:
            raise body_validation_error(f"entries[{idx}].recorded_date", "recorded_date cannot be in the future.")

    tz = resolve_local_tz(tz_offset_min)
    today = local_now(now, tz).date()

    # Compute average walking speed per local date from workouts when available.
    workout_speeds: dict[Any, list[float]] = {}
    for w in body.workouts:
        if w.workout_type in _WALK_WORKOUT_TYPES and w.distance_meters and w.distance_meters > 0 and w.duration_min > 0:
            raw_speed = (w.distance_meters / 1000.0) / (w.duration_min / 60.0)
            if 1.0 <= raw_speed <= 12.0:
                w_date = as_utc(w.started_at).astimezone(tz).date()
                workout_speeds.setdefault(w_date, []).append(raw_speed)

    # Deduplicate same date in batch, keeping highest counts.
    merged: dict[Any, dict[str, Any]] = {}
    for entry in body.entries:
        speeds = workout_speeds.get(entry.recorded_date)
        computed_avg = round(sum(speeds) / len(speeds), 2) if speeds else entry.avg_speed_kmh
        hourly_json = json.dumps(entry.hourly_steps) if entry.hourly_steps is not None else None
        prev = merged.get(entry.recorded_date)
        if prev is None or entry.steps >= prev["steps"]:
            merged[entry.recorded_date] = {
                "recorded_date": entry.recorded_date,
                "steps": entry.steps,
                "floors_climbed": entry.floors_climbed,
                "distance_meters": entry.distance_meters,
                "active_kcal": entry.active_kcal,
                "avg_speed_kmh": computed_avg,
                "hourly_steps_json": hourly_json,
                "source": entry.source,
            }

    repo = DailyHealthMetricsRepository(conn)
    if merged:
        repo.upsert_many(user.id, list(merged.values()))
    imported, skipped = _import_workouts(conn, user.id, body.workouts, tz)

    since = today - timedelta(days=6)
    records = repo.list_for_user(user.id, since_date=since)
    summary = _build_list_out(records, today)
    return HealthMetricsSyncOut(
        **summary.model_dump(),
        synced_days=len(merged),
        workouts_imported=imported,
        workouts_skipped=skipped,
    )
