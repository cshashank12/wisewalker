import type { AnyGameState } from "../engines/registry";
import type { SafetyStatus } from "../engines/safetyGuard";
import type { BodyPose, BuddyId, Landmark2D, LandmarkKey, RenderableParticle } from "../types";
import { drawBodyAvatar, drawBuddyAvatar, placementFromPose } from "./avatars";
import type { BuddyMood } from "./cartoonBuddies";
import { TAU, clamp, finiteOr, fraction, rgba, starPath, usable, wrap, type Stage } from "./drawHelpers";
import { drawGameLayer } from "./gameLayers";

type Ctx = CanvasRenderingContext2D;

export interface PlayFrameArgs {
  width: number;
  height: number;
  video: HTMLVideoElement | null;
  viewMode: "camera" | "avatar";
  pose: BodyPose | null;
  gameState: AnyGameState;
  buddy: BuddyId;
  timeSec: number;
  reducedMotion: boolean;
  /** Optional live proximity/surroundings warning drawn as subtle safe-zone edge rails. */
  safetyWarning?: SafetyStatus;
}

/**
 * Paints one complete frame of the play stage, back to front:
 * camera feed (mirrored, cover-scaled) or sunlit backdrop, privacy avatar, the game's own visuals, the glowing AR pose
 * overlay, then particles. It reads state and never changes it, and it never rolls dice, so a frame is a pure function of
 * its arguments. With `reducedMotion` nothing moves with the clock.
 */
export function renderPlayFrame(ctx: Ctx, args: PlayFrameArgs): void {
  const { width, height, gameState, pose } = args;
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return;

  const reduced = args.reducedMotion === true;
  const stage: Stage = {
    ctx,
    w: width,
    h: height,
    u: Math.sqrt(width * height),
    clock: reduced ? 0 : finiteOr(args.timeSec, 0),
    reduced,
    cameraShown: false,
    buddy: args.buddy,
    pose,
  };

  ctx.save();
  try {
    ctx.globalAlpha = 1;
    stage.cameraShown = args.viewMode === "camera" && drawCameraFeed(stage, args.video);
    if (!stage.cameraShown) {
      drawBackdrop(stage, gameState);
      drawPrivacyAvatar(stage, gameState);
    }
    drawGameLayer(stage, gameState);
    if (pose) drawPoseOverlay(stage, pose, gameState);
    drawParticles(stage, gameState.particles);
    if (args.safetyWarning && args.safetyWarning !== "safe") {
      drawSafetyRails(stage, args.safetyWarning);
    }
  } finally {
    ctx.restore();
  }
}

/** Pulsing amber/rose boundary rails showing which direction to step back into the safe play zone. */
function drawSafetyRails(stage: Stage, warning: Exclude<SafetyStatus, "safe">): void {
  const { ctx, w, h, u, clock, reduced } = stage;
  const pulse = reduced ? 0.72 : 0.55 + 0.3 * Math.sin(clock * 7);
  const railW = clamp(u * 0.045, 16, 44);
  ctx.save();
  if (warning === "too_close") {
    const color = "#EF4444";
    const thick = clamp(u * 0.016, 6, 16);
    ctx.strokeStyle = rgba(color, pulse);
    ctx.lineWidth = thick;
    ctx.strokeRect(thick / 2, thick / 2, Math.max(1, w - thick), Math.max(1, h - thick));
  } else if (warning === "near_left_edge") {
    const grad = ctx.createLinearGradient(0, 0, railW, 0);
    grad.addColorStop(0, rgba("#F59E0B", pulse));
    grad.addColorStop(1, rgba("#F59E0B", 0));
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, railW, h);
  } else if (warning === "near_right_edge") {
    const grad = ctx.createLinearGradient(w, 0, w - railW, 0);
    grad.addColorStop(0, rgba("#F59E0B", pulse));
    grad.addColorStop(1, rgba("#F59E0B", 0));
    ctx.fillStyle = grad;
    ctx.fillRect(w - railW, 0, railW, h);
  }
  ctx.restore();
}

// ---------------------------------------------------------------------------------------------------------------------
// Camera feed
// ---------------------------------------------------------------------------------------------------------------------

let cachedVignette: { ctx: Ctx; w: number; h: number; grad: CanvasGradient } | null = null;

