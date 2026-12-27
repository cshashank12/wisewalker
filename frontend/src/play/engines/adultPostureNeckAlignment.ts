import type { BaseGameState, GameEngine, GameSoundEvent, GameStartConfig, GameStepInput } from "../types";
import {
  DEFAULT_SEED,
  appendParticles,
  clamp,
  clampDt,
  createRng,
  spawnBurst,
  stepParticles,
  usablePoint,
} from "./engineUtils";
import {
  buildPostureSummary,
  firstCorrectionCue,
  lineTiltDeg,
  spineAlignmentOffset,
  updateAccuracy,
  type FormCheck,
  type PostureCoachFields,
} from "./postureMath";

export interface PostureNeckAlignmentState extends BaseGameState<"adult_posture_neck_alignment">, PostureCoachFields {
  /** Clean upright seconds accumulated inside the current 5-second hold ring. */
  holdSec: number;
  holdProgress: number;
  totalCleanHoldSec: number;
  baselineNeckLen: number | null;
  rngSeed: number;
}

const HOLD_STEP_SEC = 5.0;
const MAX_HEAD_OFFSET = 0.055;
const MAX_SHOULDER_TILT_DEG = 7.5;
const MIN_UPRIGHT_RATIO = 0.85;
const BURST_PALETTE = ["#10B981", "#38BDF8", "#FEF08A", "#FFFFFF"] as const;

export const adultPostureNeckAlignmentEngine: GameEngine<PostureNeckAlignmentState> = {
  id: "adult_posture_neck_alignment",

  createInitialState(config: GameStartConfig): PostureNeckAlignmentState {
    const rng = createRng(config.seed ?? DEFAULT_SEED);
    return {
      kind: "adult_posture_neck_alignment",
      ended: false,
      score: 0,
      reps: 0,
      combo: 0,
      maxCombo: 0,
      particles: [],
      prompt: "Sit tall: center your head over level shoulders and breathe smoothly.",
      holdSec: 0,
      holdProgress: 0,
      totalCleanHoldSec: 0,
      baselineNeckLen: null,
      formValid: true,
      formAccuracyPct: 100,
      goodFormSec: 0,
      trackedFormSec: 0,
      checks: [],
      angleVisuals: [],
      showShoulderLevel: true,
      showHipLevel: false,
      showPlumbLine: true,
      rngSeed: rng.seed,
    };
  },

  step(
    state: PostureNeckAlignmentState,
    input: GameStepInput,
  ): { state: PostureNeckAlignmentState; events: GameSoundEvent[] } {
    const dt = clampDt(input.dtSec);
    const events: GameSoundEvent[] = [];
    const rng = createRng(state.rngSeed);

    let particles = stepParticles(state.particles, dt, input.reducedMotion);
    let holdSec = state.holdSec;
    let totalCleanHoldSec = state.totalCleanHoldSec;
    let baselineNeckLen = state.baselineNeckLen;
    let reps = state.reps;
    let score = state.score;
    let combo = state.combo;
    let maxCombo = state.maxCombo;

    const pose = input.pose;
    const head = usablePoint(pose?.head ?? pose?.nose);
    const ls = usablePoint(pose?.leftShoulder);
    const rs = usablePoint(pose?.rightShoulder);
    const shoulderCenter = usablePoint(pose?.shoulderCenter);
    const visible = head !== null && ls !== null && rs !== null && shoulderCenter !== null;

    const headOffset = spineAlignmentOffset(head, shoulderCenter);
    const shoulderTilt = lineTiltDeg(ls, rs);
    const neckLen = visible ? Math.max(0.01, shoulderCenter.y - head.y) : null;
    if (visible && neckLen !== null && baselineNeckLen === null) {
      baselineNeckLen = Math.max(0.08, neckLen);
    }

    const centeredOk = headOffset === null || headOffset <= MAX_HEAD_OFFSET;
    const levelOk = shoulderTilt === null || shoulderTilt <= MAX_SHOULDER_TILT_DEG;
    const uprightOk =
      neckLen === null || baselineNeckLen === null || neckLen >= baselineNeckLen * MIN_UPRIGHT_RATIO;

    const checks: FormCheck[] = [
      {
        id: "head_center",
        label: "Head centered",
        ok: centeredOk,
        measured: centeredOk ? "Centered" : "Off-center",
        cue: "Center your head directly above your shoulders.",
      },
      {
        id: "shoulders",
        label: "Level shoulders",
        ok: levelOk,
        measured: shoulderTilt !== null ? `${Math.round(shoulderTilt)}° tilt` : "—",
        cue: "Drop and level both shoulders evenly.",
      },
      {
        id: "tall_spine",
        label: "Tall spine",
        ok: uprightOk,
        measured: uprightOk ? "Upright" : "Slouched",
        cue: "Lengthen the back of your neck — sit tall without slouching.",
      },
    ];

    const allGreen = visible && centeredOk && levelOk && uprightOk;
    const accuracy = updateAccuracy(state.goodFormSec, state.trackedFormSec, dt, visible, allGreen);

    let prompt = "Face your camera with your head and both shoulders in view.";
    if (visible) {
      if (allGreen) {
        holdSec += dt;
        totalCleanHoldSec += dt;
        if (holdSec >= HOLD_STEP_SEC - 1e-6) {
          holdSec = Math.max(0, holdSec - HOLD_STEP_SEC);
          reps += 1;
          combo += 1;
          maxCombo = Math.max(maxCombo, combo);
          score += 20 * Math.min(4, combo);
          events.push("rep");
          if (combo % 3 === 0) events.push("combo");
          particles = appendParticles(particles, spawnBurst(rng, head.x, head.y, BURST_PALETTE, input.reducedMotion));
          prompt = `Great posture hold #${reps}! Keep breathing calmly and tall.`;
        } else {
          prompt = "Perfect alignment — hold tall and relaxed.";
        }
      } else {
        combo = 0;
        prompt = firstCorrectionCue(checks) ?? "Sit tall and level your shoulders.";
      }
    }

    return {
      state: {
        ...state,
        holdSec,
        holdProgress: clamp(holdSec / HOLD_STEP_SEC, 0, 1),
        totalCleanHoldSec,
        baselineNeckLen,
        reps,
        score,
        combo,
        maxCombo,
        particles,
        formValid: allGreen,
        ...accuracy,
        checks,
        angleVisuals: [],
        prompt,
        rngSeed: rng.seed,
      },
      events,
    };
  },

  summarize(state: PostureNeckAlignmentState, elapsedSec: number) {
    return buildPostureSummary({
      gameId: "adult_posture_neck_alignment",
      state,
      elapsedSec,
      twoStarsAt: 6,
      threeStarsAt: 12,
      unit: { singular: "posture hold", plural: "posture holds" },
      emptyDetail: "Keep your head centered over level shoulders for 5-second tall-spine holds.",
    });
  },
};
