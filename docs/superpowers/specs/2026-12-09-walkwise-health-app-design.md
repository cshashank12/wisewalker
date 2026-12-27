# WalkWise — Web-Based Health & Micro-Exercise App Design Specification

**Date:** 2026-12-09  
**Status:** Draft for User Review  
**Scope:** Phase 1 — Multi-User Public Web Application (React + Python/FastAPI)

---

## 1. Purpose, Audience & Scope

### 1.1 Intended Outcome
WalkWise is a multi-user, public consumer health web application designed for everyday people. It takes a person's age, weight, height, sex, goal, and daily meal rhythm, and turns exercise science into **warm, animated, immediately actionable daily direction**:
- **When to move** (meal-anchored daily windows, especially post-meal walking windows)
- **How fast to walk & how it should feel** (personalized pace ladder with real calorie impact and talk-test cues)
- **Which tiny, effective exercises deliver maximum return in 2–15 minutes** (zero gym required)
- **Where their weight is heading** based on regular weigh-ins and logged activity, with an interactive "What-If" simulator showing how small daily habits bend their 12-week forecast

### 1.2 Scientific Foundation (Engine Under the Hood)
Three frameworks work together invisibly inside the Python domain engine to power every recommendation, pace target, habit score, and calorie/weight calculation:
- **PITSS** (*Purpose, Intensity, Timing, Speed, Sustainability*) — everyday walking and post-meal metabolic habit lens
- **FITT-VP** (*Frequency, Intensity, Time, Type, Volume, Progression*) — established exercise physiology prescription model
- **MET** (*Metabolic Equivalent of Task*) — standardized physiological energy expenditure unit anchored to the Compendium of Physical Activities and the ACSM walking metabolic equation

**UX Principle:** General users are never forced to study clinical acronyms or equations. Primary screens speak in clear, encouraging everyday language (*"Brisk Walk at 5.4 km/h — can talk, can't sing"*). Curious users can open an optional **"How we calculate this"** drawer to inspect their exact MET-minutes, WHO 500–1000 MET-min benchmark, and PITSS/FITT breakdown.

### 1.3 Phase Boundaries (Explicitly In Scope vs. Deferred)
- **In Scope (Phase 1 Web App):**
  - Multi-user accounts with email/password registration and JWT authentication
  - 30-second personalized onboarding (demographics, body metrics, goal, lifestyle baseline, optional typical meal times)
  - Grand animated **Luminous Day Glass** consumer web experience (no technical or library jargon in UI copy)
  - Personalized Daily Movement Plan, Interactive Pace Studio with live animated walking figure, Smallest-Effective-Dose micro-exercise catalog & recommender, animated guided exercise timer, and 1-tap exercise logging with **timing tags**
  - Regular weight reporting, EWMA trend smoothing, physiological weight forecasting (4 / 8 / 12 weeks), confidence band, and interactive "What-If" micro-exercise simulator
- **Explicitly Deferred (Future Versions):**
  - Food, calorie, and macro tracking
  - Blood glucose logging
  - **Phase 2 Android App** with automatic activity/step/speed detection — Phase 1 builds a clean versioned REST API (`/api/v1/...`) and extensible activity-log schema (`source`, `cadence_spm`, `external_event_id`) so Phase 2 connects to the same backend without schema rewrites

---

## 2. System Architecture

WalkWise uses a **Modular Monolith Backend (Python / FastAPI)** paired with a **Vite React TypeScript SPA**, keeping Python as the single source of truth for all health calculations (so both the Phase 1 web app and Phase 2 Android app consume identical science).

