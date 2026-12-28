# WalkWise — Deployment & Services Inventory

> **Purpose:** Complete, shareable reference of every cloud service, database, repository, build pipeline, mobile app config, analytics property, and local environment used by **WalkWise**.  
> **Last Updated:** 2026-12-28  
> **Security Note:** This document contains **no passwords, tokens, private keys, or connection string secrets**. Only resource names, IDs, and public URLs are listed.

---

## 1. Quick Reference Summary

| Component | Service / Platform | Identifier / Live URL | Cost Tier |
|---|---|---|---|
| **Source Code (Monorepo)** | GitHub | `https://github.com/cshashank12/wisewalker` (`main`) | Free |
| **Web Frontend + Backend API** | Google Cloud Run | `https://walkwise-72788759513.us-central1.run.app` (rev `walkwise-00008-lnl`) | Free tier (`₹420/mo` alert) |
| **Public Play Arcade (no login)** | Google Cloud Run | `https://walkwise-72788759513.us-central1.run.app/play` | Included above |
| **Privacy Policy** | Google Cloud Run + APK asset | `https://walkwise-72788759513.us-central1.run.app/privacypolicy.html` | Included above |
| **Cloud Database** | Neon Serverless PostgreSQL | Project `walkwise` (`orange-shadow-99080796`), DB `neondb`, AWS US East 2 | Free tier (1 GB) |
| **Secrets** | Google Secret Manager | `walkwise-jwt-secret`, `walkwise-database-url` | Free tier |
| **Container Builds / Registry** | Cloud Build + Artifact Registry | Project `walkwise-health-app`, region `us-central1` | Free tier |
| **Android App (APK)** | Capacitor 8 + Health Connect | Package `com.walkwise.health` (`minSdk 26`, `targetSdk 36`, sideloaded debug APK) | Free |
| **Android CI Build** | GitHub Actions | `.github/workflows/android-apk.yml` (artifact: `walkwise-debug-apk`) | Free |
| **Analytics** | Google Analytics 4 | Property `WalkWise` (`571749772`), Measurement ID `G-1PLV6KZ96Y` | Free |
| **On-Device Vision Models** | MediaPipe CDN (jsDelivr / GCS) | Loaded on demand client-side; zero video uploaded | Free |

---

## 2. Architecture Overview

```text
GitHub Monorepo (cshashank12/wisewalker)
  ├──► GitHub Actions (android-apk.yml)
  │      └── Builds frontend/android APK → artifact: walkwise-debug-apk
  │
  └──► Manual CLI deploy: gcloud run deploy walkwise --source .
         └── Cloud Build builds multi-stage Dockerfile (node:22-slim → python:3.12-slim)
               └── Artifact Registry → Cloud Run (walkwise, us-central1)
                     ├── FastAPI API (/api/v1/*) ──► Neon PostgreSQL (neondb, SSL)
                     └── Built React/Vite SPA (/*)   + Google Secret Manager
                                                     + ₹420/mo Billing Budget Alert

Clients:
  ├── Web Browser ──► https://walkwise-72788759513.us-central1.run.app
  │                     ├── /play (public, no auth required, Head-Boop Balloons first in Kids)
  │                     └── Signed-in app (/today, /pace, /moves, /weight, /onboarding)
  │
  └── Android App (Capacitor 8 APK: com.walkwise.health)
        ├── Same React UI bundled locally inside APK
        ├── Calls Cloud Run API via VITE_API_BASE_URL
        └── Reads Android Health Connect on-device ──► POST /api/v1/health-sync/daily

Both Web & Android ──► Google Analytics 4 (G-1PLV6KZ96Y, anonymous events, zero PII)
```

---

## 3. Repository & Monorepo Layout

- **GitHub URL:** `https://github.com/cshashank12/wisewalker.git`
- **Default Branch:** `main` (single monorepo for Web, Backend, and Android)
- **Local Path:** `C:\Users\cshas\Desktop\HealthProjects\KidsHospital\walkwise-code\walkwise`
- **Key Folders:**
  - `backend/` — Python 3.12+ / FastAPI modular monolith, SQLite locally, PostgreSQL (`psycopg` + `psycopg-pool`) in cloud, numbered SQL migrations in `backend/migrations/`.
  - `frontend/` — React 19 + TypeScript + Vite 8 SPA (shared between Web and Android).
  - `frontend/vendor/framer-motion/` — Vendored offline stub for `framer-motion`.
  - `frontend/public/privacypolicy.html` — Bundled into both the Web build and Android APK assets.
  - `frontend/android/` — Capacitor 8 native Android wrapper (Health Connect + Camera permissions).
  - `.github/workflows/android-apk.yml` — Automated Android debug APK build workflow.
  - `Dockerfile`, `.dockerignore`, `.gcloudignore`, `cloudbuild.yaml` — Cloud Run single-service container build config.
  - `scripts/dev.ps1` / `scripts/dev.sh` — Local dual-server dev launchers.
  - `scripts/set-cloud-db-secret.ps1` — Helper to save Neon `DATABASE_URL` into Google Secret Manager without echoing credentials.
  - `DEPLOY_CLOUD_RUN.md`, `ANDROID_SETUP.md` — Operational guides.

