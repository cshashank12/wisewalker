import { inView } from "../pose/bodyMeasurements";
import { DEFAULT_CALIBRATION, type BodyPose, type BodyZoneRequirement, type StandingCalibration } from "../types";

/** Which readiness pills a game needs, and which of them are green right now. */
export interface FramingStatus {
  hands: boolean;
  body: boolean;
  feet: boolean;
  needs: { hands: boolean; body: boolean; feet: boolean };
  /** A pose is present and every pill the game needs is green. */
  ready: boolean;
  /** One gentle sentence for the framing overlay. */
  hint: string;
}

/** Number of recent valid frames averaged into the standing baseline. */
export const CALIBRATION_SAMPLE_COUNT = 10;

/** A shoulder line must sit at least this far above the hip line for a frame to look like a person standing. */
const MIN_TORSO_SPAN = 0.05;

/**
 * Checks what the camera can see against what a game reads.
 * - `hands`: both hands in view.
 * - `body`: shoulders and hips in view, plus both knees when the game reads the knees.
 * - `feet`: both feet in view.
 * The flags describe what is visible; `needs` says which of them the game cares about, and `ready` combines the two.
 */
export interface EvaluateFramingOptions {
  /** Seated upper-body games (e.g. Head-Boop Balloons) only need shoulders in view when hips/knees/feet aren't required. */
  seatedFriendly?: boolean;
}

export function evaluateFraming(
  pose: BodyPose | null,
  required: readonly BodyZoneRequirement[],
  options: EvaluateFramingOptions = {},
): FramingStatus {
  const needs = {
    hands: required.includes("hands"),
    body: required.some((zone) => zone === "torso" || zone === "hips" || zone === "knees"),
    feet: required.includes("feet"),
  };
  if (!pose) {
    return { hands: false, body: false, feet: false, needs, ready: false, hint: "Clear a little space and step back until we can see you" };
  }

  const upperBodyOnly =
    Boolean(options.seatedFriendly) &&
    !required.includes("hips") &&
    !required.includes("knees") &&
    !required.includes("feet");

  const hands = inView(pose.leftHand) && inView(pose.rightHand);
  const torso = upperBodyOnly
    ? inView(pose.shoulderCenter)
    : inView(pose.shoulderCenter) && inView(pose.hipCenter);
  const knees = !required.includes("knees") || (inView(pose.leftKnee) && inView(pose.rightKnee));
  const body = torso && knees;
  const feet = inView(pose.leftFoot) && inView(pose.rightFoot);

  const missing = {
    body: needs.body && !body,
    hands: needs.hands && !hands,
    feet: needs.feet && !feet,
  };
  let hint = "Looking good. Get ready to play!";
  if (missing.body) {
    hint = upperBodyOnly
      ? "Center your head and shoulders in the frame"
      : "Step back a little so we can see your whole body";
  } else if (missing.hands) hint = "Bring your hands into view";
  else if (missing.feet) hint = "Step back a little so your feet fit in view";

  return { hands, body, feet, needs, ready: !missing.body && !missing.hands && !missing.feet, hint };
}

interface BaselineSample {
  hipY: number;
  shoulderY: number;
  ankleY: number | null;
  shoulderWidth: number | null;
}

function mean(values: readonly number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

/**
 * Collects the standing baseline while the player is framed. Frames that cannot be measured (no pose, hips or
 * shoulders out of view) are skipped, and only the latest {@link CALIBRATION_SAMPLE_COUNT} valid frames are kept, so
 * the baseline follows where the player settled rather than where they walked in. Ankles are optional: a game that
 * never needs the feet still calibrates, and `standingAnkleY` falls back to the default.
 */
export class CalibrationSampler {
  private samples: BaselineSample[] = [];

  addSample(pose: BodyPose | null): void {
    if (!pose || !inView(pose.hipCenter) || !inView(pose.shoulderCenter)) return;
    if (pose.hipCenter.y - pose.shoulderCenter.y < MIN_TORSO_SPAN) return;

    const ankles = [pose.leftFoot, pose.rightFoot].filter(inView).map((foot) => foot.y);
    const shoulderWidth =
      inView(pose.leftShoulder) && inView(pose.rightShoulder)
        ? Math.abs(pose.rightShoulder.x - pose.leftShoulder.x)
        : null;
    this.samples.push({
      hipY: pose.hipCenter.y,
      shoulderY: pose.shoulderCenter.y,
      ankleY: ankles.length > 0 ? mean(ankles) : null,
      shoulderWidth,
    });
    if (this.samples.length > CALIBRATION_SAMPLE_COUNT) this.samples.shift();
  }

  isReady(): boolean {
    return this.samples.length >= CALIBRATION_SAMPLE_COUNT;
  }

  /**
   * The baseline so far. With no valid frames (Practice Mode, or "Start Now" before anyone was framed) this is the
   * standard baseline. With some but fewer than {@link CALIBRATION_SAMPLE_COUNT}, it averages what was seen but stays
   * `calibrated: false`.
   */
  buildCalibration(): StandingCalibration {
    if (this.samples.length === 0) return { ...DEFAULT_CALIBRATION };

    const standingHipY = mean(this.samples.map((sample) => sample.hipY));
    const standingShoulderY = mean(this.samples.map((sample) => sample.shoulderY));
    const ankleYs = this.samples.flatMap((sample) => (sample.ankleY === null ? [] : [sample.ankleY]));
    const shoulderWidths = this.samples.flatMap((sample) =>
      sample.shoulderWidth === null ? [] : [sample.shoulderWidth],
    );
    return {
      standingHipY,
      standingShoulderY,
      standingAnkleY: ankleYs.length > 0 ? mean(ankleYs) : DEFAULT_CALIBRATION.standingAnkleY,
      torsoHeight: standingHipY - standingShoulderY,
      standingShoulderWidth:
        shoulderWidths.length > 0 ? mean(shoulderWidths) : DEFAULT_CALIBRATION.standingShoulderWidth,
      calibrated: this.isReady(),
    };
  }

  reset(): void {
    this.samples = [];
  }
}
