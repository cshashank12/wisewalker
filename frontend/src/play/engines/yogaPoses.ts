import type { BodyPose } from "../types";
import { usablePoint } from "./engineUtils";
import {
  buildAngleVisual,
  jointAngleDeg,
  lineTiltDeg,
  spineAlignmentOffset,
  type FormCheck,
  type JointAngleVisual,
} from "./postureMath";

export interface YogaEvalOptions {
  /** Uses forgiving angle & alignment thresholds for Kids Yoga games. */
  gentle?: boolean;
}

export interface YogaPoseEvaluation {
  visible: boolean;
  ok: boolean;
  checks: FormCheck[];
  angleVisuals: JointAngleVisual[];
  missingPrompt: string;
}

/** Seated or standing Heart-Center Prayer (Anjali Mudra): palms together near chest, level shoulders, centered head. */
export function evaluatePrayerPose(pose: BodyPose | null, opts: YogaEvalOptions = {}): YogaPoseEvaluation {
  const gentle = opts.gentle === true;
  const ls = usablePoint(pose?.leftShoulder);
  const rs = usablePoint(pose?.rightShoulder);
  const lw = usablePoint(pose?.leftWrist ?? pose?.leftHand);
  const rw = usablePoint(pose?.rightWrist ?? pose?.rightHand);
  const sc = usablePoint(pose?.shoulderCenter);
  const head = usablePoint(pose?.head ?? pose?.nose);
  const visible = ls !== null && rs !== null && lw !== null && rw !== null && sc !== null;

  const maxWristGap = gentle ? 0.22 : 0.16;
  const maxShoulderTilt = gentle ? 13 : 9;
  const maxHeadOffset = gentle ? 0.11 : 0.065;

  const wristGap = lw && rw ? Math.abs(lw.x - rw.x) : 1;
  const avgWristY = lw && rw ? (lw.y + rw.y) / 2 : 0;
  const avgWristX = lw && rw ? (lw.x + rw.x) / 2 : 0;
  const handsAtHeart =
    visible &&
    wristGap <= maxWristGap &&
    Math.abs(avgWristX - sc.x) <= (gentle ? 0.14 : 0.1) &&
    avgWristY >= sc.y - 0.06 &&
    avgWristY <= sc.y + 0.28;

  const shoulderTilt = lineTiltDeg(ls, rs);
  const shouldersOk = shoulderTilt === null || shoulderTilt <= maxShoulderTilt;
  const headOffset = spineAlignmentOffset(head, sc);
  const centeredOk = headOffset === null || headOffset <= maxHeadOffset;

  const checks: FormCheck[] = [
    {
      id: "palms",
      label: "Heart-center palms",
      ok: handsAtHeart,
      measured: handsAtHeart ? "Centered" : "Apart",
      cue: "Bring both palms gently together in front of your heart.",
    },
    {
      id: "shoulders",
      label: "Level shoulders",
      ok: shouldersOk,
      measured: shoulderTilt !== null ? `${Math.round(shoulderTilt)}° tilt` : "—",
      cue: "Relax and level both shoulders evenly.",
    },
    {
      id: "head_center",
      label: "Tall centered spine",
      ok: centeredOk,
      measured: centeredOk ? "Centered" : "Off-center",
      cue: "Sit tall and center your head directly over your shoulders.",
    },
  ];

  return {
    visible,
    ok: visible && handsAtHeart && shouldersOk && centeredOk,
    checks,
    angleVisuals: [],
    missingPrompt: "Face your camera with both shoulders and hands visible.",
  };
}

