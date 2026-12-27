import {
  CROC_SLOW_THRESHOLD,
  CROC_VISIBLE_GAP,
  HERO_Z,
  type CrocObstacle,
  type CrocSwimState,
  type SwimGem,
  type SwimGemKind,
} from "../engines/kidsCrocSwim";
import { SWIM_MIN_SPEED, SWIM_SAFE_SPEED, SWIM_TURBO_SPEED } from "../engines/swimStroke";
import { drawBuddyAvatar } from "./avatars";
import type { BuddyMood } from "./cartoonBuddies";
import { TAU, clamp, clamp01, finiteOr, rgba, roundedRectPath, starPath, wrap, type Stage } from "./drawHelpers";

type Ctx = CanvasRenderingContext2D;

export interface ProjectedRiverPoint {
  x: number;
  y: number;
  scale: number;
  laneWidth: number;
}

const GEM_PALETTE: Record<SwimGemKind, { outer: string; inner: string; edge: string }> = {
  sapphire: { outer: "#38BDF8", inner: "#E0F2FE", edge: "#0369A1" },
  emerald: { outer: "#34D399", inner: "#DCFCE7", edge: "#047857" },
  ruby: { outer: "#FB7185", inner: "#FEF08A", edge: "#BE123C" },
};

/** Maps a river lane position (`0 = Left`, `1 = Center`, `2 = Right`) and depth (`z ∈ [0..1]`) to canvas pixels. */
export function projectRiverPoint(stage: Stage, lanePos: number, z: number): ProjectedRiverPoint {
  const safeZ = clamp01(finiteOr(z, 0));
  const t = Math.pow(safeZ, 1.45);
  const y = stage.h * (0.24 + 0.74 * t);
  const riverW = stage.w * (0.24 + 0.64 * t);
  const laneWidth = riverW / 3;
  const safeLane = clamp(finiteOr(lanePos, 1), -0.5, 2.5);
  const x = stage.w * 0.5 + (safeLane - 1) * laneWidth;
  const scale = 0.34 + 0.78 * t;
  return { x, y, scale, laneWidth };
}

function riverBoundsAt(stage: Stage, z: number): { left: number; right: number; y: number; width: number } {
  const center = projectRiverPoint(stage, 1, z);
  const width = center.laneWidth * 3;
  return { left: center.x - width / 2, right: center.x + width / 2, y: center.y, width };
}

function drawPalmFrond(ctx: Ctx, baseX: number, baseY: number, length: number, angle: number, color: string): void {
  const tipX = baseX + Math.cos(angle) * length;
  const tipY = baseY + Math.sin(angle) * length;
  const ctrlX = (baseX + tipX) / 2;
  const ctrlY = (baseY + tipY) / 2 - length * 0.28;
  ctx.beginPath();
  ctx.moveTo(baseX, baseY);
  ctx.quadraticCurveTo(ctrlX, ctrlY, tipX, tipY);
  ctx.lineWidth = Math.max(2, length * 0.14);
  ctx.lineCap = "round";
  ctx.strokeStyle = color;
  ctx.stroke();
}

function drawPalmTree(ctx: Ctx, x: number, y: number, size: number, sway: number): void {
  const trunkTopX = x + sway * size * 0.12;
  const trunkTopY = y - size;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.quadraticCurveTo(x + size * 0.1, y - size * 0.5, trunkTopX, trunkTopY);
  ctx.lineWidth = Math.max(3, size * 0.11);
  ctx.lineCap = "round";
  ctx.strokeStyle = "#92400E";
  ctx.stroke();

  const fronds = [-2.6, -2.0, -1.2, -0.5, 0.25];
  for (const offset of fronds) {
    drawPalmFrond(ctx, trunkTopX, trunkTopY, size * 0.52, offset + sway * 0.08, "#15803D");
    drawPalmFrond(ctx, trunkTopX, trunkTopY, size * 0.42, offset + 0.12 + sway * 0.08, "#22C55E");
  }
}

