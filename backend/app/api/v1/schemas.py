"""Pydantic request/response schemas for the ``/api/v1`` REST contract (Spec sections 5-7)."""

import re
from datetime import date, datetime
from typing import Annotated, Literal

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, StringConstraints

from app.domain.types import (
    ExerciseCategory,
    LifestyleLevel,
    PrimaryGoal,
    Sex,
    SustainabilityTier,
    TimingTag,
)

_ATOM = r"[a-z0-9!#$%&'*+/=?^_`{|}~-]+"
_LABEL = r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?"
_EMAIL_RE = re.compile(rf"{_ATOM}(?:\.{_ATOM})*@{_LABEL}(?:\.{_LABEL})+")
_MAX_EMAIL_LENGTH = 254
_MAX_LOCAL_PART_LENGTH = 64
HHMM_PATTERN = r"^([01]\d|2[0-3]):[0-5]\d$"


def normalize_email(value: str) -> str:
    """Trim, lowercase and strictly validate an ASCII email address."""
    email = value.strip()
    local_part = email.partition("@")[0]
    # isascii() runs before lower() because a few non-ASCII characters (e.g. the Kelvin sign) lowercase to ASCII.
    if (
        not email.isascii()
        or len(email) > _MAX_EMAIL_LENGTH
        or len(local_part) > _MAX_LOCAL_PART_LENGTH
        or not _EMAIL_RE.fullmatch(email.lower())
    ):
        raise ValueError("Enter a valid email address.")
    return email.lower()


Email = Annotated[str, AfterValidator(normalize_email)]
NewPassword = Annotated[str, Field(min_length=8, max_length=128)]
LoginPassword = Annotated[str, Field(min_length=1, max_length=128)]
HHMM = Annotated[str, Field(pattern=HHMM_PATTERN)]


class RegisterRequest(BaseModel):
    email: Email
    password: NewPassword


class LoginRequest(BaseModel):
    email: Email
    password: LoginPassword


class RefreshRequest(BaseModel):
    refresh_token: Annotated[str, Field(min_length=1, max_length=4096)]


class UserOut(BaseModel):
    id: str
    email: str
    has_profile: bool


class TokenPairOut(BaseModel):
    access_token: str
    refresh_token: str
    token_type: Literal["bearer"] = "bearer"


class AuthOut(TokenPairOut):
    user: UserOut


class ProfileIn(BaseModel):
    display_name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
    age: Annotated[int, Field(ge=13, le=110)]
    sex: Sex
    height_cm: Annotated[float, Field(ge=90.0, le=250.0, allow_inf_nan=False)]
    starting_weight_kg: Annotated[float, Field(ge=25.0, le=300.0, allow_inf_nan=False)]
    target_weight_kg: Annotated[float, Field(ge=25.0, le=300.0, allow_inf_nan=False)]
    primary_goal: PrimaryGoal
    lifestyle_level: LifestyleLevel
    breakfast_time: HHMM = "08:30"
    lunch_time: HHMM = "13:30"
    dinner_time: HHMM = "20:00"
    unit_system: Literal["metric", "imperial"] = "metric"


class ProfileOut(ProfileIn):
    updated_at: datetime
    bmr: float
    tdee: float
    age_target_brisk_kmh: float


# --- guidance -------------------------------------------------------------------------


class _FromAttributes(BaseModel):
    """Output models that are filled straight from domain dataclasses or storage records."""

    model_config = ConfigDict(from_attributes=True)


class ProfileSummaryOut(BaseModel):
    display_name: str
    age: int
    current_weight_kg: float
    target_weight_kg: float
    primary_goal: PrimaryGoal
    age_target_brisk_kmh: float


class DailyWindowOut(_FromAttributes):
    id: str
    timing_tag: TimingTag
    window_label: str
    scheduled_time: str
    featured: bool
    exercise_slug: str
    exercise_name: str
    duration_min: int
    logged_duration_min: float = 0.0
    remaining_duration_min: float = 0.0
    target_speed_kmh: float | None
    estimated_kcal: float
    logged_kcal: float = 0.0
    talk_test_cue: str
    why_it_helps: str
    status: Literal["done", "next_up", "upcoming"]


class PaceLadderItemOut(_FromAttributes):
    slug: str
    name: str
    category: ExerciseCategory
    speed_kmh: float | None
    cadence_spm: int | None
    default_min: int
    met: float
    kcal_per_10_min: float
    kcal_default_session: float
    minutes_per_100_kcal: float
    talk_test_cue: str
    featured: bool
    best_time_tip: str


