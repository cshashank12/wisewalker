import type { BodyPose, Landmark2D, RawPoseLandmarks } from "../types";
import type { PoseTracker } from "./createTracker";
import { PoseSmoother } from "./poseSmoothing";

type LateralAction = "left" | "right";
type PoseAction = "duck" | "jump" | "leftHand" | "rightHand" | "leftKnee" | "rightKnee" | "leftKick" | "rightKick";
type Action = LateralAction | PoseAction;
export type PracticePoseMode = "body" | "brush" | "march" | "hand-keys";

/** Keys are matched case-insensitively. `" "` is what browsers report for the space bar. */
const KEY_ACTIONS: Readonly<Record<string, Action>> = {
  arrowleft: "left",
  a: "left",
  arrowright: "right",
  d: "right",
  arrowdown: "duck",
  s: "duck",
  " ": "jump",
  space: "jump",
  spacebar: "jump",
  arrowup: "jump",
  w: "jump",
  q: "leftHand",
  e: "rightHand",
  "1": "leftKnee",
  j: "leftKnee",
  "2": "rightKnee",
  k: "rightKnee",
  z: "leftKick",
  c: "rightKick",
};

const POSE_ACTIONS: readonly PoseAction[] = ["duck", "jump", "leftHand", "rightHand", "leftKnee", "rightKnee", "leftKick", "rightKick"];

/** Where the torso stands in each lane, in mirrored normalized space. */
export const LANE_X = { left: 0.24, center: 0.5, right: 0.76 } as const;
/** How fast the body eases toward what the keys ask for (per second). */
const EASE_RATE = 16;
/** A key tapped faster than a frame still shows for this long, so a quick tap is never lost between two frames. */
const TAP_HOLD_MS = 200;
const JUMP_HOLD_MS = 320;

const REST = {
  headY: 0.15,
  shoulderY: 0.3,
  hipY: 0.56,
  kneeY: 0.72,
  ankleY: 0.88,
  wristY: 0.54,
  shoulderHalfWidth: 0.1,
  hipHalfWidth: 0.06,
  limbHalfWidth: 0.07,
  wristHalfWidth: 0.18,
} as const;
const DUCK = { headY: 0.46, shoulderY: 0.54, hipY: 0.76, kneeY: 0.78, wristDrop: 0.2 } as const;
const JUMP = { lift: 0.1, kneeTuck: 0.06, handLift: 0.12 } as const;
const HAND_OVERHEAD = { y: 0.06, halfWidth: 0.1 } as const;
const KNEE_HIGH_Y = 0.46;
const LIFTED_ANKLE_Y = 0.74;
const KICK = { reach: 0.26, y: 0.76 } as const;
/** Pointer in the upper part of the stage drives a hand, in the lower part a foot. */
const POINTER_HAND_FOOT_SPLIT_Y = 0.62;
const COORD_RANGE = { min: 0.02, max: 0.98 } as const;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function lerp(from: number, to: number, amount: number): number {
  return from + (to - from) * amount;
}

function lm(x: number, y: number): Landmark2D {
  return { x: clamp(x, COORD_RANGE.min, COORD_RANGE.max), y: clamp(y, COORD_RANGE.min, COORD_RANGE.max), visibility: 1 };
}

function normalizeKey(key: string): string {
  return key.toLowerCase();
}

function emptyAmounts(): Record<PoseAction, number> {
  return { duck: 0, jump: 0, leftHand: 0, rightHand: 0, leftKnee: 0, rightKnee: 0, leftKick: 0, rightKick: 0 };
}

/**
 * Practice Mode: turns the keyboard and a mouse or finger into a live `BodyPose`, so every game can be played with no
 * camera at all.
 *
 * - Left / Right (or A / D): the whole torso eases into the left, center or right lane. If both are held, the one
 *   pressed last wins.
 * - Down (or S): duck or squat. Space, Up or W: jump. Q / E: left / right hand overhead. 1 / 2 (or J / K): left / right
 *   knee up. Z / C: kick the left / right foot out onto the floor.
 * - `setPointer(x, y)` (normalized to the stage): in the upper part the nearest hand goes to the pointer, in the lower
 *   part the nearest foot does, which is how Bubble Pop and Overhead Tap are played with a mouse or a finger.
 *
 * The pose is mirrored already, so it is built with `mirror = false`.
 */
