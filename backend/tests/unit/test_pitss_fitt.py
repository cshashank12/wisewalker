from datetime import date, datetime, time, timedelta

import pytest

from app.domain.met_engine import calculate_session_metrics, get_catalog_item, resolve_exercise_met
from app.domain.pitss_fitt import (
    age_adjusted_brisk_speed,
    apply_progression_guardrail,
    determine_sustainability_tier,
    evaluate_weekly_habits,
    pillar_status_tag,
)
from app.domain.types import (
    ExerciseLogEntry,
    LifestyleLevel,
    PrimaryGoal,
    ProfileSnapshot,
    Sex,
    SustainabilityTier,
    TimingTag,
)

TODAY = date(2026, 12, 9)
RAW_ACRONYMS = ("PITSS", "FITT", "MET")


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


def make_log(
    day: date,
    slug: str = "walk_brisk",
    duration: float = 15.0,
    timing: TimingTag = TimingTag.POST_LUNCH,
    speed: float | None = None,
    goal: PrimaryGoal = PrimaryGoal.WEIGHT_LOSS,
    weight: float = 78.0,
) -> ExerciseLogEntry:
    item = get_catalog_item(slug)
    met, effective_speed = resolve_exercise_met(slug, item.category, speed)
    met_minutes, kcal, _ = calculate_session_metrics(met, weight, duration)
    started = datetime.combine(day, time(13, 45))
    return ExerciseLogEntry(
        exercise_slug=slug,
        exercise_name=item.name,
        category=item.category,
        duration_min=duration,
        speed_kmh=effective_speed,
        incline_pct=0.0,
        computed_met=met,
        met_minutes=met_minutes,
        estimated_kcal=kcal,
        timing_tag=timing,
        purpose_tag=goal,
        started_at=started,
        ended_at=started + timedelta(minutes=duration),
    )


def days_ago(n: int) -> date:
    return TODAY - timedelta(days=n)


def pillar_scores(report) -> dict[str, int]:
    return {p.key: p.score for p in report.pillars}


def test_age_adjusted_brisk_speed_bands():
    assert age_adjusted_brisk_speed(36) == 5.4
    assert age_adjusted_brisk_speed(49) == 5.4
    assert age_adjusted_brisk_speed(50) == 5.0
    assert age_adjusted_brisk_speed(55) == 5.0
    assert age_adjusted_brisk_speed(64) == 5.0
    assert age_adjusted_brisk_speed(65) == 4.5
    assert age_adjusted_brisk_speed(70) == 4.5


def test_empty_logs_report_zero_ring_and_acronym_free_copy():
    report = evaluate_weekly_habits(make_profile(), 78.0, [], TODAY)

    assert report.weekly_goal_pct == 0
    assert report.weekly_met_minutes == 0.0
    assert isinstance(report.weekly_met_minutes, float)
    assert report.who_target_met_minutes == 500
    assert report.sustainability_tier == SustainabilityTier.STARTER
    assert report.active_days_last_7 == 0
    assert report.current_streak_days == 0
    assert len(report.pillars) == 5
    assert all(p.score == 0 and p.status_tag == "Focus Next" for p in report.pillars)
    assert report.simplest_next_win
    for acronym in RAW_ACRONYMS:
        assert acronym not in report.simplest_next_win
        assert all(acronym not in p.plain_label for p in report.pillars)


def test_pillar_contract_keys_labels_and_order():
    report = evaluate_weekly_habits(make_profile(), 78.0, [], TODAY)

    assert [(p.key, p.plain_label) for p in report.pillars] == [
        ("purpose_match", "Goal & Move Variety"),
        ("effort_quality", "Effort Level"),
        ("timing_precision", "Right Timing"),
        ("pace_progression", "Walking Pace"),
        ("consistency", "Habit Consistency"),
    ]
    assert [(p.pitss_label, p.fitt_label) for p in report.pillars] == [
        ("Purpose", "Type"),
        ("Intensity", "Intensity"),
        ("Timing", "Time"),
        ("Speed", "Intensity (Pace)"),
        ("Sustainability", "Frequency & Progression"),
    ]


def test_five_active_days_with_walks_and_stair_snack_scores_strong_week():
    logs = [make_log(days_ago(n)) for n in (0, 1, 2, 3, 4)]
    logs.append(make_log(days_ago(0), "stair_snack", 3.0, TimingTag.DESK_BREAK))

    report = evaluate_weekly_habits(make_profile(), 78.0, logs, TODAY)
    scores = pillar_scores(report)

    assert report.weekly_goal_pct > 50
    assert report.active_days_last_7 == 5
    assert report.current_streak_days == 5
    assert scores["purpose_match"] == 100
    assert scores["effort_quality"] == 100
    assert scores["timing_precision"] == 100
    assert scores["pace_progression"] == 100
    assert scores["consistency"] == 100
    assert {p.status_tag for p in report.pillars} == {"Great"}
    assert report.weekly_met_minutes == round(5 * 4.3 * 15 + 8.0 * 3, 1)


