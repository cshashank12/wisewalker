from datetime import date, datetime, time, timedelta

import pytest

from app.domain.met_engine import calculate_session_metrics, get_catalog_item, resolve_exercise_met, walking_met
from app.domain.recommender import (
    build_daily_movement_plan,
    build_pace_ladder,
    recommend_micro_exercises,
)
from app.domain.types import (
    ExerciseCategory,
    ExerciseLogEntry,
    LifestyleLevel,
    PrimaryGoal,
    ProfileSnapshot,
    Sex,
    SustainabilityTier,
    TimingTag,
)

RAW_ACRONYMS = ("PITSS", "FITT", "MET")
ALL_TIERS = (SustainabilityTier.STARTER, SustainabilityTier.BUILDING, SustainabilityTier.OPTIMAL)


def make_profile(**overrides) -> ProfileSnapshot:
    values = dict(
        display_name="Asha",
        age=36,
        sex=Sex.FEMALE,
        height_cm=165.0,
        starting_weight_kg=78.0,
        target_weight_kg=70.0,
        primary_goal=PrimaryGoal.WEIGHT_LOSS,
        lifestyle_level=LifestyleLevel.SEDENTARY,
    )
    values.update(overrides)
    return ProfileSnapshot(**values)


def make_log(timing: TimingTag, slug: str = "walk_brisk", duration: float = 10.0) -> ExerciseLogEntry:
    item = get_catalog_item(slug)
    met, speed = resolve_exercise_met(slug, item.category)
    met_minutes, kcal, _ = calculate_session_metrics(met, 78.0, duration)
    started = datetime.combine(date(2026, 12, 9), time(9, 0))
    return ExerciseLogEntry(
        exercise_slug=slug,
        exercise_name=item.name,
        category=item.category,
        duration_min=duration,
        speed_kmh=speed,
        incline_pct=0.0,
        computed_met=met,
        met_minutes=met_minutes,
        estimated_kcal=kcal,
        timing_tag=timing,
        purpose_tag=PrimaryGoal.WEIGHT_LOSS,
        started_at=started,
        ended_at=started + timedelta(minutes=duration),
    )


def statuses(plan) -> dict[str, str]:
    return {window.id: window.status for window in plan}


def kcal(met: float, minutes: float, weight: float = 78.0) -> float:
    return calculate_session_metrics(met, weight, minutes)[1]


# ---------------------------------------------------------------- daily plan


def test_daily_plan_has_four_meal_anchored_windows_with_personalised_dose():
    plan = build_daily_movement_plan(make_profile(), 78.0, [])

    assert [w.id for w in plan] == ["post_breakfast", "post_lunch", "desk_break", "post_dinner"]
    assert [w.timing_tag for w in plan] == [
        TimingTag.POST_BREAKFAST,
        TimingTag.POST_LUNCH,
        TimingTag.DESK_BREAK,
        TimingTag.POST_DINNER,
    ]
    assert [w.window_label for w in plan] == ["After Breakfast", "After Lunch", "Afternoon Desk Break", "After Dinner"]
    assert [w.scheduled_time for w in plan] == ["08:45", "13:45", "16:30", "20:15"]
    assert [w.featured for w in plan] == [False, True, False, False]
    assert [w.exercise_slug for w in plan] == ["walk_steady", "walk_brisk", "stair_snack", "walk_stroll"]
    assert [w.duration_min for w in plan] == [10, 10, 3, 12]
    assert [w.target_speed_kmh for w in plan] == [4.5, 5.4, None, 4.2]
    assert [w.estimated_kcal for w in plan] == [
        kcal(3.3, 10),
        55.9,
        kcal(8.0, 3),
        kcal(walking_met(4.2), 12),
    ]
    for window in plan:
        assert window.talk_test_cue
        assert window.why_it_helps
        assert window.exercise_name == get_catalog_item(window.exercise_slug).name
        assert all(a not in window.why_it_helps for a in RAW_ACRONYMS)


def test_daily_plan_anchors_to_custom_meal_times():
    profile = make_profile(breakfast_time="07:00", lunch_time="12:10", dinner_time="19:40")

    plan = build_daily_movement_plan(profile, 78.0, [])

    assert [w.scheduled_time for w in plan] == ["07:15", "12:25", "15:10", "19:55"]


