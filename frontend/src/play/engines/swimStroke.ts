import type { BodyPose, Landmark2D, StandingCalibration } from "../types";
import { approach, clamp, clampDt, usablePoint } from "./engineUtils";

export type SwimStyle = "none" | "freestyle" | "breaststroke";
export type SwimLane = 0 | 1 | 2;
type ArmPhase = "idle" | "high" | "low";
type ArmSide = "left" | "right";
type BreastPhase = "idle" | "gathered" | "wide_sweep";

export interface StrokeRecord {
  ageSec: number;
  weight: number;
  style: Exclude<SwimStyle, "none">;
}

export interface SwimTrackerState {
  headCenterX: number;
  headCalibSamples: number;
  headCalibElapsedSec: number;
  headCalibrated: boolean;
  lane: SwimLane;
  leftArmPhase: ArmPhase;
  rightArmPhase: ArmPhase;
  leftHighAgeSec: number;
  rightHighAgeSec: number;
  lastPullSide: ArmSide | null;
  lastPullAgeSec: number;
  breastPhase: BreastPhase;
  breastAgeSec: number;
  strokeHistory: readonly StrokeRecord[];
  swimSpeed: number;
  activeStyle: SwimStyle;
  smoothedWristSpeed: number;
  wiggleSec: number;
  staticHoldSec: number;
  lastLeftWrist: { x: number; y: number } | null;
  lastRightWrist: { x: number; y: number } | null;
  formCue: string | null;
  cleanStrokes: number;
  visible: boolean;
}

export interface SwimStepResult {
  state: SwimTrackerState;
  newStrokes: number;
  styleJustSwitched: boolean;
}

export const SWIM_MIN_SPEED = 0.18;
export const SWIM_SAFE_SPEED = 0.45;
export const SWIM_TURBO_SPEED = 0.78;

const HEAD_CALIB_SEC = 0.4;
const HEAD_CENTER_MIN = 0.35;
const HEAD_CENTER_MAX = 0.65;
const HYSTERESIS_RETURN = 0.62;

const FREESTYLE_HIGH_RATIO = 0.12;
const FREESTYLE_LOW_RATIO = 0.62;
const FREESTYLE_WINDOW_SEC = 1.8;
const SIMULTANEOUS_GUARD_SEC = 0.2;

const BREAST_GATHER_SPAN = 1.25;
const BREAST_WIDE_SPAN = 1.9;
const BREAST_PAST_SHOULDER = 0.45;
const BREAST_LEVEL_TOLERANCE = 0.45;
const BREAST_LOW_BAND = 0.9;
const BREAST_WINDOW_SEC = 2.2;
const BREAST_STROKE_WEIGHT = 2;

const CADENCE_WINDOW_SEC = 3.5;
const MAX_CADENCE_PULLS_PER_SEC = 2.2;
const SPEED_RISE_RATE = 5.5;
const SPEED_DECAY_RATE = 1.6;
const WIGGLE_SPEED_THRESHOLD = 0.35;
const WIGGLE_CUE_SEC = 1.2;
const STATIC_HOLD_CUE_SEC = 1.2;

const CUE_ALTERNATE = "Alternate left & right arms!";
const CUE_FULL_STROKES = "Big full strokes — reach high & pull low, or sweep wide!";
const CUE_BREAST_HOLD = "Sweep both arms wide, then bring them together!";

export function createSwimTrackerState(): SwimTrackerState {
  return {
    headCenterX: 0.5,
    headCalibSamples: 0,
    headCalibElapsedSec: 0,
    headCalibrated: false,
    lane: 1,
    leftArmPhase: "idle",
    rightArmPhase: "idle",
    leftHighAgeSec: 0,
    rightHighAgeSec: 0,
    lastPullSide: null,
    lastPullAgeSec: Number.POSITIVE_INFINITY,
    breastPhase: "idle",
    breastAgeSec: 0,
    strokeHistory: [],
    swimSpeed: SWIM_MIN_SPEED,
    activeStyle: "none",
    smoothedWristSpeed: 0,
    wiggleSec: 0,
    staticHoldSec: 0,
    lastLeftWrist: null,
    lastRightWrist: null,
    formCue: null,
    cleanStrokes: 0,
    visible: false,
  };
}

