"""End-to-end tests for the guidance, exercise and weight REST APIs (Spec section 6).

Time-sensitive tests use the ``clock`` fixture, which pins the app's ``get_now`` dependency to
``FROZEN_NOW`` so "today", default timestamps and day windows never depend on the wall clock.
"""

import uuid
from datetime import UTC, date, datetime, timedelta, timezone

import pytest
from app.domain.met_engine import EXERCISE_CATALOG, calculate_session_metrics, walking_met
from app.domain.types import ExerciseCategory, PrimaryGoal, TimingTag
from app.domain.weight_predictor import DISCLAIMER, compute_simulation_extra_kcal
from conftest import register_and_auth

FROZEN_NOW = datetime(2026, 12, 9, 10, 0, tzinfo=UTC)
TODAY = FROZEN_NOW.date()

PROFILE = {
    "display_name": "Rohan",
    "age": 36,
    "sex": "male",
    "height_cm": 172.0,
    "starting_weight_kg": 78.0,
    "target_weight_kg": 72.0,
    "primary_goal": "weight_loss",
    "lifestyle_level": "lightly_active",
}

PROFILE_REQUIRED_MESSAGE = "Complete your profile to personalize your plan."
LOG_URL = "/api/v1/exercises/logs"
WEIGHTS_URL = "/api/v1/weights"
BRISK_LOG = {
    "exercise_slug": "walk_brisk",
    "duration_min": 10,
    "timing_tag": "post_lunch",
    "external_event_id": "evt-1",
}


@pytest.fixture
def clock(client):
    from app.api.v1.deps import get_now

    client.app.dependency_overrides[get_now] = lambda: FROZEN_NOW
    yield FROZEN_NOW
    client.app.dependency_overrides.pop(get_now, None)


def assert_error(response, status: int, code: str) -> dict:
    assert response.status_code == status, response.text
    error = response.json()["error"]
    assert error["code"] == code
    assert isinstance(error["message"], str) and error["message"]
    assert isinstance(error["details"], list)
    return error


def onboard(client, headers, **overrides):
    response = client.put("/api/v1/profile", json={**PROFILE, **overrides}, headers=headers)
    assert response.status_code == 200, response.text
    return response.json()


def post_log(client, headers, expected_status=201, **fields):
    response = client.post(LOG_URL, json={**BRISK_LOG, **fields}, headers=headers)
    assert response.status_code == expected_status, response.text
    return response.json()


def post_weight(client, headers, recorded_date: date, weight_kg: float, **fields):
    response = client.post(
        WEIGHTS_URL,
        json={"recorded_date": recorded_date.isoformat(), "weight_kg": weight_kg, **fields},
        headers=headers,
    )
    assert response.status_code == 201, response.text
    return response.json()


def guidance(client, headers, current_time: str | None = None):
    params = {"current_time": current_time} if current_time else None
    response = client.get("/api/v1/guidance/today", params=params, headers=headers)
    assert response.status_code == 200, response.text
    return response.json()


def window(body: dict, window_id: str) -> dict:
    return next(item for item in body["daily_windows"] if item["id"] == window_id)


def pillar(body: dict, key: str) -> dict:
    return next(item for item in body["pillars"] if item["key"] == key)


def parse_dt(value: str) -> datetime:
    return datetime.fromisoformat(value)


# --- auth & profile guard -----------------------------------------------------

PROTECTED_REQUESTS = [
    ("get", "/api/v1/guidance/today", None),
    ("post", "/api/v1/exercises/recommend", {"available_minutes": 10, "timing_tag": "post_lunch"}),
    ("get", LOG_URL, None),
    ("post", LOG_URL, BRISK_LOG),
    ("delete", f"{LOG_URL}/{uuid.uuid4()}", None),
    ("get", WEIGHTS_URL, None),
    ("post", WEIGHTS_URL, {"recorded_date": "2026-12-09", "weight_kg": 78.0}),
    ("delete", f"{WEIGHTS_URL}/{uuid.uuid4()}", None),
    ("get", f"{WEIGHTS_URL}/forecast", None),
    ("post", f"{WEIGHTS_URL}/simulate", {}),
]


@pytest.mark.parametrize(("method", "path", "body"), PROTECTED_REQUESTS)
def test_protected_routes_require_a_bearer_token(client, method, path, body):
    kwargs = {"json": body} if body is not None else {}
    assert_error(getattr(client, method)(path, **kwargs), 401, "NOT_AUTHENTICATED")


@pytest.mark.parametrize(
    ("method", "path", "body"),
    [
        ("get", "/api/v1/guidance/today", None),
        ("post", "/api/v1/exercises/recommend", {"available_minutes": 10, "timing_tag": "post_lunch"}),
        ("post", LOG_URL, BRISK_LOG),
        ("get", f"{WEIGHTS_URL}/forecast", None),
        ("post", f"{WEIGHTS_URL}/simulate", {}),
    ],
)
def test_profile_dependent_routes_return_profile_required_before_onboarding(client, auth_headers, method, path, body):
    kwargs = {"json": body} if body is not None else {}
    error = assert_error(getattr(client, method)(path, headers=auth_headers, **kwargs), 409, "PROFILE_REQUIRED")
    assert error["message"] == PROFILE_REQUIRED_MESSAGE


def test_logs_and_weigh_ins_do_not_need_a_profile(client, auth_headers):
    assert client.get(LOG_URL, headers=auth_headers).json() == {"logs": []}
    assert client.get(WEIGHTS_URL, headers=auth_headers).json() == {"logs": [], "current_trend_weight_kg": None}
    response = client.post(
        WEIGHTS_URL, json={"recorded_date": TODAY.isoformat(), "weight_kg": 80.0}, headers=auth_headers
    )
    assert response.status_code == 201


# --- catalog --------------------------------------------------------------------


def test_catalog_is_public_and_lists_all_ten_moves(client):
    response = client.get("/api/v1/exercises/catalog")
    assert response.status_code == 200
    items = response.json()["items"]
    assert [item["slug"] for item in items] == [item.slug for item in EXERCISE_CATALOG]
    assert len(items) == 10
    brisk = next(item for item in items if item["slug"] == "walk_brisk")
    assert brisk == {
        "slug": "walk_brisk",
        "name": "Brisk Walk",
        "category": "walk",
        "default_min": 10,
        "base_met": 4.3,
        "speed_driven": True,
        "default_speed_kmh": 5.4,
        "best_timing_windows": ["post_lunch", "post_dinner", "fasted"],
        "talk_test_cue": "Can speak sentences, can't sing",
        "low_impact": True,
        "purpose_tags": ["weight_loss", "post_meal_balance", "cardio_stamina"],
    }
    stairs = next(item for item in items if item["slug"] == "stair_snack")
    assert stairs["default_speed_kmh"] is None and stairs["low_impact"] is False


# --- guidance -------------------------------------------------------------------