/** 90° Cactus Heart Opener (open elbows near shoulder height, wrists above elbows, level shoulders). */
export function evaluateCactusPose(pose: BodyPose | null, opts: YogaEvalOptions = {}): YogaPoseEvaluation {
  const gentle = opts.gentle === true;
  const ls = usablePoint(pose?.leftShoulder);
  const rs = usablePoint(pose?.rightShoulder);
  const le = usablePoint(pose?.leftElbow);
  const re = usablePoint(pose?.rightElbow);
  const lw = usablePoint(pose?.leftWrist ?? pose?.leftHand);
  const rw = usablePoint(pose?.rightWrist ?? pose?.rightHand);
  const visible = ls !== null && rs !== null && le !== null && re !== null && lw !== null && rw !== null;

  const minAngle = gentle ? 45 : 60;
  const maxAngle = gentle ? 135 : 122;
  const maxShoulderTilt = gentle ? 13 : 9;
  const maxSym = gentle ? 0.13 : 0.09;

  const leftAngle = jointAngleDeg(ls, le, lw);
  const rightAngle = jointAngleDeg(rs, re, rw);
  const shoulderTilt = lineTiltDeg(ls, rs);
  const wristDiff = lw && rw ? Math.abs(lw.y - rw.y) : 0;

  const elbowsOk =
    visible &&
    leftAngle !== null &&
    rightAngle !== null &&
    leftAngle >= minAngle &&
    leftAngle <= maxAngle &&
    rightAngle >= minAngle &&
    rightAngle <= maxAngle &&
    lw.y < le.y &&
    rw.y < re.y &&
    le.x < ls.x - 0.03 &&
    re.x > rs.x + 0.03;

  const shouldersOk = shoulderTilt === null || shoulderTilt <= maxShoulderTilt;
  const symOk = !visible || wristDiff <= maxSym;

  const checks: FormCheck[] = [
    {
      id: "elbows",
      label: "90° cactus arms",
      ok: elbowsOk,
      measured: leftAngle !== null && rightAngle !== null ? `${Math.round((leftAngle + rightAngle) / 2)}°` : "—",
      cue: "Open both elbows out wide near 90° with forearms pointing up.",
    },
    {
      id: "shoulders",
      label: "Level shoulders",
      ok: shouldersOk,
      measured: shoulderTilt !== null ? `${Math.round(shoulderTilt)}° tilt` : "—",
      cue: "Drop and level both shoulders evenly.",
    },
    {
      id: "symmetry",
      label: "Even wrists",
      ok: symOk,
      measured: symOk ? "Even" : "Uneven",
      cue: "Keep both hands at the same height as you open your chest.",
    },
  ];

  const angleVisuals: JointAngleVisual[] = [];
  const lv = buildAngleVisual(ls, le, lw, elbowsOk && shouldersOk && symOk);
  const rv = buildAngleVisual(rs, re, rw, elbowsOk && shouldersOk && symOk);
  if (lv) angleVisuals.push(lv);
  if (rv) angleVisuals.push(rv);

  return {
    visible,
    ok: visible && elbowsOk && shouldersOk && symOk,
    checks,
    angleVisuals,
    missingPrompt: "Face your camera so both shoulders, elbows, and hands fit in view.",
  };
}