interface ArmAdvance {
  phase: ArmPhase;
  highAgeSec: number;
  pulled: boolean;
}

function advanceArm(
  phase: ArmPhase,
  highAgeSec: number,
  wrist: Landmark2D | null,
  highY: number,
  lowY: number,
  dt: number,
): ArmAdvance {
  if (!wrist) return { phase: "idle", highAgeSec: 0, pulled: false };
  if (wrist.y <= highY) {
    return { phase: "high", highAgeSec: phase === "high" ? highAgeSec + dt : 0, pulled: false };
  }
  if (phase === "high") {
    const nextAge = highAgeSec + dt;
    if (nextAge > FREESTYLE_WINDOW_SEC) {
      return { phase: wrist.y >= lowY ? "low" : "idle", highAgeSec: 0, pulled: false };
    }
    if (wrist.y >= lowY) {
      return { phase: "low", highAgeSec: 0, pulled: true };
    }
    return { phase: "high", highAgeSec: nextAge, pulled: false };
  }
  return { phase: wrist.y >= lowY ? "low" : phase, highAgeSec: 0, pulled: false };
}

function stepLane(current: SwimLane, dx: number, laneStep: number): SwimLane {
  if (current === 1) {
    if (dx <= -laneStep) return 0;
    if (dx >= laneStep) return 2;
    return 1;
  }
  if (current === 0) {
    if (dx >= laneStep) return 2;
    if (dx >= -laneStep * HYSTERESIS_RETURN) return 1;
    return 0;
  }
  if (dx <= -laneStep) return 0;
  if (dx <= laneStep * HYSTERESIS_RETURN) return 1;
  return 2;
}

function wristMotionSpeed(
  lw: Landmark2D | null,
  rw: Landmark2D | null,
  prevL: { x: number; y: number } | null,
  prevR: { x: number; y: number } | null,
  dt: number,
): number {
  if (dt <= 0) return 0;
  let total = 0;
  let count = 0;
  if (lw && prevL) {
    total += Math.hypot(lw.x - prevL.x, lw.y - prevL.y) / dt;
    count += 1;
  }
  if (rw && prevR) {
    total += Math.hypot(rw.x - prevR.x, rw.y - prevR.y) / dt;
    count += 1;
  }
  return count > 0 ? total / count : 0;
}

function targetSpeedForHistory(history: readonly StrokeRecord[]): number {
  let weight = 0;
  for (const entry of history) weight += entry.weight;
  if (weight <= 0) return SWIM_MIN_SPEED;
  const cadence = Math.min(MAX_CADENCE_PULLS_PER_SEC, weight / CADENCE_WINDOW_SEC);
  const normalized = clamp(cadence / MAX_CADENCE_PULLS_PER_SEC, 0, 1);
  return clamp(SWIM_MIN_SPEED + (1 - SWIM_MIN_SPEED) * Math.pow(normalized, 0.75), SWIM_MIN_SPEED, 1);
}

/**
 * Pure per-frame swim-stroke & head-lane classifier.
 * Normalizes arm thresholds against the player's own shoulder width and torso height so children and adults share
 * consistent feel while rejecting tiny wrist wiggles, static holds, and non-alternating arm bobbing.
 */
