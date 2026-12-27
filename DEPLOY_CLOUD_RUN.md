# Deploying WalkWise to Google Cloud Run

WalkWise ships as a **single containerized service**: FastAPI serves both `/api/v1/*` and the built React/Vite SPA on port `8080`. Because the frontend and API share one origin, no cross-origin CORS setup is needed, and Cloud Run's automatic HTTPS enables browser camera access for Play mode (MediaPipe).

## Prerequisites

1. A Google Cloud project with billing enabled.
2. The Google Cloud CLI (`gcloud`) installed and authenticated (`gcloud auth login`).
3. A PostgreSQL database (choose one):
   - **Cloud SQL for PostgreSQL** (recommended inside GCP)
   - **Neon** or **Supabase Postgres** (easy free/serverless external options)

No local Docker install is required — `gcloud run deploy --source .` builds the container remotely in Cloud Build.

## 1. Set your GCP project & enable APIs

```powershell
$PROJECT_ID = "your-gcp-project-id"
$REGION = "us-central1"

gcloud config set project $PROJECT_ID
gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com secretmanager.googleapis.com
```

## 2. Store secrets in Secret Manager

Generate a strong 32+ character `JWT_SECRET`:

```powershell
$JWT_SECRET = py -c "import secrets; print(secrets.token_urlsafe(48))"
$JWT_SECRET | gcloud secrets create walkwise-jwt-secret --data-file=-
```

Store your PostgreSQL `DATABASE_URL`:

- **Neon / Supabase / external Postgres:**
  `postgresql://USER:PASSWORD@HOST:5432/DBNAME?sslmode=require`
- **Cloud SQL for PostgreSQL (Unix socket via Cloud Run connector):**
  `postgresql://USER:PASSWORD@/DBNAME?host=/cloudsql/PROJECT:REGION:INSTANCE`

```powershell
"postgresql://USER:PASSWORD@HOST:5432/DBNAME?sslmode=require" | gcloud secrets create walkwise-database-url --data-file=-
```

(Both `postgres://` and `postgresql://` schemes are accepted.)

Schema migrations in `backend/migrations/` run automatically on container startup and are serialized across concurrent instances using a PostgreSQL advisory lock.

## 3. Deploy to Cloud Run

From the `walkwise` root directory (the folder containing `Dockerfile`):

```powershell
gcloud run deploy walkwise `
  --source . `
  --region $REGION `
  --platform managed `
  --allow-unauthenticated `
  --port 8080 `
  --memory 512Mi `
  --set-secrets="JWT_SECRET=walkwise-jwt-secret:latest,DATABASE_URL=walkwise-database-url:latest"
```

If using **Cloud SQL for PostgreSQL**, also add:

```powershell
--add-cloudsql-instances="PROJECT:REGION:INSTANCE"
```

## 4. Verify the deployment

After deploy prints your service URL (e.g. `https://walkwise-xxxx.run.app`):

- Liveness check: `GET /api/v1/health` → `{"status":"ok"}`
- Database readiness check: `GET /api/v1/health/ready` → `{"status":"ok"}`
- Web app: open `/` or `/auth` in your browser

## Optional: Cloud Build CI/CD

If you want automated builds using `cloudbuild.yaml`:

```powershell
gcloud artifacts repositories create walkwise --repository-format=docker --location=$REGION
gcloud builds submit --config cloudbuild.yaml .
```

## Notes

- **CORS:** Because FastAPI serves the SPA on the same origin, default `CORS_ORIGINS` is fine. Only set `CORS_ORIGINS` (as a JSON array) if a separate frontend domain calls the API.
- **SQLite is local-only:** Never use SQLite on Cloud Run's ephemeral container filesystem; always point `DATABASE_URL` at PostgreSQL in the cloud.
