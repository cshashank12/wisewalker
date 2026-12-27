import type { BaseGameState, BodyPose, GameEngine, GameSoundEvent, RenderableTarget } from "../types";
import { DEFAULT_SEED, appendParticles, buildSummary, clampDt, createRng, spawnBurst, stepParticles, usablePoint } from "./engineUtils";

export type LaneIndex = 0 | 1 | 2;

export interface SideStepState extends BaseGameState<"adult_side_step"> {
  /** The lane that is lit and waiting for the player. */
  activeLane: LaneIndex;
  /** The lane the player is standing in, or `null` until they have been seen. */
  currentLane: LaneIndex | null;
  /** Latest torso center, for drawing the player marker. */
  torsoX: number | null;
  /** Three floor lanes, Left, Center and Right, with the lit one marked `active`. */
  lanes: RenderableTarget[];
  cooldownSec: number;
  cooldownRemainingSec: number;
  celebrateSec: number;
  sinceRepSec: number;
  rngSeed: number;
}

/** Lane edges: Left is `x < 0.36`, Center is `0.36 <= x <= 0.64`, Right is `x > 0.64`. */
export const LEFT_LANE_EDGE = 0.36;
export const RIGHT_LANE_EDGE = 0.64;
/** To change lanes the torso has to be this far past the edge, so wobbling on a line never flips lanes. */
export const LANE_MARGIN = 0.03;
export const SIDE_STEP_COOLDOWN_SEC = 0.35;
const COMBO_WINDOW_SEC = 6;
const CELEBRATE_SEC = 0.9;
const LANE_NAMES = ["left", "center", "right"] as const;
const LANE_BOUNDS: readonly (readonly [number, number])[] = [
  [0, LEFT_LANE_EDGE],
  [LEFT_LANE_EDGE, RIGHT_LANE_EDGE],
  [RIGHT_LANE_EDGE, 1],
];
const LANE_COLORS = ["#14B8A6", "#38BDF8", "#F59E0B"];
const ALL_LANES: readonly LaneIndex[] = [0, 1, 2];

const PROMPT_NICE = "Nice step — now glide to the next lane!";
const PROMPT_FRAME = "Step back so we can see you!";

function lanePrompt(lane: LaneIndex): string {
  return `Step into the glowing ${LANE_NAMES[lane]} lane!`;
}

function buildLanes(activeLane: LaneIndex): RenderableTarget[] {
  return LANE_BOUNDS.map(([from, to], index) => ({
    id: `lane-${index}`,
    kind: "lane",
    x: (from + to) / 2,
    y: 0.5,
    width: to - from,
    height: 1,
    color: LANE_COLORS[index] ?? "#14B8A6",
    active: index === activeLane,
  }));
}

function rawLane(x: number): LaneIndex {
  if (x < LEFT_LANE_EDGE) return 0;
  return x <= RIGHT_LANE_EDGE ? 1 : 2;
}

/** The lane for torso position `x`: it only changes once `x` is clearly inside another lane, otherwise it stays put. */
function resolveLane(x: number, current: LaneIndex | null): LaneIndex {
  if (current === null) return rawLane(x);
  if (x < LEFT_LANE_EDGE - LANE_MARGIN) return 0;
  if (x > RIGHT_LANE_EDGE + LANE_MARGIN) return 2;
  if (x >= LEFT_LANE_EDGE + LANE_MARGIN && x <= RIGHT_LANE_EDGE - LANE_MARGIN) return 1;
  return current;
}

function torsoCenterX(pose: BodyPose | null): number | null {
  return usablePoint(pose?.hipCenter)?.x ?? usablePoint(pose?.shoulderCenter)?.x ?? null;
}

export const adultSideStepEngine: GameEngine<SideStepState> = {
  id: "adult_side_step",

  createInitialState(config) {
    const rng = createRng(config.seed ?? DEFAULT_SEED);
    const activeLane = rng.pick(ALL_LANES);
    return {
      kind: "adult_side_step",
      ended: false,
      score: 0,
      reps: 0,
      combo: 0,
      maxCombo: 0,
      particles: [],
      prompt: lanePrompt(activeLane),
      activeLane,
      currentLane: null,
      torsoX: null,
      lanes: buildLanes(activeLane),
      cooldownSec: SIDE_STEP_COOLDOWN_SEC,
      cooldownRemainingSec: 0,
      celebrateSec: 0,
      sinceRepSec: 0,
      rngSeed: rng.seed,
    };
  },

  step(state, input) {
    const dt = clampDt(input.dtSec);
    const events: GameSoundEvent[] = [];
    const rng = createRng(state.rngSeed);
    const x = torsoCenterX(input.pose);

    let { activeLane, currentLane, reps, combo, maxCombo, score } = state;
    let cooldownRemainingSec = Math.max(0, state.cooldownRemainingSec - dt);
    let celebrateSec = Math.max(0, state.celebrateSec - dt);
    let sinceRepSec = state.sinceRepSec + dt;
    let particles = stepParticles(state.particles, dt, input.reducedMotion);

    if (combo > 0 && sinceRepSec > COMBO_WINDOW_SEC) combo = 0;

    if (x !== null) {
      const wasUnseen = currentLane === null;
      currentLane = resolveLane(x, currentLane);
      if (currentLane === activeLane) {
        if (wasUnseen) {
          // Starting inside the lit lane is not a step: light a different one instead of handing out a free rep.
          activeLane = rng.pick(ALL_LANES.filter((lane) => lane !== currentLane));
        } else if (cooldownRemainingSec === 0) {
          reps += 1;
          combo += 1;
          maxCombo = Math.max(maxCombo, combo);
          score += 10 * Math.min(4, combo);
          cooldownRemainingSec = SIDE_STEP_COOLDOWN_SEC;
          celebrateSec = CELEBRATE_SEC;
          sinceRepSec = 0;
          events.push("rep");
          if (combo % 5 === 0) events.push("combo");

          const [from, to] = LANE_BOUNDS[currentLane] ?? [0, 1];
          const color = LANE_COLORS[currentLane] ?? "#14B8A6";
          particles = appendParticles(particles, spawnBurst(rng, (from + to) / 2, 0.55, [color, "#FFFFFF", "#FDE68A"], input.reducedMotion));
          activeLane = rng.pick(ALL_LANES.filter((lane) => lane !== currentLane));
        }
      }
    }

    let prompt = lanePrompt(activeLane);
    if (x === null && currentLane === null) prompt = PROMPT_FRAME;
    else if (celebrateSec > 0) prompt = PROMPT_NICE;

    return {
      state: {
        ...state,
        score,
        reps,
        combo,
        maxCombo,
        particles,
        prompt,
        activeLane,
        currentLane,
        torsoX: x ?? state.torsoX,
        lanes: buildLanes(activeLane),
        cooldownRemainingSec,
        celebrateSec,
        sinceRepSec,
        rngSeed: rng.seed,
      },
      events,
    };
  },

  summarize(state, elapsedSec) {
    return buildSummary({
      gameId: "adult_side_step",
      state,
      elapsedSec,
      twoStarsAt: 10,
      threeStarsAt: 24,
      unit: { singular: "side step", plural: "side steps" },
      emptyDetail: "We did not catch any side steps this time. Step back so your shoulders and hips are in view, then glide into the glowing lane.",
    });
  },
};
