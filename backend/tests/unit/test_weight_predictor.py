from datetime import date, datetime, timedelta

import pytest
from app.domain.types import (
    ExerciseCategory,
    ExerciseLogEntry,
    LifestyleLevel,
    PrimaryGoal,
    ProfileSnapshot,
    Sex,
    TimingTag,
    WeightLogEntry,
)
from app.domain.weight_predictor import (
    DISCLAIMER,
    calculate_bmr,
    calculate_tdee,
    compute_ewma_series,
    compute_simulation_extra_kcal,
    forecast_weight,
)

TODAY = date(2026, 12, 9)


def make_profile(
    weight: float = 78.0, height: float = 172.0, target: float = 72.0
) -> ProfileSnapshot:
    return ProfileSnapshot(
        display_name="Asha",
        age=36,
        sex=Sex.MALE,
        height_cm=height,
        starting_weight_kg=weight,
        target_weight_kg=target,
        primary_goal=PrimaryGoal.WEIGHT_LOSS,
        lifestyle_level=LifestyleLevel.SEDENTARY,
    )


def weight_log(days_ago: int, kg: float) -> WeightLogEntry:
    return WeightLogEntry(recorded_date=TODAY - timedelta(days=days_ago), weight_kg=kg)


def exercise_log(days_ago: int, kcal: float) -> ExerciseLogEntry:
    start = datetime(2026, 12, 9, 18, 0) - timedelta(days=days_ago)
    return ExerciseLogEntry(
        exercise_slug="walk_brisk",
        exercise_name="Brisk Walk",
        category=ExerciseCategory.WALK,
        duration_min=10.0,
        speed_kmh=5.4,
        incline_pct=0.0,
        computed_met=4.3,
        met_minutes=43.0,
        estimated_kcal=kcal,
        timing_tag=TimingTag.POST_DINNER,
        purpose_tag=PrimaryGoal.WEIGHT_LOSS,
        started_at=start,
        ended_at=start + timedelta(minutes=10),
    )


def declining_logs() -> list[WeightLogEntry]:
    return [
        weight_log(20, 78.0),
        weight_log(17, 77.8),
        weight_log(13, 77.5),
        weight_log(9, 77.2),
        weight_log(5, 77.0),
        weight_log(2, 76.8),
    ]


def test_bmr_and_tdee_match_mifflin_st_jeor():
    assert calculate_bmr(78.0, 172.0, 36, Sex.MALE) == 1680.0
    assert calculate_bmr(78.0, 172.0, 36, Sex.FEMALE) == 1514.0
    assert calculate_bmr(78.0, 172.0, 36, Sex.OTHER) == 1597.0
    assert calculate_tdee(1680.0, LifestyleLevel.SEDENTARY) == 2016.0
    assert calculate_tdee(1680.0, LifestyleLevel.LIGHTLY_ACTIVE) == pytest.approx(2310.0)
    assert calculate_tdee(1680.0, LifestyleLevel.MODERATELY_ACTIVE) == pytest.approx(2604.0)


def test_ewma_sorts_unordered_logs_and_smooths_oscillation():
    day1 = WeightLogEntry(date(2026, 12, 1), 78.0)
    day2 = WeightLogEntry(date(2026, 12, 2), 79.0)
    day3 = WeightLogEntry(date(2026, 12, 3), 78.0)
    day4 = WeightLogEntry(date(2026, 12, 4), 78.8)

    series = compute_ewma_series([day3, day1, day4, day2])

    assert [row[0] for row in series] == [day1.recorded_date, day2.recorded_date, day3.recorded_date, day4.recorded_date]
    assert series[0] == (day1.recorded_date, 78.0, 78.0)
    assert series[1][2] == pytest.approx(0.25 * 79.0 + 0.75 * 78.0)
    raw = [row[1] for row in series]
    trend = [row[2] for row in series]
    assert max(trend) - min(trend) < max(raw) - min(raw)


def test_ewma_keeps_last_entry_per_date_and_handles_empty():
    logs = [
        WeightLogEntry(date(2026, 12, 1), 80.0),
        WeightLogEntry(date(2026, 12, 2), 79.0),
        WeightLogEntry(date(2026, 12, 1), 78.0),
    ]
    series = compute_ewma_series(logs)
    assert [(row[0], row[1]) for row in series] == [(date(2026, 12, 1), 78.0), (date(2026, 12, 2), 79.0)]
    assert compute_ewma_series([]) == []


def test_ewma_rejects_invalid_alpha():
    with pytest.raises(ValueError):
        compute_ewma_series([WeightLogEntry(date(2026, 12, 1), 78.0)], alpha=0.0)


