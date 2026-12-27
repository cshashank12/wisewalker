"""Daily movement plan, pace ladder and smallest-effective-dose micro-exercise recommender.

Pure and deterministic; standard library only. All clock arithmetic uses integer minutes so
late-night meal times wrap past midnight cleanly.
"""

from dataclasses import dataclass

from app.domain.met_engine import (
    EXERCISE_CATALOG,
    calculate_session_metrics,
    estimate_cadence_spm,
    get_catalog_item,
    walking_met,
)
from app.domain.pitss_fitt import (
    DESK_BREAK_OFFSET_MIN,
    OLDER_ADULT_AGE,
    POST_MEAL_OFFSET_MIN,
    age_adjusted_brisk_speed,
    hhmm_to_minutes,
    minutes_to_hhmm,
)
from app.domain.types import (
    ExerciseCatalogItem,
    ExerciseCategory,
    ExerciseLogEntry,
    PrimaryGoal,
    ProfileSnapshot,
    SustainabilityTier,
    TimingTag,
)

_MIN_AVAILABLE_MINUTES = 2
_TOP_N = 3
_WINDOW_GRACE_MIN = 60

_POST_MEAL_TAGS = frozenset({TimingTag.POST_BREAKFAST, TimingTag.POST_LUNCH, TimingTag.POST_DINNER})
_BURST_FRIENDLY_SLUGS = frozenset({"stair_snack", "air_squats", "standing_march"})

_WEIGHT_PURPOSE = 0.30
_WEIGHT_TIMING = 0.30
_WEIGHT_MET_EFFICIENCY = 0.25
_WEIGHT_SUSTAINABILITY = 0.15

_PURPOSE_MATCH = 100.0
_PURPOSE_MISMATCH = 40.0

_TIMING_FAVORED = 55.0
_TIMING_IN_WINDOW = 45.0
_TIMING_WINDOW_RANK_STEP = 10.0
_TIMING_FLOOR = 25.0
_TIMING_NEUTRAL = 60.0

_BURST_MET_CAP = 8.0
_DEFAULT_MET_CAP = 6.0

# Doable per-session minutes (low, high) for each habit stage.
_TIER_DURATION_RANGE: dict[SustainabilityTier, tuple[int, int]] = {
    SustainabilityTier.STARTER: (2, 5),
    SustainabilityTier.BUILDING: (4, 10),
    SustainabilityTier.OPTIMAL: (8, 15),
}
_SUSTAINABILITY_PENALTY_PER_MIN = 12.0
_SUSTAINABILITY_FLOOR = 40.0

_TIMING_CLAUSES: dict[TimingTag, str] = {
    TimingTag.POST_BREAKFAST: "Moving after breakfast smooths your morning energy",
    TimingTag.POST_LUNCH: "Moving after lunch blunts the afternoon slump",
    TimingTag.POST_DINNER: "An easy move after dinner aids digestion and winds your evening down",
    TimingTag.DESK_BREAK: "A quick desk break loosens up sitting stiffness fast",
    TimingTag.FASTED: "Moving before you eat wakes your body up for the day",
    TimingTag.OTHER: "Fitting movement in whenever you can keeps your habit alive",
}
_GOAL_PREDICATES: dict[PrimaryGoal, str] = {
    PrimaryGoal.WEIGHT_LOSS: "adds up toward your weight goal",
    PrimaryGoal.POST_MEAL_BALANCE: "supports steadier energy after meals",
    PrimaryGoal.DAILY_HABIT: "keeps your daily habit going",
    PrimaryGoal.CARDIO_STAMINA: "builds your stamina",
}
_TIMING_PHRASES: dict[TimingTag, str] = {
    TimingTag.POST_BREAKFAST: "after breakfast",
    TimingTag.POST_LUNCH: "after lunch",
    TimingTag.POST_DINNER: "after dinner",
    TimingTag.DESK_BREAK: "during a desk break",
    TimingTag.FASTED: "first thing in the morning",
}

# (catalog slug, short rung name) for the pace ladder, slowest to hardest.
_LADDER_RUNGS: tuple[tuple[str, str], ...] = (
    ("walk_stroll", "Stroll"),
    ("walk_steady", "Steady"),
    ("walk_brisk", "Brisk"),
    ("walk_power", "Power"),
    ("stair_snack", "3-Min Stairs"),
    ("air_squats", "5-Min Air Squats"),
)