def test_guidance_today_cold_start_payload(client, auth_headers):
    onboard(client, auth_headers)
    body = guidance(client, auth_headers)
    assert set(body) == {"profile_summary", "daily_windows", "pace_ladder", "weekly_summary", "science_breakdown"}

    assert body["profile_summary"] == {
        "display_name": "Rohan",
        "age": 36,
        "current_weight_kg": 78.0,
        "target_weight_kg": 72.0,
        "primary_goal": "weight_loss",
        "age_target_brisk_kmh": 5.4,
    }

    windows = body["daily_windows"]
    assert [w["id"] for w in windows] == ["post_breakfast", "post_lunch", "desk_break", "post_dinner"]
    assert [w["status"] for w in windows] == ["next_up", "upcoming", "upcoming", "upcoming"]
    assert [w["featured"] for w in windows] == [False, True, False, False]
    assert [w["scheduled_time"] for w in windows] == ["08:45", "13:45", "16:30", "20:15"]
    assert set(windows[1]) == {
        "id", "timing_tag", "window_label", "scheduled_time", "featured", "exercise_slug", "exercise_name",
        "duration_min", "logged_duration_min", "remaining_duration_min", "target_speed_kmh",
        "estimated_kcal", "logged_kcal", "talk_test_cue", "why_it_helps", "status",
    }
    lunch = window(body, "post_lunch")
    assert (lunch["timing_tag"], lunch["exercise_slug"], lunch["duration_min"]) == ("post_lunch", "walk_brisk", 10)
    assert (lunch["logged_duration_min"], lunch["remaining_duration_min"], lunch["logged_kcal"]) == (0.0, 10.0, 0.0)
    assert lunch["target_speed_kmh"] == 5.4
    assert lunch["estimated_kcal"] == 55.9
    assert window(body, "post_breakfast")["estimated_kcal"] == 42.9
    assert window(body, "desk_break")["estimated_kcal"] == 31.2
    assert window(body, "desk_break")["target_speed_kmh"] is None
    assert window(body, "post_dinner")["estimated_kcal"] == pytest.approx(48.7, abs=0.05)

    ladder = body["pace_ladder"]
    assert [rung["slug"] for rung in ladder] == [
        "walk_stroll", "walk_steady", "walk_brisk", "walk_power", "stair_snack", "air_squats",
    ]
    assert [rung["featured"] for rung in ladder] == [False, False, True, False, False, False]
    brisk = ladder[2]
    assert set(brisk) == {
        "slug", "name", "category", "speed_kmh", "cadence_spm", "default_min", "met", "kcal_per_10_min",
        "kcal_default_session", "minutes_per_100_kcal", "talk_test_cue", "featured", "best_time_tip",
    }
    assert (brisk["speed_kmh"], brisk["cadence_spm"], brisk["met"]) == (5.4, 116, 4.3)
    assert (brisk["kcal_per_10_min"], brisk["kcal_default_session"], brisk["minutes_per_100_kcal"]) == (
        55.9,
        55.9,
        17.9,
    )

    weekly = body["weekly_summary"]
    assert set(weekly) == {
        "weekly_goal_pct", "active_days_last_7", "current_streak_days", "sustainability_tier", "pillars",
        "simplest_next_win",
    }
    assert (weekly["weekly_goal_pct"], weekly["active_days_last_7"], weekly["current_streak_days"]) == (0, 0, 0)
    assert weekly["sustainability_tier"] == "starter"
    assert [p["key"] for p in weekly["pillars"]] == [
        "purpose_match", "effort_quality", "timing_precision", "pace_progression", "consistency",
    ]
    assert [p["plain_label"] for p in weekly["pillars"]] == [
        "Goal & Move Variety", "Effort Level", "Right Timing", "Walking Pace", "Habit Consistency",
    ]
    assert all(set(p) == {"key", "plain_label", "score", "status_tag"} for p in weekly["pillars"])
    assert all(p["score"] == 0 and p["status_tag"] == "Focus Next" for p in weekly["pillars"])
    assert isinstance(weekly["simplest_next_win"], str) and "kcal" in weekly["simplest_next_win"]

    science = body["science_breakdown"]
    assert set(science) == {
        "weekly_met_minutes", "who_target_met_minutes", "who_optimal_min", "who_optimal_max", "pillars",
    }
    assert (science["weekly_met_minutes"], science["who_target_met_minutes"]) == (0.0, 500)
    assert (science["who_optimal_min"], science["who_optimal_max"]) == (500, 1000)
    assert science["pillars"][0] == {
        "key": "purpose_match",
        "plain_label": "Goal & Move Variety",
        "pitss_label": "Purpose",
        "fitt_label": "Type",
        "score": 0,
        "status_tag": "Focus Next",
    }
    pitss_labels = [p["pitss_label"] for p in science["pillars"]]
    assert pitss_labels == ["Purpose", "Intensity", "Timing", "Speed", "Sustainability"]


def test_guidance_uses_age_adjusted_pace_and_custom_meal_times(client, auth_headers):
    onboard(client, auth_headers, age=68, breakfast_time="07:00", lunch_time="12:00", dinner_time="23:50")
    body = guidance(client, auth_headers)
    assert body["profile_summary"]["age_target_brisk_kmh"] == 4.5
    assert window(body, "post_lunch")["target_speed_kmh"] == 4.5
    assert window(body, "desk_break")["exercise_slug"] == "soleus_calf"
    assert [w["scheduled_time"] for w in body["daily_windows"]] == ["07:15", "12:15", "15:00", "00:05"]


def test_guidance_uses_latest_logged_weight_over_starting_weight(client, auth_headers, clock):
    onboard(client, auth_headers)
    post_weight(client, auth_headers, TODAY - timedelta(days=3), 77.0)
    post_weight(client, auth_headers, TODAY - timedelta(days=1), 75.0)
    body = guidance(client, auth_headers)
    assert body["profile_summary"]["current_weight_kg"] == 75.0
    _, expected_kcal, _ = calculate_session_metrics(walking_met(5.4), 75.0, 10)
    assert window(body, "post_lunch")["estimated_kcal"] == expected_kcal
    assert body["pace_ladder"][2]["kcal_per_10_min"] == expected_kcal


def test_guidance_current_time_steers_next_up(client, auth_headers):
    onboard(client, auth_headers)
    afternoon = guidance(client, auth_headers, current_time="14:00")
    assert [w["status"] for w in afternoon["daily_windows"]] == ["upcoming", "next_up", "upcoming", "upcoming"]
    late = guidance(client, auth_headers, current_time="18:00")
    assert [w["status"] for w in late["daily_windows"]] == ["upcoming", "upcoming", "upcoming", "next_up"]


@pytest.mark.parametrize("bad_time", ["25:00", "9:00", "12:60", "noon", "12:5", "24:00"])
def test_guidance_rejects_malformed_current_time(client, auth_headers, bad_time):
    onboard(client, auth_headers)
    response = client.get("/api/v1/guidance/today", params={"current_time": bad_time}, headers=auth_headers)
    error = assert_error(response, 422, "VALIDATION_ERROR")
    assert error["details"][0]["loc"] == ["query", "current_time"]


# --- recommend --------------------------------------------------------------------


def test_recommend_returns_three_ranked_moves(client, auth_headers):
    onboard(client, auth_headers)
    response = client.post(
        "/api/v1/exercises/recommend", json={"available_minutes": 10, "timing_tag": "post_lunch"}, headers=auth_headers
    )
    assert response.status_code == 200
    recommendations = response.json()["recommendations"]
    assert len(recommendations) == 3
    assert set(recommendations[0]) == {
        "slug", "name", "category", "duration_min", "target_speed_kmh", "met", "estimated_kcal", "talk_test_cue",
        "why_this_works", "score",
    }
    scores = [item["score"] for item in recommendations]
    assert scores == sorted(scores, reverse=True)
    assert all(item["why_this_works"] and item["duration_min"] <= 10 for item in recommendations)
    # A weight-loss user right after lunch is steered to the brisk walk.
    assert recommendations[0]["slug"] == "walk_brisk"
    assert recommendations[0]["target_speed_kmh"] == 5.4
    assert recommendations[0]["estimated_kcal"] == 55.9


