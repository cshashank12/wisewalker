import type { BaseGameState, GameEngine, GameSoundEvent, Landmark2D, StandingCalibration } from "../types";
import { DEFAULT_CALIBRATION } from "../types";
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

export type OrbZone = 0 | 1 | 2;

export interface OverheadOrb {
  id: string;
  x: number;
  y: number;
  /** Drawn size. */
  radius: number;
  /** A hand closer than this pops the orb. A little bigger than the drawn orb, so reaching feels forgiving. */
  hitRadius: number;
  ageSec: number;
  maxAgeSec: number;
  color: string;
  /** Upper-left (0), upper-center (1) or upper-right (2). */
  zone: OrbZone;
}

export interface OverheadTapState extends BaseGameState<"adult_overhead_tap"> {
  orbs: OverheadOrb[];
  nextOrbId: number;
  promptHoldSec: number;
  rngSeed: number;
}

export const ORB_COUNT = 2;
export const ORB_RADIUS = 0.075;
export const ORB_HIT_RADIUS = 0.11;
export const ORB_MAX_AGE_SEC = 4.5;
const ORB_MIN_Y = 0.12;
/** A new orb tries not to appear right under a hand, so a replacement is never popped by accident. */
const SPAWN_CLEARANCE = 0.04;
const SPAWN_ATTEMPTS = 6;
const ZONES: readonly OrbZone[] = [0, 1, 2];
const ZONE_X_RANGES: Record<OrbZone, readonly [number, number]> = {
  0: [0.14, 0.3],
  1: [0.42, 0.58],
  2: [0.7, 0.86],
};
const ORB_COLORS = ["#F59E0B", "#38BDF8", "#34D399", "#F472B6"];

const PROMPT_REACH = "Reach up and pop the glowing orbs!";
const PROMPT_HANDS = "Bring your hands into view!";
const PROMPT_POP = "Nice pop — reach for the next one!";
const PROMPT_FADE = "Almost! Reach a little faster for the next one.";
const POP_PROMPT_SEC = 0.9;
const FADE_PROMPT_SEC = 1.2;

function maxOrbY(calibration: StandingCalibration): number {
  return Math.max(0.24, calibration.standingShoulderY - 0.02);
}

function pickZone(rng: SeededRng, occupied: ReadonlySet<OrbZone>, avoid: ReadonlySet<OrbZone>): OrbZone {
  const fresh = ZONES.filter((zone) => !occupied.has(zone) && !avoid.has(zone));
  if (fresh.length > 0) return rng.pick(fresh);
  const free = ZONES.filter((zone) => !occupied.has(zone));
  return rng.pick(free.length > 0 ? free : ZONES);
}

function spawnOrb(rng: SeededRng, id: number, calibration: StandingCalibration, zone: OrbZone, hands: readonly Landmark2D[]): OverheadOrb {
  const [minX, maxX] = ZONE_X_RANGES[zone];
  let x = rng.range(minX, maxX);
  let y = rng.range(ORB_MIN_Y, maxOrbY(calibration));
  for (let attempt = 1; attempt < SPAWN_ATTEMPTS; attempt += 1) {
    if (hands.every((hand) => Math.hypot(hand.x - x, hand.y - y) > ORB_HIT_RADIUS + SPAWN_CLEARANCE)) break;
    x = rng.range(minX, maxX);
    y = rng.range(ORB_MIN_Y, maxOrbY(calibration));
  }
  return {
    id: `orb-${id}`,
    x,
    y,
    radius: ORB_RADIUS,
    hitRadius: ORB_HIT_RADIUS,
    ageSec: 0,
    maxAgeSec: ORB_MAX_AGE_SEC,
    color: rng.pick(ORB_COLORS),
    zone,
  };
}

