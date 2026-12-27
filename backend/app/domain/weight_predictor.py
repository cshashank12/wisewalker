"""Hybrid scientific weight prediction & what-if engine (Spec §3.4).

Pure and deterministic; standard library plus `app.domain.*` only.

Pipeline: EWMA-smoothed weigh-ins give the current trend weight; in "hybrid_trend" mode a
28-day least-squares slope of that trend is blended into a daily energy-balance simulation with
Hall-inspired metabolic adaptation; in "cold_start" mode only logged exercise and what-if habits
drive the curve. Two curves (current pace vs. what-if) share one confidence band model.
"""

from dataclasses import dataclass
from datetime import date, timedelta
from math import sqrt
from typing import Literal

from app.domain.met_engine import (
    calculate_session_metrics,
    get_catalog_item,
    resolve_exercise_met,
    walking_met,
)
from app.domain.types import (
    ExerciseCategory,
    ExerciseLogEntry,
    LifestyleLevel,
    ProfileSnapshot,
    Sex,
    WeightLogEntry,
)

DISCLAIMER = "Informational wellness projection based on your weigh-ins and activity logs — not medical advice."

_SEX_OFFSET_KCAL: dict[Sex, float] = {Sex.MALE: 5.0, Sex.FEMALE: -161.0, Sex.OTHER: -78.0}
_ACTIVITY_MULTIPLIER: dict[LifestyleLevel, float] = {
    LifestyleLevel.SEDENTARY: 1.2,
    LifestyleLevel.LIGHTLY_ACTIVE: 1.375,
    LifestyleLevel.MODERATELY_ACTIVE: 1.55,
}

_EWMA_ALPHA = 0.25
_KCAL_PER_KG = 7700.0
_ADAPTATION_KCAL_PER_KG = 22.0
_HORIZON_DAYS = 84
_HORIZON_WEEKS = 12

_EXERCISE_WINDOW_DAYS = 14
_TREND_WINDOW_DAYS = 28
_MIN_CHECKINS = 4
_MIN_SPAN_DAYS = 10
_MAX_SLOPE_KG_PER_DAY = 0.20
_MAX_OBS_WEIGHT = 0.85
_OBS_WEIGHT_CHECKINS = 14.0

_SIGMA_COLD_START = 0.45
_SIGMA_BEST = 0.18
_SIGMA_MAX = 0.55

_MIN_SAFE_WEIGHT_FLOOR_KG = 35.0
_MAX_SAFE_WEIGHT_KG = 300.0
_MAX_SAFE_WEEKLY_LOSS_KG = 1.0
_GOAL_REACHED_TOLERANCE_KG = 0.05

_DEFAULT_SNACK_MIN = 3.0

_SAFETY_NOTE_FLOOR = (
    "This projection stops at the lowest healthy weight range for your height. "
    "Please check in with a healthcare professional before aiming lower."
)
_SAFETY_NOTE_PACE = (
    "This pace is faster than about 1 kg per week, which is usually hard to sustain. "
    "A gentler plan is often steadier — consider checking in with a healthcare professional."
)


@dataclass(frozen=True)
class ForecastPoint:
    week: int
    date: date
    baseline_kg: float
    projected_kg: float
    band_low_kg: float
    band_high_kg: float


@dataclass(frozen=True)
class WeightForecast:
    current_trend_weight_kg: float
    model_mode: Literal["cold_start", "hybrid_trend"]
    recent_exercise_kcal_per_day: float
    simulated_extra_kcal_per_day: float
    week_4_kg: float
    week_8_kg: float
    week_12_kg: float
    estimated_goal_date: date | None
    weekly_points: list[ForecastPoint]
    disclaimer: str
    safety_note: str | None


def calculate_bmr(weight_kg: float, height_cm: float, age: int, sex: Sex) -> float:
    """Mifflin-St Jeor basal metabolic rate in kcal/day."""
    if weight_kg <= 0 or height_cm <= 0:
        raise ValueError("weight_kg and height_cm must be greater than 0")
    return 10.0 * weight_kg + 6.25 * height_cm - 5.0 * age + _SEX_OFFSET_KCAL[sex]


def calculate_tdee(bmr: float, lifestyle: LifestyleLevel) -> float:
    return bmr * _ACTIVITY_MULTIPLIER[lifestyle]


def calculate_min_safe_weight_kg(height_cm: float) -> float:
    return max(_MIN_SAFE_WEIGHT_FLOOR_KG, round(18.5 * (height_cm / 100.0) ** 2 * 0.90, 1))


def _latest_per_date(logs: list[WeightLogEntry]) -> list[WeightLogEntry]:
    by_date: dict[date, WeightLogEntry] = {}
    for entry in logs:
        by_date[entry.recorded_date] = entry
    return [by_date[recorded] for recorded in sorted(by_date)]


