import type { BaseGameState, GameEngine, GameSoundEvent, GameStartConfig, GameStepInput } from "../types";
import {
  DEFAULT_SEED,
  appendParticles,
  buildSummary,
  clampDt,
  createRng,
  spawnBurst,
  stepParticles,
  usablePoint,
  type SeededRng,
} from "./engineUtils";

export type PunchSide = "left" | "right";

export interface BoxingPad {
  id: string;
  side: PunchSide;
  x: number;
  y: number;
  radius: number;
  hitRadius: number;
  ageSec: number;
  maxAgeSec: number;
  color: string;
}

export interface BoxingJabsState extends BaseGameState<"adult_boxing_jabs"> {
  pad: BoxingPad;
  cooldownSec: number;
  rngSeed: number;
  nextPadNumber: number;
}

const PAD_RADIUS = 0.082;
const PAD_HIT_RADIUS = 0.125;
const PAD_MAX_AGE_SEC = 4.2;
const PUNCH_COOLDOWN_SEC = 0.28;
const LEFT_COLOR = "#38BDF8";
const RIGHT_COLOR = "#10B981";
const BURST_PALETTE = ["#38BDF8", "#10B981", "#F59E0B", "#FFFFFF"] as const;

function spawnPad(rng: SeededRng, side: PunchSide, index: number, shoulderY: number): BoxingPad {
  const x = side === "left" ? rng.range(0.24, 0.38) : rng.range(0.62, 0.76);
  const baseY = Math.min(0.62, Math.max(0.32, shoulderY + 0.04));
  const y = Math.min(0.68, Math.max(0.26, baseY + rng.range(-0.08, 0.08)));
  return {
    id: `pad-${index}`,
    side,
    x,
    y,
    radius: PAD_RADIUS,
    hitRadius: PAD_HIT_RADIUS,
    ageSec: 0,
    maxAgeSec: PAD_MAX_AGE_SEC,
    color: side === "left" ? LEFT_COLOR : RIGHT_COLOR,
  };
}

function promptFor(side: PunchSide): string {
  return side === "left" ? "Jab the blue pad with your left hand!" : "Punch the green pad with your right hand!";
}

export const adultBoxingJabsEngine: GameEngine<BoxingJabsState> = {
  id: "adult_boxing_jabs",

  createInitialState(config: GameStartConfig): BoxingJabsState {
    const rng = createRng(config.seed ?? DEFAULT_SEED);
    const pad = spawnPad(rng, "left", 1, 0.42);
    return {
      kind: "adult_boxing_jabs",
      ended: false,
      score: 0,
      reps: 0,
      combo: 0,
      maxCombo: 0,
      particles: [],
      prompt: promptFor(pad.side),
      pad,
      cooldownSec: 0,
      rngSeed: rng.seed,
      nextPadNumber: 2,
    };
  },

  step(state: BoxingJabsState, input: GameStepInput): { state: BoxingJabsState; events: GameSoundEvent[] } {
    const dt = clampDt(input.dtSec);
    const events: GameSoundEvent[] = [];
    const rng = createRng(state.rngSeed);

    let particles = stepParticles(state.particles, dt, input.reducedMotion);
    let cooldownSec = Math.max(0, state.cooldownSec - dt);
    let pad: BoxingPad = { ...state.pad, ageSec: state.pad.ageSec + dt };
    let reps = state.reps;
    let score = state.score;
    let combo = state.combo;
    let maxCombo = state.maxCombo;
    let nextPadNumber = state.nextPadNumber;
    const shoulderY = input.pose?.shoulderCenter?.y ?? input.calibration.standingShoulderY;

    const hand = usablePoint(pad.side === "left" ? input.pose?.leftHand : input.pose?.rightHand);
    const hit = hand !== null && cooldownSec <= 0 && Math.hypot(hand.x - pad.x, hand.y - pad.y) <= pad.hitRadius;

    if (hit) {
      reps += 1;
      combo += 1;
      maxCombo = Math.max(maxCombo, combo);
      score += 10 * Math.min(4, combo);
      events.push("pop");
      if (combo % 5 === 0) events.push("combo");
      particles = appendParticles(particles, spawnBurst(rng, pad.x, pad.y, BURST_PALETTE, input.reducedMotion));
      const nextSide: PunchSide = pad.side === "left" ? "right" : "left";
      pad = spawnPad(rng, nextSide, nextPadNumber, shoulderY);
      nextPadNumber += 1;
      cooldownSec = PUNCH_COOLDOWN_SEC;
    } else if (pad.ageSec >= pad.maxAgeSec) {
      combo = 0;
      const nextSide: PunchSide = pad.side === "left" ? "right" : "left";
      pad = spawnPad(rng, nextSide, nextPadNumber, shoulderY);
      nextPadNumber += 1;
    }

    return {
      state: {
        ...state,
        score,
        reps,
        combo,
        maxCombo,
        particles,
        pad,
        cooldownSec,
        rngSeed: rng.seed,
        nextPadNumber,
        prompt: hand ? promptFor(pad.side) : "Keep both hands in view to punch the glowing pads!",
      },
      events,
    };
  },

  summarize(state: BoxingJabsState, elapsedSec: number) {
    return buildSummary({
      gameId: "adult_boxing_jabs",
      state,
      elapsedSec,
      twoStarsAt: 16,
      threeStarsAt: 32,
      unit: { singular: "jab", plural: "jabs" },
      emptyDetail: "Throw quick left and right jabs at the glowing pads right from your chair.",
    });
  },
};
