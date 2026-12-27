# WalkWise Android App (Single Monorepo + Health Connect)

WalkWise uses a **single repository** for both Web and Android:

- `backend/` — FastAPI API (deployed on Google Cloud Run with Neon PostgreSQL)
- `frontend/src/` — Shared React/Vite app powering **both** the website and the Android app
- `frontend/android/` — Thin **Capacitor** Android shell with **Health Connect** (`READ_STEPS`) and camera permissions

Any change to `frontend/src/` (like game ordering, Play mode, or Today UI) applies to **both** Web and Android automatically.

## How Steps Sync Works (Google Health / Health Connect)

Google deprecated the legacy Google Fit API and replaced it with **Android Health Connect** (built into Android 14+, available via Google Play on Android 9–13). Health Connect automatically aggregates & deduplicates step counts from Google Fit, Fitbit, Samsung Health, Wear OS, and phone sensors.

- On **Android**, the **Daily Steps** card on **Today** requests read-only `READ_STEPS` permission, reads the last 7 days using Health Connect day buckets, and syncs them to `POST /api/v1/steps/sync`.
- On **Web**, synced steps from Android appear automatically on **Today**.
- **Privacy Policy** is bundled locally at `frontend/public/privacypolicy.html` and also served live at `https://walkwise-72788759513.us-central1.run.app/privacypolicy.html`.

## Option A: Build the APK automatically with GitHub Actions (no local Android Studio needed)

1. Push this repo to GitHub (the workflow is ready at `.github/workflows/android-apk.yml`).
2. Open the **Actions** tab → **Build Android APK** → download the `walkwise-debug-apk` artifact.
3. Install `app-debug.apk` on your Android phone (allow "Install unknown apps" when prompted).

## Option B: Build & run locally with Android Studio

1. Install **Android Studio** (includes JDK 21 + Android SDK + Emulator).
2. From `frontend/`:
   ```powershell
   npm.cmd run android:sync
   npx cap open android
   ```
3. In Android Studio, wait for Gradle sync, pick your emulator or USB-connected Android phone, and click **Run ▶**.

## After updating Web or API code

- **Updated frontend UI:** `npm.cmd run android:sync` then rebuild APK.
- **Play Store release later:** In Android Studio choose **Build → Generate Signed Bundle / APK → Android App Bundle (.aab)**, and complete the Health Connect Data Safety declaration referencing your `/privacypolicy.html` URL.