---

## 4. Google Cloud Platform (Backend + Web Hosting)

- **Project Name / ID:** `WalkWise Health` / `walkwise-health-app`
- **Project Number:** `72788759513`
- **Billing Account ID:** `015498-9C69BC-B9DF42` (currency: `INR`)
- **Runtime Service Account:** `72788759513-compute@developer.gserviceaccount.com`
- **Enabled APIs:**
  - `run.googleapis.com`
  - `cloudbuild.googleapis.com`
  - `artifactregistry.googleapis.com`
  - `secretmanager.googleapis.com`
  - `billingbudgets.googleapis.com`

### 4.1 Cloud Run Service
- **Service Name:** `walkwise`
- **Region:** `us-central1`
- **Latest Deployed Revision:** `walkwise-00008-lnl` (100% traffic)
- **Public URL:** `https://walkwise-72788759513.us-central1.run.app`
- **Authentication:** `--allow-unauthenticated` (public HTTPS; API routes use JWT bearer auth)
- **Container Runtime:**
  - Single service: FastAPI serves `/api/v1/*`, `/privacypolicy.html`, immutable `/assets/*`, and SPA fallback `index.html`.
  - Port: `8080` (`uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8080} --proxy-headers --forwarded-allow-ips='*'`)
  - Resources: `1 vCPU`, `512Mi` memory
  - Scaling: `--min-instances=0`, `--max-instances=2` (scales to zero when idle)
  - Env vars: `STATIC_DIR=/app/static` (set in Dockerfile), `JWT_SECRET` & `DATABASE_URL` (from Secret Manager)
  - Build arg: `VITE_GA_MEASUREMENT_ID="G-1PLV6KZ96Y"` (baked into frontend bundle at image build time)
  - Security headers: `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`

### 4.2 Google Secret Manager
Both secrets use `automatic` replication and grant `roles/secretmanager.secretAccessor` to `72788759513-compute@developer.gserviceaccount.com`:
- `walkwise-jwt-secret` (version `1`) → injected as `JWT_SECRET` (48-byte random URL-safe string; HS256 JWT signing)
- `walkwise-database-url` (version `1`) → injected as `DATABASE_URL` (Neon direct PostgreSQL URL with SSL)

### 4.3 Billing Budget Alert
- **Display Name:** `WalkWise 5 USD Monthly Alert`
- **Budget ID:** `6eef7892-5c8f-4bd2-a3f1-3795b902cfcb`
- **Amount:** `₹420 INR / month` (≈ `\$5 USD`)
- **Scope:** Strictly `projects/72788759513` (`walkwise-health-app`)
- **Alert Thresholds:** 50%, 90%, 100% current spend, and 100% forecasted spend
- **Note:** Email alerts only (does **not** automatically disable billing or shut down Cloud Run).

### 4.4 Redeploy Command (from repo root)
```powershell
$g = "C:\Users\cshas\AppData\Local\Google\Cloud SDK\google-cloud-sdk\bin\gcloud.cmd"
& $g run deploy walkwise `
  --source "C:\Users\cshas\Desktop\HealthProjects\KidsHospital\walkwise-code\walkwise" `
  --project walkwise-health-app `
  --region us-central1 `
  --platform managed `
  --allow-unauthenticated `
  --port 8080 `
  --cpu 1 `
  --memory 512Mi `
  --min-instances 0 `
  --max-instances 2 `
  --set-secrets="JWT_SECRET=walkwise-jwt-secret:latest,DATABASE_URL=walkwise-database-url:latest" `
  --quiet
```

---

## 5. Cloud Database (Neon Serverless PostgreSQL)

- **Provider:** Neon (`https://console.neon.tech`)
- **Plan:** Free tier (1 GB storage, compute scales to zero when idle without deleting data)
- **Project Name / ID:** `walkwise` / `orange-shadow-99080796`
- **Region:** AWS US East 2 (Ohio)
- **Branch:** `production` (`br-bitter-fire-bnw2mlmj`)
- **Database Name:** `neondb`
- **Role Name:** `neondb_owner`
- **Connection Type:** Direct (non-pooled) SSL host — `ep-muddy-violet-bnjvppec.c-10.us-east-2.aws.neon.tech`
- **Why Direct (not pooled):** The backend uses its own `psycopg_pool.ConnectionPool` (`min_size=1, max_size=10`) and runs PostgreSQL advisory locks (`pg_advisory_xact_lock`) for safe concurrent startup migrations.
- **Local Development DB:** Defaults to local SQLite (`backend/walkwise.db`) — never touches production Neon.