def compute_ewma_series(
    logs: list[WeightLogEntry], alpha: float = _EWMA_ALPHA
) -> list[tuple[date, float, float]]:
    """Return chronological `(recorded_date, raw_kg, trend_kg)`; the last entry per date wins."""
    if not 0.0 < alpha <= 1.0:
        raise ValueError("alpha must be in (0, 1]")
    series: list[tuple[date, float, float]] = []
    trend = 0.0
    for index, entry in enumerate(_latest_per_date(logs)):
        trend = entry.weight_kg if index == 0 else alpha * entry.weight_kg + (1.0 - alpha) * trend
        series.append((entry.recorded_date, entry.weight_kg, trend))
    return series


def _recent_exercise_kcal_per_day(exercise_logs: list[ExerciseLogEntry], today: date) -> float:
    logged = [(entry.started_at.date(), entry.estimated_kcal) for entry in exercise_logs]
    logged = [(day, kcal) for day, kcal in logged if day <= today]
    if not logged:
        return 0.0
    window_start = today - timedelta(days=_EXERCISE_WINDOW_DAYS - 1)
    total = sum(kcal for day, kcal in logged if day >= window_start)
    first_log_day = min(day for day, _ in logged)
    reporting_days = min(_EXERCISE_WINDOW_DAYS, max(1, (today - first_log_day).days + 1))
    return total / reporting_days


def _least_squares_slope(points: list[tuple[date, float, float]]) -> float:
    """Slope (kg/day) of the trend weights; 0.0 when the dates carry no spread."""
    origin = points[0][0]
    xs = [float((day - origin).days) for day, _, _ in points]
    ys = [trend for _, _, trend in points]
    mean_x = sum(xs) / len(xs)
    mean_y = sum(ys) / len(ys)
    denominator = sum((x - mean_x) ** 2 for x in xs)
    if denominator == 0.0:
        return 0.0
    numerator = sum((x - mean_x) * (y - mean_y) for x, y in zip(xs, ys))
    return numerator / denominator


def _simulate_daily_weights(
    start_kg: float,
    obs_weight: float,
    base_drift_kcal: float,
    recent_ex_kcal: float,
    extra_kcal: float,
    floor_kg: float,
    ceiling_kg: float,
) -> list[float]:
    """Daily weights for days 0..84 with Hall-inspired metabolic adaptation."""
    weights = [start_kg]
    weight = start_kg
    for _ in range(_HORIZON_DAYS):
        adaptation_kcal = _ADAPTATION_KCAL_PER_KG * (start_kg - weight)
        net_kcal = obs_weight * base_drift_kcal - (recent_ex_kcal + extra_kcal) + adaptation_kcal
        weight = max(floor_kg, min(ceiling_kg, weight + net_kcal / _KCAL_PER_KG))
        weights.append(weight)
    return weights


def _sigma_week(model_mode: str, checkins_in_window: int) -> float:
    if model_mode == "cold_start":
        return _SIGMA_COLD_START
    consistency = min(1.0, checkins_in_window / _OBS_WEIGHT_CHECKINS)
    sigma = _SIGMA_COLD_START - (_SIGMA_COLD_START - _SIGMA_BEST) * consistency
    return max(_SIGMA_BEST, min(_SIGMA_MAX, sigma))


def _estimated_goal_date(daily_weights: list[float], target_kg: float, today: date) -> date | None:
    start_kg = daily_weights[0]
    if abs(start_kg - target_kg) <= _GOAL_REACHED_TOLERANCE_KG:
        return today
    losing = target_kg < start_kg
    for day, weight in enumerate(daily_weights[1:], start=1):
        if (weight <= target_kg) if losing else (weight >= target_kg):
            return today + timedelta(days=day)
    return None


def _safety_note(weekly_kg: list[float], min_safe_kg: float) -> str | None:
    if any(weight <= min_safe_kg + 1e-9 for weight in weekly_kg):
        return _SAFETY_NOTE_FLOOR
    weekly_losses = (earlier - later for earlier, later in zip(weekly_kg, weekly_kg[1:]))
    if any(loss > _MAX_SAFE_WEEKLY_LOSS_KG for loss in weekly_losses):
        return _SAFETY_NOTE_PACE
    return None


