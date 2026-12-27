"""Unified PITSS x FITT-VP x MET scorer.

Scores the trailing seven days of exercise logs against personalised targets and produces a
plain-English coaching nudge. Pure and deterministic; standard library only. The clock is never
read: "today" and the optional time of day are always passed in.
"""

import math
from dataclasses import dataclass
from datetime import date, timedelta

from app.domain.met_engine import calculate_session_metrics, get_catalog_item, walking_met
from app.domain.types import (
    ExerciseCategory,
    ExerciseLogEntry,
    PrimaryGoal,
    ProfileSnapshot,
    SustainabilityTier,
    TimingTag,
)

OLDER_ADULT_AGE = 65
POST_MEAL_OFFSET_MIN = 15
DESK_BREAK_OFFSET_MIN = 180
MINUTES_PER_DAY = 1440

_WEEK_DAYS = 7
_TIER_WINDOW_DAYS = 14
_ACTIVE_DAYS_FOR_FULL_CONSISTENCY = 5.0
_MODERATE_MET = 3.0
_MODERATE_SHARE_FOR_FULL_EFFORT = 0.70
_MIN_TIMING_SESSION_MIN = 2.0
_PURPOSE_ALIGNMENT_WEIGHT = 0.70
_PURPOSE_BALANCE_WEIGHT = 0.30
# FITT-VP progression guardrail: a stepped-up weekly target stays within ~15% of last week's real volume.
_MAX_WEEKLY_PROGRESSION = 1.15

_HIGH_VALUE_TIMINGS = frozenset(
    {TimingTag.POST_BREAKFAST, TimingTag.POST_LUNCH, TimingTag.POST_DINNER, TimingTag.DESK_BREAK}
)

_TIER_TARGETS: dict[SustainabilityTier, int] = {
    SustainabilityTier.STARTER: 500,
    SustainabilityTier.BUILDING: 750,
    SustainabilityTier.OPTIMAL: 1000,
}

# (key, plain-English label, PITSS label, FITT-VP label), in display order.
_PILLAR_DEFINITIONS: tuple[tuple[str, str, str, str], ...] = (
    ("purpose_match", "Goal & Move Variety", "Purpose", "Type"),
    ("effort_quality", "Effort Level", "Intensity", "Intensity"),
    ("timing_precision", "Right Timing", "Timing", "Time"),
    ("pace_progression", "Walking Pace", "Speed", "Intensity (Pace)"),
    ("consistency", "Habit Consistency", "Sustainability", "Frequency & Progression"),
)

# Weakest-pillar ties resolve to the easiest, highest-leverage habit first.
_WEAKEST_PILLAR_PRIORITY = (
    "consistency",
    "timing_precision",
    "pace_progression",
    "effort_quality",
    "purpose_match",
)


@dataclass(frozen=True)
class HabitPillar:
    key: str
    plain_label: str
    pitss_label: str
    fitt_label: str
    score: int
    status_tag: str


@dataclass(frozen=True)
class WeeklyHabitReport:
    weekly_met_minutes: float
    who_target_met_minutes: int
    weekly_goal_pct: int
    active_days_last_7: int
    current_streak_days: int
    sustainability_tier: SustainabilityTier
    pillars: list[HabitPillar]
    simplest_next_win: str


def hhmm_to_minutes(value: str) -> int:
    """Parse a strict `HH:MM` string into minutes after midnight."""
    parts = value.split(":") if isinstance(value, str) else []
    if len(parts) != 2 or any(len(p) != 2 or not (p.isascii() and p.isdigit()) for p in parts):
        raise ValueError(f"time must be HH:MM, got {value!r}")
    hours, minutes = int(parts[0]), int(parts[1])
    if hours > 23 or minutes > 59:
        raise ValueError(f"time must be HH:MM, got {value!r}")
    return hours * 60 + minutes


def minutes_to_hhmm(total_minutes: int) -> str:
    """Format minutes as `HH:MM`, wrapping cleanly past midnight."""
    wrapped = total_minutes % MINUTES_PER_DAY
    return f"{wrapped // 60:02d}:{wrapped % 60:02d}"


def age_adjusted_brisk_speed(age: int) -> float:
    if age < 50:
        return 5.4
    if age < OLDER_ADULT_AGE:
        return 5.0
    return 4.5


def pillar_status_tag(score: int) -> str:
    if score >= 80:
        return "Great"
    if score >= 65:
        return "Strong"
    if score >= 40:
        return "Building"
    return "Focus Next"


def _round_half_up(value: float) -> int:
    return math.floor(value + 0.5)


def _sessions_between(logs: list[ExerciseLogEntry], first_day: date, last_day: date) -> list[ExerciseLogEntry]:
    return [e for e in logs if e.duration_min > 0 and first_day <= e.started_at.date() <= last_day]


