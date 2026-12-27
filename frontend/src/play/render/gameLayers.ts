import type { AnyGameState, PostureCoachState } from "../engines/registry";
import { drawBuddySays, drawFamilyMural, drawLanternWalk } from "./familyMovementLayers";
import type { BoxingJabsState } from "../engines/adultBoxingJabs";
import type { ButterflyPressState } from "../engines/adultButterflyPress";
import type { PostureStretchState } from "../engines/adultPostureStretch";
import type { BalloonBoopState } from "../engines/kidsBalloonBoop";
import type { StarCatcherState } from "../engines/kidsStarCatcher";
import type { DodgeBall, DodgeBallsState } from "../engines/kidsDodgeBalls";
import type { BuddyJumpState, JumpObstacle } from "../engines/kidsBuddyJump";
import type { CastleBuilderState } from "../engines/kidsCastleBuilder";
import type { BubblePopState, PopBubble } from "../engines/kidsBubblePop";
import type { HighKneesState } from "../engines/adultHighKnees";
import type { OverheadOrb, OverheadTapState } from "../engines/adultOverheadTap";
import type { SideStepState } from "../engines/adultSideStep";
import type { SquatsState } from "../engines/adultSquats";
import { drawBuddyAvatar, shoulderTilt, type BuddyPlacement } from "./avatars";
import type { BuddyMood } from "./cartoonBuddies";
import { drawCrocSwim } from "./crocSwimLayer";
import { TAU, asHex, clamp, clamp01, finiteOr, fraction, heartPath, mixColor, regularPolygonPath, rgba, roundedRectPath, starPath, usable, wrap, type Stage } from "./drawHelpers";

type Ctx = CanvasRenderingContext2D;

/** Draws everything the current game puts on the stage: targets, lanes, balls, hurdles, bubbles, hearts. */
export function drawGameLayer(stage: Stage, state: AnyGameState): void {
  switch (state.kind) {
    case "adult_lantern_walk": return drawLanternWalk(stage, state);
    case "kids_buddy_says": return drawBuddySays(stage, state);
    case "kids_family_mural": return drawFamilyMural(stage, state);
    case "adult_squats":
      drawSquats(stage, state);
      break;
    case "adult_high_knees":
      drawHighKnees(stage, state);
      break;
    case "adult_overhead_tap":
      drawOverheadTap(stage, state);
      break;
    case "adult_side_step":
      drawSideStep(stage, state);
      break;
    case "adult_boxing_jabs":
      drawBoxingJabs(stage, state);
      break;
    case "adult_butterfly_press":
      drawButterflyPress(stage, state);
      break;
    case "adult_posture_stretch":
      drawPostureStretch(stage, state);
      break;
    case "adult_posture_squat_form":
    case "adult_posture_wall_angel":
    case "adult_posture_shoulder_press":
    case "adult_posture_neck_alignment":
    case "adult_posture_tree_balance":
    case "adult_yoga_seated_sun":
    case "adult_yoga_seated_crescent":
    case "adult_yoga_chair_flow":
    case "adult_yoga_warrior_two":
    case "adult_yoga_goddess_star":
    case "adult_yoga_basic_flow":
    case "kids_yoga_seated_buddies":
    case "kids_yoga_nature_poses":
      drawPostureCoach(stage, state);
      break;
    case "kids_dodge_balls":
      drawDodgeBalls(stage, state);
      break;
    case "kids_buddy_jump":
      drawBuddyJump(stage, state);
      break;
    case "kids_bubble_pop":
      drawBubblePop(stage, state);
      break;
    case "kids_star_catcher":
      drawStarCatcher(stage, state);
      break;
    case "kids_balloon_boop":
      drawBalloonBoop(stage, state);
      break;
    case "kids_castle_builder":
      drawCastleBuilder(stage, state);
      break;
    case "kids_croc_swim":
      drawCrocSwim(stage, state);
      break;
    default:
      assertNever(state);
  }
}

function assertNever(_state: never): void {
  // A game id nobody told the renderer about draws nothing instead of breaking the frame.
}

// ---------------------------------------------------------------------------------------------------------------------
// Shared pieces
// ---------------------------------------------------------------------------------------------------------------------

function glow(ctx: Ctx, cx: number, cy: number, radius: number, color: string, alpha: number): void {
  const r = Math.max(1, radius);
  const gradient = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
  gradient.addColorStop(0, rgba(color, alpha));
  gradient.addColorStop(1, rgba(color, 0));
  ctx.fillStyle = gradient;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, TAU);
  ctx.fill();
}

/** A stroke with a soft dark underlay, so a glowing line stays crisp over a bright room as well as a dark one. */
function crispStroke(ctx: Ctx, color: string, width: number): void {
  ctx.lineWidth = width + 3;
  ctx.strokeStyle = "rgba(15,23,42,0.35)";
  ctx.stroke();
  ctx.lineWidth = width;
  ctx.strokeStyle = color;
  ctx.stroke();
}

/** A stable pseudo-random number in `[0, 1)` for an id, so each ball or bubble keeps its own phase without any dice. */
function idPhase(id: string): number {
  let hash = 0;
  for (let index = 0; index < id.length; index += 1) hash = (hash * 31 + id.charCodeAt(index)) % 1009;
  return hash / 1009;
}

// ---------------------------------------------------------------------------------------------------------------------
// Adult games
// ---------------------------------------------------------------------------------------------------------------------

function drawSquats(stage: Stage, g: SquatsState): void {
  const { ctx, w, h, u, clock, reduced } = stage;
  const targetY = finiteOr(g.targetLineY, 0.7) * h;
  const standingY = finiteOr(g.standingLineY, 0.58) * h;
  const left = w * 0.16;
  const right = w * 0.84;
  const down = g.phase === "down";
  const color = down ? "#FBBF24" : "#10B981";
  const thick = clamp(0.021 * u, 7, 20);
  const flash = clamp01(g.popFlash) * (reduced ? 0.4 : 1);

  // Dotted line the hips have to climb back above.
  ctx.save();
  const dash = clamp(0.012 * u, 6, 14);
  ctx.setLineDash([dash, dash]);
  ctx.beginPath();
  ctx.moveTo(left, standingY);
  ctx.lineTo(right, standingY);
  ctx.lineWidth = 2;
  ctx.strokeStyle = "rgba(255,255,255,0.65)";
  ctx.stroke();
  ctx.restore();

  // The glowing target bar.
  const spread = thick * 2.6 * (1 + flash * 0.9);
  const halo = ctx.createLinearGradient(0, targetY - spread, 0, targetY + spread);
  halo.addColorStop(0, rgba(color, 0));
  halo.addColorStop(0.5, rgba(color, 0.45 + flash * 0.3));
  halo.addColorStop(1, rgba(color, 0));
  roundedRectPath(ctx, left - spread * 0.4, targetY - spread, right - left + spread * 0.8, spread * 2, spread);
  ctx.fillStyle = halo;
  ctx.fill();

  const body = ctx.createLinearGradient(left, 0, right, 0);
  body.addColorStop(0, rgba(color, 0.55));
  body.addColorStop(0.15, rgba(color, 1));
  body.addColorStop(0.85, rgba(color, 1));
  body.addColorStop(1, rgba(color, 0.55));
  roundedRectPath(ctx, left, targetY - thick / 2, right - left, thick, thick / 2);
  ctx.fillStyle = body;
  ctx.fill();
  ctx.lineWidth = thick * 0.3 + 2.5;
  ctx.strokeStyle = down ? "rgba(146,64,14,0.6)" : "rgba(6,78,59,0.65)";
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(left + thick, targetY - thick * 0.18);
  ctx.lineTo(right - thick, targetY - thick * 0.18);
  ctx.lineWidth = Math.max(1.5, thick * 0.16);
  ctx.strokeStyle = "rgba(255,255,255,0.75)";
  ctx.stroke();
  if (flash > 0) {
    roundedRectPath(ctx, left, targetY - thick / 2, right - left, thick, thick / 2);
    ctx.fillStyle = rgba("#FFFFFF", flash * 0.75);
    ctx.fill();
  }

  // Chevrons that say "dip down to the bar".
  if (!down) {
    const bob = reduced ? 0 : (Math.sin(clock * 4) + 1) * 4;
    ctx.beginPath();
    for (const fx of [0.4, 0.5, 0.6]) {
      const cx = w * fx;
      const cy = targetY - 0.055 * h + bob;
      ctx.moveTo(cx - 11, cy - 6);
      ctx.lineTo(cx, cy + 5);
      ctx.lineTo(cx + 11, cy - 6);
    }
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    crispStroke(ctx, "rgba(255,255,255,0.9)", 3);
  }

  // Where the hips are right now.
  if (g.hipY !== null && Number.isFinite(g.hipY)) {
    const hipY = g.hipY * h;
    const marker = hipY >= targetY ? "#FBBF24" : "#38BDF8";
    ctx.beginPath();
    ctx.moveTo(left, hipY);
    ctx.lineTo(right, hipY);
    ctx.lineWidth = 2;
    ctx.strokeStyle = rgba(marker, 0.5);
    ctx.stroke();
    for (const cx of [left, right]) {
      glow(ctx, cx, hipY, 0.04 * u, marker, 0.6);
      ctx.beginPath();
      ctx.arc(cx, hipY, Math.max(5, 0.014 * u), 0, TAU);
      ctx.fillStyle = marker;
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = "#FFFFFF";
      ctx.stroke();
    }
  }

  drawChargeMeter(stage, clamp01(g.chargeProgress));
}

