import type { BaseGameState, BuddyId, GameEngine, GameSoundEvent, GameStartConfig, GameStepInput } from "../types";
import {
  DEFAULT_SEED,
  appendParticles,
  clampDt,
  countLabel,
  createRng,
  formatElapsed,
  honestElapsedSec,
  roundDurationMin,
  spawnBurst,
  starsForReps,
  stepParticles,
  usablePoint,
  type SeededRng,
} from "./engineUtils";

export interface FallingSkyItem {
  id: string;
  kind: "star" | "cloud";
  x: number;
  y: number;
  vy: number;
  radius: number;
  wobble: number;
}

export interface StarCatcherState extends BaseGameState<"kids_star_catcher"> {
  buddy: BuddyId;
  items: FallingSkyItem[];
  spawnTimerSec: number;
  celebrateSec: number;
  bonkSec: number;
  nextItemNumber: number;
  rngSeed: number;
}

const MAX_ITEMS = 5;
const SPAWN_INTERVAL_SEC = 1.05;
const CATCH_MARGIN = 0.06;
const STAR_PALETTE = ["#FACC15", "#FDE047", "#38BDF8", "#F472B6"] as const;
const CLOUD_PALETTE = ["#A78BFA", "#CBD5E1", "#60A5FA"] as const;

function spawnSkyItem(rng: SeededRng, index: number): FallingSkyItem {
  const isCloud = index > 2 && rng.next() < 0.24;
  return {
    id: `sky-${index}`,
    kind: isCloud ? "cloud" : "star",
    x: rng.range(0.14, 0.86),
    y: -0.05,
    vy: isCloud ? rng.range(0.22, 0.3) : rng.range(0.18, 0.28),
    radius: isCloud ? 0.062 : 0.058,
    wobble: rng.range(0, Math.PI * 2),
  };
}

export const kidsStarCatcherEngine: GameEngine<StarCatcherState> = {
  id: "kids_star_catcher",

  createInitialState(config: GameStartConfig): StarCatcherState {
    const rng = createRng(config.seed ?? DEFAULT_SEED);
    const first = spawnSkyItem(rng, 1);
    first.y = 0.14;
    return {
      kind: "kids_star_catcher",
      ended: false,
      score: 0,
      reps: 0,
      combo: 0,
      maxCombo: 0,
      particles: [],
      prompt: "Wave both hands to catch the falling gold stars!",
      buddy: config.buddy ?? "sparky",
      items: [first],
      spawnTimerSec: 0.7,
      celebrateSec: 0,
      bonkSec: 0,
      nextItemNumber: 2,
      rngSeed: rng.seed,
    };
  },

  step(state: StarCatcherState, input: GameStepInput): { state: StarCatcherState; events: GameSoundEvent[] } {
    const dt = clampDt(input.dtSec);
    const events: GameSoundEvent[] = [];
    const rng = createRng(state.rngSeed);

    let particles = stepParticles(state.particles, dt, input.reducedMotion);
    let reps = state.reps;
    let score = state.score;
    let combo = state.combo;
    let maxCombo = state.maxCombo;
    let celebrateSec = Math.max(0, state.celebrateSec - dt);
    let bonkSec = Math.max(0, state.bonkSec - dt);
    let spawnTimerSec = state.spawnTimerSec - dt;
    let nextItemNumber = state.nextItemNumber;
    let prompt = state.prompt;

    const hands = [usablePoint(input.pose?.leftHand), usablePoint(input.pose?.rightHand)].filter(
      (h): h is NonNullable<typeof h> => h !== null,
    );

    const remaining: FallingSkyItem[] = [];
    for (const item of state.items) {
      const moved: FallingSkyItem = {
        ...item,
        y: item.y + item.vy * dt,
        wobble: item.wobble + dt * 3,
      };
      const touched = hands.some((h) => Math.hypot(h.x - moved.x, h.y - moved.y) <= moved.radius + CATCH_MARGIN);
      if (touched) {
        if (moved.kind === "star") {
          reps += 1;
          combo += 1;
          maxCombo = Math.max(maxCombo, combo);
          score += 15 * Math.min(4, combo);
          celebrateSec = 0.55;
          events.push("star");
          if (combo % 5 === 0) events.push("combo");
          particles = appendParticles(particles, spawnBurst(rng, moved.x, moved.y, STAR_PALETTE, input.reducedMotion));
          prompt = combo >= 3 ? `${combo} stars in a row! Super catcher!` : "Yay! Catch the next gold star!";
        } else {
          combo = 0;
          bonkSec = 0.65;
          events.push("bonk");
          particles = appendParticles(particles, spawnBurst(rng, moved.x, moved.y, CLOUD_PALETTE, input.reducedMotion));
          prompt = "Silly rain cloud! Dodge the purple clouds!";
        }
        continue;
      }
      if (moved.y < 1.04) remaining.push(moved);
    }

    if (spawnTimerSec <= 0 && remaining.length < MAX_ITEMS) {
      remaining.push(spawnSkyItem(rng, nextItemNumber));
      nextItemNumber += 1;
      spawnTimerSec = SPAWN_INTERVAL_SEC;
    }

    return {
      state: {
        ...state,
        items: remaining,
        reps,
        score,
        combo,
        maxCombo,
        particles,
        celebrateSec,
        bonkSec,
        spawnTimerSec,
        nextItemNumber,
        prompt: hands.length === 0 ? "Hold your hands up so we can catch stars!" : prompt,
        rngSeed: rng.seed,
      },
      events,
    };
  },

  summarize(state: StarCatcherState, elapsedSec: number) {
    const cleanSec = honestElapsedSec(elapsedSec);
    const stars = starsForReps(state.reps, 8, 18);
    return {
      gameId: "kids_star_catcher",
      score: state.score,
      reps: state.reps,
      maxCombo: state.maxCombo,
      stars,
      elapsedSec: cleanSec,
      durationMin: roundDurationMin(cleanSec),
      headline: state.reps > 0 ? `${countLabel(state.reps, "star", "stars")} caught!` : "Starry warm-up!",
      detail:
        state.reps > 0
          ? `You played for ${formatElapsed(cleanSec)} and earned ${state.score} points catching stars!`
          : "Wave both hands to catch the bright gold stars falling through the sky!",
    };
  },
};
