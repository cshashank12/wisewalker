"""Pure domain types shared by the WalkWise scientific engines (standard library only)."""

from dataclasses import dataclass
from datetime import date, datetime
from enum import Enum


class Sex(str, Enum):
    MALE = "male"
    FEMALE = "female"
    OTHER = "other"


class PrimaryGoal(str, Enum):
    WEIGHT_LOSS = "weight_loss"
    POST_MEAL_BALANCE = "post_meal_balance"
    DAILY_HABIT = "daily_habit"
    CARDIO_STAMINA = "cardio_stamina"


class LifestyleLevel(str, Enum):
    SEDENTARY = "sedentary"
    LIGHTLY_ACTIVE = "lightly_active"
    MODERATELY_ACTIVE = "moderately_active"


class ExerciseCategory(str, Enum):
    WALK = "walk"
    MICRO_BURST = "micro_burst"
    MOBILITY = "mobility"


class TimingTag(str, Enum):
    POST_BREAKFAST = "post_breakfast"
    POST_LUNCH = "post_lunch"
    POST_DINNER = "post_dinner"
    DESK_BREAK = "desk_break"
    FASTED = "fasted"
    OTHER = "other"


class IntensityZone(str, Enum):
    LIGHT = "light"
    MODERATE = "moderate"
    VIGOROUS = "vigorous"


class SustainabilityTier(str, Enum):
    STARTER = "starter"
    BUILDING = "building"
    OPTIMAL = "optimal"


@dataclass(frozen=True)
class ExerciseCatalogItem:
    slug: str
    name: str
    category: ExerciseCategory
    default_min: int
    base_met: float
    speed_driven: bool
    default_speed_kmh: float | None
    best_timing_windows: tuple[TimingTag, ...]
    talk_test_cue: str
    low_impact: bool
    purpose_tags: tuple[PrimaryGoal, ...]


@dataclass(frozen=True)
class ProfileSnapshot:
    display_name: str
    age: int
    sex: Sex
    height_cm: float
    starting_weight_kg: float
    target_weight_kg: float
    primary_goal: PrimaryGoal
    lifestyle_level: LifestyleLevel
    breakfast_time: str = "08:30"
    lunch_time: str = "13:30"
    dinner_time: str = "20:00"
    unit_system: str = "metric"


@dataclass(frozen=True)
class ExerciseLogEntry:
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


@dataclass(frozen=True)
class WeightLogEntry:
    recorded_date: date
    weight_kg: float