def test_daily_plan_marks_done_windows_and_first_remaining_as_next_up():
    plan = build_daily_movement_plan(make_profile(), 78.0, [make_log(TimingTag.POST_BREAKFAST)])
    assert statuses(plan) == {
        "post_breakfast": "done",
        "post_lunch": "next_up",
        "desk_break": "upcoming",
        "post_dinner": "upcoming",
    }

    plan = build_daily_movement_plan(
        make_profile(), 78.0, [make_log(TimingTag.POST_LUNCH), make_log(TimingTag.FASTED, "walk_power", 12.0)]
    )
    assert statuses(plan) == {
        "post_breakfast": "next_up",
        "post_lunch": "done",
        "desk_break": "upcoming",
        "post_dinner": "upcoming",
    }


def test_daily_plan_has_no_next_up_when_everything_is_done():
    logs = [
        make_log(TimingTag.POST_BREAKFAST),
        make_log(TimingTag.POST_LUNCH),
        make_log(TimingTag.DESK_BREAK, "stair_snack", 3.0),
        make_log(TimingTag.POST_DINNER, "walk_stroll", 12.0),
    ]

    plan = build_daily_movement_plan(make_profile(), 78.0, logs)
    assert {w.status for w in plan} == {"done"}
    assert [w.logged_duration_min for w in plan] == [10.0, 10.0, 3.0, 12.0]
    assert [w.remaining_duration_min for w in plan] == [0.0, 0.0, 0.0, 0.0]


def test_partial_walk_keeps_window_in_progress_and_tracks_actual_minutes_and_kcal():
    # User stops a 10-min post-lunch walk after 3.5 min: must NOT mark done or claim 10 min.
    partial = make_log(TimingTag.POST_LUNCH, "walk_brisk", 3.5)
    plan = build_daily_movement_plan(make_profile(), 78.0, [partial], "14:00")
    by_id = {w.id: w for w in plan}
    lunch = by_id["post_lunch"]

    assert lunch.status == "next_up"
    assert lunch.duration_min == 10
    assert lunch.logged_duration_min == 3.5
    assert lunch.remaining_duration_min == 6.5
    assert lunch.logged_kcal == partial.estimated_kcal

    # Finishing the remaining 6.5 min completes the window and sums actual time & calories.
    second_half = make_log(TimingTag.POST_LUNCH, "walk_brisk", 6.5)
    completed_plan = build_daily_movement_plan(make_profile(), 78.0, [partial, second_half], "14:15")
    lunch_done = {w.id: w for w in completed_plan}["post_lunch"]
    assert lunch_done.status == "done"
    assert lunch_done.logged_duration_min == 10.0
    assert lunch_done.remaining_duration_min == 0.0
    assert lunch_done.logged_kcal == round(partial.estimated_kcal + second_half.estimated_kcal, 1)


def test_daily_plan_next_up_follows_the_clock_when_given():
    profile = make_profile()

    assert statuses(build_daily_movement_plan(profile, 78.0, [], "14:00"))["post_lunch"] == "next_up"
    assert statuses(build_daily_movement_plan(profile, 78.0, [], "08:00"))["post_breakfast"] == "next_up"
    afternoon = statuses(build_daily_movement_plan(profile, 78.0, [make_log(TimingTag.POST_LUNCH)], "15:00"))
    assert afternoon == {
        "post_breakfast": "upcoming",
        "post_lunch": "done",
        "desk_break": "next_up",
        "post_dinner": "upcoming",
    }
    # Every remaining window has passed: the earliest remaining one is offered as a catch-up.
    late = statuses(build_daily_movement_plan(profile, 78.0, [], "22:30"))
    assert [k for k, v in late.items() if v == "next_up"] == ["post_breakfast"]