```
Health/
├── backend/
│   ├── app/
│   │   ├── main.py                  # FastAPI entrypoint, CORS, exception handlers, router mount
│   │   ├── config.py                # Pydantic settings (DATABASE_URL, JWT secrets, CORS origins)
│   │   ├── domain/                  # Pure Python scientific engine (ZERO FastAPI/SQLAlchemy imports)
│   │   │   ├── types.py             # Immutable dataclasses & domain enums
│   │   │   ├── met_engine.py        # Micro-exercise catalog, ACSM speed-to-MET, kcal & MET-min
│   │   │   ├── pitss_fitt.py        # Unified PITSS × FITT-VP × MET scoring & plain-English nudges
│   │   │   ├── recommender.py       # Daily Movement Plan builder & micro-exercise ranker
│   │   │   └── weight_predictor.py  # Mifflin-St Jeor BMR/TDEE, EWMA smoother, Hall adaptation & simulator
│   │   ├── storage/                 # SQLAlchemy 2.0 ORM, session factory, repositories
│   │   │   ├── database.py          # SQLite default locally; PostgreSQL via DATABASE_URL
│   │   │   ├── models.py            # User, UserProfile, ExerciseLog, WeightLog
│   │   │   └── repositories.py      # Strictly user-scoped persistence operations
│   │   ├── security/
│   │   │   └── auth.py              # Argon2 password hashing (pwdlib), JWT access & refresh tokens, auth dependency
│   │   └── api/v1/                  # Versioned REST routers + Pydantic v2 schemas
│   │       ├── schemas.py           # Request/response contracts & validation bounds
│   │       ├── auth.py              # /register, /login, /refresh, /me
│   │       ├── profile.py           # GET/PUT /profile
│   │       ├── guidance.py          # GET /guidance/today
│   │       ├── exercises.py         # /catalog, /recommend, /logs CRUD
│   │       └── weights.py           # /weights CRUD, /forecast, /simulate
│   ├── alembic/                     # Schema migrations
│   └── tests/
│       ├── unit/                    # Pure domain science tests
│       └── integration/             # Full HTTP API & user-isolation tests
└── frontend/
    ├── src/
    │   ├── theme/                   # Luminous Day Glass CSS tokens, aurora backdrop, glass primitives
    │   ├── components/              # GlassNav, AnimatedWalker, MicroMoveSvg, GuidedTimerModal,
    │   │                            # DailyWindowCard, WeeklyHabitRing, ForecastChart, ScienceDrawer
    │   ├── pages/                   # LandingAuthPage, OnboardingPage, TodayPage,
    │   │                            # PaceStudioPage, QuickMovesPage, WeightForecastPage
    │   ├── api/                     # Typed API client with automatic single-retry JWT refresh
    │   └── __tests__/               # Vitest + React Testing Library tests
    └── package.json
```

### Module Isolation Contract
- `backend/app/domain/` imports only Python standard library modules (`math`, `datetime`, `dataclasses`, `enum`, `typing`). Every function is deterministic, pure, and testable without a database or HTTP server.
- `backend/app/storage/repositories.py` accepts `user_id` on every read/write/delete method so cross-tenant isolation is enforced at the storage boundary.
- `backend/app/api/v1/` performs request validation, invokes repositories + domain engines, and returns typed DTOs.

---

## 3. Unified Scientific Engine (`backend/app/domain/`)

### 3.1 MET & Speed Engine (`met_engine.py`)

#### Curated Micro-Exercise Catalog (10 Phase-1 Activities)
| Slug | Display Name | Category | Default Min | Base MET | Speed-Driven? | Best Timing Windows | Talk-Test Cue |
|---|---|---|---|---:|---|---|---|
| `walk_stroll` | Gentle Stroll | `walk` | 10 | 2.7 | Yes (3.5 km/h) | `post_dinner`, `post_breakfast` | Relaxed — easy full conversation |
| `walk_steady` | Steady Walk | `walk` | 10 | 3.3 | Yes (4.5 km/h) | `post_breakfast`, `post_dinner` | Comfortable pace, steady breathing |
| `walk_brisk` | Brisk Walk | `walk` | 10 | 4.3 | Yes (5.4 km/h) | `post_lunch`, `post_dinner`, `fasted` | Can speak sentences, can't sing |
| `walk_power` | Power Walk | `walk` | 12 | 5.0 | Yes (6.4 km/h) | `fasted`, `post_lunch` | Pumping arms, short phrases only |
| `walk_indoor` | Indoor Pacing Walk | `walk` | 8 | 3.1 | Yes (4.2 km/h) | `post_lunch`, `post_dinner`, `desk_break` | Rainy-day home/office loop |
| `stair_snack` | Stair Climb Snack | `micro_burst` | 3 | 8.0 | No | `desk_break`, `fasted` | Warm legs, light puff — 3 min max return |
| `air_squats` | Air Squat Micro-Set | `micro_burst` | 5 | 5.0 | No | `desk_break`, `post_lunch` | Steady controlled reps, thighs warm |
| `soleus_calf` | Wall Sit & Calf Raises | `micro_burst` | 4 | 3.5 | No | `desk_break`, `post_lunch`, `post_dinner` | Low-impact calf burn, quiet & seated/wall friendly |
| `standing_march` | Standing March & Arm Swing | `micro_burst` | 4 | 3.8 | No | `desk_break`, `post_breakfast` | High knees, brisk rhythm beside desk |
| `desk_mobility` | Desk Spine & Hip Reset | `mobility` | 5 | 2.3 | No | `desk_break`, `post_dinner` | Gentle stretch, restores posture & circulation |

