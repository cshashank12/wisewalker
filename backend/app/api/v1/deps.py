"""Request-scoped dependencies backed by the app's own settings and database (set up in ``main.create_app``)."""

from collections.abc import Iterator
from datetime import UTC, datetime
from typing import Annotated, Any

from fastapi import Depends, Query, Request

from app.config import Settings


def get_app_settings(request: Request) -> Settings:
    return request.app.state.settings


def get_now() -> datetime:
    """The request's clock (timezone-aware UTC); a dependency so tests can pin "today"."""
    return datetime.now(UTC)


def get_connection(request: Request) -> Iterator[Any]:
    """One connection per request (FastAPI caches the dependency), committed on success."""
    with request.app.state.db.session() as conn:
        yield conn


SettingsDep = Annotated[Settings, Depends(get_app_settings)]
ConnectionDep = Annotated[Any, Depends(get_connection)]
NowDep = Annotated[datetime, Depends(get_now)]

# Real-world UTC offsets run from UTC-12:00 to UTC+14:00.
MIN_TZ_OFFSET_MIN = -720
MAX_TZ_OFFSET_MIN = 840

TzOffsetQuery = Annotated[
    int | None,
    Query(
        ge=MIN_TZ_OFFSET_MIN,
        le=MAX_TZ_OFFSET_MIN,
        description=(
            "The user's UTC offset in minutes east of UTC (JavaScript `-new Date().getTimezoneOffset()`), "
            "so \"today\", streaks and daily windows follow their own calendar day. Omitted: UTC."
        ),
    ),
]