def test_weekly_goal_pct_is_capped_at_one_hundred():
    # Nine prior active days make the tier "building"; three hour-long walks in the week before the
    # scored one (days 7-9) establish enough volume for its full 750 target under the guardrail.
    logs = [make_log(days_ago(n), duration=60.0) for n in range(10)]

    report = evaluate_weekly_habits(make_profile(), 78.0, logs, TODAY)

    assert report.weekly_goal_pct == 100
    assert report.sustainability_tier == SustainabilityTier.BUILDING
    assert report.who_target_met_minutes == 750


def test_logs_outside_trailing_seven_days_do_not_count_toward_the_week():
    logs = [make_log(days_ago(7)), make_log(days_ago(10)), make_log(TODAY + timedelta(days=1))]

    report = evaluate_weekly_habits(make_profile(), 78.0, logs, TODAY)

    assert report.weekly_met_minutes == 0.0
    assert report.active_days_last_7 == 0
    assert report.weekly_goal_pct == 0


@pytest.mark.parametrize(
    ("active_days", "expected_tier", "expected_target"),
    [
        (0, SustainabilityTier.STARTER, 500),
        (5, SustainabilityTier.STARTER, 500),
        (6, SustainabilityTier.BUILDING, 750),
        (9, SustainabilityTier.BUILDING, 750),
        (10, SustainabilityTier.OPTIMAL, 1000),
        (14, SustainabilityTier.OPTIMAL, 1000),
    ],
)
def test_determine_sustainability_tier_from_fourteen_day_history(active_days, expected_tier, expected_target):
    # The tier comes from the 14 completed days before today (days 1-14), never from today itself.
    logs = [make_log(days_ago(n)) for n in range(1, active_days + 1)]

    assert determine_sustainability_tier(logs, TODAY) == (expected_tier, expected_target)


def test_tier_never_counts_today_so_logging_today_cannot_raise_its_target():
    five_prior_days = [make_log(days_ago(n)) for n in range(1, 6)]
    with_today = [*five_prior_days, make_log(TODAY)]

    assert determine_sustainability_tier(five_prior_days, TODAY) == (SustainabilityTier.STARTER, 500)
    assert determine_sustainability_tier(with_today, TODAY) == (SustainabilityTier.STARTER, 500)


def test_fourteen_day_history_with_ten_active_days_upgrades_weekly_target():
    # Hour-long walks on days 7-10 put ~1030 MET-min in the week before the scored one, enough for 1000.
    logs = [make_log(days_ago(n), duration=60.0) for n in range(1, 11)]

    report = evaluate_weekly_habits(make_profile(), 78.0, logs, TODAY)

    assert report.sustainability_tier == SustainabilityTier.OPTIMAL
    assert report.who_target_met_minutes == 1000


def test_tier_ignores_entries_older_than_fourteen_days_and_counts_each_day_once():
    old = [make_log(days_ago(n)) for n in range(15, 30)]
    same_day_twice = [make_log(days_ago(1)), make_log(days_ago(1), "stair_snack", 3.0, TimingTag.DESK_BREAK)]

    assert determine_sustainability_tier(old + same_day_twice, TODAY) == (SustainabilityTier.STARTER, 500)


@pytest.mark.parametrize(
    ("tier_target", "prior_week", "expected"),
    [
        (500, 0.0, 500),  # the WHO minimum always applies in full
        (500, 2000.0, 500),
        (750, 0.0, 500),  # no established volume yet: stay on the starter floor
        (750, 300.0, 500),
        (750, 600.0, 690),  # at most 15% above what was actually done last week
        (750, 652.0, 750),
        (750, 2000.0, 750),  # never above the tier's own target
        (1000, 800.0, 920),
        (1000, 870.0, 1000),
    ],
)
def test_progression_guardrail_caps_stepped_up_targets_at_fifteen_percent_over_last_week(
    tier_target, prior_week, expected
):
    assert apply_progression_guardrail(tier_target, prior_week) == expected