function drawTropicalBackdrop(stage: Stage, scroll: number, animClock: number): void {
  const { ctx, w, h, u } = stage;
  const horizonY = h * 0.25;

  // Sunlit jungle sky
  const sky = ctx.createLinearGradient(0, 0, 0, horizonY + h * 0.06);
  sky.addColorStop(0, "#38BDF8");
  sky.addColorStop(0.65, "#BAE6FD");
  sky.addColorStop(1, "#FEF9C3");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, horizonY + h * 0.06);

  // Warm sun
  const sunX = w * 0.84;
  const sunY = h * 0.12;
  const sunR = Math.max(6, u * 0.048);
  const glow = ctx.createRadialGradient(sunX, sunY, 0, sunX, sunY, sunR * 3.2);
  glow.addColorStop(0, rgba("#FDE047", 0.65));
  glow.addColorStop(1, rgba("#FDE047", 0));
  ctx.fillStyle = glow;
  ctx.fillRect(sunX - sunR * 3.2, sunY - sunR * 3.2, sunR * 6.4, sunR * 6.4);

  ctx.beginPath();
  ctx.arc(sunX, sunY, sunR, 0, TAU);
  ctx.fillStyle = "#FEF08A";
  ctx.fill();

  // Distant misty hills
  ctx.beginPath();
  ctx.moveTo(0, horizonY + h * 0.03);
  ctx.quadraticCurveTo(w * 0.22, horizonY - h * 0.09, w * 0.46, horizonY + h * 0.02);
  ctx.quadraticCurveTo(w * 0.72, horizonY - h * 0.11, w, horizonY + h * 0.03);
  ctx.lineTo(w, h);
  ctx.lineTo(0, h);
  ctx.closePath();
  ctx.fillStyle = "#34D399";
  ctx.fill();

  // Lush jungle riverbanks
  const bankGrad = ctx.createLinearGradient(0, horizonY, 0, h);
  bankGrad.addColorStop(0, "#4ADE80");
  bankGrad.addColorStop(0.5, "#22C55E");
  bankGrad.addColorStop(1, "#15803D");
  ctx.fillStyle = bankGrad;
  ctx.fillRect(0, horizonY, w, h - horizonY);

  // Palm silhouettes along the distant bend
  const sway = Math.sin(animClock * 1.4);
  drawPalmTree(ctx, w * 0.14, horizonY + h * 0.05, Math.max(18, u * 0.11), sway);
  drawPalmTree(ctx, w * 0.88, horizonY + h * 0.06, Math.max(20, u * 0.12), -sway);

  // Scrolling bushes on left and right banks
  const top = riverBoundsAt(stage, 0);
  const bottom = riverBoundsAt(stage, 1);
  for (let i = 0; i < 6; i += 1) {
    const z = wrap(i / 6 + scroll * 0.42, 1);
    const bounds = riverBoundsAt(stage, z);
    const r = Math.max(4, u * (0.014 + 0.03 * Math.pow(z, 1.3)));
    for (const side of [-1, 1] as const) {
      const bx = side < 0 ? bounds.left - r * 1.35 : bounds.right + r * 1.35;
      ctx.beginPath();
      ctx.arc(bx, bounds.y, r, 0, TAU);
      ctx.fillStyle = side < 0 ? "#16A34A" : "#15803D";
      ctx.fill();
      ctx.beginPath();
      ctx.arc(bx - r * 0.25, bounds.y - r * 0.25, r * 0.45, 0, TAU);
      ctx.fillStyle = "#86EFAC";
      ctx.fill();
    }
  }

  // Sandy shore edge around the river
  ctx.beginPath();
  ctx.moveTo(top.left - w * 0.015, top.y);
  ctx.lineTo(top.right + w * 0.015, top.y);
  ctx.lineTo(bottom.right + w * 0.035, h);
  ctx.lineTo(bottom.left - w * 0.035, h);
  ctx.closePath();
  ctx.fillStyle = "#FDE68A";
  ctx.fill();

  // Turquoise river water surface
  const waterGrad = ctx.createLinearGradient(0, top.y, 0, h);
  waterGrad.addColorStop(0, "#22D3EE");
  waterGrad.addColorStop(0.45, "#06B6D4");
  waterGrad.addColorStop(1, "#0284C7");
  ctx.beginPath();
  ctx.moveTo(top.left, top.y);
  ctx.lineTo(top.right, top.y);
  ctx.lineTo(bottom.right, h);
  ctx.lineTo(bottom.left, h);
  ctx.closePath();
  ctx.fillStyle = waterGrad;
  ctx.fill();
}

function drawRiverLanesAndRipples(stage: Stage, scroll: number, animClock: number, cameraOverlay: boolean): void {
  const { ctx, w, h } = stage;
  const top = riverBoundsAt(stage, 0);
  const bottom = riverBoundsAt(stage, 1);

  ctx.save();
  if (cameraOverlay) {
    ctx.beginPath();
    ctx.moveTo(top.left, top.y);
    ctx.lineTo(top.right, top.y);
    ctx.lineTo(bottom.right, h);
    ctx.lineTo(bottom.left, h);
    ctx.closePath();
    ctx.fillStyle = rgba("#06B6D4", 0.24);
    ctx.fill();
  }

  // Outer bank foam lines
  ctx.lineWidth = Math.max(2, w * 0.004);
  ctx.strokeStyle = rgba("#E0F2FE", cameraOverlay ? 0.7 : 0.85);
  ctx.beginPath();
  ctx.moveTo(top.left, top.y);
  ctx.lineTo(bottom.left, h);
  ctx.moveTo(top.right, top.y);
  ctx.lineTo(bottom.right, h);
  ctx.stroke();

  // 2 inner lane divider lines (splitting 3 lanes)
  ctx.setLineDash([Math.max(6, h * 0.024), Math.max(6, h * 0.022)]);
  ctx.lineWidth = Math.max(1.5, w * 0.003);
  ctx.strokeStyle = rgba("#FFFFFF", cameraOverlay ? 0.55 : 0.45);
  for (const frac of [1 / 3, 2 / 3]) {
    ctx.beginPath();
    ctx.moveTo(top.left + top.width * frac, top.y);
    ctx.lineTo(bottom.left + bottom.width * frac, h);
    ctx.stroke();
  }
  ctx.setLineDash([]);

  // Scrolling sparkling water ripples
  const rippleCount = 8;
  for (let i = 0; i < rippleCount; i += 1) {
    const z = wrap(i / rippleCount + scroll * 0.9, 1);
    const bounds = riverBoundsAt(stage, z);
    const shimmer = 0.22 + 0.16 * Math.sin(animClock * 3 + i * 1.7);
    const laneCenter = bounds.left + bounds.width * ((i % 3) * (1 / 3) + 1 / 6);
    const halfLen = bounds.width * 0.09;
    ctx.beginPath();
    ctx.moveTo(laneCenter - halfLen, bounds.y);
    ctx.lineTo(laneCenter + halfLen, bounds.y);
    ctx.lineWidth = Math.max(1.5, 1.5 + z * 2.5);
    ctx.lineCap = "round";
    ctx.strokeStyle = rgba("#E0F2FE", cameraOverlay ? shimmer * 0.8 : shimmer);
    ctx.stroke();
  }
  ctx.restore();
}

