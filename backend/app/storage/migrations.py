"""Numbered SQL migrations applied in filename order and tracked in ``schema_migrations``."""

import sqlite3
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from app.storage.dialect import execute, fetchall, fetchone, is_sqlite

MIGRATIONS_DIR = Path(__file__).resolve().parents[2] / "migrations"

# Stable 64-bit key for PostgreSQL advisory lock so concurrent container startups serialize migrations.
_MIGRATION_LOCK_ID = 741852963


def run_migrations(conn: Any, migrations_dir: Path | None = None) -> list[str]:
    """Apply every pending ``*.sql`` migration and return the versions applied by this call.

    A missing migrations directory raises ``FileNotFoundError`` rather than booting with no tables.
    """
    directory = Path(migrations_dir) if migrations_dir is not None else MIGRATIONS_DIR
    if not directory.is_dir():
        raise FileNotFoundError(f"Migrations directory not found: {directory}")
    _ensure_tracking_table(conn)
    applied = _applied_versions(conn)
    newly_applied: list[str] = []
    for path in sorted(directory.glob("*.sql")):
        version = path.stem
        if version not in applied and _apply(conn, version, path.read_text(encoding="utf-8")):
            newly_applied.append(version)
    return newly_applied


def _ensure_tracking_table(conn: Any) -> None:
    if not is_sqlite(conn):
        execute(conn, "SELECT pg_advisory_xact_lock(?)", (_MIGRATION_LOCK_ID,))
    execute(
        conn,
        "CREATE TABLE IF NOT EXISTS schema_migrations ("
        "version TEXT PRIMARY KEY, applied_at TEXT NOT NULL)",
    )
    conn.commit()


def _applied_versions(conn: Any) -> set[str]:
    return {row["version"] for row in fetchall(conn, "SELECT version FROM schema_migrations")}


def _apply(conn: Any, version: str, script: str) -> bool:
    # One transaction per migration (DDL is transactional on both SQLite and PostgreSQL).
    if is_sqlite(conn):
        conn.execute("BEGIN IMMEDIATE")
    else:
        execute(conn, "SELECT pg_advisory_xact_lock(?)", (_MIGRATION_LOCK_ID,))
    try:
        already = fetchone(conn, "SELECT 1 AS ok FROM schema_migrations WHERE version = ?", (version,))
        if already is not None:  # another process applied it while we waited for the lock
            conn.rollback()
            return False
        for statement in _split_statements(script):
            execute(conn, statement)
        execute(
            conn,
            "INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)",
            (version, datetime.now(UTC).isoformat(timespec="microseconds")),
        )
        conn.commit()
    except BaseException:
        conn.rollback()
        raise
    return True


def _split_statements(script: str) -> list[str]:
    statements: list[str] = []
    buffer = ""
    for line in script.splitlines(keepends=True):
        buffer += line
        if sqlite3.complete_statement(buffer):
            statements.append(buffer.strip())
            buffer = ""
    if buffer.strip():
        statements.append(buffer.strip())
    return statements
