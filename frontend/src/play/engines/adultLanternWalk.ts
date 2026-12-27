import { kneeSpans } from "../pose/bodyMeasurements";
import { MAX_POSE_AGE_MS, type BaseGameState, type GameEngine } from "../types";
import { buildSummary, clampDt } from "./engineUtils";

type Side = "left" | "right";
interface Leg {
  rest: number | null;
  previous: number | null;
  liftSinceMs: number | null;
  raised: boolean;
}
const UNSEEN: Leg = { rest: null, previous: null, liftSinceMs: null, raised: false };

export interface LanternWalkState extends BaseGameState<"adult_lantern_walk"> {
  lastSide: Side | null;
  left: Leg;
  right: Leg;
  lastFrameMs: number | null;
  sinceStep: number;
  sample: number | null;
  cadence: number | null;
  lightProgress: number;
}

const FIND_PACE = "Alternate small steps to find your own rhythm.";
const PAUSE_SEC = 3.2;
const MIN_INTERVAL = 0.48;
const RHYTHM_SEC_PER_LIGHT = 4;
const CONFIRM_LIFT_MS = 80;
const LIFT_IN_BODY_WIDTHS = 0.12;

function observeLeg(leg: Leg, span: number, nowMs: number, continuous: boolean): Leg {
  // Loss breaks corroboration, but is not evidence that a held knee lowered to a new rest.
  if (!continuous || leg.previous === null) return { ...leg, previous: span, liftSinceMs: null };
  // The longest extension supported by two observations is this leg's rest, even if the round started mid-step.
  const supported = Math.min(leg.previous, span);
  const rest = Math.max(leg.rest ?? supported, supported);
  const lift = rest - span;
  const lowered = rest - supported <= LIFT_IN_BODY_WIDTHS / 2;
  const liftSinceMs = !leg.raised && lift >= LIFT_IN_BODY_WIDTHS ? leg.liftSinceMs ?? nowMs : null;
  const raised = leg.raised ? !lowered : liftSinceMs !== null && nowMs - liftSinceMs >= CONFIRM_LIFT_MS;
  return { rest, previous: span, liftSinceMs: raised ? null : liftSinceMs, raised };
}

export const adultLanternWalkEngine: GameEngine<LanternWalkState> = {
  id: "adult_lantern_walk",
  createInitialState: () => ({
    kind: "adult_lantern_walk", ended: false, score: 0, reps: 0, combo: 0, maxCombo: 0,
    particles: [], prompt: FIND_PACE, lastSide: null, left: UNSEEN, right: UNSEEN, lastFrameMs: null,
    sinceStep: 0, sample: null, cadence: null, lightProgress: 0,
  }),
  step(state, { pose, dtSec }) {
    const dt = clampDt(dtSec);
    const next = { ...state, sinceStep: state.sinceStep + dt };
    if (next.sinceStep > PAUSE_SEC) {
      // Forget the tempo, not the last lifted side: a held leg cannot become a fresh step after a pause.
      next.sample = null;
      next.cadence = null;
      next.lightProgress = 0;
      next.combo = 0;
      next.prompt = FIND_PACE;
    }
    const spans = pose?.source === "practice" ? kneeSpans(pose) : pose?.observedKneeSpans;
    if (!pose || pose.source === "motion_fallback" || !spans || !Number.isFinite(pose.timestampMs)) {
      next.lastFrameMs = null;
      next.prompt = pose?.source === "motion_fallback"
        ? "Try keyboard controls to march without knee tracking."
        : "Bring your shoulders, hips and knees into view, or try Practice Mode.";
      return { state: next, events: [] };
    }
    const now = pose.timestampMs;
    if (state.lastFrameMs !== null && now <= state.lastFrameMs) return { state: next, events: [] };
    const continuous = state.lastFrameMs !== null && now - state.lastFrameMs <= MAX_POSE_AGE_MS;
    next.lastFrameMs = now;
    next.left = observeLeg(state.left, spans.left, now, continuous);
    next.right = observeLeg(state.right, spans.right, now, continuous);
    if (next.left.raised === next.right.raised) return { state: next, events: [] };
    const side = next.left.raised ? "left" : "right";
    if (state[side].raised || side === state.lastSide) return { state: next, events: [] };
    const interval = next.sinceStep;
    next.lastSide = side;
    next.sinceStep = 0;
    if (!state.lastSide || interval > PAUSE_SEC) return { state: next, events: [] };
    if (interval < MIN_INTERVAL) {
      next.sample = null;
      next.prompt = "Take your time. Small, easy steps are enough.";
      return { state: next, events: [] };
    }
    if (!next.cadence) {
      if (next.sample !== null && Math.abs(interval - next.sample) <= next.sample * 0.3) {
        next.cadence = (next.sample + interval) / 2;
        next.prompt = "Rhythm found! Keep this comfortable pace.";
      }
      next.sample = interval;
      return { state: next, events: [] };
    }
    const ratio = interval / next.cadence;
    if (ratio < 0.72 || ratio > 1.4) {
      next.prompt = "Return to your easy beat, or pause to find a new one.";
      return { state: next, events: [] };
    }
    // Bank time in rhythm, not a point per footfall. A faster walker cannot buy extra light.
    next.lightProgress += Math.min(interval, next.cadence) / RHYTHM_SEC_PER_LIGHT;
    next.prompt = "Keep your easy beat to light the path.";
    if (next.lightProgress + 1e-8 < 1) return { state: next, events: [] };
    next.lightProgress = Math.max(0, next.lightProgress - 1);
    next.reps++;
    next.score += 10;
    next.combo++;
    next.maxCombo = Math.max(next.maxCombo, next.combo);
    next.prompt = `Lantern ${next.reps} is glowing!`;
    return { state: next, events: ["star"] };
  },
  summarize(state, elapsedSec) {
    return buildSummary({ state, elapsedSec, gameId: state.kind, twoStarsAt: 3, threeStarsAt: 6,
      unit: { singular: "lantern lit", plural: "lanterns lit" }, emptyDetail: "Try a few small alternating steps, then keep your own easy beat." });
  },
};
