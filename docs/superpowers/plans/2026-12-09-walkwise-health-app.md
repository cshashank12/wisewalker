# WalkWise Phase 1 Health Web App Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build WalkWise Phase 1 — a multi-user, animated **Luminous Day Glass** health web app (React + Python/FastAPI) powered by an invisible PITSS × FITT-VP × MET scientific engine, delivering personalized daily movement guidance, interactive walking pace visuals, 2–15 minute micro-exercises, and realistic hybrid weight forecasting.

**Architecture:** Modular Monolith FastAPI backend (`backend/app/`) with a strictly pure-Python scientific engine (`domain/` — zero FastAPI or SQLAlchemy imports), user-scoped SQLAlchemy 2.0 + Alembic storage (`storage/`, SQLite default locally and PostgreSQL via `DATABASE_URL`), Argon2 + JWT security (`security/`), and versioned `/api/v1` REST routes ready for Phase 2 Android. Paired with a Vite React TypeScript SPA (`frontend/src/`) styled in Luminous Day Glass with custom animated SVGs and Framer Motion transitions.

**Tech Stack:** Python 3.13+, FastAPI, Uvicorn, SQLAlchemy 2.0, Alembic, Pydantic v2, pydantic-settings, PyJWT, `pwdlib[argon2]`, pytest, httpx; Node 20+, React 19, TypeScript, Vite, Tailwind CSS v4, Framer Motion, Lucide React, Vitest, React Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-09-walkwise-health-app-design.md`

## Global Constraints

- **Python runtime:** Python 3.13+ (`backend/.venv` virtual environment). Use `pwdlib[argon2]` (`Argon2Hasher`), never `passlib`.
- **Domain purity:** `backend/app/domain/` imports only Python standard library modules (`math`, `datetime`, `dataclasses`, `enum`, `typing`). Zero FastAPI, Pydantic, or SQLAlchemy imports.
- **Database portability:** All SQLAlchemy models and Alembic migrations must work on both SQLite (default `sqlite:///./walkwise.db`) and PostgreSQL (`DATABASE_URL`).
- **Tenant isolation:** Every user-owned query and delete filters by `user_id == current_user.id`; non-owned resource IDs return `404`.
- **Standard error envelope:** All non-2xx API responses return `{"error": {"code": str, "message": str, "details": list}}`.
- **Phase 1 scope discipline:** No food/calorie/macro logging and no blood glucose tracking. Preserve Phase 2 Android hooks on `exercise_logs` (`source`, `cadence_spm`, `external_event_id` unique per user).
- **Luminous Day Glass UI & copy hygiene:** Daylight iridescent gradient (`#DCFCE7 -> #E0F2FE -> #FEF3C7`), frosted white glass (`rgba(255,255,255,0.62)`, `backdrop-filter: blur(22px) saturate(165%)`), primary ink `#0B1F1C`, CTA gradient `#059669 -> #0284C7`, accent `#EA580C`. Never show library/framework names or raw clinical jargon on primary screens; keep PITSS/FITT/MET details inside the optional "How we calculate this" drawer. Respect `prefers-reduced-motion: reduce`.
- **Commits:** Commit after each task with `Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>`.

## Review Focus

1. **Unordered, gapped, or same-day duplicate weight check-ins:** Backdating a weigh-in or logging twice on the same date must still compute EWMA chronologically without double-weighting or divide-by-zero when date span is `0` days (pinned in Task 3 & Task 4).
2. **Malformed meal times & cross-midnight meal windows:** Invalid `HH:MM` strings (e.g. `"25:99"`, `"8am"`) must fail with `422` in the standard error envelope, while valid late-night times (e.g. `"23:50"`) must wrap `+15 min` cleanly to `"00:05"` without crashing (pinned in Task 2 & Task 5).
3. **Custom/unknown exercise slugs, omitted walking speeds, and out-of-range inputs:** Logging `exercise_slug="custom"` without `speed_kmh` must fall back cleanly to category MET, logging a walking slug without `speed_kmh` must use its catalog default speed, and out-of-bounds values (`duration_min <= 0`, `speed_kmh > 12`) must return `422` in the standard error envelope (pinned in Task 1 & Task 6).
4. **Token-type confusion on refresh & pre-onboarding API access:** Passing an `access` JWT to `POST /api/v1/auth/refresh` must return `401`, and calling `/guidance/today`, `/exercises/recommend`, `/exercises/logs`, or `/weights/forecast` before creating a profile must return `409` with `error.code == "PROFILE_REQUIRED"` (pinned in Task 5 & Task 6).
5. **Guided timer reload persistence & failed-log network recovery:** Reloading mid-workout must restore remaining seconds from `localStorage`, and a failed `POST /api/v1/exercises/logs` on completion must keep the finished workout retryable on screen without discarding the user's effort (pinned in Task 9).

---

## File Map

| Area | Files | Responsibility |
|---|---|---|
| Backend Domain | `backend/app/domain/{types,met_engine,pitss_fitt,recommender,weight_predictor}.py` | Pure Python exercise science: catalog, MET/ACSM math, PITSS×FITT scoring, daily plan & ranker, hybrid weight forecast |
| Backend Storage | `backend/app/config.py`, `backend/app/storage/{database,models,repositories}.py`, `backend/alembic/*` | Settings, SQLAlchemy 2.0 ORM, Alembic migrations, user-scoped CRUD + upsert/idempotency |
| Backend Security & API | `backend/app/security/auth.py`, `backend/app/api/v1/{schemas,auth,profile,guidance,exercises,weights}.py`, `backend/app/main.py` | Argon2/JWT auth, error envelopes, versioned REST endpoints |
| Backend Tests | `backend/tests/unit/test_{met_engine,pitss_fitt,recommender,weight_predictor}.py`, `backend/tests/integration/test_{repositories,auth_and_profile,health_flows}.py` | Unit science verification + HTTP API & tenant-isolation tests |
| Frontend Core & Theme | `frontend/src/theme/glass.css`, `frontend/src/components/GlassPrimitives.tsx`, `frontend/src/api/client.ts`, `frontend/src/context/AuthContext.tsx` | Luminous Day Glass system, floating nav, typed API client with single-retry JWT refresh |
| Frontend Pages & Visuals | `frontend/src/pages/{LandingAuthPage,OnboardingPage,TodayPage,PaceStudioPage,QuickMovesPage,WeightForecastPage}.tsx`, `frontend/src/components/{AnimatedWalker,MicroMoveFigure,GuidedTimerModal,WeeklyHabitRing,ScienceDrawer,ForecastChart}.tsx` | All 6 user-facing screens, animated SVGs, guided timer, interactive charts |
| Frontend Tests | `frontend/src/__tests__/{apiClient,glassPrimitives,onboarding,paceStudioAndTimer,todayAndQuickMoves,weightForecast}.test.{ts,tsx}` | Vitest + React Testing Library coverage for every user flow |
| Dev Runner | `scripts/dev.sh` | Starts FastAPI + Vite dev servers together |

---

### Task 1: Backend Project Scaffold & MET / Speed Engine

