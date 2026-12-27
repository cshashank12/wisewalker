-- WalkWise 0003: daily Health Connect metrics (steps, floors climbed, distance, active kcal, hourly step ladder).
-- Portable ANSI SQL: runs unchanged on SQLite and PostgreSQL.

CREATE TABLE daily_health_metrics (
    id VARCHAR(36) PRIMARY KEY,
    user_id VARCHAR(36) NOT NULL,
    recorded_date DATE NOT NULL,
    steps INTEGER NOT NULL DEFAULT 0,
    floors_climbed FLOAT NOT NULL DEFAULT 0.0,
    distance_meters FLOAT NOT NULL DEFAULT 0.0,
    active_kcal FLOAT NOT NULL DEFAULT 0.0,
    avg_speed_kmh FLOAT,
    hourly_steps_json TEXT,
    source VARCHAR(32) NOT NULL DEFAULT 'health_connect',
    synced_at TIMESTAMP WITH TIME ZONE NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
    CONSTRAINT uq_daily_health_metrics_user_date UNIQUE (user_id, recorded_date)
);

CREATE INDEX ix_daily_health_metrics_user_recorded_date ON daily_health_metrics (user_id, recorded_date);