/** Overhead Sun Reach (Urdhva Hastasana): both arms extended straight overhead, symmetric, level shoulders. */
export function evaluateOverheadSunPose(pose: BodyPose | null, opts: YogaEvalOptions = {}): YogaPoseEvaluation {
  const gentle = opts.gentle === true;
  const ls = usablePoint(pose?.leftShoulder);
  const rs = usablePoint(pose?.rightShoulder);
  const le = usablePoint(pose?.leftElbow);
  const re = usablePoint(pose?.rightElbow);
  const lw = usablePoint(pose?.leftWrist ?? pose?.leftHand);
  const rw = usablePoint(pose?.rightWrist ?? pose?.rightHand);
  const sc = usablePoint(pose?.shoulderCenter);
  const head = usablePoint(pose?.head ?? pose?.nose);
  const visible = ls !== null && rs !== null && le !== null && re !== null && lw !== null && rw !== null;

  const minElbowDeg = gentle ? 125 : 145;
  const maxShoulderTilt = gentle ? 13 : 9;
  const maxSym = gentle ? 0.13 : 0.085;
  const maxHeadOffset = gentle ? 0.12 : 0.075;

  const leftAngle = jointAngleDeg(ls, le, lw);
  const rightAngle = jointAngleDeg(rs, re, rw);
  const shoulderTilt = lineTiltDeg(ls, rs);
  const headOffset = spineAlignmentOffset(head, sc);
  const headY = head?.y ?? Math.min(ls?.y ?? 0.34, rs?.y ?? 0.34) - 0.1;

  const handsHigh = visible && lw.y < headY + 0.02 && rw.y < headY + 0.02;
  const elbowsStraight =
    visible && leftAngle !== null && rightAngle !== null && leftAngle >= minElbowDeg && rightAngle >= minElbowDeg;
  const reachOk = handsHigh && elbowsStraight;
  const shouldersOk = shoulderTilt === null || shoulderTilt <= maxShoulderTilt;
  const symOk = !visible || Math.abs(lw.y - rw.y) <= maxSym;
  const centeredOk = headOffset === null || headOffset <= maxHeadOffset;

  const checks: FormCheck[] = [
    {
      id: "elbows",
      label: "Straight overhead arms",
      ok: reachOk,
      measured: leftAngle !== null && rightAngle !== null ? `${Math.round((leftAngle + rightAngle) / 2)}°` : "—",
      cue: handsHigh
        ? "Extend and straighten both elbows tall toward the sky."
        : "Reach both arms straight up overhead above your head.",
    },
    {
      id: "shoulders",
      label: "Level shoulders",
      ok: shouldersOk,
      measured: shoulderTilt !== null ? `${Math.round(shoulderTilt)}° tilt` : "—",
      cue: "Relax and level both shoulders — avoid shrugging one side.",
    },
    {
      id: "symmetry",
      label: "Balanced reach",
      ok: symOk && centeredOk,
      measured: symOk && centeredOk ? "Centered" : "Off-balance",
      cue: symOk ? "Keep your head centered between your arms." : "Match both hands at an even height overhead.",
    },
  ];

  const angleVisuals: JointAngleVisual[] = [];
  const lv = buildAngleVisual(ls, le, lw, reachOk && shouldersOk && symOk);
  const rv = buildAngleVisual(rs, re, rw, reachOk && shouldersOk && symOk);
  if (lv) angleVisuals.push(lv);
  if (rv) angleVisuals.push(rv);

  return {
    visible,
    ok: visible && reachOk && shouldersOk && symOk && centeredOk,
    checks,
    angleVisuals,
    missingPrompt: "Bring both arms and shoulders into view facing your camera.",
  };
}

/**
 * Seated Crescent Side Bend (Parsva Sukhasana):
 * Arching `side === "left"` lifts the right arm straight overhead toward the left while resting the left hand low.
 */
