"""Minimal SQLite / PostgreSQL compatibility helpers over DB-API 2.0 connections."""

import sqlite3
from datetime import UTC, date, datetime
from typing import Any

try:
    import psycopg
except ImportError:  # pragma: no cover - optional dependency for SQLite-only local installs
    psycopg = None  # type: ignore[assignment]


def is_sqlite(conn: Any) -> bool:
    """Return True for stdlib ``sqlite3.Connection`` instances, False for PostgreSQL."""
    return isinstance(conn, sqlite3.Connection)


def is_integrity_error(exc: BaseException) -> bool:
    """Return True for constraint violations across both SQLite and PostgreSQL."""
    if isinstance(exc, sqlite3.IntegrityError):
        return True
    if psycopg is not None and isinstance(exc, psycopg.errors.IntegrityError):
        return True
    return False


def adapt_sql(conn: Any, sql: str) -> str:
    """Translate ``?`` parameter placeholders to ``%s`` when running on PostgreSQL."""
    return sql if is_sqlite(conn) else sql.replace("?", "%s")


def execute(conn: Any, sql: str, params: tuple[Any, ...] | list[Any] = ()) -> Any:
    """Execute a statement using the connection's placeholder style."""
    return conn.execute(adapt_sql(conn, sql), params)


def fetchall(conn: Any, sql: str, params: tuple[Any, ...] | list[Any] = ()) -> list[Any]:
    """Fetch all rows with column-name access (``sqlite3.Row`` on SQLite, ``dict`` on PostgreSQL)."""
    if is_sqlite(conn):
        cursor = conn.cursor()
        cursor.row_factory = sqlite3.Row
        return cursor.execute(sql, params).fetchall()
    with conn.cursor() as cur:
        cur.execute(adapt_sql(conn, sql), params)
        return cur.fetchall()


def fetchone(conn: Any, sql: str, params: tuple[Any, ...] | list[Any] = ()) -> Any | None:
    """Fetch the first row or ``None``."""
    rows = fetchall(conn, sql, params)
    return rows[0] if rows else None


def to_db_datetime(conn: Any, value: datetime) -> str | datetime:
    """Normalize a datetime to UTC (fixed-width ISO-8601 text on SQLite, aware ``datetime`` on PostgreSQL)."""
    if value.tzinfo is None:
        value = value.replace(tzinfo=UTC)
    utc_value = value.astimezone(UTC)
    return utc_value.isoformat(timespec="microseconds") if is_sqlite(conn) else utc_value


def from_db_datetime(value: str | datetime) -> datetime:
    """Convert a stored timestamp back to a timezone-aware UTC ``datetime``."""
    if isinstance(value, datetime):
        return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)
    return datetime.fromisoformat(value)


def to_db_date(conn: Any, value: date) -> str | date:
    """Serialize a ``date`` for storage (ISO text on SQLite, native ``date`` on PostgreSQL)."""
    return value.isoformat() if is_sqlite(conn) else value


def from_db_date(value: str | date) -> date:
    """Convert a stored date back to ``datetime.date``."""
    if isinstance(value, date):
        return value
    return date.fromisoformat(value)
