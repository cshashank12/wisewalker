import type { BaseGameState, GameEngine, GameSoundEvent, StandingCalibration } from "../types";
import { DEFAULT_CALIBRATION } from "../types";
import {
  DEFAULT_SEED,
  appendParticles,
  approach,
  buildSummary,
  clamp,
  clampDt,
  createRng,
  spawnBurst,
  stepParticles,
  usablePoint,
} from "./engineUtils";

export interface SquatsState extends BaseGameState<"adult_squats"> {
  /** `down` from the moment the hips pass the glow line until they climb back above the standing line. */
  phase: "standing" | "down";
  /** The glowing bar the hips must drop below (normalized y, larger is lower). */
  targetLineY: number;
  /** The hips must climb back above this line to finish a rep. It sits above the glow line, so jitter cannot flip the phase. */
  standingLineY: number;
  /** Latest hip height, for drawing the hip marker. */
  hipY: number | null;
  /** 0 standing tall, 1 at full depth. Smoothed, so a bar or ring can fill without flicker. */
  chargeProgress: number;
  cooldownSec: number;
  cooldownRemainingSec: number;
  /** 1 right after a rep, fading to 0 while the bar "pops". */
  popFlash: number;
  celebrateSec: number;
  sinceRepSec: number;
  rngSeed: number;
}

export const SQUAT_COOLDOWN_SEC = 0.45;
const COMBO_WINDOW_SEC = 8;
const CELEBRATE_SEC = 0.9;
const CHARGE_RATE = 14;
const BURST_COLORS = ["#10B981", "#FDE68A", "#34D399", "#FFFFFF"];

const PROMPT_DROP = "Drop your hips below the glow line!";
const PROMPT_DEEP = "Nice depth — drive back up!";
const PROMPT_GREAT = "Great squat!";
const PROMPT_FRAME = "Step back so we can see your hips!";

/** Keeps the return line above the glow line even when a very low baseline pushes the glow line to its clamp. */
const MIN_LINE_GAP = 0.02;

export function squatLines(calibration: StandingCalibration): { targetLineY: number; standingLineY: number } {
  const targetLineY = clamp(calibration.standingHipY + Math.max(0.08, calibration.torsoHeight * 0.34), 0.48, 0.84);
  const standingLineY = calibration.standingHipY + Math.max(0.03, calibration.torsoHeight * 0.14);
  return { targetLineY, standingLineY: Math.min(standingLineY, targetLineY - MIN_LINE_GAP) };
}

export const adultSquatsEngine: GameEngine<SquatsState> = {
  id: "adult_squats",

  createInitialState(config) {
    return {
      kind: "adult_squats",
      ended: false,
      score: 0,
      reps: 0,
      combo: 0,
      maxCombo: 0,
      particles: [],
      prompt: PROMPT_DROP,
      phase: "standing",
      ...squatLines(DEFAULT_CALIBRATION),
      hipY: null,
      chargeProgress: 0,
      cooldownSec: SQUAT_COOLDOWN_SEC,
      cooldownRemainingSec: 0,
      popFlash: 0,
      celebrateSec: 0,
      sinceRepSec: 0,
      rngSeed: config.seed ?? DEFAULT_SEED,
    };
  },

  step(state, input) {
    const dt = clampDt(input.dtSec);
    const events: GameSoundEvent[] = [];
    const { targetLineY, standingLineY } = squatLines(input.calibration);
    const hip = usablePoint(input.pose?.hipCenter);

    let phase = state.phase;
    let { reps, combo, maxCombo, score } = state;
    let cooldownRemainingSec = Math.max(0, state.cooldownRemainingSec - dt);
    let celebrateSec = Math.max(0, state.celebrateSec - dt);
    let popFlash = Math.max(0, state.popFlash - dt / SQUAT_COOLDOWN_SEC);
    let sinceRepSec = state.sinceRepSec + dt;
    let rngSeed = state.rngSeed;
    let particles = stepParticles(state.particles, dt, input.reducedMotion);

    if (combo > 0 && sinceRepSec > COMBO_WINDOW_SEC) combo = 0;

    if (hip) {
      if (phase === "standing") {
        if (cooldownRemainingSec === 0 && hip.y >= targetLineY) phase = "down";
      } else if (hip.y <= standingLineY) {
        phase = "standing";
        reps += 1;
        combo += 1;
        maxCombo = Math.max(maxCombo, combo);
        score += 10 * Math.min(4, combo);
        cooldownRemainingSec = SQUAT_COOLDOWN_SEC;
        celebrateSec = CELEBRATE_SEC;
        popFlash = 1;
        sinceRepSec = 0;
        events.push("rep");
        if (combo % 5 === 0) events.push("combo");

        const rng = createRng(rngSeed);
        particles = appendParticles(particles, spawnBurst(rng, clamp(hip.x, 0.1, 0.9), targetLineY, BURST_COLORS, input.reducedMotion));
        rngSeed = rng.seed;
      }
    }

    const depth = hip ? clamp((hip.y - standingLineY) / (targetLineY - standingLineY), 0, 1) : 0;
    const chargeProgress = clamp(approach(state.chargeProgress, depth, CHARGE_RATE, dt), 0, 1);

    let prompt = PROMPT_DROP;
    if (!hip) prompt = PROMPT_FRAME;
    else if (phase === "down") prompt = PROMPT_DEEP;
    else if (celebrateSec > 0) prompt = PROMPT_GREAT;

    return {
      state: {
        ...state,
        score,
        reps,
        combo,
        maxCombo,
        particles,
        prompt,
        phase,
        targetLineY,
        standingLineY,
        hipY: hip ? hip.y : state.hipY,
        chargeProgress,
        cooldownRemainingSec,
        popFlash,
        celebrateSec,
        sinceRepSec,
        rngSeed,
      },
      events,
    };
  },

  summarize(state, elapsedSec) {
    return buildSummary({
      gameId: "adult_squats",
      state,
      elapsedSec,
      twoStarsAt: 6,
      threeStarsAt: 16,
      unit: { singular: "squat", plural: "squats" },
      emptyDetail: "We did not catch any squats this time. Step back so your hips are in view, then give it another go.",
    });
  },
};