export function evaluateCrescentSideBend(
  pose: BodyPose | null,
  side: "left" | "right",
  opts: YogaEvalOptions = {},
): YogaPoseEvaluation {
  const gentle = opts.gentle === true;
  const ls = usablePoint(pose?.leftShoulder);
  const rs = usablePoint(pose?.rightShoulder);
  const le = usablePoint(pose?.leftElbow);
  const re = usablePoint(pose?.rightElbow);
  const lw = usablePoint(pose?.leftWrist ?? pose?.leftHand);
  const rw = usablePoint(pose?.rightWrist ?? pose?.rightHand);
  const head = usablePoint(pose?.head ?? pose?.nose);
  const visible = ls !== null && rs !== null && le !== null && re !== null && lw !== null && rw !== null;

  const minElbowDeg = gentle ? 120 : 140;
  const archLeft = side === "left";
  const topShoulder = archLeft ? rs : ls;
  const topElbow = archLeft ? re : le;
  const topWrist = archLeft ? rw : lw;
  const lowShoulder = archLeft ? ls : rs;
  const lowWrist = archLeft ? lw : rw;
  const topArmName = archLeft ? "right" : "left";
  const lowArmName = archLeft ? "left" : "right";

  const topAngle = jointAngleDeg(topShoulder, topElbow, topWrist);
  const headY = head?.y ?? Math.min(ls?.y ?? 0.35, rs?.y ?? 0.35) - 0.1;

  const armHigh = visible && topWrist !== null && topWrist.y < headY + 0.03;
  const armStraight = visible && topAngle !== null && topAngle >= minElbowDeg;
  const archedAcross =
    visible &&
    topWrist !== null &&
    topShoulder !== null &&
    (archLeft ? topWrist.x <= topShoulder.x - (gentle ? 0.02 : 0.04) : topWrist.x >= topShoulder.x + (gentle ? 0.02 : 0.04));
  const lowHandGrounded = visible && lowWrist !== null && lowShoulder !== null && lowWrist.y >= lowShoulder.y + 0.06;

  const checks: FormCheck[] = [
    {
      id: "top_arm",
      label: "Straight overhead arm",
      ok: armHigh && armStraight,
      measured: topAngle !== null ? `${Math.round(topAngle)}°` : "—",
      cue: armHigh
        ? `Straighten your ${topArmName} elbow as you reach overhead.`
        : `Lift your ${topArmName} arm straight overhead to start the arch.`,
    },
    {
      id: "side_arch",
      label: archLeft ? "Arch left" : "Arch right",
      ok: archedAcross,
      measured: archedAcross ? "Arched" : "Straight up",
      cue: `Gently arch your ${topArmName} arm over toward the ${side} side.`,
    },
    {
      id: "grounded_hand",
      label: "Grounded side",
      ok: lowHandGrounded,
      measured: lowHandGrounded ? "Relaxed" : "Lifted",
      cue: `Rest your ${lowArmName} hand low and keep that shoulder relaxed.`,
    },
  ];

  const angleVisuals: JointAngleVisual[] = [];
  const av = buildAngleVisual(topShoulder, topElbow, topWrist, armHigh && armStraight && archedAcross);
  if (av) angleVisuals.push(av);

  return {
    visible,
    ok: visible && armHigh && armStraight && archedAcross && lowHandGrounded,
    checks,
    angleVisuals,
    missingPrompt: "Face your camera with both shoulders and hands visible.",
  };
}

