"""Daily step counts synced from Android Health Connect (read/upsert, strictly user-scoped)."""

from datetime import timedelta
from typing import Annotated

from fastapi import APIRouter, Query

from app.api.v1.deps import ConnectionDep, NowDep, TzOffsetQuery
from app.api.v1.schemas import DailyStepOut, DailyStepsListOut, DailyStepsSyncIn, DailyStepsSyncOut
from app.api.v1.shared import body_validation_error, local_now, resolve_local_tz
from app.security.auth import CurrentUser
from app.storage.repositories import DailyStepsRepository

router = APIRouter(prefix="/steps", tags=["steps"])

# East-of-UTC devices report a local date up to a day ahead of UTC.
_FUTURE_SLACK = timedelta(days=1)


@router.get("", response_model=DailyStepsListOut)
def list_steps(
    user: CurrentUser,
    conn: ConnectionDep,
    now: NowDep,
    days: Annotated[int, Query(ge=1, le=90)] = 14,
    tz_offset_min: TzOffsetQuery = None,
) -> DailyStepsListOut:
    """Return daily step counts from the last ``days`` calendar days (today included)."""
    today = local_now(now, resolve_local_tz(tz_offset_min)).date()
    since = today - timedelta(days=days - 1)
    repo = DailyStepsRepository(conn)
    records = repo.list_for_user(user.id, since_date=since)
    today_record = next((r for r in records if r.recorded_date == today), None)
    last_synced = max((r.synced_at for r in records), default=None)
    return DailyStepsListOut(
        logs=[DailyStepOut.model_validate(r) for r in records],
        today_steps=today_record.steps if today_record is not None else 0,
        last_synced_at=last_synced,
    )


@router.post("/sync", response_model=DailyStepsSyncOut)
def sync_steps(
    body: DailyStepsSyncIn,
    user: CurrentUser,
    conn: ConnectionDep,
    now: NowDep,
    tz_offset_min: TzOffsetQuery = None,
) -> DailyStepsSyncOut:
    """Upsert daily step counts reported by Health Connect for the signed-in user."""
    max_allowed_date = now.date() + _FUTURE_SLACK
    for idx, entry in enumerate(body.entries):
        if entry.recorded_date > max_allowed_date:
            raise body_validation_error(f"entries[{idx}].recorded_date", "recorded_date cannot be in the future.")

    repo = DailyStepsRepository(conn)
    # Deduplicate duplicate dates inside the same batch, keeping the highest step count per day.
    merged: dict[object, tuple[object, int, str]] = {}
    for entry in body.entries:
        prev = merged.get(entry.recorded_date)
        if prev is None or entry.steps >= prev[1]:
            merged[entry.recorded_date] = (entry.recorded_date, entry.steps, entry.source)

    rows = [(d, steps, source) for d, steps, source in merged.values()]  # type: ignore[misc]
    saved = repo.upsert_many(user.id, rows)
    today = local_now(now, resolve_local_tz(tz_offset_min)).date()
    today_record = repo.get_for_date(user.id, today)
    last_synced = max((r.synced_at for r in saved), default=None)
    return DailyStepsSyncOut(
        synced_count=len(rows),
        today_steps=today_record.steps if today_record is not None else 0,
        last_synced_at=last_synced,
        logs=[DailyStepOut.model_validate(r) for r in saved],
    )