#### Exact Formulas
1. **Compendium-Calibrated Walking Speed-to-MET + ACSM Grade Adjustment** (when `speed_kmh` is provided; optional `incline_pct`, default `0.0`):
   - `v = speed_kmh * 1000.0 / 60.0` (meters per minute)
   - For walking (`speed_kmh <= 7.5`): flat `base_met` is computed via piecewise linear interpolation across published Compendium of Physical Activities walking anchor points: `(2.0 km/h -> 2.0)`, `(3.2 -> 2.5)`, `(3.5 -> 2.7)`, `(4.5 -> 3.3)`, `(5.4 -> 4.3)`, `(6.4 -> 5.0)`, `(7.2 -> 7.0)`, `(7.5 -> 7.5)` — then adds the ACSM incline term `incline_met = (1.8 * v * (incline_pct / 100.0)) / 3.5`, giving `met = base_met + incline_met`. (This matches empirical brisk-walking energy cost accurately while preserving exact ACSM grade physics.)
   - For jogging/fast (`speed_kmh > 7.5`): ACSM running equation `vo2 = 3.5 + 0.2 * v + 0.9 * v * (incline_pct / 100.0)`, `met = vo2 / 3.5`.
   - Final value: `round(clamp(met, 1.5, 18.0), 2)`.
2. **Estimated Walking Cadence (for animated walker & user pacing cue):**
   - `cadence_spm = round(clamp(70 + (speed_kmh - 2.5) * 16, 75, 155))`
3. **Session Dose & Calories:**
   - `met_minutes = round(met * duration_min, 1)`
   - `estimated_kcal = round(met * weight_kg * (duration_min / 60.0), 1)`
   - `minutes_per_100_kcal = round(100.0 / (met * weight_kg / 60.0), 1)`
4. **Intensity Zone Classification:**
   - `light`: `met < 3.0`
   - `moderate`: `3.0 <= met < 6.0`
   - `vigorous`: `met >= 6.0`

### 3.2 Unified PITSS × FITT-VP × MET Scorer (`pitss_fitt.py`)

Evaluates the user's trailing 7-day `exercise_logs` against personalized targets:

| PITSS Pillar | FITT-VP Counterpart | Plain-English UI Label | 0–100 Scoring Rule (Trailing 7 Days) |
|---|---|---|---|
| **P — Purpose** | **Type** | Goal & Move Variety | `70%` goal-aligned session ratio + `30%` modality balance (at least 1 walking + 1 strength/micro-burst session) |
| **I — Intensity** | **Intensity** | Effort Level | Percentage of weekly `met_minutes` earned at `>= 3.0 MET` (moderate or vigorous), scaled so 70%+ moderate/vigorous = 100 |
| **T — Timing** | **Time** | Right Timing | Percentage of sessions tagged in high-value windows (`post_breakfast`, `post_lunch`, `post_dinner`, `desk_break`) with duration `>= 2 min` |
| **S — Speed** | **Intensity (Pace)** | Walking Pace | Ratio of user's average walking speed to their age-adjusted brisk target (`5.4 km/h` if age `< 50`, `5.0 km/h` if `50–64`, `4.5 km/h` if `>= 65`), capped at 100 |
| **S — Sustainability** | **Frequency & Progression** | Habit Consistency | `min(100, round((active_days_last_7 / 5.0) * 100))` + active daily streak counter |

- **Personalized Weekly Target (`who_target_met_minutes`):**
  - Anchored to the WHO 500–1000 MET-min/week guideline and adjusted by sustainability tier (derived from prior 14-day history):
    - `starter` (`< 3` active days/week avg): `500 MET-min/week`
    - `building` (`3–4` active days/week avg): `750 MET-min/week`
    - `optimal` (`>= 5` active days/week avg): `1000 MET-min/week`
  - **Progression Guardrail (FITT-VP):** Recommended daily volume never jumps by more than ~10–15% week-over-week.
    - The tier is read from the 14 completed days *before* today (`today − 14 … today − 1`), so logging a move today can never raise today's target and shrink the ring it was meant to fill.
    - A stepped-up target (`750` / `1000`) is capped at `max(500, min(tier_target, round(prior_week_met_minutes × 1.15)))`, where the prior week is the 7 days just before the scored week (`today − 13 … today − 7`); the `500` starter target always applies in full.