/** Warrior II Pose (Virabhadrasana II): wide stance + bent front knee, level straight T-arms, upright centered torso. */
export function evaluateWarriorTwoPose(
  pose: BodyPose | null,
  side: "left" | "right" | "either",
  opts: YogaEvalOptions = {},
): YogaPoseEvaluation {
  const gentle = opts.gentle === true;
  const ls = usablePoint(pose?.leftShoulder);
  const rs = usablePoint(pose?.rightShoulder);
  const le = usablePoint(pose?.leftElbow);
  const re = usablePoint(pose?.rightElbow);
  const lw = usablePoint(pose?.leftWrist ?? pose?.leftHand);
  const rw = usablePoint(pose?.rightWrist ?? pose?.rightHand);
  const lh = usablePoint(pose?.leftHip);
  const rh = usablePoint(pose?.rightHip);
  const lk = usablePoint(pose?.leftKnee);
  const rk = usablePoint(pose?.rightKnee);
  const la = usablePoint(pose?.leftAnkle ?? pose?.leftFoot);
  const ra = usablePoint(pose?.rightAnkle ?? pose?.rightFoot);
  const sc = usablePoint(pose?.shoulderCenter);
  const hc = usablePoint(pose?.hipCenter);
  const head = usablePoint(pose?.head ?? pose?.nose);

  const visible =
    ls !== null &&
    rs !== null &&
    le !== null &&
    re !== null &&
    lw !== null &&
    rw !== null &&
    lh !== null &&
    rh !== null &&
    lk !== null &&
    rk !== null &&
    la !== null &&
    ra !== null;

  const minStance = gentle ? 0.2 : 0.26;
  const maxFrontKnee = gentle ? 166 : 154;
  const minArmDeg = gentle ? 125 : 145;
  const maxArmDrop = gentle ? 0.14 : 0.1;
  const maxShoulderTilt = gentle ? 13 : 9;
  const maxTorsoLean = gentle ? 0.11 : 0.07;

  const stanceWidth = la && ra ? Math.abs(ra.x - la.x) : 0;
  const leftKneeDeg = jointAngleDeg(lh, lk, la);
  const rightKneeDeg = jointAngleDeg(rh, rk, ra);
  const activeKneeDeg =
    side === "left"
      ? leftKneeDeg
      : side === "right"
        ? rightKneeDeg
        : leftKneeDeg !== null && rightKneeDeg !== null
          ? Math.min(leftKneeDeg, rightKneeDeg)
          : (leftKneeDeg ?? rightKneeDeg);

  const stanceOk = visible && stanceWidth >= minStance && activeKneeDeg !== null && activeKneeDeg <= maxFrontKnee;

  const leftArmDeg = jointAngleDeg(ls, le, lw);
  const rightArmDeg = jointAngleDeg(rs, re, rw);
  const armsOk =
    visible &&
    leftArmDeg !== null &&
    rightArmDeg !== null &&
    leftArmDeg >= minArmDeg &&
    rightArmDeg >= minArmDeg &&
    lw.x < le.x &&
    rw.x > re.x &&
    Math.abs(lw.y - ls.y) <= maxArmDrop &&
    Math.abs(rw.y - rs.y) <= maxArmDrop;

  const shoulderTilt = lineTiltDeg(ls, rs);
  const shouldersOk = shoulderTilt === null || shoulderTilt <= maxShoulderTilt;

  const torsoOffset = spineAlignmentOffset(sc, hc);
  const headOffset = spineAlignmentOffset(head, sc, hc);
  const torsoOk = (torsoOffset === null || torsoOffset <= maxTorsoLean) && (headOffset === null || headOffset <= maxTorsoLean + 0.02);

  const checks: FormCheck[] = [
    {
      id: "stance",
      label: side === "either" ? "Wide Warrior stance" : `${side === "left" ? "Left" : "Right"} knee bend`,
      ok: stanceOk,
      measured: activeKneeDeg !== null ? `${Math.round(activeKneeDeg)}° knee` : "—",
      cue:
        stanceWidth < minStance
          ? "Step your feet wider apart into a strong Warrior stance."
          : side === "either"
            ? "Bend one front knee steadily into Warrior II."
            : `Bend your ${side} front knee smoothly into Warrior II.`,
    },
    {
      id: "arms",
      label: "Level T-arms",
      ok: armsOk,
      measured: leftArmDeg !== null && rightArmDeg !== null ? `${Math.round((leftArmDeg + rightArmDeg) / 2)}°` : "—",
      cue: "Extend both arms straight out horizontally at shoulder height.",
    },
    {
      id: "shoulders",
      label: "Level shoulders",
      ok: shouldersOk,
      measured: shoulderTilt !== null ? `${Math.round(shoulderTilt)}° tilt` : "—",
      cue: "Keep both shoulders relaxed and level.",
    },
    {
      id: "torso",
      label: "Upright torso",
      ok: torsoOk,
      measured: torsoOk ? "Centered" : "Leaning",
      cue: "Keep your torso upright and centered — don't lean over your knee.",
    },
  ];

  const angleVisuals: JointAngleVisual[] = [];
  const laVis = buildAngleVisual(ls, le, lw, armsOk && shouldersOk);
  const raVis = buildAngleVisual(rs, re, rw, armsOk && shouldersOk);
  if (laVis) angleVisuals.push(laVis);
  if (raVis) angleVisuals.push(raVis);
  const frontVis =
    side === "right"
      ? buildAngleVisual(rh, rk, ra, stanceOk)
      : buildAngleVisual(lh, lk, la, stanceOk);
  if (frontVis) angleVisuals.push(frontVis);

  return {
    visible,
    ok: visible && stanceOk && armsOk && shouldersOk && torsoOk,
    checks,
    angleVisuals,
    missingPrompt: "Step back so your full body, wide arms, and feet fit in the camera.",
  };
}

