"""Registration, login, token refresh and the current-user endpoint."""

from typing import Any

from fastapi import APIRouter

from app.api.v1.deps import ConnectionDep, SettingsDep
from app.api.v1.errors import AppError
from app.api.v1.schemas import AuthOut, LoginRequest, RefreshRequest, RegisterRequest, TokenPairOut, UserOut
from app.config import Settings
from app.security.auth import (
    CurrentUser,
    create_token,
    decode_token,
    dummy_password_hash,
    hash_password,
    invalid_token_error,
    verify_password,
)
from app.storage.models import UserRecord
from app.storage.repositories import DuplicateEmailError, ProfileRepository, UserRepository

router = APIRouter(prefix="/auth", tags=["auth"])


def _user_out(conn: Any, user: UserRecord) -> UserOut:
    has_profile = ProfileRepository(conn).get_by_user_id(user.id) is not None
    return UserOut(id=user.id, email=user.email, has_profile=has_profile)


def _token_pair(user_id: str, settings: Settings) -> dict[str, str]:
    return {
        "access_token": create_token(user_id, "access", settings),
        "refresh_token": create_token(user_id, "refresh", settings),
    }


@router.post("/register", response_model=AuthOut, status_code=201)
def register(body: RegisterRequest, conn: ConnectionDep, settings: SettingsDep) -> AuthOut:
    try:
        user = UserRepository(conn).create(body.email, hash_password(body.password))
    except DuplicateEmailError:
        raise AppError(409, "EMAIL_EXISTS", "An account with this email already exists.") from None
    return AuthOut(**_token_pair(user.id, settings), user=_user_out(conn, user))


@router.post("/login", response_model=AuthOut)
def login(body: LoginRequest, conn: ConnectionDep, settings: SettingsDep) -> AuthOut:
    user = UserRepository(conn).get_by_email(body.email)
    password_ok = verify_password(body.password, user.password_hash if user else dummy_password_hash())
    if user is None or not password_ok:
        raise AppError(401, "INVALID_CREDENTIALS", "Incorrect email or password.")
    return AuthOut(**_token_pair(user.id, settings), user=_user_out(conn, user))


@router.post("/refresh", response_model=TokenPairOut)
def refresh(body: RefreshRequest, conn: ConnectionDep, settings: SettingsDep) -> TokenPairOut:
    user_id = decode_token(body.refresh_token, "refresh", settings)
    if UserRepository(conn).get_by_id(user_id) is None:
        raise invalid_token_error()
    return TokenPairOut(**_token_pair(user_id, settings))


@router.get("/me", response_model=UserOut)
def me(user: CurrentUser, conn: ConnectionDep) -> UserOut:
    return _user_out(conn, user)