@dataclass(frozen=True)
class DailyWindow:
    id: str
    timing_tag: TimingTag
    window_label: str
    scheduled_time: str
    featured: bool
    exercise_slug: str
    exercise_name: str
    duration_min: int
    target_speed_kmh: float | None
    estimated_kcal: float
    talk_test_cue: str
    why_it_helps: str
    status: str
    logged_duration_min: float = 0.0
    logged_kcal: float = 0.0
    remaining_duration_min: float = 0.0


@dataclass(frozen=True)
class PaceLadderItem:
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


@dataclass(frozen=True)
class ExerciseRecommendation:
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


@dataclass(frozen=True)
class _WindowPlan:
    timing_tag: TimingTag
    label: str
    start_min: int  # minutes after midnight, deliberately not wrapped so it can be compared with the clock
    featured: bool
    slug: str
    duration_min: int
    speed_kmh: float | None
    why_it_helps: str


def _catalog_item(slug: str) -> ExerciseCatalogItem:
    item = get_catalog_item(slug)
    if item is None:
        raise KeyError(f"unknown catalog exercise: {slug}")
    return item


def _personalised_speed_and_met(item: ExerciseCatalogItem, age: int) -> tuple[float | None, float]:
    """Target speed (km/h, walks only) and MET for a catalog item; Brisk Walk follows the user's age."""
    if item.slug == "walk_brisk":
        speed = age_adjusted_brisk_speed(age)
        return speed, walking_met(speed)
    if item.speed_driven and item.default_speed_kmh is not None:
        return item.default_speed_kmh, item.base_met
    return None, item.base_met


def _join_phrases(phrases: list[str]) -> str:
    if len(phrases) <= 2:
        return " or ".join(phrases)
    return f"{', '.join(phrases[:-1])} or {phrases[-1]}"


# --------------------------------------------------------------------------- daily plan


def _window_plans(profile: ProfileSnapshot) -> list[_WindowPlan]:
    breakfast = hhmm_to_minutes(profile.breakfast_time)
    lunch = hhmm_to_minutes(profile.lunch_time)
    dinner = hhmm_to_minutes(profile.dinner_time)

    if profile.age >= OLDER_ADULT_AGE:
        desk_slug = "soleus_calf"
        desk_why = "Wakes up your calf muscle pump and breaks up sitting without any impact."
    else:
        desk_slug = "stair_snack"
        desk_why = "Breaks up sitting stiffness in the least time possible."

    return [
        _WindowPlan(
            TimingTag.POST_BREAKFAST, "After Breakfast", breakfast + POST_MEAL_OFFSET_MIN, False,
            "walk_steady", 10, 4.5,
            "Smooths your morning energy with an easy, steady rhythm.",
        ),
        _WindowPlan(
            TimingTag.POST_LUNCH, "After Lunch", lunch + POST_MEAL_OFFSET_MIN, True,
            "walk_brisk", 10, age_adjusted_brisk_speed(profile.age),
            "Blunts the afternoon slump and makes the most of your post-meal sweet spot.",
        ),
        _WindowPlan(
            TimingTag.DESK_BREAK, "Afternoon Desk Break", lunch + DESK_BREAK_OFFSET_MIN, False,
            desk_slug, _catalog_item(desk_slug).default_min, None,
            desk_why,
        ),
        _WindowPlan(
            TimingTag.POST_DINNER, "After Dinner", dinner + POST_MEAL_OFFSET_MIN, False,
            "walk_stroll", 12, 4.2,
            "Aids digestion and winds your evening down.",
        ),
    ]


def _next_up_index(plans: list[_WindowPlan], done: list[bool], now_min: int | None) -> int | None:
    pending = [i for i, is_done in enumerate(done) if not is_done]
    if not pending:
        return None
    if now_min is None:
        return pending[0]
    # A window stays catchable for a while after it starts; if every remaining one has passed,
    # the earliest remaining window is still offered as a catch-up.
    catchable = [i for i in pending if plans[i].start_min + _WINDOW_GRACE_MIN >= now_min]
    return (catchable or pending)[0]