/** The smooth side meter that fills as the hips sink toward the bar. */
function drawChargeMeter(stage: Stage, charge: number): void {
  const { ctx, w, h, u, reduced } = stage;
  const width = clamp(0.022 * u, 10, 26);
  const cx = w * 0.93;
  const top = h * 0.22;
  const bottom = h * 0.82;

  roundedRectPath(ctx, cx - width / 2, top, width, bottom - top, width / 2);
  ctx.fillStyle = "rgba(255,255,255,0.4)";
  ctx.fill();
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = "rgba(255,255,255,0.9)";
  ctx.stroke();

  const filled = (bottom - top) * charge;
  if (filled > 1) {
    const fill = ctx.createLinearGradient(0, bottom, 0, top);
    fill.addColorStop(0, "#10B981");
    fill.addColorStop(1, "#38BDF8");
    roundedRectPath(ctx, cx - width / 2, bottom - filled, width, filled, width / 2);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = "rgba(255,255,255,0.85)";
    ctx.stroke();
  }

  ctx.beginPath();
  for (const tick of [0.25, 0.5, 0.75]) {
    const ty = bottom - (bottom - top) * tick;
    ctx.moveTo(cx - width * 0.9, ty);
    ctx.lineTo(cx - width * 0.55, ty);
  }
  ctx.lineWidth = 2;
  ctx.strokeStyle = "rgba(255,255,255,0.8)";
  ctx.stroke();

  if (charge >= 0.98) {
    glow(ctx, cx, top - width, width * 1.6, "#FDE047", 0.7);
    starPath(ctx, cx, top - width, width * 0.95, width * 0.42, 5, reduced ? 0 : 0.2);
    ctx.fillStyle = "#FDE047";
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = "#D97706";
    ctx.stroke();
  }
}