- **Plain-English Coaching Nudge (`simplest_next_win`):**
  - Deterministically selects the user's single easiest high-leverage win based on their weakest pillar and current time of day (e.g., *"Take one 10-min brisk walk (5.4 km/h) 15 min after lunch — adds ~56 kcal and lifts your weekly ring from 74% to 85%."*).

### 3.3 Daily Movement Plan & Smallest-Effective-Dose Recommender (`recommender.py`)

#### Personalized Daily Movement Windows (`GET /api/v1/guidance/today`)
Generated from the user's profile (`age`, current `weight_kg`, `primary_goal`, `breakfast_time`, `lunch_time`, `dinner_time`; defaults `08:30`, `13:30`, `20:00`):
1. **After Breakfast (`breakfast + 15 min`):** 10-min Steady Walk (`4.5 km/h`) — smooths morning energy
2. **After Lunch (`lunch + 15 min` — ★ Featured Sweet Spot):** 10-min Age-Adjusted Brisk Walk (`5.4` / `5.0` / `4.5 km/h`) — blunts afternoon slump & maximizes post-meal uptake
3. **Afternoon Desk Break (`lunch + 3 hours`):** 3-min Stair Climb Snack (or 4-min Wall Sit & Calf Raises if age `>= 65`) — breaks sitting stiffness in minimum time
4. **After Dinner (`dinner + 15 min`):** 12-min Relaxed Walk (`4.2 km/h`) — aids digestion and evening wind-down

Each slot computes its exact personalized calories, talk-test cue, and status (`done` if any log today matches its `timing_tag`, `next_up` for the earliest remaining slot, `upcoming` for later slots).

#### On-Demand Micro-Exercise Ranker (`POST /api/v1/exercises/recommend`)
Given `available_minutes` (`2–30`), `timing_tag`, and optional `low_impact_only` flag:
- Filters exercises feasible within `available_minutes` (and excluding high-impact moves if `low_impact_only=true`). Users aged `>= 65` always get joint-safe picks, matching their daily plan: no high-impact moves (e.g. `stair_snack`) and no walk faster than their age-adjusted brisk target (`4.5 km/h`, so `walk_power` is left out).
- Scores each candidate (`0–100`):
  - `purpose_fit` (`0.30`): alignment with user's `primary_goal`
  - `timing_fit` (`0.30`): favors gentle/brisk walks & soleus/calf moves right after meals (`post_breakfast`, `post_lunch`, `post_dinner`); favors stair/squat/march micro-bursts for `desk_break` and `fasted`
  - `met_efficiency` (`0.25`): normalized `met` value capped safely for the timing window
  - `sustainability_fit` (`0.15`): favors doable durations matching the user's sustainability tier
- Returns top 3 recommendations with personalized `duration_min`, `target_speed_kmh` (for walks), `estimated_kcal`, `talk_test_cue`, and a 1-line plain-English `why_this_works` explanation.

### 3.4 Hybrid Scientific Weight Prediction Engine (`weight_predictor.py`)

1. **Physiological Baseline (Day 1 Ready):**
   - **Mifflin-St Jeor BMR:** `10 * weight_kg + 6.25 * height_cm - 5 * age + sex_offset` (`+5` male, `-161` female, `-78` unspecified)
   - **Baseline TDEE:** `BMR * multiplier` (`1.2` sedentary, `1.375` lightly_active, `1.55` moderately_active)
2. **Noise-Proof Weight Trend (EWMA):**
   - Chronological weight logs are smoothed with `alpha = 0.25`: `trend[i] = 0.25 * raw[i] + 0.75 * trend[i - 1]`.
   - If no weight logs exist yet, seeds from `profile.starting_weight_kg`.
3. **Cold-Start vs. Empirical Trend Blending:**
   - **Recent logged exercise burn (`recent_ex_kcal`):** average daily `estimated_kcal` from `exercise_logs` over the trailing 14 days (divided by `min(14, max(1, days_since_first_log))`, capped to active reporting window; `0` if none logged).
   - **Cold-start mode** (`< 4` weight check-ins OR span `< 10` days): `w_obs = 0.0`, `base_drift = 0.0`, `model_mode = "cold_start"`. Forecast compares baseline (0 extra exercise) against current logged exercise pace + any simulated what-if habits.
   - **Hybrid empirical mode** (`>= 4` check-ins AND span `>= 10` days): computes least-squares slope `s_kg_day` over trailing 28 days of EWMA trend weights (clamped to `[-0.20, +0.20] kg/day`), converts to `observed_net_kcal = s_kg_day * 7700.0`, infers underlying non-exercise baseline drift `base_drift = observed_net_kcal + recent_ex_kcal`, and sets blend weight `w_obs = min(0.85, checkins_in_window / 14.0)`.