function drawObstacle(stage: Stage, obs: CrocObstacle, animClock: number): void {
  if (obs.z < 0 || obs.z > 1.06) return;
  const { ctx } = stage;
  const pt = projectRiverPoint(stage, obs.lane, obs.z);
  const w = Math.max(8, pt.laneWidth * 0.72);
  const h = Math.max(5, w * 0.34);

  ctx.save();
  ctx.globalAlpha = obs.hit ? 0.45 : 1;

  // Water foam collar
  ctx.beginPath();
  ctx.ellipse(pt.x, pt.y + h * 0.22, w * 0.58, h * 0.42, 0, 0, TAU);
  ctx.fillStyle = rgba("#E0F2FE", 0.55);
  ctx.fill();

  if (obs.kind === "log") {
    roundedRectPath(ctx, pt.x - w / 2, pt.y - h / 2, w, h, h * 0.45);
    ctx.fillStyle = "#92400E";
    ctx.fill();
    ctx.lineWidth = Math.max(1.5, pt.scale * 2.2);
    ctx.strokeStyle = "#451A03";
    ctx.stroke();

    // Wood grain stripes & end knot
    ctx.beginPath();
    ctx.moveTo(pt.x - w * 0.3, pt.y - h * 0.1);
    ctx.lineTo(pt.x + w * 0.25, pt.y - h * 0.1);
    ctx.moveTo(pt.x - w * 0.18, pt.y + h * 0.16);
    ctx.lineTo(pt.x + w * 0.32, pt.y + h * 0.16);
    ctx.lineWidth = Math.max(1, pt.scale * 1.5);
    ctx.strokeStyle = "#B45309";
    ctx.stroke();

    ctx.beginPath();
    ctx.ellipse(pt.x - w * 0.38, pt.y, Math.max(2, h * 0.22), Math.max(2, h * 0.34), 0, 0, TAU);
    ctx.fillStyle = "#D97706";
    ctx.fill();
  } else if (obs.kind === "rock") {
    ctx.beginPath();
    ctx.moveTo(pt.x - w * 0.46, pt.y + h * 0.35);
    ctx.quadraticCurveTo(pt.x - w * 0.36, pt.y - h * 0.72, pt.x - w * 0.04, pt.y - h * 0.65);
    ctx.quadraticCurveTo(pt.x + w * 0.36, pt.y - h * 0.58, pt.x + w * 0.46, pt.y + h * 0.35);
    ctx.closePath();
    ctx.fillStyle = "#64748B";
    ctx.fill();
    ctx.lineWidth = Math.max(1.5, pt.scale * 2);
    ctx.strokeStyle = "#334155";
    ctx.stroke();

    // Moss cap
    ctx.beginPath();
    ctx.ellipse(pt.x - w * 0.04, pt.y - h * 0.32, Math.max(3, w * 0.24), Math.max(2, h * 0.22), 0, 0, TAU);
    ctx.fillStyle = "#4ADE80";
    ctx.fill();
  } else {
    // Playful baby croc floating across the lane
    const bob = Math.sin(animClock * 5 + obs.lane * 2) * h * 0.12;
    const cy = pt.y + bob;
    ctx.beginPath();
    ctx.ellipse(pt.x, cy, Math.max(4, w * 0.48), Math.max(3, h * 0.46), 0, 0, TAU);
    ctx.fillStyle = "#16A34A";
    ctx.fill();
    ctx.lineWidth = Math.max(1.5, pt.scale * 2);
    ctx.strokeStyle = "#14532D";
    ctx.stroke();

    // Cheeky googly eyes peeking above water
    const eyeR = Math.max(2.5, h * 0.26);
    for (const side of [-1, 1] as const) {
      const ex = pt.x + side * w * 0.16;
      const ey = cy - h * 0.34;
      ctx.beginPath();
      ctx.arc(ex, ey, eyeR, 0, TAU);
      ctx.fillStyle = "#FEF08A";
      ctx.fill();
      ctx.strokeStyle = "#14532D";
      ctx.lineWidth = Math.max(1, pt.scale * 1.4);
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(ex, ey, Math.max(1, eyeR * 0.45), 0, TAU);
      ctx.fillStyle = "#0B1F1C";
      ctx.fill();
    }

    // Little white teeth along snout
    ctx.fillStyle = "#FFFFFF";
    for (const dx of [-0.22, -0.07, 0.08, 0.22]) {
      ctx.beginPath();
      ctx.arc(pt.x + dx * w, cy + h * 0.22, Math.max(1.2, h * 0.12), 0, TAU);
      ctx.fill();
    }
  }

  ctx.restore();
}

