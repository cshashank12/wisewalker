/**
 * TypeScript mirror of the `/api/v1` DTOs (backend/app/api/v1/schemas.py).
 * Field names are the exact snake_case keys on the wire; `date` values are `YYYY-MM-DD`
 * strings and `datetime` values are ISO-8601 strings.
 */

// --- shared enums ------------------------------------------------------------------------

export type Sex = "male" | "female" | "other";
export type PrimaryGoal = "weight_loss" | "post_meal_balance" | "daily_habit" | "cardio_stamina";
export type LifestyleLevel = "sedentary" | "lightly_active" | "moderately_active";
export type ExerciseCategory = "walk" | "micro_burst" | "mobility";
export type TimingTag = "post_breakfast" | "post_lunch" | "post_dinner" | "desk_break" | "fasted" | "other";
export type SustainabilityTier = "starter" | "building" | "optimal";
export type UnitSystem = "metric" | "imperial";
export type DailyWindowStatus = "done" | "next_up" | "upcoming";
export type ForecastModelMode = "cold_start" | "hybrid_trend";

// --- error envelope ----------------------------------------------------------------------

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    details: unknown[];
  };
}

/** One entry of `details` on a `422 VALIDATION_ERROR`. */
export interface ValidationErrorDetail {
  loc: (string | number)[];
  message: string;
  type: string;
}

// --- auth --------------------------------------------------------------------------------

export interface RegisterRequest {
  email: string;
  password: string;
}

export interface LoginRequest {
  email: string;
  password: string;
}

export interface RefreshRequest {
  refresh_token: string;
}

export interface AuthUser {
  id: string;
  email: string;
  has_profile: boolean;
}

export interface TokenPair {
  access_token: string;
  refresh_token: string;
  token_type: "bearer";
}

export interface AuthResponse extends TokenPair {
  user: AuthUser;
}

// --- profile -----------------------------------------------------------------------------

/** Body of `PUT /profile`. Meal times default server-side to 08:30 / 13:30 / 20:00 when omitted. */
export interface ProfileInput {
  display_name: string;
  age: number;
  sex: Sex;
  height_cm: number;
  starting_weight_kg: number;
  target_weight_kg: number;
  primary_goal: PrimaryGoal;
  lifestyle_level: LifestyleLevel;
  breakfast_time?: string;
  lunch_time?: string;
  dinner_time?: string;
  unit_system?: UnitSystem;
}

export interface Profile {
  display_name: string;
  age: number;
  sex: Sex;
  height_cm: number;
  starting_weight_kg: number;
  target_weight_kg: number;
  primary_goal: PrimaryGoal;
  lifestyle_level: LifestyleLevel;
  breakfast_time: string;
  lunch_time: string;
  dinner_time: string;
  unit_system: UnitSystem;
  updated_at: string;
  bmr: number;
  tdee: number;
  age_target_brisk_kmh: number;
}

// --- guidance ----------------------------------------------------------------------------

export interface ProfileSummary {
  display_name: string;
  age: number;
  current_weight_kg: number;
  target_weight_kg: number;
  primary_goal: PrimaryGoal;
  age_target_brisk_kmh: number;
}

export interface DailyWindow {
  id: string;
  timing_tag: TimingTag;
  window_label: string;
  scheduled_time: string;
  featured: boolean;
  exercise_slug: string;
  exercise_name: string;
  duration_min: number;
  logged_duration_min?: number;
  remaining_duration_min?: number;
  target_speed_kmh: number | null;
  estimated_kcal: number;
  logged_kcal?: number;
  talk_test_cue: string;
  why_it_helps: string;
  status: DailyWindowStatus;
}

export interface PaceLadderItem {
  slug: string;
  name: string;
  category: ExerciseCategory;
  speed_kmh: number | null;
  cadence_spm: number | null;
  default_min: number;
  met: number;
  kcal_per_10_min: number;
  kcal_default_session: number;
  minutes_per_100_kcal: number;
  talk_test_cue: string;
  featured: boolean;
  best_time_tip: string;
}

export interface WeeklyPillar {
  key: string;
  plain_label: string;
  score: number;
  status_tag: string;
}

export interface SciencePillar {
  key: string;
  plain_label: string;
  pitss_label: string;
  fitt_label: string;
  score: number;
  status_tag: string;
}

export interface WeeklySummary {
  weekly_goal_pct: number;
  active_days_last_7: number;
  current_streak_days: number;
  sustainability_tier: SustainabilityTier;
  pillars: WeeklyPillar[];
  simplest_next_win: string;
}

export interface ScienceBreakdown {
  weekly_met_minutes: number;
  who_target_met_minutes: number;
  who_optimal_min: number;
  who_optimal_max: number;
  pillars: SciencePillar[];
}

export interface GuidanceToday {
  profile_summary: ProfileSummary;
  daily_windows: DailyWindow[];
  pace_ladder: PaceLadderItem[];
  weekly_summary: WeeklySummary;
  science_breakdown: ScienceBreakdown;
}

// --- exercises ---------------------------------------------------------------------------