def _active_dates(logs: list[ExerciseLogEntry]) -> set[date]:
    return {e.started_at.date() for e in logs if e.duration_min > 0}


def determine_sustainability_tier(
    logs_14d: list[ExerciseLogEntry], today: date
) -> tuple[SustainabilityTier, int]:
    """Tier and its nominal weekly MET-minute target from the active days per week over the prior 14 days.

    The window is the 14 completed days *before* `today` (`today - 14 .. today - 1`). Today never counts,
    so a move logged today can never raise today's target and shrink the weekly ring it was meant to fill.
    """
    window = _sessions_between(logs_14d, today - timedelta(days=_TIER_WINDOW_DAYS), today - timedelta(days=1))
    active_days_per_week = len(_active_dates(window)) / (_TIER_WINDOW_DAYS / _WEEK_DAYS)
    if active_days_per_week < 3:
        tier = SustainabilityTier.STARTER
    elif active_days_per_week < 5:
        tier = SustainabilityTier.BUILDING
    else:
        tier = SustainabilityTier.OPTIMAL
    return tier, _TIER_TARGETS[tier]


def apply_progression_guardrail(tier_target: int, prior_week_met_minutes: float) -> int:
    """FITT-VP progression guardrail: the weekly target never steps up more than ~15% past last week's volume.

    The starter target (the WHO minimum of 500 MET-min) is the floor and always applies in full; a higher
    tier target only takes effect once the prior week's achieved volume, plus 15%, reaches it.
    """
    floor = _TIER_TARGETS[SustainabilityTier.STARTER]
    if tier_target <= floor:
        return tier_target
    return max(floor, min(tier_target, _round_half_up(prior_week_met_minutes * _MAX_WEEKLY_PROGRESSION)))


def _current_streak(active_days: set[date], today: date) -> int:
    # A day that has not been lived through yet must not zero the streak.
    cursor = today if today in active_days else today - timedelta(days=1)
    streak = 0
    while cursor in active_days:
        streak += 1
        cursor -= timedelta(days=1)
    return streak


def _is_goal_aligned(entry: ExerciseLogEntry, goal: PrimaryGoal) -> bool:
    if entry.purpose_tag == goal:
        return True
    item = get_catalog_item(entry.exercise_slug)
    return item is not None and goal in item.purpose_tags


def _purpose_score(profile: ProfileSnapshot, sessions: list[ExerciseLogEntry]) -> int:
    if not sessions:
        return 0
    aligned_ratio = sum(_is_goal_aligned(e, profile.primary_goal) for e in sessions) / len(sessions)
    has_walk = any(e.category is ExerciseCategory.WALK for e in sessions)
    has_micro_burst = any(e.category is ExerciseCategory.MICRO_BURST for e in sessions)
    balance = (has_walk + has_micro_burst) / 2
    score = 100 * (_PURPOSE_ALIGNMENT_WEIGHT * aligned_ratio + _PURPOSE_BALANCE_WEIGHT * balance)
    return min(100, _round_half_up(score))


def _effort_score(sessions: list[ExerciseLogEntry]) -> int:
    total = sum(e.met_minutes for e in sessions)
    if total <= 0:
        return 0
    moderate_or_vigorous = sum(e.met_minutes for e in sessions if e.computed_met >= _MODERATE_MET)
    share = moderate_or_vigorous / total
    return min(100, _round_half_up(share / _MODERATE_SHARE_FOR_FULL_EFFORT * 100))


def _timing_score(sessions: list[ExerciseLogEntry]) -> int:
    if not sessions:
        return 0
    well_timed = sum(
        1 for e in sessions if e.timing_tag in _HIGH_VALUE_TIMINGS and e.duration_min >= _MIN_TIMING_SESSION_MIN
    )
    return _round_half_up(100 * well_timed / len(sessions))


def _pace_score(age: int, sessions: list[ExerciseLogEntry]) -> int:
    walks = [e for e in sessions if e.category is ExerciseCategory.WALK and e.speed_kmh]
    if not walks:
        return 0
    walking_minutes = sum(e.duration_min for e in walks)
    average_speed = sum(e.speed_kmh * e.duration_min for e in walks) / walking_minutes
    return min(100, _round_half_up(average_speed / age_adjusted_brisk_speed(age) * 100))


def _walk_window_phrase(profile: ProfileSnapshot, now_min: int | None) -> str:
    """Phrase for the next post-meal walking window (defaults to the post-lunch sweet spot)."""
    meals = (
        ("breakfast", hhmm_to_minutes(profile.breakfast_time)),
        ("lunch", hhmm_to_minutes(profile.lunch_time)),
        ("dinner", hhmm_to_minutes(profile.dinner_time)),
    )
    if now_min is None:
        return f"{POST_MEAL_OFFSET_MIN} min after lunch"
    for name, meal_min in meals:
        if meal_min + POST_MEAL_OFFSET_MIN >= now_min:
            return f"{POST_MEAL_OFFSET_MIN} min after {name}"
    return f"tomorrow, {POST_MEAL_OFFSET_MIN} min after breakfast"


