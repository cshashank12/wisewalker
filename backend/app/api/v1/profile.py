"""Profile read/upsert with the computed BMR, TDEE and age-adjusted brisk-walk target."""

from dataclasses import asdict

from fastapi import APIRouter

from app.api.v1.deps import ConnectionDep
from app.api.v1.errors import AppError
from app.api.v1.schemas import ProfileIn, ProfileOut
from app.domain.pitss_fitt import age_adjusted_brisk_speed
from app.domain.weight_predictor import calculate_bmr, calculate_tdee
from app.security.auth import CurrentUser
from app.storage.models import UserProfileRecord
from app.storage.repositories import ProfileRepository

router = APIRouter(prefix="/profile", tags=["profile"])


def _profile_out(repo: ProfileRepository, record: UserProfileRecord) -> ProfileOut:
    snapshot = repo.to_domain(record)
    bmr = calculate_bmr(snapshot.starting_weight_kg, snapshot.height_cm, snapshot.age, snapshot.sex)
    return ProfileOut(
        **asdict(snapshot),
        updated_at=record.updated_at,
        bmr=bmr,
        tdee=calculate_tdee(bmr, snapshot.lifestyle_level),
        age_target_brisk_kmh=age_adjusted_brisk_speed(snapshot.age),
    )


@router.get("", response_model=ProfileOut)
def get_profile(user: CurrentUser, conn: ConnectionDep) -> ProfileOut:
    repo = ProfileRepository(conn)
    record = repo.get_by_user_id(user.id)
    if record is None:
        raise AppError(404, "PROFILE_NOT_FOUND", "Complete your profile to get started.")
    return _profile_out(repo, record)


@router.put("", response_model=ProfileOut)
def put_profile(body: ProfileIn, user: CurrentUser, conn: ConnectionDep) -> ProfileOut:
    repo = ProfileRepository(conn)
    record = repo.upsert(user.id, **body.model_dump())
    return _profile_out(repo, record)
