/**
 * Shared contracts for the Play module. Pure TypeScript: no React, DOM or Canvas imports.
 *
 * Coordinate space: every `BodyPose` is already MIRRORED (selfie view) and normalized to `[0..1] x [0..1]`
 * with the origin at the top-left of the camera frame. `left*` / `right*` are named in that mirrored screen
 * space, so the user's left hand is on the LEFT of the screen and the right hand is on the RIGHT, exactly as in a
 * mirror. Games can therefore compare a `left*` / `right*` point with an on-screen target directly, with no extra
 * flipping.
 */

export interface Landmark2D {
  x: number;
  y: number;
  visibility: number;
}

export const LANDMARK_KEYS = [
  "nose",
  "leftShoulder",
  "rightShoulder",
  "leftElbow",
  "rightElbow",
  "leftWrist",
  "rightWrist",
  "leftHip",
  "rightHip",
  "leftKnee",
  "rightKnee",
  "leftAnkle",
  "rightAnkle",
] as const;

export type LandmarkKey = (typeof LANDMARK_KEYS)[number];

/**
 * Landmarks as a tracker reports them, before mirroring or smoothing. In raw camera space `left*` is the
 * subject's own left (the pose-model convention); `PoseSmoother` mirrors the x axis, which moves that side onto the
 * left of the mirrored screen. Practice / fallback trackers that already work in mirrored space pass `mirror = false`.
 */
export type RawPoseLandmarks = Partial<Record<LandmarkKey, Landmark2D | null>>;

export type PoseSource = "mediapipe" | "motion_fallback" | "practice";

export interface KneeSpans { left: number; right: number }

/** A gap longer than this is tracking loss, not a continuous pose observation. */
export const MAX_POSE_AGE_MS = 500;

export type BodyPose = {
  /** Time of this source observation; rendering a cached pose does not update it. */
  timestampMs: number;
  source: PoseSource;
  /** Vertical hip-to-knee spans in body widths, measured before smoothing on a delivered frame; null without reliable evidence. */
  observedKneeSpans?: KneeSpans | null;
  head: Landmark2D | null;
  leftHand: Landmark2D | null;
  rightHand: Landmark2D | null;
  hipCenter: Landmark2D | null;
  shoulderCenter: Landmark2D | null;
  leftFoot: Landmark2D | null;
  rightFoot: Landmark2D | null;
} & Record<LandmarkKey, Landmark2D | null>;

export type PlayMode = "adult" | "kids";

export type AdultGameId =
  | "adult_lantern_walk"
  | "adult_squats"
  | "adult_high_knees"
  | "adult_overhead_tap"
  | "adult_side_step"
  | "adult_boxing_jabs"
  | "adult_butterfly_press"
  | "adult_posture_stretch"
  | "adult_posture_squat_form"
  | "adult_posture_wall_angel"
  | "adult_posture_shoulder_press"
  | "adult_posture_neck_alignment"
  | "adult_posture_tree_balance"
  | "adult_yoga_seated_sun"
  | "adult_yoga_seated_crescent"
  | "adult_yoga_chair_flow"
  | "adult_yoga_warrior_two"
  | "adult_yoga_goddess_star"
  | "adult_yoga_basic_flow";
export type KidsGameId =
  | "kids_buddy_says"
  | "kids_family_mural"
  | "kids_dodge_balls"
  | "kids_buddy_jump"
  | "kids_bubble_pop"
  | "kids_star_catcher"
  | "kids_balloon_boop"
  | "kids_yoga_seated_buddies"
  | "kids_yoga_nature_poses"
  | "kids_castle_builder"
  | "kids_croc_swim";
export type GameId = AdultGameId | KidsGameId;

export type BuddyId = "sparky" | "puddles" | "pip";

export type BodyZoneRequirement = "hands" | "torso" | "hips" | "knees" | "feet";

/** Standing baseline captured while the player is framed, in the same normalized mirrored space as `BodyPose`. */
export interface StandingCalibration {
  standingHipY: number;
  standingShoulderY: number;
  standingAnkleY: number;
  torsoHeight: number;
  /** Baseline normalized shoulder width captured during framing, used for proximity warnings. */
  standingShoulderWidth?: number;
  /** `true` only when the baseline was measured from the player's own body. */
  calibrated: boolean;
}

/** Typical adult baseline, used in Practice Mode or when calibration is skipped. */
export const DEFAULT_CALIBRATION: StandingCalibration = {
  standingHipY: 0.56,
  standingShoulderY: 0.3,
  standingAnkleY: 0.88,
  torsoHeight: 0.26,
  standingShoulderWidth: 0.2,
  calibrated: false,
};

export interface GameStartConfig {
  durationSec: number;
  seed?: number;
  buddy?: BuddyId;
}

export interface GameStepInput {
  dtSec: number;
  pose: BodyPose | null;
  calibration: StandingCalibration;
  reducedMotion: boolean;
}

export type GameSoundEvent = "rep" | "pop" | "jump" | "star" | "combo" | "bonk" | "complete" | "warning";

/** A thing on the stage that a game wants drawn (ring, orb, bar, lane, ball, bubble...). Coordinates are normalized. */
export interface RenderableTarget {
  id: string;
  kind: string;
  x: number;
  y: number;
  radius?: number;
  width?: number;
  height?: number;
  color: string;
  active: boolean;
  /** 0..1 countdown or fill amount for timer rings. */
  progress?: number;
}

export interface RenderableParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  color: string;
  radius: number;
  life: number;
  maxLife: number;
  shape?: "circle" | "star";
}

export interface BaseGameState<TKind extends GameId> {
  kind: TKind;
  ended: boolean;
  score: number;
  reps: number;
  combo: number;
  maxCombo: number;
  particles: RenderableParticle[];
  prompt: string;
}

export interface MuralProgress {
  completedStrokes: number;
  pointsInStroke: number;
}

export interface GameResultSummary {
  gameId: GameId;
  score: number;
  reps: number;
  maxCombo: number;
  stars: 1 | 2 | 3;
  elapsedSec: number;
  durationMin: number;
  headline: string;
  detail: string;
  /** Counts of authored dots, only kept in memory to reveal the shared picture. */
  mural?: MuralProgress;
}

export interface GameEngine<TState> {
  id: GameId;
  createInitialState(config: GameStartConfig): TState;
  step(state: TState, input: GameStepInput): { state: TState; events: GameSoundEvent[] };
  summarize(state: TState, elapsedSec: number): GameResultSummary;
}
