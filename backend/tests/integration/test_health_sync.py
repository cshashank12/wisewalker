"""Integration tests for full Health Connect sync (metrics, hourly ladder, floors, workouts)."""

from datetime import UTC, datetime, timedelta

from conftest import register_and_auth


def test_sync_daily_health_upserts_metrics_and_imports_workouts_idempotently(client):
    alice = register_and_auth(client, "alice@example.com")
    # Create profile so workout import into exercise_logs runs cleanly.
    prof = client.put(
        "/api/v1/profile",
        headers=alice,
        json={
            "display_name": "Alice",
            "age": 34,
            "sex": "female",
            "height_cm": 165,
            "starting_weight_kg": 65,
            "target_weight_kg": 60,
            "primary_goal": "daily_habit",
            "lifestyle_level": "lightly_active",
        },
    )
    assert prof.status_code == 200

    now = datetime.now(UTC)
    today = now.date()
    yesterday = today - timedelta(days=1)
    hourly = [0] * 24
    hourly[8] = 1200
    hourly[13] = 2400

    payload = {
        "entries": [
            {
                "recorded_date": yesterday.isoformat(),
                "steps": 6100,
                "floors_climbed": 4.0,
                "distance_meters": 4500.0,
                "active_kcal": 210.5,
            },
            {
                "recorded_date": today.isoformat(),
                "steps": 3600,
                "floors_climbed": 6.0,
                "distance_meters": 2700.0,
                "active_kcal": 145.0,
                "hourly_steps": hourly,
            },
        ],
        "workouts": [
            {
                "platform_id": "hc-w-1",
                "workout_type": "walking",
                "duration_min": 20.0,
                "distance_meters": 1800.0,
                "kcal": 95.0,
                "started_at": (now - timedelta(hours=2)).isoformat(),
                "ended_at": (now - timedelta(hours=2) + timedelta(minutes=20)).isoformat(),
            }
        ],
    }

    res = client.post("/api/v1/health-sync/daily", headers=alice, json=payload)
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["synced_days"] == 2
    assert body["workouts_imported"] == 1
    assert body["workouts_skipped"] == 0
    assert body["today"]["steps"] == 3600
    assert body["today"]["floors_climbed"] == 6.0
    assert body["today"]["distance_meters"] == 2700.0
    assert body["today"]["active_kcal"] == 145.0
    assert body["today"]["hourly_steps"][13] == 2400
    assert body["recent_avg_speed_kmh"] == 5.4  # 1.8km / (1/3 h) = 5.4 km/h!

    # Also mirrored into /api/v1/steps for backward compatibility.
    steps_resp = client.get("/api/v1/steps?days=7", headers=alice).json()
    assert steps_resp["today_steps"] == 3600

    # Re-syncing the same workout must NOT duplicate the exercise log.
    res2 = client.post("/api/v1/health-sync/daily", headers=alice, json=payload)
    assert res2.status_code == 200
    assert res2.json()["workouts_imported"] == 0
    assert res2.json()["workouts_skipped"] == 1

    logs = client.get("/api/v1/exercises/logs?days=7", headers=alice).json()["logs"]
    hc_logs = [l for l in logs if l["source"] == "health_connect"]
    assert len(hc_logs) == 1
    assert hc_logs[0]["exercise_slug"] == "walk_brisk"
    assert hc_logs[0]["speed_kmh"] == 5.4


def test_health_sync_is_user_isolated(client):
    alice = register_and_auth(client, "a-hc@example.com")
    bob = register_and_auth(client, "b-hc@example.com")
    today = datetime.now(UTC).date().isoformat()

    client.post(
        "/api/v1/health-sync/daily",
        headers=alice,
        json={"entries": [{"recorded_date": today, "steps": 9000, "floors_climbed": 10}]},
    )
    bob_view = client.get("/api/v1/health-sync/daily?days=7", headers=bob).json()
    assert bob_view["today"] is None
    assert bob_view["logs"] == []
