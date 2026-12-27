"""Database connection management (SQLite locally, PostgreSQL in the cloud) and FastAPI ``get_db``."""

import sqlite3
import threading
from collections.abc import Iterator
from contextlib import contextmanager, nullcontext
from functools import lru_cache
from typing import Any, Literal

from app.config import get_settings
from app.storage.dialect import execute
from app.storage.migrations import run_migrations

_MEMORY = ":memory:"

Backend = Literal["sqlite", "postgres"]

_POSTGRES_PREFIXES = ("postgresql+psycopg://", "postgres://", "postgresql://")


def parse_sqlite_path(database_url: str) -> str:
    """Map a ``sqlite:///`` URL to a filesystem path (or ``:memory:``)."""
    if database_url == "sqlite://":
        return _MEMORY
    prefix = "sqlite:///"
    if database_url.startswith(prefix) and len(database_url) > len(prefix):
        return database_url[len(prefix):]
    raise ValueError(
        f"Unsupported DATABASE_URL {database_url!r}: only sqlite URLs such as "
        "'sqlite:///./walkwise.db', 'sqlite:////abs/path.db' or 'sqlite:///:memory:' are supported "
        "by parse_sqlite_path."
    )


def normalize_postgres_url(database_url: str) -> str:
    """Convert common PostgreSQL URL schemes to the ``postgresql://`` form expected by psycopg."""
    for prefix in _POSTGRES_PREFIXES:
        if database_url.startswith(prefix) and len(database_url) > len(prefix):
            return "postgresql://" + database_url[len(prefix):]
    raise ValueError(
        f"Unsupported DATABASE_URL {database_url!r}: expected a sqlite:/// or postgresql:// URL."
    )


def detect_backend(database_url: str) -> Backend:
    """Return ``'sqlite'`` or ``'postgres'`` for a supported ``DATABASE_URL``."""
    if database_url == "sqlite://" or database_url.startswith("sqlite:///"):
        parse_sqlite_path(database_url)
        return "sqlite"
    if any(database_url.startswith(prefix) for prefix in _POSTGRES_PREFIXES):
        normalize_postgres_url(database_url)
        return "postgres"
    raise ValueError(
        f"Unsupported DATABASE_URL {database_url!r}: expected a sqlite:/// URL "
        "(e.g. 'sqlite:///./walkwise.db') or a postgresql:// URL."
    )


class Database:
    """Opens SQLite or PostgreSQL connections for one ``DATABASE_URL``.

    On SQLite, file databases hand out a fresh connection per ``session()`` and in-memory
    databases share a single lock-guarded connection. On PostgreSQL, connections come from a
    lazily opened ``psycopg_pool.ConnectionPool`` with ``dict_row`` row mapping.
    """

    def __init__(self, database_url: str) -> None:
        self.backend: Backend = detect_backend(database_url)
        self.database_url = database_url
        self.path: str | None = parse_sqlite_path(database_url) if self.backend == "sqlite" else None
        self._postgres_url: str | None = (
            normalize_postgres_url(database_url) if self.backend == "postgres" else None
        )
        self._in_memory = self.backend == "sqlite" and self.path == _MEMORY
        self._shared: sqlite3.Connection | None = None
        self._pool: Any | None = None
        self._create_lock = threading.Lock()
        self._session_lock = threading.Lock()

    def connect(self) -> Any:
        """Return a connection: shared for SQLite ``:memory:``, otherwise a new one the caller must close."""
        if self.backend == "postgres":
            psycopg, dict_row, _ = _import_psycopg()
            assert self._postgres_url is not None
            return psycopg.connect(self._postgres_url, row_factory=dict_row)
        if not self._in_memory:
            return self._open_sqlite()
        with self._create_lock:
            if self._shared is None:
                self._shared = self._open_sqlite()
            return self._shared

    @contextmanager
    def session(self) -> Iterator[Any]:
        """Yield a connection, committing on success and rolling back on error."""
        if self.backend == "postgres":
            pool = self._get_pool()
            with pool.connection() as conn:
                yield conn
            return

        guard = self._session_lock if self._in_memory else nullcontext()
        with guard:
            conn = self.connect()
            try:
                yield conn
                conn.commit()
            except BaseException:
                conn.rollback()
                raise
            finally:
                if not self._in_memory:
                    conn.close()

    def ping(self) -> bool:
        """Check that the database accepts queries."""
        with self.session() as conn:
            execute(conn, "SELECT 1")
        return True

    def init_db(self) -> list[str]:
        """Apply pending schema migrations and return the versions applied."""
        with self.session() as conn:
            return run_migrations(conn)

    def close(self) -> None:
        with self._create_lock:
            if self._shared is not None:
                self._shared.close()
                self._shared = None
            if self._pool is not None:
                self._pool.close()
                self._pool = None

    def _open_sqlite(self) -> sqlite3.Connection:
        assert self.path is not None
        conn = sqlite3.connect(self.path, check_same_thread=False)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON")
        return conn

    def _get_pool(self) -> Any:
        with self._create_lock:
            if self._pool is None:
                _, dict_row, ConnectionPool = _import_psycopg()
                assert self._postgres_url is not None
                self._pool = ConnectionPool(
                    conninfo=self._postgres_url,
                    min_size=1,
                    max_size=10,
                    kwargs={"row_factory": dict_row},
                    check=ConnectionPool.check_connection,
                    open=True,
                )
            return self._pool


def _import_psycopg() -> tuple[Any, Any, Any]:
    try:
        import psycopg
        from psycopg.rows import dict_row
        from psycopg_pool import ConnectionPool
    except ImportError as exc:
        raise RuntimeError(
            "PostgreSQL DATABASE_URL configured, but psycopg dependencies are not installed. "
            "Install with: pip install 'walkwise-backend[postgres]'"
        ) from exc
    return psycopg, dict_row, ConnectionPool


@lru_cache
def get_database() -> Database:
    return Database(get_settings().database_url)


def init_db() -> list[str]:
    return get_database().init_db()


def get_db() -> Iterator[Any]:
    """FastAPI dependency yielding a request-scoped connection."""
    with get_database().session() as conn:
        yield conn
