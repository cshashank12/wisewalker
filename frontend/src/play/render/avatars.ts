import type { BodyPose, BuddyId, Landmark2D } from "../types";
import { drawCartoonBuddy, type BuddyMood } from "./cartoonBuddies";
import { TAU, clamp, finiteOr, usable, type Stage } from "./drawHelpers";

interface Px {
  x: number;
  y: number;
}

function toPx(stage: Stage, point: Landmark2D | null | undefined): Px | null {
  const seen = usable(point);
  return seen ? { x: seen.x * stage.w, y: seen.y * stage.h } : null;
}

function midpoint(a: Landmark2D | null, b: Landmark2D | null): Landmark2D | null {
  return a && b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, visibility: Math.min(a.visibility, b.visibility) } : null;
}

function tube(ctx: CanvasRenderingContext2D, from: Px, to: Px, width: number, color: string, ink: string): void {
  ctx.beginPath();
  ctx.moveTo(from.x, from.y);
  ctx.lineTo(to.x, to.y);
  ctx.lineWidth = width + 4;
  ctx.strokeStyle = ink;
  ctx.stroke();
  ctx.lineWidth = width;
  ctx.strokeStyle = color;
  ctx.stroke();
}

function disc(ctx: CanvasRenderingContext2D, at: Px, radius: number, fill: string, ink: string, lineWidth = 3): void {
  ctx.beginPath();
  ctx.arc(at.x, at.y, Math.max(1, radius), 0, TAU);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.lineWidth = lineWidth;
  ctx.strokeStyle = ink;
  ctx.stroke();
}

/** The mirrored body figure for adult games in privacy view: a friendly stick-and-bubble person that follows every limb. */
export function drawBodyAvatar(stage: Stage, pose: BodyPose): void {
  const { ctx, u } = stage;
  const ls = toPx(stage, pose.leftShoulder);
  const rs = toPx(stage, pose.rightShoulder);
  const lh = toPx(stage, pose.leftHip);
  const rh = toPx(stage, pose.rightHip);
  const head = toPx(stage, pose.head) ?? toPx(stage, pose.nose);
  const limb = clamp(0.03 * u, 6, 26);
  const ink = "rgba(6,78,59,0.55)";

  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  if (ls && rs && lh && rh) {
    ctx.beginPath();
    ctx.moveTo(ls.x, ls.y);
    ctx.lineTo(rs.x, rs.y);
    ctx.lineTo(rh.x, rh.y);
    ctx.lineTo(lh.x, lh.y);
    ctx.closePath();
    ctx.fillStyle = "rgba(236,253,245,0.62)";
    ctx.fill();
    ctx.lineWidth = limb * 0.8;
    ctx.strokeStyle = "#10B981";
    ctx.stroke();
  } else if (ls && rs) {
    tube(ctx, ls, rs, limb, "#10B981", ink);
  }

  const legs: ReadonlyArray<readonly [Landmark2D | null, Landmark2D | null, Landmark2D | null]> = [
    [pose.leftHip, pose.leftKnee, pose.leftAnkle],
    [pose.rightHip, pose.rightKnee, pose.rightAnkle],
  ];
  for (const [hip, knee, ankle] of legs) {
    const a = toPx(stage, hip);
    const b = toPx(stage, knee);
    const c = toPx(stage, ankle);
    if (a && b) tube(ctx, a, b, limb, "#10B981", ink);
    if (b && c) tube(ctx, b, c, limb, "#34D399", ink);
  }

  const arms: ReadonlyArray<readonly [Landmark2D | null, Landmark2D | null, Landmark2D | null]> = [
    [pose.leftShoulder, pose.leftElbow, pose.leftWrist],
    [pose.rightShoulder, pose.rightElbow, pose.rightWrist],
  ];
  for (const [shoulder, elbow, wrist] of arms) {
    const a = toPx(stage, shoulder);
    const b = toPx(stage, elbow);
    const c = toPx(stage, wrist);
    if (a && b) tube(ctx, a, b, limb, "#0EA5E9", ink);
    if (b && c) tube(ctx, b, c, limb * 0.9, "#38BDF8", ink);
  }

  for (const hand of [toPx(stage, pose.leftHand), toPx(stage, pose.rightHand)]) {
    if (hand) disc(ctx, hand, limb * 0.95, "#FFFFFF", "#0EA5E9");
  }
  for (const foot of [toPx(stage, pose.leftFoot), toPx(stage, pose.rightFoot)]) {
    if (foot) disc(ctx, foot, limb * 1.05, "#FFFFFF", "#10B981");
  }

  if (head) {
    const radius = clamp(0.052 * u, 8, 80);
    if (ls && rs) tube(ctx, head, { x: (ls.x + rs.x) / 2, y: (ls.y + rs.y) / 2 }, limb * 0.7, "#10B981", ink);
    ctx.beginPath();
    ctx.arc(head.x, head.y, radius, 0, TAU);
    ctx.fillStyle = "#FEF3C7";
    ctx.fill();
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = "#0F766E";
    ctx.stroke();
    ctx.fillStyle = "#134E4A";
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.arc(head.x + side * radius * 0.36, head.y - radius * 0.1, radius * 0.1, 0, TAU);
      ctx.fill();
    }
    ctx.beginPath();
    ctx.moveTo(head.x - radius * 0.4, head.y + radius * 0.3);
    ctx.quadraticCurveTo(head.x, head.y + radius * 0.68, head.x + radius * 0.4, head.y + radius * 0.3);
    ctx.lineWidth = 3;
    ctx.strokeStyle = "#134E4A";
    ctx.stroke();
  }
  ctx.restore();
}

