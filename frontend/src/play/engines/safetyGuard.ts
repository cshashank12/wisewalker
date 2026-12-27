import type { BodyPose, StandingCalibration } from "../types";
import { clampDt, usablePoint } from "./engineUtils";

export type SafetyStatus = "safe" | "too_close" | "near_left_edge" | "near_right_edge";

export interface SafetyReading {
  status: SafetyStatus;
  message: string | null;
}

export interface SafetyEvalOptions {
  /** Seated/desk games tolerate slightly larger shoulders in frame before warning. */
  seatedFriendly: boolean;
}

export interface SafetyWatchOptions extends SafetyEvalOptions {
  /** Only active during `playing` phase so framing warns without locking the stage. */
  allowAutoPause: boolean;
}

export interface SafetyWatchOutput {
  warning: SafetyStatus;
  message: string | null;
  autoPaused: boolean;
  playChime: boolean;
}

const MESSAGES: Record<Exclude<SafetyStatus, "safe">, string> = {
  too_close: "Step back from the screen — give yourself safe room to move.",
  near_left_edge: "Watch your left — step back toward the center of your space.",
  near_right_edge: "Watch your right — step back toward the center of your space.",
};

/**
 * Pure single-frame proximity & safe-zone boundary evaluation for live camera play.
 *
 * - Practice Mode (`practice`) and optical-flow fallback (`motion_fallback`) never trigger false warnings.
 * - Priority 1 (`too_close`): shoulders/torso fill too much of the camera frame or surge far larger than calibration.
 * - Priority 2 (`near_left_edge` / `near_right_edge`): head or torso drifts right up to a camera boundary where
 *   nearby walls, desks, chairs, or furniture sit.
 */
export function evaluatePlaySafety(
  pose: BodyPose | null,
  calibration: StandingCalibration,
  options: SafetyEvalOptions,
): SafetyReading {
  if (!pose || pose.source !== "mediapipe") {
    return { status: "safe", message: null };
  }

  const seated = options.seatedFriendly;
  const ls = usablePoint(pose.leftShoulder);
  const rs = usablePoint(pose.rightShoulder);
  const sc = usablePoint(pose.shoulderCenter);
  const hc = usablePoint(pose.hipCenter);
  const head = usablePoint(pose.head ?? pose.nose);

  const shoulderWidth = ls && rs ? Math.abs(rs.x - ls.x) : 0;
  const torsoSpan = sc && hc && hc.y > sc.y ? hc.y - sc.y : 0;
  const baseWidth = calibration.standingShoulderWidth ?? 0.2;

  const absShoulderLimit = seated ? 0.54 : 0.46;
  const absTorsoLimit = seated ? 0.54 : 0.46;
  const relMultiplier = seated ? 1.65 : 1.5;
  const relMinWidth = seated ? 0.44 : 0.38;
  const topClipShoulderLimit = seated ? 0.42 : 0.35;

  const tooCloseByScale = shoulderWidth >= absShoulderLimit || torsoSpan >= absTorsoLimit;
  const tooCloseBySurge =
    calibration.calibrated && baseWidth > 0.05 && shoulderWidth >= Math.max(relMinWidth, baseWidth * relMultiplier);
  const tooCloseByTopClip = head !== null && head.y <= 0.05 && shoulderWidth >= topClipShoulderLimit;

  if (tooCloseByScale || tooCloseBySurge || tooCloseByTopClip) {
    return { status: "too_close", message: MESSAGES.too_close };
  }

  const nearLeft =
    (head !== null && head.x <= 0.11) ||
    (sc !== null && sc.x <= 0.12) ||
    (ls !== null && ls.x <= 0.035);
  const nearRight =
    (head !== null && head.x >= 0.89) ||
    (sc !== null && sc.x >= 0.88) ||
    (rs !== null && rs.x >= 0.965);

  if (nearLeft && !nearRight) {
    return { status: "near_left_edge", message: MESSAGES.near_left_edge };
  }
  if (nearRight && !nearLeft) {
    return { status: "near_right_edge", message: MESSAGES.near_right_edge };
  }
  return { status: "safe", message: null };
}

const SHOW_AFTER_SEC = 0.25;
const AUTOPAUSE_AFTER_SEC = 1.2;
const CLEAR_AFTER_SEC = 0.45;
const CHIME_COOLDOWN_SEC = 3.5;

/**
 * Debounced stateful safety watcher for `PlayStageModal`.
 * - Ignores brief single-frame glitches (`< 0.25s`).
 * - Throttles warning chimes (`>= 3.5s` between chimes).
 * - Auto-pauses active play if `too_close` persists for `>= 1.2s`, and auto-resumes after `0.45s` back in safe space.
 */
export class SafetyWatch {
  private pendingStatus: SafetyStatus = "safe";
  private pendingSec = 0;
  private activeWarning: SafetyStatus = "safe";
  private tooCloseSec = 0;
  private safeSec = 0;
  private autoPaused = false;
  private chimeCooldownSec = 0;

  step(
    dtSec: number,
    pose: BodyPose | null,
    calibration: StandingCalibration,
    options: SafetyWatchOptions,
  ): SafetyWatchOutput {
    const dt = clampDt(dtSec);
    this.chimeCooldownSec = Math.max(0, this.chimeCooldownSec - dt);

    const reading = evaluatePlaySafety(pose, calibration, options);
    let playChime = false;

    if (reading.status === "safe") {
      this.pendingStatus = "safe";
      this.pendingSec = 0;
      this.tooCloseSec = 0;
      this.safeSec += dt;
      if (this.safeSec >= CLEAR_AFTER_SEC - 1e-6) {
        this.activeWarning = "safe";
        this.autoPaused = false;
      }
    } else {
      this.safeSec = 0;
      if (this.pendingStatus === reading.status) {
        this.pendingSec += dt;
      } else {
        this.pendingStatus = reading.status;
        this.pendingSec = dt;
      }

      if (this.pendingSec >= SHOW_AFTER_SEC - 1e-6) {
        const changed = this.activeWarning !== reading.status;
        this.activeWarning = reading.status;
        if (changed || this.chimeCooldownSec <= 0) {
          playChime = true;
          this.chimeCooldownSec = CHIME_COOLDOWN_SEC;
        }
      }

      if (reading.status === "too_close" && options.allowAutoPause) {
        this.tooCloseSec += dt;
        if (this.tooCloseSec >= AUTOPAUSE_AFTER_SEC - 1e-6) {
          this.autoPaused = true;
        }
      } else if (reading.status !== "too_close") {
        this.tooCloseSec = 0;
      }
    }

    return {
      warning: this.activeWarning,
      message: this.activeWarning === "safe" ? null : MESSAGES[this.activeWarning],
      autoPaused: this.autoPaused,
      playChime,
    };
  }

  /** Lets the player dismiss an auto-pause manually once they step back. */
  resumeManually(): void {
    this.autoPaused = false;
    this.tooCloseSec = 0;
    this.pendingSec = 0;
    this.activeWarning = "safe";
  }

  reset(): void {
    this.pendingStatus = "safe";
    this.pendingSec = 0;
    this.activeWarning = "safe";
    this.tooCloseSec = 0;
    this.safeSec = 0;
    this.autoPaused = false;
    this.chimeCooldownSec = 0;
  }
}