class WeeklyPillarOut(_FromAttributes):
    key: str
    plain_label: str
    score: int
    status_tag: str


class SciencePillarOut(_FromAttributes):
    key: str
    plain_label: str
    pitss_label: str
    fitt_label: str
    score: int
    status_tag: str


class WeeklySummaryOut(BaseModel):
    weekly_goal_pct: int
    active_days_last_7: int
    current_streak_days: int
    sustainability_tier: SustainabilityTier
    pillars: list[WeeklyPillarOut]
    simplest_next_win: str


class ScienceBreakdownOut(BaseModel):
    weekly_met_minutes: float
    who_target_met_minutes: int
    who_optimal_min: int
    who_optimal_max: int
    pillars: list[SciencePillarOut]


class GuidanceTodayOut(BaseModel):
    profile_summary: ProfileSummaryOut
    daily_windows: list[DailyWindowOut]
    pace_ladder: list[PaceLadderItemOut]
    weekly_summary: WeeklySummaryOut
    science_breakdown: ScienceBreakdownOut


# --- exercises ------------------------------------------------------------------------

ExerciseSlug = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=40)]
ExerciseName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
SourceName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=24)]


class ExerciseCatalogItemOut(_FromAttributes):
    slug: str
    name: str
    category: ExerciseCategory
    default_min: int
    base_met: float
    speed_driven: bool
    default_speed_kmh: float | None
    best_timing_windows: list[TimingTag]
    talk_test_cue: str
    low_impact: bool
    purpose_tags: list[PrimaryGoal]


class ExerciseCatalogOut(BaseModel):
    items: list[ExerciseCatalogItemOut]


class RecommendIn(BaseModel):
    available_minutes: Annotated[int, Field(ge=2, le=30)]
    timing_tag: TimingTag
    low_impact_only: bool = False


class ExerciseRecommendationOut(_FromAttributes):
    slug: str
    name: str
    category: ExerciseCategory
    duration_min: int
    target_speed_kmh: float | None
    met: float
    estimated_kcal: float
    talk_test_cue: str
    why_this_works: str
    score: float


class RecommendationsOut(BaseModel):
    recommendations: list[ExerciseRecommendationOut]


class ExerciseLogIn(BaseModel):
    exercise_slug: ExerciseSlug
    exercise_name: ExerciseName | None = None
    category: ExerciseCategory | None = None
    duration_min: Annotated[float, Field(ge=0.1, le=300.0, allow_inf_nan=False)]
    speed_kmh: Annotated[float, Field(ge=1.0, le=12.0, allow_inf_nan=False)] | None = None
    incline_pct: Annotated[float, Field(ge=0.0, le=25.0, allow_inf_nan=False)] = 0.0
    timing_tag: TimingTag = TimingTag.OTHER
    purpose_tag: PrimaryGoal | None = None
    started_at: datetime | None = None
    ended_at: datetime | None = None
    source: SourceName = "manual_web"
    cadence_spm: Annotated[int, Field(ge=1, le=300)] | None = None
    external_event_id: Annotated[str, StringConstraints(min_length=1, max_length=128)] | None = None


class ExerciseLogOut(_FromAttributes):
    id: str
    exercise_slug: str
    exercise_name: str
    category: ExerciseCategory
    duration_min: float
    speed_kmh: float | None
    incline_pct: float
    computed_met: float
    met_minutes: float
    estimated_kcal: float
    timing_tag: TimingTag
    purpose_tag: PrimaryGoal
    started_at: datetime
    ended_at: datetime
    source: str
    cadence_spm: int | None
    external_event_id: str | None
    created_at: datetime


class ExerciseLogsOut(BaseModel):
    logs: list[ExerciseLogOut]


# --- weights --------------------------------------------------------------------------


class WeightLogIn(BaseModel):
    recorded_date: date
    weight_kg: Annotated[float, Field(ge=25.0, le=300.0, allow_inf_nan=False)]
    note: Annotated[str, Field(max_length=200)] | None = None
    source: SourceName = "manual_web"


class WeightLogOut(BaseModel):
    id: str
    recorded_date: date
    weight_kg: float
    trend_weight_kg: float
    note: str | None
    source: str
    created_at: datetime


class WeightLogsOut(BaseModel):
    logs: list[WeightLogOut]
    current_trend_weight_kg: float | None