def test_recommend_honors_minutes_and_low_impact_filter(client, auth_headers):
    onboard(client, auth_headers, primary_goal="cardio_stamina")
    url = "/api/v1/exercises/recommend"
    tight = client.post(url, json={"available_minutes": 2, "timing_tag": "desk_break"}, headers=auth_headers)
    assert [item["duration_min"] for item in tight.json()["recommendations"]] == [2, 2, 2]
    open_slot = client.post(url, json={"available_minutes": 5, "timing_tag": "desk_break"}, headers=auth_headers)
    assert "stair_snack" in {item["slug"] for item in open_slot.json()["recommendations"]}
    gentle = client.post(
        url,
        json={"available_minutes": 5, "timing_tag": "desk_break", "low_impact_only": True},
        headers=auth_headers,
    )
    assert len(gentle.json()["recommendations"]) == 3
    assert "stair_snack" not in {item["slug"] for item in gentle.json()["recommendations"]}


@pytest.mark.parametrize(
    "body",
    [
        {"available_minutes": 1, "timing_tag": "post_lunch"},
        {"available_minutes": 31, "timing_tag": "post_lunch"},
        {"available_minutes": 10, "timing_tag": "teatime"},
        {"timing_tag": "post_lunch"},
        {"available_minutes": 10},
    ],
)
def test_recommend_rejects_invalid_requests(client, auth_headers, body):
    onboard(client, auth_headers)
    assert_error(client.post("/api/v1/exercises/recommend", json=body, headers=auth_headers), 422, "VALIDATION_ERROR")


# --- exercise logs -----------------------------------------------------------------


def test_full_journey_onboard_guidance_recommend_log_replay_and_updated_guidance(client, auth_headers, clock):
    onboard(client, auth_headers)

    before = guidance(client, auth_headers)
    assert len(before["daily_windows"]) == 4
    assert before["weekly_summary"]["weekly_goal_pct"] == 0
    assert window(before, "post_lunch")["status"] == "upcoming"

    recommend = client.post(
        "/api/v1/exercises/recommend", json={"available_minutes": 10, "timing_tag": "post_lunch"}, headers=auth_headers
    )
    assert len(recommend.json()["recommendations"]) == 3

    created = client.post(LOG_URL, json=BRISK_LOG, headers=auth_headers)
    assert created.status_code == 201
    log = created.json()
    assert log["estimated_kcal"] == 55.9
    assert (log["exercise_name"], log["category"], log["speed_kmh"], log["incline_pct"]) == (
        "Brisk Walk",
        "walk",
        5.4,
        0.0,
    )
    assert (log["computed_met"], log["met_minutes"], log["timing_tag"]) == (4.3, 43.0, "post_lunch")
    assert (log["purpose_tag"], log["source"], log["external_event_id"]) == ("weight_loss", "manual_web", "evt-1")
    assert "user_id" not in log

    replay = client.post(LOG_URL, json=BRISK_LOG, headers=auth_headers)
    assert replay.status_code == 200
    assert replay.json() == log
    assert len(client.get(LOG_URL, headers=auth_headers).json()["logs"]) == 1

    after = guidance(client, auth_headers)
    assert window(after, "post_lunch")["status"] == "done"
    assert window(after, "post_breakfast")["status"] == "next_up"
    weekly = after["weekly_summary"]
    assert weekly["weekly_goal_pct"] > 0
    assert (weekly["active_days_last_7"], weekly["current_streak_days"]) == (1, 1)
    assert pillar(weekly, "consistency")["score"] == 20
    assert pillar(weekly, "timing_precision")["score"] == 100
    assert after["science_breakdown"]["weekly_met_minutes"] == 43.0
    assert after["science_breakdown"]["who_target_met_minutes"] == 500


def test_log_defaults_timestamps_and_purpose(client, auth_headers, clock):
    onboard(client, auth_headers)
    log = post_log(client, auth_headers, external_event_id=None)
    assert parse_dt(log["ended_at"]) == FROZEN_NOW
    assert parse_dt(log["started_at"]) == FROZEN_NOW - timedelta(minutes=10)
    assert parse_dt(log["created_at"]).tzinfo is not None
    assert log["external_event_id"] is None and log["cadence_spm"] is None

    started = datetime(2026, 12, 8, 13, 45, tzinfo=UTC)
    only_start = post_log(client, auth_headers, started_at=started.isoformat(), external_event_id="only-start")
    assert parse_dt(only_start["started_at"]) == started
    assert parse_dt(only_start["ended_at"]) == started + timedelta(minutes=10)

    ended = datetime(2026, 12, 7, 14, 0, tzinfo=UTC)
    only_end = post_log(client, auth_headers, ended_at=ended.isoformat(), external_event_id="only-end")
    assert parse_dt(only_end["ended_at"]) == ended
    assert parse_dt(only_end["started_at"]) == ended - timedelta(minutes=10)

    explicit = post_log(
        client,
        auth_headers,
        started_at="2026-12-06T08:00:00+05:30",
        ended_at="2026-12-06T08:12:00+05:30",
        purpose_tag="cardio_stamina",
        source="android_auto",
        cadence_spm=118,
        external_event_id="phone-1",
    )
    assert parse_dt(explicit["started_at"]) == datetime(2026, 12, 6, 2, 30, tzinfo=UTC)
    assert parse_dt(explicit["ended_at"]) == datetime(2026, 12, 6, 2, 42, tzinfo=UTC)
    assert (explicit["purpose_tag"], explicit["source"], explicit["cadence_spm"]) == (
        "cardio_stamina",
        "android_auto",
        118,
    )

    naive = post_log(client, auth_headers, started_at="2026-12-05T08:00:00", external_event_id="naive")
    assert parse_dt(naive["started_at"]) == datetime(2026, 12, 5, 8, 0, tzinfo=UTC)


def test_log_rejects_end_before_start(client, auth_headers, clock):
    onboard(client, auth_headers)
    response = client.post(
        LOG_URL,
        json={**BRISK_LOG, "started_at": "2026-12-08T13:00:00Z", "ended_at": "2026-12-08T12:00:00Z"},
        headers=auth_headers,
    )
    assert_error(response, 422, "VALIDATION_ERROR")
    mixed = client.post(
        LOG_URL,
        json={**BRISK_LOG, "started_at": "2026-12-08T13:00:00", "ended_at": "2026-12-08T12:00:00Z"},
        headers=auth_headers,
    )
    assert_error(mixed, 422, "VALIDATION_ERROR")


@pytest.mark.parametrize(
    "overrides",
    [
        {"duration_min": 0},
        {"duration_min": 0.05},
        {"duration_min": 301},
        {"speed_kmh": 15.0},
        {"speed_kmh": 0.5},
        {"incline_pct": -1},
        {"incline_pct": 25.5},
        {"category": "swimming"},
        {"timing_tag": "teatime"},
        {"purpose_tag": "fame"},
        {"exercise_slug": ""},
        {"cadence_spm": 0},
        {"external_event_id": ""},
        {"external_event_id": "x" * 129},
    ],
)
def test_log_rejects_out_of_range_values(client, auth_headers, overrides):
    onboard(client, auth_headers)
    response = client.post(LOG_URL, json={**BRISK_LOG, **overrides}, headers=auth_headers)
    assert_error(response, 422, "VALIDATION_ERROR")
    assert client.get(LOG_URL, headers=auth_headers).json() == {"logs": []}