/** Five-Pointed Star Pose: wide straight legs + arms extended wide and diagonally upward. */
export function evaluateStarPose(pose: BodyPose | null, opts: YogaEvalOptions = {}): YogaPoseEvaluation {
  const gentle = opts.gentle === true;
  const ls = usablePoint(pose?.leftShoulder);
  const rs = usablePoint(pose?.rightShoulder);
  const le = usablePoint(pose?.leftElbow);
  const re = usablePoint(pose?.rightElbow);
  const lw = usablePoint(pose?.leftWrist ?? pose?.leftHand);
  const rw = usablePoint(pose?.rightWrist ?? pose?.rightHand);
  const lh = usablePoint(pose?.leftHip);
  const rh = usablePoint(pose?.rightHip);
  const lk = usablePoint(pose?.leftKnee);
  const rk = usablePoint(pose?.rightKnee);
  const la = usablePoint(pose?.leftAnkle ?? pose?.leftFoot);
  const ra = usablePoint(pose?.rightAnkle ?? pose?.rightFoot);
  const visible =
    ls !== null &&
    rs !== null &&
    le !== null &&
    re !== null &&
    lw !== null &&
    rw !== null &&
    lh !== null &&
    rh !== null &&
    lk !== null &&
    rk !== null &&
    la !== null &&
    ra !== null;

  const minStance = gentle ? 0.2 : 0.25;
  const minKneeDeg = gentle ? 135 : 148;
  const minArmDeg = gentle ? 122 : 140;
  const maxShoulderTilt = gentle ? 13 : 9.5;

  const stanceWidth = la && ra ? Math.abs(ra.x - la.x) : 0;
  const lkDeg = jointAngleDeg(lh, lk, la);
  const rkDeg = jointAngleDeg(rh, rk, ra);
  const legsOk =
    visible && stanceWidth >= minStance && lkDeg !== null && rkDeg !== null && lkDeg >= minKneeDeg && rkDeg >= minKneeDeg;

  const laDeg = jointAngleDeg(ls, le, lw);
  const raDeg = jointAngleDeg(rs, re, rw);
  const armsOk =
    visible &&
    laDeg !== null &&
    raDeg !== null &&
    laDeg >= minArmDeg &&
    raDeg >= minArmDeg &&
    lw.y < ls.y &&
    rw.y < rs.y &&
    lw.x < ls.x - 0.08 &&
    rw.x > rs.x + 0.08;

  const shoulderTilt = lineTiltDeg(ls, rs);
  const shouldersOk = shoulderTilt === null || shoulderTilt <= maxShoulderTilt;

  const checks: FormCheck[] = [
    {
      id: "stance",
      label: "Wide tall stance",
      ok: legsOk,
      measured: legsOk ? "Wide & tall" : "Widen feet",
      cue: "Step your feet wide and stand tall with straight legs.",
    },
    {
      id: "arms",
      label: "Star arms",
      ok: armsOk,
      measured: laDeg !== null && raDeg !== null ? `${Math.round((laDeg + raDeg) / 2)}°` : "—",
      cue: "Reach both straight arms wide and diagonally high like a bright star.",
    },
    {
      id: "shoulders",
      label: "Level shoulders",
      ok: shouldersOk,
      measured: shoulderTilt !== null ? `${Math.round(shoulderTilt)}° tilt` : "—",
      cue: "Keep your shoulders relaxed and level.",
    },
  ];

  const angleVisuals: JointAngleVisual[] = [];
  const lv = buildAngleVisual(ls, le, lw, armsOk && shouldersOk);
  const rv = buildAngleVisual(rs, re, rw, armsOk && shouldersOk);
  if (lv) angleVisuals.push(lv);
  if (rv) angleVisuals.push(rv);

  return {
    visible,
    ok: visible && legsOk && armsOk && shouldersOk,
    checks,
    angleVisuals,
    missingPrompt: "Step back so your full body and wide star arms fit in view.",
  };
}