def forecast_weight(
    profile: ProfileSnapshot,
    weight_logs: list[WeightLogEntry],
    exercise_logs: list[ExerciseLogEntry],
    today: date,
    simulated_extra_kcal_per_day: float = 0.0,
) -> WeightForecast:
    """12-week forecast: current pace (`baseline_kg`) vs. pace plus what-if habits (`projected_kg`).

    `today` and the exercise timestamps must share one calendar (the API localises both to the user's
    UTC offset) so the recent burn is averaged over the user's own days.
    """
    if simulated_extra_kcal_per_day < 0:
        raise ValueError("simulated_extra_kcal_per_day must not be negative")

    ewma = compute_ewma_series([entry for entry in weight_logs if entry.recorded_date <= today])
    start_kg = ewma[-1][2] if ewma else profile.starting_weight_kg

    recent_ex_kcal = _recent_exercise_kcal_per_day(exercise_logs, today)

    window_start = today - timedelta(days=_TREND_WINDOW_DAYS - 1)
    window = [row for row in ewma if row[0] >= window_start]
    span_days = (window[-1][0] - window[0][0]).days if window else 0
    hybrid = len(window) >= _MIN_CHECKINS and span_days >= _MIN_SPAN_DAYS

    model_mode: Literal["cold_start", "hybrid_trend"] = "hybrid_trend" if hybrid else "cold_start"
    obs_weight = 0.0
    base_drift_kcal = 0.0
    if hybrid:
        slope = max(-_MAX_SLOPE_KG_PER_DAY, min(_MAX_SLOPE_KG_PER_DAY, _least_squares_slope(window)))
        base_drift_kcal = slope * _KCAL_PER_KG + recent_ex_kcal
        obs_weight = min(_MAX_OBS_WEIGHT, len(window) / _OBS_WEIGHT_CHECKINS)

    min_safe_kg = calculate_min_safe_weight_kg(profile.height_cm)
    # A user already outside the safe range must not be pulled back by the clamp.
    floor_kg = min(min_safe_kg, start_kg)
    ceiling_kg = max(_MAX_SAFE_WEIGHT_KG, start_kg)

    baseline_daily = _simulate_daily_weights(
        start_kg, obs_weight, base_drift_kcal, recent_ex_kcal, 0.0, floor_kg, ceiling_kg
    )
    projected_daily = _simulate_daily_weights(
        start_kg, obs_weight, base_drift_kcal, recent_ex_kcal, simulated_extra_kcal_per_day, floor_kg, ceiling_kg
    )

    sigma = _sigma_week(model_mode, len(window))
    weekly_points: list[ForecastPoint] = []
    for week in range(_HORIZON_WEEKS + 1):
        day = week * 7
        projected = projected_daily[day]
        half_width = sigma * sqrt(week)
        weekly_points.append(
            ForecastPoint(
                week=week,
                date=today + timedelta(days=day),
                baseline_kg=round(baseline_daily[day], 2),
                projected_kg=round(projected, 2),
                band_low_kg=round(max(floor_kg, min(ceiling_kg, projected - half_width)), 2),
                band_high_kg=round(max(floor_kg, min(ceiling_kg, projected + half_width)), 2),
            )
        )

    weekly_projected = [projected_daily[week * 7] for week in range(_HORIZON_WEEKS + 1)]
    return WeightForecast(
        current_trend_weight_kg=round(start_kg, 2),
        model_mode=model_mode,
        recent_exercise_kcal_per_day=round(recent_ex_kcal, 1),
        simulated_extra_kcal_per_day=simulated_extra_kcal_per_day,
        week_4_kg=weekly_points[4].projected_kg,
        week_8_kg=weekly_points[8].projected_kg,
        week_12_kg=weekly_points[12].projected_kg,
        estimated_goal_date=_estimated_goal_date(projected_daily, profile.target_weight_kg, today),
        weekly_points=weekly_points,
        disclaimer=DISCLAIMER,
        safety_note=_safety_note(weekly_projected, min_safe_kg),
    )


def compute_simulation_extra_kcal(
    weight_kg: float,
    daily_walks_count: int,
    walk_duration_min: float,
    walk_speed_kmh: float,
    daily_snacks_count: int,
    snack_slug: str,
) -> float:
    """Extra kcal/day from what-if habits: N walks at a speed plus N catalog (or custom) movement snacks."""
    if weight_kg <= 0:
        raise ValueError("weight_kg must be greater than 0")
    if daily_walks_count < 0 or daily_snacks_count < 0 or walk_duration_min < 0:
        raise ValueError("walk and snack counts and walk duration must not be negative")

    total_kcal = 0.0
    if daily_walks_count > 0 and walk_duration_min > 0:
        _, walk_kcal, _ = calculate_session_metrics(walking_met(walk_speed_kmh), weight_kg, walk_duration_min)
        total_kcal += walk_kcal * daily_walks_count

    if daily_snacks_count > 0:
        item = get_catalog_item(snack_slug)
        if item is not None:
            snack_met, _ = resolve_exercise_met(item.slug, item.category)
            snack_min = float(item.default_min)
        else:
            snack_met, _ = resolve_exercise_met(snack_slug, ExerciseCategory.MICRO_BURST)
            snack_min = _DEFAULT_SNACK_MIN
        _, snack_kcal, _ = calculate_session_metrics(snack_met, weight_kg, snack_min)
        total_kcal += snack_kcal * daily_snacks_count

    return round(total_kcal, 1)