function drawGem(stage: Stage, gem: SwimGem, animClock: number): void {
  if (gem.collected || gem.z < 0 || gem.z > 1.05) return;
  const { ctx } = stage;
  const pt = projectRiverPoint(stage, gem.lane, gem.z);
  const r = Math.max(5, pt.laneWidth * 0.19);
  const bob = Math.sin(animClock * 5.2 + gem.z * 8 + gem.lane) * r * 0.24;
  const cy = pt.y - r * 0.7 + bob;
  const palette = GEM_PALETTE[gem.kind];

  ctx.save();
  // Water reflection shadow
  ctx.beginPath();
  ctx.ellipse(pt.x, pt.y + r * 0.15, r * 0.72, Math.max(2, r * 0.25), 0, 0, TAU);
  ctx.fillStyle = rgba(palette.outer, 0.38);
  ctx.fill();

  // Faceted diamond
  ctx.beginPath();
  ctx.moveTo(pt.x, cy - r * 1.15);
  ctx.lineTo(pt.x + r * 0.88, cy - r * 0.1);
  ctx.lineTo(pt.x, cy + r * 1.05);
  ctx.lineTo(pt.x - r * 0.88, cy - r * 0.1);
  ctx.closePath();
  ctx.fillStyle = palette.outer;
  ctx.fill();
  ctx.lineWidth = Math.max(1.5, pt.scale * 2.2);
  ctx.strokeStyle = palette.edge;
  ctx.stroke();

  // Inner bright facet
  ctx.beginPath();
  ctx.moveTo(pt.x, cy - r * 0.65);
  ctx.lineTo(pt.x + r * 0.42, cy - r * 0.1);
  ctx.lineTo(pt.x, cy + r * 0.45);
  ctx.lineTo(pt.x - r * 0.42, cy - r * 0.1);
  ctx.closePath();
  ctx.fillStyle = palette.inner;
  ctx.fill();

  // Specular sparkle star
  starPath(ctx, pt.x + r * 0.45, cy - r * 0.6, Math.max(2.5, r * 0.38), Math.max(1, r * 0.14), 4, animClock * 1.5);
  ctx.fillStyle = "#FFFFFF";
  ctx.fill();
  ctx.restore();
}