def test_log_requires_slug_and_duration(client, auth_headers):
    onboard(client, auth_headers)
    assert_error(client.post(LOG_URL, json={"duration_min": 10}, headers=auth_headers), 422, "VALIDATION_ERROR")
    missing_duration = client.post(LOG_URL, json={"exercise_slug": "walk_brisk"}, headers=auth_headers)
    assert_error(missing_duration, 422, "VALIDATION_ERROR")


def test_partial_and_sub_minute_walks_track_actual_time_until_target_met(client, auth_headers, clock):
    onboard(client, auth_headers)

    # Stopping a 10-min post-lunch walk after 30 seconds (0.5 min) logs 0.5 min, NOT 10 min or done.
    short = post_log(client, auth_headers, duration_min=0.5, timing_tag="post_lunch", external_event_id="short-1")
    assert short["duration_min"] == 0.5
    assert short["estimated_kcal"] == 2.8

    mid = guidance(client, auth_headers)
    lunch = window(mid, "post_lunch")
    assert lunch["status"] != "done"
    assert lunch["logged_duration_min"] == 0.5
    assert lunch["remaining_duration_min"] == 9.5
    assert lunch["logged_kcal"] == 2.8

    # Walking 3.5 more minutes updates cumulative actual time to 4.0 min (6.0 left).
    second = post_log(client, auth_headers, duration_min=3.5, timing_tag="post_lunch", external_event_id="short-2")
    assert second["duration_min"] == 3.5
    lunch_mid = window(guidance(client, auth_headers), "post_lunch")
    assert lunch_mid["status"] != "done"
    assert lunch_mid["logged_duration_min"] == 4.0
    assert lunch_mid["remaining_duration_min"] == 6.0
    assert lunch_mid["logged_kcal"] == round(short["estimated_kcal"] + second["estimated_kcal"], 1)

    # Finishing the remaining 6.0 minutes completes the window.
    post_log(client, auth_headers, duration_min=6.0, timing_tag="post_lunch", external_event_id="short-3")
    lunch_done = window(guidance(client, auth_headers), "post_lunch")
    assert lunch_done["status"] == "done"
    assert lunch_done["logged_duration_min"] == 10.0
    assert lunch_done["remaining_duration_min"] == 0.0
    assert lunch_done["logged_kcal"] == 55.9


def test_log_accepts_inclusive_bounds(client, auth_headers):
    onboard(client, auth_headers)
    shortest = post_log(client, auth_headers, duration_min=1, speed_kmh=1.0, incline_pct=0, external_event_id=None)
    assert shortest["duration_min"] == 1.0
    longest = post_log(client, auth_headers, duration_min=300, speed_kmh=12.0, incline_pct=25, external_event_id=None)
    assert (longest["duration_min"], longest["speed_kmh"], longest["incline_pct"]) == (300.0, 12.0, 25.0)


def test_custom_slug_without_speed_succeeds_with_defaults(client, auth_headers):
    onboard(client, auth_headers)
    log = post_log(client, auth_headers, exercise_slug="custom", external_event_id=None)
    assert (log["exercise_slug"], log["exercise_name"], log["category"]) == ("custom", "Custom Move", "micro_burst")
    assert log["speed_kmh"] is None
    assert log["computed_met"] == 4.5
    _, expected_kcal, _ = calculate_session_metrics(4.5, 78.0, 10)
    assert log["estimated_kcal"] == expected_kcal


def test_custom_and_unknown_slugs_use_their_own_name_category_and_speed(client, auth_headers):
    onboard(client, auth_headers)
    hike = post_log(
        client,
        auth_headers,
        exercise_slug="custom",
        exercise_name="Park Loop",
        category="walk",
        speed_kmh=4.5,
        external_event_id=None,
    )
    assert (hike["exercise_name"], hike["category"], hike["speed_kmh"], hike["computed_met"]) == (
        "Park Loop",
        "walk",
        4.5,
        3.3,
    )
    yoga = post_log(
        client,
        auth_headers,
        exercise_slug="morning_yoga",
        exercise_name="Morning Yoga",
        category="mobility",
        speed_kmh=6.0,
        external_event_id=None,
    )
    assert (yoga["category"], yoga["speed_kmh"], yoga["computed_met"]) == ("mobility", None, 2.3)


def test_catalog_slug_resolves_defaults_and_rejects_a_conflicting_category(client, auth_headers):
    onboard(client, auth_headers)
    calf = post_log(client, auth_headers, exercise_slug="soleus_calf", duration_min=4, external_event_id=None)
    assert (calf["exercise_name"], calf["category"]) == ("Wall Sit & Calf Raises", "micro_burst")
    assert (calf["speed_kmh"], calf["computed_met"]) == (None, 3.5)

    steady = post_log(
        client,
        auth_headers,
        exercise_slug="walk_steady",
        category="walk",
        exercise_name="Evening Amble",
        speed_kmh=5.4,
        incline_pct=5,
        external_event_id=None,
    )
    assert steady["exercise_name"] == "Evening Amble"
    assert (steady["speed_kmh"], steady["incline_pct"]) == (5.4, 5.0)
    assert steady["computed_met"] == walking_met(5.4, 5.0)

    conflicting = client.post(LOG_URL, json={**BRISK_LOG, "category": "mobility"}, headers=auth_headers)
    assert_error(conflicting, 422, "VALIDATION_ERROR")


def test_log_kcal_uses_latest_logged_weight(client, auth_headers, clock):
    onboard(client, auth_headers)
    assert post_log(client, auth_headers, external_event_id=None)["estimated_kcal"] == 55.9
    post_weight(client, auth_headers, TODAY, 70.0)
    _, expected_kcal, _ = calculate_session_metrics(4.3, 70.0, 10)
    assert post_log(client, auth_headers, external_event_id=None)["estimated_kcal"] == expected_kcal


def test_exercise_logs_list_is_chronological_and_windowed(client, auth_headers, clock):
    onboard(client, auth_headers)
    ages = {
        "recent": timedelta(hours=1),
        "week": timedelta(days=6),
        "edge": timedelta(days=7),
        "month": timedelta(days=20),
        "old": timedelta(days=40),
    }
    for label, age in ages.items():
        post_log(client, auth_headers, started_at=(FROZEN_NOW - age).isoformat(), external_event_id=label)

    def ids(**params):
        response = client.get(LOG_URL, params=params, headers=auth_headers)
        assert response.status_code == 200
        return [item["external_event_id"] for item in response.json()["logs"]]

    assert ids() == ["month", "edge", "week", "recent"]
    assert ids(days=7) == ["week", "recent"]
    assert ids(days=8) == ["edge", "week", "recent"]
    assert ids(days=1) == ["recent"]
    assert ids(days=365) == ["old", "month", "edge", "week", "recent"]


@pytest.mark.parametrize("days", [0, 366, -3])
def test_exercise_logs_list_rejects_out_of_range_days(client, auth_headers, days):
    assert_error(client.get(LOG_URL, params={"days": days}, headers=auth_headers), 422, "VALIDATION_ERROR")


def test_idempotent_replay_returns_the_original_and_is_scoped_per_user(client, auth_headers):
    onboard(client, auth_headers)
    other = register_and_auth(client, "other@example.com")
    onboard(client, other, display_name="Meera")

    first = post_log(client, auth_headers, external_event_id="evt-x")
    replay = post_log(client, auth_headers, expected_status=200, external_event_id="evt-x", duration_min=45)
    assert replay == first
    assert replay["duration_min"] == 10.0
    assert len(client.get(LOG_URL, headers=auth_headers).json()["logs"]) == 1

    theirs = post_log(client, other, external_event_id="evt-x")
    assert theirs["id"] != first["id"]


