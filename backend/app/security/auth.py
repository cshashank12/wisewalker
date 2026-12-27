"""Password hashing (bcrypt), JWT access/refresh tokens and the ``get_current_user`` dependency."""

import base64
import hashlib
import uuid
from datetime import UTC, datetime, timedelta
from functools import lru_cache
from typing import Annotated, Literal

import bcrypt
import jwt
from fastapi import Depends
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from app.api.v1.deps import ConnectionDep, SettingsDep
from app.api.v1.errors import AppError
from app.config import Settings
from app.storage.models import UserRecord
from app.storage.repositories import UserRepository

TokenType = Literal["access", "refresh"]

BCRYPT_ROUNDS = 12

_bearer_scheme = HTTPBearer(auto_error=False)


def _bcrypt_input(plain: str) -> bytes:
    # bcrypt only reads the first 72 bytes (and newer releases raise past that), so the password is
    # reduced to a fixed-size digest first. This keeps the full 128-character password significant.
    digest = hashlib.sha256(plain.encode("utf-8")).digest()
    return base64.b64encode(digest)


def hash_password(plain: str) -> str:
    return bcrypt.hashpw(_bcrypt_input(plain), bcrypt.gensalt(rounds=BCRYPT_ROUNDS)).decode("ascii")


def verify_password(plain: str, hashed: str) -> bool:
    try:
        return bcrypt.checkpw(_bcrypt_input(plain), hashed.encode("utf-8"))
    except ValueError:
        return False


@lru_cache
def dummy_password_hash() -> str:
    """A valid hash to verify against when the account does not exist, so login timing does not leak it."""
    return hash_password("walkwise-timing-equaliser")


def create_token(user_id: str, token_type: TokenType, settings: Settings) -> str:
    if token_type == "access":
        lifetime = timedelta(minutes=settings.access_token_minutes)
    elif token_type == "refresh":
        lifetime = timedelta(days=settings.refresh_token_days)
    else:
        raise ValueError(f"Unknown token type: {token_type!r}")
    issued_at = datetime.now(UTC)
    claims = {
        "sub": user_id,
        "type": token_type,
        "iat": issued_at,
        "exp": issued_at + lifetime,
        "jti": uuid.uuid4().hex,
    }
    return jwt.encode(claims, settings.jwt_secret, algorithm=settings.jwt_algorithm)


def invalid_token_error(message: str = "Invalid or expired token.") -> AppError:
    return AppError(401, "INVALID_TOKEN", message, headers={"WWW-Authenticate": "Bearer"})


def decode_token(token: str, expected_type: TokenType, settings: Settings) -> str:
    """Return the user id inside a valid token of ``expected_type``; raise ``401 INVALID_TOKEN`` otherwise."""
    try:
        claims = jwt.decode(
            token,
            settings.jwt_secret,
            algorithms=[settings.jwt_algorithm],
            options={"require": ["exp", "iat", "sub", "type"]},
        )
    except jwt.InvalidTokenError:
        raise invalid_token_error() from None
    subject = claims["sub"]
    if claims["type"] != expected_type or not isinstance(subject, str) or not subject:
        raise invalid_token_error()
    return subject


def get_current_user(
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(_bearer_scheme)],
    settings: SettingsDep,
    conn: ConnectionDep,
) -> UserRecord:
    if credentials is None:
        raise AppError(
            401, "NOT_AUTHENTICATED", "Authentication required.", headers={"WWW-Authenticate": "Bearer"}
        )
    user = UserRepository(conn).get_by_id(decode_token(credentials.credentials, "access", settings))
    if user is None:
        raise invalid_token_error()
    return user


CurrentUser = Annotated[UserRecord, Depends(get_current_user)]