/** Paints the mirrored, cover-scaled camera plus a soft vignette. Returns `false` when there is nothing to show yet. */
function drawCameraFeed(stage: Stage, video: HTMLVideoElement | null): boolean {
  const { ctx, w, h } = stage;
  if (!video || !(video.videoWidth > 0) || !(video.videoHeight > 0)) return false;

  const scale = Math.max(w / video.videoWidth, h / video.videoHeight);
  const drawW = video.videoWidth * scale;
  const drawH = video.videoHeight * scale;
  let drawn = false;
  ctx.save();
  try {
    ctx.translate(w, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(video, (w - drawW) / 2, (h - drawH) / 2, drawW, drawH);
    drawn = true;
  } catch {
    // A video that is not decodable yet is treated as "not ready": the backdrop takes over for this frame.
  } finally {
    ctx.restore();
  }
  if (!drawn) return false;

  if (!cachedVignette || cachedVignette.ctx !== ctx || cachedVignette.w !== w || cachedVignette.h !== h) {
    const grad = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.3, w / 2, h / 2, Math.hypot(w, h) / 2);
    grad.addColorStop(0, "rgba(15,23,42,0)");
    grad.addColorStop(1, "rgba(15,23,42,0.34)");
    cachedVignette = { ctx, w, h, grad };
  }
  ctx.fillStyle = cachedVignette.grad;
  ctx.fillRect(0, 0, w, h);
  return true;
}

// ---------------------------------------------------------------------------------------------------------------------
// Backdrops
// ---------------------------------------------------------------------------------------------------------------------

function isKidsGame(state: AnyGameState): boolean {
  return state.kind.startsWith("kids_");
}

function drawBackdrop(stage: Stage, state: AnyGameState): void {
  if (state.kind === "kids_croc_swim") return;
  if (isKidsGame(state)) drawMeadowBackdrop(stage, state.kind === "kids_buddy_jump" ? finiteOr(state.scrollOffset, 0) : 0);
  else drawStudioBackdrop(stage);
}

function softOrb(ctx: Ctx, cx: number, cy: number, radius: number, color: string, alpha: number): void {
  const r = Math.max(1, radius);
  const gradient = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
  gradient.addColorStop(0, rgba(color, alpha));
  gradient.addColorStop(1, rgba(color, 0));
  ctx.fillStyle = gradient;
  ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
}

/** Luminous Day Glass for the adult games: a sunlit emerald, sky and gold studio with soft glass light. */
function drawStudioBackdrop(stage: Stage): void {
  const { ctx, w, h, u, clock } = stage;
  const wash = ctx.createLinearGradient(0, 0, w, h);
  wash.addColorStop(0, "#DCFCE7");
  wash.addColorStop(0.52, "#E0F2FE");
  wash.addColorStop(1, "#FEF3C7");
  ctx.fillStyle = wash;
  ctx.fillRect(0, 0, w, h);

  const drift = (phase: number, amount: number) => Math.sin(clock * 0.35 + phase) * amount * w;
  softOrb(ctx, w * 0.16 + drift(0, 0.03), h * 0.22, u * 0.48, "#10B981", 0.3);
  softOrb(ctx, w * 0.84 + drift(2, 0.03), h * 0.3, u * 0.5, "#38BDF8", 0.32);
  softOrb(ctx, w * 0.55 + drift(4, 0.03), h * 0.98, u * 0.55, "#FBBF24", 0.32);

  // Two diagonal streaks of glass light.
  for (const [offset, width, alpha] of [
    [0.18, 0.1, 0.22],
    [0.62, 0.05, 0.16],
  ] as const) {
    const streak = ctx.createLinearGradient(w * offset, 0, w * (offset + width), 0);
    streak.addColorStop(0, "rgba(255,255,255,0)");
    streak.addColorStop(0.5, `rgba(255,255,255,${alpha})`);
    streak.addColorStop(1, "rgba(255,255,255,0)");
    ctx.beginPath();
    ctx.moveTo(w * (offset + 0.12), 0);
    ctx.lineTo(w * (offset + 0.12 + width), 0);
    ctx.lineTo(w * (offset + width), h);
    ctx.lineTo(w * offset, h);
    ctx.closePath();
    ctx.fillStyle = streak;
    ctx.fill();
  }

  // A pale floor to stand on.
  const floor = ctx.createLinearGradient(0, h * 0.8, 0, h);
  floor.addColorStop(0, "rgba(255,255,255,0)");
  floor.addColorStop(1, "rgba(255,255,255,0.6)");
  ctx.fillStyle = floor;
  ctx.fillRect(0, h * 0.8, w, h * 0.2);
  ctx.beginPath();
  ctx.moveTo(0, h * 0.86);
  ctx.lineTo(w, h * 0.86);
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = "rgba(255,255,255,0.7)";
  ctx.stroke();
}