function drawSwimmerHero(stage: Stage, state: CrocSwimState, animClock: number): void {
  const { ctx, u } = stage;
  const safeLane = clamp(finiteOr(state.lanePos, 1), 0, 2);
  const safeSpeed = clamp(finiteOr(state.swimSpeed, SWIM_MIN_SPEED), SWIM_MIN_SPEED, 1);
  const safeScroll = finiteOr(state.scrollOffset, 0);
  const pt = projectRiverPoint(stage, safeLane, HERO_Z);
  const heroSize = Math.max(36, Math.min(pt.laneWidth * 0.88, u * 0.2));
  const wobble = state.stumbleSec > 0 ? Math.sin(animClock * 26) * 0.18 : (clamp(finiteOr(state.targetLane, 1), 0, 2) - safeLane) * 0.22;
  const strokePhase = stage.reduced ? 0 : safeScroll * 7.5 + animClock * (2.5 + safeSpeed * 6);

  ctx.save();

  // V-shaped water wake trailing behind the swimmer
  ctx.beginPath();
  ctx.moveTo(pt.x - heroSize * 0.35, pt.y + heroSize * 0.08);
  ctx.lineTo(pt.x - heroSize * 0.72, pt.y + heroSize * 0.62);
  ctx.moveTo(pt.x + heroSize * 0.35, pt.y + heroSize * 0.08);
  ctx.lineTo(pt.x + heroSize * 0.72, pt.y + heroSize * 0.62);
  ctx.lineWidth = Math.max(2.5, heroSize * 0.065);
  ctx.lineCap = "round";
  ctx.strokeStyle = rgba("#FFFFFF", 0.7);
  ctx.stroke();

  // Foam splash ring around hero in the water
  ctx.beginPath();
  ctx.ellipse(pt.x, pt.y + heroSize * 0.06, heroSize * 0.56, Math.max(5, heroSize * 0.18), 0, 0, TAU);
  ctx.fillStyle = rgba("#E0F2FE", 0.75);
  ctx.fill();
  ctx.lineWidth = Math.max(2, heroSize * 0.03);
  ctx.strokeStyle = "#FFFFFF";
  ctx.stroke();

  // Mini fluttering hero cape behind shoulders
  const flutter = Math.sin(animClock * 11) * heroSize * 0.06;
  ctx.beginPath();
  ctx.moveTo(pt.x - heroSize * 0.24, pt.y - heroSize * 0.24);
  ctx.lineTo(pt.x + heroSize * 0.24, pt.y - heroSize * 0.24);
  ctx.lineTo(pt.x + heroSize * 0.36 + flutter, pt.y + heroSize * 0.24);
  ctx.lineTo(pt.x - heroSize * 0.36 + flutter, pt.y + heroSize * 0.24);
  ctx.closePath();
  ctx.fillStyle = "#F43F5E";
  ctx.fill();
  ctx.lineWidth = Math.max(1.5, heroSize * 0.025);
  ctx.strokeStyle = "#9F1239";
  ctx.stroke();

  // Animated swimming arms matched to active style
  const armWidth = Math.max(4, heroSize * 0.11);
  ctx.lineCap = "round";
  for (const side of [-1, 1] as const) {
    const shoulderX = pt.x + side * heroSize * 0.28;
    const shoulderY = pt.y - heroSize * 0.16;
    let handX = shoulderX + side * heroSize * 0.28;
    let handY = shoulderY + heroSize * 0.08;

    if (state.activeStyle === "breaststroke") {
      const sweep = (Math.sin(strokePhase) + 1) / 2; // 0 = gathered forward, 1 = wide sweep
      handX = shoulderX + side * heroSize * (0.06 + sweep * 0.44);
      handY = shoulderY - heroSize * (0.28 - sweep * 0.36);
    } else if (state.activeStyle === "freestyle") {
      const sidePhase = side < 0 ? strokePhase : strokePhase + Math.PI;
      handX = shoulderX + side * heroSize * (0.22 + Math.cos(sidePhase) * 0.12);
      handY = shoulderY + Math.sin(sidePhase) * heroSize * 0.32 - heroSize * 0.06;
    } else {
      const tread = Math.sin(animClock * 4 + (side < 0 ? 0 : Math.PI));
      handX = shoulderX + side * heroSize * 0.24;
      handY = shoulderY + tread * heroSize * 0.08;
    }

    ctx.beginPath();
    ctx.moveTo(shoulderX, shoulderY);
    ctx.lineTo(handX, handY);
    ctx.lineWidth = armWidth + 3;
    ctx.strokeStyle = "#0F172A";
    ctx.stroke();
    ctx.lineWidth = armWidth;
    ctx.strokeStyle = "#38BDF8";
    ctx.stroke();

    // Splash puff at active hand
    ctx.beginPath();
    ctx.arc(handX, handY, Math.max(3, heroSize * 0.095), 0, TAU);
    ctx.fillStyle = "#FFFFFF";
    ctx.fill();
  }

  // Buddy portrait seated in the river
  const safeStage: Stage = stage.reduced ? { ...stage, clock: 0 } : stage;
  const mood: BuddyMood =
    state.chompSec > 0 || state.stumbleSec > 0
      ? "bonk"
      : state.celebrateSec > 0 || safeSpeed >= SWIM_TURBO_SPEED
        ? "happy"
        : "idle";
  drawBuddyAvatar(
    safeStage,
    { x: pt.x, feetY: pt.y + heroSize * 0.12, size: heroSize, tilt: clamp(wobble, -0.4, 0.4) },
    mood,
    false,
  );

  // Swim goggles aligned across buddy's eyes
  const goggleY = pt.y - heroSize * 0.56;
  const lensR = Math.max(3.5, heroSize * 0.105);
  ctx.beginPath();
  ctx.moveTo(pt.x - heroSize * 0.28, goggleY);
  ctx.lineTo(pt.x + heroSize * 0.28, goggleY);
  ctx.lineWidth = Math.max(2, heroSize * 0.055);
  ctx.strokeStyle = "#F59E0B";
  ctx.stroke();
  for (const side of [-1, 1] as const) {
    const lx = pt.x + side * heroSize * 0.12;
    ctx.beginPath();
    ctx.arc(lx, goggleY, lensR, 0, TAU);
    ctx.fillStyle = rgba("#38BDF8", 0.72);
    ctx.fill();
    ctx.lineWidth = Math.max(1.5, heroSize * 0.032);
    ctx.strokeStyle = "#FACC15";
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(lx - lensR * 0.3, goggleY - lensR * 0.25, Math.max(1, lensR * 0.26), 0, TAU);
    ctx.fillStyle = "#FFFFFF";
    ctx.fill();
  }

  // Turbo aura stars
  if (safeSpeed >= SWIM_TURBO_SPEED) {
    for (const side of [-1, 1] as const) {
      starPath(
        ctx,
        pt.x + side * heroSize * 0.52,
        pt.y - heroSize * 0.42 + Math.sin(animClock * 9 + side) * 4,
        Math.max(4, heroSize * 0.12),
        Math.max(2, heroSize * 0.05),
        4,
        animClock * 2,
      );
      ctx.fillStyle = "#FACC15";
      ctx.fill();
    }
  }

  // Splash-escape shield bubble
  if (state.invulnerableSec > 0) {
    const pulse = stage.reduced ? 0.65 : 0.45 + 0.3 * Math.sin(animClock * 10);
    ctx.beginPath();
    ctx.arc(pt.x, pt.y - heroSize * 0.24, Math.max(12, heroSize * 0.62), 0, TAU);
    ctx.fillStyle = rgba("#38BDF8", pulse * 0.25);
    ctx.fill();
    ctx.lineWidth = Math.max(2, heroSize * 0.045);
    ctx.strokeStyle = rgba("#FDE047", pulse);
    ctx.stroke();
  }

  ctx.restore();
}