class ForecastPointOut(BaseModel):
    week: int
    date: date
    baseline_kg: float
    projected_kg: float
    band_low_kg: float
    band_high_kg: float


class WeightForecastOut(BaseModel):
    current_trend_weight_kg: float
    model_mode: Literal["cold_start", "hybrid_trend"]
    recent_exercise_kcal_per_day: float
    simulated_extra_kcal_per_day: float
    week_4_kg: float
    week_8_kg: float
    week_12_kg: float
    estimated_goal_date: date | None
    weekly_points: list[ForecastPointOut]
    disclaimer: str
    safety_note: str | None
    target_weight_kg: float
    extra_daily_kcal: float


class WeightSimulationIn(BaseModel):
    daily_walks_count: Annotated[int, Field(ge=0, le=6)] = 0
    walk_duration_min: Annotated[float, Field(ge=2.0, le=90.0, allow_inf_nan=False)] = 10.0
    walk_speed_kmh: Annotated[float, Field(ge=2.0, le=9.0, allow_inf_nan=False)] = 5.4
    daily_snacks_count: Annotated[int, Field(ge=0, le=8)] = 0
    snack_slug: ExerciseSlug = "stair_snack"


# --- daily steps (Health Connect) -----------------------------------------------------


class DailyStepEntryIn(BaseModel):
    recorded_date: date
    steps: Annotated[int, Field(ge=0, le=200_000)]
    source: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=32)] = "health_connect"


class DailyStepsSyncIn(BaseModel):
    entries: Annotated[list[DailyStepEntryIn], Field(min_length=1, max_length=31)]


class DailyStepOut(_FromAttributes):
    recorded_date: date
    steps: int
    source: str
    synced_at: datetime


class DailyStepsListOut(BaseModel):
    logs: list[DailyStepOut]
    today_steps: int
    last_synced_at: datetime | None


class DailyStepsSyncOut(BaseModel):
    synced_count: int
    today_steps: int
    last_synced_at: datetime | None
    logs: list[DailyStepOut]


# --- full Health Connect sync (steps, floors, distance, calories, hourly ladder, workouts) ---


class DailyHealthMetricEntryIn(BaseModel):
    recorded_date: date
    steps: Annotated[int, Field(ge=0, le=200_000)] = 0
    floors_climbed: Annotated[float, Field(ge=0.0, le=5000.0, allow_inf_nan=False)] = 0.0
    distance_meters: Annotated[float, Field(ge=0.0, le=200_000.0, allow_inf_nan=False)] = 0.0
    active_kcal: Annotated[float, Field(ge=0.0, le=25_000.0, allow_inf_nan=False)] = 0.0
    avg_speed_kmh: Annotated[float, Field(ge=1.0, le=12.0, allow_inf_nan=False)] | None = None
    hourly_steps: Annotated[list[Annotated[int, Field(ge=0, le=50_000)]], Field(min_length=24, max_length=24)] | None = None
    source: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=32)] = "health_connect"


class HealthWorkoutIn(BaseModel):
    platform_id: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
    workout_type: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=40)] = "walking"
    duration_min: Annotated[float, Field(ge=0.5, le=300.0, allow_inf_nan=False)]
    distance_meters: Annotated[float, Field(ge=0.0, le=200_000.0, allow_inf_nan=False)] | None = None
    kcal: Annotated[float, Field(ge=0.0, le=10_000.0, allow_inf_nan=False)] | None = None
    started_at: datetime
    ended_at: datetime


class HealthMetricsSyncIn(BaseModel):
    entries: Annotated[list[DailyHealthMetricEntryIn], Field(max_length=31)] = []
    workouts: Annotated[list[HealthWorkoutIn], Field(max_length=50)] = []


class DailyHealthMetricOut(BaseModel):
    recorded_date: date
    steps: int
    floors_climbed: float
    distance_meters: float
    active_kcal: float
    avg_speed_kmh: float | None = None
    hourly_steps: list[int] | None = None
    source: str
    synced_at: datetime


class HealthMetricsListOut(BaseModel):
    logs: list[DailyHealthMetricOut]
    today: DailyHealthMetricOut | None
    recent_avg_speed_kmh: float | None
    last_synced_at: datetime | None


class HealthMetricsSyncOut(HealthMetricsListOut):
    synced_days: int
    workouts_imported: int
    workouts_skipped: int