const CLOUDS: ReadonlyArray<{ x: number; y: number; scale: number; speed: number }> = [
  { x: 0.12, y: 0.12, scale: 1, speed: 0.01 },
  { x: 0.46, y: 0.22, scale: 0.75, speed: 0.007 },
  { x: 0.7, y: 0.09, scale: 0.9, speed: 0.012 },
  { x: 0.93, y: 0.27, scale: 0.6, speed: 0.006 },
];

function drawCloud(ctx: Ctx, cx: number, cy: number, r: number): void {
  const puffs: ReadonlyArray<readonly [number, number, number]> = [
    [0, 0, 1],
    [-0.95, 0.25, 0.72],
    [0.95, 0.2, 0.76],
    [-0.42, -0.45, 0.66],
    [0.46, -0.4, 0.6],
  ];
  ctx.beginPath();
  for (const [dx, dy, scale] of puffs) {
    ctx.moveTo(cx + dx * r + r * scale, cy + dy * r);
    ctx.arc(cx + dx * r, cy + dy * r, r * scale, 0, TAU);
  }
  ctx.fillStyle = "rgba(255,255,255,0.94)";
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(cx, cy + r * 0.62, r * 1.55, r * 0.26, 0, 0, TAU);
  ctx.fillStyle = "rgba(186,230,253,0.55)";
  ctx.fill();
}

interface HillLayer {
  base: number;
  amplitude: number;
  frequency: number;
  phase: number;
  parallax: number;
  top: string;
  bottom: string;
}

const HILLS: readonly HillLayer[] = [
  { base: 0.62, amplitude: 0.035, frequency: 1.3, phase: 0.1, parallax: 0.08, top: "#A7F3D0", bottom: "#6EE7B7" },
  { base: 0.7, amplitude: 0.04, frequency: 1.8, phase: 0.55, parallax: 0.18, top: "#6EE7B7", bottom: "#34D399" },
  { base: 0.8, amplitude: 0.03, frequency: 2.4, phase: 0.2, parallax: 0.35, top: "#4ADE80", bottom: "#22C55E" },
];