def test_weekly_target_steps_up_gently_from_the_prior_weeks_real_volume():
    # Ten short walks on days 1-10 earn the optimal tier, but the week before the scored one (days 7-13)
    # only holds 4 x 15 min of brisk walking (258 MET-min), so the target stays on the 500 floor.
    short_walks = [make_log(days_ago(n)) for n in range(1, 11)]
    report = evaluate_weekly_habits(make_profile(), 78.0, short_walks, TODAY)
    assert report.sustainability_tier == SustainabilityTier.OPTIMAL
    assert report.who_target_met_minutes == 500

    # 45-minute walks put 774 MET-min in that week: the target rises to 890, not straight to 1000.
    longer_walks = [make_log(days_ago(n), duration=45.0) for n in range(1, 11)]
    report = evaluate_weekly_habits(make_profile(), 78.0, longer_walks, TODAY)
    assert report.who_target_met_minutes == round(4 * 4.3 * 45 * 1.15)


def test_logging_the_promised_next_win_today_lifts_the_ring_exactly_as_promised():
    # Five brisk walks earlier this week plus one stair snack: every pillar is full, so the nudge is
    # one more brisk walk. Before the fix, logging it made today the 6th active day of the 14-day tier
    # window, bumping the target from 500 to 750 and dropping the ring from 48% to 38%.
    earlier = [make_log(days_ago(n), duration=10.0) for n in range(1, 6)]
    earlier.append(make_log(days_ago(1), "stair_snack", 3.0, TimingTag.DESK_BREAK))
    before = evaluate_weekly_habits(make_profile(), 78.0, earlier, TODAY)
    assert before.weekly_goal_pct == 48
    assert "brisk walk" in before.simplest_next_win
    assert "lifts your weekly ring from 48% to 56%" in before.simplest_next_win

    after = evaluate_weekly_habits(make_profile(), 78.0, [*earlier, make_log(TODAY, duration=10.0)], TODAY)

    assert after.weekly_goal_pct == 56
    assert after.who_target_met_minutes == before.who_target_met_minutes == 500
    assert after.sustainability_tier == before.sustainability_tier


def test_logging_more_today_never_shrinks_the_weekly_ring():
    # Nine prior active days: one more active day used to tip the tier from building to optimal.
    history = [make_log(days_ago(n), duration=d) for n, d in ((1, 20.0), (2, 10.0), (3, 30.0), (4, 10.0), (5, 15.0))]
    history += [make_log(days_ago(n), duration=30.0) for n in range(8, 12)]
    today_logs: list[ExerciseLogEntry] = []
    previous = evaluate_weekly_habits(make_profile(), 78.0, history, TODAY)
    for _ in range(6):
        today_logs.append(make_log(TODAY, duration=10.0))
        current = evaluate_weekly_habits(make_profile(), 78.0, history + today_logs, TODAY)
        assert current.who_target_met_minutes == previous.who_target_met_minutes
        assert current.weekly_goal_pct >= previous.weekly_goal_pct
        previous = current


def test_streak_continues_from_yesterday_and_breaks_on_a_gap():
    yesterday_run = [make_log(days_ago(n)) for n in (1, 2, 3, 5)]
    today_run = [make_log(days_ago(n)) for n in (0, 2)]

    assert evaluate_weekly_habits(make_profile(), 78.0, yesterday_run, TODAY).current_streak_days == 3
    assert evaluate_weekly_habits(make_profile(), 78.0, today_run, TODAY).current_streak_days == 1


def test_low_effort_slow_untimed_week_surfaces_weak_pillars():
    logs = [make_log(days_ago(n), "walk_stroll", 10.0, TimingTag.OTHER) for n in (0, 1)]

    report = evaluate_weekly_habits(make_profile(), 78.0, logs, TODAY)
    scores = pillar_scores(report)

    assert scores["effort_quality"] == 0
    assert scores["timing_precision"] == 0
    assert scores["pace_progression"] == round(3.5 / 5.4 * 100)
    assert scores["consistency"] == 40
    assert scores["purpose_match"] == round(100 * (0.7 * 1.0 + 0.3 * 0.5))
    tags = {p.key: p.status_tag for p in report.pillars}
    assert tags["effort_quality"] == "Focus Next"
    assert tags["consistency"] == "Building"


def test_goal_alignment_uses_log_tag_or_catalog_suitability():
    profile = make_profile(primary_goal=PrimaryGoal.CARDIO_STAMINA)
    mistagged_but_suitable = make_log(days_ago(0), "walk_power", 12.0, goal=PrimaryGoal.DAILY_HABIT)
    tagged_but_unlisted = make_log(days_ago(1), "walk_stroll", 10.0, goal=PrimaryGoal.CARDIO_STAMINA)
    neither = make_log(days_ago(2), "walk_stroll", 10.0, goal=PrimaryGoal.DAILY_HABIT)

    report = evaluate_weekly_habits(profile, 78.0, [mistagged_but_suitable, tagged_but_unlisted, neither], TODAY)

    assert pillar_scores(report)["purpose_match"] == round(100 * (0.7 * 2 / 3 + 0.3 * 0.5))