/** Where a buddy stands on the stage: feet-center position and total height, in pixels, plus its lean. */
export interface BuddyPlacement {
  x: number;
  feetY: number;
  size: number;
  tilt: number;
}

/** A buddy waiting patiently in the middle of the stage until a body comes into view. */
export function restingPlacement(stage: Stage): BuddyPlacement {
  return { x: stage.w * 0.5, feetY: stage.h * 0.9, size: stage.h * 0.5, tilt: 0 };
}

/** Lean of the shoulder line, in radians (positive is clockwise on screen), or 0 when both shoulders are not visible. */
export function shoulderTilt(stage: Stage, pose: BodyPose | null): number {
  const left = usable(pose?.leftShoulder);
  const right = usable(pose?.rightShoulder);
  if (!left || !right) return 0;
  return clamp(Math.atan2((right.y - left.y) * stage.h, (right.x - left.x) * stage.w), -0.5, 0.5);
}

/** Stands the buddy where the player stands, as tall as the player is, so it follows ducks, jumps and leans. */
export function placementFromPose(stage: Stage, pose: BodyPose | null): BuddyPlacement {
  if (!pose) return restingPlacement(stage);
  const head = usable(pose.head) ?? usable(pose.nose);
  const shoulders = usable(pose.shoulderCenter) ?? midpoint(usable(pose.leftShoulder), usable(pose.rightShoulder));
  const hips = usable(pose.hipCenter) ?? midpoint(usable(pose.leftHip), usable(pose.rightHip));
  if (!head && !shoulders && !hips) return restingPlacement(stage);

  const xs = [head?.x, shoulders?.x, hips?.x].filter((value): value is number => typeof value === "number");
  const x = xs.reduce((sum, value) => sum + value, 0) / xs.length;
  const soles = [pose.leftFoot, pose.rightFoot, pose.leftAnkle, pose.rightAnkle].map(usable).filter((point): point is Landmark2D => point !== null);
  const feetY = soles.length > 0 ? Math.max(...soles.map((point) => point.y)) + 0.015 : hips ? hips.y + 0.32 : shoulders ? shoulders.y + 0.55 : (head as Landmark2D).y + 0.72;
  const topY = head ? head.y - 0.07 : shoulders ? shoulders.y - 0.2 : (hips as Landmark2D).y - 0.45;
  return {
    x: x * stage.w,
    feetY: clamp(feetY, 0.3, 1.02) * stage.h,
    size: clamp((feetY - topY) * 0.85, 0.28, 0.85) * stage.h,
    tilt: shoulderTilt(stage, pose),
  };
}

const LIMB_COLORS: Record<BuddyId, { limb: string; mitt: string; ink: string }> = {
  sparky: { limb: "#FDE047", mitt: "#FEF3C7", ink: "#92400E" },
  puddles: { limb: "#FBCFE8", mitt: "#FFFFFF", ink: "#9D174D" },
  pip: { limb: "#BBF7D0", mitt: "#FEF3C7", ink: "#166534" },
};

/**
 * The chosen buddy standing at `placement`. With `withLimbs` (privacy view) its arms and legs stretch out behind it to
 * wherever the player's hands and feet really are, so every reach and kick shows.
 */
export function drawBuddyAvatar(stage: Stage, placement: BuddyPlacement, mood: BuddyMood, withLimbs: boolean): void {
  const { ctx, pose } = stage;
  const size = finiteOr(placement.size, 0);
  if (size <= 0) return;

  if (withLimbs && pose) {
    const colors = LIMB_COLORS[stage.buddy];
    const width = Math.max(5, size * 0.085);
    const sprite = (dx: number, dy: number): Px => ({ x: placement.x + dx * size, y: placement.feetY - dy * size });
    const reach: ReadonlyArray<readonly [Landmark2D | null, Px, number]> = [
      [pose.leftHand, sprite(-0.21, 0.35), 0.075],
      [pose.rightHand, sprite(0.21, 0.35), 0.075],
      [pose.leftFoot, sprite(-0.11, 0.1), 0.085],
      [pose.rightFoot, sprite(0.11, 0.1), 0.085],
    ];
    ctx.save();
    ctx.lineCap = "round";
    for (const [point, anchor, mittSize] of reach) {
      const target = toPx(stage, point);
      if (!target) continue;
      tube(ctx, anchor, target, width, colors.limb, colors.ink);
      disc(ctx, target, size * mittSize, colors.mitt, colors.ink, 2.5);
    }
    ctx.restore();
  }

  drawCartoonBuddy(ctx, stage.buddy, {
    x: placement.x,
    y: placement.feetY,
    size,
    timeSec: stage.clock,
    mood,
    tilt: placement.tilt,
    reducedMotion: stage.reduced,
  });
}
