"""Today's personalised guidance: daily windows, pace ladder, weekly ring and the "how we calculate this" drawer."""

from typing import Annotated

from fastapi import APIRouter, Query

from app.api.v1.deps import ConnectionDep, NowDep, TzOffsetQuery
from app.api.v1.schemas import (
    HHMM_PATTERN,
    DailyWindowOut,
    GuidanceTodayOut,
    PaceLadderItemOut,
    ProfileSummaryOut,
    ScienceBreakdownOut,
    SciencePillarOut,
    WeeklyPillarOut,
    WeeklySummaryOut,
)
from app.api.v1.shared import current_weight_kg, local_now, localize_entries, require_profile, resolve_local_tz
from app.domain.pitss_fitt import age_adjusted_brisk_speed, evaluate_weekly_habits
from app.domain.recommender import build_daily_movement_plan, build_pace_ladder
from app.security.auth import CurrentUser
from app.storage.repositories import ExerciseLogRepository, ProfileRepository

router = APIRouter(prefix="/guidance", tags=["guidance"])

WHO_OPTIMAL_MIN_MET_MINUTES = 500
WHO_OPTIMAL_MAX_MET_MINUTES = 1000


@router.get("/today", response_model=GuidanceTodayOut)
def get_today(
    user: CurrentUser,
    conn: ConnectionDep,
    now: NowDep,
    current_time: Annotated[str | None, Query(pattern=HHMM_PATTERN)] = None,
    tz_offset_min: TzOffsetQuery = None,
) -> GuidanceTodayOut:
    """Personalised plan for the user's own calendar day.

    `tz_offset_min` puts "today", the done windows, streak and weekly ring on the user's calendar (UTC when
    omitted). `current_time` (`HH:MM`, the user's local clock) picks the `next_up` window; when it is omitted
    but `tz_offset_min` is sent, the user's clock is derived from the server time.
    """
    record = require_profile(conn, user.id)
    profile = ProfileRepository(conn).to_domain(record)
    weight_kg = current_weight_kg(conn, user.id, record)
    tz = resolve_local_tz(tz_offset_min)
    users_now = local_now(now, tz)
    today = users_now.date()
    if current_time is None and tz_offset_min is not None:
        current_time = users_now.strftime("%H:%M")

    exercise_repo = ExerciseLogRepository(conn)
    logs = localize_entries((exercise_repo.to_domain(entry) for entry in exercise_repo.list_for_user(user.id)), tz)
    today_logs = [log for log in logs if log.started_at.date() == today]

    windows = build_daily_movement_plan(profile, weight_kg, today_logs, current_time)
    ladder = build_pace_ladder(profile.age, weight_kg)
    report = evaluate_weekly_habits(profile, weight_kg, logs, today, current_time)

    return GuidanceTodayOut(
        profile_summary=ProfileSummaryOut(
            display_name=profile.display_name,
            age=profile.age,
            current_weight_kg=weight_kg,
            target_weight_kg=profile.target_weight_kg,
            primary_goal=profile.primary_goal,
            age_target_brisk_kmh=age_adjusted_brisk_speed(profile.age),
        ),
        daily_windows=[DailyWindowOut.model_validate(window) for window in windows],
        pace_ladder=[PaceLadderItemOut.model_validate(rung) for rung in ladder],
        weekly_summary=WeeklySummaryOut(
            weekly_goal_pct=report.weekly_goal_pct,
            active_days_last_7=report.active_days_last_7,
            current_streak_days=report.current_streak_days,
            sustainability_tier=report.sustainability_tier,
            pillars=[WeeklyPillarOut.model_validate(pillar) for pillar in report.pillars],
            simplest_next_win=report.simplest_next_win,
        ),
        science_breakdown=ScienceBreakdownOut(
            weekly_met_minutes=report.weekly_met_minutes,
            who_target_met_minutes=report.who_target_met_minutes,
            who_optimal_min=WHO_OPTIMAL_MIN_MET_MINUTES,
            who_optimal_max=WHO_OPTIMAL_MAX_MET_MINUTES,
            pillars=[SciencePillarOut.model_validate(pillar) for pillar in report.pillars],
        ),
    )
