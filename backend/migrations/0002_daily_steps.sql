-- WalkWise 0002: daily step counts synced from Android Health Connect.
-- Portable ANSI SQL: runs unchanged on SQLite and PostgreSQL.

CREATE TABLE daily_steps (
    id VARCHAR(36) PRIMARY KEY,
    user_id VARCHAR(36) NOT NULL,
    recorded_date DATE NOT NULL,
    steps INTEGER NOT NULL,
    source VARCHAR(32) NOT NULL DEFAULT 'health_connect',
    synced_at TIMESTAMP WITH TIME ZONE NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
    CONSTRAINT uq_daily_steps_user_date UNIQUE (user_id, recorded_date)
);

CREATE INDEX ix_daily_steps_user_recorded_date ON daily_steps (user_id, recorded_date);