4. **Hall-Inspired Dynamic Metabolic Adaptation Simulation (Days 1..84):**
   - Starting at `W = W_0` (`current_trend_weight_kg`), for each day `d = 1..84`:
     - `adaptation_kcal = 22.0 * (W_0 - W)` (models resting & non-resting metabolic adaptation of ~22 kcal/day per kg body-weight change)
     - `daily_net_kcal = (w_obs * base_drift) - (recent_ex_kcal + simulated_extra_kcal) + adaptation_kcal`
     - `W = clamp(W + daily_net_kcal / 7700.0, min_safe_weight_kg, max_safe_weight_kg)` where `min_safe_weight_kg = max(35.0, round(18.5 * (height_cm / 100.0) ** 2 * 0.90, 1))` and `max_safe_weight_kg = 300.0`.
   - Runs **two curves** simultaneously:
     - `baseline_series` (`simulated_extra_kcal = 0`, representing current pace)
     - `projected_series` (with `simulated_extra_kcal` from What-If inputs; equals `baseline_series` when no what-if additions are passed)
5. **Confidence Band:**
   - Half-width at week `t` (`t = 0..12`): `half_width(t) = sigma_week * sqrt(t)`.
   - `sigma_week = 0.45 kg` in `cold_start`, tightening smoothly with check-in consistency down to `0.18 kg` (clamped `[0.18, 0.55]`).
6. **Guardrails & Disclaimer:**
   - Every forecast payload includes a plain-English `disclaimer`: *"Informational wellness projection based on your weigh-ins and activity logs — not medical advice."*
   - If projected weekly loss exceeds `1.0 kg/week` or hits `min_safe_weight_kg`, includes a gentle `safety_note`.

---

## 4. Visual Identity & User Experience ("Luminous Day Glass")

### 4.1 Design Language
- **Canvas:** Full-viewport luminous daylight mesh gradient (`#DCFCE7 → #E0F2FE → #FEF3C7`) layered with 3 slowly drifting blurred ambient orbs (emerald, sky-blue, soft sunrise-gold).
- **Frosted Glass Surfaces:** Translucent white panes (`rgba(255, 255, 255, 0.62)`, `backdrop-filter: blur(22px) saturate(165%)`, `1px solid rgba(255, 255, 255, 0.88)` specular edge, soft elevation shadow `0 12px 34px rgba(15, 23, 42, 0.08)`).
- **Typography & Contrast:** `Plus Jakarta Sans` (bold geometric headings) + `Inter` (body & tabular numerals). Primary ink `#0B1F1C` (high-contrast deep forest charcoal), secondary ink `#475569`, primary CTA gradient `#059669 → #0284C7`, energy/goal accent `#EA580C`.
- **Copy Hygiene:** Zero technical/framework/library terminology in consumer-facing UI text.

### 4.2 Signature Animations & Interactions
1. **Animated SVG Walking & Exercise Characters:** Stride cycle speed, arm swing, moving ground line, and pulsing cadence ring dynamically scale to the selected walking speed (`3.5 → 6.4 km/h`) or micro-burst rhythm (stairs, squats, calf raises, desk stretch).
2. **Fluid Page & Card Transitions:** Spring-physics transitions when switching pace modes, checking off daily windows, or bending the 12-week forecast curve with What-If sliders.
3. **Guided Micro-Exercise Timer Modal:** Animated circular countdown ring, live movement SVG, real-time ticking calories burned, pause/resume/complete controls, and gentle completion celebration; persists active timer state in `localStorage` across refreshes.
4. **Accessibility:** Automatically simplifies non-essential motion when `prefers-reduced-motion: reduce` is active.