def test_logs_without_an_event_id_are_never_deduplicated(client, auth_headers):
    onboard(client, auth_headers)
    first = post_log(client, auth_headers, external_event_id=None)
    second = post_log(client, auth_headers, external_event_id=None)
    assert first["id"] != second["id"]


def test_delete_exercise_log_and_guidance_reverts(client, auth_headers, clock):
    onboard(client, auth_headers)
    log = post_log(client, auth_headers)
    assert window(guidance(client, auth_headers), "post_lunch")["status"] == "done"

    assert client.delete(f"{LOG_URL}/{log['id']}", headers=auth_headers).status_code == 204
    assert client.get(LOG_URL, headers=auth_headers).json() == {"logs": []}
    reverted = guidance(client, auth_headers)
    assert window(reverted, "post_lunch")["status"] != "done"
    assert reverted["weekly_summary"]["weekly_goal_pct"] == 0

    assert_error(client.delete(f"{LOG_URL}/{log['id']}", headers=auth_headers), 404, "LOG_NOT_FOUND")
    assert_error(client.delete(f"{LOG_URL}/{uuid.uuid4()}", headers=auth_headers), 404, "LOG_NOT_FOUND")


def test_recommendations_use_the_sustainability_tier_from_recent_logs(client, auth_headers, clock):
    onboard(client, auth_headers, primary_goal="daily_habit")
    url = "/api/v1/exercises/recommend"
    request = {"available_minutes": 30, "timing_tag": "other"}
    beginner = client.post(url, json=request, headers=auth_headers).json()["recommendations"]
    for day in range(10):
        started = (FROZEN_NOW - timedelta(days=day)).isoformat()
        post_log(client, auth_headers, started_at=started, external_event_id=f"habit-{day}")
    seasoned = client.post(url, json=request, headers=auth_headers).json()["recommendations"]
    assert [item["score"] for item in seasoned] != [item["score"] for item in beginner]


# --- weights ------------------------------------------------------------------------


def test_weight_journey_upsert_trend_forecast_and_simulate(client, auth_headers, clock):
    onboard(client, auth_headers)

    first = post_weight(client, auth_headers, TODAY - timedelta(days=14), 80.0)
    assert set(first) == {"id", "recorded_date", "weight_kg", "trend_weight_kg", "note", "source", "created_at"}
    assert (first["recorded_date"], first["weight_kg"], first["trend_weight_kg"]) == ("2026-11-25", 80.0, 80.0)
    assert first["source"] == "manual_web" and first["note"] is None

    second = post_weight(client, auth_headers, TODAY - timedelta(days=10), 79.4)
    assert second["trend_weight_kg"] == 79.85
    noisy = post_weight(client, auth_headers, TODAY - timedelta(days=5), 79.5, note="after a big dinner")
    corrected = post_weight(client, auth_headers, TODAY - timedelta(days=5), 78.8, note="re-weighed")
    assert corrected["id"] == noisy["id"]
    assert (corrected["weight_kg"], corrected["note"], corrected["trend_weight_kg"]) == (78.8, "re-weighed", 79.59)
    latest = post_weight(client, auth_headers, TODAY, 78.2)
    assert latest["trend_weight_kg"] == 79.24

    listed = client.get(WEIGHTS_URL, headers=auth_headers).json()
    assert [item["recorded_date"] for item in listed["logs"]] == [
        "2026-11-25",
        "2026-11-29",
        "2026-12-04",
        "2026-12-09",
    ]
    assert [item["weight_kg"] for item in listed["logs"]] == [80.0, 79.4, 78.8, 78.2]
    assert [item["trend_weight_kg"] for item in listed["logs"]] == [80.0, 79.85, 79.59, 79.24]
    assert listed["current_trend_weight_kg"] == 79.24

    forecast = client.get(f"{WEIGHTS_URL}/forecast", headers=auth_headers)
    assert forecast.status_code == 200
    body = forecast.json()
    assert body["model_mode"] == "hybrid_trend"
    assert body["current_trend_weight_kg"] == 79.24
    assert len(body["weekly_points"]) == 13
    assert [point["week"] for point in body["weekly_points"]] == list(range(13))
    assert body["weekly_points"][0]["date"] == TODAY.isoformat()
    point_fields = {"week", "date", "baseline_kg", "projected_kg", "band_low_kg", "band_high_kg"}
    assert set(body["weekly_points"][4]) == point_fields
    assert body["week_4_kg"] == body["weekly_points"][4]["projected_kg"]
    assert body["week_8_kg"] == body["weekly_points"][8]["projected_kg"]
    assert body["week_12_kg"] == body["weekly_points"][12]["projected_kg"]
    assert body["target_weight_kg"] == 72.0
    assert body["extra_daily_kcal"] == 0.0 and body["simulated_extra_kcal_per_day"] == 0.0
    assert body["disclaimer"] == DISCLAIMER
    assert "estimated_goal_date" in body and "safety_note" in body and "recent_exercise_kcal_per_day" in body

    simulated = client.post(
        f"{WEIGHTS_URL}/simulate", json={"daily_walks_count": 2, "daily_snacks_count": 1}, headers=auth_headers
    )
    assert simulated.status_code == 200
    sim = simulated.json()
    assert sim["extra_daily_kcal"] > 0
    assert sim["extra_daily_kcal"] == compute_simulation_extra_kcal(78.2, 2, 10.0, 5.4, 1, "stair_snack")
    assert sim["simulated_extra_kcal_per_day"] == sim["extra_daily_kcal"]
    assert sim["target_weight_kg"] == 72.0
    assert sim["week_12_kg"] < sim["weekly_points"][12]["baseline_kg"]
    assert sim["weekly_points"][12]["baseline_kg"] == body["weekly_points"][12]["baseline_kg"]
    assert len(sim["weekly_points"]) == 13


def test_forecast_without_weigh_ins_is_cold_start_from_the_starting_weight(client, auth_headers, clock):
    onboard(client, auth_headers)
    body = client.get(f"{WEIGHTS_URL}/forecast", headers=auth_headers).json()
    assert body["model_mode"] == "cold_start"
    assert body["current_trend_weight_kg"] == 78.0
    assert len(body["weekly_points"]) == 13
    assert body["weekly_points"][0]["projected_kg"] == 78.0


def test_forecast_reflects_logged_exercise(client, auth_headers, clock):
    onboard(client, auth_headers)
    idle = client.get(f"{WEIGHTS_URL}/forecast", headers=auth_headers).json()
    for day in range(7):
        started = (FROZEN_NOW - timedelta(days=day)).isoformat()
        post_log(client, auth_headers, started_at=started, duration_min=30, external_event_id=f"walk-{day}")
    active = client.get(f"{WEIGHTS_URL}/forecast", headers=auth_headers).json()
    assert active["recent_exercise_kcal_per_day"] > 0
    assert active["week_12_kg"] < idle["week_12_kg"]


def test_simulate_defaults_to_no_extra_activity(client, auth_headers, clock):
    onboard(client, auth_headers)
    body = client.post(f"{WEIGHTS_URL}/simulate", json={}, headers=auth_headers).json()
    assert body["extra_daily_kcal"] == 0.0
    assert body["week_12_kg"] == body["weekly_points"][12]["baseline_kg"]