function drawChaserCrocodile(stage: Stage, state: CrocSwimState, animClock: number): void {
  const { ctx } = stage;
  const safeGap = clamp01(finiteOr(state.crocGap, 1));
  const chomping = finiteOr(state.chompSec, 0) > 0;
  // Stay hidden far behind while swimming safely ahead; smoothly swim into view only when slowing down or bumping!
  if (safeGap >= CROC_VISIBLE_GAP && !chomping) return;

  const safeLane = clamp(finiteOr(state.crocLanePos, 1), 0, 2);
  const approachFactor = chomping ? 1 : clamp01(1 - safeGap / CROC_VISIBLE_GAP);
  const crocZ = clamp(1.06 - approachFactor * (1.06 - (HERO_Z + 0.08)), HERO_Z + 0.06, 1.06);
  const pt = projectRiverPoint(stage, safeLane, crocZ);
  const size = Math.max(24, pt.laneWidth * 0.66);
  const tailSwing = Math.sin(animClock * (safeGap < 0.35 ? 12 : 6)) * size * 0.14;
  const danger = safeGap < 0.35 || chomping;
  const jawOpen = chomping ? 1 : danger ? 0.55 + 0.35 * Math.abs(Math.sin(animClock * 10)) : 0.18;

  ctx.save();
  ctx.globalAlpha = clamp01(chomping ? 1 : approachFactor * 3.5);

  // Churning foam wake around crocodile
  ctx.beginPath();
  ctx.ellipse(pt.x, pt.y + size * 0.08, size * 0.65, Math.max(6, size * 0.26), 0, 0, TAU);
  ctx.fillStyle = rgba(danger ? "#FEF08A" : "#E0F2FE", danger ? 0.68 : 0.55);
  ctx.fill();

  // Swishing tail trailing toward bottom edge
  ctx.beginPath();
  ctx.moveTo(pt.x - size * 0.22, pt.y + size * 0.12);
  ctx.quadraticCurveTo(pt.x + tailSwing, pt.y + size * 0.52, pt.x + tailSwing * 1.4, pt.y + size * 0.72);
  ctx.quadraticCurveTo(pt.x + size * 0.18 + tailSwing * 0.4, pt.y + size * 0.48, pt.x + size * 0.22, pt.y + size * 0.12);
  ctx.closePath();
  ctx.fillStyle = "#15803D";
  ctx.fill();

  // Main emerald body & snout pointing up toward hero
  ctx.beginPath();
  ctx.ellipse(pt.x, pt.y, Math.max(8, size * 0.36), Math.max(8, size * 0.44), 0, 0, TAU);
  ctx.fillStyle = "#16A34A";
  ctx.fill();
  ctx.lineWidth = Math.max(2, size * 0.04);
  ctx.strokeStyle = "#14532D";
  ctx.stroke();

  // Snapping coral mouth & white zig-zag teeth at the front snout (top of croc)
  const snoutY = pt.y - size * 0.38;
  const mouthH = Math.max(4, size * (0.1 + jawOpen * 0.22));
  ctx.beginPath();
  ctx.ellipse(pt.x, snoutY - mouthH * 0.35, Math.max(6, size * 0.26), mouthH, 0, 0, TAU);
  ctx.fillStyle = "#FB7185";
  ctx.fill();
  ctx.lineWidth = Math.max(1.5, size * 0.035);
  ctx.strokeStyle = "#14532D";
  ctx.stroke();

  // Teeth along upper & lower jaw edge
  ctx.fillStyle = "#FFFFFF";
  for (const dx of [-0.16, -0.055, 0.055, 0.16]) {
    ctx.beginPath();
    ctx.arc(pt.x + dx * size, snoutY - mouthH * 0.1, Math.max(1.8, size * 0.052), 0, TAU);
    ctx.fill();
  }

  // Yellow scaly back ridges
  ctx.fillStyle = "#A3E635";
  for (const dy of [-0.04, 0.12, 0.28]) {
    ctx.beginPath();
    ctx.ellipse(pt.x, pt.y + dy * size, Math.max(3, size * 0.12), Math.max(2, size * 0.06), 0, 0, TAU);
    ctx.fill();
  }

  // Expressive cartoon googly eyes
  const eyeR = Math.max(4, size * 0.12);
  for (const side of [-1, 1] as const) {
    const ex = pt.x + side * size * 0.16;
    const ey = pt.y - size * 0.22;
    ctx.beginPath();
    ctx.arc(ex, ey, eyeR, 0, TAU);
    ctx.fillStyle = "#FEF08A";
    ctx.fill();
    ctx.lineWidth = Math.max(1.5, size * 0.03);
    ctx.strokeStyle = "#14532D";
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(ex, ey - eyeR * 0.2, Math.max(1.5, eyeR * 0.45), 0, TAU);
    ctx.fillStyle = "#0B1F1C";
    ctx.fill();
  }

  ctx.restore();
}