### 4.3 Core Pages & Navigation (Floating Glass Pill Nav)
1. **Landing / Auth (`/auth`):** Grand sunlit hero explaining the promise (*"Small daily moves, scientifically timed for your body"*) + clean Sign Up / Sign In glass card.
2. **30-Second Onboarding (`/onboarding`):** Two-step glass wizard (Step 1: Name, Age, Sex, Height, Current & Target Weight; Step 2: Goal, Lifestyle, Optional Meal Times) → immediately computes personalized plan.
3. **Today (`/today`):**
   - Hero glass card spotlighting the single best next move right now with live animated figure + **Start Guided Move** CTA
   - 4-slot **Daily Movement Plan** timeline (After Breakfast, After Lunch ★, Afternoon Desk Break, After Dinner) with 1-tap Start / Quick Log
   - **Weekly Progress Ring** + 5 plain-English habit bars (*Goal & Move Variety*, *Effort Level*, *Right Timing*, *Walking Pace*, *Habit Consistency*) + **Simplest Next Win** nudge + compact **Log Today's Weight** quick widget
   - Optional subtle link: *"How we calculate this"* opening the **Science Drawer** (exact MET-min, WHO target, PITSS/FITT breakdown)
4. **Pace Studio (`/pace`):**
   - Full interactive **Walking Pace & Small-Move Impact Stage**: toggle or slide between Casual Stroll, Steady Walk, Brisk Walk ★, Power Walk, 3-Min Stairs, and 5-Min Squats to watch the animated walker speed up live while comparing **calories per 10 min** and **minutes to burn 100 kcal** calibrated to the user's exact weight.
5. **Quick Moves (`/moves`):**
   - *"How many minutes do you have right now?"* pill selector (`2m`, `5m`, `10m`, `15m`) + *"When?"* timing selector (`After Meal`, `Desk Break`, `Fasted`) + low-impact toggle → instant Top 3 personalized micro-exercises with **Start Timer** and **Quick Log** buttons, plus recent activity log history.
6. **Weight Forecast (`/weight`):**
   - Quick Weight Check-in glass form + recent weigh-in history
   - Interactive **12-Week Forecast Chart** (raw weigh-in dots, blue EWMA true trend line, dashed baseline, emerald projected curve, shaded confidence band, orange goal line)
   - **What-If Small Move Simulator** sliders (daily post-meal brisk walks, daily 3-min stair/squat breaks, custom speed selector) showing live 4-, 8-, and 12-week projections.

---

## 5. Data Model (`backend/app/storage/models.py`)

Compatible with **SQLite** (local dev/tests) and **PostgreSQL** (production via `DATABASE_URL` + Alembic migrations).

### `users`
- `id`: `UUID` (PK)
- `email`: `VARCHAR(255)` (unique, indexed, lowercase-normalized)
- `password_hash`: `VARCHAR(255)` (Argon2 via `pwdlib`)
- `created_at`: `TIMESTAMP(timezone=True)`

### `user_profiles`
- `id`: `UUID` (PK)
- `user_id`: `UUID` (FK → `users.id`, unique, cascade delete)
- `display_name`: `VARCHAR(80)`
- `age`: `INTEGER` (13–110)
- `sex`: `VARCHAR(20)` (`male | female | other`)
- `height_cm`: `FLOAT` (90.0–250.0)
- `starting_weight_kg`: `FLOAT` (25.0–300.0)
- `target_weight_kg`: `FLOAT` (25.0–300.0)
- `primary_goal`: `VARCHAR(32)` (`weight_loss | post_meal_balance | daily_habit | cardio_stamina`)
- `lifestyle_level`: `VARCHAR(24)` (`sedentary | lightly_active | moderately_active`)
- `breakfast_time`: `VARCHAR(5)` (HH:MM, default `"08:30"`)
- `lunch_time`: `VARCHAR(5)` (HH:MM, default `"13:30"`)
- `dinner_time`: `VARCHAR(5)` (HH:MM, default `"20:00"`)
- `unit_system`: `VARCHAR(10)` (`metric | imperial`, default `"metric"`)
- `updated_at`: `TIMESTAMP(timezone=True)`

