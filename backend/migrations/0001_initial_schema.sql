-- WalkWise 0001: initial schema (Spec section 5).
-- Portable ANSI SQL: runs unchanged on SQLite and PostgreSQL.
-- Ids are UUID strings; timestamps are UTC (ISO-8601 text on SQLite).

CREATE TABLE users (
    id VARCHAR(36) PRIMARY KEY,
    email VARCHAR(255) NOT NULL UNIQUE,
    password_hash VARCHAR(255) NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL
);

CREATE TABLE user_profiles (
    id VARCHAR(36) PRIMARY KEY,
    user_id VARCHAR(36) NOT NULL UNIQUE,
    display_name VARCHAR(80) NOT NULL,
    age INTEGER NOT NULL,
    sex VARCHAR(20) NOT NULL,
    height_cm FLOAT NOT NULL,
    starting_weight_kg FLOAT NOT NULL,
    target_weight_kg FLOAT NOT NULL,
    primary_goal VARCHAR(32) NOT NULL,
    lifestyle_level VARCHAR(24) NOT NULL,
    breakfast_time VARCHAR(5) NOT NULL DEFAULT '08:30',
    lunch_time VARCHAR(5) NOT NULL DEFAULT '13:30',
    dinner_time VARCHAR(5) NOT NULL DEFAULT '20:00',
    unit_system VARCHAR(10) NOT NULL DEFAULT 'metric',
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
);

CREATE TABLE exercise_logs (
    id VARCHAR(36) PRIMARY KEY,
    user_id VARCHAR(36) NOT NULL,
    exercise_slug VARCHAR(40) NOT NULL,
    exercise_name VARCHAR(100) NOT NULL,
    category VARCHAR(20) NOT NULL,
    duration_min FLOAT NOT NULL,
    speed_kmh FLOAT,
    incline_pct FLOAT NOT NULL DEFAULT 0.0,
    computed_met FLOAT NOT NULL,
    met_minutes FLOAT NOT NULL,
    estimated_kcal FLOAT NOT NULL,
    timing_tag VARCHAR(24) NOT NULL,
    purpose_tag VARCHAR(32) NOT NULL,
    started_at TIMESTAMP WITH TIME ZONE NOT NULL,
    ended_at TIMESTAMP WITH TIME ZONE NOT NULL,
    source VARCHAR(24) NOT NULL DEFAULT 'manual_web',
    cadence_spm INTEGER,
    external_event_id VARCHAR(128),
    created_at TIMESTAMP WITH TIME ZONE NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
    CONSTRAINT uq_exercise_user_external_event UNIQUE (user_id, external_event_id)
);

CREATE INDEX ix_exercise_logs_user_started_at ON exercise_logs (user_id, started_at);

CREATE TABLE weight_logs (
    id VARCHAR(36) PRIMARY KEY,
    user_id VARCHAR(36) NOT NULL,
    recorded_date DATE NOT NULL,
    weight_kg FLOAT NOT NULL,
    note VARCHAR(200),
    source VARCHAR(24) NOT NULL DEFAULT 'manual_web',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
    CONSTRAINT uq_weight_user_date UNIQUE (user_id, recorded_date)
);

CREATE INDEX ix_weight_logs_user_recorded_date ON weight_logs (user_id, recorded_date);