def test_late_night_meal_times_wrap_past_midnight_without_error():
    plan = build_daily_movement_plan(make_profile(dinner_time="23:50"), 78.0, [])
    assert plan[3].scheduled_time == "00:05"

    plan = build_daily_movement_plan(make_profile(breakfast_time="23:50", lunch_time="23:30"), 78.0, [])
    assert plan[0].scheduled_time == "00:05"
    assert plan[1].scheduled_time == "23:45"
    assert plan[2].scheduled_time == "02:30"

    # 15 minutes before midnight the wrapped dinner window is still ahead, not in the past.
    plan = build_daily_movement_plan(make_profile(dinner_time="23:50"), 78.0, [], "23:55")
    assert statuses(plan)["post_dinner"] == "next_up"


@pytest.mark.parametrize("bad", ["25:99", "8am", "8:30", "", "12:60", "-1:00", "ab:cd"])
def test_malformed_meal_or_clock_times_raise_value_error(bad):
    with pytest.raises(ValueError):
        build_daily_movement_plan(make_profile(lunch_time=bad), 78.0, [])
    with pytest.raises(ValueError):
        build_daily_movement_plan(make_profile(), 78.0, [], bad)


def test_older_adult_plan_swaps_stairs_for_calf_work_and_slows_the_featured_walk():
    plan = build_daily_movement_plan(make_profile(age=68), 78.0, [])
    by_id = {w.id: w for w in plan}

    assert by_id["desk_break"].exercise_slug == "soleus_calf"
    assert by_id["desk_break"].exercise_name == "Wall Sit & Calf Raises"
    assert by_id["desk_break"].duration_min == 4
    assert by_id["desk_break"].target_speed_kmh is None
    assert by_id["post_lunch"].target_speed_kmh == 4.5
    assert by_id["post_lunch"].estimated_kcal == kcal(walking_met(4.5), 10)

    middle = {w.id: w for w in build_daily_movement_plan(make_profile(age=55), 78.0, [])}
    assert middle["post_lunch"].target_speed_kmh == 5.0
    assert middle["desk_break"].exercise_slug == "stair_snack"


# ---------------------------------------------------------------- pace ladder


def test_pace_ladder_has_six_rungs_with_live_dose_numbers():
    ladder = build_pace_ladder(36, 78.0)

    assert [r.slug for r in ladder] == [
        "walk_stroll", "walk_steady", "walk_brisk", "walk_power", "stair_snack", "air_squats",
    ]
    assert [r.name for r in ladder] == [
        "Stroll", "Steady", "Brisk", "Power", "3-Min Stairs", "5-Min Air Squats",
    ]
    assert [r.speed_kmh for r in ladder] == [3.5, 4.5, 5.4, 6.4, None, None]
    assert [r.cadence_spm for r in ladder] == [86, 102, 116, 132, None, None]
    assert [r.default_min for r in ladder] == [10, 10, 10, 12, 3, 5]
    assert [r.met for r in ladder] == [2.7, 3.3, 4.3, 5.0, 8.0, 5.0]
    assert [r.kcal_per_10_min for r in ladder] == [35.1, 42.9, 55.9, 65.0, 104.0, 65.0]
    assert [r.kcal_default_session for r in ladder] == [35.1, 42.9, 55.9, 78.0, 31.2, 32.5]
    assert [r.minutes_per_100_kcal for r in ladder] == [28.5, 23.3, 17.9, 15.4, 9.6, 15.4]
    assert [r.category for r in ladder] == [
        ExerciseCategory.WALK, ExerciseCategory.WALK, ExerciseCategory.WALK, ExerciseCategory.WALK,
        ExerciseCategory.MICRO_BURST, ExerciseCategory.MICRO_BURST,
    ]
    for rung in ladder:
        assert rung.talk_test_cue == get_catalog_item(rung.slug).talk_test_cue
        assert rung.best_time_tip.startswith("Best ")


def test_pace_ladder_features_only_the_age_adjusted_brisk_rung():
    for age, speed, met in ((36, 5.4, 4.3), (55, 5.0, walking_met(5.0)), (70, 4.5, 3.3)):
        ladder = build_pace_ladder(age, 78.0)
        assert [r.slug for r in ladder if r.featured] == ["walk_brisk"]
        brisk = next(r for r in ladder if r.slug == "walk_brisk")
        assert brisk.speed_kmh == speed
        assert brisk.met == met
        assert brisk.cadence_spm == round(max(75, min(155, 70 + (speed - 2.5) * 16)))