function drawHighKnees(stage: Stage, g: HighKneesState): void {
  const { ctx, w, h, u, reduced } = stage;
  const y = finiteOr(g.targetLineY, 0.6) * h;
  const baseRadius = Math.max(8, finiteOr(g.rings[0]?.radius, 0.07) * u);
  const pulse = reduced ? 0 : clamp01(g.pulse);
  const lift = clamp01(g.liftProgress);
  const rings = [
    { side: "left", x: g.leftRingX, color: asHex(g.rings.find((ring) => ring.id === "ring-left")?.color ?? "", "#0EA5E9") },
    { side: "right", x: g.rightRingX, color: asHex(g.rings.find((ring) => ring.id === "ring-right")?.color ?? "", "#F472B6") },
  ] as const;

  // A faint level line joins the two rings.
  ctx.save();
  ctx.setLineDash([10, 12]);
  ctx.beginPath();
  ctx.moveTo(finiteOr(rings[0].x, 0.38) * w, y);
  ctx.lineTo(finiteOr(rings[1].x, 0.62) * w, y);
  ctx.lineWidth = 2;
  ctx.strokeStyle = "rgba(255,255,255,0.55)";
  ctx.stroke();
  ctx.restore();

  for (const ring of rings) {
    const cx = finiteOr(ring.x, 0.5) * w;
    const active = g.expectedSide === ring.side;
    if (!active) {
      const r = baseRadius * 0.92;
      ctx.beginPath();
      ctx.arc(cx, y, r, 0, TAU);
      ctx.fillStyle = rgba(ring.color, 0.12);
      ctx.fill();
      ctx.save();
      ctx.setLineDash([r * 0.28, r * 0.22]);
      ctx.beginPath();
      ctx.arc(cx, y, r, 0, TAU);
      ctx.lineWidth = Math.max(2, r * 0.1);
      ctx.strokeStyle = "rgba(255,255,255,0.7)";
      ctx.stroke();
      ctx.restore();
      continue;
    }

    const r = baseRadius * (1 + 0.1 * Math.sin(pulse * TAU));
    glow(ctx, cx, y, r * 2.4, ring.color, 0.55);
    if (!reduced) {
      ctx.beginPath();
      ctx.arc(cx, y, r * (1.1 + 0.5 * pulse), 0, TAU);
      ctx.lineWidth = Math.max(2, r * 0.08);
      ctx.strokeStyle = rgba(ring.color, (1 - pulse) * 0.55);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(cx, y, r, 0, TAU);
    ctx.fillStyle = rgba(ring.color, 0.28);
    ctx.fill();
    crispStroke(ctx, ring.color, Math.max(4, r * 0.2));
    ctx.beginPath();
    ctx.arc(cx, y, r * 0.8, 0, TAU);
    ctx.lineWidth = 2;
    ctx.strokeStyle = "rgba(255,255,255,0.9)";
    ctx.stroke();
    if (lift > 0.01) {
      ctx.beginPath();
      ctx.arc(cx, y, r * 0.6, -Math.PI / 2, -Math.PI / 2 + TAU * lift);
      ctx.lineCap = "round";
      ctx.lineWidth = Math.max(3, r * 0.14);
      ctx.strokeStyle = "#FFFFFF";
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(cx - r * 0.28, y + r * 0.14);
    ctx.lineTo(cx, y - r * 0.18);
    ctx.lineTo(cx + r * 0.28, y + r * 0.14);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.lineWidth = Math.max(3, r * 0.1);
    ctx.strokeStyle = "rgba(255,255,255,0.95)";
    ctx.stroke();
  }
}

function drawOverheadTap(stage: Stage, g: OverheadTapState): void {
  g.orbs.forEach((orb, index) => drawOrb(stage, orb, index));
}

/** A floating glass orb with a crisp inner shine and a countdown ring that shrinks as the orb runs out of time. */
function drawOrb(stage: Stage, orb: OverheadOrb, index: number): void {
  const { ctx, w, h, u, clock, reduced } = stage;
  if (!Number.isFinite(orb.x) || !Number.isFinite(orb.y) || !Number.isFinite(orb.radius)) return;
  const color = asHex(orb.color, "#38BDF8");
  const remaining = 1 - fraction(orb.ageSec, orb.maxAgeSec);
  const bob = reduced ? 0 : Math.sin(clock * 2.2 + index * 1.7) * 0.008 * h;
  const grow = reduced ? 1 : 0.6 + 0.4 * fraction(orb.ageSec, 0.25);
  const r = Math.max(4, orb.radius * u * grow);
  const cx = orb.x * w;
  const cy = orb.y * h + bob;

  glow(ctx, cx, cy, r * 2.2, color, 0.5);

  const body = ctx.createRadialGradient(cx - r * 0.3, cy - r * 0.35, r * 0.05, cx, cy, r);
  body.addColorStop(0, "rgba(255,255,255,0.85)");
  body.addColorStop(0.35, rgba(color, 0.35));
  body.addColorStop(0.8, rgba(color, 0.55));
  body.addColorStop(1, rgba(color, 0.88));
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, TAU);
  ctx.fillStyle = body;
  ctx.fill();
  ctx.lineWidth = Math.max(2, r * 0.07);
  ctx.strokeStyle = "rgba(255,255,255,0.9)";
  ctx.stroke();

  // Crisp shine.
  ctx.beginPath();
  ctx.ellipse(cx - r * 0.38, cy - r * 0.42, r * 0.26, r * 0.14, -0.7, 0, TAU);
  ctx.fillStyle = "rgba(255,255,255,0.92)";
  ctx.fill();
  ctx.beginPath();
  ctx.arc(cx + r * 0.4, cy + r * 0.42, Math.max(1.5, r * 0.07), 0, TAU);
  ctx.fillStyle = "rgba(255,255,255,0.8)";
  ctx.fill();

  // Countdown ring: a faint full track with the time that is left drawn on top.
  const ringR = r * 1.38;
  ctx.beginPath();
  ctx.arc(cx, cy, ringR, 0, TAU);
  ctx.lineWidth = Math.max(2, r * 0.1);
  ctx.strokeStyle = "rgba(255,255,255,0.35)";
  ctx.stroke();
  if (remaining > 0.005) {
    ctx.beginPath();
    ctx.arc(cx, cy, ringR, -Math.PI / 2, -Math.PI / 2 + TAU * remaining);
    ctx.lineCap = "round";
    crispStroke(ctx, remaining < 0.3 ? "#FB923C" : color, Math.max(3, r * 0.13));
  }
}

const DEFAULT_LANE_BOUNDS: ReadonlyArray<readonly [number, number]> = [
  [0, 0.36],
  [0.36, 0.64],
  [0.64, 1],
];
const DEFAULT_LANE_COLORS = ["#14B8A6", "#38BDF8", "#F59E0B"];

function drawSideStep(stage: Stage, g: SideStepState): void {
  const { ctx, w, h, u, clock, reduced } = stage;
  const top = h * 0.14;
  const gap = w * 0.006;

  for (let index = 0; index < 3; index += 1) {
    const lane = g.lanes[index];
    const bounds = DEFAULT_LANE_BOUNDS[index] as readonly [number, number];
    const from = lane && lane.width !== undefined ? lane.x - lane.width / 2 : bounds[0];
    const to = lane && lane.width !== undefined ? lane.x + lane.width / 2 : bounds[1];
    const x0 = finiteOr(from, bounds[0]) * w + gap;
    const x1 = finiteOr(to, bounds[1]) * w - gap;
    const laneW = Math.max(2, x1 - x0);
    const color = asHex(lane?.color ?? "", DEFAULT_LANE_COLORS[index] ?? "#14B8A6");
    const active = g.activeLane === index;
    const here = g.currentLane === index;
    const pulse = active && !reduced ? 0.08 * Math.sin(clock * 5) : 0;

    // A floor gate fades in from the top and glows at the bottom.
    const fill = ctx.createLinearGradient(0, top, 0, h);
    fill.addColorStop(0, rgba(color, 0));
    fill.addColorStop(1, rgba(color, active ? 0.42 + pulse : 0.14));
    roundedRectPath(ctx, x0, top, laneW, h - top + 20, 0.03 * u);
    ctx.fillStyle = fill;
    ctx.fill();

    const edge = ctx.createLinearGradient(0, top, 0, h);
    edge.addColorStop(0, rgba(active ? color : "#FFFFFF", 0));
    edge.addColorStop(1, rgba(active ? color : "#FFFFFF", active ? 0.95 : 0.55));
    ctx.beginPath();
    ctx.moveTo(x0, top);
    ctx.lineTo(x0, h);
    ctx.moveTo(x1, top);
    ctx.lineTo(x1, h);
    ctx.lineWidth = active ? 5 : 2;
    ctx.strokeStyle = edge;
    ctx.stroke();

    if (active) {
      glow(ctx, (x0 + x1) / 2, h * 0.92, laneW * 0.75, color, 0.5);
      // "Step in here" chevrons rising through the lit lane.
      const lift = reduced ? 0 : wrap(clock * 0.6, 1) * 0.07 * h;
      ctx.beginPath();
      for (let row = 0; row < 3; row += 1) {
        const cy = h * (0.5 + row * 0.1) - lift;
        const half = Math.min(laneW * 0.18, 0.04 * u);
        ctx.moveTo((x0 + x1) / 2 - half, cy + half * 0.5);
        ctx.lineTo((x0 + x1) / 2, cy - half * 0.5);
        ctx.lineTo((x0 + x1) / 2 + half, cy + half * 0.5);
      }
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      crispStroke(ctx, "rgba(255,255,255,0.9)", 4);
    }

    if (here) {
      // Where the player stands, from the lane the engine settled on, so a wobble on a line never flickers the marker.
      const pad = ctx.createRadialGradient((x0 + x1) / 2, h * 0.9, 0, (x0 + x1) / 2, h * 0.9, laneW * 0.6);
      pad.addColorStop(0, active ? "rgba(253,224,71,0.8)" : "rgba(125,211,252,0.75)");
      pad.addColorStop(1, "rgba(125,211,252,0)");
      ctx.fillStyle = pad;
      ctx.fillRect(x0, h * 0.9 - laneW * 0.6, laneW, laneW * 1.2);
      roundedRectPath(ctx, x0 + 3, top, laneW - 6, h - top + 20, 0.03 * u);
      ctx.lineWidth = 3;
      ctx.strokeStyle = active ? "rgba(253,224,71,0.95)" : "rgba(255,255,255,0.9)";
      ctx.stroke();
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Kids: dodge the bouncy balls
// ---------------------------------------------------------------------------------------------------------------------

function drawDodgeBalls(stage: Stage, g: DodgeBallsState): void {
  const { ctx, w, h } = stage;

  // The buddy rides on the player's head and shoulders.
  const size = clamp(finiteOr(g.playerRadius, 0.16) * 2.7 * h, 0.18 * h, 0.44 * h);
  const px = finiteOr(g.playerX, 0.5) * w;
  const py = finiteOr(g.playerY, 0.26) * h;
  const placement: BuddyPlacement = { x: px, feetY: py + size * 0.6, size, tilt: shoulderTilt(stage, stage.pose) };
  const shielded = g.invulnerableSec > 0;
  const mood: BuddyMood = g.invulnerableSec > 0.8 ? "bonk" : g.ended || g.celebrateSec > 0 ? "happy" : "idle";
  const haloAlpha = shielded ? clamp01(g.invulnerableSec / 0.4) * (stage.reduced ? 1 : 0.88 + 0.12 * Math.sin(stage.clock * 12)) : 0;
  const haloCenterY = placement.feetY - size * 0.5;
  const haloRadius = size * 0.62;

  if (shielded) glow(ctx, px, haloCenterY, haloRadius * 1.5, "#FDE047", 0.5 * haloAlpha);
  drawBuddyAvatar(stage, placement, mood, false);
  if (shielded) drawShieldHalo(stage, px, haloCenterY, haloRadius, haloAlpha);

  for (const ball of g.balls) {
    if (ball.warningSec > 0) drawWarningArrow(stage, ball);
    else drawBall(stage, ball);
  }

  drawHearts(stage, g.hearts, g.maxHearts);
}

/** A shimmering golden bubble of protection around the buddy while it is invulnerable. */
function drawShieldHalo(stage: Stage, cx: number, cy: number, radius: number, alpha: number): void {
  const { ctx, clock, reduced } = stage;
  ctx.save();
  ctx.globalAlpha = clamp01(alpha);
  const bubble = ctx.createRadialGradient(cx, cy, radius * 0.5, cx, cy, radius);
  bubble.addColorStop(0, "rgba(253,224,71,0)");
  bubble.addColorStop(1, "rgba(253,224,71,0.4)");
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, TAU);
  ctx.fillStyle = bubble;
  ctx.fill();
  ctx.lineWidth = Math.max(3, radius * 0.05);
  ctx.strokeStyle = "#FDE047";
  ctx.stroke();
  ctx.setLineDash([radius * 0.18, radius * 0.14]);
  ctx.lineDashOffset = reduced ? 0 : -clock * 50;
  ctx.beginPath();
  ctx.arc(cx, cy, radius * 0.93, 0, TAU);
  ctx.lineWidth = Math.max(2, radius * 0.03);
  ctx.strokeStyle = "rgba(255,255,255,0.9)";
  ctx.stroke();
  ctx.setLineDash([]);
  for (let index = 0; index < 4; index += 1) {
    const angle = (reduced ? 0.4 : clock * 1.6 + 0.4) + (index * TAU) / 4;
    const sx = cx + Math.cos(angle) * radius;
    const sy = cy + Math.sin(angle) * radius;
    starPath(ctx, sx, sy, radius * 0.1, radius * 0.03, 4);
    ctx.fillStyle = "#FFFFFF";
    ctx.fill();
  }
  ctx.restore();
}

/** An arrow at the edge the ball is about to fly in from. */
function drawWarningArrow(stage: Stage, ball: DodgeBall): void {
  const { ctx, w, h, u, clock, reduced } = stage;
  if (!Number.isFinite(ball.x) || !Number.isFinite(ball.y)) return;
  const size = clamp(0.045 * u, 14, 40);
  const nearest = [
    { edge: "left", distance: ball.x },
    { edge: "right", distance: 1 - ball.x },
    { edge: "top", distance: ball.y },
  ].reduce((best, candidate) => (candidate.distance < best.distance ? candidate : best));

  let ax: number;
  let ay: number;
  let angle: number;
  if (nearest.edge === "left") {
    ax = size * 1.3;
    ay = clamp(ball.y, 0.1, 0.9) * h;
    angle = 0;
  } else if (nearest.edge === "right") {
    ax = w - size * 1.3;
    ay = clamp(ball.y, 0.1, 0.9) * h;
    angle = Math.PI;
  } else {
    ax = clamp(ball.x, 0.08, 0.92) * w;
    ay = size * 1.3;
    angle = Math.PI / 2;
  }

  ctx.save();
  ctx.globalAlpha = reduced ? 1 : 0.8 + 0.2 * Math.sin(clock * 14);
  ctx.translate(ax, ay);
  ctx.rotate(angle);
  const bounce = reduced ? 1 : 1 + 0.1 * Math.sin(clock * 14);
  ctx.scale(bounce, bounce);
  ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.moveTo(-0.6 * size, -0.35 * size);
  ctx.lineTo(0.1 * size, -0.35 * size);
  ctx.lineTo(0.1 * size, -0.8 * size);
  ctx.lineTo(0.95 * size, 0);
  ctx.lineTo(0.1 * size, 0.8 * size);
  ctx.lineTo(0.1 * size, 0.35 * size);
  ctx.lineTo(-0.6 * size, 0.35 * size);
  ctx.closePath();
  ctx.fillStyle = "#FB923C";
  ctx.fill();
  ctx.lineWidth = Math.max(2, size * 0.14);
  ctx.strokeStyle = "#FFFFFF";
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(-0.6 * size, 0, size * 0.27, 0, TAU);
  ctx.fillStyle = asHex(ball.color, "#38BDF8");
  ctx.fill();
  ctx.lineWidth = Math.max(1.5, size * 0.08);
  ctx.strokeStyle = "#FFFFFF";
  ctx.stroke();
  ctx.restore();
}

function drawBall(stage: Stage, ball: DodgeBall): void {
  const { ctx, w, h, u, clock, reduced } = stage;
  if (!Number.isFinite(ball.x) || !Number.isFinite(ball.y) || !Number.isFinite(ball.radius)) return;
  const r = Math.max(4, ball.radius * u);
  const cx = ball.x * w;
  const cy = ball.y * h;
  if (cx < -r * 2 || cx > w + r * 2 || cy > h + r * 2) return;
  const color = asHex(ball.color, "#38BDF8");
  const direction = ball.vx < 0 ? -1 : 1;
  const spin = idPhase(ball.id) * TAU + (reduced ? 0 : clock * 3.2 * direction);
  const outline = Math.max(1.5, r * 0.07);

  ctx.save();
  if (ball.hit) ctx.globalAlpha = 0.55;
  glow(ctx, cx, cy, r * 1.6, color, 0.3);

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(spin);
  if (ball.style === "beach") {
    const stripes = [color, "#FFFFFF", mixColor(color, 0.35), "#FFFFFF", mixColor(color, -0.15), "#FFFFFF"];
    for (let index = 0; index < 6; index += 1) {
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, r, (index * Math.PI) / 3, ((index + 1) * Math.PI) / 3);
      ctx.closePath();
      ctx.fillStyle = stripes[index] ?? "#FFFFFF";
      ctx.fill();
    }
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.16, 0, TAU);
    ctx.fillStyle = "#FFFFFF";
    ctx.fill();
    ctx.lineWidth = outline * 0.8;
    ctx.strokeStyle = "rgba(15,23,42,0.4)";
    ctx.stroke();
  } else if (ball.style === "soccer") {
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, TAU);
    ctx.fillStyle = "#F8FAFC";
    ctx.fill();
    ctx.fillStyle = "#1F2937";
    regularPolygonPath(ctx, 0, 0, r * 0.36, 5);
    ctx.fill();
    for (let index = 0; index < 5; index += 1) {
      const angle = (index * TAU) / 5 - Math.PI / 2;
      ctx.beginPath();
      ctx.moveTo(Math.cos(angle) * r * 0.36, Math.sin(angle) * r * 0.36);
      ctx.lineTo(Math.cos(angle) * r * 0.66, Math.sin(angle) * r * 0.66);
      ctx.lineWidth = outline;
      ctx.strokeStyle = "#475569";
      ctx.stroke();
      regularPolygonPath(ctx, Math.cos(angle) * r * 0.86, Math.sin(angle) * r * 0.86, r * 0.2, 5, angle + Math.PI / 2);
      ctx.fillStyle = "#1F2937";
      ctx.fill();
    }
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, TAU);
    ctx.lineWidth = outline;
    ctx.strokeStyle = "rgba(15,23,42,0.55)";
    ctx.stroke();
  } else {
    const shine = ctx.createRadialGradient(-r * 0.3, -r * 0.35, r * 0.1, 0, 0, r);
    shine.addColorStop(0, mixColor(color, 0.55));
    shine.addColorStop(1, mixColor(color, -0.12));
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, TAU);
    ctx.fillStyle = shine;
    ctx.fill();
    ctx.lineWidth = outline;
    ctx.strokeStyle = "#B45309";
    ctx.stroke();
    starPath(ctx, 0, 0, r * 0.74, r * 0.33, 5);
    ctx.fillStyle = "#FFFBEB";
    ctx.fill();
    ctx.lineWidth = Math.max(1.2, outline * 0.8);
    ctx.lineJoin = "round";
    ctx.strokeStyle = "#D97706";
    ctx.stroke();
  }
  ctx.restore();

  // A glossy highlight that does not spin with the ball.
  ctx.beginPath();
  ctx.ellipse(cx - r * 0.35, cy - r * 0.42, r * 0.24, r * 0.12, -0.7, 0, TAU);
  ctx.fillStyle = "rgba(255,255,255,0.6)";
  ctx.fill();
  ctx.restore();
}