export function stepSwimTracker(
  state: SwimTrackerState,
  pose: BodyPose | null,
  calibration: StandingCalibration,
  dtSec: number,
): SwimStepResult {
  const dt = clampDt(dtSec);

  const agedHistory: StrokeRecord[] = [];
  for (const entry of state.strokeHistory) {
    const nextAge = entry.ageSec + dt;
    if (nextAge < CADENCE_WINDOW_SEC) {
      agedHistory.push({ ...entry, ageSec: nextAge });
    }
  }

  const head = usablePoint(pose?.head);
  const leftShoulder = usablePoint(pose?.leftShoulder);
  const rightShoulder = usablePoint(pose?.rightShoulder);
  const shoulderCenter = usablePoint(pose?.shoulderCenter);
  const hipCenter = usablePoint(pose?.hipCenter);
  const leftWrist = usablePoint(pose?.leftWrist ?? pose?.leftHand);
  const rightWrist = usablePoint(pose?.rightWrist ?? pose?.rightHand);

  const steerPoint = head ?? shoulderCenter;
  const visible = Boolean(pose && (steerPoint || leftWrist || rightWrist));

  if (!pose || !visible) {
    const target = targetSpeedForHistory(agedHistory);
    const swimSpeed = approach(state.swimSpeed, target, SPEED_DECAY_RATE, dt);
    const activeStyle: SwimStyle = agedHistory.length > 0 ? (agedHistory[agedHistory.length - 1]?.style ?? "none") : "none";
    return {
      state: {
        ...state,
        strokeHistory: agedHistory,
        swimSpeed,
        activeStyle,
        lastPullAgeSec: state.lastPullAgeSec + dt,
        visible: false,
      },
      newStrokes: 0,
      styleJustSwitched: false,
    };
  }

  const shoulderWidth =
    leftShoulder && rightShoulder
      ? clamp(Math.abs(rightShoulder.x - leftShoulder.x), 0.12, 0.36)
      : clamp(calibration.standingShoulderWidth ?? 0.2, 0.12, 0.36);
  const shoulderY =
    shoulderCenter?.y ??
    (leftShoulder && rightShoulder ? (leftShoulder.y + rightShoulder.y) / 2 : (leftShoulder?.y ?? rightShoulder?.y ?? calibration.standingShoulderY));
  const torsoHeight =
    shoulderCenter && hipCenter
      ? clamp(hipCenter.y - shoulderCenter.y, 0.16, 0.45)
      : clamp(calibration.torsoHeight, 0.16, 0.45);
  const headY = head?.y ?? shoulderY - 0.55 * torsoHeight;

  // 1. Head-lane calibration & steering (with occlusion fallback and hysteresis)
  let { headCenterX, headCalibSamples, headCalibElapsedSec, headCalibrated, lane } = state;
  if (pose.source === "practice") {
    headCenterX = 0.5;
    headCalibrated = true;
  } else if (!headCalibrated && steerPoint) {
    const nextSamples = headCalibSamples + 1;
    const rawMean = (headCenterX * headCalibSamples + steerPoint.x) / nextSamples;
    headCenterX = clamp(rawMean, HEAD_CENTER_MIN, HEAD_CENTER_MAX);
    headCalibSamples = nextSamples;
    headCalibElapsedSec += dt;
    if (headCalibElapsedSec >= HEAD_CALIB_SEC - 1e-6) {
      headCalibrated = true;
    }
  }

  if (steerPoint && (headCalibrated || pose.source === "practice")) {
    const laneStep = clamp(shoulderWidth * 0.55, 0.085, 0.13);
    lane = stepLane(lane, steerPoint.x - headCenterX, laneStep);
  }

  // 2. Breaststroke detector FIRST (gathered -> wide symmetrical sweep -> gathered),
  // so valid Breaststrokes with a natural vertical arc never trigger Freestyle's alternating-arm cue.
  let { breastPhase, breastAgeSec } = state;
  let lastPullSide = state.lastPullSide;
  let lastPullAgeSec = state.lastPullAgeSec + dt;
  let newStrokes = 0;
  let retractedStrokes = 0;
  let formCue = state.formCue;

  const centerFallbackX = shoulderCenter?.x ?? headCenterX;
  const leftShoulderX = leftShoulder?.x ?? centerFallbackX - shoulderWidth / 2;
  const rightShoulderX = rightShoulder?.x ?? centerFallbackX + shoulderWidth / 2;
  let wideSweep = false;
  let wristsLevel = false;

  if (leftWrist && rightWrist) {
    const wristSpan = rightWrist.x - leftWrist.x;
    const avgWristY = (leftWrist.y + rightWrist.y) / 2;
    const inSwimBand = avgWristY >= headY - 0.1 * torsoHeight && avgWristY <= shoulderY + BREAST_LOW_BAND * torsoHeight;
    wristsLevel = Math.abs(leftWrist.y - rightWrist.y) <= BREAST_LEVEL_TOLERANCE * torsoHeight;
    const gathered = inSwimBand && Math.abs(wristSpan) <= BREAST_GATHER_SPAN * shoulderWidth;
    wideSweep =
      inSwimBand &&
      wristsLevel &&
      leftWrist.x <= leftShoulderX - BREAST_PAST_SHOULDER * shoulderWidth &&
      rightWrist.x >= rightShoulderX + BREAST_PAST_SHOULDER * shoulderWidth &&
      wristSpan >= BREAST_WIDE_SPAN * shoulderWidth;

    breastAgeSec += dt;
    if (breastPhase === "idle") {
      if (gathered) {
        breastPhase = "gathered";
        breastAgeSec = 0;
      }
    } else if (breastPhase === "gathered") {
      if (wideSweep && breastAgeSec <= BREAST_WINDOW_SEC) {
        breastPhase = "wide_sweep";
        breastAgeSec = 0;
      } else if (gathered) {
        breastAgeSec = 0;
      } else if (breastAgeSec > BREAST_WINDOW_SEC) {
        breastPhase = "idle";
        breastAgeSec = 0;
      }
    } else if (breastPhase === "wide_sweep") {
      if (gathered && breastAgeSec <= BREAST_WINDOW_SEC) {
        agedHistory.push({ ageSec: 0, weight: BREAST_STROKE_WEIGHT, style: "breaststroke" });
        newStrokes += 1;
        formCue = null;
        breastPhase = "gathered";
        breastAgeSec = 0;
      } else if (breastAgeSec > BREAST_WINDOW_SEC) {
        formCue = CUE_BREAST_HOLD;
        breastPhase = gathered ? "gathered" : "idle";
        breastAgeSec = 0;
      }
    }
  } else {
    breastPhase = "idle";
    breastAgeSec = 0;
  }

  const inBreaststrokeSweep = wideSweep || (breastPhase === "wide_sweep" && wristsLevel) || newStrokes > 0;

  // 3. Freestyle detector (alternating high-to-low arm pulls with unconditional 0.20s anti-synchronization guard)
  const highY = shoulderY + FREESTYLE_HIGH_RATIO * torsoHeight;
  const lowY = shoulderY + FREESTYLE_LOW_RATIO * torsoHeight;
  let leftNext: ArmAdvance;
  let rightNext: ArmAdvance;

  if (inBreaststrokeSweep) {
    leftNext = { phase: "idle", highAgeSec: 0, pulled: false };
    rightNext = { phase: "idle", highAgeSec: 0, pulled: false };
    lastPullSide = null;
  } else {
    leftNext = advanceArm(state.leftArmPhase, state.leftHighAgeSec, leftWrist, highY, lowY, dt);
    rightNext = advanceArm(state.rightArmPhase, state.rightHighAgeSec, rightWrist, highY, lowY, dt);

    if (leftNext.pulled && rightNext.pulled) {
      // Synchronized in-place up-down bobbing is not alternating Freestyle.
      lastPullSide = null;
      lastPullAgeSec = 0;
      formCue = CUE_ALTERNATE;
    } else if (leftNext.pulled || rightNext.pulled) {
      const side: ArmSide = leftNext.pulled ? "left" : "right";
      const opposite: ArmSide = side === "left" ? "right" : "left";
      const tooCloseToOtherPull = lastPullSide === opposite && lastPullAgeSec <= SIMULTANEOUS_GUARD_SEC;

      if (tooCloseToOtherPull) {
        // Staggered synchronized bobbing: retract any Freestyle pull credited within the 0.20s guard window.
        for (let i = agedHistory.length - 1; i >= 0; i -= 1) {
          const entry = agedHistory[i];
          if (entry && entry.style === "freestyle" && entry.ageSec <= SIMULTANEOUS_GUARD_SEC + 1e-6) {
            agedHistory.splice(i, 1);
            retractedStrokes += 1;
          }
        }
        lastPullSide = null;
        lastPullAgeSec = 0;
        formCue = CUE_ALTERNATE;
      } else if (lastPullSide === opposite) {
        agedHistory.push({ ageSec: 0, weight: 1, style: "freestyle" });
        newStrokes += 1;
        lastPullSide = side;
        lastPullAgeSec = 0;
        formCue = null;
      } else if (lastPullSide === side) {
        lastPullSide = side;
        lastPullAgeSec = 0;
        formCue = CUE_ALTERNATE;
      } else {
        // First pull primes alternation; the second alternating pull > 0.20s later scores the stroke.
        lastPullSide = side;
        lastPullAgeSec = 0;
      }
    }
  }

  // 4. Wiggle & static T-pose coaching detector
  const rawWristSpeed = wristMotionSpeed(leftWrist, rightWrist, state.lastLeftWrist, state.lastRightWrist, dt);
  const smoothedWristSpeed = approach(state.smoothedWristSpeed, rawWristSpeed, 5, dt);
  let wiggleSec = state.wiggleSec;
  let staticHoldSec = state.staticHoldSec;
  if (newStrokes > 0) {
    wiggleSec = 0;
    staticHoldSec = 0;
    formCue = null;
  } else {
    if (wideSweep && rawWristSpeed <= 0.2 && agedHistory.length === 0) {
      staticHoldSec += dt;
      if (staticHoldSec >= STATIC_HOLD_CUE_SEC - 1e-6 && !formCue) {
        formCue = CUE_BREAST_HOLD;
      }
    } else if (!wideSweep) {
      staticHoldSec = 0;
    }

    if (smoothedWristSpeed > WIGGLE_SPEED_THRESHOLD) {
      wiggleSec += dt;
      if (wiggleSec >= WIGGLE_CUE_SEC - 1e-6 && agedHistory.length === 0 && !formCue) {
        formCue = CUE_FULL_STROKES;
      }
    } else if (smoothedWristSpeed <= 0.2) {
      wiggleSec = Math.max(0, wiggleSec - dt * 0.8);
      if (wiggleSec === 0 && agedHistory.length > 0) {
        formCue = null;
      }
    }
  }

  // 5. Cadence -> speed easing & active style
  const targetSpeed = targetSpeedForHistory(agedHistory);
  const rate = targetSpeed >= state.swimSpeed ? SPEED_RISE_RATE : SPEED_DECAY_RATE;
  const swimSpeed = clamp(approach(state.swimSpeed, targetSpeed, rate, dt), SWIM_MIN_SPEED, 1);
  const activeStyle: SwimStyle = agedHistory.length > 0 ? (agedHistory[agedHistory.length - 1]?.style ?? "none") : "none";
  const styleJustSwitched = activeStyle !== "none" && activeStyle !== state.activeStyle;

  return {
    state: {
      headCenterX,
      headCalibSamples,
      headCalibElapsedSec,
      headCalibrated,
      lane,
      leftArmPhase: leftNext.phase,
      rightArmPhase: rightNext.phase,
      leftHighAgeSec: leftNext.highAgeSec,
      rightHighAgeSec: rightNext.highAgeSec,
      lastPullSide,
      lastPullAgeSec,
      breastPhase,
      breastAgeSec,
      strokeHistory: agedHistory,
      swimSpeed,
      activeStyle,
      smoothedWristSpeed,
      wiggleSec,
      staticHoldSec,
      lastLeftWrist: leftWrist ? { x: leftWrist.x, y: leftWrist.y } : null,
      lastRightWrist: rightWrist ? { x: rightWrist.x, y: rightWrist.y } : null,
      formCue,
      cleanStrokes: Math.max(0, state.cleanStrokes + newStrokes - retractedStrokes),
      visible: true,
    },
    newStrokes,
    styleJustSwitched,
  };
}
