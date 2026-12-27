import type { GameId, GameResultSummary, Landmark2D } from "../types";
import { clamp, countLabel, formatElapsed, honestElapsedSec, roundDurationMin, starsForReps, usablePoint } from "./engineUtils";

/** One live posture rule evaluated every frame and rendered on the stage checklist. */
export interface FormCheck {
  id: string;
  label: string;
  ok: boolean;
  /** Short live readout such as `"94°"`, `"3° tilt"`, or `"Centered"`. */
  measured: string;
  /** Friendly single-sentence correction shown when `ok === false`. */
  cue: string;
}

/** A joint angle arc drawn directly on the camera canvas (green when in target, amber when off). */
export interface JointAngleVisual {
  vertex: { x: number; y: number };
  from: { x: number; y: number };
  to: { x: number; y: number };
  angleDeg: number;
  inRange: boolean;
}

/** Shared posture fields carried by all strict Form Coach & Yoga engine states. */
export interface PostureCoachFields {
  formValid: boolean;
  /** Rolling session form accuracy (0..100). */
  formAccuracyPct: number;
  goodFormSec: number;
  trackedFormSec: number;
  checks: FormCheck[];
  angleVisuals: JointAngleVisual[];
  /** Optional alignment guide lines (`plumb` vertical or `level` horizontal). */
  showShoulderLevel: boolean;
  showHipLevel: boolean;
  showPlumbLine: boolean;
  /** Optional 0..1 hold-ring progress for isometric posture & yoga holds. */
  holdProgress?: number;
  /** Optional live pose name shown in a stage pill (e.g. `"Warrior II (Left)"` or `"Tree Pose"`). */
  poseLabel?: string;
  /** Optional step counter for multi-pose yoga flows (e.g. `{ current: 2, total: 3 }`). */
  poseStep?: { current: number; total: number };
}

const RAD_TO_DEG = 180 / Math.PI;

/** Interior angle (0°..180°) formed at `vertex` by segments `vertex->a` and `vertex->c`, or `null` if degenerate. */
export function jointAngleDeg(
  a: Landmark2D | null | undefined,
  vertex: Landmark2D | null | undefined,
  c: Landmark2D | null | undefined,
): number | null {
  const pa = usablePoint(a);
  const pv = usablePoint(vertex);
  const pc = usablePoint(c);
  if (!pa || !pv || !pc) return null;

  const ux = pa.x - pv.x;
  const uy = pa.y - pv.y;
  const vx = pc.x - pv.x;
  const vy = pc.y - pv.y;
  const lenU = Math.hypot(ux, uy);
  const lenV = Math.hypot(vx, vy);
  if (lenU < 1e-5 || lenV < 1e-5) return null;

  const cos = clamp((ux * vx + uy * vy) / (lenU * lenV), -1, 1);
  return Math.acos(cos) * RAD_TO_DEG;
}

/** Unsigned tilt in degrees of the line joining `left` and `right` relative to horizontal (`0°` = perfectly level). */
export function lineTiltDeg(
  left: Landmark2D | null | undefined,
  right: Landmark2D | null | undefined,
): number | null {
  const l = usablePoint(left);
  const r = usablePoint(right);
  if (!l || !r) return null;
  const dx = Math.abs(r.x - l.x);
  const dy = Math.abs(r.y - l.y);
  if (dx < 1e-5 && dy < 1e-5) return null;
  return Math.atan2(dy, dx) * RAD_TO_DEG;
}

/** Absolute horizontal offset of `head` from the torso centerline (`shoulderCenter` / `hipCenter`). */
export function spineAlignmentOffset(
  head: Landmark2D | null | undefined,
  shoulderCenter: Landmark2D | null | undefined,
  hipCenter?: Landmark2D | null | undefined,
): number | null {
  const h = usablePoint(head);
  const s = usablePoint(shoulderCenter);
  if (!h || !s) return null;
  const hips = usablePoint(hipCenter);
  const anchorX = hips ? (s.x + hips.x) / 2 : s.x;
  return Math.abs(h.x - anchorX);
}

export function buildAngleVisual(
  a: Landmark2D | null | undefined,
  vertex: Landmark2D | null | undefined,
  c: Landmark2D | null | undefined,
  inRange: boolean,
): JointAngleVisual | null {
  const angle = jointAngleDeg(a, vertex, c);
  if (angle === null || !a || !vertex || !c) return null;
  return {
    vertex: { x: vertex.x, y: vertex.y },
    from: { x: a.x, y: a.y },
    to: { x: c.x, y: c.y },
    angleDeg: Math.round(angle),
    inRange,
  };
}

export function updateAccuracy(
  prevGoodSec: number,
  prevTrackedSec: number,
  dt: number,
  bodyVisible: boolean,
  formValid: boolean,
): { goodFormSec: number; trackedFormSec: number; formAccuracyPct: number } {
  const trackedFormSec = bodyVisible ? prevTrackedSec + dt : prevTrackedSec;
  const goodFormSec = bodyVisible && formValid ? prevGoodSec + dt : prevGoodSec;
  const formAccuracyPct = trackedFormSec > 0.001 ? Math.round(clamp((goodFormSec / trackedFormSec) * 100, 0, 100)) : 100;
  return { goodFormSec, trackedFormSec, formAccuracyPct };
}

export function firstCorrectionCue(checks: readonly FormCheck[]): string | null {
  const failing = checks.find((c) => !c.ok);
  return failing ? failing.cue : null;
}

export function buildPostureSummary(spec: {
  gameId: GameId;
  state: { score: number; reps: number; maxCombo: number; formAccuracyPct: number };
  elapsedSec: number;
  twoStarsAt: number;
  threeStarsAt: number;
  unit: { singular: string; plural: string };
  emptyDetail: string;
}): GameResultSummary {
  const { state } = spec;
  const stars = starsForReps(state.reps, spec.twoStarsAt, spec.threeStarsAt);
  const elapsedSec = honestElapsedSec(spec.elapsedSec);
  const accuracy = clamp(Math.round(state.formAccuracyPct), 0, 100);
  const base = {
    gameId: spec.gameId,
    score: state.score,
    reps: state.reps,
    maxCombo: state.maxCombo,
    stars,
    elapsedSec,
    durationMin: roundDurationMin(elapsedSec),
  };
  if (state.reps === 0) {
    return { ...base, headline: `Form practice · ${accuracy}% posture accuracy`, detail: spec.emptyDetail };
  }
  const praise = accuracy >= 85 ? "textbook form!" : accuracy >= 70 ? "solid control!" : "nice progress!";
  return {
    ...base,
    headline: `${countLabel(state.reps, spec.unit.singular, spec.unit.plural)} · ${accuracy}% form — ${praise}`,
    detail: `You practiced for ${formatElapsed(elapsedSec)} with ${accuracy}% clean posture accuracy and ${state.score} points.`,
  };
}