### `exercise_logs` (Phase 2 Android-Ready)
- `id`: `UUID` (PK)
- `user_id`: `UUID` (FK → `users.id`, indexed, cascade delete)
- `exercise_slug`: `VARCHAR(40)` (catalog slug or `"custom"`)
- `exercise_name`: `VARCHAR(100)`
- `category`: `VARCHAR(20)` (`walk | micro_burst | mobility`)
- `duration_min`: `FLOAT` (1.0–300.0)
- `speed_kmh`: `FLOAT` (nullable, 1.0–12.0)
- `incline_pct`: `FLOAT` (default `0.0`, 0.0–25.0)
- `computed_met`: `FLOAT`
- `met_minutes`: `FLOAT`
- `estimated_kcal`: `FLOAT`
- `timing_tag`: `VARCHAR(24)` (`post_breakfast | post_lunch | post_dinner | desk_break | fasted | other`)
- `purpose_tag`: `VARCHAR(32)` (defaults to user's `primary_goal`)
- `started_at`: `TIMESTAMP(timezone=True)` (indexed)
- `ended_at`: `TIMESTAMP(timezone=True)`
- `source`: `VARCHAR(24)` (default `"manual_web"`; ready for `"android_auto"` in Phase 2)
- `cadence_spm`: `INTEGER` (nullable; populated in Phase 2 Android)
- `external_event_id`: `VARCHAR(128)` (nullable; unique constraint on `(user_id, external_event_id)` for idempotent Phase 2 sync)
- `created_at`: `TIMESTAMP(timezone=True)`

### `weight_logs`
- `id`: `UUID` (PK)
- `user_id`: `UUID` (FK → `users.id`, indexed, cascade delete)
- `recorded_date`: `DATE` (unique constraint on `(user_id, recorded_date)` — same-day re-entry updates cleanly so EWMA never double-weights)
- `weight_kg`: `FLOAT` (25.0–300.0)
- `note`: `VARCHAR(200)` (nullable)
- `source`: `VARCHAR(24)` (default `"manual_web"`)
- `created_at`: `TIMESTAMP(timezone=True)`

---

## 6. REST API Contract (`/api/v1`)

All endpoints except `/auth/register`, `/auth/login`, `/auth/refresh`, `/health`, and `/exercises/catalog` require `Authorization: Bearer <access_token>`.

| Method & Path | Purpose | Key Payload / Response Highlights |
|---|---|---|
| `GET /api/v1/health` | Health check | `{ "status": "ok" }` |
| `POST /api/v1/auth/register` | Create user account | `{ email, password }` → `{ access_token, refresh_token, user }` (`201`) |
| `POST /api/v1/auth/login` | Authenticate user | `{ email, password }` → `{ access_token, refresh_token, user }` (`200`) |
| `POST /api/v1/auth/refresh` | Rotate access token | `{ refresh_token }` → `{ access_token, refresh_token }` (`200`) |
| `GET /api/v1/auth/me` | Current user + onboarding status | `{ id, email, has_profile }` |
| `GET /api/v1/profile` | Fetch user profile | Full `UserProfile` + computed `bmr`, `tdee`, `age_target_brisk_kmh` |
| `PUT /api/v1/profile` | Create/update profile (onboarding & settings) | Validated profile fields → updated profile + computed metrics |
| `GET /api/v1/guidance/today` | Personalized Today + Pace Studio + Science Drawer payload | `daily_windows[]`, `pace_ladder[]`, `weekly_summary` (ring %, active days, streak, plain-English pillars, `simplest_next_win`), `science_breakdown` (MET-min, WHO target, PITSS×FITT scores) |
| `GET /api/v1/exercises/catalog` | Full curated micro-exercise catalog | List of 10 catalog definitions with base METs & cues |
| `POST /api/v1/exercises/recommend` | Top 3 micro-exercises for current time/window | `{ available_minutes, timing_tag, low_impact_only }` → ranked recommendations calibrated to user's weight/age |
| `GET /api/v1/exercises/logs` | List user's exercise logs (`?days=30`) | Chronological `ExerciseLog[]` |
| `POST /api/v1/exercises/logs` | Log completed exercise (idempotent on `external_event_id`) | Computes MET, MET-min, and kcal server-side using the user's latest logged `weight_kg` (falling back to `profile.starting_weight_kg`); returns `201` on creation or `200` with the existing row if `(user_id, external_event_id)` already exists |
| `DELETE /api/v1/exercises/logs/{id}` | Delete user's own log | `204` (or `404` if not owned by user) |
| `GET /api/v1/weights` | List user's weight logs (`?days=90`) | Raw logs paired with computed EWMA `trend_weight_kg` |
| `POST /api/v1/weights` | Upsert weigh-in for `recorded_date` | `{ recorded_date, weight_kg, note? }` → saved log + updated EWMA trend |
| `DELETE /api/v1/weights/{id}` | Delete user's own weigh-in | `204` |
| `GET /api/v1/weights/forecast` | Current 12-week weight prediction | Weekly baseline/projected/confidence band, `week_4_kg`, `week_8_kg`, `week_12_kg`, `model_mode`, `disclaimer` |
| `POST /api/v1/weights/simulate` | Live What-If micro-exercise forecast | `{ daily_walks_count, walk_duration_min, walk_speed_kmh, daily_snacks_count, snack_slug }` → instant simulated 12-week series & extra daily kcal |

### Standard Error Envelope
All non-2xx errors return a consistent JSON structure:
```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Human-readable explanation",
    "details": []
  }
}
```

---

## 7. Security, Error Handling & Edge Cases

- **Authentication & Secrets:** Passwords hashed with `pwdlib` using `Argon2Hasher` (`argon2-cffi`). Access tokens expire in 30 minutes; refresh tokens in 14 days, signed with HS256 using an environment-configured `JWT_SECRET` of at least 32 characters (never hardcoded in production; startup fails on a missing or shorter secret).
- **Strict Tenant Isolation:** Every query filters by `user_id == current_user.id`; accessing another user's resource ID returns `404` (never leaking existence).
- **The User's Own Calendar Day:** `GET /guidance/today`, `POST /exercises/recommend`, `GET /exercises/logs`, `GET /weights`, `GET /weights/forecast` and `POST /weights/simulate` accept an optional `?tz_offset_min=` (minutes east of UTC, i.e. JavaScript `-new Date().getTimezoneOffset()`; `-720 … 840`). "Today", done windows, streaks, active days, the weekly ring, day windows and the forecast's exercise burn are then bucketed by the user's local date (UTC when omitted); without `current_time`, the user's clock is derived from it too. The web client always sends it.
- **Profile Required Guard:** Calling `/guidance/today`, `/exercises/recommend`, or `/weights/forecast` before onboarding completes returns `409 PROFILE_REQUIRED`, cleanly routing the frontend to `/onboarding`.
- **Cold-Start Resilience:** Works gracefully with zero exercise logs and zero weight logs by anchoring Day-1 guidance and predictions to `starting_weight_kg` and Mifflin-St Jeor baseline.
- **Same-Day Weight Upsert:** Re-logging weight on the same `recorded_date` updates the existing row rather than duplicating it, preserving EWMA integrity.
- **Input Bounds:** Strict Pydantic validation rejects impossible ages (`<13` or `>110`), weights (`<25` or `>300 kg`), heights (`<90` or `>250 cm`), durations (`<1` or `>300 min`), and walking speeds (`<1.0` or `>12.0 km/h`).
- **Frontend Timer Persistence & Retry:** Active guided timer state saves to `localStorage` so an accidental reload never loses a workout; expired tokens transparently refresh once before prompting re-login.

---

## 8. Testing & Verification Strategy

### Backend (`pytest`)
1. **Pure Domain Unit Tests (`backend/tests/unit/`):**
   - `test_met_engine.py`: ACSM walking MET at 3.5, 4.5, 5.4, 6.4 km/h and incline > 0; calorie burn and minutes-per-100-kcal scaling with body weight; intensity zone boundaries (`<3`, `3–6`, `>=6`).
   - `test_pitss_fitt.py`: 5-pillar scoring across empty logs, beginner logs, optimal logs; age-adjusted brisk targets (`<50`, `50–64`, `65+`); WHO tier thresholds (500 / 750 / 1000 MET-min); deterministic `simplest_next_win` generation.
   - `test_recommender.py`: Daily window generation from custom meal times; `done` vs. `next_up` transitions; post-meal preference for walks/low-impact over intense bursts; `available_minutes` filtering.
   - `test_weight_predictor.py`: Mifflin-St Jeor BMR/TDEE accuracy; EWMA noise rejection on oscillating weigh-ins; cold-start vs. hybrid empirical activation (`>=4` logs over `>=10` days); Hall metabolic adaptation monotonicity & asymptotic convergence (verify loss slows over time vs. naive linear); safe lower weight clamp; confidence band tightening with more check-ins.
2. **API Integration Tests (`backend/tests/integration/`):**
   - End-to-end auth (register, duplicate email `409`, login, refresh, invalid token `401`)
   - Cross-user isolation (User B cannot read or delete User A's profile, exercise logs, or weights)
   - Full user journey: register → onboarding profile → `GET /guidance/today` → `POST /exercises/recommend` → `POST /exercises/logs` (including idempotent `external_event_id`) → verify updated Weekly Ring & window status → `POST /weights` (including same-day upsert) → `GET /weights/forecast` → `POST /weights/simulate`.

### Frontend (`Vitest` + React Testing Library)
- Onboarding form validation & profile submission
- Pace Studio interactive switching (verifies live speed/calorie/cadence updates on click)
- Guided Timer start, tick/complete, and exercise log submission
- Weight Forecast What-If slider interaction updating 4/8/12-week numbers
- Luminous Day Glass theme & `prefers-reduced-motion` rendering sanity check