def _desk_break_phrase(profile: ProfileSnapshot, now_min: int | None) -> str:
    desk_break_min = hhmm_to_minutes(profile.lunch_time) + DESK_BREAK_OFFSET_MIN
    if now_min is not None and now_min > desk_break_min:
        return "tomorrow at your afternoon desk break"
    return "at your afternoon desk break"


def _simplest_next_win(
    profile: ProfileSnapshot,
    weight_kg: float,
    weakest_key: str,
    sessions: list[ExerciseLogEntry],
    weekly_met_minutes: float,
    target: int,
    now_min: int | None,
) -> str:
    has_micro_burst = any(e.category is ExerciseCategory.MICRO_BURST for e in sessions)
    wants_micro_burst = weakest_key == "effort_quality" or (weakest_key == "purpose_match" and not has_micro_burst)

    if wants_micro_burst:
        slug = "soleus_calf" if profile.age >= OLDER_ADULT_AGE else "stair_snack"
        item = get_catalog_item(slug)
        met, speed_note = item.base_met, ""
        when = _desk_break_phrase(profile, now_min)
    else:
        item = get_catalog_item("walk_brisk")
        speed = age_adjusted_brisk_speed(profile.age)
        met, speed_note = walking_met(speed), f" ({speed:.1f} km/h)"
        when = _walk_window_phrase(profile, now_min)

    met_minutes_added, kcal, _ = calculate_session_metrics(met, weight_kg, item.default_min)
    current_pct = min(100, _round_half_up(weekly_met_minutes / target * 100))
    new_pct = min(100, _round_half_up((weekly_met_minutes + met_minutes_added) / target * 100))
    ring = (
        f"lifts your weekly ring from {current_pct}% to {new_pct}%"
        if new_pct > current_pct
        else "keeps your weekly ring full"
    )
    return f"Take one {item.default_min}-min {item.name.lower()}{speed_note} {when} — adds ~{round(kcal)} kcal and {ring}."


def evaluate_weekly_habits(
    profile: ProfileSnapshot,
    current_weight_kg: float,
    logs: list[ExerciseLogEntry],
    today: date,
    current_hhmm: str | None = None,
) -> WeeklyHabitReport:
    """Score the trailing 7 days (today and the 6 days before it) against the user's targets.

    The weekly target depends only on days before today (the tier's 14-day history and the week before
    the scored one), so logging more today can only grow the ring. `current_hhmm` (optional, `HH:MM`)
    only steers the wording of `simplest_next_win`. Log timestamps must already be on the user's clock.
    """
    now_min = hhmm_to_minutes(current_hhmm) if current_hhmm is not None else None

    week = _sessions_between(logs, today - timedelta(days=_WEEK_DAYS - 1), today)
    weekly_met_minutes = round(sum((e.met_minutes for e in week), 0.0), 1)
    tier, tier_target = determine_sustainability_tier(logs, today)
    prior_week = _sessions_between(
        logs, today - timedelta(days=2 * _WEEK_DAYS - 1), today - timedelta(days=_WEEK_DAYS)
    )
    target = apply_progression_guardrail(tier_target, sum((e.met_minutes for e in prior_week), 0.0))
    weekly_goal_pct = min(100, _round_half_up(weekly_met_minutes / target * 100))

    active_days_last_7 = len(_active_dates(week))
    streak = _current_streak({d for d in _active_dates(logs) if d <= today}, today)

    scores = {
        "purpose_match": _purpose_score(profile, week),
        "effort_quality": _effort_score(week),
        "timing_precision": _timing_score(week),
        "pace_progression": _pace_score(profile.age, week),
        "consistency": min(100, _round_half_up(active_days_last_7 / _ACTIVE_DAYS_FOR_FULL_CONSISTENCY * 100)),
    }
    pillars = [
        HabitPillar(key, plain, pitss, fitt, scores[key], pillar_status_tag(scores[key]))
        for key, plain, pitss, fitt in _PILLAR_DEFINITIONS
    ]
    weakest_key = min(_WEAKEST_PILLAR_PRIORITY, key=lambda k: scores[k])

    return WeeklyHabitReport(
        weekly_met_minutes=weekly_met_minutes,
        who_target_met_minutes=target,
        weekly_goal_pct=weekly_goal_pct,
        active_days_last_7=active_days_last_7,
        current_streak_days=streak,
        sustainability_tier=tier,
        pillars=pillars,
        simplest_next_win=_simplest_next_win(
            profile, current_weight_kg, weakest_key, week, weekly_met_minutes, target, now_min
        ),
    )
