"""FastAPI entrypoint: ``create_app`` builds the app, ``app`` is what ``uvicorn app.main:app`` serves.

Settings and the database are resolved when the app starts (its lifespan) unless explicit
``settings`` are passed to ``create_app``, so importing this module never needs ``JWT_SECRET``
but serving it fails fast when the secret is missing.

When ``STATIC_DIR`` points at the built React frontend (as in the Cloud Run container),
the same FastAPI service serves both ``/api/v1`` and the SPA bundle.
"""

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import APIRouter, FastAPI, Request
from fastapi.responses import FileResponse
from starlette.exceptions import HTTPException as StarletteHTTPException
from starlette.middleware.cors import CORSMiddleware
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.api.v1 import auth, exercises, guidance, health_sync, profile, steps, weights
from app.api.v1.errors import AppError, register_exception_handlers
from app.config import Settings, get_settings
from app.storage.database import Database

api_v1 = APIRouter(prefix="/api/v1")


@api_v1.get("/health", tags=["health"])
def health() -> dict[str, str]:
    return {"status": "ok"}


@api_v1.get("/health/ready", tags=["health"])
def health_ready(request: Request) -> dict[str, str]:
    try:
        request.app.state.db.ping()
    except Exception:
        raise AppError(503, "DB_UNAVAILABLE", "Database is not ready.") from None
    return {"status": "ok"}


api_v1.include_router(auth.router)
api_v1.include_router(profile.router)
api_v1.include_router(guidance.router)
api_v1.include_router(exercises.router)
api_v1.include_router(weights.router)
api_v1.include_router(steps.router)
api_v1.include_router(health_sync.router)


class _SecurityHeadersMiddleware:
    """Adds baseline security headers without restricting camera, fullscreen, or MediaPipe CDN loads."""

    def __init__(self, app: ASGIApp) -> None:
        self._app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self._app(scope, receive, send)
            return

        async def send_with_headers(message: Message) -> None:
            if message["type"] == "http.response.start":
                headers = list(message.get("headers", []))
                existing = {name.lower() for name, _ in headers}
                if b"x-content-type-options" not in existing:
                    headers.append((b"x-content-type-options", b"nosniff"))
                if b"referrer-policy" not in existing:
                    headers.append((b"referrer-policy", b"strict-origin-when-cross-origin"))
                message = {**message, "headers": headers}
            await send(message)

        await self._app(scope, receive, send_with_headers)


class _SettingsCORSMiddleware:
    """CORS for the origins in the app's settings, which may only be known once the app has started."""

    def __init__(self, app: ASGIApp) -> None:
        self._app = app
        self._cors: ASGIApp | None = None

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self._app(scope, receive, send)
            return
        if self._cors is None:
            self._cors = CORSMiddleware(
                self._app,
                allow_origins=scope["app"].state.settings.cors_origins,
                allow_methods=["*"],
                allow_headers=["Authorization", "Content-Type"],
                max_age=600,
            )
        await self._cors(scope, receive, send)


def _mount_static_spa(app: FastAPI, static_dir: str | None) -> None:
    """Serve the built React SPA and its static files when ``static_dir`` contains ``index.html``."""
    if not static_dir:
        return
    static_root = Path(static_dir).resolve()
    index_file = static_root / "index.html"
    if not index_file.is_file():
        return
    if getattr(app.state, "spa_mounted", False):
        return
    app.state.spa_mounted = True

    @app.get("/{full_path:path}", include_in_schema=False)
    def serve_spa(full_path: str) -> FileResponse:
        if full_path == "api" or full_path.startswith("api/"):
            raise StarletteHTTPException(status_code=404)
        if full_path:
            candidate = (static_root / full_path).resolve()
            if candidate.is_relative_to(static_root) and candidate.is_file():
                headers = {"Cache-Control": "public, max-age=31536000, immutable"} if full_path.startswith("assets/") else {}
                return FileResponse(candidate, headers=headers)
        return FileResponse(index_file, headers={"Cache-Control": "no-cache"})


def create_app(settings: Settings | None = None, db_url: str | None = None) -> FastAPI:
    """Build the app. With ``settings`` it is configured immediately; without, at startup from the environment."""

    def configure(app: FastAPI) -> None:
        resolved = settings if settings is not None else get_settings()
        database = Database(db_url or resolved.database_url)
        try:
            database.init_db()
        except BaseException:
            database.close()
            raise
        app.state.settings = resolved
        app.state.db = database
        _mount_static_spa(app, resolved.static_dir)

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        if not hasattr(app.state, "db"):
            configure(app)
        try:
            yield
        finally:
            app.state.db.close()
            del app.state.db

    app = FastAPI(title="WalkWise API", version="0.1.0", lifespan=lifespan)
    app.add_middleware(_SecurityHeadersMiddleware)
    app.add_middleware(_SettingsCORSMiddleware)
    register_exception_handlers(app)
    app.include_router(api_v1)
    if settings is not None:
        configure(app)
    return app


app = create_app()