### Applied Schema Migrations (`backend/migrations/`)
Migrations run automatically on FastAPI startup and are tracked in `schema_migrations`:
1. `0001_initial_schema.sql` — `users`, `user_profiles`, `exercise_logs`, `weight_logs`
2. `0002_daily_steps.sql` — `daily_steps` (unique per `user_id, recorded_date`)
3. `0003_daily_health_metrics.sql` — `daily_health_metrics` (steps, floors climbed, distance meters, active kcal, avg speed km/h, 24-hour `hourly_steps_json`, unique per `user_id, recorded_date`)

### Key API Route Groups (`/api/v1`)
- `/health`, `/health/ready` — liveness & DB readiness probes (public)
- `/auth/*` — `register`, `login`, `refresh`, `me` (bcrypt + JWT HS256; 30-min access, 14-day refresh)
- `/profile` — `GET`, `PUT` (demographics, goals, meal times, BMR/TDEE)
- `/guidance/today` — daily meal-anchored movement windows, pace ladder, weekly ring, science breakdown
- `/exercises/*` — public `/catalog`, `/recommend`, `/logs` CRUD (idempotent on `external_event_id`)
- `/weights/*` — CRUD, EWMA trend, `/forecast`, `/simulate`
- `/steps` & `/steps/sync` — legacy daily step count list/upsert (mirrored from `health-sync`)
- `/health-sync/daily` — `GET` & `POST` full Health Connect sync (daily metrics + 24-hour step ladder + idempotent import of walking/hiking/running workouts into `exercise_logs`)

### CORS Defaults (`backend/app/config.py`)
`["http://localhost:5173", "http://127.0.0.1:5173", "https://localhost", "http://localhost", "capacitor://localhost"]`

---

## 6. Android App (Capacitor 8 + Health Connect)

- **Distribution Status:** Sideloaded debug APK (not yet published to Google Play Store)
- **App Name / Package ID:** `WalkWise` / `com.walkwise.health`
- **Capacitor Version:** `^8.7.0` (`@capacitor/core`, `@capacitor/android`, `@capacitor/cli`)
- **Health Plugin:** `@capgo/capacitor-health@^8.14.1` (MPL-2.0, Android Health Connect)
- **SDK Versions:** `minSdkVersion = 26` (Android 8.0+), `compileSdkVersion = 36`, `targetSdkVersion = 36`
- **App Version:** `versionCode = 1`, `versionName = "1.0"`
- **API Target (`frontend/.env.android`):**
  - `VITE_API_BASE_URL=https://walkwise-72788759513.us-central1.run.app`
  - `VITE_GA_MEASUREMENT_ID=G-1PLV6KZ96Y`
- **Permissions Configured:**
  - `INTERNET`, `CAMERA` (Play mode — processed on-device only)
  - Health Connect permissions merged from `@capgo/capacitor-health` (app requests read-only: `steps`, `distance`, `calories`, `flightsClimbed`, `workouts`)
  - Privacy Policy resource: `health_connect_privacy_policy_url` → `https://walkwise-72788759513.us-central1.run.app/privacypolicy.html`
- **Local Built APK Path:** `frontend/android/app/build/outputs/apk/debug/app-debug.apk`
- **Rebuild Commands (from `frontend/`):**
  ```powershell
  npm.cmd run android:sync
  .\android\gradlew.bat -p android assembleDebug --no-daemon
  ```

### Known Signing / Update Behavior
- Local PC builds sign with persistent `~/.android/debug.keystore`.
- GitHub Actions runners generate a **fresh random debug keystore on every run**, so Android blocks installing a GitHub APK over a local APK (or vice versa) with *"package conflicts with an existing package"*. Uninstall once when switching sources; for seamless updates across both PC and CI, configure one persistent signing keystore + incrementing `versionCode`.

---

## 7. CI/CD — GitHub Actions

- **Workflow File:** `.github/workflows/android-apk.yml` (`Build Android APK`)
- **Triggers:**
  - Push to `main` touching `frontend/**` or `.github/workflows/android-apk.yml`
  - Manual `workflow_dispatch`
- **Runner / Stack:** `ubuntu-latest`, Node 22, Temurin Java 21, Android SDK (`platform-tools`, `platforms;android-36`, `platforms;android-37.0`, `build-tools;35.0.0`, `build-tools;36.0.0`)
- **Actions (Node 24–native):** `actions/checkout@v7`, `actions/setup-node@v7`, `actions/setup-java@v6`, `actions/upload-artifact@v7`
- **Output Artifact:** `walkwise-debug-apk` (`frontend/android/app/build/outputs/apk/debug/app-debug.apk`, retained 14 days)
- **Note:** Cloud Run deploys are currently **manual** (not yet wired to GitHub Actions).