def build_daily_movement_plan(
    profile: ProfileSnapshot,
    current_weight_kg: float,
    today_logs: list[ExerciseLogEntry],
    current_hhmm: str | None = None,
) -> list[DailyWindow]:
    """Four meal-anchored movement windows with personalised dose, actual progress and done / next_up / upcoming status."""
    plans = _window_plans(profile)
    now_min = hhmm_to_minutes(current_hhmm) if current_hhmm is not None else None

    logged_min_by_tag: dict[TimingTag, float] = {}
    logged_kcal_by_tag: dict[TimingTag, float] = {}
    for log in today_logs:
        if log.duration_min <= 0:
            continue
        logged_min_by_tag[log.timing_tag] = logged_min_by_tag.get(log.timing_tag, 0.0) + log.duration_min
        logged_kcal_by_tag[log.timing_tag] = logged_kcal_by_tag.get(log.timing_tag, 0.0) + log.estimated_kcal

    logged_minutes = [round(logged_min_by_tag.get(plan.timing_tag, 0.0), 1) for plan in plans]
    remaining_minutes = [max(0.0, round(plan.duration_min - logged_minutes[i], 1)) for i, plan in enumerate(plans)]
    done = [remaining == 0.0 for remaining in remaining_minutes]
    next_up = _next_up_index(plans, done, now_min)

    windows = []
    for index, plan in enumerate(plans):
        item = _catalog_item(plan.slug)
        met = walking_met(plan.speed_kmh) if plan.speed_kmh is not None else item.base_met
        _, kcal, _ = calculate_session_metrics(met, current_weight_kg, plan.duration_min)
        status = "done" if done[index] else ("next_up" if index == next_up else "upcoming")
        windows.append(
            DailyWindow(
                id=plan.timing_tag.value,
                timing_tag=plan.timing_tag,
                window_label=plan.label,
                scheduled_time=minutes_to_hhmm(plan.start_min),
                featured=plan.featured,
                exercise_slug=item.slug,
                exercise_name=item.name,
                duration_min=plan.duration_min,
                target_speed_kmh=plan.speed_kmh,
                estimated_kcal=kcal,
                talk_test_cue=item.talk_test_cue,
                why_it_helps=plan.why_it_helps,
                status=status,
                logged_duration_min=logged_minutes[index],
                logged_kcal=round(logged_kcal_by_tag.get(plan.timing_tag, 0.0), 1),
                remaining_duration_min=remaining_minutes[index],
            )
        )
    return windows


# --------------------------------------------------------------------------- pace ladder


def _best_time_tip(item: ExerciseCatalogItem) -> str:
    phrases = [_TIMING_PHRASES[tag] for tag in item.best_timing_windows if tag in _TIMING_PHRASES]
    return f"Best {_join_phrases(phrases)}"


def build_pace_ladder(age: int, weight_kg: float) -> list[PaceLadderItem]:
    """Six effort rungs with live calorie numbers; the age-adjusted Brisk rung is the featured one."""
    ladder = []
    for slug, name in _LADDER_RUNGS:
        item = _catalog_item(slug)
        speed, met = _personalised_speed_and_met(item, age)
        _, kcal_per_10_min, minutes_per_100_kcal = calculate_session_metrics(met, weight_kg, 10)
        _, kcal_default_session, _ = calculate_session_metrics(met, weight_kg, item.default_min)
        ladder.append(
            PaceLadderItem(
                slug=item.slug,
                name=name,
                category=item.category,
                speed_kmh=speed,
                cadence_spm=estimate_cadence_spm(speed) if speed is not None else None,
                default_min=item.default_min,
                met=met,
                kcal_per_10_min=kcal_per_10_min,
                kcal_default_session=kcal_default_session,
                minutes_per_100_kcal=minutes_per_100_kcal,
                talk_test_cue=item.talk_test_cue,
                featured=slug == "walk_brisk",
                best_time_tip=_best_time_tip(item),
            )
        )
    return ladder


# --------------------------------------------------------------------------- recommender


def _purpose_fit(item: ExerciseCatalogItem, goal: PrimaryGoal) -> float:
    return _PURPOSE_MATCH if goal in item.purpose_tags else _PURPOSE_MISMATCH