function drawOnCanvasGauges(stage: Stage, state: CrocSwimState): void {
  const { ctx, w, h, u } = stage;
  const safeSpeed = clamp(finiteOr(state.swimSpeed, SWIM_MIN_SPEED), SWIM_MIN_SPEED, 1);
  const speedFraction = clamp01((safeSpeed - SWIM_MIN_SPEED) / (1 - SWIM_MIN_SPEED));
  const isTurbo = safeSpeed >= SWIM_TURBO_SPEED;
  const pad = clamp(u * 0.025, 8, 18);

  ctx.save();
  // Position on-canvas gauges cleanly below the HTML top HUD chip row (Score / Hearts / Time)
  const topOffset = Math.max(pad + 52, h * 0.14);
  const pillW = clamp(w * 0.28, 108, 196);
  const pillH = clamp(h * 0.1, 36, 52);
  roundedRectPath(ctx, pad, topOffset, pillW, pillH, 12);
  ctx.fillStyle = rgba("#0F172A", 0.68);
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = isTurbo ? "#FACC15" : rgba("#E0F2FE", 0.55);
  ctx.stroke();

  const label =
    state.activeStyle === "freestyle"
      ? isTurbo
        ? "FREESTYLE TURBO!"
        : "FREESTYLE"
      : state.activeStyle === "breaststroke"
        ? isTurbo
          ? "BREASTSTROKE TURBO!"
          : "BREASTSTROKE"
        : "SWIM!";

  const fontSize = Math.max(9, Math.round(pillH * 0.27));
  ctx.font = `700 ${fontSize}px system-ui, sans-serif`;
  ctx.fillStyle = isTurbo ? "#FEF08A" : "#FFFFFF";
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText(label, pad + 10, topOffset + pillH * 0.34, Math.max(20, pillW - 20));

  const barX = pad + 10;
  const barY = topOffset + pillH * 0.62;
  const barW = Math.max(20, pillW - 20);
  const barH = Math.max(5, pillH * 0.2);
  roundedRectPath(ctx, barX, barY, barW, barH, barH / 2);
  ctx.fillStyle = rgba("#FFFFFF", 0.2);
  ctx.fill();

  const fillW = Math.max(barH, barW * speedFraction);
  roundedRectPath(ctx, barX, barY, fillW, barH, barH / 2);
  ctx.fillStyle = isTurbo ? "#FACC15" : safeSpeed >= SWIM_SAFE_SPEED ? "#34D399" : "#FB923C";
  ctx.fill();

  // Compact top-right 3-lane head-steering indicator (clear of the bottom prompt banner)
  const lanePillW = clamp(w * 0.18, 76, 120);
  const lanePillH = clamp(h * 0.068, 24, 34);
  const laneX = w - lanePillW - pad;
  const laneY = topOffset;
  roundedRectPath(ctx, laneX, laneY, lanePillW, lanePillH, lanePillH / 2);
  ctx.fillStyle = rgba("#0F172A", 0.62);
  ctx.fill();
  ctx.lineWidth = 1.2;
  ctx.strokeStyle = rgba("#E0F2FE", 0.45);
  ctx.stroke();

  const activeLane = clamp(Math.round(finiteOr(state.targetLane, 1)), 0, 2);
  const dotR = Math.max(3.5, lanePillH * 0.24);
  for (let lane = 0; lane < 3; lane += 1) {
    const cx = laneX + lanePillW * ((lane + 0.5) / 3);
    const cy = laneY + lanePillH / 2;
    ctx.beginPath();
    ctx.arc(cx, cy, lane === activeLane ? dotR * 1.25 : dotR * 0.85, 0, TAU);
    ctx.fillStyle = lane === activeLane ? "#38BDF8" : rgba("#E0F2FE", 0.35);
    ctx.fill();
  }

  ctx.restore();
}

function drawKidIntroBanner(stage: Stage, animClock: number): void {
  const { ctx, w, h, u } = stage;
  const cardW = clamp(w * 0.74, 144, 460);
  const isPractice = stage.pose?.source === "practice";
  const cardH = clamp(h * (isPractice ? 0.34 : 0.29), 74, 176);
  const cardX = (w - cardW) / 2;
  const cardY = clamp(h * 0.25, 34, h * 0.3);

  ctx.save();
  // Bright cartoon card with soft shadow
  roundedRectPath(ctx, cardX, cardY + 4, cardW, cardH, 18);
  ctx.fillStyle = rgba("#0F172A", 0.28);
  ctx.fill();

  roundedRectPath(ctx, cardX, cardY, cardW, cardH, 18);
  ctx.fillStyle = rgba("#FFFFFF", 0.94);
  ctx.fill();
  ctx.lineWidth = Math.max(2, u * 0.005);
  ctx.strokeStyle = "#14B8A6";
  ctx.stroke();

  // Headline for kids (<10 yrs)
  const titleSize = Math.max(10, Math.round(cardH * 0.155));
  ctx.font = `800 ${titleSize}px system-ui, sans-serif`;
  ctx.fillStyle = "#0F766E";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("MOVE YOUR ARMS TO SWIM!", w / 2, cardY + cardH * 0.19, Math.max(20, cardW - 24));

  // Three simple visual icons: Swim Arms | Move Head | Catch Gems
  const iconY = cardY + cardH * 0.52;
  const labelY = cardY + cardH * (isPractice ? 0.74 : 0.82);
  const iconR = Math.max(10, Math.min(cardW * 0.065, cardH * 0.17));
  const subSize = Math.max(8, Math.round(cardH * 0.105));
  const wave = Math.sin(animClock * 6);

  // 1. Animated swimming arms icon
  const c1 = cardX + cardW * 0.2;
  ctx.beginPath();
  ctx.arc(c1, iconY, iconR, 0, TAU);
  ctx.fillStyle = "#E0F2FE";
  ctx.fill();
  ctx.beginPath();
  ctx.arc(c1, iconY - iconR * 0.25, Math.max(2.5, iconR * 0.3), 0, TAU);
  ctx.fillStyle = "#0284C7";
  ctx.fill();
  ctx.lineWidth = Math.max(2, iconR * 0.22);
  ctx.lineCap = "round";
  ctx.strokeStyle = "#0284C7";
  ctx.beginPath();
  ctx.moveTo(c1 - iconR * 0.25, iconY + iconR * 0.15);
  ctx.lineTo(c1 - iconR * 0.68, iconY - iconR * 0.25 + wave * iconR * 0.35);
  ctx.moveTo(c1 + iconR * 0.25, iconY + iconR * 0.15);
  ctx.lineTo(c1 + iconR * 0.68, iconY - iconR * 0.25 - wave * iconR * 0.35);
  ctx.stroke();

  // 2. Head left/right arrows icon
  const c2 = cardX + cardW * 0.5;
  ctx.beginPath();
  ctx.arc(c2, iconY, iconR, 0, TAU);
  ctx.fillStyle = "#FEF3C7";
  ctx.fill();
  const leanX = wave * iconR * 0.16;
  ctx.beginPath();
  ctx.arc(c2 + leanX, iconY, Math.max(3, iconR * 0.42), 0, TAU);
  ctx.fillStyle = "#F59E0B";
  ctx.fill();
  ctx.font = `800 ${Math.max(9, Math.round(iconR * 0.72))}px system-ui, sans-serif`;
  ctx.fillStyle = "#B45309";
  ctx.fillText("←", c2 - iconR * 0.72, iconY, iconR);
  ctx.fillText("→", c2 + iconR * 0.72, iconY, iconR);

  // 3. Sparkling gem icon
  const c3 = cardX + cardW * 0.8;
  ctx.beginPath();
  ctx.arc(c3, iconY, iconR, 0, TAU);
  ctx.fillStyle = "#FCE7F3";
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(c3, iconY - iconR * 0.58);
  ctx.lineTo(c3 + iconR * 0.48, iconY);
  ctx.lineTo(c3, iconY + iconR * 0.58);
  ctx.lineTo(c3 - iconR * 0.48, iconY);
  ctx.closePath();
  ctx.fillStyle = "#38BDF8";
  ctx.fill();
  ctx.lineWidth = Math.max(1.2, iconR * 0.1);
  ctx.strokeStyle = "#0369A1";
  ctx.stroke();

  ctx.font = `700 ${subSize}px system-ui, sans-serif`;
  ctx.fillStyle = "#0F172A";
  ctx.fillText("SWIM ARMS", c1, labelY, Math.max(20, cardW * 0.3));
  ctx.fillText("TILT HEAD", c2, labelY, Math.max(20, cardW * 0.3));
  ctx.fillText("CATCH GEMS", c3, labelY, Math.max(20, cardW * 0.3));

  if (isPractice) {
    const keySize = Math.max(8, Math.round(cardH * 0.095));
    ctx.font = `700 ${keySize}px system-ui, sans-serif`;
    ctx.fillStyle = "#0369A1";
    ctx.fillText("Keys: Tap Q & E to swim · ← → to steer", w / 2, cardY + cardH * 0.9, Math.max(20, cardW - 20));
  }
  ctx.restore();
}

