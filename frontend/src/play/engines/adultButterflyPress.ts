import type { BaseGameState, GameEngine, GameSoundEvent, GameStartConfig, GameStepInput } from "../types";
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
} from "./engineUtils";

export type ButterflyPhase = "open" | "close";

export interface ButterflyPressState extends BaseGameState<"adult_butterfly_press"> {
  phase: ButterflyPhase;
  /** Current normalized hand span (`|rightHand.x - leftHand.x|`), or null if hands aren't both visible. */
  handSpan: number | null;
  /** 0..1 visual glow meter showing progress toward the active open/close goal. */
  progress: number;
  cooldownSec: number;
  centerY: number;
  rngSeed: number;
}

const OPEN_SPAN_MIN = 0.42;
const CLOSE_SPAN_MAX = 0.16;
const REP_COOLDOWN_SEC = 0.45;
const BURST_PALETTE = ["#10B981", "#38BDF8", "#FBBF24", "#FFFFFF"] as const;

export const adultButterflyPressEngine: GameEngine<ButterflyPressState> = {
  id: "adult_butterfly_press",

  createInitialState(config: GameStartConfig): ButterflyPressState {
    const rng = createRng(config.seed ?? DEFAULT_SEED);
    return {
      kind: "adult_butterfly_press",
      ended: false,
      score: 0,
      reps: 0,
      combo: 0,
      maxCombo: 0,
      particles: [],
      prompt: "Open both arms wide to stretch your chest!",
      phase: "open",
      handSpan: null,
      progress: 0,
      cooldownSec: 0,
      centerY: 0.46,
      rngSeed: rng.seed,
    };
  },

  step(state: ButterflyPressState, input: GameStepInput): { state: ButterflyPressState; events: GameSoundEvent[] } {
    const dt = clampDt(input.dtSec);
    const events: GameSoundEvent[] = [];
    const rng = createRng(state.rngSeed);

    let particles = stepParticles(state.particles, dt, input.reducedMotion);
    let cooldownSec = Math.max(0, state.cooldownSec - dt);
    let phase = state.phase;
    let reps = state.reps;
    let score = state.score;
    let combo = state.combo;
    let maxCombo = state.maxCombo;

    const leftHand = usablePoint(input.pose?.leftHand);
    const rightHand = usablePoint(input.pose?.rightHand);
    const centerY =
      leftHand && rightHand
        ? clamp((leftHand.y + rightHand.y) / 2, 0.25, 0.7)
        : clamp(input.pose?.shoulderCenter?.y ?? state.centerY, 0.25, 0.7);

    let handSpan: number | null = null;
    let progress = 0;
    let prompt = "Bring both hands into view at chest height!";

    if (leftHand && rightHand) {
      handSpan = Math.abs(rightHand.x - leftHand.x);
      if (phase === "open") {
        progress = clamp((handSpan - CLOSE_SPAN_MAX) / (OPEN_SPAN_MIN - CLOSE_SPAN_MAX), 0, 1);
        prompt = "Open both arms wide to stretch your chest!";
        if (cooldownSec <= 0 && handSpan >= OPEN_SPAN_MIN) {
          phase = "close";
          progress = 0;
          prompt = "Great opening — now press your hands together!";
        }
      } else {
        progress = clamp((OPEN_SPAN_MIN - handSpan) / (OPEN_SPAN_MIN - CLOSE_SPAN_MAX), 0, 1);
        prompt = "Press both hands together to pop the crystal!";
        if (cooldownSec <= 0 && handSpan <= CLOSE_SPAN_MAX) {
          reps += 1;
          combo += 1;
          maxCombo = Math.max(maxCombo, combo);
          score += 12 * Math.min(4, combo);
          events.push("rep");
          if (combo % 5 === 0) events.push("combo");
          const cx = (leftHand.x + rightHand.x) / 2;
          particles = appendParticles(particles, spawnBurst(rng, cx, centerY, BURST_PALETTE, input.reducedMotion));
          phase = "open";
          cooldownSec = REP_COOLDOWN_SEC;
          progress = 0;
          prompt = "Nice press! Open wide again.";
        }
      }
    }

    return {
      state: {
        ...state,
        phase,
        handSpan,
        progress,
        cooldownSec,
        centerY,
        reps,
        score,
        combo,
        maxCombo,
        particles,
        prompt,
        rngSeed: rng.seed,
      },
      events,
    };
  },

  summarize(state: ButterflyPressState, elapsedSec: number) {
    return buildSummary({
      gameId: "adult_butterfly_press",
      state,
      elapsedSec,
      twoStarsAt: 10,
      threeStarsAt: 20,
      unit: { singular: "chest opener", plural: "chest openers" },
      emptyDetail: "Open both arms wide past your shoulders, then bring your hands together in front.",
    });
  },
};