export class KeyboardPoseController implements PoseTracker {
  readonly source = "practice" as const;
  constructor(private readonly mode: PracticePoseMode = "body") {}
  private readonly smoother = new PoseSmoother({ alpha: 1 });
  /** Pressed keys, mapped to the order they were pressed in. */
  private readonly held = new Map<string, number>();
  private pressCounter = 0;
  /** Actions pressed since the last frame, so a tap shorter than a frame still gets its minimum hold. */
  private readonly pendingTaps = new Set<Action>();
  private holdUntilMs: Partial<Record<Action, number>> = {};
  private amounts = emptyAmounts();
  private laneX: number = LANE_X.center;
  private pointer: { x: number; y: number } | null = null;
  private lastNowMs: number | null = null;

  /** Returns `true` when the key is one the controller uses, so the page can stop it scrolling or moving focus. */
  onKeyDown(key: string): boolean {
    const normalized = normalizeKey(key);
    if (this.mode === "brush") {
      const step = 0.04;
      const dx = normalized === "arrowleft" ? -step : normalized === "arrowright" ? step : 0;
      const dy = normalized === "arrowup" ? -step : normalized === "arrowdown" ? step : 0;
      if (!dx && !dy) return false;
      this.setPointer((this.pointer?.x ?? 0.5) + dx, (this.pointer?.y ?? 0.5) + dy);
      return true;
    }
    const action = KEY_ACTIONS[normalized];
    if (!action) return false;
    if (!this.held.has(normalized)) {
      this.pressCounter += 1;
      this.held.set(normalized, this.pressCounter);
      this.pendingTaps.add(action);
    }
    return true;
  }

  onKeyUp(key: string): void {
    this.held.delete(normalizeKey(key));
  }

  /** Normalized stage position `[0..1, 0..1]`. Values outside the stage are clamped; non-numbers are ignored. */
  setPointer(x: number, y: number): void {
    if (this.mode === "hand-keys" || !Number.isFinite(x) || !Number.isFinite(y)) return;
    this.pointer = { x: clamp(x, 0, 1), y: clamp(y, 0, 1) };
  }

  clearPointer(): void {
    if (this.mode !== "brush") this.pointer = null;
  }

  /** Lets go of every key and the pointer, and puts the body back to a neutral stance on the next frame. */
  reset(): void {
    this.held.clear();
    this.pendingTaps.clear();
    this.holdUntilMs = {};
    this.pointer = null;
    this.amounts = emptyAmounts();
    this.laneX = LANE_X.center;
    this.lastNowMs = null;
  }

  detect(_video: HTMLVideoElement | null, nowMs: number): BodyPose {
    const now = Number.isFinite(nowMs) ? nowMs : (this.lastNowMs ?? 0);
    const dtSec = this.lastNowMs === null ? Number.POSITIVE_INFINITY : Math.max(0, (now - this.lastNowMs) / 1000);
    this.lastNowMs = now;
    this.step(now, dtSec);
    return this.buildPose(now);
  }

  dispose(): void {
    this.reset();
  }

  private isActive(action: Action, nowMs: number): boolean {
    for (const [key] of this.held) if (KEY_ACTIONS[key] === action) return true;
    return nowMs < (this.holdUntilMs[action] ?? Number.NEGATIVE_INFINITY);
  }

  private step(nowMs: number, dtSec: number): void {
    for (const action of this.pendingTaps) {
      this.holdUntilMs[action] = nowMs + (action === "jump" ? JUMP_HOLD_MS : TAP_HOLD_MS);
    }
    this.pendingTaps.clear();

    // `dtSec` is infinite on the very first frame, which snaps the body straight to what the keys ask for.
    const follow = Number.isFinite(dtSec) ? 1 - Math.exp(-EASE_RATE * dtSec) : 1;
    for (const action of POSE_ACTIONS) {
      this.amounts[action] += ((this.isActive(action, nowMs) ? 1 : 0) - this.amounts[action]) * follow;
    }
    this.laneX += (this.laneTarget(nowMs) - this.laneX) * follow;
  }

  /** The lane asked for by the lateral key pressed most recently (a quick tap is held briefly), or the center. */
  private laneTarget(nowMs: number): number {
    let newest = 0;
    let direction: LateralAction | null = null;
    for (const [key, order] of this.held) {
      const action = KEY_ACTIONS[key];
      if ((action === "left" || action === "right") && order > newest) {
        newest = order;
        direction = action;
      }
    }
    if (!direction) {
      const leftTap = nowMs < (this.holdUntilMs.left ?? Number.NEGATIVE_INFINITY);
      const rightTap = nowMs < (this.holdUntilMs.right ?? Number.NEGATIVE_INFINITY);
      if (leftTap !== rightTap) direction = leftTap ? "left" : "right";
    }
    return direction ? LANE_X[direction] : LANE_X.center;
  }