def _timing_fit(item: ExerciseCatalogItem, timing_tag: TimingTag) -> float:
    if timing_tag in _POST_MEAL_TAGS:
        favored = item.category is ExerciseCategory.WALK or item.slug == "soleus_calf"
    elif timing_tag in (TimingTag.DESK_BREAK, TimingTag.FASTED):
        favored = item.slug in _BURST_FRIENDLY_SLUGS
    else:
        return _TIMING_NEUTRAL

    points = _TIMING_FAVORED if favored else 0.0
    if timing_tag in item.best_timing_windows:
        rank = item.best_timing_windows.index(timing_tag)
        points += _TIMING_IN_WINDOW - _TIMING_WINDOW_RANK_STEP * rank
    return max(_TIMING_FLOOR, points)


def _met_efficiency(met: float, timing_tag: TimingTag, age: int) -> float:
    if timing_tag in _POST_MEAL_TAGS:
        # Right after eating, the user's own brisk-walk effort is the ceiling worth rewarding.
        cap = walking_met(age_adjusted_brisk_speed(age))
    elif timing_tag in (TimingTag.DESK_BREAK, TimingTag.FASTED):
        cap = _BURST_MET_CAP
    else:
        cap = _DEFAULT_MET_CAP
    return min(met, cap) / cap * 100.0


def _sustainability_fit(duration_min: int, tier: SustainabilityTier) -> float:
    low, high = _TIER_DURATION_RANGE[tier]
    distance = max(low - duration_min, duration_min - high, 0)
    return max(_SUSTAINABILITY_FLOOR, 100.0 - _SUSTAINABILITY_PENALTY_PER_MIN * distance)


def _why_this_works(timing_tag: TimingTag, goal: PrimaryGoal, duration_min: int) -> str:
    return f"{_TIMING_CLAUSES[timing_tag]}, and {duration_min} min of this {_GOAL_PREDICATES[goal]}."


def recommend_micro_exercises(
    profile: ProfileSnapshot,
    current_weight_kg: float,
    available_minutes: int,
    timing_tag: TimingTag,
    sustainability_tier: SustainabilityTier,
    low_impact_only: bool = False,
) -> list[ExerciseRecommendation]:
    """Top 3 catalog moves for the slot, ranked 0-100 by purpose, timing, effort and doability.

    Every move is feasible from 2 minutes up (its session is capped at `available_minutes`), so
    even a 2-minute slot gets three concrete micro-moves. Below 2 minutes nothing is recommended.

    Adults 65+ always get joint-safe picks, as in their daily plan: no high-impact moves and no
    walk paced faster than their age-adjusted brisk target.
    """
    if available_minutes < _MIN_AVAILABLE_MINUTES:
        return []

    older_adult = profile.age >= OLDER_ADULT_AGE
    max_walk_speed = age_adjusted_brisk_speed(profile.age)

    ranked = []
    for order, item in enumerate(EXERCISE_CATALOG):
        if (low_impact_only or older_adult) and not item.low_impact:
            continue
        duration = min(item.default_min, available_minutes)
        speed, met = _personalised_speed_and_met(item, profile.age)
        if older_adult and speed is not None and speed > max_walk_speed:
            continue
        score = (
            _WEIGHT_PURPOSE * _purpose_fit(item, profile.primary_goal)
            + _WEIGHT_TIMING * _timing_fit(item, timing_tag)
            + _WEIGHT_MET_EFFICIENCY * _met_efficiency(met, timing_tag, profile.age)
            + _WEIGHT_SUSTAINABILITY * _sustainability_fit(duration, sustainability_tier)
        )
        ranked.append((-score, order, item, duration, speed, met))
    ranked.sort(key=lambda entry: entry[:2])

    recommendations = []
    for negative_score, _, item, duration, speed, met in ranked[:_TOP_N]:
        _, kcal, _ = calculate_session_metrics(met, current_weight_kg, duration)
        recommendations.append(
            ExerciseRecommendation(
                slug=item.slug,
                name=item.name,
                category=item.category,
                duration_min=duration,
                target_speed_kmh=speed,
                met=met,
                estimated_kcal=kcal,
                talk_test_cue=item.talk_test_cue,
                why_this_works=_why_this_works(timing_tag, profile.primary_goal, duration),
                score=round(-negative_score, 1),
            )
        )
    return recommendations
