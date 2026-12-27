# WalkWise single-service production image for Google Cloud Run
# Stage 1: build the React / Vite SPA (including local vendored framer-motion)
FROM node:22-slim AS frontend-build
WORKDIR /frontend

COPY frontend/package.json frontend/package-lock.json ./
COPY frontend/vendor ./vendor
RUN npm ci

COPY frontend/ ./
ARG VITE_GA_MEASUREMENT_ID="G-1PLV6KZ96Y"
ENV VITE_GA_MEASUREMENT_ID=${VITE_GA_MEASUREMENT_ID}
RUN npm run build

# Stage 2: run FastAPI (API + built SPA) with PostgreSQL driver
FROM python:3.12-slim AS runtime
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PORT=8080 \
    STATIC_DIR=/app/static

WORKDIR /app

COPY backend/pyproject.toml ./
COPY backend/app ./app
COPY backend/migrations ./migrations
# Editable install keeps app/ and migrations/ co-located at /app so MIGRATIONS_DIR resolves cleanly.
RUN pip install --no-cache-dir -e ".[postgres]"

COPY --from=frontend-build /frontend/dist ./static

RUN useradd --system --create-home --shell /usr/sbin/nologin appuser \
    && chown -R appuser:appuser /app
USER appuser

EXPOSE 8080

CMD ["sh", "-c", "exec uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8080} --proxy-headers --forwarded-allow-ips='*'"]