def test_same_day_checkins_stay_cold_start_without_zero_division():
    logs = [WeightLogEntry(TODAY, kg) for kg in (78.0, 78.4, 77.9, 78.1)]
    forecast = forecast_weight(make_profile(), logs, [], TODAY)
    assert forecast.model_mode == "cold_start"
    assert forecast.current_trend_weight_kg == pytest.approx(78.1)


def test_cold_start_seeds_from_starting_weight_with_wide_band():
    forecast = forecast_weight(make_profile(weight=78.0), [], [], TODAY)

    assert forecast.model_mode == "cold_start"
    assert forecast.current_trend_weight_kg == 78.0
    assert forecast.recent_exercise_kcal_per_day == 0.0
    assert forecast.simulated_extra_kcal_per_day == 0.0
    assert forecast.disclaimer == (
        "Informational wellness projection based on your weigh-ins and activity logs — not medical advice."
    )
    assert forecast.disclaimer == DISCLAIMER
    assert forecast.safety_note is None
    assert [p.week for p in forecast.weekly_points] == list(range(13))
    assert forecast.weekly_points[0].date == TODAY
    assert forecast.weekly_points[12].date == TODAY + timedelta(weeks=12)
    last = forecast.weekly_points[12]
    assert last.band_high_kg - last.band_low_kg > 2.0
    first = forecast.weekly_points[0]
    assert first.band_low_kg == first.projected_kg == first.band_high_kg == 78.0


def test_forecast_summary_weeks_match_weekly_points():
    forecast = forecast_weight(make_profile(), [], [exercise_log(0, 200.0)], TODAY, 150.0)
    points = {p.week: p for p in forecast.weekly_points}
    assert forecast.week_4_kg == points[4].projected_kg
    assert forecast.week_8_kg == points[8].projected_kg
    assert forecast.week_12_kg == points[12].projected_kg


def test_baseline_equals_projection_without_what_if_and_diverges_with_it():
    plain = forecast_weight(make_profile(), [], [exercise_log(0, 100.0)], TODAY)
    assert all(p.baseline_kg == p.projected_kg for p in plain.weekly_points)

    whatif = forecast_weight(make_profile(), [], [exercise_log(0, 100.0)], TODAY, 200.0)
    assert whatif.simulated_extra_kcal_per_day == 200.0
    assert [p.baseline_kg for p in whatif.weekly_points] == [p.baseline_kg for p in plain.weekly_points]
    assert whatif.week_12_kg < plain.week_12_kg
    assert whatif.weekly_points[12].projected_kg < whatif.weekly_points[12].baseline_kg


def test_band_brackets_projection_and_widens_with_time():
    forecast = forecast_weight(make_profile(), [], [], TODAY, 300.0)
    widths = []
    for point in forecast.weekly_points:
        assert point.band_low_kg <= point.projected_kg <= point.band_high_kg
        widths.append(point.band_high_kg - point.band_low_kg)
    assert widths == sorted(widths)


def test_hall_adaptation_slows_loss_over_time():
    forecast = forecast_weight(make_profile(), [], [], TODAY, 200.0)
    points = {p.week: p.projected_kg for p in forecast.weekly_points}
    early_loss = points[0] - points[4]
    late_loss = points[8] - points[12]
    assert early_loss > 0
    assert 0 < late_loss < early_loss


def test_recent_exercise_burn_averages_over_reporting_window():
    only_today = forecast_weight(make_profile(), [], [exercise_log(0, 140.0)], TODAY)
    assert only_today.recent_exercise_kcal_per_day == 140.0

    three_days = [exercise_log(0, 100.0), exercise_log(1, 100.0), exercise_log(2, 100.0)]
    assert forecast_weight(make_profile(), [], three_days, TODAY).recent_exercise_kcal_per_day == 100.0

    long_history = [exercise_log(30, 500.0), exercise_log(0, 140.0)]
    assert forecast_weight(make_profile(), [], long_history, TODAY).recent_exercise_kcal_per_day == 10.0

    stale_only = [exercise_log(20, 500.0)]
    assert forecast_weight(make_profile(), [], stale_only, TODAY).recent_exercise_kcal_per_day == 0.0


def test_logged_exercise_lowers_cold_start_projection():
    idle = forecast_weight(make_profile(), [], [], TODAY)
    active = forecast_weight(make_profile(), [], [exercise_log(0, 200.0)], TODAY)
    assert idle.week_12_kg == 78.0
    assert active.week_12_kg < idle.week_12_kg


def test_hybrid_mode_activates_with_enough_checkins_and_narrows_band():
    cold = forecast_weight(make_profile(), [], [], TODAY)
    hybrid = forecast_weight(make_profile(), declining_logs(), [], TODAY)

    assert hybrid.model_mode == "hybrid_trend"
    cold_band = cold.weekly_points[12].band_high_kg - cold.weekly_points[12].band_low_kg
    hybrid_band = hybrid.weekly_points[12].band_high_kg - hybrid.weekly_points[12].band_low_kg
    assert hybrid_band < cold_band
    assert hybrid.week_12_kg < hybrid.current_trend_weight_kg