/** Friendly heart badges across the top: full hearts for what is left, soft empty ones for what was lost. */
function drawHearts(stage: Stage, hearts: number, maxHearts: number): void {
  const { ctx, w, h, u } = stage;
  const count = clamp(Math.floor(finiteOr(maxHearts, 0)), 0, 10);
  if (count === 0) return;
  const left = clamp(Math.floor(finiteOr(hearts, 0)), 0, count);
  const badge = clamp(0.03 * u, 9, 24);
  const spacing = badge * 2.4;
  const startX = w / 2 - ((count - 1) * spacing) / 2;
  const cy = Math.max(badge * 1.6, 0.07 * h);

  for (let index = 0; index < count; index += 1) {
    const cx = startX + index * spacing;
    ctx.beginPath();
    ctx.arc(cx, cy, badge, 0, TAU);
    ctx.fillStyle = "rgba(255,255,255,0.8)";
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = "rgba(255,255,255,0.95)";
    ctx.stroke();
    heartPath(ctx, cx, cy + badge * 0.05, badge * 1.25);
    if (index < left) {
      ctx.fillStyle = "#F43F5E";
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = "#BE123C";
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(cx - badge * 0.3, cy - badge * 0.32, badge * 0.16, badge * 0.09, -0.6, 0, TAU);
      ctx.fillStyle = "rgba(255,255,255,0.85)";
      ctx.fill();
    } else {
      ctx.fillStyle = "rgba(148,163,184,0.3)";
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = "rgba(100,116,139,0.55)";
      ctx.stroke();
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Kids: buddy jump hurdles
// ---------------------------------------------------------------------------------------------------------------------

function drawBuddyJump(stage: Stage, g: BuddyJumpState): void {
  const { ctx, w, h, u, clock, reduced } = stage;
  const groundY = finiteOr(g.groundY, 0.78) * h;
  const scroll = finiteOr(g.scrollOffset, 0);

  drawMeadowGround(stage, groundY, scroll);
  for (const obstacle of g.obstacles) drawObstacle(stage, obstacle, groundY);

  g.goldStars.forEach((star, index) => {
    if (star.collected || !Number.isFinite(star.x) || !Number.isFinite(star.y)) return;
    const radius = Math.max(6, 0.034 * u);
    const bob = reduced ? 0 : Math.sin(clock * 3 + index * 1.3) * 0.01 * h;
    const squeeze = reduced ? 1 : Math.max(0.25, Math.abs(Math.cos(clock * 3 + index)));
    const cx = star.x * w;
    const cy = star.y * h + bob;
    glow(ctx, cx, cy, radius * 2.4, "#FDE047", 0.55);
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(squeeze, 1);
    starPath(ctx, 0, 0, radius, radius * 0.48, 5);
    const gradient = ctx.createRadialGradient(-radius * 0.2, -radius * 0.25, radius * 0.1, 0, 0, radius);
    gradient.addColorStop(0, "#FEF9C3");
    gradient.addColorStop(1, "#FBBF24");
    ctx.fillStyle = gradient;
    ctx.fill();
    ctx.lineJoin = "round";
    ctx.lineWidth = Math.max(2, radius * 0.14);
    ctx.strokeStyle = "#D97706";
    ctx.stroke();
    ctx.restore();
  });

  // The chosen buddy runs along the ground and leaps with the jump height.
  const size = Math.min(0.27 * h, 0.4 * w);
  const airborne = g.jumpHeight > 0.012;
  const mood: BuddyMood = g.stumbleSec > 0 ? "bonk" : airborne ? "jump" : g.celebrateSec > 0 ? "happy" : "idle";
  const buddyX = finiteOr(g.buddyX, 0.24) * w;
  const feetY = finiteOr(g.buddyY, g.groundY) * h;
  const runBob = !reduced && !airborne && g.stumbleSec <= 0 ? Math.abs(Math.sin(clock * 11)) * 0.012 * h : 0;

  const lift = clamp01(g.jumpHeight / 0.45);
  const shadowRadius = Math.max(2, size * 0.34 * (1 - 0.55 * lift));
  ctx.beginPath();
  ctx.ellipse(buddyX, groundY + 0.014 * h, shadowRadius, shadowRadius * 0.28, 0, 0, TAU);
  ctx.fillStyle = `rgba(15,23,42,${(0.24 * (1 - 0.7 * lift)).toFixed(3)})`;
  ctx.fill();

  drawBuddyAvatar(stage, { x: buddyX, feetY: feetY - runBob, size, tilt: clamp(0.1 + finiteOr(g.buddyVy, 0) * 0.12, -0.3, 0.35) }, mood, false);
}

/** The scrolling meadow track the buddy runs along. It scrolls exactly as fast as the hurdles do. */
function drawMeadowGround(stage: Stage, groundY: number, scroll: number): void {
  const { ctx, w, h, cameraShown } = stage;
  const bandHeight = Math.max(8, h - groundY);
  ctx.save();
  ctx.globalAlpha = cameraShown ? 0.55 : 1;

  const grass = ctx.createLinearGradient(0, groundY, 0, h);
  grass.addColorStop(0, "#4ADE80");
  grass.addColorStop(0.2, "#22C55E");
  grass.addColorStop(0.2, "#FDE68A");
  grass.addColorStop(1, "#F5C26B");
  ctx.fillStyle = grass;
  ctx.fillRect(0, groundY, w, bandHeight);

  // Tufts and path dashes slide left at the same speed as the hurdles.
  const period = Math.max(24, w * 0.07);
  const shift = wrap(scroll * w, period);
  ctx.beginPath();
  for (let x = -shift; x < w + period; x += period) {
    ctx.moveTo(x, groundY + 1);
    ctx.lineTo(x + period * 0.18, groundY - bandHeight * 0.12);
    ctx.lineTo(x + period * 0.36, groundY + 1);
  }
  ctx.fillStyle = "#16A34A";
  ctx.fill();

  const dashPeriod = Math.max(40, w * 0.11);
  const dashShift = wrap(scroll * w, dashPeriod);
  ctx.beginPath();
  const dashY = groundY + bandHeight * 0.55;
  for (let x = -dashShift; x < w + dashPeriod; x += dashPeriod) {
    ctx.moveTo(x, dashY);
    ctx.lineTo(x + dashPeriod * 0.4, dashY);
  }
  ctx.lineCap = "round";
  ctx.lineWidth = Math.max(3, bandHeight * 0.07);
  ctx.strokeStyle = "rgba(255,255,255,0.75)";
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(0, groundY);
  ctx.lineTo(w, groundY);
  ctx.lineWidth = 3;
  ctx.strokeStyle = "#15803D";
  ctx.stroke();
  ctx.restore();
}

function drawObstacle(stage: Stage, obstacle: JumpObstacle, groundY: number): void {
  const { ctx, w, h } = stage;
  if (!Number.isFinite(obstacle.x) || obstacle.x < -0.2 || obstacle.x > 1.25) return;
  const width = Math.max(8, finiteOr(obstacle.width, 0.08) * w);
  const height = Math.max(4, finiteOr(obstacle.height, 0.05) * h);
  const cx = obstacle.x * w;
  const left = cx - width / 2;
  const line = Math.max(2, Math.min(width, height) * 0.08);

  ctx.save();
  if (obstacle.hit || obstacle.cleared) ctx.globalAlpha = 0.7;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";

  if (obstacle.kind === "log") {
    const bark = ctx.createLinearGradient(0, groundY - height, 0, groundY);
    bark.addColorStop(0, "#D6A55C");
    bark.addColorStop(0.55, "#A16207");
    bark.addColorStop(1, "#78350F");
    roundedRectPath(ctx, left, groundY - height, width, height, height * 0.45);
    ctx.fillStyle = bark;
    ctx.fill();
    ctx.lineWidth = line;
    ctx.strokeStyle = "#5B2A0A";
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(left + width * 0.3, groundY - height * 0.62);
    ctx.lineTo(left + width * 0.62, groundY - height * 0.62);
    ctx.moveTo(left + width * 0.4, groundY - height * 0.32);
    ctx.lineTo(left + width * 0.8, groundY - height * 0.32);
    ctx.lineWidth = line * 0.8;
    ctx.strokeStyle = "rgba(91,42,10,0.55)";
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(left + height * 0.22, groundY - height / 2, height * 0.2, height * 0.42, 0, 0, TAU);
    ctx.fillStyle = "#E7C089";
    ctx.fill();
    ctx.lineWidth = line * 0.8;
    ctx.strokeStyle = "#5B2A0A";
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(left + height * 0.22, groundY - height / 2, height * 0.09, height * 0.2, 0, 0, TAU);
    ctx.strokeStyle = "rgba(120,53,15,0.7)";
    ctx.stroke();
  } else if (obstacle.kind === "puddle") {
    const ry = Math.max(4, height * 0.7);
    ctx.beginPath();
    ctx.ellipse(cx, groundY + ry * 0.2, width / 2, ry, 0, 0, TAU);
    ctx.fillStyle = "#38BDF8";
    ctx.fill();
    ctx.lineWidth = line;
    ctx.strokeStyle = "#0284C7";
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(cx - width * 0.08, groundY, width * 0.3, ry * 0.5, 0, 0, TAU);
    ctx.fillStyle = "#BAE6FD";
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(cx + width * 0.18, groundY + ry * 0.1, width * 0.12, ry * 0.28, 0, 0, TAU);
    ctx.lineWidth = Math.max(1.5, line * 0.7);
    ctx.strokeStyle = "rgba(255,255,255,0.85)";
    ctx.stroke();
  } else {
    // A bouncy fence: two candy-striped posts joined by springy rails.
    const post = Math.max(5, width * 0.24);
    for (const px of [left, left + width - post]) {
      roundedRectPath(ctx, px, groundY - height, post, height, post * 0.4);
      ctx.fillStyle = "#F97316";
      ctx.fill();
      ctx.lineWidth = line;
      ctx.strokeStyle = "#9A3412";
      ctx.stroke();
      ctx.beginPath();
      for (let band = 1; band < 4; band += 1) {
        const by = groundY - (height * band) / 4;
        ctx.moveTo(px + 1, by);
        ctx.lineTo(px + post - 1, by - post * 0.25);
      }
      ctx.lineWidth = Math.max(1.5, line);
      ctx.strokeStyle = "rgba(255,255,255,0.85)";
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(px + post / 2, groundY - height, post * 0.5, 0, TAU);
      ctx.fillStyle = "#FFFFFF";
      ctx.fill();
      ctx.lineWidth = line * 0.8;
      ctx.strokeStyle = "#9A3412";
      ctx.stroke();
    }
    for (const rail of [0.82, 0.42]) {
      roundedRectPath(ctx, left + post * 0.6, groundY - height * rail - height * 0.07, width - post * 1.2, height * 0.14, height * 0.07);
      ctx.fillStyle = "#FB923C";
      ctx.fill();
      ctx.lineWidth = line * 0.9;
      ctx.strokeStyle = "#9A3412";
      ctx.stroke();
    }
  }
  ctx.restore();
}

// ---------------------------------------------------------------------------------------------------------------------
// Kids: bubble pop
// ---------------------------------------------------------------------------------------------------------------------

const ZONE_SPLIT = 0.6;

function drawBubblePop(stage: Stage, g: BubblePopState): void {
  const { ctx, w, h, u } = stage;
  const split = h * ZONE_SPLIT;

  // Two soft washes tell the zones apart: a sky-blue top and a mint-and-coral floor.
  const sky = ctx.createLinearGradient(0, 0, 0, split);
  sky.addColorStop(0, "rgba(56,189,248,0.2)");
  sky.addColorStop(1, "rgba(56,189,248,0)");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, split);
  const floor = ctx.createLinearGradient(0, split, 0, h);
  floor.addColorStop(0, "rgba(251,113,133,0)");
  floor.addColorStop(1, "rgba(52,211,153,0.28)");
  ctx.fillStyle = floor;
  ctx.fillRect(0, split, w, h - split);

  ctx.save();
  const dash = clamp(0.014 * u, 8, 18);
  ctx.setLineDash([dash, dash * 0.8]);
  ctx.beginPath();
  ctx.moveTo(w * 0.03, split);
  ctx.lineTo(w * 0.97, split);
  ctx.lineWidth = 3;
  ctx.lineCap = "round";
  ctx.strokeStyle = "rgba(255,255,255,0.8)";
  ctx.stroke();
  ctx.restore();

  drawZoneBadge(stage, "SKY ZONE · HANDS", "hand", w * 0.03, split - clamp(0.045 * u, 20, 40) - 6, "#0EA5E9");
  drawZoneBadge(stage, "FLOOR ZONE · FEET", "foot", w * 0.03, split + 6, "#10B981");

  g.bubbles.forEach((bubble, index) => drawBubble(stage, bubble, index));
}

function drawZoneBadge(stage: Stage, label: string, zone: "hand" | "foot", x: number, y: number, color: string): void {
  const { ctx, u } = stage;
  const height = clamp(0.045 * u, 20, 40);
  const fontSize = clamp(height * 0.4, 9, 16);
  const width = height * 1.2 + label.length * fontSize * 0.62;
  ctx.save();
  roundedRectPath(ctx, x, y, width, height, height / 2);
  ctx.fillStyle = "rgba(255,255,255,0.72)";
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = rgba(color, 0.85);
  ctx.stroke();
  drawGlyph(ctx, zone, x + height * 0.6, y + height / 2, height * 0.28, "#FFFFFF", mixColor(color, -0.3));
  ctx.font = `700 ${fontSize.toFixed(1)}px system-ui, -apple-system, "Segoe UI", sans-serif`;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillStyle = mixColor(color, -0.45);
  ctx.fillText(label, x + height * 1.1, y + height / 2 + 0.5, Math.max(1, width - height * 1.2));
  ctx.restore();
}

/** Hand and shoe glyphs, drawn as crisp vector shapes (outline first, then fill) in a box about `unit * 2` wide. */
function drawGlyph(ctx: Ctx, zone: "hand" | "foot", cx: number, cy: number, unit: number, fill: string, ink: string): void {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(unit, unit);
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  const shapes: Array<() => void> =
    zone === "hand"
      ? [
          () => roundedRectPath(ctx, -0.62, -0.1, 1.24, 1.05, 0.38),
          () => roundedRectPath(ctx, -0.6, -0.78, 0.26, 0.9, 0.13),
          () => roundedRectPath(ctx, -0.29, -1.02, 0.26, 1.15, 0.13),
          () => roundedRectPath(ctx, 0.02, -0.98, 0.26, 1.1, 0.13),
          () => roundedRectPath(ctx, 0.33, -0.7, 0.26, 0.85, 0.13),
          () => {
            ctx.beginPath();
            ctx.ellipse(-0.72, 0.42, 0.2, 0.42, -0.9, 0, TAU);
          },
        ]
      : [
          () => {
            ctx.beginPath();
            ctx.moveTo(-0.95, 0.4);
            ctx.lineTo(-0.95, -0.55);
            ctx.quadraticCurveTo(-0.95, -0.8, -0.7, -0.8);
            ctx.lineTo(-0.2, -0.8);
            ctx.quadraticCurveTo(-0.1, -0.2, 0.5, -0.05);
            ctx.quadraticCurveTo(1.05, 0.05, 1.05, 0.4);
            ctx.closePath();
          },
          () => roundedRectPath(ctx, -1.05, 0.3, 2.2, 0.38, 0.19),
        ];
  ctx.strokeStyle = ink;
  ctx.lineWidth = 0.34;
  for (const shape of shapes) {
    shape();
    ctx.stroke();
  }
  ctx.fillStyle = fill;
  for (const shape of shapes) {
    shape();
    ctx.fill();
  }
  if (zone === "foot") {
    ctx.beginPath();
    ctx.moveTo(-0.45, -0.55);
    ctx.lineTo(-0.1, -0.35);
    ctx.moveTo(-0.45, -0.25);
    ctx.lineTo(0.05, -0.02);
    ctx.lineWidth = 0.12;
    ctx.strokeStyle = ink;
    ctx.stroke();
  }
  ctx.restore();
}

/** An iridescent soap bubble with a specular highlight and a hand (sky) or shoe (floor) icon inside. */
function drawBubble(stage: Stage, bubble: PopBubble, index: number): void {
  const { ctx, w, h, u, clock, reduced } = stage;
  if (!Number.isFinite(bubble.x) || !Number.isFinite(bubble.y) || !Number.isFinite(bubble.radius)) return;
  const color = asHex(bubble.color, bubble.zone === "hand" ? "#38BDF8" : "#34D399");
  const fadeOut = bubble.maxAgeSec > 0 ? clamp01(bubble.maxAgeSec - bubble.ageSec) : 1;
  const popIn = reduced ? 1 : clamp(0.55 + (0.45 * finiteOr(bubble.ageSec, 0)) / 0.3, 0.55, 1);
  const wobble = reduced ? 0 : 0.03 * Math.sin(clock * 3 + idPhase(bubble.id) * TAU + index);
  const r = Math.max(5, bubble.radius * u * popIn);
  const cx = bubble.x * w;
  const cy = bubble.y * h;
  if (fadeOut <= 0) return;

  ctx.save();
  ctx.globalAlpha = fadeOut;
  ctx.translate(cx, cy);
  ctx.scale(1 + wobble, 1 - wobble);

  glow(ctx, 0, 0, r * 1.55, color, 0.28);
  const film = ctx.createRadialGradient(-r * 0.2, -r * 0.2, r * 0.1, 0, 0, r);
  film.addColorStop(0, "rgba(255,255,255,0.18)");
  film.addColorStop(0.7, rgba(color, 0.16));
  film.addColorStop(0.93, rgba(color, 0.45));
  film.addColorStop(1, "rgba(255,255,255,0.8)");
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, TAU);
  ctx.fillStyle = film;
  ctx.fill();

  // Rainbow sheen: three tinted arcs around the rim.
  const sheen: ReadonlyArray<readonly [string, number, number]> = [
    ["#F472B6", Math.PI * 0.85, Math.PI * 1.45],
    ["#FDE047", -Math.PI * 0.45, Math.PI * 0.05],
    ["#38BDF8", Math.PI * 0.1, Math.PI * 0.6],
  ];
  ctx.lineWidth = Math.max(2, r * 0.09);
  ctx.lineCap = "round";
  for (const [tint, from, to] of sheen) {
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.92, from, to);
    ctx.strokeStyle = rgba(tint, 0.7);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, TAU);
  ctx.lineWidth = Math.max(1.5, r * 0.05);
  ctx.strokeStyle = rgba(color, 0.9);
  ctx.stroke();

  drawGlyph(ctx, bubble.zone === "hand" ? "hand" : "foot", 0, r * 0.04, r * 0.4, "#FFFFFF", mixColor(color, -0.35));

  ctx.beginPath();
  ctx.ellipse(-r * 0.4, -r * 0.45, r * 0.26, r * 0.13, -0.7, 0, TAU);
  ctx.fillStyle = "rgba(255,255,255,0.92)";
  ctx.fill();
  ctx.beginPath();
  ctx.arc(r * 0.4, r * 0.4, Math.max(1.5, r * 0.07), 0, TAU);
  ctx.fillStyle = "rgba(255,255,255,0.85)";
  ctx.fill();
  ctx.restore();
}