def test_walking_pace_is_duration_weighted_and_capped():
    profile = make_profile(age=70)
    fast = make_log(days_ago(0), "walk_power", 30.0, speed=6.4)
    slow = make_log(days_ago(1), "walk_stroll", 10.0, speed=3.5)

    report = evaluate_weekly_habits(profile, 78.0, [fast, slow], TODAY)
    assert pillar_scores(report)["pace_progression"] == 100

    slow_only = evaluate_weekly_habits(profile, 78.0, [slow], TODAY)
    assert pillar_scores(slow_only)["pace_progression"] == round(3.5 / 4.5 * 100)

    no_walks = evaluate_weekly_habits(
        profile, 78.0, [make_log(days_ago(0), "air_squats", 5.0, TimingTag.DESK_BREAK)], TODAY
    )
    assert pillar_scores(no_walks)["pace_progression"] == 0


@pytest.mark.parametrize(
    ("score", "tag"),
    [(100, "Great"), (80, "Great"), (79, "Strong"), (65, "Strong"), (64, "Building"), (40, "Building"), (39, "Focus Next"), (0, "Focus Next")],
)
def test_pillar_status_tag_boundaries(score, tag):
    assert pillar_status_tag(score) == tag


def test_next_win_for_a_new_user_is_a_brisk_post_lunch_walk_with_kcal_and_ring_lift():
    report = evaluate_weekly_habits(make_profile(), 78.0, [], TODAY)

    assert report.simplest_next_win == (
        "Take one 10-min brisk walk (5.4 km/h) 15 min after lunch — "
        "adds ~56 kcal and lifts your weekly ring from 0% to 9%."
    )


def test_next_win_uses_age_adjusted_speed_and_current_time_of_day():
    older = make_profile(age=68)

    midday = evaluate_weekly_habits(older, 78.0, [], TODAY, current_hhmm="14:00").simplest_next_win
    morning = evaluate_weekly_habits(older, 78.0, [], TODAY, current_hhmm="09:00").simplest_next_win
    too_late = evaluate_weekly_habits(older, 78.0, [], TODAY, current_hhmm="21:30").simplest_next_win

    assert "(4.5 km/h)" in midday and "15 min after dinner" in midday
    assert "15 min after lunch" in morning
    assert "tomorrow, 15 min after breakfast" in too_late


def test_next_win_targets_the_weakest_pillar():
    walks_only_slow = [make_log(days_ago(n), "walk_stroll", 10.0, TimingTag.POST_DINNER) for n in range(5)]
    effort_gap = evaluate_weekly_habits(make_profile(), 78.0, walks_only_slow, TODAY).simplest_next_win
    assert "3-min stair climb snack at your afternoon desk break" in effort_gap

    older_effort_gap = evaluate_weekly_habits(make_profile(age=68), 78.0, walks_only_slow, TODAY).simplest_next_win
    assert "4-min wall sit & calf raises at your afternoon desk break" in older_effort_gap


def test_next_win_keeps_the_ring_full_once_the_weekly_goal_is_reached():
    logs = [make_log(days_ago(n), duration=60.0) for n in range(7)]

    win = evaluate_weekly_habits(make_profile(), 78.0, logs, TODAY).simplest_next_win

    assert "keeps your weekly ring full" in win
    for acronym in RAW_ACRONYMS:
        assert acronym not in win


def test_next_win_is_deterministic_and_acronym_free_across_scenarios():
    scenarios = [
        [],
        [make_log(days_ago(0), "stair_snack", 3.0, TimingTag.DESK_BREAK)],
        [make_log(days_ago(n), "walk_stroll", 10.0, TimingTag.OTHER) for n in range(3)],
    ]
    for logs in scenarios:
        first = evaluate_weekly_habits(make_profile(), 78.0, logs, TODAY, current_hhmm="10:00")
        second = evaluate_weekly_habits(make_profile(), 78.0, list(logs), TODAY, current_hhmm="10:00")
        assert first == second
        assert first.simplest_next_win
        for acronym in RAW_ACRONYMS:
            assert acronym not in first.simplest_next_win


def test_invalid_current_time_raises_value_error():
    with pytest.raises(ValueError):
        evaluate_weekly_habits(make_profile(), 78.0, [], TODAY, current_hhmm="25:99")
