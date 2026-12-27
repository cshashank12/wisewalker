import type { BaseGameState, GameEngine, GameSoundEvent, GameStartConfig, GameStepInput } from "../types";
import {
  DEFAULT_SEED,
  appendParticles,
  clampDt,
  createRng,
  spawnBurst,
  stepParticles,
  usablePoint,
} from "./engineUtils";
import {
  buildAngleVisual,
  buildPostureSummary,
  firstCorrectionCue,
  jointAngleDeg,
  lineTiltDeg,
  updateAccuracy,
  type FormCheck,
  type JointAngleVisual,
  type PostureCoachFields,
} from "./postureMath";

export interface PostureWallAngelState extends BaseGameState<"adult_posture_wall_angel">, PostureCoachFields {
  phase: "tuck_w" | "reach_y";
  cooldownSec: number;
  rngSeed: number;
}

const MAX_SHOULDER_TILT_DEG = 10;
const MAX_ARM_ASYMMETRY = 0.09;
const W_MIN_ANGLE = 60;
const W_MAX_ANGLE = 118;
const Y_MIN_ANGLE = 138;
const REP_COOLDOWN_SEC = 0.45;
const BURST_PALETTE = ["#059669", "#38BDF8", "#FBBF24", "#FFFFFF"] as const;

export const adultPostureWallAngelEngine: GameEngine<PostureWallAngelState> = {
  id: "adult_posture_wall_angel",

  createInitialState(config: GameStartConfig): PostureWallAngelState {
    const rng = createRng(config.seed ?? DEFAULT_SEED);
    return {
      kind: "adult_posture_wall_angel",
      ended: false,
      score: 0,
      reps: 0,
      combo: 0,
      maxCombo: 0,
      particles: [],
      prompt: "Form a crisp 90° 'W' with both arms at shoulder height.",
      phase: "tuck_w",
      cooldownSec: 0,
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

  step(state: PostureWallAngelState, input: GameStepInput): { state: PostureWallAngelState; events: GameSoundEvent[] } {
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

    const pose = input.pose;
    const ls = usablePoint(pose?.leftShoulder);
    const rs = usablePoint(pose?.rightShoulder);
    const le = usablePoint(pose?.leftElbow);
    const re = usablePoint(pose?.rightElbow);
    const lw = usablePoint(pose?.leftWrist ?? pose?.leftHand);
    const rw = usablePoint(pose?.rightWrist ?? pose?.rightHand);
    const head = usablePoint(pose?.head ?? pose?.nose);

    const leftAngle = jointAngleDeg(ls, le, lw);
    const rightAngle = jointAngleDeg(rs, re, rw);
    const shoulderTilt = lineTiltDeg(ls, rs);
    const upperVisible = ls !== null && rs !== null && le !== null && re !== null && lw !== null && rw !== null;

    const shouldersOk = shoulderTilt === null || shoulderTilt <= MAX_SHOULDER_TILT_DEG;
    const wristDiff = lw && rw ? Math.abs(lw.y - rw.y) : 0;
    const elbowDiff = le && re ? Math.abs(le.y - re.y) : 0;
    const symmetricOk = !upperVisible || (wristDiff <= MAX_ARM_ASYMMETRY && elbowDiff <= MAX_ARM_ASYMMETRY);

    const inW =
      upperVisible &&
      leftAngle !== null &&
      rightAngle !== null &&
      leftAngle >= W_MIN_ANGLE &&
      leftAngle <= W_MAX_ANGLE &&
      rightAngle >= W_MIN_ANGLE &&
      rightAngle <= W_MAX_ANGLE &&
      lw.y < le.y &&
      rw.y < re.y;

    const headY = head?.y ?? Math.min(ls?.y ?? 0.35, rs?.y ?? 0.35) - 0.12;
    const inY =
      upperVisible &&
      leftAngle !== null &&
      rightAngle !== null &&
      leftAngle >= Y_MIN_ANGLE &&
      rightAngle >= Y_MIN_ANGLE &&
      lw.y < headY &&
      rw.y < headY;

    const checks: FormCheck[] = [
      {
        id: "shoulders",
        label: "Level shoulders",
        ok: shouldersOk,
        measured: shoulderTilt !== null ? `${Math.round(shoulderTilt)}° tilt` : "—",
        cue: "Relax and level both shoulders — don't shrug one side.",
      },
      {
        id: "symmetry",
        label: "Symmetric arms",
        ok: symmetricOk,
        measured: symmetricOk ? "Even" : "Uneven",
        cue: "Keep both arms even as you glide up and down.",
      },
      {
        id: "elbows",
        label: phase === "tuck_w" ? "90° 'W' tuck" : "Overhead 'Y'",
        ok: phase === "tuck_w" ? inW : inY,
        measured: leftAngle !== null && rightAngle !== null ? `${Math.round((leftAngle + rightAngle) / 2)}°` : "—",
        cue: phase === "tuck_w" ? "Bend both elbows near 90° with wrists above elbows." : "Glide both arms smoothly overhead into a tall 'Y'.",
      },
    ];

    const alignmentOk = shouldersOk && symmetricOk;
    const formValid = upperVisible && alignmentOk;
    const accuracy = updateAccuracy(state.goodFormSec, state.trackedFormSec, dt, upperVisible, alignmentOk);

    const angleVisuals: JointAngleVisual[] = [];
    const targetOk = phase === "tuck_w" ? inW : inY;
    const lv = buildAngleVisual(ls, le, lw, alignmentOk && targetOk);
    const rv = buildAngleVisual(rs, re, rw, alignmentOk && targetOk);
    if (lv) angleVisuals.push(lv);
    if (rv) angleVisuals.push(rv);

    let prompt = "Sit tall facing your camera with both arms visible.";
    if (upperVisible) {
      if (!alignmentOk) {
        prompt = firstCorrectionCue(checks) ?? "Keep both arms even and shoulders level.";
      } else if (phase === "tuck_w") {
        if (cooldownSec <= 0 && inW) {
          phase = "reach_y";
          prompt = "Crisp 'W'! Now glide both arms symmetrically overhead into a 'Y'.";
        } else {
          prompt = "Tuck elbows near 90° with hands raised like a 'W'.";
        }
      } else if (inY) {
        reps += 1;
        combo += 1;
        maxCombo = Math.max(maxCombo, combo);
        score += 15 * Math.min(4, combo);
        phase = "tuck_w";
        cooldownSec = REP_COOLDOWN_SEC;
        events.push("rep");
        if (combo % 5 === 0) events.push("combo");
        particles = appendParticles(
          particles,
          spawnBurst(rng, (lw.x + rw.x) / 2, Math.min(lw.y, rw.y), BURST_PALETTE, input.reducedMotion),
        );
        prompt = `Clean wall angel #${reps}! Return slowly to your 90° 'W'.`;
      } else {
        prompt = "Glide both arms smoothly overhead into a wide 'Y'.";
      }
    }

    return {
      state: {
        ...state,
        phase,
        cooldownSec,
        reps,
        score,
        combo,
        maxCombo,
        particles,
        formValid,
        ...accuracy,
        checks,
        angleVisuals,
        prompt,
        rngSeed: rng.seed,
      },
      events,
    };
  },

  summarize(state: PostureWallAngelState, elapsedSec: number) {
    return buildPostureSummary({
      gameId: "adult_posture_wall_angel",
      state,
      elapsedSec,
      twoStarsAt: 8,
      threeStarsAt: 15,
      unit: { singular: "wall angel", plural: "wall angels" },
      emptyDetail: "Hold a crisp 90° 'W' with level shoulders, then glide smoothly up into an even 'Y'.",
    });
  },
};
