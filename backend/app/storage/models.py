"""Typed row records for the WalkWise tables (Spec section 5).

Ids are UUID strings, timestamps are timezone-aware UTC ``datetime`` values and
``recorded_date`` is a plain ``date``. Enumerated columns stay plain strings here;
the repositories convert them to domain enums in ``to_domain``.
"""

from dataclasses import dataclass
from datetime import date, datetime


@dataclass(frozen=True)
class UserRecord:
    id: str
    email: str
    password_hash: str
    created_at: datetime


@dataclass(frozen=True)
class UserProfileRecord:
    id: str
    user_id: str
    display_name: str
    age: int
    sex: str
    height_cm: float
    starting_weight_kg: float
    target_weight_kg: float
    primary_goal: str
    lifestyle_level: str
    breakfast_time: str
    lunch_time: str
    dinner_time: str
    unit_system: str
    updated_at: datetime


@dataclass(frozen=True)
class ExerciseLogRecord:
    id: str
    user_id: str
    exercise_slug: str
    exercise_name: str
    category: str
    duration_min: float
    speed_kmh: float | None
    incline_pct: float
    computed_met: float
    met_minutes: float
    estimated_kcal: float
    timing_tag: str
    purpose_tag: str
    started_at: datetime
    ended_at: datetime
    source: str
    cadence_spm: int | None
    external_event_id: str | None
    created_at: datetime


@dataclass(frozen=True)
class WeightLogRecord:
    id: str
    user_id: str
    recorded_date: date
    weight_kg: float
    note: str | None
    source: str
    created_at: datetime


@dataclass(frozen=True)
class DailyStepsRecord:
    id: str
    user_id: str
    recorded_date: date
    steps: int
    source: str
    synced_at: datetime


@dataclass(frozen=True)
class DailyHealthMetricsRecord:
    id: str
    user_id: str
    recorded_date: date
    steps: int
    floors_climbed: float
    distance_meters: float
    active_kcal: float
    avg_speed_kmh: float | None
    hourly_steps_json: str | None
    source: str
    synced_at: datetime