def test_pace_ladder_calories_scale_with_body_weight_and_best_time_tips_read_naturally():
    light, heavy = build_pace_ladder(36, 60.0), build_pace_ladder(36, 90.0)

    assert all(h.kcal_per_10_min > lo.kcal_per_10_min for lo, h in zip(light, heavy))
    assert all(h.minutes_per_100_kcal < lo.minutes_per_100_kcal for lo, h in zip(light, heavy))
    tips = {r.slug: r.best_time_tip for r in light}
    assert tips["walk_stroll"] == "Best after dinner or after breakfast"
    assert tips["walk_brisk"] == "Best after lunch, after dinner or first thing in the morning"
    assert tips["stair_snack"] == "Best during a desk break or first thing in the morning"


def test_pace_ladder_rejects_non_positive_weight():
    with pytest.raises(ValueError):
        build_pace_ladder(36, 0.0)


# ---------------------------------------------------------------- recommender


@pytest.mark.parametrize("age", [36, 68])
@pytest.mark.parametrize("tier", ALL_TIERS)
def test_post_lunch_ranks_a_walk_first_ahead_of_high_impact_bursts(age, tier):
    recs = recommend_micro_exercises(make_profile(age=age), 78.0, 10, TimingTag.POST_LUNCH, tier)

    assert len(recs) == 3
    assert recs[0].slug in {"walk_brisk", "walk_steady"}
    assert recs[0].category == ExerciseCategory.WALK
    assert "stair_snack" not in {r.slug for r in recs}


def test_three_minute_desk_break_ranks_stair_snack_first_unless_low_impact_only():
    profile = make_profile()

    recs = recommend_micro_exercises(profile, 78.0, 3, TimingTag.DESK_BREAK, SustainabilityTier.BUILDING)
    assert [r.slug for r in recs][0] == "stair_snack"
    assert len(recs) == 3
    assert recs[0].duration_min == 3
    assert recs[0].target_speed_kmh is None

    gentle = recommend_micro_exercises(
        profile, 78.0, 3, TimingTag.DESK_BREAK, SustainabilityTier.BUILDING, low_impact_only=True
    )
    assert len(gentle) == 3
    assert "stair_snack" not in {r.slug for r in gentle}
    assert gentle[0].slug in {"air_squats", "standing_march"}


@pytest.mark.parametrize("age", [65, 72])
@pytest.mark.parametrize("timing", list(TimingTag))
def test_adults_65_plus_only_get_joint_safe_moves_at_their_own_brisk_pace(age, timing):
    # Cardio stamina is the goal that most favours the stair snack and the power walk.
    profile = make_profile(age=age, primary_goal=PrimaryGoal.CARDIO_STAMINA)

    recs = recommend_micro_exercises(profile, 78.0, 15, timing, SustainabilityTier.OPTIMAL)

    assert len(recs) == 3
    assert all(get_catalog_item(r.slug).low_impact for r in recs)
    assert "stair_snack" not in {r.slug for r in recs}
    assert "walk_power" not in {r.slug for r in recs}
    assert all(r.target_speed_kmh is None or r.target_speed_kmh <= 4.5 for r in recs)


@pytest.mark.parametrize("timing", [TimingTag.DESK_BREAK, TimingTag.FASTED])
def test_a_72_year_old_never_gets_the_stair_snack_or_a_fast_walk_that_a_younger_adult_gets(timing):
    younger = recommend_micro_exercises(make_profile(age=36), 78.0, 15, timing, SustainabilityTier.BUILDING)
    older = recommend_micro_exercises(make_profile(age=72), 78.0, 15, timing, SustainabilityTier.BUILDING)

    assert younger[0].slug == "stair_snack"
    assert {r.slug for r in older}.isdisjoint({"stair_snack", "walk_power"})
    assert all(r.target_speed_kmh is None or r.target_speed_kmh <= 4.5 for r in older)
    assert older[0].slug in {"air_squats", "standing_march", "soleus_calf"}