def test_simulate_more_habits_lowers_the_forecast_further(client, auth_headers, clock):
    onboard(client, auth_headers)

    def week_12(**body):
        return client.post(f"{WEIGHTS_URL}/simulate", json=body, headers=auth_headers).json()["week_12_kg"]

    assert week_12(daily_walks_count=3, walk_duration_min=20) < week_12(daily_walks_count=1) < week_12()
    # An unknown snack slug is treated as a generic micro-burst rather than rejected.
    assert week_12(daily_snacks_count=2, snack_slug="my_burpees") < week_12()


@pytest.mark.parametrize(
    "body",
    [
        {"daily_walks_count": 7},
        {"daily_walks_count": -1},
        {"walk_duration_min": 1.9},
        {"walk_duration_min": 91},
        {"walk_speed_kmh": 1.9},
        {"walk_speed_kmh": 9.1},
        {"daily_snacks_count": 9},
        {"daily_snacks_count": -1},
        {"snack_slug": "x" * 41},
    ],
)
def test_simulate_rejects_out_of_range_inputs(client, auth_headers, body):
    onboard(client, auth_headers)
    assert_error(client.post(f"{WEIGHTS_URL}/simulate", json=body, headers=auth_headers), 422, "VALIDATION_ERROR")


def test_simulate_accepts_inclusive_bounds(client, auth_headers, clock):
    onboard(client, auth_headers)
    body = {
        "daily_walks_count": 6,
        "walk_duration_min": 90,
        "walk_speed_kmh": 9.0,
        "daily_snacks_count": 8,
        "snack_slug": "stair_snack",
    }
    assert client.post(f"{WEIGHTS_URL}/simulate", json=body, headers=auth_headers).status_code == 200


def test_weights_list_slices_the_window_but_keeps_the_full_history_trend(client, auth_headers, clock):
    for days_ago, weight in ((40, 85.0), (20, 83.0), (7, 82.5), (6, 82.0), (0, 81.1)):
        post_weight(client, auth_headers, TODAY - timedelta(days=days_ago), weight)

    def window_of(days: int | None = None) -> dict:
        response = client.get(WEIGHTS_URL, params={"days": days} if days else None, headers=auth_headers)
        assert response.status_code == 200
        return response.json()

    full = window_of()
    assert [item["weight_kg"] for item in full["logs"]] == [85.0, 83.0, 82.5, 82.0, 81.1]
    assert [item["trend_weight_kg"] for item in full["logs"]] == [85.0, 84.5, 84.0, 83.5, 82.9]
    assert full["current_trend_weight_kg"] == 82.9

    month = window_of(30)
    assert [item["weight_kg"] for item in month["logs"]] == [83.0, 82.5, 82.0, 81.1]
    assert [item["trend_weight_kg"] for item in month["logs"]] == [84.5, 84.0, 83.5, 82.9]
    assert month["current_trend_weight_kg"] == 82.9

    week = window_of(7)
    assert [item["weight_kg"] for item in week["logs"]] == [82.0, 81.1]
    assert [item["trend_weight_kg"] for item in week["logs"]] == [83.5, 82.9]
    assert week["current_trend_weight_kg"] == 82.9
    assert [item["weight_kg"] for item in window_of(8)["logs"]] == [82.5, 82.0, 81.1]
    assert [item["weight_kg"] for item in window_of(1)["logs"]] == [81.1]
    assert [item["weight_kg"] for item in window_of(5)["logs"]] == [81.1]


@pytest.mark.parametrize("days", [0, 731, -1])
def test_weights_list_rejects_out_of_range_days(client, auth_headers, days):
    assert_error(client.get(WEIGHTS_URL, params={"days": days}, headers=auth_headers), 422, "VALIDATION_ERROR")


def test_weight_same_day_upsert_keeps_one_row(client, auth_headers, clock):
    first = post_weight(client, auth_headers, TODAY, 80.0, note="morning")
    again = post_weight(client, auth_headers, TODAY, 79.2, source="android_auto")
    assert again["id"] == first["id"]
    assert (again["weight_kg"], again["note"], again["source"]) == (79.2, None, "android_auto")
    assert again["trend_weight_kg"] == 79.2
    assert len(client.get(WEIGHTS_URL, headers=auth_headers).json()["logs"]) == 1


@pytest.mark.parametrize(
    "body",
    [
        {"recorded_date": "2026-12-09", "weight_kg": 24.9},
        {"recorded_date": "2026-12-09", "weight_kg": 300.1},
        {"recorded_date": "2026-12-09", "weight_kg": 80.0, "note": "n" * 201},
        {"recorded_date": "2026-12-09", "weight_kg": 80.0, "source": ""},
        {"recorded_date": "2026-12-09", "weight_kg": 80.0, "source": "s" * 25},
        {"recorded_date": "not-a-date", "weight_kg": 80.0},
        {"weight_kg": 80.0},
        {"recorded_date": "2026-12-09"},
    ],
)
def test_weight_rejects_invalid_input(client, auth_headers, clock, body):
    assert_error(client.post(WEIGHTS_URL, json=body, headers=auth_headers), 422, "VALIDATION_ERROR")
    assert client.get(WEIGHTS_URL, headers=auth_headers).json()["logs"] == []


def test_weight_accepts_inclusive_bounds_and_long_note(client, auth_headers, clock):
    post_weight(client, auth_headers, TODAY - timedelta(days=2), 25.0)
    post_weight(client, auth_headers, TODAY - timedelta(days=1), 300.0)
    assert post_weight(client, auth_headers, TODAY, 80.0, note="n" * 200)["note"] == "n" * 200


def test_weight_dates_allow_one_day_of_timezone_slack_but_not_more(client, auth_headers, clock):
    tomorrow = TODAY + timedelta(days=1)
    assert post_weight(client, auth_headers, tomorrow, 80.0)["recorded_date"] == tomorrow.isoformat()
    response = client.post(
        WEIGHTS_URL,
        json={"recorded_date": (TODAY + timedelta(days=2)).isoformat(), "weight_kg": 80.0},
        headers=auth_headers,
    )
    assert_error(response, 422, "VALIDATION_ERROR")


def test_forecast_counts_a_weigh_in_dated_tomorrow_in_utc(client, auth_headers, clock):
    """A user ahead of UTC weighs in on their local 'today', which is still tomorrow's date in UTC."""
    onboard(client, auth_headers)
    post_weight(client, auth_headers, TODAY + timedelta(days=1), 70.0)
    body = client.get(f"{WEIGHTS_URL}/forecast", headers=auth_headers).json()
    assert body["current_trend_weight_kg"] == 70.0
    assert body["weekly_points"][0]["date"] == (TODAY + timedelta(days=1)).isoformat()


def test_delete_weight_log(client, auth_headers, clock):
    kept = post_weight(client, auth_headers, TODAY - timedelta(days=1), 80.0)
    doomed = post_weight(client, auth_headers, TODAY, 79.0)
    assert client.delete(f"{WEIGHTS_URL}/{doomed['id']}", headers=auth_headers).status_code == 204
    remaining = client.get(WEIGHTS_URL, headers=auth_headers).json()
    assert [item["id"] for item in remaining["logs"]] == [kept["id"]]
    assert remaining["current_trend_weight_kg"] == 80.0
    assert_error(client.delete(f"{WEIGHTS_URL}/{doomed['id']}", headers=auth_headers), 404, "WEIGHT_LOG_NOT_FOUND")
    assert_error(client.delete(f"{WEIGHTS_URL}/{uuid.uuid4()}", headers=auth_headers), 404, "WEIGHT_LOG_NOT_FOUND")


# --- tenant isolation -----------------------------------------------------------------