/** Tops `orbs` back up to {@link ORB_COUNT}, always using zones that are not taken so orbs stay spread across the screen. */
function fillOrbs(
  orbs: readonly OverheadOrb[],
  nextOrbId: number,
  rng: SeededRng,
  calibration: StandingCalibration,
  avoid: ReadonlySet<OrbZone>,
  hands: readonly Landmark2D[],
): { orbs: OverheadOrb[]; nextOrbId: number } {
  const filled = [...orbs];
  let id = nextOrbId;
  while (filled.length < ORB_COUNT) {
    const zone = pickZone(rng, new Set(filled.map((orb) => orb.zone)), avoid);
    filled.push(spawnOrb(rng, id, calibration, zone, hands));
    id += 1;
  }
  return { orbs: filled, nextOrbId: id };
}

export const adultOverheadTapEngine: GameEngine<OverheadTapState> = {
  id: "adult_overhead_tap",

  createInitialState(config) {
    const rng = createRng(config.seed ?? DEFAULT_SEED);
    const { orbs, nextOrbId } = fillOrbs([], 1, rng, DEFAULT_CALIBRATION, new Set(), []);
    return {
      kind: "adult_overhead_tap",
      ended: false,
      score: 0,
      reps: 0,
      combo: 0,
      maxCombo: 0,
      particles: [],
      prompt: PROMPT_REACH,
      orbs,
      nextOrbId,
      promptHoldSec: 0,
      rngSeed: rng.seed,
    };
  },

  step(state, input) {
    const dt = clampDt(input.dtSec);
    const events: GameSoundEvent[] = [];
    const rng = createRng(state.rngSeed);
    const hands = [usablePoint(input.pose?.leftHand), usablePoint(input.pose?.rightHand)].filter((hand): hand is Landmark2D => hand !== null);

    const survivors: OverheadOrb[] = [];
    const popped: OverheadOrb[] = [];
    let expired = 0;
    for (const orb of state.orbs) {
      const aged = { ...orb, ageSec: orb.ageSec + dt };
      if (hands.some((hand) => Math.hypot(hand.x - aged.x, hand.y - aged.y) <= aged.hitRadius)) popped.push(aged);
      else if (aged.ageSec >= aged.maxAgeSec) expired += 1;
      else survivors.push(aged);
    }

    let { reps, combo, maxCombo, score } = state;
    let particles = stepParticles(state.particles, dt, input.reducedMotion);

    if (expired > 0) combo = 0;
    for (const orb of popped) {
      reps += 1;
      combo += 1;
      maxCombo = Math.max(maxCombo, combo);
      score += 10 * Math.min(4, combo);
      events.push("pop");
      if (combo % 5 === 0) events.push("combo");
      particles = appendParticles(particles, spawnBurst(rng, orb.x, orb.y, [orb.color, "#FFFFFF", "#FDE68A"], input.reducedMotion));
    }

    const refilled = fillOrbs(survivors, state.nextOrbId, rng, input.calibration, new Set(popped.map((orb) => orb.zone)), hands);

    let prompt = state.prompt;
    let promptHoldSec = Math.max(0, state.promptHoldSec - dt);
    if (popped.length > 0) {
      prompt = PROMPT_POP;
      promptHoldSec = POP_PROMPT_SEC;
    } else if (expired > 0) {
      prompt = PROMPT_FADE;
      promptHoldSec = FADE_PROMPT_SEC;
    } else if (promptHoldSec === 0) {
      prompt = hands.length === 0 ? PROMPT_HANDS : PROMPT_REACH;
    }

    return {
      state: {
        ...state,
        score,
        reps,
        combo,
        maxCombo,
        particles,
        prompt,
        orbs: refilled.orbs,
        nextOrbId: refilled.nextOrbId,
        promptHoldSec,
        rngSeed: rng.seed,
      },
      events,
    };
  },

  summarize(state, elapsedSec) {
    return buildSummary({
      gameId: "adult_overhead_tap",
      state,
      elapsedSec,
      twoStarsAt: 12,
      threeStarsAt: 30,
      unit: { singular: "orb popped", plural: "orbs popped" },
      emptyDetail: "We did not catch any pops this time. Bring your hands into view, then reach up into the glowing orbs.",
    });
  },
};