  private buildPose(nowMs: number): BodyPose {
    const { duck, jump } = this.amounts;
    const x = this.laneX;
    const lift = jump * JUMP.lift;

    const headY = lerp(REST.headY, DUCK.headY, duck) - lift;
    const shoulderY = lerp(REST.shoulderY, DUCK.shoulderY, duck) - lift;
    const hipY = lerp(REST.hipY, DUCK.hipY, duck) - lift;
    const baseKneeY = lerp(REST.kneeY, DUCK.kneeY, duck) - jump * JUMP.kneeTuck;
    const baseAnkleY = REST.ankleY - lift;
    const baseWristY = REST.wristY + duck * DUCK.wristDrop - jump * JUMP.handLift;

    const raw: RawPoseLandmarks = {
      nose: lm(x, headY),
      leftShoulder: lm(x - REST.shoulderHalfWidth, shoulderY),
      rightShoulder: lm(x + REST.shoulderHalfWidth, shoulderY),
      leftHip: lm(x - REST.hipHalfWidth, hipY),
      rightHip: lm(x + REST.hipHalfWidth, hipY),
    };

    for (const side of ["left", "right"] as const) {
      const sign = side === "left" ? -1 : 1;
      const handUp = this.amounts[side === "left" ? "leftHand" : "rightHand"];
      const kneeUp = this.amounts[side === "left" ? "leftKnee" : "rightKnee"];
      const kick = this.amounts[side === "left" ? "leftKick" : "rightKick"];

      const shoulderX = x + sign * REST.shoulderHalfWidth;
      const wrist = lm(lerp(x + sign * REST.wristHalfWidth, x + sign * HAND_OVERHEAD.halfWidth, handUp), lerp(baseWristY, HAND_OVERHEAD.y, handUp));
      const stepKneeY = this.mode === "march" ? REST.kneeY - 0.05 : KNEE_HIGH_Y;
      const stepAnkleY = this.mode === "march" ? REST.ankleY - 0.04 : LIFTED_ANKLE_Y;
      const knee = lm(x + sign * REST.limbHalfWidth, lerp(baseKneeY, stepKneeY, kneeUp));
      const ankleY = lerp(lerp(baseAnkleY, stepAnkleY, kneeUp), KICK.y, kick);
      const ankle = lm(x + sign * (REST.limbHalfWidth + kick * KICK.reach), ankleY);

      raw[side === "left" ? "leftWrist" : "rightWrist"] = wrist;
      raw[side === "left" ? "leftKnee" : "rightKnee"] = knee;
      raw[side === "left" ? "leftAnkle" : "rightAnkle"] = ankle;
      raw[side === "left" ? "leftElbow" : "rightElbow"] = lm((shoulderX + wrist.x) / 2, (shoulderY + wrist.y) / 2);
    }

    this.applyPointer(raw);
    // The controller eases itself, so the smoother is only used to build the derived head/hand/hip/foot points.
    this.smoother.reset();
    return this.smoother.update(raw, nowMs, "practice", false);
  }

  /** Puts the nearest hand (upper area) or foot (lower area) exactly on the pointer. */
  private applyPointer(raw: RawPoseLandmarks): void {
    if (this.mode === "brush") {
      const brush = this.pointer ?? { x: 0.5, y: 0.5 };
      raw.rightWrist = { ...brush, visibility: 1 };
      raw.leftWrist = null;
      return;
    }
    const pointer = this.pointer;
    if (!pointer) return;
    const left = pointer.x < 0.5;
    const target: Landmark2D = { x: pointer.x, y: pointer.y, visibility: 1 };

    if (pointer.y < POINTER_HAND_FOOT_SPLIT_Y) {
      const shoulder = raw[left ? "leftShoulder" : "rightShoulder"] as Landmark2D;
      raw[left ? "leftWrist" : "rightWrist"] = target;
      raw[left ? "leftElbow" : "rightElbow"] = { x: (shoulder.x + target.x) / 2, y: (shoulder.y + target.y) / 2, visibility: 1 };
    } else {
      const hip = raw[left ? "leftHip" : "rightHip"] as Landmark2D;
      raw[left ? "leftAnkle" : "rightAnkle"] = target;
      const knee = raw[left ? "leftKnee" : "rightKnee"] as Landmark2D;
      raw[left ? "leftKnee" : "rightKnee"] = { x: (hip.x + target.x) / 2, y: knee.y, visibility: 1 };
    }
  }
}