/** Goddess Pose (Utkata Konasana): wide deep squat + 90° Cactus arms + level hips & shoulders + centered spine. */
export function evaluateGoddessPose(pose: BodyPose | null, opts: YogaEvalOptions = {}): YogaPoseEvaluation {
  const gentle = opts.gentle === true;
  const ls = usablePoint(pose?.leftShoulder);
  const rs = usablePoint(pose?.rightShoulder);
  const le = usablePoint(pose?.leftElbow);
  const re = usablePoint(pose?.rightElbow);
  const lw = usablePoint(pose?.leftWrist ?? pose?.leftHand);
  const rw = usablePoint(pose?.rightWrist ?? pose?.rightHand);
  const lh = usablePoint(pose?.leftHip);
  const rh = usablePoint(pose?.rightHip);
  const lk = usablePoint(pose?.leftKnee);
  const rk = usablePoint(pose?.rightKnee);
  const la = usablePoint(pose?.leftAnkle ?? pose?.leftFoot);
  const ra = usablePoint(pose?.rightAnkle ?? pose?.rightFoot);
  const sc = usablePoint(pose?.shoulderCenter);
  const hc = usablePoint(pose?.hipCenter);

  const visible =
    ls !== null &&
    rs !== null &&
    le !== null &&
    re !== null &&
    lw !== null &&
    rw !== null &&
    lh !== null &&
    rh !== null &&
    lk !== null &&
    rk !== null &&
    la !== null &&
    ra !== null;

  const minStance = gentle ? 0.2 : 0.24;
  const maxKneeDeg = gentle ? 152 : 142;
  const maxHipTilt = gentle ? 14 : 10;
  const maxShoulderTilt = gentle ? 14 : 10;
  const maxTorsoOffset = gentle ? 0.12 : 0.08;

  const stanceWidth = la && ra ? Math.abs(ra.x - la.x) : 0;
  const lkDeg = jointAngleDeg(lh, lk, la);
  const rkDeg = jointAngleDeg(rh, rk, ra);
  const kneesOk =
    visible && stanceWidth >= minStance && lkDeg !== null && rkDeg !== null && lkDeg <= maxKneeDeg && rkDeg <= maxKneeDeg;

  const cactus = evaluateCactusPose(pose, opts);
  const cactusArmCheck = cactus.checks.find((c) => c.id === "elbows");
  const armsOk = cactusArmCheck?.ok === true;

  const hipTilt = lineTiltDeg(lh, rh);
  const shoulderTilt = lineTiltDeg(ls, rs);
  const torsoOffset = spineAlignmentOffset(sc, hc);

  const hipsOk = hipTilt === null || hipTilt <= maxHipTilt;
  const shouldersOk = shoulderTilt === null || shoulderTilt <= maxShoulderTilt;
  const torsoOk = torsoOffset === null || torsoOffset <= maxTorsoOffset;

  const checks: FormCheck[] = [
    {
      id: "knees",
      label: "Wide Goddess squat",
      ok: kneesOk,
      measured: lkDeg !== null && rkDeg !== null ? `${Math.round((lkDeg + rkDeg) / 2)}° knees` : "—",
      cue: stanceWidth < minStance ? "Step your feet wider apart for Goddess Pose." : "Sink deeper into a steady wide squat.",
    },
    {
      id: "elbows",
      label: "90° cactus arms",
      ok: armsOk,
      measured: cactusArmCheck?.measured ?? "—",
      cue: "Hold both arms in a crisp 90° cactus shape.",
    },
    {
      id: "hips",
      label: "Level hips",
      ok: hipsOk,
      measured: hipTilt !== null ? `${Math.round(hipTilt)}° tilt` : "—",
      cue: "Level your hips evenly as you sink into Goddess Pose.",
    },
    {
      id: "shoulders",
      label: "Level shoulders",
      ok: shouldersOk && torsoOk,
      measured: shoulderTilt !== null ? `${Math.round(shoulderTilt)}° tilt` : "—",
      cue: "Keep your shoulders level and spine tall.",
    },
  ];

  const angleVisuals: JointAngleVisual[] = [...cactus.angleVisuals];
  const lkVis = buildAngleVisual(lh, lk, la, kneesOk && hipsOk);
  const rkVis = buildAngleVisual(rh, rk, ra, kneesOk && hipsOk);
  if (lkVis) angleVisuals.push(lkVis);
  if (rkVis) angleVisuals.push(rkVis);

  return {
    visible,
    ok: visible && kneesOk && armsOk && hipsOk && shouldersOk && torsoOk,
    checks,
    angleVisuals,
    missingPrompt: "Step back so your full body, arms, knees, and feet are visible.",
  };
}

