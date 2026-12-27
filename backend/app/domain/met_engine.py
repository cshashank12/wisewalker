"""MET & speed engine: exercise catalog, speed-to-MET, cadence, intensity and session dose.

Pure and deterministic; standard library only.
"""

from app.domain.types import (
    ExerciseCatalogItem,
    ExerciseCategory,
    IntensityZone,
    PrimaryGoal,
    TimingTag,
)

_MIN_MET = 1.5
_MAX_MET = 18.0
_WALKING_MAX_KMH = 7.5

# Compendium of Physical Activities walking anchors: (speed km/h, flat MET).
_WALKING_ANCHORS: tuple[tuple[float, float], ...] = (
    (2.0, 2.0),
    (3.2, 2.5),
    (3.5, 2.7),
    (4.5, 3.3),
    (5.4, 4.3),
    (6.4, 5.0),
    (7.2, 7.0),
    (7.5, 7.5),
)

# MET used for user-defined ("custom") exercises that carry no speed.
_CATEGORY_FALLBACK_MET: dict[ExerciseCategory, float] = {
    ExerciseCategory.WALK: 3.3,
    ExerciseCategory.MICRO_BURST: 4.5,
    ExerciseCategory.MOBILITY: 2.3,
}

_WG = PrimaryGoal.WEIGHT_LOSS
_PM = PrimaryGoal.POST_MEAL_BALANCE
_DH = PrimaryGoal.DAILY_HABIT
_CS = PrimaryGoal.CARDIO_STAMINA

_PB = TimingTag.POST_BREAKFAST
_PL = TimingTag.POST_LUNCH
_PD = TimingTag.POST_DINNER
_DB = TimingTag.DESK_BREAK
_FA = TimingTag.FASTED

EXERCISE_CATALOG: tuple[ExerciseCatalogItem, ...] = (
    ExerciseCatalogItem(
        slug="walk_stroll",
        name="Gentle Stroll",
        category=ExerciseCategory.WALK,
        default_min=10,
        base_met=2.7,
        speed_driven=True,
        default_speed_kmh=3.5,
        best_timing_windows=(_PD, _PB),
        talk_test_cue="Relaxed — easy full conversation",
        low_impact=True,
        purpose_tags=(_DH, _PM),
    ),
    ExerciseCatalogItem(
        slug="walk_steady",
        name="Steady Walk",
        category=ExerciseCategory.WALK,
        default_min=10,
        base_met=3.3,
        speed_driven=True,
        default_speed_kmh=4.5,
        best_timing_windows=(_PB, _PD),
        talk_test_cue="Comfortable pace, steady breathing",
        low_impact=True,
        purpose_tags=(_PM, _DH, _WG),
    ),
    ExerciseCatalogItem(
        slug="walk_brisk",
        name="Brisk Walk",
        category=ExerciseCategory.WALK,
        default_min=10,
        base_met=4.3,
        speed_driven=True,
        default_speed_kmh=5.4,
        best_timing_windows=(_PL, _PD, _FA),
        talk_test_cue="Can speak sentences, can't sing",
        low_impact=True,
        purpose_tags=(_WG, _PM, _CS),
    ),
    ExerciseCatalogItem(
        slug="walk_power",
        name="Power Walk",
        category=ExerciseCategory.WALK,
        default_min=12,
        base_met=5.0,
        speed_driven=True,
        default_speed_kmh=6.4,
        best_timing_windows=(_FA, _PL),
        talk_test_cue="Pumping arms, short phrases only",
        low_impact=True,
        purpose_tags=(_CS, _WG),
    ),
    ExerciseCatalogItem(
        slug="walk_indoor",
        name="Indoor Pacing Walk",
        category=ExerciseCategory.WALK,
        default_min=8,
        base_met=3.1,
        speed_driven=True,
        default_speed_kmh=4.2,
        best_timing_windows=(_PL, _PD, _DB),
        talk_test_cue="Rainy-day home/office loop",
        low_impact=True,
        purpose_tags=(_DH, _PM),
    ),
    ExerciseCatalogItem(
        slug="stair_snack",
        name="Stair Climb Snack",
        category=ExerciseCategory.MICRO_BURST,
        default_min=3,
        base_met=8.0,
        speed_driven=False,
        default_speed_kmh=None,
        best_timing_windows=(_DB, _FA),
        talk_test_cue="Warm legs, light puff — 3 min max return",
        low_impact=False,
        purpose_tags=(_CS, _WG),
    ),
    ExerciseCatalogItem(
        slug="air_squats",
        name="Air Squat Micro-Set",
        category=ExerciseCategory.MICRO_BURST,
        default_min=5,
        base_met=5.0,
        speed_driven=False,
        default_speed_kmh=None,
        best_timing_windows=(_DB, _PL),
        talk_test_cue="Steady controlled reps, thighs warm",
        low_impact=True,
        purpose_tags=(_WG, _PM, _CS),
    ),
    ExerciseCatalogItem(
        slug="soleus_calf",
        name="Wall Sit & Calf Raises",
        category=ExerciseCategory.MICRO_BURST,
        default_min=4,
        base_met=3.5,
        speed_driven=False,
        default_speed_kmh=None,
        best_timing_windows=(_DB, _PL, _PD),
        talk_test_cue="Low-impact calf burn, quiet & seated/wall friendly",
        low_impact=True,
        purpose_tags=(_PM, _DH),
    ),
    ExerciseCatalogItem(
        slug="standing_march",
        name="Standing March & Arm Swing",
        category=ExerciseCategory.MICRO_BURST,
        default_min=4,
        base_met=3.8,
        speed_driven=False,
        default_speed_kmh=None,
        best_timing_windows=(_DB, _PB),
        talk_test_cue="High knees, brisk rhythm beside desk",
        low_impact=True,
        purpose_tags=(_DH, _WG, _PM),
    ),
    ExerciseCatalogItem(
        slug="desk_mobility",
        name="Desk Spine & Hip Reset",
        category=ExerciseCategory.MOBILITY,
        default_min=5,
        base_met=2.3,
        speed_driven=False,
        default_speed_kmh=None,
        best_timing_windows=(_DB, _PD),
        talk_test_cue="Gentle stretch, restores posture & circulation",
        low_impact=True,
        purpose_tags=(_DH,),
    ),
)

