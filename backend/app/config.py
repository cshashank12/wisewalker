"""Application settings loaded from environment variables (and an optional local .env file)."""

from functools import lru_cache

from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


# HS256 needs a key at least as long as its 256-bit hash (RFC 7518 §3.2): 32 bytes of secret.
MIN_JWT_SECRET_LENGTH = 32


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    database_url: str = "sqlite:///./walkwise.db"
    jwt_secret: str
    jwt_algorithm: str = "HS256"
    access_token_minutes: int = 30
    refresh_token_days: int = 14
    cors_origins: list[str] = [
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "https://localhost",
        "http://localhost",
        "capacitor://localhost",
    ]
    # Optional path to the built React SPA (e.g. /app/static in Docker). When set, FastAPI serves it.
    static_dir: str | None = None

    @field_validator("jwt_secret")
    @classmethod
    def _jwt_secret_strong_enough(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("JWT_SECRET must not be empty or whitespace")
        if len(value) < MIN_JWT_SECRET_LENGTH:
            raise ValueError(f"JWT_SECRET must be at least {MIN_JWT_SECRET_LENGTH} characters long")
        return value


@lru_cache
def get_settings() -> Settings:
    return Settings()