// ---------------------------------------------------------------------------------------------------------------------
// Seated games (3 Adult + 2 Kids)
// ---------------------------------------------------------------------------------------------------------------------

/** Seated Boxing Jabs: glowing target pad with radial countdown ring and L/R punch cue. */
function drawBoxingJabs(stage: Stage, g: BoxingJabsState): void {
  const { ctx, w, h, u, clock, reduced } = stage;
  const pad = g.pad;
  const cx = clamp01(finiteOr(pad.x, 0.3)) * w;
  const cy = clamp01(finiteOr(pad.y, 0.45)) * h;
  const pulse = reduced ? 1 : 1 + 0.06 * Math.sin(clock * 6);
  const r = Math.max(16, clamp(finiteOr(pad.radius, 0.082), 0.03, 0.2) * u * pulse);
  const color = asHex(pad.color, "#38BDF8");
  const remain = clamp01(1 - fraction(pad.ageSec, pad.maxAgeSec));

  ctx.save();
  glow(ctx, cx, cy, r * 1.9, color, 0.45);

  const grad = ctx.createRadialGradient(cx - r * 0.25, cy - r * 0.25, r * 0.1, cx, cy, r);
  grad.addColorStop(0, "rgba(255,255,255,0.92)");
  grad.addColorStop(0.55, rgba(color, 0.72));
  grad.addColorStop(1, rgba(mixColor(color, -0.35), 0.92));
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, TAU);
  ctx.fillStyle = grad;
  ctx.fill();

  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.62, 0, TAU);
  ctx.lineWidth = Math.max(2, r * 0.08);
  ctx.strokeStyle = "rgba(255,255,255,0.85)";
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(cx, cy, r * 1.14, -Math.PI / 2, -Math.PI / 2 + remain * TAU);
  ctx.lineWidth = Math.max(3, r * 0.12);
  ctx.lineCap = "round";
  ctx.strokeStyle = "#FFFFFF";
  ctx.stroke();

  ctx.fillStyle = "#FFFFFF";
  ctx.font = `800 ${Math.round(clamp(r * 0.52, 13, 32))}px "Plus Jakarta Sans", Inter, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(pad.side === "left" ? "L" : "R", cx, cy + 1);
  ctx.restore();
}

/** Desk Chest Openers: expanding emerald ring while opening wide, glowing crystal in center while pressing together. */
function drawButterflyPress(stage: Stage, g: ButterflyPressState): void {
  const { ctx, w, h, u, clock, reduced } = stage;
  const cx = w * 0.5;
  const cy = clamp01(finiteOr(g.centerY, 0.46)) * h;
  const prog = clamp01(finiteOr(g.progress, 0));
  const pulse = reduced ? 1 : 1 + 0.05 * Math.sin(clock * 5);

  ctx.save();
  if (g.phase === "open") {
    const targetHalfW = w * 0.24;
    for (const dir of [-1, 1]) {
      const gx = cx + dir * targetHalfW;
      glow(ctx, gx, cy, u * 0.11, "#10B981", 0.38);
      ctx.beginPath();
      ctx.arc(gx, cy, Math.max(12, u * 0.055 * pulse), 0, TAU);
      ctx.fillStyle = "rgba(16,185,129,0.22)";
      ctx.fill();
      ctx.lineWidth = Math.max(3, u * 0.006);
      ctx.strokeStyle = "#10B981";
      ctx.stroke();
    }
    // Connecting span meter
    ctx.beginPath();
    ctx.moveTo(cx - targetHalfW * prog, cy);
    ctx.lineTo(cx + targetHalfW * prog, cy);
    ctx.lineWidth = Math.max(4, u * 0.008);
    ctx.lineCap = "round";
    ctx.strokeStyle = "rgba(56,189,248,0.85)";
    ctx.stroke();
  } else {
    const r = Math.max(18, u * 0.08 * pulse);
    glow(ctx, cx, cy, r * 2.1, "#FBBF24", 0.52);
    regularPolygonPath(ctx, cx, cy, r, 6, reduced ? 0 : clock * 0.7);
    ctx.fillStyle = "rgba(254,240,138,0.68)";
    ctx.fill();
    ctx.lineWidth = Math.max(3, r * 0.12);
    ctx.strokeStyle = "#F59E0B";
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(cx, cy, r * 1.18, -Math.PI / 2, -Math.PI / 2 + prog * TAU);
    ctx.lineWidth = Math.max(3, r * 0.1);
    ctx.lineCap = "round";
    ctx.strokeStyle = "#10B981";
    ctx.stroke();
  }
  ctx.restore();
}

/** Seated Side-Reach Stretch: glowing sunrise stretch zone with smooth hold-to-complete ring. */
function drawPostureStretch(stage: Stage, g: PostureStretchState): void {
  const { ctx, w, h, u, clock, reduced } = stage;
  const cx = clamp01(finiteOr(g.arcX, 0.22)) * w;
  const cy = clamp01(finiteOr(g.arcY, 0.26)) * h;
  const r = Math.max(20, clamp(finiteOr(g.arcRadius, 0.125), 0.05, 0.22) * u * 0.78);
  const prog = clamp01(finiteOr(g.holdProgress, 0));
  const pulse = reduced ? 1 : 1 + 0.04 * Math.sin(clock * 4);

  ctx.save();
  glow(ctx, cx, cy, r * 2.1, "#F59E0B", 0.35 + prog * 0.35);
  ctx.beginPath();
  ctx.arc(cx, cy, r * pulse, 0, TAU);
  ctx.fillStyle = `rgba(251,191,36,${(0.2 + prog * 0.35).toFixed(2)})`;
  ctx.fill();
  ctx.lineWidth = Math.max(2.5, r * 0.08);
  ctx.strokeStyle = "rgba(255,255,255,0.88)";
  ctx.stroke();

  if (prog > 0) {
    ctx.beginPath();
    ctx.arc(cx, cy, r * 1.14, -Math.PI / 2, -Math.PI / 2 + prog * TAU);
    ctx.lineWidth = Math.max(4, r * 0.14);
    ctx.lineCap = "round";
    ctx.strokeStyle = "#10B981";
    ctx.stroke();
  }

  starPath(ctx, cx, cy, r * 0.42, r * 0.2, 5, reduced ? 0 : clock * 0.8);
  ctx.fillStyle = "#FEF08A";
  ctx.fill();
  ctx.restore();
}

/** Sky Star Catcher: sparkling falling golden stars and silly purple storm clouds. */
function drawStarCatcher(stage: Stage, g: StarCatcherState): void {
  const { ctx, w, h, u, reduced } = stage;
  ctx.save();
  for (const item of g.items) {
    const cx = clamp01(finiteOr(item.x, 0.5)) * w;
    const cy = finiteOr(item.y, 0.3) * h;
    const r = Math.max(12, clamp(finiteOr(item.radius, 0.06), 0.02, 0.16) * u);
    const spin = reduced ? 0 : finiteOr(item.wobble, 0) * 0.25;

    if (item.kind === "star") {
      glow(ctx, cx, cy, r * 2.1, "#FACC15", 0.55);
      starPath(ctx, cx, cy, r * 1.12, r * 0.5, 5, spin);
      ctx.fillStyle = "#FACC15";
      ctx.fill();
      ctx.lineWidth = Math.max(2, r * 0.12);
      ctx.lineJoin = "round";
      ctx.strokeStyle = "#FFFFFF";
      ctx.stroke();
    } else {
      glow(ctx, cx, cy, r * 1.7, "#8B5CF6", 0.35);
      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.72, 0, TAU);
      ctx.arc(cx - r * 0.58, cy + r * 0.15, r * 0.52, 0, TAU);
      ctx.arc(cx + r * 0.58, cy + r * 0.15, r * 0.52, 0, TAU);
      ctx.fillStyle = "#7C3AED";
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = "#DDD6FE";
      ctx.stroke();
      // Cute sleepy eyes on silly cloud
      ctx.fillStyle = "#FFFFFF";
      ctx.beginPath();
      ctx.arc(cx - r * 0.24, cy, Math.max(2, r * 0.12), 0, TAU);
      ctx.arc(cx + r * 0.24, cy, Math.max(2, r * 0.12), 0, TAU);
      ctx.fill();
    }
  }
  ctx.restore();
}

/** Head-Boop Balloons: cartoon buddy mirrors head tilt & bobs floating balloons sky-high. */
function drawBalloonBoop(stage: Stage, g: BalloonBoopState): void {
  const { ctx, w, h, u, clock, reduced } = stage;
  const hx = clamp01(finiteOr(g.headX, 0.5)) * w;
  const hy = clamp01(finiteOr(g.headY, 0.45)) * h;
  const size = clamp(h * 0.4, 90, 260);
  const placement: BuddyPlacement = {
    x: hx,
    feetY: clamp(hy + size * 0.82, h * 0.58, h * 1.06),
    size,
    tilt: shoulderTilt(stage, stage.pose),
  };
  const mood: BuddyMood = g.celebrateSec > 0 ? "happy" : "idle";
  drawBuddyAvatar(stage, placement, mood, false);

  ctx.save();
  for (const balloon of g.balloons) {
    const cx = clamp01(finiteOr(balloon.x, 0.5)) * w;
    const cy = clamp01(finiteOr(balloon.y, 0.25)) * h;
    const r = Math.max(16, clamp(finiteOr(balloon.radius, 0.072), 0.03, 0.18) * u);
    const color = asHex(balloon.color, "#FB7185");
    const sway = reduced ? 0 : Math.sin(clock * 4 + cx * 0.02) * r * 0.12;

    // String
    ctx.beginPath();
    ctx.moveTo(cx, cy + r * 1.15);
    ctx.quadraticCurveTo(cx + sway, cy + r * 1.65, cx - sway * 0.6, cy + r * 2.15);
    ctx.lineWidth = Math.max(1.5, r * 0.06);
    ctx.strokeStyle = "rgba(255,255,255,0.85)";
    ctx.stroke();

    glow(ctx, cx, cy, r * 1.8, color, 0.35);
    const bodyGrad = ctx.createRadialGradient(cx - r * 0.3, cy - r * 0.3, r * 0.1, cx, cy, r * 1.2);
    bodyGrad.addColorStop(0, "#FFFFFF");
    bodyGrad.addColorStop(0.28, color);
    bodyGrad.addColorStop(1, mixColor(color, -0.3));
    ctx.beginPath();
    ctx.ellipse(cx, cy, r * 0.92, r * 1.1, 0, 0, TAU);
    ctx.fillStyle = bodyGrad;
    ctx.fill();
    ctx.lineWidth = Math.max(2, r * 0.07);
    ctx.strokeStyle = "rgba(255,255,255,0.85)";
    ctx.stroke();

    // Specular shine
    ctx.beginPath();
    ctx.ellipse(cx - r * 0.34, cy - r * 0.42, r * 0.2, r * 0.1, -0.6, 0, TAU);
    ctx.fillStyle = "rgba(255,255,255,0.92)";
    ctx.fill();
  }
  ctx.restore();
}

// ---------------------------------------------------------------------------------------------------------------------
// Posture Accuracy & Form Coach Overlay (Joint Angle Wedges + Levelness/Plumb Guides + Hold Ring)
// ---------------------------------------------------------------------------------------------------------------------

function drawPostureCoach(stage: Stage, g: PostureCoachState): void {
  const { ctx, w, h, u, pose, cameraShown } = stage;
  const okColor = "#10B981";
  const warnColor = "#F59E0B";
  const isKidsAvatar = !cameraShown && g.kind.startsWith("kids_");

  ctx.save();

  // In Kids cartoon-avatar view, skip floating body-wireframe angle arcs & plumb lines so the meadow stays crisp.
  if (!isKidsAvatar) {
    // 1. Plumb vertical alignment line (through shoulders/hips)
    if (g.showPlumbLine && pose) {
      const anchor = usable(pose.shoulderCenter) ?? usable(pose.hipCenter);
      if (anchor) {
        const px = clamp01(anchor.x) * w;
        const headCheck = g.checks.find((c) => c.id === "head_center" || c.id === "torso");
        const aligned = headCheck ? headCheck.ok : g.formValid;
        ctx.save();
        ctx.beginPath();
        ctx.setLineDash([7, 7]);
        ctx.moveTo(px, h * 0.08);
        ctx.lineTo(px, h * 0.88);
        ctx.lineWidth = Math.max(2, u * 0.0035);
        ctx.strokeStyle = rgba(aligned ? okColor : warnColor, 0.55);
        ctx.stroke();
        ctx.restore();
      }
    }

    // 2. Shoulder levelness horizontal reference
    if (g.showShoulderLevel && pose) {
      const ls = usable(pose.leftShoulder);
      const rs = usable(pose.rightShoulder);
      if (ls && rs) {
        const midY = ((ls.y + rs.y) / 2) * h;
        const check = g.checks.find((c) => c.id === "shoulders");
        const ok = check ? check.ok : g.formValid;
        ctx.save();
        ctx.beginPath();
        ctx.setLineDash([6, 6]);
        ctx.moveTo(Math.min(ls.x, rs.x) * w - u * 0.05, midY);
        ctx.lineTo(Math.max(ls.x, rs.x) * w + u * 0.05, midY);
        ctx.lineWidth = Math.max(2, u * 0.0038);
        ctx.strokeStyle = rgba(ok ? okColor : warnColor, 0.72);
        ctx.stroke();
        ctx.restore();
      }
    }

    // 3. Hip levelness horizontal reference (Squat Form, Balance, & standing Yoga)
    if (g.showHipLevel && pose) {
      const lh = usable(pose.leftHip);
      const rh = usable(pose.rightHip);
      if (lh && rh && lh.y <= 0.98 && rh.y <= 0.98) {
        const midY = ((lh.y + rh.y) / 2) * h;
        const check = g.checks.find((c) => c.id === "hips");
        const ok = check ? check.ok : g.formValid;
        ctx.save();
        ctx.beginPath();
        ctx.setLineDash([6, 6]);
        ctx.moveTo(Math.min(lh.x, rh.x) * w - u * 0.06, midY);
        ctx.lineTo(Math.max(lh.x, rh.x) * w + u * 0.06, midY);
        ctx.lineWidth = Math.max(2, u * 0.0038);
        ctx.strokeStyle = rgba(ok ? okColor : warnColor, 0.72);
        ctx.stroke();
        ctx.restore();
      }
    }

    // 4. Joint angle wedges & live degree badges
    const arcR = clamp(u * 0.05, 18, 42);
    for (const angle of g.angleVisuals) {
      const vx = clamp01(finiteOr(angle.vertex.x, 0.5)) * w;
      const vy = clamp01(finiteOr(angle.vertex.y, 0.5)) * h;
      const a1 = Math.atan2(finiteOr(angle.from.y, 0.5) * h - vy, finiteOr(angle.from.x, 0.5) * w - vx);
      const a2 = Math.atan2(finiteOr(angle.to.y, 0.5) * h - vy, finiteOr(angle.to.x, 0.5) * w - vx);
      let diff = a2 - a1;
      while (diff > Math.PI) diff -= TAU;
      while (diff < -Math.PI) diff += TAU;
      const tint = angle.inRange ? okColor : warnColor;

      ctx.save();
      ctx.beginPath();
      ctx.moveTo(vx, vy);
      ctx.arc(vx, vy, arcR, a1, a1 + diff, diff < 0);
      ctx.closePath();
      ctx.fillStyle = rgba(tint, 0.28);
      ctx.fill();
      ctx.lineWidth = 2.2;
      ctx.strokeStyle = tint;
      ctx.stroke();

      // Degree pill badge near vertex
      const midAngle = a1 + diff / 2;
      const lx = clamp(vx + Math.cos(midAngle) * (arcR + 18), 28, w - 28);
      const ly = clamp(vy + Math.sin(midAngle) * (arcR + 18), 20, h - 20);
      const pillW = 46;
      const pillH = 22;
      roundedRectPath(ctx, lx - pillW / 2, ly - pillH / 2, pillW, pillH, 11);
      ctx.fillStyle = "rgba(11,31,28,0.82)";
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = tint;
      ctx.stroke();
      ctx.fillStyle = "#FFFFFF";
      ctx.font = '800 12px "Plus Jakarta Sans", Inter, sans-serif';
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(`${angle.angleDeg}°`, lx, ly + 0.5);
      ctx.restore();
    }
  }

  // 5. Active Yoga Pose / Flow Step Pill (shown cleanly below top HUD bar)
  if (g.poseLabel) {
    const label = g.poseStep
      ? `Pose ${g.poseStep.current} of ${g.poseStep.total} · ${g.poseLabel}`
      : g.poseLabel;
    const fontSize = Math.round(clamp(u * 0.021, 11, 16));
    const pillH = Math.round(fontSize * 2.1);
    const pillW = Math.min(w * 0.62, Math.max(120, label.length * fontSize * 0.6 + 28));
    const px = w * 0.5 - pillW / 2;
    const py = h * 0.14;
    const borderTint = g.formValid ? "#7C3AED" : warnColor;

    ctx.save();
    roundedRectPath(ctx, px, py, pillW, pillH, pillH / 2);
    ctx.fillStyle = "rgba(255,255,255,0.86)";
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = rgba(borderTint, 0.85);
    ctx.stroke();
    ctx.fillStyle = "#0B1F1C";
    ctx.font = `800 ${fontSize}px "Plus Jakarta Sans", Inter, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(label, px + pillW / 2, py + pillH / 2 + 0.5, Math.max(1, pillW - 18));
    ctx.restore();
  }

  // 6. Calm hold progress ring for all isometric posture & yoga holds
  if (typeof g.holdProgress === "number") {
    const progress = clamp01(finiteOr(g.holdProgress, 0));
    const cx = w * 0.87;
    const cy = h * 0.3;
    const r = clamp(u * 0.055, 22, 42);
    const ringColor = g.formValid ? okColor : warnColor;
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, TAU);
    ctx.fillStyle = "rgba(255,255,255,0.78)";
    ctx.fill();
    ctx.lineWidth = Math.max(4, r * 0.16);
    ctx.strokeStyle = "rgba(15,23,42,0.12)";
    ctx.stroke();

    if (progress > 0) {
      ctx.beginPath();
      ctx.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + progress * TAU);
      ctx.lineWidth = Math.max(4, r * 0.18);
      ctx.lineCap = "round";
      ctx.strokeStyle = ringColor;
      ctx.stroke();
    }
    ctx.fillStyle = "#0B1F1C";
    ctx.font = `800 ${Math.round(clamp(r * 0.45, 11, 18))}px "Plus Jakarta Sans", Inter, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(`${Math.round(progress * 100)}%`, cx, cy + 1);
    ctx.restore();
  }

  ctx.restore();
}

// ---------------------------------------------------------------------------------------------------------------------
// Kids: Sky Castle Builder (5-level catch & stack adventure)
// ---------------------------------------------------------------------------------------------------------------------

function drawCastleBuilder(stage: Stage, g: CastleBuilderState): void {
  const { ctx, w, h, u, clock, reduced } = stage;

  // 1. Growing Sky Castle anchored on the meadow right-center
  const baseW = clamp(w * 0.24, 90, 220);
  const baseX = w * 0.84 - baseW / 2;
  const groundY = h * 0.92;
  const levelProgress = g.goalBlocks > 0 ? clamp01(g.blocksInLevel / g.goalBlocks) : 0;
  const towerH = clamp(h * (0.16 + g.level * 0.075 + levelProgress * 0.08), 52, h * 0.64);
  const towerTop = groundY - towerH;

  ctx.save();
  // Main stone/royal tower body
  const towerGrad = ctx.createLinearGradient(baseX, towerTop, baseX + baseW, groundY);
  if (g.level >= 5) {
    towerGrad.addColorStop(0, "#FDE047");
    towerGrad.addColorStop(0.5, "#C4B5FD");
    towerGrad.addColorStop(1, "#7DD3FC");
  } else {
    towerGrad.addColorStop(0, "#F8FAFC");
    towerGrad.addColorStop(1, "#CBD5E1");
  }
  roundedRectPath(ctx, baseX, towerTop, baseW, towerH, 8);
  ctx.fillStyle = towerGrad;
  ctx.fill();
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = "rgba(15,23,42,0.22)";
  ctx.stroke();

  // Battlements on top of main tower
  const merlonCount = 4;
  const merlonW = baseW / (merlonCount * 1.8);
  for (let i = 0; i < merlonCount; i += 1) {
    const mx = baseX + i * (baseW - merlonW) / Math.max(1, merlonCount - 1);
    roundedRectPath(ctx, mx, towerTop - merlonW * 0.7, merlonW, merlonW * 0.85, 3);
    ctx.fillStyle = g.level >= 5 ? "#FACC15" : "#E2E8F0";
    ctx.fill();
    ctx.stroke();
  }

  // Arched wooden door
  const doorW = baseW * 0.32;
  const doorH = Math.min(towerH * 0.42, baseW * 0.42);
  ctx.beginPath();
  ctx.moveTo(baseX + baseW / 2 - doorW / 2, groundY);
  ctx.lineTo(baseX + baseW / 2 - doorW / 2, groundY - doorH * 0.6);
  ctx.arc(baseX + baseW / 2, groundY - doorH * 0.6, doorW / 2, Math.PI, 0);
  ctx.lineTo(baseX + baseW / 2 + doorW / 2, groundY);
  ctx.closePath();
  ctx.fillStyle = "#B45309";
  ctx.fill();

  // Level 2+: side turret with fluttering pennant flag
  if (g.level >= 2) {
    const turW = baseW * 0.34;
    const turH = towerH * 0.78;
    const tx = baseX - turW * 0.72;
    const ty = groundY - turH;
    roundedRectPath(ctx, tx, ty, turW, turH, 6);
    ctx.fillStyle = g.level >= 4 ? "#DDD6FE" : "#E2E8F0";
    ctx.fill();
    ctx.stroke();
    // Pointed spire roof
    ctx.beginPath();
    ctx.moveTo(tx - 4, ty);
    ctx.lineTo(tx + turW / 2, ty - turW * 0.9);
    ctx.lineTo(tx + turW + 4, ty);
    ctx.closePath();
    ctx.fillStyle = g.level >= 5 ? "#EC4899" : "#6366F1";
    ctx.fill();
    // Pennant flag
    const wave = reduced ? 0 : Math.sin(clock * 6) * 4;
    ctx.beginPath();
    ctx.moveTo(tx + turW / 2, ty - turW * 0.9);
    ctx.lineTo(tx + turW / 2, ty - turW * 1.45);
    ctx.lineTo(tx + turW / 2 + 16, ty - turW * 1.25 + wave);
    ctx.lineTo(tx + turW / 2, ty - turW * 1.05);
    ctx.fillStyle = "#FACC15";
    ctx.fill();
  }

  // Level 4+: golden crown star finial atop the main tower
  if (g.level >= 4) {
    starPath(ctx, baseX + baseW / 2, towerTop - merlonW * 1.5, merlonW * 0.9, merlonW * 0.42, 5, reduced ? 0 : clock);
    ctx.fillStyle = "#FACC15";
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = "#FFFFFF";
    ctx.stroke();
  }
  ctx.restore();

  // 2. Cartoon buddy mirroring player's head/shoulders
  const size = clamp(h * 0.36, 90, 230);
  const px = clamp01(finiteOr(g.playerX, 0.5)) * w;
  const py = clamp01(finiteOr(g.playerY, 0.3)) * h;
  const placement: BuddyPlacement = {
    x: px,
    feetY: clamp(py + size * 0.95, h * 0.62, h * 0.98),
    size,
    tilt: shoulderTilt(stage, stage.pose),
  };
  const shielded = g.invulnerableSec > 0;
  const mood: BuddyMood = g.bonkSec > 0 ? "bonk" : g.celebrateSec > 0 || g.levelUpBannerSec > 0 ? "happy" : "idle";
  drawBuddyAvatar(stage, placement, mood, true);
  if (shielded) {
    drawShieldHalo(stage, px, placement.feetY - size * 0.5, size * 0.58, clamp01(g.invulnerableSec / 0.4));
  }

  // 3. Falling blocks, golden crowns, storm clouds & rain squalls
  ctx.save();
  for (const item of g.items) {
    const cx = clamp01(finiteOr(item.x, 0.5)) * w;
    const cy = finiteOr(item.y, 0.2) * h;
    const r = Math.max(14, clamp(finiteOr(item.radius, 0.064), 0.025, 0.16) * u);
    const color = asHex(item.color, "#F59E0B");

    if (item.kind === "block") {
      glow(ctx, cx, cy, r * 1.8, color, 0.4);
      roundedRectPath(ctx, cx - r * 0.95, cy - r * 0.72, r * 1.9, r * 1.44, r * 0.22);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.lineWidth = Math.max(2, r * 0.1);
      ctx.strokeStyle = "#FFFFFF";
      ctx.stroke();
      // Brick seam highlight
      ctx.beginPath();
      ctx.moveTo(cx - r * 0.7, cy);
      ctx.lineTo(cx + r * 0.7, cy);
      ctx.moveTo(cx, cy - r * 0.6);
      ctx.lineTo(cx, cy);
      ctx.lineWidth = Math.max(1.5, r * 0.07);
      ctx.strokeStyle = "rgba(255,255,255,0.65)";
      ctx.stroke();
    } else if (item.kind === "crown") {
      glow(ctx, cx, cy, r * 2.1, "#FACC15", 0.6);
      ctx.beginPath();
      ctx.moveTo(cx - r * 0.9, cy + r * 0.55);
      ctx.lineTo(cx - r * 0.95, cy - r * 0.45);
      ctx.lineTo(cx - r * 0.35, cy + r * 0.05);
      ctx.lineTo(cx, cy - r * 0.75);
      ctx.lineTo(cx + r * 0.35, cy + r * 0.05);
      ctx.lineTo(cx + r * 0.95, cy - r * 0.45);
      ctx.lineTo(cx + r * 0.9, cy + r * 0.55);
      ctx.closePath();
      ctx.fillStyle = "#FACC15";
      ctx.fill();
      ctx.lineWidth = Math.max(2, r * 0.1);
      ctx.lineJoin = "round";
      ctx.strokeStyle = "#FFFFFF";
      ctx.stroke();
    } else {
      // Storm cloud or horizontal rain squall
      const isSquall = item.kind === "squall";
      glow(ctx, cx, cy, r * 1.8, isSquall ? "#4F46E5" : "#7C3AED", 0.4);
      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.72, 0, TAU);
      ctx.arc(cx - r * 0.58, cy + r * 0.15, r * 0.52, 0, TAU);
      ctx.arc(cx + r * 0.58, cy + r * 0.15, r * 0.52, 0, TAU);
      ctx.fillStyle = isSquall ? "#4338CA" : "#7C3AED";
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = "#DDD6FE";
      ctx.stroke();
      // Rain streaks under squalls
      if (isSquall) {
        ctx.beginPath();
        for (const dx of [-0.45, 0, 0.45]) {
          ctx.moveTo(cx + dx * r, cy + r * 0.75);
          ctx.lineTo(cx + dx * r - r * 0.18, cy + r * 1.25);
        }
        ctx.lineWidth = 2.5;
        ctx.strokeStyle = "#93C5FD";
        ctx.stroke();
      }
      ctx.fillStyle = "#FFFFFF";
      ctx.beginPath();
      ctx.arc(cx - r * 0.24, cy, Math.max(2, r * 0.12), 0, TAU);
      ctx.arc(cx + r * 0.24, cy, Math.max(2, r * 0.12), 0, TAU);
      ctx.fill();
    }
  }
  ctx.restore();

  // 4. Level progress pill below HUD
  const levelPill = `Level ${g.level} · ${g.levelName} · ${g.blocksInLevel}/${g.goalBlocks}`;
  const fontSize = Math.round(clamp(u * 0.02, 11, 15));
  const pillH = Math.round(fontSize * 2.1);
  const pillW = Math.min(w * 0.64, Math.max(150, levelPill.length * fontSize * 0.58 + 26));
  const lx = w * 0.5 - pillW / 2;
  const ly = h * 0.14;
  ctx.save();
  roundedRectPath(ctx, lx, ly, pillW, pillH, pillH / 2);
  ctx.fillStyle = "rgba(255,255,255,0.88)";
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = "rgba(99,102,241,0.85)";
  ctx.stroke();
  ctx.fillStyle = "#0B1F1C";
  ctx.font = `800 ${fontSize}px "Plus Jakarta Sans", Inter, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(levelPill, lx + pillW / 2, ly + pillH / 2 + 0.5, Math.max(1, pillW - 18));
  ctx.restore();

  // 5. Golden Level-Up Celebration Banner
  if (g.levelUpBannerSec > 0 && g.levelUpText) {
    const bFont = Math.round(clamp(u * 0.032, 16, 26));
    const bh = Math.round(bFont * 2.1);
    const bw = Math.min(w * 0.78, Math.max(220, g.levelUpText.length * bFont * 0.62 + 40));
    const bx = w * 0.5 - bw / 2;
    const by = h * 0.36;
    ctx.save();
    ctx.globalAlpha = clamp01(g.levelUpBannerSec / 0.4);
    roundedRectPath(ctx, bx, by, bw, bh, bh / 2);
    ctx.fillStyle = "rgba(254,240,138,0.96)";
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = "#F59E0B";
    ctx.stroke();
    ctx.fillStyle = "#78350F";
    ctx.font = `900 ${bFont}px "Plus Jakarta Sans", Inter, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(g.levelUpText, bx + bw / 2, by + bh / 2 + 1, Math.max(1, bw - 24));
    ctx.restore();
  }
}