def test_hybrid_requires_four_checkins_and_ten_day_span():
    three = declining_logs()[:3]
    assert forecast_weight(make_profile(), three, [], TODAY).model_mode == "cold_start"

    short_span = [weight_log(d, 78.0 - 0.1 * d) for d in (9, 6, 3, 0)]
    assert forecast_weight(make_profile(), short_span, [], TODAY).model_mode == "cold_start"


def test_hybrid_slope_is_clamped_to_plausible_daily_change():
    crash = [weight_log(12, 90.0), weight_log(9, 80.0), weight_log(6, 70.0), weight_log(0, 60.0)]
    forecast = forecast_weight(make_profile(weight=90.0), crash, [], TODAY)
    assert forecast.model_mode == "hybrid_trend"
    four_week_loss = forecast.weekly_points[0].projected_kg - forecast.week_4_kg
    assert 0 < four_week_loss <= 0.20 * 28 * (4 / 14) + 0.01


def test_extreme_deficit_clamps_at_safe_floor_with_safety_note():
    forecast = forecast_weight(make_profile(weight=70.0, height=170.0), [], [], TODAY, 6000.0)
    min_safe = max(35.0, round(18.5 * 1.7**2 * 0.90, 1))
    assert min_safe == 48.1
    for point in forecast.weekly_points:
        assert point.projected_kg >= min_safe
        assert point.band_low_kg >= min_safe
    assert forecast.week_12_kg == min_safe
    assert forecast.safety_note is not None


def test_fast_loss_pace_adds_safety_note_but_gentle_pace_does_not():
    fast = forecast_weight(make_profile(weight=95.0), [], [], TODAY, 1500.0)
    assert fast.week_12_kg > 48.1
    assert fast.safety_note is not None

    gentle = forecast_weight(make_profile(), [], [], TODAY, 200.0)
    assert gentle.safety_note is None


def test_estimated_goal_date_is_reached_within_horizon_or_none():
    profile = make_profile(weight=78.0, target=77.0)
    reachable = forecast_weight(profile, [], [], TODAY, 400.0)
    assert reachable.estimated_goal_date is not None
    assert TODAY < reachable.estimated_goal_date <= TODAY + timedelta(days=84)

    assert forecast_weight(profile, [], [], TODAY).estimated_goal_date is None
    assert forecast_weight(make_profile(weight=78.0, target=78.0), [], [], TODAY).estimated_goal_date == TODAY


def test_future_dated_weigh_ins_are_ignored():
    future = [WeightLogEntry(TODAY + timedelta(days=3), 90.0)]
    forecast = forecast_weight(make_profile(weight=78.0), future, [], TODAY)
    assert forecast.current_trend_weight_kg == 78.0


def test_forecast_rejects_negative_what_if():
    with pytest.raises(ValueError):
        forecast_weight(make_profile(), [], [], TODAY, -1.0)


def test_simulation_kcal_for_walks_and_catalog_snacks():
    walks_only = compute_simulation_extra_kcal(78.0, 2, 10.0, 5.4, 0, "stair_snack")
    assert walks_only == pytest.approx(111.8)

    snacks_only = compute_simulation_extra_kcal(78.0, 0, 10.0, 5.4, 2, "stair_snack")
    assert snacks_only == pytest.approx(62.4)

    combined = compute_simulation_extra_kcal(78.0, 2, 10.0, 5.4, 2, "stair_snack")
    assert combined == pytest.approx(walks_only + snacks_only)


def test_simulation_kcal_zero_counts_and_unused_inputs_are_safe():
    assert compute_simulation_extra_kcal(78.0, 0, 0.0, 0.0, 0, "custom") == 0.0
    assert compute_simulation_extra_kcal(78.0, 3, 0.0, 5.4, 0, "stair_snack") == 0.0


def test_simulation_kcal_falls_back_for_custom_or_unknown_snack_slug():
    custom = compute_simulation_extra_kcal(78.0, 0, 0.0, 5.4, 1, "custom")
    unknown = compute_simulation_extra_kcal(78.0, 0, 0.0, 5.4, 1, "not_in_catalog")
    assert custom > 0
    assert custom == unknown
    assert custom == pytest.approx(17.6, abs=0.1)


def test_simulation_kcal_rejects_negative_inputs():
    with pytest.raises(ValueError):
        compute_simulation_extra_kcal(78.0, -1, 10.0, 5.4, 0, "stair_snack")
    with pytest.raises(ValueError):
        compute_simulation_extra_kcal(78.0, 1, 10.0, 0.0, 0, "stair_snack")