---

## 8. Analytics (Google Analytics 4)

- **Account:** `aicode` (`352781749`)
- **Property Name / ID:** `WalkWise` / `571749772`
- **Time Zone / Currency:** India (`GMT+05:30`) / `INR`
- **Data Stream:** `WalkWise Web & Android` (Stream ID `16636460742`)
- **Stream URL:** `https://walkwise-72788759513.us-central1.run.app`
- **Measurement ID:** `G-1PLV6KZ96Y`
- **Custom Dimensions:**
  1. `App Platform` — Event scope, parameter `app_platform` (`web` | `android`)
  2. `Age Bracket` — User scope, user property `age_bracket` (e.g. `25-34`, `35-44`; omitted for under 13)
- **Privacy Configuration (`frontend/src/lib/analytics.ts`):**
  - `anonymize_ip: true`
  - `allow_google_signals: false`
  - `allow_ad_personalization_signals: false`
  - `cookie_flags: "SameSite=None;Secure"`
  - Rewrites Android WebView's `https://localhost` origin to the real public origin for clean page reporting
  - Sends **zero PII** (never email, name, exact weight, or raw Health Connect metrics)
- **Tracked Events:** `page_view`, `login`, `sign_up`, `play_game_start` (`game_id`, `audience`, `game_kind`), `health_connect_sync` (`synced_days`, `workouts_imported`)

---

## 9. Local Windows Dev & Build Environment

- **Python:** `3.13.3` with virtualenv at `backend/.venv` (`walkwise-backend[dev,postgres]`)
- **Node / npm:** `v22.16.0` / `10.9.2`
- **Git:** `2.49.0.windows.1`
- **Google Cloud CLI:** `596.0.2` at `C:\Users\cshas\AppData\Local\Google\Cloud SDK\google-cloud-sdk\bin\gcloud.cmd` (logged in as `shashank.chaturvedi@gmail.com`, default project `walkwise-health-app`)
- **Java JDK:** Eclipse Temurin `21.0.13.10002` at `C:\Program Files\Eclipse Adoptium\jdk-21.0.13.10002-hotspot` (`JAVA_HOME` user env var)
- **Android SDK:** `C:\Users\cshas\AppData\Local\Android\Sdk` (`ANDROID_HOME` & `ANDROID_SDK_ROOT` user env vars; `frontend/android/local.properties` configured; `platform-tools`, `platforms;android-36`, `platforms;android-37.0`, `build-tools;35.0.0`, `36.0.0`, `37.0.0`)
- **Docker:** Not installed locally (Cloud Build builds images remotely)
- **Local Dev Start:** `powershell -ExecutionPolicy Bypass -File scripts\dev.ps1` (API on `:8000`, Vite on `:5173`)

---

## 10. Key Features & Behavior Notes

- **Public `/play`:** Open without signing in; guests skip `/guidance/today`, see **Sign In to Save** on round results, and keep Kids stars/high scores in `localStorage`.
- **Kids Game Order:** **Head-Boop Balloons** (`kids_balloon_boop`) is first in the Kids catalog.
- **Mobile Play UX:** Viewport-height (`dvh`) sizing keeps `Start Now` / `Use camera` visible without scrolling on phones; seated upper-body games auto-start from shoulders after 1s even when hips are out of frame.
- **Mobile Play Performance:** Adaptive MediaPipe cooldown (>22–25 ms triggers short cooldown up to 120–140 ms), `480×360 @ 30fps` camera capture, DPR cap (`1.25` mobile / `1.5` desktop), cached opaque 2D canvas context, cached camera vignette gradient, and no live `backdrop-filter: blur` over the active canvas.
- **Health Connect on Web vs Android:** Health Connect has no web/browser API; Android reads and syncs to Neon Postgres, and Web displays the synced data (with a clear Android setup note when empty).

---

## 11. Pending / Optional Next Steps

- [ ] **Persistent Android signing keystore + auto-incrementing `versionCode`** (fixes update conflicts between PC & GitHub Actions builds and prepares for Play Store).
- [ ] **Play Store readiness:** custom app icon & splash screen, prune unused merged Health Connect permissions from manifest via `tools:node="remove"`, generate signed `.aab`, complete Data Safety & Health Connect declarations.
- [ ] **Automated Cloud Run CD** on push to `main` (currently manual `gcloud run deploy`).
- [ ] **Hard billing shutoff** for the `₹420/mo` budget (currently email alerts only).
- [ ] **Optional further lag reduction for very low-end phones:** move MediaPipe inference to a Web Worker / `OffscreenCanvas`, add a Lite Mode toggle, or bundle `pose_landmarker_lite.task` locally in app assets.