**Files:**
- Create: `backend/pyproject.toml`
- Create: `backend/app/__init__.py`
- Create: `backend/app/domain/__init__.py`
- Create: `backend/app/domain/types.py`
- Create: `backend/app/domain/met_engine.py`
- Test: `backend/tests/unit/test_met_engine.py`

**Interfaces:**
- Consumes: Python 3.13 standard library only.
- Produces:
  - `backend/app/domain/types.py`: Enums `Sex` (`male|female|other`), `PrimaryGoal` (`weight_loss|post_meal_balance|daily_habit|cardio_stamina`), `LifestyleLevel` (`sedentary|lightly_active|moderately_active`), `ExerciseCategory` (`walk|micro_burst|mobility`), `TimingTag` (`post_breakfast|post_lunch|post_dinner|desk_break|fasted|other`), `IntensityZone` (`light|moderate|vigorous`), `SustainabilityTier` (`starter|building|optimal`); frozen dataclasses `ExerciseCatalogItem`, `ProfileSnapshot`, `ExerciseLogEntry`, `WeightLogEntry`.
  - `backend/app/domain/met_engine.py`:
    - `EXERCISE_CATALOG: tuple[ExerciseCatalogItem, ...]` (exact 10 items from Spec §3.1)
    - `get_catalog_item(slug: str) -> ExerciseCatalogItem | None`
    - `walking_met(speed_kmh: float, incline_pct: float = 0.0) -> float`
    - `estimate_cadence_spm(speed_kmh: float) -> int`
    - `classify_intensity(met: float) -> IntensityZone`
    - `resolve_exercise_met(exercise_slug: str, category: ExerciseCategory, speed_kmh: float | None = None, incline_pct: float = 0.0) -> tuple[float, float | None]` (returns `(computed_met, effective_speed_kmh)`)
    - `calculate_session_metrics(met: float, weight_kg: float, duration_min: float) -> tuple[float, float, float]` (returns `(met_minutes, estimated_kcal, minutes_per_100_kcal)`)

- [ ] **Step 1: Create `backend/pyproject.toml`, initialize `backend/.venv`, and install dependencies**

Configure `pyproject.toml` with `requires-python = ">=3.12"` and dependencies: `fastapi`, `uvicorn[standard]`, `sqlalchemy>=2.0`, `alembic`, `pydantic>=2.7`, `pydantic-settings`, `email-validator`, `pyjwt`, `pwdlib[argon2]`, `python-multipart`; dev extras: `pytest`, `pytest-asyncio`, `httpx`. Configure `[tool.pytest.ini_options]` with `pythonpath = ["."]` and `asyncio_mode = "auto"`.
Run:
```bash
python3 -m venv backend/.venv && backend/.venv/bin/pip install -e "backend[dev]"
```
Expected: Clean install exiting `0`, `backend/.venv/bin/pytest --version` prints pytest 8+.

- [ ] **Step 2: Write the failing unit tests in `backend/tests/unit/test_met_engine.py`**

```python
import pytest
from app.domain.types import ExerciseCategory, IntensityZone
from app.domain.met_engine import (
    EXERCISE_CATALOG,
    calculate_session_metrics,
    classify_intensity,
    estimate_cadence_spm,
    get_catalog_item,
    resolve_exercise_met,
    walking_met,
)

def test_catalog_contains_ten_spec_exercises():
    assert len(EXERCISE_CATALOG) == 10
    slugs = {item.slug for item in EXERCISE_CATALOG}
    assert slugs == {
        "walk_stroll", "walk_steady", "walk_brisk", "walk_power", "walk_indoor",
        "stair_snack", "air_squats", "soleus_calf", "standing_march", "desk_mobility",
    }

def test_walking_met_matches_compendium_anchors_and_incline():
    assert walking_met(3.5) == 2.7
    assert walking_met(4.5) == 3.3
    assert walking_met(5.4) == 4.3
    assert walking_met(6.4) == 5.0
    assert walking_met(5.4, incline_pct=5.0) > walking_met(5.4, incline_pct=0.0)
    assert walking_met(9.0) > 8.0  # ACSM running branch > 7.5 km/h

def test_cadence_and_intensity_zones():
    assert estimate_cadence_spm(3.5) == 86
    assert estimate_cadence_spm(5.4) == 116
    assert classify_intensity(2.7) == IntensityZone.LIGHT
    assert classify_intensity(4.3) == IntensityZone.MODERATE
    assert classify_intensity(8.0) == IntensityZone.VIGOROUS

def test_session_metrics_match_spec_78kg_brisk_walk():
    met_min, kcal, min_per_100 = calculate_session_metrics(4.3, 78.0, 10.0)
    assert met_min == 43.0
    assert kcal == 55.9
    assert min_per_100 == 17.9

def test_resolve_exercise_met_handles_default_speed_override_and_custom_slug():
    # Review Focus #3: walking slug without speed uses catalog default; custom uses category default
    met_default, speed_default = resolve_exercise_met("walk_brisk", ExerciseCategory.WALK, None)
    assert (met_default, speed_default) == (4.3, 5.4)
    met_override, speed_override = resolve_exercise_met("walk_brisk", ExerciseCategory.WALK, 6.4)
    assert (met_override, speed_override) == (5.0, 6.4)
    met_custom, speed_custom = resolve_exercise_met("custom", ExerciseCategory.MICRO_BURST, None)
    assert met_custom == 4.5 and speed_custom is None
    assert get_catalog_item("unknown") is None
```

- [ ] **Step 3: Run tests to verify failure**

Run: `backend/.venv/bin/pytest backend/tests/unit/test_met_engine.py -v`
Expected: FAIL (`ModuleNotFoundError: No module named 'app'`).

- [ ] **Step 4: Implement `backend/app/domain/types.py` and `backend/app/domain/met_engine.py`**

Implement exact Spec §3.1 catalog table, piecewise linear interpolation across anchor points `[(2.0, 2.0), (3.2, 2.5), (3.5, 2.7), (4.5, 3.3), (5.4, 4.3), (6.4, 5.0), (7.2, 7.0), (7.5, 7.5)]` + ACSM incline adjustment `+(1.8 * v * (incline_pct / 100.0)) / 3.5`, ACSM running branch for `speed_kmh > 7.5`, clamp `[1.5, 18.0]`, cadence `round(clamp(70 + (speed_kmh - 2.5) * 16, 75, 155))`, and custom-slug category fallback METs (`walk: 3.3`, `micro_burst: 4.5`, `mobility: 2.3`).

- [ ] **Step 5: Run tests to verify pass**

Run: `backend/.venv/bin/pytest backend/tests/unit/test_met_engine.py -v`
Expected: 5 passed.

- [ ] **Step 6: Commit**

```bash
git add backend/pyproject.toml backend/app backend/tests/unit/test_met_engine.py
git commit -m "feat(backend): scaffold project and implement MET and speed engine

Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```

---

### Task 2: Unified PITSS × FITT-VP × MET Scorer & Micro-Exercise Recommender