function drawIdleSwimCue(stage: Stage, state: CrocSwimState, animClock: number): void {
  const { ctx, w, h } = stage;
  const pulse = stage.reduced ? 1 : 0.86 + 0.14 * Math.sin(animClock * 7);
  const safeLane = clamp(finiteOr(state.lanePos, 1), 0, 2);
  const pt = projectRiverPoint(stage, safeLane, HERO_Z);
  const badgeW = clamp(w * 0.34, 118, 210);
  const badgeH = clamp(h * 0.075, 24, 38);
  const bx = clamp(pt.x - badgeW / 2, 12, Math.max(12, w - badgeW - 12));
  const by = clamp(pt.y - h * 0.28, h * 0.24, h * 0.5);

  ctx.save();
  ctx.globalAlpha = clamp01(pulse);
  roundedRectPath(ctx, bx, by, badgeW, badgeH, badgeH / 2);
  ctx.fillStyle = "#FEF08A";
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = "#EA580C";
  ctx.stroke();

  const fontSize = Math.max(9, Math.round(badgeH * 0.42));
  ctx.font = `800 ${fontSize}px system-ui, sans-serif`;
  ctx.fillStyle = "#9A3412";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const cueText = stage.pose?.source === "practice" ? "TAP Q & E — MOVE ARMS!" : "MOVE YOUR ARMS TO SWIM!";
  ctx.fillText(cueText, bx + badgeW / 2, by + badgeH / 2, Math.max(20, badgeW - 14));
  ctx.restore();
}

/** Paints the full 3-lane tropical river runner scene: backdrop or camera overlay, obstacles, gems, swimmer, crocodile, and gauges. */
export function drawCrocSwim(stage: Stage, state: CrocSwimState): void {
  const animClock = stage.reduced ? 0 : finiteOr(stage.clock, 0);
  const scroll = finiteOr(state.scrollOffset, 0);
  const decoScroll = stage.reduced ? 0 : scroll;

  if (!stage.cameraShown) {
    drawTropicalBackdrop(stage, decoScroll, animClock);
  }
  drawRiverLanesAndRipples(stage, decoScroll, animClock, stage.cameraShown);

  // Depth-sort obstacles & gems back-to-front so nearer objects overlap distant ones naturally
  const drawables: Array<{ z: number; draw: () => void }> = [];
  for (const obs of state.obstacles) {
    const z = finiteOr(obs.z, -1);
    if (z >= 0 && z <= 1.06) {
      drawables.push({ z, draw: () => drawObstacle(stage, obs, animClock) });
    }
  }
  for (const gem of state.gems) {
    const z = finiteOr(gem.z, -1);
    if (!gem.collected && z >= 0 && z <= 1.05) {
      drawables.push({ z, draw: () => drawGem(stage, gem, animClock) });
    }
  }
  drawables.sort((a, b) => a.z - b.z);
  for (const item of drawables) item.draw();

  drawSwimmerHero(stage, state, animClock);
  drawChaserCrocodile(stage, state, animClock);
  drawOnCanvasGauges(stage, state);

  const introSec = finiteOr(state.introSec, 0);
  const safeSpeed = clamp(finiteOr(state.swimSpeed, SWIM_MIN_SPEED), SWIM_MIN_SPEED, 1);
  if (!state.ended && introSec > 0) {
    drawKidIntroBanner(stage, animClock);
  } else if (!state.ended && safeSpeed < CROC_SLOW_THRESHOLD) {
    drawIdleSwimCue(stage, state, animClock);
  }
}
