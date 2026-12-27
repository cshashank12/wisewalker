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
  buildAngleVisual,
  buildPostureSummary,
  firstCorrectionCue,
  jointAngleDeg,
  lineTiltDeg,
  spineAlignmentOffset,
  updateAccuracy,
  type FormCheck,
  type JointAngleVisual,
  type PostureCoachFields,
} from "./postureMath";

export interface PostureSquatFormState extends BaseGameState<"adult_posture_squat_form">, PostureCoachFields {
  phase: "standing" | "down";
  kneeAngleDeg: number | null;
  cooldownSec: number;
  rngSeed: number;
}

const SQUAT_DEPTH_MAX_ANGLE = 128;
const STANDING_MIN_ANGLE = 152;
const MAX_SHOULDER_TILT_DEG = 10;
const MAX_TORSO_DRIFT = 0.085;
const REP_COOLDOWN_SEC = 0.45;
const BURST_PALETTE = ["#10B981", "#38BDF8", "#FBBF24", "#FFFFFF"] as const;

export const adultPostureSquatFormEngine: GameEngine<PostureSquatFormState> = {
  id: "adult_posture_squat_form",

  createInitialState(config: GameStartConfig): PostureSquatFormState {
    const rng = createRng(config.seed ?? DEFAULT_SEED);
    return {
      kind: "adult_posture_squat_form",
      ended: false,
      score: 0,
      reps: 0,
      combo: 0,
      maxCombo: 0,
      particles: [],
      prompt: "Stand tall with level shoulders, then bend your knees toward 90°.",
      phase: "standing",
      kneeAngleDeg: null,
      cooldownSec: 0,
      formValid: true,
      formAccuracyPct: 100,
      goodFormSec: 0,
      trackedFormSec: 0,
      checks: [],
      angleVisuals: [],
      showShoulderLevel: true,
      showHipLevel: true,
      showPlumbLine: true,
      rngSeed: rng.seed,
    };
  },

  step(state: PostureSquatFormState, input: GameStepInput): { state: PostureSquatFormState; events: GameSoundEvent[] } {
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
    const leftKneeAngle = jointAngleDeg(pose?.leftHip, pose?.leftKnee, pose?.leftAnkle);
    const rightKneeAngle = jointAngleDeg(pose?.rightHip, pose?.rightKnee, pose?.rightAnkle);
    const kneeAngles = [leftKneeAngle, rightKneeAngle].filter((v): v is number => v !== null);
    const avgKneeAngle = kneeAngles.length > 0 ? kneeAngles.reduce((a, b) => a + b, 0) / kneeAngles.length : null;

    const hip = usablePoint(pose?.hipCenter);
    const depthTargetY = clamp(input.calibration.standingHipY + Math.max(0.075, input.calibration.torsoHeight * 0.3), 0.48, 0.84);
    const standingY = input.calibration.standingHipY + Math.max(0.03, input.calibration.torsoHeight * 0.14);

    const shoulderTilt = lineTiltDeg(pose?.leftShoulder, pose?.rightShoulder);
    const torsoDrift = spineAlignmentOffset(pose?.head ?? pose?.nose, pose?.shoulderCenter, pose?.hipCenter);

    const bodyVisible = hip !== null && shoulderTilt !== null;
    const shouldersOk = shoulderTilt === null || shoulderTilt <= MAX_SHOULDER_TILT_DEG;
    const torsoOk = torsoDrift === null || torsoDrift <= MAX_TORSO_DRIFT;
    const depthReached =
      (avgKneeAngle !== null && avgKneeAngle <= SQUAT_DEPTH_MAX_ANGLE) ||
      (hip !== null && hip.y >= depthTargetY);
    const backUp =
      (avgKneeAngle !== null && avgKneeAngle >= STANDING_MIN_ANGLE) ||
      (hip !== null && hip.y <= standingY && (avgKneeAngle === null || avgKneeAngle >= 140));

    const checks: FormCheck[] = [
      {
        id: "shoulders",
        label: "Level shoulders",
        ok: shouldersOk,
        measured: shoulderTilt !== null ? `${Math.round(shoulderTilt)}° tilt` : "—",
        cue: "Level your shoulders — avoid leaning to one side.",
      },
      {
        id: "torso",
        label: "Centered spine",
        ok: torsoOk,
        measured: torsoOk ? "Centered" : "Drifted",
        cue: "Keep your chest and head centered over your hips.",
      },
      {
        id: "depth",
        label: "Squat depth",
        ok: phase === "down" || depthReached || backUp,
        measured: avgKneeAngle !== null ? `${Math.round(avgKneeAngle)}°` : "—",
        cue: "Bend your knees a little deeper toward 90°.",
      },
    ];

    const alignmentOk = shouldersOk && torsoOk;
    const formValid = bodyVisible && alignmentOk;
    const accuracy = updateAccuracy(state.goodFormSec, state.trackedFormSec, dt, bodyVisible, alignmentOk);

    const angleVisuals: JointAngleVisual[] = [];
    const lv = buildAngleVisual(pose?.leftHip, pose?.leftKnee, pose?.leftAnkle, depthReached || backUp);
    const rv = buildAngleVisual(pose?.rightHip, pose?.rightKnee, pose?.rightAnkle, depthReached || backUp);
    if (lv) angleVisuals.push(lv);
    if (rv) angleVisuals.push(rv);

    let prompt = "Step back so we can see your shoulders, hips, and knees.";
    if (bodyVisible) {
      if (!alignmentOk) {
        // Strict gate: sloppy alignment breaks the current down phase so bad posture never counts.
        phase = "standing";
        prompt = firstCorrectionCue(checks) ?? "Adjust your alignment before squatting.";
      } else if (phase === "standing") {
        if (cooldownSec <= 0 && depthReached) {
          phase = "down";
          prompt = "Clean depth! Drive smoothly back up with level shoulders.";
        } else {
          prompt = "Nice alignment — bend knees smoothly toward 90°.";
        }
      } else {
        if (backUp) {
          reps += 1;
          combo += 1;
          maxCombo = Math.max(maxCombo, combo);
          score += 15 * Math.min(4, combo);
          phase = "standing";
          cooldownSec = REP_COOLDOWN_SEC;
          events.push("rep");
          if (combo % 5 === 0) events.push("combo");
          if (hip) particles = appendParticles(particles, spawnBurst(rng, hip.x, hip.y, BURST_PALETTE, input.reducedMotion));
          prompt = `Clean squat #${reps}! Keep that crisp posture.`;
        } else {
          prompt = "Drive tall through your heels to complete the rep!";
        }
      }
    }

    return {
      state: {
        ...state,
        phase,
        kneeAngleDeg: avgKneeAngle !== null ? Math.round(avgKneeAngle) : null,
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

  summarize(state: PostureSquatFormState, elapsedSec: number) {
    return buildPostureSummary({
      gameId: "adult_posture_squat_form",
      state,
      elapsedSec,
      twoStarsAt: 8,
      threeStarsAt: 15,
      unit: { singular: "clean squat", plural: "clean squats" },
      emptyDetail: "Keep your shoulders level and knees tracking cleanly toward 90° to lock in each rep.",
    });
  },
};