export interface ExerciseCatalogItem {
  slug: string;
  name: string;
  category: ExerciseCategory;
  default_min: number;
  base_met: number;
  speed_driven: boolean;
  default_speed_kmh: number | null;
  best_timing_windows: TimingTag[];
  talk_test_cue: string;
  low_impact: boolean;
  purpose_tags: PrimaryGoal[];
}

export interface ExerciseCatalogResponse {
  items: ExerciseCatalogItem[];
}

/** `available_minutes` must be 2-30. */
export interface RecommendRequest {
  available_minutes: number;
  timing_tag: TimingTag;
  low_impact_only?: boolean;
}

export interface ExerciseRecommendation {
  slug: string;
  name: string;
  category: ExerciseCategory;
  duration_min: number;
  target_speed_kmh: number | null;
  met: number;
  estimated_kcal: number;
  talk_test_cue: string;
  why_this_works: string;
  score: number;
}

export interface RecommendationsResponse {
  recommendations: ExerciseRecommendation[];
}

/** MET, MET-minutes and kcal are always computed server-side. */
export interface ExerciseLogInput {
  exercise_slug: string;
  exercise_name?: string | null;
  category?: ExerciseCategory | null;
  duration_min: number;
  speed_kmh?: number | null;
  incline_pct?: number;
  timing_tag?: TimingTag;
  purpose_tag?: PrimaryGoal | null;
  started_at?: string | null;
  ended_at?: string | null;
  source?: string;
  /** Steps per minute measured by a sensor (Phase 2 Android); manual web logs send `null`, never an estimate. */
  cadence_spm?: number | null;
  /** Replaying the same id returns the stored log instead of inserting again. */
  external_event_id?: string | null;
}

export interface ExerciseLog {
  id: string;
  exercise_slug: string;
  exercise_name: string;
  category: ExerciseCategory;
  duration_min: number;
  speed_kmh: number | null;
  incline_pct: number;
  computed_met: number;
  met_minutes: number;
  estimated_kcal: number;
  timing_tag: TimingTag;
  purpose_tag: PrimaryGoal;
  started_at: string;
  ended_at: string;
  source: string;
  cadence_spm: number | null;
  external_event_id: string | null;
  created_at: string;
}

export interface ExerciseLogsResponse {
  logs: ExerciseLog[];
}

// --- weights -----------------------------------------------------------------------------

export interface WeightLogInput {
  recorded_date: string;
  weight_kg: number;
  note?: string | null;
  source?: string;
}

export interface WeightLog {
  id: string;
  recorded_date: string;
  weight_kg: number;
  trend_weight_kg: number;
  note: string | null;
  source: string;
  created_at: string;
}

export interface WeightLogsResponse {
  logs: WeightLog[];
  current_trend_weight_kg: number | null;
}

export interface ForecastPoint {
  week: number;
  date: string;
  baseline_kg: number;
  projected_kg: number;
  band_low_kg: number;
  band_high_kg: number;
}

export interface WeightForecast {
  current_trend_weight_kg: number;
  model_mode: ForecastModelMode;
  recent_exercise_kcal_per_day: number;
  simulated_extra_kcal_per_day: number;
  week_4_kg: number;
  week_8_kg: number;
  week_12_kg: number;
  estimated_goal_date: string | null;
  weekly_points: ForecastPoint[];
  disclaimer: string;
  safety_note: string | null;
  target_weight_kg: number;
  extra_daily_kcal: number;
}

export interface WeightSimulationInput {
  daily_walks_count?: number;
  walk_duration_min?: number;
  walk_speed_kmh?: number;
  daily_snacks_count?: number;
  snack_slug?: string;
}

// --- daily steps (Health Connect) --------------------------------------------------------

export interface DailyStepEntryInput {
  recorded_date: string;
  steps: number;
  source?: string;
}

export interface DailyStepEntry {
  recorded_date: string;
  steps: number;
  source: string;
  synced_at: string;
}

export interface DailyStepsResponse {
  logs: DailyStepEntry[];
  today_steps: number;
  last_synced_at: string | null;
}

export interface DailyStepsSyncResponse extends DailyStepsResponse {
  synced_count: number;
}

// --- full Health Connect sync ------------------------------------------------------------

export interface DailyHealthMetricInput {
  recorded_date: string;
  steps: number;
  floors_climbed: number;
  distance_meters: number;
  active_kcal: number;
  avg_speed_kmh?: number | null;
  hourly_steps?: number[] | null;
  source?: string;
}

export interface HealthWorkoutInput {
  platform_id: string;
  workout_type: string;
  duration_min: number;
  distance_meters?: number | null;
  kcal?: number | null;
  started_at: string;
  ended_at: string;
}

export interface DailyHealthMetric {
  recorded_date: string;
  steps: number;
  floors_climbed: number;
  distance_meters: number;
  active_kcal: number;
  avg_speed_kmh: number | null;
  hourly_steps: number[] | null;
  source: string;
  synced_at: string;
}

export interface HealthMetricsListResponse {
  logs: DailyHealthMetric[];
  today: DailyHealthMetric | null;
  recent_avg_speed_kmh: number | null;
  last_synced_at: string | null;
}

export interface HealthMetricsSyncResponse extends HealthMetricsListResponse {
  synced_days: number;
  workouts_imported: number;
  workouts_skipped: number;
}
