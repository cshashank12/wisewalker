import type { BaseGameState, BuddyId, GameEngine, GameSoundEvent, GameStartConfig, GameStepInput } from "../types";
import {
  DEFAULT_SEED,
  appendParticles,
  clamp,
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

export interface FloatingBalloon {
  id: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  color: string;
  boopCooldownSec: number;
}

export interface BalloonBoopState extends BaseGameState<"kids_balloon_boop"> {
  buddy: BuddyId;
  balloons: FloatingBalloon[];
  headX: number;
  headY: number;
  celebrateSec: number;
  spawnTimerSec: number;
  nextBalloonNumber: number;
  rngSeed: number;
}

const MAX_BALLOONS = 3;
const GRAVITY = 0.24;
const BOOP_VY = -0.52;
const HEAD_HIT_EXTRA = 0.065;
const BALLOON_COLORS = ["#FB7185", "#38BDF8", "#FACC15", "#A78BFA", "#34D399"] as const;
const BURST_PALETTE = ["#FB7185", "#38BDF8", "#FACC15", "#34D399", "#FFFFFF"] as const;

function spawnBalloon(rng: SeededRng, index: number): FloatingBalloon {
  return {
    id: `bal-${index}`,
    x: rng.range(0.2, 0.8),
    y: 0.14,
    vx: rng.range(-0.07, 0.07),
    vy: rng.range(0.06, 0.12),
    radius: 0.072,
    color: rng.pick(BALLOON_COLORS),
    boopCooldownSec: 0,
  };
}

export const kidsBalloonBoopEngine: GameEngine<BalloonBoopState> = {
  id: "kids_balloon_boop",

  createInitialState(config: GameStartConfig): BalloonBoopState {
    const rng = createRng(config.seed ?? DEFAULT_SEED);
    return {
      kind: "kids_balloon_boop",
      ended: false,
      score: 0,
      reps: 0,
      combo: 0,
      maxCombo: 0,
      particles: [],
      prompt: "Tilt your head under a balloon to boop it sky-high!",
      buddy: config.buddy ?? "sparky",
      balloons: [spawnBalloon(rng, 1)],
      headX: 0.5,
      headY: 0.44,
      celebrateSec: 0,
      spawnTimerSec: 2.0,
      nextBalloonNumber: 2,
      rngSeed: rng.seed,
    };
  },

  step(state: BalloonBoopState, input: GameStepInput): { state: BalloonBoopState; events: GameSoundEvent[] } {
    const dt = clampDt(input.dtSec);
    const events: GameSoundEvent[] = [];
    const rng = createRng(state.rngSeed);

    let particles = stepParticles(state.particles, dt, input.reducedMotion);
    let reps = state.reps;
    let score = state.score;
    let combo = state.combo;
    let maxCombo = state.maxCombo;
    let celebrateSec = Math.max(0, state.celebrateSec - dt);
    let spawnTimerSec = state.spawnTimerSec - dt;
    let nextBalloonNumber = state.nextBalloonNumber;
    let prompt = state.prompt;

    const head = usablePoint(input.pose?.head ?? input.pose?.nose);
    const headX = head ? clamp(head.x, 0.12, 0.88) : state.headX;
    const headY = head ? clamp(head.y, 0.15, 0.78) : state.headY;

    const nextBalloons: FloatingBalloon[] = [];
    for (const balloon of state.balloons) {
      let x = balloon.x + balloon.vx * dt;
      let vx = balloon.vx;
      if (x < balloon.radius + 0.04) {
        x = balloon.radius + 0.04;
        vx = Math.abs(vx);
      } else if (x > 1 - balloon.radius - 0.04) {
        x = 1 - balloon.radius - 0.04;
        vx = -Math.abs(vx);
      }

      let vy = balloon.vy + GRAVITY * dt;
      let y = balloon.y + vy * dt;
      if (y < balloon.radius + 0.03) {
        y = balloon.radius + 0.03;
        vy = Math.abs(vy) * 0.4;
      }

      let boopCooldownSec = Math.max(0, balloon.boopCooldownSec - dt);

      const touched =
        head !== null &&
        boopCooldownSec <= 0 &&
        vy >= -0.05 &&
        Math.hypot(headX - x, headY - y) <= balloon.radius + HEAD_HIT_EXTRA;

      if (touched) {
        vy = BOOP_VY;
        vx = clamp((x - headX) * 1.4, -0.26, 0.26);
        boopCooldownSec = 0.45;
        reps += 1;
        combo += 1;
        maxCombo = Math.max(maxCombo, combo);
        score += 15 * Math.min(4, combo);
        celebrateSec = 0.5;
        events.push("pop");
        if (combo % 5 === 0) events.push("combo");
        particles = appendParticles(particles, spawnBurst(rng, x, y, BURST_PALETTE, input.reducedMotion));
        prompt = combo >= 3 ? `${combo} boops in a row! Keep it up!` : "Boop! Keep the balloons floating!";
      }

      // If a balloon touches the grass at the bottom, pop it gently and spawn a fresh one.
      if (y >= 0.86) {
        combo = 0;
        particles = appendParticles(particles, spawnBurst(rng, x, 0.84, [balloon.color, "#FFFFFF"], input.reducedMotion));
        prompt = "Oops! Catch the next balloon before it hits the grass!";
        continue;
      }

      nextBalloons.push({ ...balloon, x, y, vx, vy, boopCooldownSec });
    }

    if (nextBalloons.length === 0 || (spawnTimerSec <= 0 && nextBalloons.length < MAX_BALLOONS)) {
      nextBalloons.push(spawnBalloon(rng, nextBalloonNumber));
      nextBalloonNumber += 1;
      spawnTimerSec = 3.2;
    }

    return {
      state: {
        ...state,
        balloons: nextBalloons,
        headX,
        headY,
        reps,
        score,
        combo,
        maxCombo,
        particles,
        celebrateSec,
        spawnTimerSec,
        nextBalloonNumber,
        prompt: head ? prompt : "Keep your head in view to boop the balloons!",
        rngSeed: rng.seed,
      },
      events,
    };
  },

  summarize(state: BalloonBoopState, elapsedSec: number) {
    const cleanSec = honestElapsedSec(elapsedSec);
    const stars = starsForReps(state.reps, 6, 14);
    return {
      gameId: "kids_balloon_boop",
      score: state.score,
      reps: state.reps,
      maxCombo: state.maxCombo,
      stars,
      elapsedSec: cleanSec,
      durationMin: roundDurationMin(cleanSec),
      headline: state.reps > 0 ? `${countLabel(state.reps, "balloon boop", "balloon boops")}!` : "Balloon warm-up!",
      detail:
        state.reps > 0
          ? `You bounced balloons for ${formatElapsed(cleanSec)} and scored ${state.score} points!`
          : "Tilt and move your head under each balloon to bounce it high into the sky!",
    };
  },
};
