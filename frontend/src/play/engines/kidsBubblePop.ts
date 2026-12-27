import type { BaseGameState, GameEngine, GameSoundEvent, Landmark2D } from "../types";
import {
  DEFAULT_SEED,
  appendParticles,
  buildSummary,
  clamp,
  clampDt,
  createRng,
  spawnBurst,
  stepParticles,
  usablePoint,
  type SeededRng,
} from "./engineUtils";

export type BubbleZone = "hand" | "foot";

export interface PopBubble {
  id: string;
  x: number;
  y: number;
  /** Normalized units per second. */
  vx: number;
  vy: number;
  /** Drawn size. */
  radius: number;
  /** A matching hand or foot closer than this pops the bubble. Bigger than the drawn bubble, so small hands and feet succeed. */
  hitRadius: number;
  /** `hand`: a sky bubble that only hands can pop. `foot`: a floor bubble that only feet can pop. */
  zone: BubbleZone;
  color: string;
  ageSec: number;
  maxAgeSec: number;
}

export interface BubblePopState extends BaseGameState<"kids_bubble_pop"> {
  bubbles: PopBubble[];
  handPops: number;
  footPops: number;
  nextBubbleId: number;
  sinceLastPopSec: number;
  celebrateSec: number;
  lastPopZone: BubbleZone | null;
  rngSeed: number;
}

export const BUBBLE_RADIUS = 0.068;
export const BUBBLE_HIT_RADIUS = 0.115;
export const BUBBLE_MAX_AGE_SEC = 6.5;
/** Sky bubbles drift inside this band, high enough to need a reach. */
export const SKY_ZONE_Y = { min: 0.14, max: 0.54 } as const;
/** Floor bubbles bounce inside this band, down where the feet are. */
export const FLOOR_ZONE_Y = { min: 0.64, max: 0.88 } as const;
export const BUBBLES_PER_ZONE = 2;
const ZONE_BOUNDS: Record<BubbleZone, { min: number; max: number }> = { hand: SKY_ZONE_Y, foot: FLOOR_ZONE_Y };
const MIN_X = 0.1;
const MAX_X = 0.9;
/** Replacement bubbles keep this far apart from the ones of the same zone, so the screen never looks bunched up. */
const MIN_SIBLING_GAP = 0.25;
/** A replacement bubble tries not to appear under a hand or foot, so it is never popped by accident. */
const SPAWN_CLEARANCE = 0.04;
const SPAWN_ATTEMPTS = 6;
const FLOOR_GRAVITY = 0.35;
const FLOOR_BOUNCE_SPEED = 0.3;
const COMBO_WINDOW_SEC = 6;
const CELEBRATE_SEC = 0.9;

const SKY_COLORS = ["#38BDF8", "#FACC15", "#7DD3FC", "#FDE047"];
const FLOOR_COLORS = ["#FB7185", "#34D399", "#F87171", "#6EE7B7"];
const RAINBOW = ["#F87171", "#FB923C", "#FACC15", "#34D399", "#38BDF8", "#A78BFA"];

const PROMPT_START = "Pop sky bubbles with your hands and floor bubbles with your feet!";
const PROMPT_FRAME = "Step back so we can see your hands and feet!";
const PROMPT_AFTER_HAND = "Nice pop! Now kick a floor bubble with your foot!";
const PROMPT_AFTER_FOOT = "Great kick! Now reach up for a sky bubble!";

function spawnBubble(rng: SeededRng, id: number, zone: BubbleZone, siblings: readonly PopBubble[], limbs: readonly Landmark2D[]): PopBubble {
  const { min, max } = ZONE_BOUNDS[zone];
  const pickSpot = () => ({ x: rng.range(MIN_X, MAX_X), y: rng.range(min, max) });
  const isClear = (spot: { x: number; y: number }) =>
    limbs.every((limb) => Math.hypot(limb.x - spot.x, limb.y - spot.y) > BUBBLE_HIT_RADIUS + SPAWN_CLEARANCE) &&
    siblings.every((other) => Math.hypot(other.x - spot.x, other.y - spot.y) > MIN_SIBLING_GAP);

  let spot = pickSpot();
  for (let attempt = 1; attempt < SPAWN_ATTEMPTS && !isClear(spot); attempt += 1) spot = pickSpot();

  const direction = rng.next() < 0.5 ? -1 : 1;
  const vx = direction * rng.range(0.03, 0.07);
  // Sky bubbles float with a lazy drift; floor bubbles start mid-bounce and fall under a gentle pull.
  const vy = zone === "hand" ? rng.range(-0.04, 0.04) : rng.range(-FLOOR_BOUNCE_SPEED, 0.1);
  return {
    id: `bubble-${id}`,
    x: spot.x,
    y: spot.y,
    vx,
    vy,
    radius: BUBBLE_RADIUS,
    hitRadius: BUBBLE_HIT_RADIUS,
    zone,
    color: rng.pick(zone === "hand" ? SKY_COLORS : FLOOR_COLORS),
    ageSec: 0,
    maxAgeSec: BUBBLE_MAX_AGE_SEC,
  };
}