def test_users_cannot_see_or_delete_each_others_logs_and_weights(client, auth_headers, clock):
    user_a = auth_headers
    user_b = register_and_auth(client, "b@example.com")
    onboard(client, user_a)
    onboard(client, user_b, display_name="Meera", starting_weight_kg=64.0, target_weight_kg=60.0)

    a_log = post_log(client, user_a)
    a_weight = post_weight(client, user_a, TODAY, 77.0)

    assert_error(client.delete(f"{LOG_URL}/{a_log['id']}", headers=user_b), 404, "LOG_NOT_FOUND")
    assert_error(client.delete(f"{WEIGHTS_URL}/{a_weight['id']}", headers=user_b), 404, "WEIGHT_LOG_NOT_FOUND")
    assert client.get(LOG_URL, headers=user_b).json() == {"logs": []}
    assert client.get(WEIGHTS_URL, headers=user_b).json() == {"logs": [], "current_trend_weight_kg": None}

    b_guidance = guidance(client, user_b)
    assert b_guidance["profile_summary"]["display_name"] == "Meera"
    assert b_guidance["profile_summary"]["current_weight_kg"] == 64.0
    assert window(b_guidance, "post_lunch")["status"] != "done"
    assert b_guidance["weekly_summary"]["weekly_goal_pct"] == 0
    b_forecast = client.get(f"{WEIGHTS_URL}/forecast", headers=user_b).json()
    assert b_forecast["current_trend_weight_kg"] == 64.0 and b_forecast["model_mode"] == "cold_start"

    # The failed deletes left user A's data untouched, and A can still delete their own rows.
    assert [item["id"] for item in client.get(LOG_URL, headers=user_a).json()["logs"]] == [a_log["id"]]
    assert [item["id"] for item in client.get(WEIGHTS_URL, headers=user_a).json()["logs"]] == [a_weight["id"]]
    assert window(guidance(client, user_a), "post_lunch")["status"] == "done"
    assert client.delete(f"{LOG_URL}/{a_log['id']}", headers=user_a).status_code == 204
    assert client.delete(f"{WEIGHTS_URL}/{a_weight['id']}", headers=user_a).status_code == 204


def test_same_day_weigh_ins_of_different_users_do_not_collide(client, auth_headers, clock):
    other = register_and_auth(client, "second@example.com")
    mine = post_weight(client, auth_headers, TODAY, 80.0)
    theirs = post_weight(client, other, TODAY, 60.0)
    assert mine["id"] != theirs["id"]
    assert client.get(WEIGHTS_URL, headers=auth_headers).json()["logs"][0]["weight_kg"] == 80.0
    assert client.get(WEIGHTS_URL, headers=other).json()["logs"][0]["weight_kg"] == 60.0


def test_enum_values_round_trip_through_the_api(client, auth_headers):
    onboard(client, auth_headers)
    log = post_log(client, auth_headers, external_event_id=None)
    assert log["category"] == ExerciseCategory.WALK.value
    assert log["timing_tag"] == TimingTag.POST_LUNCH.value
    assert log["purpose_tag"] == PrimaryGoal.WEIGHT_LOSS.value


# --- the user's own calendar day (tz_offset_min) ----------------------------------------


@pytest.fixture
def set_clock(client):
    """Pins the app's clock to any moment; returns the setter."""
    from app.api.v1.deps import get_now

    def pin(moment: datetime) -> None:
        client.app.dependency_overrides[get_now] = lambda: moment

    yield pin
    client.app.dependency_overrides.pop(get_now, None)


def statuses(body: dict) -> dict[str, str]:
    return {item["id"]: item["status"] for item in body["daily_windows"]}


def guidance_at(client, headers, tz_offset_min: int | None = None, **params):
    if tz_offset_min is not None:
        params["tz_offset_min"] = tz_offset_min
    response = client.get("/api/v1/guidance/today", params=params, headers=headers)
    assert response.status_code == 200, response.text
    return response.json()


PACIFIC = -480  # UTC-08:00
SYDNEY_SUMMER = 660  # UTC+11:00


def test_utc_minus_8_keeps_todays_walks_done_after_utc_midnight(client, auth_headers, set_clock):
    """5:00 PM in UTC-8 is already the next day in UTC; the morning and lunch walks must stay done."""
    onboard(client, auth_headers)
    set_clock(datetime(2026, 12, 10, 1, 0, tzinfo=UTC))  # Wed 9 Dec, 17:00 local
    breakfast = post_log(
        client, auth_headers, exercise_slug="walk_steady", timing_tag="post_breakfast",
        started_at="2026-12-09T08:45:00-08:00", external_event_id="pst-breakfast",
    )
    lunch = post_log(client, auth_headers, started_at="2026-12-09T13:45:00-08:00", external_event_id="pst-lunch")

    local = guidance_at(client, auth_headers, PACIFIC)
    assert statuses(local) == {
        "post_breakfast": "done", "post_lunch": "done", "desk_break": "next_up", "post_dinner": "upcoming",
    }
    weekly = local["weekly_summary"]
    assert (weekly["active_days_last_7"], weekly["current_streak_days"]) == (1, 1)
    assert local["science_breakdown"]["weekly_met_minutes"] == breakfast["met_minutes"] + lunch["met_minutes"]
    assert pillar(weekly, "timing_precision")["score"] == 100

    # Without the offset the server's UTC calendar has already rolled over and "loses" both walks.
    utc = guidance_at(client, auth_headers, current_time="17:00")
    assert utc["daily_windows"][0]["status"] != "done" and utc["daily_windows"][1]["status"] != "done"

    # The forecast starts on the user's today and spreads the burn over their one active day.
    forecast = client.get(f"{WEIGHTS_URL}/forecast", params={"tz_offset_min": PACIFIC}, headers=auth_headers).json()
    assert forecast["weekly_points"][0]["date"] == "2026-12-09"
    burn = breakfast["estimated_kcal"] + lunch["estimated_kcal"]
    assert forecast["recent_exercise_kcal_per_day"] == round(burn, 1)
    utc_forecast = client.get(f"{WEIGHTS_URL}/forecast", headers=auth_headers).json()
    assert utc_forecast["weekly_points"][0]["date"] == "2026-12-10"
    assert utc_forecast["recent_exercise_kcal_per_day"] == round(burn / 2, 1)

    simulated = client.post(
        f"{WEIGHTS_URL}/simulate", params={"tz_offset_min": PACIFIC}, json={"daily_walks_count": 1},
        headers=auth_headers,
    ).json()
    assert simulated["weekly_points"][0]["date"] == "2026-12-09"
    assert simulated["recent_exercise_kcal_per_day"] == round(burn, 1)