/** A bright sunny sky, a glowing sun, fluffy drifting clouds and rolling green hills for the kids' games. */
function drawMeadowBackdrop(stage: Stage, scroll: number): void {
  const { ctx, w, h, u, clock } = stage;
  const sky = ctx.createLinearGradient(0, 0, 0, h * 0.75);
  sky.addColorStop(0, "#7DD3FC");
  sky.addColorStop(1, "#E0F7FF");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h);

  const sunX = w * 0.86;
  const sunY = h * 0.17;
  const sunR = u * 0.06;
  softOrb(ctx, sunX, sunY, sunR * 4.2, "#FDE047", 0.55);
  ctx.beginPath();
  for (let ray = 0; ray < 12; ray += 1) {
    const angle = clock * 0.15 + (ray * TAU) / 12;
    ctx.moveTo(sunX + Math.cos(angle) * sunR * 1.35, sunY + Math.sin(angle) * sunR * 1.35);
    ctx.lineTo(sunX + Math.cos(angle) * sunR * 1.75, sunY + Math.sin(angle) * sunR * 1.75);
  }
  ctx.lineCap = "round";
  ctx.lineWidth = Math.max(2, sunR * 0.18);
  ctx.strokeStyle = "rgba(253,224,71,0.75)";
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(sunX, sunY, sunR, 0, TAU);
  ctx.fillStyle = "#FEF08A";
  ctx.fill();
  ctx.lineWidth = Math.max(2, sunR * 0.12);
  ctx.strokeStyle = "#FDE047";
  ctx.stroke();

  const margin = w * 0.2;
  for (const cloud of CLOUDS) {
    const x = wrap(cloud.x * w + clock * cloud.speed * w - scroll * 0.03 * w + margin, w + margin * 2) - margin;
    drawCloud(ctx, x, cloud.y * h, u * 0.05 * cloud.scale);
  }

  for (const hill of HILLS) {
    const fill = ctx.createLinearGradient(0, h * (hill.base - hill.amplitude), 0, h);
    fill.addColorStop(0, hill.top);
    fill.addColorStop(1, hill.bottom);
    const steps = 28;
    ctx.beginPath();
    ctx.moveTo(0, h);
    for (let step = 0; step <= steps; step += 1) {
      const fx = step / steps;
      const along = (fx + hill.phase - scroll * hill.parallax) * hill.frequency * TAU;
      const y = h * (hill.base + hill.amplitude * Math.sin(along) + hill.amplitude * 0.4 * Math.sin(along * 2.3 + 1));
      ctx.lineTo(w * fx, y);
    }
    ctx.lineTo(w, h);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Privacy avatar
// ---------------------------------------------------------------------------------------------------------------------

/** Privacy view: the player's pose mirrored onto a body avatar (adult games) or onto the chosen buddy (kids' games). */
function drawPrivacyAvatar(stage: Stage, state: AnyGameState): void {
  switch (state.kind) {
    case "adult_lantern_walk":
    case "adult_squats":
    case "adult_high_knees":
    case "adult_overhead_tap":
    case "adult_side_step":
    case "adult_boxing_jabs":
    case "adult_butterfly_press":
    case "adult_posture_stretch":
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
      if (stage.pose) drawBodyAvatar(stage, stage.pose);
      break;
    case "kids_bubble_pop":
    case "kids_yoga_nature_poses": {
      const mood: BuddyMood = state.celebrateSec > 0 ? "happy" : "idle";
      drawBuddyAvatar(stage, placementFromPose(stage, stage.pose), mood, true);
      break;
    }
    case "kids_star_catcher": {
      const mood: BuddyMood = state.bonkSec > 0 ? "bonk" : state.celebrateSec > 0 ? "happy" : "idle";
      drawBuddyAvatar(stage, { x: stage.w * 0.5, feetY: stage.h * 0.92, size: stage.h * 0.36, tilt: 0 }, mood, true);
      break;
    }
    case "kids_yoga_seated_buddies": {
      const mood: BuddyMood = state.celebrateSec > 0 ? "happy" : "idle";
      drawBuddyAvatar(stage, { x: stage.w * 0.5, feetY: stage.h * 0.92, size: stage.h * 0.36, tilt: 0 }, mood, true);
      break;
    }
    case "kids_dodge_balls":
    case "kids_buddy_says":
    case "kids_family_mural":
    case "kids_buddy_jump":
    case "kids_balloon_boop":
    case "kids_castle_builder":
    case "kids_croc_swim":
      // These games draw their own buddy, which is already the avatar.
      break;
    default:
      assertNever(state);
  }
}

function assertNever(_state: never): void {
  // A game id nobody told the renderer about draws no avatar instead of breaking the frame.
}

// ---------------------------------------------------------------------------------------------------------------------
// Glowing AR pose overlay
// ---------------------------------------------------------------------------------------------------------------------

type PosePointKey =
  | LandmarkKey
  | "leftHand"
  | "rightHand"
  | "leftFoot"
  | "rightFoot"
  | "hipCenter"
  | "shoulderCenter";

/** Sleek athletic skeleton: centered spine (shoulderCenter → hipCenter) avoids a boxy/pinched waist wireframe. */
const SKELETON: ReadonlyArray<readonly [PosePointKey, PosePointKey]> = [
  ["leftShoulder", "rightShoulder"],
  ["leftShoulder", "leftElbow"],
  ["leftElbow", "leftWrist"],
  ["rightShoulder", "rightElbow"],
  ["rightElbow", "rightWrist"],
  ["shoulderCenter", "hipCenter"],
  ["hipCenter", "leftHip"],
  ["hipCenter", "rightHip"],
  ["leftHip", "leftKnee"],
  ["leftKnee", "leftAnkle"],
  ["rightHip", "rightKnee"],
  ["rightKnee", "rightAnkle"],
];

const LOWER_BODY_KEYS: ReadonlySet<PosePointKey> = new Set([
  "leftHip",
  "rightHip",
  "hipCenter",
  "leftKnee",
  "rightKnee",
  "leftAnkle",
  "rightAnkle",
  "leftFoot",
  "rightFoot",
]);

const JOINT_DOT_KEYS: readonly PosePointKey[] = [
  "leftShoulder",
  "rightShoulder",
  "leftElbow",
  "rightElbow",
  "leftHip",
  "rightHip",
  "leftKnee",
  "rightKnee",
];

interface ActiveRingSpec {
  key: PosePointKey;
  color: string;
  radius: number;
}

const HAND_RINGS: readonly ActiveRingSpec[] = [
  { key: "leftHand", color: "#38BDF8", radius: 0.03 },
  { key: "rightHand", color: "#38BDF8", radius: 0.03 },
];
const FOOT_RINGS: readonly ActiveRingSpec[] = [
  { key: "leftFoot", color: "#34D399", radius: 0.03 },
  { key: "rightFoot", color: "#34D399", radius: 0.03 },
];
const KNEE_RINGS: readonly ActiveRingSpec[] = [
  { key: "leftKnee", color: "#10B981", radius: 0.028 },
  { key: "rightKnee", color: "#10B981", radius: 0.028 },
];

function activeRingsFor(gameState: AnyGameState, cameraShown: boolean): readonly ActiveRingSpec[] {
  switch (gameState.kind) {
    case "kids_family_mural":
    case "kids_buddy_says":
    case "adult_overhead_tap":
    case "adult_boxing_jabs":
    case "adult_butterfly_press":
    case "adult_posture_stretch":
    case "kids_star_catcher":
    case "kids_castle_builder":
      return HAND_RINGS;
    case "adult_high_knees":
    case "adult_lantern_walk":
      return KNEE_RINGS;
    case "kids_bubble_pop":
      return [...HAND_RINGS, ...FOOT_RINGS];
    case "adult_squats":
    case "adult_side_step":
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
    case "kids_balloon_boop":
      return [];
    case "kids_dodge_balls":
    case "kids_buddy_jump":
    case "kids_croc_swim":
      return cameraShown ? HAND_RINGS : [];
    default:
      return [];
  }
}

function inFramePoint(stage: Stage, point: Landmark2D | null | undefined, key: PosePointKey): { x: number; y: number } | null {
  const seen = usable(point);
  if (!seen) return null;
  // Require lower-body joints to sit cleanly inside the frame with solid confidence so cropped laptop cameras never
  // project distorted waist or leg segments off the bottom edge.
  if (seen.x < 0.01 || seen.x > 0.99 || seen.y < 0.01 || seen.y > 0.99) return null;
  if (LOWER_BODY_KEYS.has(key) && seen.visibility < 0.55) return null;
  return { x: seen.x * stage.w, y: seen.y * stage.h };
}

/**
 * Clean athletic AR overlay: sleek centered-spine skeleton (skipped in basic motion fallback over live camera and
 * skipped over kids cartoon buddies in avatar view) plus subtle glowing rings only on limbs the active game uses.
 */
function drawPoseOverlay(stage: Stage, pose: BodyPose, gameState: AnyGameState): void {
  const { ctx, u, clock, reduced, cameraShown } = stage;
  const kidsAvatar = !cameraShown && isKidsGame(gameState);
  const drawSkeleton = !kidsAvatar && gameState.kind !== "kids_family_mural" && !(cameraShown && pose.source === "motion_fallback");

  // Only draw pelvis/spine links when both hips are cleanly in frame so a half-cropped waist never pulls lopsided.
  const bothHipsVisible = inFramePoint(stage, pose.leftHip, "leftHip") !== null && inFramePoint(stage, pose.rightHip, "rightHip") !== null;
  const at = (key: PosePointKey) => {
    if (key === "hipCenter" && !bothHipsVisible) return null;
    return inFramePoint(stage, pose[key], key);
  };

  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  if (drawSkeleton) {
    ctx.beginPath();
    let segments = 0;
    for (const [fromKey, toKey] of SKELETON) {
      const from = at(fromKey);
      const to = at(toKey);
      if (!from || !to) continue;
      ctx.moveTo(from.x, from.y);
      ctx.lineTo(to.x, to.y);
      segments += 1;
    }
    if (segments > 0) {
      const base = clamp(0.0055 * u, 2, 5.5);
      ctx.lineWidth = base * 2.4;
      ctx.strokeStyle = "rgba(16,185,129,0.22)";
      ctx.stroke();
      ctx.lineWidth = base * 1.4;
      ctx.strokeStyle = "rgba(56,189,248,0.45)";
      ctx.stroke();
      ctx.lineWidth = base;
      ctx.strokeStyle = "rgba(236,253,245,0.92)";
      ctx.stroke();

      const dotRadius = clamp(0.007 * u, 3, 6.5);
      for (const key of JOINT_DOT_KEYS) {
        const spot = at(key);
        if (!spot) continue;
        ctx.beginPath();
        ctx.arc(spot.x, spot.y, dotRadius, 0, TAU);
        ctx.fillStyle = "rgba(236,253,245,0.92)";
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = "rgba(15,118,110,0.65)";
        ctx.stroke();
      }
    }
  }

  const rings = activeRingsFor(gameState, cameraShown);
  rings.forEach(({ key, color, radius }, index) => {
    const spot = at(key);
    if (!spot) return;
    const pulse = reduced ? 1 : 1 + 0.08 * Math.sin(clock * 5 + index);
    const r = Math.max(6, radius * u * pulse);
    const halo = ctx.createRadialGradient(spot.x, spot.y, r * 0.4, spot.x, spot.y, r * 2.1);
    halo.addColorStop(0, rgba(color, 0.44));
    halo.addColorStop(1, rgba(color, 0));
    ctx.beginPath();
    ctx.arc(spot.x, spot.y, r * 2.1, 0, TAU);
    ctx.fillStyle = halo;
    ctx.fill();

    ctx.beginPath();
    ctx.arc(spot.x, spot.y, r, 0, TAU);
    ctx.lineWidth = Math.max(3.5, r * 0.3);
    ctx.strokeStyle = "rgba(15,23,42,0.24)";
    ctx.stroke();
    ctx.lineWidth = Math.max(2.2, r * 0.18);
    ctx.strokeStyle = color;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(spot.x, spot.y, r * 0.56, 0, TAU);
    ctx.lineWidth = Math.max(1.5, r * 0.08);
    ctx.strokeStyle = "rgba(255,255,255,0.95)";
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(spot.x, spot.y, Math.max(2, r * 0.15), 0, TAU);
    ctx.fillStyle = "#FFFFFF";
    ctx.fill();
  });
  ctx.restore();
}

// ---------------------------------------------------------------------------------------------------------------------
// Particles
// ---------------------------------------------------------------------------------------------------------------------

/** Circles and five-point stars that fade out smoothly as their life runs down. Stars do not spin with reduced motion. */
function drawParticles(stage: Stage, particles: readonly RenderableParticle[]): void {
  const { ctx, w, h, u, reduced } = stage;
  if (particles.length === 0) return;
  ctx.save();
  for (const particle of particles) {
    if (![particle.x, particle.y, particle.radius, particle.life, particle.maxLife].every(Number.isFinite)) continue;
    const alpha = fraction(particle.life, particle.maxLife);
    if (alpha <= 0) continue;
    const px = particle.x * w;
    const py = particle.y * h;
    const r = Math.max(1.5, particle.radius * u);
    ctx.globalAlpha = alpha;
    ctx.fillStyle = rgba(particle.color, 1);
    if (particle.shape === "star") {
      starPath(ctx, px, py, r * 1.7, r * 0.75, 5, reduced ? 0 : particle.life * 6 + particle.x * 9);
      ctx.fill();
      ctx.lineJoin = "round";
      ctx.lineWidth = Math.max(1, r * 0.22);
      ctx.strokeStyle = "rgba(255,255,255,0.9)";
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.arc(px, py, r, 0, TAU);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(px - r * 0.3, py - r * 0.3, Math.max(0.6, r * 0.3), 0, TAU);
      ctx.fillStyle = "rgba(255,255,255,0.8)";
      ctx.fill();
    }
  }
  ctx.restore();
}

