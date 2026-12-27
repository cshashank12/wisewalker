import type { LanternWalkState } from "../engines/adultLanternWalk";
import { GESTURE_LABEL, type BuddySaysState } from "../engines/kidsBuddySays";
import { MURAL_STROKES, paintedDots, type FamilyMuralState } from "../engines/kidsFamilyMural";
import { drawBuddyAvatar } from "./avatars";
import { roundedRectPath, TAU, type Stage } from "./drawHelpers";

function badge({ ctx, w, h, u }: Stage, text: string, y: number) {
  const font = Math.max(12, u * 0.032);
  ctx.font = `bold ${font}px system-ui`;
  const width = Math.min(w * 0.86, ctx.measureText(text).width + font * 1.8);
  roundedRectPath(ctx, (w - width) / 2, h * y - font, width, font * 1.8, font * 0.7);
  ctx.fillStyle = "#29364b";
  ctx.fill();
  ctx.fillStyle = "#fff";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, w / 2, h * y, width - font * 0.4);
}

export function drawLanternWalk(stage: Stage, state: LanternWalkState) {
  const { ctx, w, h, u } = stage;
  ctx.save();
  const first = Math.max(0, state.reps - 3);
  const stops = Array.from({ length: 6 }, (_, i) => ({
    x: w * (0.1 + i * 0.16), y: h * (0.59 - 0.065 * Math.sin(i * 1.3)), lit: first + i < state.reps,
  }));
  ctx.beginPath();
  stops.forEach(({ x, y }, i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
  ctx.strokeStyle = "#80563a";
  ctx.lineWidth = Math.max(2, u * 0.009);
  ctx.lineJoin = "round";
  ctx.stroke();
  stops.forEach(({ x, y, lit }, i) => {
    const r = u * 0.037;
    ctx.beginPath();
    ctx.arc(x, y - 2.8 * r, r * 0.52, Math.PI, TAU);
    ctx.lineWidth = Math.max(2, r * 0.13);
    ctx.strokeStyle = "#473d41";
    ctx.stroke();
    roundedRectPath(ctx, x - r, y - 2.8 * r, r * 2, r * 2.4, r * 0.4);
    ctx.fillStyle = lit ? "#ffd46a" : "#ebe4d9";
    ctx.fill();
    ctx.stroke();
    if (lit) {
      ctx.beginPath();
      ctx.moveTo(x, y - r * 2.4);
      ctx.quadraticCurveTo(x + r * 1.15, y - r * 0.8, x, y - r * 0.75);
      ctx.quadraticCurveTo(x - r, y - r * 0.85, x, y - r * 2.4);
      ctx.fillStyle = "#aa4c13";
      ctx.fill();
    } else if (first + i === state.reps) {
      ctx.fillStyle = "#fff";
      ctx.fillRect(x - r * 0.62, y - r * 1.95, r * 1.24, r * 0.38);
      ctx.fillStyle = "#ae530d";
      ctx.fillRect(x - r * 0.62, y - r * 1.95, r * 1.24 * state.lightProgress, r * 0.38);
    }
  });
  badge(stage, state.cadence ? `Your rhythm · ${state.reps} lit` : "Find your rhythm", 0.74);
  ctx.restore();
}

export function drawBuddySays(stage: Stage, state: BuddySaysState) {
  const { ctx, w, h, u } = stage;
  ctx.save();
  const show = state.phase === "show" ? state.shown : null;
  const size = Math.min(h * 0.43, w * 0.32);
  const x = w / 2, feetY = h * 0.69;
  for (const sign of [-1, 1]) {
    const raised = show === "both" || (sign === -1 ? show === "left" : show === "right");
    const endX = x + sign * size * 0.73, endY = feetY - size * (raised ? 1.08 : 0.24);
    ctx.beginPath();
    ctx.moveTo(x + sign * size * 0.19, feetY - size * 0.45);
    ctx.quadraticCurveTo(x + sign * size * 0.67, feetY - size * 0.42, endX, endY);
    ctx.lineCap = "round";
    ctx.strokeStyle = "#40334c";
    ctx.lineWidth = size * 0.11;
    ctx.stroke();
    ctx.lineWidth = size * 0.07;
    ctx.strokeStyle = "#ffd98b";
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(endX, endY, u * 0.028, 0, TAU);
    ctx.fillStyle = raised ? "#fff0a5" : "#fff";
    ctx.fill();
    ctx.lineWidth = Math.max(2, u * 0.005);
    ctx.strokeStyle = "#40334c";
    ctx.stroke();
  }
  drawBuddyAvatar(stage, { x, feetY, size, tilt: 0 }, "idle", false);
  badge(stage, state.phase === "retry" ? "Watch again" : state.phase === "copy"
    ? `From memory · ${state.copyIndex + 1} of ${state.sequence.length}` : show ? GESTURE_LABEL[show] : "Hands down", 0.77);
  ctx.restore();
}

export function drawFamilyMural(stage: Stage, state: FamilyMuralState) {
  const { ctx, w, h, u } = stage;
  ctx.save();
  roundedRectPath(ctx, w * 0.105, h * 0.12, w * 0.79, h * 0.74, u * 0.024);
  ctx.fillStyle = stage.cameraShown ? "rgba(255,249,230,0.82)" : "#fff6e3";
  ctx.fill();
  ctx.strokeStyle = "#b08d61";
  ctx.lineWidth = Math.max(2, u * 0.006);
  ctx.stroke();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  const progress = { completedStrokes: state.reps, pointsInStroke: state.pointsInStroke };
  MURAL_STROKES.forEach((stroke, i) => {
    const active = i === state.reps && !state.handoffSec;
    if (active) {
      ctx.beginPath();
      stroke.dots.forEach(([x, y], j) => j ? ctx.lineTo(x * w, y * h) : ctx.moveTo(x * w, y * h));
      ctx.setLineDash([u * 0.012, u * 0.018]);
      ctx.strokeStyle = "#a69882";
      ctx.lineWidth = Math.max(1, u * 0.004);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    const painted = paintedDots(progress, i);
    if (painted.length) {
      ctx.beginPath();
      painted.forEach(([x, y], j) => j ? ctx.lineTo(x * w, y * h) : ctx.moveTo(x * w, y * h));
      ctx.strokeStyle = stroke.color;
      ctx.lineWidth = Math.max(3, u * 0.014);
      ctx.stroke();
      const [x, y] = painted[painted.length - 1]!;
      ctx.beginPath();
      ctx.arc(x * w, y * h, ctx.lineWidth * 0.5, 0, TAU);
      ctx.fillStyle = stroke.color;
      ctx.fill();
    }
    if (active) {
      const [x, y] = stroke.dots[state.pointsInStroke]!;
      const radius = Math.max(9, u * 0.027);
      ctx.beginPath();
      ctx.arc(x * w, y * h, radius, 0, TAU);
      ctx.fillStyle = "#fff";
      ctx.fill();
      ctx.lineWidth = Math.max(2, u * 0.006);
      ctx.strokeStyle = "#283745";
      ctx.stroke();
      ctx.fillStyle = "#283745";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.font = `bold ${radius * 1.35}px system-ui`;
      ctx.fillText(String(state.pointsInStroke + 1), x * w, y * h);
    }
  });
  ctx.restore();
}