**Files:**
- Create: `backend/app/domain/pitss_fitt.py`
- Create: `backend/app/domain/recommender.py`
- Test: `backend/tests/unit/test_pitss_fitt.py`
- Test: `backend/tests/unit/test_recommender.py`

**Interfaces:**
- Consumes: `types.py` (`ProfileSnapshot`, `ExerciseLogEntry`, `PrimaryGoal`, `TimingTag`, `ExerciseCategory`, `SustainabilityTier`) and `met_engine.py` (`EXERCISE_CATALOG`, `walking_met`, `estimate_cadence_spm`, `calculate_session_metrics`, `get_catalog_item`).
- Produces:
  - `backend/app/domain/pitss_fitt.py`:
    - `age_adjusted_brisk_speed(age: int) -> float` (`<50 -> 5.4`, `50-64 -> 5.0`, `>=65 -> 4.5`)
    - `determine_sustainability_tier(logs_14d: list[ExerciseLogEntry], today: date) -> tuple[SustainabilityTier, int]` (returns `(tier, who_target_met_minutes)`: `starter->500`, `building->750`, `optimal->1000`)
    - `evaluate_weekly_habits(profile: ProfileSnapshot, current_weight_kg: float, logs: list[ExerciseLogEntry], today: date) -> WeeklyHabitReport` (dataclass with `weekly_met_minutes`, `who_target_met_minutes`, `weekly_goal_pct`, `active_days_last_7`, `current_streak_days`, `sustainability_tier`, `pillars: list[HabitPillar]` — exact 5 PITSS×FITT pillars with `key`, `plain_label`, `pitss_label`, `fitt_label`, `score`, `status_tag` — and `simplest_next_win: str`)
  - `backend/app/domain/recommender.py`:
    - `build_daily_movement_plan(profile: ProfileSnapshot, current_weight_kg: float, today_logs: list[ExerciseLogEntry], current_hhmm: str | None = None) -> list[DailyWindow]` (4 meal-anchored windows wrapping `+15 min` and `+3 h` cleanly modulo 24h; statuses `done | next_up | upcoming`)
    - `build_pace_ladder(age: int, weight_kg: float) -> list[PaceLadderItem]` (Stroll 3.5, Steady 4.5, Brisk age-adjusted ★, Power 6.4, 3-Min Stairs, 5-Min Air Squats with live kcal/10m, min_per_100_kcal, cadence_spm, talk_test_cue, speed_kmh)
    - `recommend_micro_exercises(profile: ProfileSnapshot, current_weight_kg: float, available_minutes: int, timing_tag: TimingTag, sustainability_tier: SustainabilityTier, low_impact_only: bool = False) -> list[ExerciseRecommendation]` (Top 3 ranked by `purpose_fit*0.30 + timing_fit*0.30 + met_efficiency*0.25 + sustainability_fit*0.15`; sets each recommendation's `duration_min = min(item.default_min, available_minutes)` when `available_minutes >= 2` so even 2-minute slots return 3 concrete micro-moves)

- [ ] **Step 1: Write failing unit tests in `backend/tests/unit/test_pitss_fitt.py` and `backend/tests/unit/test_recommender.py`**

Key assertions in `test_pitss_fitt.py`:
- `age_adjusted_brisk_speed(36) == 5.4`, `age_adjusted_brisk_speed(55) == 5.0`, `age_adjusted_brisk_speed(70) == 4.5`.
- Empty logs return `weekly_goal_pct == 0`, `who_target_met_minutes == 500`, `len(pillars) == 5`, non-empty `simplest_next_win` with no raw acronyms (`"PITSS"`, `"FITT"`, `"MET"` absent from `simplest_next_win` and `plain_label`).
- Trailing 7 days with 5 active days of brisk post-lunch walks + 1 stair snack yields `weekly_goal_pct > 50`, `active_days_last_7 == 5`, `current_streak_days >= 1`, `purpose_match == 100`, `timing_precision == 100`.
- 14-day history with 10 active days upgrades tier to `SustainabilityTier.OPTIMAL` and `who_target_met_minutes == 1000`.

Key assertions in `test_recommender.py`:
- `build_daily_movement_plan` produces 4 windows anchored to `breakfast_time`, `lunch_time`, `dinner_time`, marks matching `timing_tag` in `today_logs` as `"done"` and first remaining window as `"next_up"`.
- **Review Focus #2:** `dinner_time="23:50"` wraps `+15 min` cleanly to `"00:05"` without raising `ValueError`.
- Age `68` gets `"soleus_calf"` (Wall Sit & Calf Raises) instead of `"stair_snack"` for the afternoon desk break and `4.5 km/h` for the featured post-lunch walk.
- `recommend_micro_exercises(..., timing_tag=TimingTag.POST_LUNCH, available_minutes=10)` ranks a walk (`walk_brisk` or `walk_steady`) #1 ahead of high-impact bursts; `available_minutes=3, timing_tag=TimingTag.DESK_BREAK` ranks `stair_snack` #1 when `low_impact_only=False` and excludes `stair_snack` when `low_impact_only=True`.

- [ ] **Step 2: Run tests to verify failure**

Run: `backend/.venv/bin/pytest backend/tests/unit/test_pitss_fitt.py backend/tests/unit/test_recommender.py -v`
Expected: FAIL (`ModuleNotFoundError`).

- [ ] **Step 3: Implement `backend/app/domain/pitss_fitt.py` and `backend/app/domain/recommender.py`**

Follow Spec §3.2 and §3.3 formulas verbatim. Use integer minute arithmetic `(hh * 60 + mm + offset) % 1440` for all time offsets so late-night meal times never overflow.

- [ ] **Step 4: Run tests to verify pass**

Run: `backend/.venv/bin/pytest backend/tests/unit/test_pitss_fitt.py backend/tests/unit/test_recommender.py -v`
Expected: All tests PASS.

- [ ] **Step 5: Commit**

```bash
git add backend/app/domain/pitss_fitt.py backend/app/domain/recommender.py backend/tests/unit/test_pitss_fitt.py backend/tests/unit/test_recommender.py
git commit -m "feat(backend): add unified PITSS-FITT-MET scorer and micro-exercise recommender

Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```

---

### Task 3: Hybrid Scientific Weight Prediction & What-If Engine

**Files:**
- Create: `backend/app/domain/weight_predictor.py`
- Test: `backend/tests/unit/test_weight_predictor.py`

**Interfaces:**
- Consumes: `types.py` (`ProfileSnapshot`, `ExerciseLogEntry`, `WeightLogEntry`, `Sex`, `LifestyleLevel`) and `met_engine.py` (`walking_met`, `get_catalog_item`, `calculate_session_metrics`).
- Produces:
  - `backend/app/domain/weight_predictor.py`:
    - `calculate_bmr(weight_kg: float, height_cm: float, age: int, sex: Sex) -> float`
    - `calculate_tdee(bmr: float, lifestyle: LifestyleLevel) -> float`
    - `compute_ewma_series(logs: list[WeightLogEntry], alpha: float = 0.25) -> list[tuple[date, float, float]]` (chronologically sorted `(recorded_date, raw_kg, trend_kg)`)
    - `forecast_weight(profile: ProfileSnapshot, weight_logs: list[WeightLogEntry], exercise_logs: list[ExerciseLogEntry], today: date, simulated_extra_kcal_per_day: float = 0.0) -> WeightForecast` (dataclass containing `current_trend_weight_kg`, `model_mode: Literal["cold_start", "hybrid_trend"]`, `recent_exercise_kcal_per_day`, `simulated_extra_kcal_per_day`, `week_4_kg`, `week_8_kg`, `week_12_kg`, `estimated_goal_date: date | None`, `weekly_points: list[ForecastPoint]` for weeks `0..12` with `week`, `date`, `baseline_kg`, `projected_kg`, `band_low_kg`, `band_high_kg`, `disclaimer`, `safety_note: str | None`)
    - `compute_simulation_extra_kcal(weight_kg: float, daily_walks_count: int, walk_duration_min: float, walk_speed_kmh: float, daily_snacks_count: int, snack_slug: str) -> float`

- [ ] **Step 1: Write failing unit tests in `backend/tests/unit/test_weight_predictor.py`**

Key assertions:
- `calculate_bmr(78.0, 172.0, 36, Sex.MALE) == 1680.0`; `Sex.FEMALE` is `166` kcal lower (`1514.0`); `calculate_tdee(1680.0, LifestyleLevel.SEDENTARY) == 2016.0`.
- **Review Focus #1 (unordered & oscillating weigh-ins):** Passing out-of-order `WeightLogEntry` items (`[day3, day1, day2]`) returns chronologically sorted EWMA series where oscillations (`78.0, 79.0, 78.0, 78.8`) have strictly smaller peak-to-peak amplitude than raw values. Passing 4 entries all on the same date (`span == 0`) stays in `cold_start` without raising `ZeroDivisionError`.
- Cold-start (`0` weight logs): seeds from `profile.starting_weight_kg`, sets `model_mode == "cold_start"`, returns 13 weekly points (`week 0..12`), wide initial band (`band_high - band_low` at week 12 > `2.0 kg`), and non-empty `disclaimer`.
- Hall metabolic adaptation: with `simulated_extra_kcal_per_day=200.0`, weight loss in weeks `8..12` is strictly smaller than weight loss in weeks `0..4` (proving non-linear adaptation rather than naive straight-line subtraction!).
- Hybrid empirical activation: with `>= 4` check-ins spanning `>= 14` days showing a downward trend, `model_mode == "hybrid_trend"` and week-12 confidence band is strictly narrower than `cold_start`.
- Safe floor guardrail: extreme deficit clamps projected weight at `>= min_safe_weight_kg` and populates `safety_note`.

- [ ] **Step 2: Run tests to verify failure**

Run: `backend/.venv/bin/pytest backend/tests/unit/test_weight_predictor.py -v`
Expected: FAIL (`ModuleNotFoundError`).

- [ ] **Step 3: Implement `backend/app/domain/weight_predictor.py`**

Implement Spec §3.4 equations verbatim. Sort `weight_logs` by `recorded_date` ascending inside `compute_ewma_series`; deduplicate same-date entries by keeping the last entry for that date; guard linear regression denominator against `0.0`.

- [ ] **Step 4: Run tests to verify pass**

Run: `backend/.venv/bin/pytest backend/tests/unit/test_weight_predictor.py -v`
Expected: All tests PASS.

- [ ] **Step 5: Commit**

```bash
git add backend/app/domain/weight_predictor.py backend/tests/unit/test_weight_predictor.py
git commit -m "feat(backend): add hybrid EWMA and Hall adaptation weight predictor

Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```

---

### Task 4: Database Models, Alembic Migrations & User-Scoped Repositories

**Files:**
- Create: `backend/app/config.py`
- Create: `backend/app/storage/__init__.py`
- Create: `backend/app/storage/database.py`
- Create: `backend/app/storage/models.py`
- Create: `backend/app/storage/repositories.py`
- Create: `backend/alembic.ini`
- Create: `backend/alembic/env.py`
- Create: `backend/alembic/versions/0001_initial_schema.py`
- Test: `backend/tests/integration/test_repositories.py`

**Interfaces:**
- Consumes: `backend/app/domain/types.py` (`ProfileSnapshot`, `ExerciseLogEntry`, `WeightLogEntry`).
- Produces:
  - `backend/app/config.py`: `Settings` (`database_url: str = "sqlite:///./walkwise.db"`, `jwt_secret: str`, `jwt_algorithm: str = "HS256"`, `access_token_minutes: int = 30`, `refresh_token_days: int = 14`, `cors_origins: list[str]`), `get_settings() -> Settings`.
  - `backend/app/storage/database.py`: `Base`, `create_engine_from_url(url: str)`, `SessionLocal`, `get_db()`.
  - `backend/app/storage/models.py`: ORM models `User`, `UserProfile`, `ExerciseLog`, `WeightLog` matching Spec §5 columns and unique constraints (`users.email`, `user_profiles.user_id`, `uq_exercise_user_external_event`, `uq_weight_user_date`).
  - `backend/app/storage/repositories.py`:
    - `UserRepository`: `get_by_email`, `get_by_id`, `create`
    - `ProfileRepository`: `get_by_user_id`, `upsert`, `to_domain(profile: UserProfile) -> ProfileSnapshot`
    - `ExerciseLogRepository`: `create_or_get_idempotent(...) -> tuple[ExerciseLog, bool]` (returns `(row, created)`), `list_for_user(user_id, since_dt)`, `delete_for_user(user_id, log_id) -> bool`, `to_domain(row) -> ExerciseLogEntry`
    - `WeightLogRepository`: `upsert_for_date(user_id, recorded_date, weight_kg, note, source) -> WeightLog`, `list_for_user(user_id, since_date)`, `get_latest(user_id)`, `delete_for_user(user_id, log_id) -> bool`, `to_domain(row) -> WeightLogEntry`

- [ ] **Step 1: Write failing integration tests in `backend/tests/integration/test_repositories.py`**

Use an isolated in-memory SQLite engine (`sqlite:///:memory:`) creating all tables via `Base.metadata.create_all`:
- User A and User B cannot read or delete each other's profiles, exercise logs, or weight logs (`delete_for_user` returns `False` for wrong `user_id`).
- **Review Focus #1:** `WeightLogRepository.upsert_for_date` called twice for `(user_a, date(2026, 12, 9))` with `78.5` then `77.9` keeps exactly 1 row with `weight_kg == 77.9`.
- `ExerciseLogRepository.create_or_get_idempotent` called twice with `external_event_id="android-evt-1"` returns `(row1, True)` then `(row1, False)` with 1 row in DB; different user with the same `external_event_id` creates their own row cleanly.

- [ ] **Step 2: Run tests to verify failure**

Run: `backend/.venv/bin/pytest backend/tests/integration/test_repositories.py -v`
Expected: FAIL (`ModuleNotFoundError`).

- [ ] **Step 3: Implement `config.py`, `storage/{database,models,repositories}.py`, and Alembic initial migration**

Enable SQLite foreign keys (`PRAGMA foreign_keys=ON`) via SQLAlchemy engine connect event when URL starts with `sqlite`. Use string-stored UUIDs (`String(36)`) so both SQLite and PostgreSQL work identically without dialect forks. Configure `alembic/env.py` to pull `database_url` from `get_settings()` and `target_metadata = Base.metadata`.

- [ ] **Step 4: Run repository tests and verify Alembic migration up/down**

Run:
```bash
backend/.venv/bin/pytest backend/tests/integration/test_repositories.py -v
(cd backend && DATABASE_URL=sqlite:///./test_alembic.db .venv/bin/alembic upgrade head && rm -f test_alembic.db)
```
Expected: All tests PASS and Alembic upgrade exits `0`.

- [ ] **Step 5: Commit**

```bash
git add backend/app/config.py backend/app/storage backend/alembic.ini backend/alembic backend/tests/integration/test_repositories.py
git commit -m "feat(backend): add SQLAlchemy models, Alembic migration, and user-scoped repositories

Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```

---

### Task 5: Security Layer, App Entrypoint, Error Envelope & Auth + Profile APIs

**Files:**
- Create: `backend/app/security/__init__.py`
- Create: `backend/app/security/auth.py`
- Create: `backend/app/api/__init__.py`
- Create: `backend/app/api/v1/__init__.py`
- Create: `backend/app/api/v1/schemas.py`
- Create: `backend/app/api/v1/auth.py`
- Create: `backend/app/api/v1/profile.py`
- Create: `backend/app/main.py`
- Create: `backend/tests/conftest.py`
- Test: `backend/tests/integration/test_auth_and_profile.py`

**Interfaces:**
- Consumes: `config.py`, `storage/{database,models,repositories}.py`, `domain/weight_predictor.py` (`calculate_bmr`, `calculate_tdee`), `domain/pitss_fitt.py` (`age_adjusted_brisk_speed`).
- Produces:
  - `backend/app/security/auth.py`: `hash_password(plain: str) -> str`, `verify_password(plain: str, hashed: str) -> bool`, `create_token(user_id: str, token_type: Literal["access", "refresh"], settings: Settings) -> str`, `decode_token(token: str, expected_type: Literal["access", "refresh"], settings: Settings) -> str`, `get_current_user` FastAPI dependency.
  - `backend/app/main.py`: `create_app(db_url: str | None = None) -> FastAPI` plus module-level `app = create_app()` (for Uvicorn) with `AppError(status_code, code, message, details=[])`, exception handlers for `AppError`, `RequestValidationError` (`422 VALIDATION_ERROR`), and `HTTPException`, all emitting `{"error": {"code", "message", "details"}}`.
  - Endpoints: `GET /api/v1/health`, `POST /api/v1/auth/register`, `POST /api/v1/auth/login`, `POST /api/v1/auth/refresh`, `GET /api/v1/auth/me`, `GET /api/v1/profile`, `PUT /api/v1/profile`.
  - `backend/tests/conftest.py`: shared `client` fixture backed by a fresh per-test SQLite DB + `register_and_auth(client, email, password)` helper.

- [ ] **Step 1: Write failing API tests in `backend/tests/conftest.py` and `backend/tests/integration/test_auth_and_profile.py`**

Key assertions:
- `GET /api/v1/health` returns `200 {"status": "ok"}`.
- Register (`201`) → duplicate email returns `409` with `error.code == "EMAIL_EXISTS"`.
- Login (`200`) → wrong password returns `401` with `error.code == "INVALID_CREDENTIALS"`.
- `POST /api/v1/auth/refresh` with valid refresh token returns new `access_token` + `refresh_token`.
- **Review Focus #4:** Passing an `access_token` to `POST /api/v1/auth/refresh` returns `401` with `error.code == "INVALID_TOKEN"`.
- `GET /api/v1/auth/me` returns `has_profile: False` before onboarding and `has_profile: True` after `PUT /api/v1/profile`.
- `PUT /api/v1/profile` returns computed `bmr`, `tdee`, and `age_target_brisk_kmh`.
- **Review Focus #2:** `PUT /api/v1/profile` with `breakfast_time="25:99"` or `age=8` returns `422` with `error.code == "VALIDATION_ERROR"`.

- [ ] **Step 2: Run tests to verify failure**

Run: `backend/.venv/bin/pytest backend/tests/integration/test_auth_and_profile.py -v`
Expected: FAIL (`ModuleNotFoundError`).

- [ ] **Step 3: Implement `security/auth.py`, `api/v1/schemas.py`, `api/v1/auth.py`, `api/v1/profile.py`, and `main.py`**

Use `PasswordHash((Argon2Hasher(),))` from `pwdlib`. Enforce `HH:MM` regex `^([01]\d|2[0-3]):[0-5]\d$` on `breakfast_time`, `lunch_time`, `dinner_time` and exact Spec §5 numeric bounds (`age: 13..110`, `height_cm: 90..250`, `weight_kg: 25..300`, `duration_min: 1..300`, `speed_kmh: 1..12`, `incline_pct: 0..25`).

- [ ] **Step 4: Run tests to verify pass**

Run: `backend/.venv/bin/pytest backend/tests/integration/test_auth_and_profile.py -v`
Expected: All tests PASS.

- [ ] **Step 5: Commit**

```bash
git add backend/app/security backend/app/api backend/app/main.py backend/tests/conftest.py backend/tests/integration/test_auth_and_profile.py
git commit -m "feat(backend): add Argon2/JWT auth, standard error envelope, and profile APIs

Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```

---

### Task 6: Guidance, Exercises & Weights REST APIs

**Files:**
- Create: `backend/app/api/v1/guidance.py`
- Create: `backend/app/api/v1/exercises.py`
- Create: `backend/app/api/v1/weights.py`
- Modify: `backend/app/api/v1/schemas.py` (add request/response schemas for guidance, exercises, weights, forecast, simulation)
- Modify: `backend/app/main.py` (mount the 3 new routers under `/api/v1`)
- Test: `backend/tests/integration/test_health_flows.py`

**Interfaces:**
- Consumes: Task 1–5 domain engines, repositories, `get_current_user`, and `AppError`.
- Produces REST endpoints matching Spec §6 verbatim:
  - `GET /api/v1/guidance/today` (accepts optional `?current_time=HH:MM`)
  - `GET /api/v1/exercises/catalog` (public, no auth required)
  - `POST /api/v1/exercises/recommend`
  - `GET /api/v1/exercises/logs?days=30`, `POST /api/v1/exercises/logs`, `DELETE /api/v1/exercises/logs/{log_id}`
  - `GET /api/v1/weights?days=90`, `POST /api/v1/weights`, `DELETE /api/v1/weights/{log_id}`
  - `GET /api/v1/weights/forecast`, `POST /api/v1/weights/simulate`

- [ ] **Step 1: Write failing end-to-end API tests in `backend/tests/integration/test_health_flows.py`**

Key assertions:
- **Review Focus #4:** Authenticated user without a profile calling `GET /api/v1/guidance/today`, `POST /api/v1/exercises/recommend`, `POST /api/v1/exercises/logs`, and `GET /api/v1/weights/forecast` receives `409` with `error.code == "PROFILE_REQUIRED"`.
- Public `GET /api/v1/exercises/catalog` returns 10 items without auth.
- Complete user journey: onboard (`78 kg, 172 cm, age 36, male`) → `GET /api/v1/guidance/today` returns 4 daily windows, pace ladder, weekly ring (`0%`), 5 plain-English pillars, and `science_breakdown` → `POST /api/v1/exercises/recommend` returns 3 ranked moves → `POST /api/v1/exercises/logs` (`walk_brisk`, `10 min`, `post_lunch`, `external_event_id="evt-1"`) returns `201` with `estimated_kcal == 55.9` → re-posting same `external_event_id` returns `200` with identical `id` → `GET /api/v1/guidance/today` now marks `post_lunch` window `"done"` and `weekly_summary.weekly_goal_pct > 0`.
- **Review Focus #3:** `POST /api/v1/exercises/logs` with `duration_min=0` or `speed_kmh=15.0` returns `422 VALIDATION_ERROR`; `exercise_slug="custom"` without `speed_kmh` succeeds with `201`.
- Weight journey: `POST /api/v1/weights` (4 entries across 14 days + same-day update) → `GET /api/v1/weights` returns chronological EWMA `trend_weight_kg` → `GET /api/v1/weights/forecast` returns `model_mode == "hybrid_trend"` and 13 weekly points → `POST /api/v1/weights/simulate` with `daily_walks_count=2, daily_snacks_count=1` produces strictly lower `week_12_kg` than `baseline_kg` and positive `extra_daily_kcal`.
- Cross-user isolation: User B gets `404` trying to delete User A's exercise log or weight log, and sees empty lists on `GET /api/v1/exercises/logs` and `GET /api/v1/weights`.

- [ ] **Step 2: Run tests to verify failure**

Run: `backend/.venv/bin/pytest backend/tests/integration/test_health_flows.py -v`
Expected: FAIL (`404 Not Found` on unmounted endpoints).

- [ ] **Step 3: Implement `guidance.py`, `exercises.py`, `weights.py`, schemas, and router wiring in `main.py`**

Helper `require_profile(db, user_id)` raises `AppError(409, "PROFILE_REQUIRED", "Complete your profile to personalize your plan.")`. Server computes `computed_met`, `met_minutes`, and `estimated_kcal` using latest logged weight falling back to `profile.starting_weight_kg`. Return `200` on idempotent `external_event_id` replay, `201` on newly inserted log.

- [ ] **Step 4: Run full backend test suite to verify pass**

Run: `backend/.venv/bin/pytest backend/tests -v`
Expected: All unit + integration tests PASS.

- [ ] **Step 5: Commit**

```bash
git add backend/app/api/v1 backend/app/main.py backend/tests/integration/test_health_flows.py
git commit -m "feat(backend): add guidance, micro-exercise, and weight forecast REST APIs

Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```

---

### Task 7: Frontend Scaffold, Luminous Day Glass Design System & Typed API Client

**Files:**
- Create: `frontend/package.json`, `frontend/tsconfig.json`, `frontend/vite.config.ts`, `frontend/index.html`
- Create: `frontend/src/theme/glass.css`
- Create: `frontend/src/components/GlassPrimitives.tsx`
- Create: `frontend/src/api/types.ts`
- Create: `frontend/src/api/client.ts`
- Create: `frontend/src/context/AuthContext.tsx`
- Create: `frontend/src/test/setup.ts`
- Test: `frontend/src/__tests__/apiClient.test.ts`
- Test: `frontend/src/__tests__/glassPrimitives.test.tsx`

**Interfaces:**
- Consumes: Backend `/api/v1` OpenAPI contracts from Tasks 5–6 (proxied via Vite `/api -> http://127.0.0.1:8000`).
- Produces:
  - `frontend/src/theme/glass.css`: Luminous Day Glass CSS custom properties, drifting aurora mesh & 3 orbs, `.glass-panel`, `.glass-pill-nav`, `.glass-cta`, `Plus Jakarta Sans` + `Inter` typography, and `@media (prefers-reduced-motion: reduce)` disabling ambient animations.
  - `frontend/src/components/GlassPrimitives.tsx`: `AuroraShell`, `GlassCard`, `GlassButton`, `GlassNav` (floating glass pill nav with links `Today`, `Pace Studio`, `Quick Moves`, `Weight Forecast` + user badge + Sign Out).
  - `frontend/src/api/types.ts`: TypeScript interfaces matching all `/api/v1` DTOs.
  - `frontend/src/api/client.ts`: `apiClient` methods (`register`, `login`, `refresh`, `me`, `getProfile`, `putProfile`, `getGuidanceToday`, `getCatalog`, `recommendExercises`, `listExerciseLogs`, `logExercise`, `deleteExerciseLog`, `listWeights`, `logWeight`, `deleteWeight`, `getForecast`, `simulateForecast`) + `ApiClientError(status, code, message)` + automatic single-retry refresh on `401`.
  - `frontend/src/context/AuthContext.tsx`: `AuthProvider`, `useAuth()` exposing `user`, `isLoading`, `login`, `register`, `logout`, `refreshMe`.

- [ ] **Step 1: Initialize `frontend/` with Vite React-TS, Tailwind CSS v4, Framer Motion, Lucide, React Router, and Vitest**

Configure `vite.config.ts` with React plugin, Tailwind plugin, `/api` dev proxy to `http://127.0.0.1:8000`, and `test: { environment: 'jsdom', setupFiles: './src/test/setup.ts', globals: true }`. Include Google Fonts (`Plus Jakarta Sans` & `Inter`) in `index.html`.
Run:
```bash
cd frontend && npm install
```
Expected: `node_modules` installed cleanly, `npx vitest --version` prints version.

- [ ] **Step 2: Write failing tests in `frontend/src/__tests__/apiClient.test.ts` and `frontend/src/__tests__/glassPrimitives.test.tsx`**

Key assertions:
- `apiClient.getGuidanceToday()` retries once after calling `/api/v1/auth/refresh` when the initial call returns `401`, and throws `ApiClientError` with parsed `error.code` (`"PROFILE_REQUIRED"`) on `409`.
- `GlassNav` renders consumer links (`Today`, `Pace Studio`, `Quick Moves`, `Weight Forecast`) and contains zero developer/library terms (`Framer`, `FastAPI`, `SQLAlchemy`, `React`).

- [ ] **Step 3: Run tests to verify failure**

Run: `cd frontend && npm test -- --run`
Expected: FAIL (`Cannot find module`).

- [ ] **Step 4: Implement `glass.css`, `GlassPrimitives.tsx`, `api/types.ts`, `api/client.ts`, and `context/AuthContext.tsx`**

Match Spec §4.1 visual tokens verbatim (`#DCFCE7 -> #E0F2FE -> #FEF3C7`, `rgba(255,255,255,0.62)`, `backdrop-filter: blur(22px) saturate(165%)`, ink `#0B1F1C`, CTA `#059669 -> #0284C7`, energy `#EA580C`). Wrap animations in Framer Motion `<MotionConfig reducedMotion="user">` inside `AuroraShell`.

- [ ] **Step 5: Run tests to verify pass**

Run: `cd frontend && npm test -- --run`
Expected: All tests PASS.

- [ ] **Step 6: Commit**

```bash
git add frontend
git commit -m "feat(frontend): scaffold React app, Luminous Day Glass theme, and typed API client

Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```

---

### Task 8: Landing / Auth & 30-Second Personalized Onboarding Flow

**Files:**
- Create: `frontend/src/pages/LandingAuthPage.tsx`
- Create: `frontend/src/pages/OnboardingPage.tsx`
- Create: `frontend/src/App.tsx`
- Create: `frontend/src/main.tsx`
- Test: `frontend/src/__tests__/onboarding.test.tsx`

**Interfaces:**
- Consumes: `GlassPrimitives.tsx`, `AuthContext.tsx`, `apiClient.putProfile`.
- Produces:
  - `LandingAuthPage`: Grand sunlit hero (*"Small daily moves, scientifically timed for your body"*) with animated preview badge + Sign Up / Sign In glass card.
  - `OnboardingPage`: 2-step animated glass wizard (Step 1: Name, Age, Sex, Height cm, Current Weight kg, Target Weight kg; Step 2: Primary Goal cards, Daily Lifestyle, Optional Breakfast/Lunch/Dinner times with defaults `08:30 / 13:30 / 20:00`). Pre-fills existing profile values when reopened via the user badge in `GlassNav` so users can edit their profile anytime.
  - `App.tsx`: React Router setup with `<ProtectedRoute>` enforcing `/auth` when signed out and `/onboarding` when `user.has_profile === false`.

- [ ] **Step 1: Write failing tests in `frontend/src/__tests__/onboarding.test.tsx`**

Key assertions:
- Submitting Step 1 with missing name or invalid age (`age=10`) shows friendly inline error and stays on Step 1.
- Completing Step 1 (`Aarav`, `36`, `male`, `172`, `78`, `72`) advances to Step 2; selecting `"Steady Weight Loss"` and clicking `"Build My Daily Plan"` calls `apiClient.putProfile` with exact numeric payload and navigates to `/today`.

- [ ] **Step 2: Run tests to verify failure**

Run: `cd frontend && npm test -- --run src/__tests__/onboarding.test.tsx`
Expected: FAIL (`Cannot find module`).

- [ ] **Step 3: Implement `LandingAuthPage.tsx`, `OnboardingPage.tsx`, `App.tsx`, and `main.tsx`**

Create clean placeholder route targets for `/today`, `/pace`, `/moves`, `/weight` (replaced in Tasks 9–11) so `App.tsx` compiles and routes cleanly immediately.

- [ ] **Step 4: Run tests to verify pass**

Run: `cd frontend && npm test -- --run`
Expected: All tests PASS.

- [ ] **Step 5: Commit**

```bash
git add frontend/src
git commit -m "feat(frontend): add Luminous Day Glass landing/auth and 30-second onboarding wizard

Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```

---

### Task 9: Animated Movement SVGs, Guided Micro-Exercise Timer & Pace Studio

**Files:**
- Create: `frontend/src/components/AnimatedWalker.tsx`
- Create: `frontend/src/components/MicroMoveFigure.tsx`
- Create: `frontend/src/components/GuidedTimerModal.tsx`
- Create: `frontend/src/pages/PaceStudioPage.tsx`
- Modify: `frontend/src/App.tsx` (wire `/pace` to `PaceStudioPage`)
- Test: `frontend/src/__tests__/paceStudioAndTimer.test.tsx`

**Interfaces:**
- Consumes: `GlassPrimitives.tsx`, `apiClient.getGuidanceToday`, `apiClient.logExercise`, `api/types.ts`.
- Produces:
  - `AnimatedWalker({ speedKmh, cadenceSpm, paused })`: SVG walking figure whose CSS stride duration (`60 / (cadenceSpm / 2)` sec), ground dash speed, and pulsing cadence ring scale smoothly with `speedKmh` and pause cleanly when `paused=true`.
  - `MicroMoveFigure({ exerciseSlug, paused })`: Distinct smooth animated SVG motion for `stair_snack`, `air_squats`, `soleus_calf`, `standing_march`, and `desk_mobility` (delegates walking slugs to `AnimatedWalker`).
  - `GuidedTimerModal({ session, onClose, onLogged })`: Glass overlay with animated circular countdown ring, `MicroMoveFigure`, live ticking calories, Pause/Resume, and `"Finish & Save Move"`. Persists active session (`startedAt`, `elapsedSec`, `session`) to `localStorage` under key `walkwise_active_timer_v1`.
  - `PaceStudioPage`: Interactive walking pace & small-move impact studio letting users toggle between Stroll / Steady / Brisk ★ / Power / 3-Min Stairs / 5-Min Squats (plus custom speed slider `3.0–7.0 km/h`) with animated walker, live kcal/10m bar, time-to-100-kcal bar, talk-test cue, and 1-tap `"Start This Move"` launching `GuidedTimerModal`.

- [ ] **Step 1: Write failing tests in `frontend/src/__tests__/paceStudioAndTimer.test.tsx`**

Key assertions:
- `PaceStudioPage` renders the user's personalized pace ladder; clicking `"Power Walk"` updates the displayed speed (`6.4 km/h`), cadence label, and talk-test cue live.
- **Review Focus #5 (Timer reload persistence & failed-log retry):**
  - Seeding `localStorage["walkwise_active_timer_v1"]` with an in-progress 10-min brisk walk and mounting `GuidedTimerModal` restores the remaining time instead of resetting to 10:00.
  - When `apiClient.logExercise` rejects on first `"Finish & Save Move"` click, the modal displays a friendly retry error banner, keeps the completed state intact, and succeeds on the second click (clearing `localStorage["walkwise_active_timer_v1"]` and invoking `onLogged`).

- [ ] **Step 2: Run tests to verify failure**

Run: `cd frontend && npm test -- --run src/__tests__/paceStudioAndTimer.test.tsx`
Expected: FAIL (`Cannot find module`).

- [ ] **Step 3: Implement `AnimatedWalker.tsx`, `MicroMoveFigure.tsx`, `GuidedTimerModal.tsx`, `PaceStudioPage.tsx`, and wire `/pace` in `App.tsx`**

Keep all user-facing copy everyday and encouraging. Clear `walkwise_active_timer_v1` only after `apiClient.logExercise` resolves or user explicitly discards.

- [ ] **Step 4: Run tests to verify pass**

Run: `cd frontend && npm test -- --run`
Expected: All tests PASS.

- [ ] **Step 5: Commit**

```bash
git add frontend/src
git commit -m "feat(frontend): add animated movement SVGs, resilient guided timer, and Pace Studio

Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```

---

### Task 10: Today Dashboard, Quick Moves Recommender & Science Drawer

**Files:**
- Create: `frontend/src/components/WeeklyHabitRing.tsx`
- Create: `frontend/src/components/ScienceDrawer.tsx`
- Create: `frontend/src/pages/TodayPage.tsx`
- Create: `frontend/src/pages/QuickMovesPage.tsx`
- Modify: `frontend/src/App.tsx` (wire `/today` and `/moves`)
- Test: `frontend/src/__tests__/todayAndQuickMoves.test.tsx`

**Interfaces:**
- Consumes: `GlassPrimitives.tsx`, `AnimatedWalker.tsx`, `MicroMoveFigure.tsx`, `GuidedTimerModal.tsx`, `apiClient.{getGuidanceToday,recommendExercises,listExerciseLogs,logExercise,deleteExerciseLog,logWeight}`.
- Produces:
  - `WeeklyHabitRing({ summary })`: Animated SVG ring showing `weekly_goal_pct`, active days & streak, 5 plain-English habit bars (*Goal & Move Variety*, *Effort Level*, *Right Timing*, *Walking Pace*, *Habit Consistency*), and the highlighted `simplest_next_win` nudge.
  - `ScienceDrawer({ open, onClose, science })`: Slide-over frosted glass drawer opened only when user clicks *"How we calculate this"*, displaying weekly MET-minutes, WHO 500–1000 MET-min progress bar, and the PITSS ↔ FITT-VP ↔ MET pillar breakdown.
  - `TodayPage`: Grand hero spotlighting the `next_up` daily move with `AnimatedWalker` + `"Start Guided Move"` CTA, 4-slot Daily Movement Plan timeline (1-tap Start or Quick Log), `WeeklyHabitRing`, compact `"Log Today's Weight"` glass widget, and `"How we calculate this"` drawer trigger.
  - `QuickMovesPage`: `"How many minutes do you have?"` pills (`2m`, `5m`, `10m`, `15m`) + Timing window pills (`After Meal`, `Desk Break`, `Fasted`) + Low-impact toggle → Top 3 personalized micro-exercise glass cards with `"Start Timer"` & `"Quick Log"` + recent activity history list with delete.

- [ ] **Step 1: Write failing tests in `frontend/src/__tests__/todayAndQuickMoves.test.tsx`**

Key assertions:
- `TodayPage` displays the featured `next_up` move, all 4 daily windows, the Weekly Progress Ring, all 5 plain-English habit bars, and hides raw `"PITSS"` / `"MET-min"` text until the user clicks `"How we calculate this"`, which opens `ScienceDrawer` showing the exact weekly MET-minutes and PITSS/FITT breakdown.
- Submitting the inline `"Log Today's Weight"` widget calls `apiClient.logWeight` and displays confirmation feedback.
- `QuickMovesPage` defaults to `5m` / `Desk Break`, calls `apiClient.recommendExercises` when clicking `2m` or `10m` or toggling low-impact, and clicking `"Quick Log"` calls `apiClient.logExercise` and refreshes recent logs.

- [ ] **Step 2: Run tests to verify failure**

Run: `cd frontend && npm test -- --run src/__tests__/todayAndQuickMoves.test.tsx`
Expected: FAIL (`Cannot find module`).

- [ ] **Step 3: Implement `WeeklyHabitRing.tsx`, `ScienceDrawer.tsx`, `TodayPage.tsx`, `QuickMovesPage.tsx`, and wire routes in `App.tsx`**

Ensure primary view stays completely clean and consumer-friendly; keep all 5 habit bars synced with backend `weekly_summary.pillars`.

- [ ] **Step 4: Run tests to verify pass**

Run: `cd frontend && npm test -- --run`
Expected: All tests PASS.

- [ ] **Step 5: Commit**

```bash
git add frontend/src
git commit -m "feat(frontend): add Today dashboard, Quick Moves recommender, and Science Drawer

Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```

---

### Task 11: Weight Forecast Lab, What-If Simulator & End-to-End Verification

**Files:**
- Create: `frontend/src/components/ForecastChart.tsx`
- Create: `frontend/src/pages/WeightForecastPage.tsx`
- Modify: `frontend/src/App.tsx` (wire `/weight` and default `/` redirect)
- Create: `scripts/dev.sh`
- Test: `frontend/src/__tests__/weightForecast.test.tsx`

**Interfaces:**
- Consumes: `GlassPrimitives.tsx`, `apiClient.{listWeights,logWeight,deleteWeight,getForecast,simulateForecast}`.
- Produces:
  - `ForecastChart({ history, forecast, targetWeightKg })`: Responsive Luminous Day Glass SVG chart plotting raw weigh-in dots, blue EWMA trend line, dashed baseline curve, emerald adaptation curve, shaded confidence band, and orange target-weight reference line.
  - `WeightForecastPage`: Weight Check-in glass form (date + weight kg + optional note), `ForecastChart`, **What-If Small Move Simulator** sliders (`daily_walks_count: 0..3`, `walk_speed_kmh: 3.5..6.4`, `daily_snacks_count: 0..4`, `snack_slug`) calling `apiClient.simulateForecast` (debounced 150ms), 4 / 8 / 12-week summary tiles, wellness disclaimer, optional `safety_note` banner, and recent weigh-in history list with delete.
  - `scripts/dev.sh`: Executable bash script launching FastAPI (`uvicorn app.main:app --reload --port 8000`) and Vite (`npm run dev -- --port 5173`) with clean `SIGINT` trap.

- [ ] **Step 1: Write failing tests in `frontend/src/__tests__/weightForecast.test.tsx`**

Key assertions:
- `WeightForecastPage` renders historical weigh-ins, 4/8/12-week projection tiles, and the wellness disclaimer.
- Adjusting the `"Post-Meal Brisk Walks"` slider calls `apiClient.simulateForecast` and updates the displayed 12-week predicted weight and `+kcal/day` badge.
- Submitting a new weigh-in calls `apiClient.logWeight` and reloads the forecast.

- [ ] **Step 2: Run tests to verify failure**

Run: `cd frontend && npm test -- --run src/__tests__/weightForecast.test.tsx`
Expected: FAIL (`Cannot find module`).

- [ ] **Step 3: Implement `ForecastChart.tsx`, `WeightForecastPage.tsx`, route wiring in `App.tsx`, and `scripts/dev.sh`**

Make `scripts/dev.sh` executable (`chmod +x scripts/dev.sh`).

- [ ] **Step 4: Run complete verification suite (backend + frontend + typecheck + production build + live smoke check)**

Run:
```bash
backend/.venv/bin/pytest backend/tests -v
(cd frontend && npm test -- --run && npx tsc --noEmit && npm run build)
```
Then boot FastAPI + Vite briefly in verification mode, confirm `GET http://127.0.0.1:8000/api/v1/health` returns `200`, inspect the running Luminous Day Glass app via browser tool (or `curl`) to verify auth, onboarding, Today, Pace Studio, Quick Moves, and Weight Forecast render with zero console errors, then shut down dev servers cleanly.
Expected: 100% tests passing, zero TypeScript errors, clean Vite production build, healthy live API + UI smoke verification.

- [ ] **Step 5: Commit**

```bash
git add frontend/src scripts/dev.sh
git commit -m "feat(frontend): add Weight Forecast Lab, What-If simulator, and dev runner

Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```