/** Drifts a bubble for `dt` seconds, turning it around at the sides and keeping it inside its own zone. */
function moveBubble(bubble: PopBubble, dt: number): PopBubble {
  const { min, max } = ZONE_BOUNDS[bubble.zone];
  let { x, y, vx, vy } = bubble;
  if (bubble.zone === "foot") vy += FLOOR_GRAVITY * dt;
  x += vx * dt;
  y += vy * dt;

  if (x < MIN_X || x > MAX_X) {
    x = clamp(x, MIN_X, MAX_X);
    vx = -vx;
  }
  if (y > max) {
    y = max;
    vy = bubble.zone === "foot" ? -FLOOR_BOUNCE_SPEED : -Math.abs(vy);
  } else if (y < min) {
    y = min;
    vy = Math.abs(vy) * (bubble.zone === "foot" ? 0.5 : 1);
  }
  return { ...bubble, x, y, vx, vy, ageSec: bubble.ageSec + dt };
}

export const kidsBubblePopEngine: GameEngine<BubblePopState> = {
  id: "kids_bubble_pop",

  createInitialState(config) {
    const rng = createRng(config.seed ?? DEFAULT_SEED);
    const bubbles: PopBubble[] = [];
    let nextBubbleId = 1;
    for (const zone of ["hand", "foot"] as const) {
      for (let index = 0; index < BUBBLES_PER_ZONE; index += 1) {
        bubbles.push(spawnBubble(rng, nextBubbleId, zone, bubbles.filter((bubble) => bubble.zone === zone), []));
        nextBubbleId += 1;
      }
    }
    return {
      kind: "kids_bubble_pop",
      ended: false,
      score: 0,
      reps: 0,
      combo: 0,
      maxCombo: 0,
      particles: [],
      prompt: PROMPT_START,
      bubbles,
      handPops: 0,
      footPops: 0,
      nextBubbleId,
      sinceLastPopSec: 0,
      celebrateSec: 0,
      lastPopZone: null,
      rngSeed: rng.seed,
    };
  },

  step(state, input) {
    const dt = clampDt(input.dtSec);
    const events: GameSoundEvent[] = [];
    const rng = createRng(state.rngSeed);
    const present = (points: readonly (Landmark2D | null | undefined)[]) => points.map(usablePoint).filter((point): point is Landmark2D => point !== null);
    const hands = present([input.pose?.leftHand, input.pose?.rightHand]);
    const feet = present([input.pose?.leftFoot, input.pose?.rightFoot]);

    const survivors: PopBubble[] = [];
    const popped: PopBubble[] = [];
    for (const bubble of state.bubbles) {
      const aged = moveBubble(bubble, dt);
      const reachers = aged.zone === "hand" ? hands : feet;
      if (reachers.some((limb) => Math.hypot(limb.x - aged.x, limb.y - aged.y) <= aged.hitRadius)) popped.push(aged);
      else if (aged.ageSec < aged.maxAgeSec) survivors.push(aged);
    }

    let { reps, combo, maxCombo, score, handPops, footPops, nextBubbleId, lastPopZone } = state;
    let sinceLastPopSec = state.sinceLastPopSec + dt;
    let celebrateSec = Math.max(0, state.celebrateSec - dt);
    let particles = stepParticles(state.particles, dt, input.reducedMotion);

    if (combo > 0 && sinceLastPopSec > COMBO_WINDOW_SEC) combo = 0;
    for (const bubble of popped) {
      if (bubble.zone === "hand") handPops += 1;
      else footPops += 1;
      reps += 1;
      combo += 1;
      maxCombo = Math.max(maxCombo, combo);
      score += 10 * Math.min(4, combo);
      lastPopZone = bubble.zone;
      sinceLastPopSec = 0;
      celebrateSec = CELEBRATE_SEC;
      events.push("pop");
      if (combo % 5 === 0) events.push("combo");
      particles = appendParticles(particles, spawnBurst(rng, bubble.x, bubble.y, [bubble.color, ...RAINBOW], input.reducedMotion));
    }

    const bubbles = [...survivors];
    for (const zone of ["hand", "foot"] as const) {
      const limbs = zone === "hand" ? hands : feet;
      while (bubbles.filter((bubble) => bubble.zone === zone).length < BUBBLES_PER_ZONE) {
        bubbles.push(
          spawnBubble(rng, nextBubbleId, zone, bubbles.filter((bubble) => bubble.zone === zone), limbs),
        );
        nextBubbleId += 1;
      }
    }

    let prompt = PROMPT_START;
    if (hands.length === 0 && feet.length === 0) prompt = PROMPT_FRAME;
    else if (celebrateSec > 0) prompt = lastPopZone === "hand" ? PROMPT_AFTER_HAND : PROMPT_AFTER_FOOT;

    return {
      state: {
        ...state,
        score,
        reps,
        combo,
        maxCombo,
        particles,
        prompt,
        bubbles,
        handPops,
        footPops,
        nextBubbleId,
        sinceLastPopSec,
        celebrateSec,
        lastPopZone,
        rngSeed: rng.seed,
      },
      events,
    };
  },

  summarize(state, elapsedSec) {
    const summary = buildSummary({
      gameId: "kids_bubble_pop",
      state,
      elapsedSec,
      twoStarsAt: 14,
      threeStarsAt: 30,
      unit: { singular: "bubble popped", plural: "bubbles popped" },
      emptyDetail: "We did not catch any pops this time. Step back so your hands and feet are in view, then pop the bubbles.",
    });
    if (state.reps === 0) return summary;
    return { ...summary, detail: `${summary.detail} You popped ${state.handPops} with your hands and ${state.footPops} with your feet.` };
  },
};