_CATALOG_BY_SLUG: dict[str, ExerciseCatalogItem] = {item.slug: item for item in EXERCISE_CATALOG}


def _clamp(value: float, low: float, high: float) -> float:
    return max(low, min(high, value))


def _meters_per_minute(speed_kmh: float) -> float:
    return speed_kmh * 1000.0 / 60.0


def _incline_met(speed_kmh: float, incline_pct: float) -> float:
    """ACSM walking grade term, in METs."""
    return (1.8 * _meters_per_minute(speed_kmh) * (incline_pct / 100.0)) / 3.5


def _flat_walking_met(speed_kmh: float) -> float:
    first_speed, first_met = _WALKING_ANCHORS[0]
    if speed_kmh <= first_speed:
        return first_met
    for (x0, y0), (x1, y1) in zip(_WALKING_ANCHORS, _WALKING_ANCHORS[1:]):
        if speed_kmh <= x1:
            return y0 + (y1 - y0) * (speed_kmh - x0) / (x1 - x0)
    return _WALKING_ANCHORS[-1][1]


def _finalize_met(met: float) -> float:
    return round(_clamp(met, _MIN_MET, _MAX_MET), 2)


def get_catalog_item(slug: str) -> ExerciseCatalogItem | None:
    return _CATALOG_BY_SLUG.get(slug)


def walking_met(speed_kmh: float, incline_pct: float = 0.0) -> float:
    """MET for a given speed (km/h) and grade (%).

    Walking (<= 7.5 km/h) interpolates Compendium anchors and adds the ACSM grade term;
    faster speeds use the ACSM running equation. Speeds below the slowest anchor use its MET.
    """
    if speed_kmh <= 0:
        raise ValueError("speed_kmh must be greater than 0")
    if speed_kmh <= _WALKING_MAX_KMH:
        met = _flat_walking_met(speed_kmh) + _incline_met(speed_kmh, incline_pct)
    else:
        v = _meters_per_minute(speed_kmh)
        met = (3.5 + 0.2 * v + 0.9 * v * (incline_pct / 100.0)) / 3.5
    return _finalize_met(met)


def estimate_cadence_spm(speed_kmh: float) -> int:
    return round(_clamp(70 + (speed_kmh - 2.5) * 16, 75, 155))


def classify_intensity(met: float) -> IntensityZone:
    if met < 3.0:
        return IntensityZone.LIGHT
    if met < 6.0:
        return IntensityZone.MODERATE
    return IntensityZone.VIGOROUS


def resolve_exercise_met(
    exercise_slug: str,
    category: ExerciseCategory,
    speed_kmh: float | None = None,
    incline_pct: float = 0.0,
) -> tuple[float, float | None]:
    """Return `(computed_met, effective_speed_kmh)` for a logged or planned exercise.

    - Catalog speed-driven walk, no speed: catalog default speed with the catalog base MET
      (plus the ACSM grade term when an incline is given).
    - Catalog speed-driven walk with speed: `walking_met(speed, incline)`.
    - Catalog non-speed exercise: catalog base MET, no speed.
    - Custom slug: walks with a speed use `walking_met`; otherwise the category fallback MET, no speed.
    """
    item = get_catalog_item(exercise_slug)
    if item is not None:
        if not item.speed_driven:
            return item.base_met, None
        if speed_kmh is not None:
            return walking_met(speed_kmh, incline_pct), speed_kmh
        default_speed = item.default_speed_kmh
        if default_speed is None:
            return item.base_met, None
        return _finalize_met(item.base_met + _incline_met(default_speed, incline_pct)), default_speed

    if category is ExerciseCategory.WALK and speed_kmh is not None:
        return walking_met(speed_kmh, incline_pct), speed_kmh
    return _CATEGORY_FALLBACK_MET[category], None


def calculate_session_metrics(met: float, weight_kg: float, duration_min: float) -> tuple[float, float, float]:
    """Return `(met_minutes, estimated_kcal, minutes_per_100_kcal)`."""
    if met <= 0 or weight_kg <= 0:
        raise ValueError("met and weight_kg must be greater than 0")
    if duration_min < 0:
        raise ValueError("duration_min must not be negative")
    met_minutes = round(met * duration_min, 1)
    estimated_kcal = round(met * weight_kg * (duration_min / 60.0), 1)
    minutes_per_100_kcal = round(100.0 / (met * weight_kg / 60.0), 1)
    return met_minutes, estimated_kcal, minutes_per_100_kcal