def test_two_minute_slot_still_returns_three_concrete_micro_moves():
    recs = recommend_micro_exercises(make_profile(), 78.0, 2, TimingTag.DESK_BREAK, SustainabilityTier.STARTER)

    assert len(recs) == 3
    assert len({r.slug for r in recs}) == 3
    assert {r.duration_min for r in recs} == {2}
    assert all(r.estimated_kcal > 0 for r in recs)


def test_slots_shorter_than_two_minutes_have_no_recommendations():
    assert recommend_micro_exercises(make_profile(), 78.0, 1, TimingTag.DESK_BREAK, SustainabilityTier.STARTER) == []
    assert recommend_micro_exercises(make_profile(), 78.0, 0, TimingTag.OTHER, SustainabilityTier.STARTER) == []


def test_duration_is_catalog_default_capped_by_available_minutes():
    ten = {r.slug: r.duration_min for r in recommend_micro_exercises(
        make_profile(), 78.0, 10, TimingTag.POST_LUNCH, SustainabilityTier.BUILDING)}
    assert ten["walk_brisk"] == 10
    assert ten["walk_power"] == 10  # catalog default is 12, capped by the slot

    thirty = recommend_micro_exercises(make_profile(), 78.0, 30, TimingTag.FASTED, SustainabilityTier.OPTIMAL)
    assert all(r.duration_min == get_catalog_item(r.slug).default_min for r in thirty)


def test_recommendation_dose_fields_are_personalised():
    recs = recommend_micro_exercises(make_profile(), 78.0, 10, TimingTag.POST_LUNCH, SustainabilityTier.BUILDING)
    brisk = next(r for r in recs if r.slug == "walk_brisk")

    assert brisk.name == "Brisk Walk"
    assert brisk.target_speed_kmh == 5.4
    assert brisk.met == 4.3
    assert brisk.estimated_kcal == 55.9
    assert brisk.talk_test_cue == "Can speak sentences, can't sing"

    older = recommend_micro_exercises(make_profile(age=68), 78.0, 10, TimingTag.POST_LUNCH, SustainabilityTier.BUILDING)
    older_brisk = next(r for r in older if r.slug == "walk_brisk")
    assert older_brisk.target_speed_kmh == 4.5
    assert older_brisk.met == 3.3
    assert older_brisk.estimated_kcal == kcal(3.3, 10)


def test_scores_are_ordered_bounded_and_explanations_are_plain_english():
    for tag in TimingTag:
        recs = recommend_micro_exercises(make_profile(), 78.0, 15, tag, SustainabilityTier.BUILDING)
        assert len(recs) == 3
        scores = [r.score for r in recs]
        assert scores == sorted(scores, reverse=True)
        assert all(0.0 <= s <= 100.0 for s in scores)
        for rec in recs:
            assert rec.why_this_works
            assert all(a not in rec.why_this_works for a in RAW_ACRONYMS)


def test_primary_goal_changes_the_ranking():
    habit = recommend_micro_exercises(
        make_profile(primary_goal=PrimaryGoal.DAILY_HABIT), 78.0, 3, TimingTag.DESK_BREAK, SustainabilityTier.BUILDING
    )
    stamina = recommend_micro_exercises(
        make_profile(primary_goal=PrimaryGoal.CARDIO_STAMINA), 78.0, 3, TimingTag.DESK_BREAK, SustainabilityTier.BUILDING
    )

    assert habit[0].slug == "standing_march"
    assert stamina[0].slug == "stair_snack"


def test_sustainability_tier_rewards_durations_that_fit_the_habit_stage():
    def brisk_score(tier):
        recs = recommend_micro_exercises(make_profile(), 78.0, 10, TimingTag.POST_LUNCH, tier)
        return next(r for r in recs if r.slug == "walk_brisk").score

    assert brisk_score(SustainabilityTier.STARTER) < brisk_score(SustainabilityTier.BUILDING)
    assert brisk_score(SustainabilityTier.BUILDING) <= brisk_score(SustainabilityTier.OPTIMAL)


def test_recommendations_are_deterministic():
    args = (make_profile(), 78.0, 5, TimingTag.POST_DINNER, SustainabilityTier.BUILDING)
    assert recommend_micro_exercises(*args) == recommend_micro_exercises(*args)
