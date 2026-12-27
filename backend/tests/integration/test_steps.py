"""Integration tests for daily step sync (Android Health Connect)."""

from datetime import UTC, date, datetime, timedelta

from conftest import register_and_auth


def test_sync_steps_upserts_and_isolates_users(client):
    alice = register_and_auth(client, "alice@example.com")
    bob = register_and_auth(client, "bob@example.com")
    today = datetime.now(UTC).date()
    yesterday = today - timedelta(days=1)

    empty = client.get("/api/v1/steps?days=7", headers=alice)
    assert empty.status_code == 200
    assert empty.json() == {"logs": [], "today_steps": 0, "last_synced_at": None}

    first = client.post(
        "/api/v1/steps/sync",
        headers=alice,
        json={
            "entries": [
                {"recorded_date": yesterday.isoformat(), "steps": 5100},
                {"recorded_date": today.isoformat(), "steps": 2400},
            ]
        },
    )
    assert first.status_code == 200, first.text
    assert first.json()["synced_count"] == 2
    assert first.json()["today_steps"] == 2400

    # Syncing again later the same day updates today's row cleanly instead of duplicating it.
    second = client.post(
        "/api/v1/steps/sync",
        headers=alice,
        json={
            "entries": [
                {"recorded_date": today.isoformat(), "steps": 7850},
                {"recorded_date": today.isoformat(), "steps": 6200},
            ]
        },
    )
    assert second.status_code == 200, second.text
    assert second.json()["today_steps"] == 7850

    alice_logs = client.get("/api/v1/steps?days=7", headers=alice).json()
    assert alice_logs["today_steps"] == 7850
    assert len(alice_logs["logs"]) == 2
    assert alice_logs["last_synced_at"] is not None

    # Bob cannot see Alice's steps.
    bob_logs = client.get("/api/v1/steps?days=7", headers=bob).json()
    assert bob_logs["today_steps"] == 0
    assert bob_logs["logs"] == []


def test_sync_steps_rejects_future_date_and_negative_steps(client, auth_headers):
    future = (datetime.now(UTC).date() + timedelta(days=5)).isoformat()
    bad_date = client.post(
        "/api/v1/steps/sync",
        headers=auth_headers,
        json={"entries": [{"recorded_date": future, "steps": 1000}]},
    )
    assert bad_date.status_code == 422
    assert bad_date.json()["error"]["code"] == "VALIDATION_ERROR"

    bad_steps = client.post(
        "/api/v1/steps/sync",
        headers=auth_headers,
        json={"entries": [{"recorded_date": date.today().isoformat(), "steps": -5}]},
    )
    assert bad_steps.status_code == 422