def test_utc_plus_11_keeps_breakfast_done_all_day_and_never_leaks_yesterdays_dinner(client, auth_headers, set_clock):
    onboard(client, auth_headers)
    # Yesterday's (Wed 9 Dec) dinner walk at 20:15 local is 09:15 UTC on the same UTC date as this morning.
    set_clock(datetime(2026, 12, 9, 21, 0, tzinfo=UTC))  # Thu 10 Dec, 08:00 local
    post_log(
        client, auth_headers, exercise_slug="walk_stroll", duration_min=12, speed_kmh=4.2, timing_tag="post_dinner",
        started_at="2026-12-09T20:15:00+11:00", external_event_id="syd-dinner",
    )

    morning = guidance_at(client, auth_headers, SYDNEY_SUMMER)
    assert statuses(morning) == {
        "post_breakfast": "next_up", "post_lunch": "upcoming", "desk_break": "upcoming", "post_dinner": "upcoming",
    }
    assert (morning["weekly_summary"]["active_days_last_7"], morning["weekly_summary"]["current_streak_days"]) == (1, 1)
    # The UTC calendar would count last night's walk as "today".
    assert statuses(guidance_at(client, auth_headers, current_time="08:00"))["post_dinner"] == "done"

    set_clock(datetime(2026, 12, 9, 22, 0, tzinfo=UTC))  # 09:00 local
    post_log(
        client, auth_headers, exercise_slug="walk_steady", timing_tag="post_breakfast",
        started_at="2026-12-10T08:30:00+11:00", external_event_id="syd-breakfast",
    )
    after_breakfast = guidance_at(client, auth_headers, SYDNEY_SUMMER)
    assert statuses(after_breakfast) == {
        "post_breakfast": "done", "post_lunch": "next_up", "desk_break": "upcoming", "post_dinner": "upcoming",
    }
    assert after_breakfast["weekly_summary"]["current_streak_days"] == 2

    set_clock(datetime(2026, 12, 10, 9, 0, tzinfo=UTC))  # 20:00 local, a new UTC day
    evening = guidance_at(client, auth_headers, SYDNEY_SUMMER)
    assert statuses(evening) == {
        "post_breakfast": "done", "post_lunch": "upcoming", "desk_break": "upcoming", "post_dinner": "next_up",
    }
    assert (evening["weekly_summary"]["active_days_last_7"], evening["weekly_summary"]["current_streak_days"]) == (2, 2)
    # The UTC calendar has rolled over and lost this morning's walk.
    assert statuses(guidance_at(client, auth_headers, current_time="20:00"))["post_breakfast"] != "done"

    # Lists follow the same local calendar.
    week = client.get(LOG_URL, params={"days": 1, "tz_offset_min": SYDNEY_SUMMER}, headers=auth_headers).json()
    assert [log["external_event_id"] for log in week["logs"]] == ["syd-breakfast"]


def test_explicit_current_time_still_wins_over_the_derived_local_clock(client, auth_headers, set_clock):
    onboard(client, auth_headers)
    set_clock(datetime(2026, 12, 10, 1, 0, tzinfo=UTC))  # 17:00 in UTC-8
    body = guidance_at(client, auth_headers, PACIFIC, current_time="09:00")
    assert statuses(body)["post_breakfast"] == "next_up"


def test_weights_list_window_follows_the_local_calendar(client, auth_headers, set_clock):
    set_clock(datetime(2026, 12, 9, 21, 0, tzinfo=UTC))  # Thu 10 Dec, 08:00 in UTC+11
    post_weight(client, auth_headers, date(2026, 12, 3), 80.0)
    post_weight(client, auth_headers, date(2026, 12, 10), 79.0)

    local = client.get(WEIGHTS_URL, params={"days": 7, "tz_offset_min": SYDNEY_SUMMER}, headers=auth_headers).json()
    assert [item["recorded_date"] for item in local["logs"]] == ["2026-12-10"]
    utc = client.get(WEIGHTS_URL, params={"days": 7}, headers=auth_headers).json()
    assert [item["recorded_date"] for item in utc["logs"]] == ["2026-12-03", "2026-12-10"]


def test_recommend_reads_the_habit_stage_from_the_local_calendar(client, auth_headers, set_clock):
    onboard(client, auth_headers, primary_goal="daily_habit")
    set_clock(datetime(2026, 12, 10, 1, 0, tzinfo=UTC))  # Wed 9 Dec, 17:00 in UTC-8
    url = "/api/v1/exercises/recommend"
    request = {"available_minutes": 30, "timing_tag": "other"}
    local_params = {"tz_offset_min": PACIFIC}
    starter = client.post(url, params=local_params, json=request, headers=auth_headers).json()["recommendations"]

    # Five earlier local days plus today: still "starter", because today never counts toward the tier.
    for day in range(6):
        started = datetime(2026, 12, 9 - day, 12, 0, tzinfo=timezone(timedelta(hours=-8)))
        post_log(client, auth_headers, started_at=started.isoformat(), external_event_id=f"local-{day}")

    local = client.post(url, params=local_params, json=request, headers=auth_headers).json()["recommendations"]
    assert local == starter
    # On the UTC calendar today is already the 10th, so the 9th counts as a sixth prior day ("building").
    utc = client.post(url, json=request, headers=auth_headers).json()["recommendations"]
    assert [item["score"] for item in utc] != [item["score"] for item in starter]


@pytest.mark.parametrize(
    ("method", "path", "body"),
    [
        ("get", "/api/v1/guidance/today", None),
        ("post", "/api/v1/exercises/recommend", {"available_minutes": 10, "timing_tag": "post_lunch"}),
        ("get", LOG_URL, None),
        ("get", WEIGHTS_URL, None),
        ("get", f"{WEIGHTS_URL}/forecast", None),
        ("post", f"{WEIGHTS_URL}/simulate", {}),
    ],
)
def test_tz_offset_is_validated_to_real_world_offsets(client, auth_headers, method, path, body):
    onboard(client, auth_headers)
    kwargs = {"json": body} if body is not None else {}
    for bad in (-721, 841, "abc"):
        response = getattr(client, method)(path, params={"tz_offset_min": bad}, headers=auth_headers, **kwargs)
        error = assert_error(response, 422, "VALIDATION_ERROR")
        assert error["details"][0]["loc"] == ["query", "tz_offset_min"]
    for edge in (-720, 0, 330, 840):
        response = getattr(client, method)(path, params={"tz_offset_min": edge}, headers=auth_headers, **kwargs)
        assert response.status_code == 200, response.text


# --- the weekly ring only ever grows when more is logged today --------------------------


def test_logging_the_promised_walk_mid_week_lifts_the_ring_as_promised(client, auth_headers, clock):
    """Reviewer scenario: walks earlier in the week, then the nudged walk today must not shrink the ring."""
    onboard(client, auth_headers)
    for day in range(1, 6):
        post_log(client, auth_headers, started_at=(FROZEN_NOW - timedelta(days=day)).isoformat(),
                 external_event_id=f"week-{day}")
    post_log(
        client, auth_headers, exercise_slug="stair_snack", duration_min=3, timing_tag="desk_break",
        started_at=(FROZEN_NOW - timedelta(days=1)).isoformat(), external_event_id="week-stairs",
    )

    before = guidance(client, auth_headers)["weekly_summary"]
    assert before["weekly_goal_pct"] == 48
    assert "lifts your weekly ring from 48% to 56%" in before["simplest_next_win"]
    assert "10-min brisk walk (5.4 km/h)" in before["simplest_next_win"]

    post_log(client, auth_headers, external_event_id="today-walk")
    after = guidance(client, auth_headers)

    assert after["weekly_summary"]["weekly_goal_pct"] == 56
    assert after["weekly_summary"]["sustainability_tier"] == before["sustainability_tier"] == "starter"
    assert after["science_breakdown"]["who_target_met_minutes"] == 500


def test_recommend_keeps_adults_65_plus_on_joint_safe_moves(client, auth_headers):
    onboard(client, auth_headers, age=72, primary_goal="cardio_stamina")
    for timing in ("desk_break", "fasted", "other"):
        response = client.post(
            "/api/v1/exercises/recommend", json={"available_minutes": 15, "timing_tag": timing}, headers=auth_headers
        )
        recommendations = response.json()["recommendations"]
        assert len(recommendations) == 3
        assert {item["slug"] for item in recommendations}.isdisjoint({"stair_snack", "walk_power"})
        assert all(item["target_speed_kmh"] is None or item["target_speed_kmh"] <= 4.5 for item in recommendations)