/** Tree Pose (Vrksasana): one foot lifted cleanly off the floor, level hips, steady upright shoulders. */
export function evaluateTreePose(
  pose: BodyPose | null,
  suggestedSide: "left" | "right",
  opts: YogaEvalOptions = {},
): YogaPoseEvaluation {
  const gentle = opts.gentle === true;
  const la = usablePoint(pose?.leftAnkle ?? pose?.leftFoot);
  const ra = usablePoint(pose?.rightAnkle ?? pose?.rightFoot);
  const lh = usablePoint(pose?.leftHip);
  const rh = usablePoint(pose?.rightHip);
  const ls = usablePoint(pose?.leftShoulder);
  const rs = usablePoint(pose?.rightShoulder);
  const visible = la !== null && ra !== null && lh !== null && rh !== null && ls !== null && rs !== null;

  const minFootLift = gentle ? 0.055 : 0.07;
  const maxHipTilt = gentle ? 14 : 10;
  const maxShoulderTilt = gentle ? 14 : 10;
  const maxSway = gentle ? 0.12 : 0.08;

  const footDiff = la && ra ? Math.abs(la.y - ra.y) : 0;
  const footLifted = visible && footDiff >= minFootLift;
  const liftedSide = footLifted && la && ra ? (la.y < ra.y ? "Left" : "Right") : null;

  const hipTilt = lineTiltDeg(lh, rh);
  const shoulderTilt = lineTiltDeg(ls, rs);
  const torsoSway = spineAlignmentOffset(pose?.shoulderCenter, pose?.hipCenter);

  const hipsOk = hipTilt === null || hipTilt <= maxHipTilt;
  const shouldersOk = shoulderTilt === null || shoulderTilt <= maxShoulderTilt;
  const torsoOk = torsoSway === null || torsoSway <= maxSway;

  const checks: FormCheck[] = [
    {
      id: "foot_lift",
      label: "Tree balance foot",
      ok: footLifted,
      measured: liftedSide ? `${liftedSide} up` : "Both down",
      cue: `Lift your ${suggestedSide} foot off the floor to root into Tree Pose.`,
    },
    {
      id: "hips",
      label: "Level hips",
      ok: hipsOk,
      measured: hipTilt !== null ? `${Math.round(hipTilt)}° tilt` : "—",
      cue: "Level your hips — avoid dropping one hip down.",
    },
    {
      id: "shoulders",
      label: "Steady shoulders",
      ok: shouldersOk && torsoOk,
      measured: shoulderTilt !== null ? `${Math.round(shoulderTilt)}° tilt` : "—",
      cue: "Keep your shoulders level and your torso tall.",
    },
  ];

  return {
    visible,
    ok: visible && footLifted && hipsOk && shouldersOk && torsoOk,
    checks,
    angleVisuals: [],
    missingPrompt: "Step back so your shoulders, hips, and both feet fit in view.",
  };
}
