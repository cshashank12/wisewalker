import type { BuddyId } from "../types";
import { TAU, clamp, finiteOr, rgba, roundedRectPath, starPath } from "./drawHelpers";

export type BuddyMood = "idle" | "jump" | "happy" | "bonk";

export interface BuddyDrawOptions {
  /** Where the buddy's feet touch the ground (bottom center of the sprite), in canvas pixels. */
  x: number;
  y: number;
  /** Total height of the sprite in pixels, from the feet to the tips of the ears or spikes. */
  size: number;
  timeSec: number;
  mood: BuddyMood;
  /** Lean in radians around the feet. Positive leans clockwise (toward the right of the screen). */
  tilt?: number;
  /** Holds the buddy still: no bounce, wiggle, blink or twinkle. The mood still shows in the pose and the face. */
  reducedMotion?: boolean;
}

type Ctx = CanvasRenderingContext2D;

/** Everything one buddy's drawing needs to know about the moment being drawn. */
interface Moment {
  mood: BuddyMood;
  /** Animation clock in seconds. Always 0 with reduced motion, so every wiggle rests at its neutral pose. */
  t: number;
  blink: boolean;
}

interface BodyMotion {
  sx: number;
  sy: number;
  /** How far the whole body hops off the ground, in sprite units. */
  lift: number;
  /** Extra lean in radians. */
  sway: number;
}

// The sprite is drawn in a 100-unit tall box: the origin is the bottom center, x grows right and y grows down.
const OUTLINE_WIDTH = 2.2;
const EYE_DARK = "#2B1B12";
const MOUTH_DARK = "#7F1D1D";
const TONGUE = "#FB7185";
const SPARKLE = "#FEF08A";
const SPARKLE_EDGE = "#F59E0B";
const BLINK_PERIOD_SEC = 3.7;
const BLINK_SEC = 0.15;
const BLINK_OFFSET_SEC: Record<BuddyId, number> = { sparky: 0.9, puddles: 2.1, pip: 1.5 };

const STATIC_MOTION: Record<BuddyMood, BodyMotion> = {
  idle: { sx: 1, sy: 1, lift: 0, sway: 0 },
  jump: { sx: 0.93, sy: 1.12, lift: 0, sway: 0 },
  happy: { sx: 1, sy: 1.03, lift: 0, sway: 0 },
  bonk: { sx: 1.07, sy: 0.92, lift: 0, sway: 0 },
};

/** Squash and stretch: a gentle bounce at rest, a tall stretch in the air, a joyful hop, and a goofy wobbly squash. */
function bodyMotion(mood: BuddyMood, t: number, reducedMotion: boolean): BodyMotion {
  if (reducedMotion) return STATIC_MOTION[mood];
  switch (mood) {
    case "idle": {
      const wave = Math.sin(t * 3.6);
      return { sx: 1 - 0.03 * wave, sy: 1 + 0.04 * wave, lift: Math.max(0, wave) * 2.5, sway: 0 };
    }
    case "jump": {
      const flutter = Math.sin(t * 11);
      return { sx: 0.93 - 0.012 * flutter, sy: 1.12 + 0.02 * flutter, lift: 0, sway: 0.03 * Math.sin(t * 6) };
    }
    case "happy": {
      const hop = Math.abs(Math.sin(t * 5.6));
      return { sx: 1.04 - 0.08 * hop, sy: 0.96 + 0.1 * hop, lift: hop * 7, sway: Math.sin(t * 5.6) * 0.07 };
    }
    case "bonk": {
      const wobble = Math.sin(t * 10);
      return { sx: 1.07 - 0.025 * wobble, sy: 0.92 + 0.03 * wobble, lift: 0, sway: Math.sin(t * 7) * 0.14 };
    }
  }
}

/** Draws one of the three original buddies. Safe to call every frame: it never throws, and ignores unusable numbers. */
export function drawCartoonBuddy(ctx: Ctx, buddy: BuddyId, opts: BuddyDrawOptions): void {
  const size = opts.size;
  if (!Number.isFinite(size) || size <= 0) return;
  const reducedMotion = opts.reducedMotion === true;
  const t = reducedMotion ? 0 : finiteOr(opts.timeSec, 0);
  const motion = bodyMotion(opts.mood, t, reducedMotion);
  const unit = size / 100;
  const blink = !reducedMotion && opts.mood === "idle" && (t + BLINK_OFFSET_SEC[buddy]) % BLINK_PERIOD_SEC < BLINK_SEC;
  const moment: Moment = { mood: opts.mood, t, blink };

  ctx.save();
  ctx.translate(finiteOr(opts.x, 0), finiteOr(opts.y, 0) - motion.lift * unit);
  ctx.rotate(clamp(finiteOr(opts.tilt, 0), -1.2, 1.2) + motion.sway);
  ctx.scale(motion.sx * unit, motion.sy * unit);
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  switch (buddy) {
    case "sparky":
      drawSparky(ctx, moment);
      break;
    case "puddles":
      drawPuddles(ctx, moment);
      break;
    case "pip":
      drawPip(ctx, moment);
      break;
  }
  ctx.restore();
}

// ---------------------------------------------------------------------------------------------------------------------
// Shared shapes
// ---------------------------------------------------------------------------------------------------------------------

function paint(ctx: Ctx, fill: string | CanvasGradient, ink: string, lineWidth = OUTLINE_WIDTH): void {
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.lineWidth = lineWidth;
  ctx.strokeStyle = ink;
  ctx.stroke();
}

function oval(ctx: Ctx, cx: number, cy: number, rx: number, ry: number, fill: string | CanvasGradient, ink: string, rotation = 0, lineWidth = OUTLINE_WIDTH): void {
  ctx.beginPath();
  ctx.ellipse(cx, cy, rx, ry, rotation, 0, TAU);
  paint(ctx, fill, ink, lineWidth);
}

function softFill(ctx: Ctx, cx: number, cy: number, rx: number, ry: number, light: string, base: string): CanvasGradient {
  const gradient = ctx.createRadialGradient(cx - rx * 0.35, cy - ry * 0.45, Math.min(rx, ry) * 0.1, cx, cy, Math.max(rx, ry) * 1.05);
  gradient.addColorStop(0, light);
  gradient.addColorStop(1, base);
  return gradient;
}

function polygon(ctx: Ctx, points: ReadonlyArray<readonly [number, number]>, fill: string, ink: string | null, lineWidth = OUTLINE_WIDTH): void {
  ctx.beginPath();
  points.forEach(([px, py], index) => {
    if (index === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  });
  ctx.closePath();
  if (ink) paint(ctx, fill, ink, lineWidth);
  else {
    ctx.fillStyle = fill;
    ctx.fill();
  }
}

/** A little round-ended arm. Angle 0 hangs straight down; a positive angle swings the paw toward screen-left. */
function arm(ctx: Ctx, shoulderX: number, shoulderY: number, angle: number, length: number, fill: string, paw: string, ink: string): void {
  ctx.save();
  ctx.translate(shoulderX, shoulderY);
  ctx.rotate(angle);
  oval(ctx, 0, length * 0.5, 5.2, length * 0.56, fill, ink);
  oval(ctx, 0, length * 0.98, 4.2, 4, paw, ink, 0, 1.6);
  ctx.restore();
}

/** How far each arm swings out: resting, thrown up high for a jump, waving for a celebration, flailing for a bonk. */
function armAngle(moment: Moment): number {
  const { mood, t } = moment;
  switch (mood) {
    case "idle":
      return 0.28 + 0.06 * Math.sin(t * 3.6);
    case "jump":
      return 2.5;
    case "happy":
      return 2.7 + 0.25 * Math.sin(t * 9);
    case "bonk":
      return 1 + 0.3 * Math.sin(t * 7);
  }
}

function sparkle(ctx: Ctx, cx: number, cy: number, radius: number): void {
  starPath(ctx, cx, cy, radius, radius * 0.3, 4);
  ctx.fillStyle = SPARKLE;
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = SPARKLE_EDGE;
  ctx.stroke();
}

function tinyStar(ctx: Ctx, cx: number, cy: number, radius: number, rotation: number): void {
  starPath(ctx, cx, cy, radius, radius * 0.45, 5, rotation);
  ctx.fillStyle = "#FDE047";
  ctx.fill();
  ctx.lineWidth = 1.2;
  ctx.strokeStyle = SPARKLE_EDGE;
  ctx.stroke();
}

/** Joyful sparkles for a jump, orbiting stars for a celebration, dizzy stars for a bonk. Drawn last, in front of the buddy. */
function drawMoodExtras(ctx: Ctx, moment: Moment, crownY: number): void {
  const { mood, t } = moment;
  if (mood === "jump") {
    const spots: ReadonlyArray<readonly [number, number, number]> = [
      [-38, crownY + 16, 6],
      [41, crownY + 28, 5],
      [-34, -34, 4.4],
      [36, -14, 5.4],
    ];
    spots.forEach(([sx, sy, radius], index) => sparkle(ctx, sx, sy, radius * (0.72 + 0.28 * Math.sin(t * 9 + index * 2))));
  } else if (mood === "happy") {
    const spots: ReadonlyArray<readonly [number, number]> = [
      [-42, crownY + 22],
      [-27, crownY + 2],
      [0, crownY - 7],
      [27, crownY + 2],
      [42, crownY + 22],
    ];
    spots.forEach(([sx, sy], index) => tinyStar(ctx, sx, sy + Math.sin(t * 4 + index * 1.3) * 3, index === 2 ? 5.4 : 4.4, t * 2 + index));
  } else if (mood === "bonk") {
    for (let index = 0; index < 3; index += 1) {
      const angle = t * 4 + (index * TAU) / 3;
      tinyStar(ctx, Math.cos(angle) * 24, crownY - 6 + Math.sin(angle) * 5, 4.2, angle);
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Faces
// ---------------------------------------------------------------------------------------------------------------------

interface Face {
  eyeX: number;
  eyeY: number;
  eyeRadius: number;
  mouthY: number;
  mouthHalfWidth: number;
  cheekX: number;
  cheekY: number;
  cheekRadius: number;
  /** Cheek blush color as `#RRGGBB`, and how strongly it shows at rest (it is stronger when happy or bonked). */
  cheekColor: string;
  blushAlpha: number;
  ink: string;
  /** Rest-pose mouth: a plain smile, or the fox's little "w". */
  mouthStyle: "smile" | "w";
}

function drawEye(ctx: Ctx, cx: number, cy: number, radius: number, moment: Moment, ink: string, side: number): void {
  const { mood, t, blink } = moment;
  if (mood === "bonk") {
    // Dizzy swirl eyes.
    ctx.beginPath();
    ctx.arc(cx, cy, radius * 1.3, 0, TAU);
    paint(ctx, "#FFFFFF", ink, 1.5);
    ctx.beginPath();
    const steps = 18;
    const spin = t * 6 * side;
    for (let index = 0; index <= steps; index += 1) {
      const progress = index / steps;
      const angle = progress * 2.2 * TAU + spin;
      const reach = progress * radius * 1.02;
      const px = cx + Math.cos(angle) * reach;
      const py = cy + Math.sin(angle) * reach;
      if (index === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.lineWidth = 1.4;
    ctx.strokeStyle = ink;
    ctx.stroke();
    return;
  }
  if (mood === "happy") {
    // Starry eyes.
    ctx.beginPath();
    ctx.ellipse(cx, cy, radius * 1.15, radius * 1.25, 0, 0, TAU);
    ctx.fillStyle = EYE_DARK;
    ctx.fill();
    starPath(ctx, cx, cy, radius * 1.05, radius * 0.45, 5, 0.12 * Math.sin(t * 6));
    ctx.fillStyle = "#FEF9C3";
    ctx.fill();
    return;
  }
  if (blink) {
    ctx.beginPath();
    ctx.moveTo(cx - radius * 0.95, cy);
    ctx.quadraticCurveTo(cx, cy + radius * 0.85, cx + radius * 0.95, cy);
    ctx.lineWidth = 1.9;
    ctx.strokeStyle = EYE_DARK;
    ctx.stroke();
    return;
  }
  const open = mood === "jump" ? radius * 1.15 : radius;
  ctx.beginPath();
  ctx.ellipse(cx, cy, open * 0.82, open, 0, 0, TAU);
  ctx.fillStyle = EYE_DARK;
  ctx.fill();
  ctx.beginPath();
  ctx.arc(cx - open * 0.24, cy - open * 0.36, open * 0.36, 0, TAU);
  ctx.arc(cx + open * 0.26, cy + open * 0.34, open * 0.17, 0, TAU);
  ctx.fillStyle = "#FFFFFF";
  ctx.fill();
  if (mood === "jump") {
    ctx.beginPath();
    ctx.moveTo(cx - open, cy - open * 1.5);
    ctx.quadraticCurveTo(cx, cy - open * 2.25, cx + open, cy - open * 1.5);
    ctx.lineWidth = 1.7;
    ctx.strokeStyle = ink;
    ctx.stroke();
  }
}

function drawMouth(ctx: Ctx, face: Face, moment: Moment): void {
  const { mood, t } = moment;
  const w = face.mouthHalfWidth;
  const y = face.mouthY;
  if (mood === "jump" || mood === "happy") {
    const depth = mood === "happy" ? w * 2.1 : w * 1.8;
    const half = mood === "happy" ? w * 1.15 : w;
    ctx.beginPath();
    ctx.moveTo(-half, y);
    ctx.quadraticCurveTo(0, y + depth, half, y);
    ctx.closePath();
    paint(ctx, MOUTH_DARK, face.ink, 1.8);
    ctx.beginPath();
    ctx.ellipse(0, y + half * 0.78, half * 0.48, half * 0.3, 0, 0, TAU);
    ctx.fillStyle = TONGUE;
    ctx.fill();
    return;
  }
  ctx.beginPath();
  if (mood === "bonk") {
    // A goofy wobbly mouth.
    const steps = 8;
    for (let index = 0; index <= steps; index += 1) {
      const px = -w + (index * 2 * w) / steps;
      const py = y + 1.2 + Math.sin(index * 1.5 + t * 8) * 1.7;
      if (index === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
  } else if (face.mouthStyle === "w") {
    ctx.moveTo(-w, y);
    ctx.quadraticCurveTo(-w / 2, y + w * 0.75, 0, y - 0.4);
    ctx.quadraticCurveTo(w / 2, y + w * 0.75, w, y);
  } else {
    ctx.moveTo(-w, y);
    ctx.quadraticCurveTo(0, y + w * 1.15, w, y);
  }
  ctx.lineWidth = 1.9;
  ctx.strokeStyle = face.ink;
  ctx.stroke();
}

function drawCheeks(ctx: Ctx, face: Face, mood: BuddyMood): void {
  const blush = clamp(face.blushAlpha + (mood === "bonk" ? 0.35 : mood === "happy" ? 0.2 : 0), 0, 1);
  const radius = face.cheekRadius * (mood === "bonk" ? 1.2 : 1);
  ctx.fillStyle = rgba(face.cheekColor, blush);
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.ellipse(face.cheekX * side, face.cheekY, radius, radius * 0.72, 0, 0, TAU);
    ctx.fill();
  }
}

function drawEyes(ctx: Ctx, face: Face, moment: Moment): void {
  drawEye(ctx, -face.eyeX, face.eyeY, face.eyeRadius, moment, face.ink, -1);
  drawEye(ctx, face.eyeX, face.eyeY, face.eyeRadius, moment, face.ink, 1);
}

// ---------------------------------------------------------------------------------------------------------------------
// Sparky the Bouncy Fox
// ---------------------------------------------------------------------------------------------------------------------

const SPARKY = {
  gold: "#FACC15",
  goldLight: "#FDE047",
  paw: "#D97706",
  cream: "#FEF3C7",
  earInner: "#FDBA74",
  scarf: "#14B8A6",
  scarfLight: "#5EEAD4",
  scarfDark: "#0F766E",
  nose: "#7C2D12",
  ink: "#78350F",
  blush: "#FB923C",
};

function lightningBolt(ctx: Ctx, cx: number, cy: number, scale: number, fill: string, ink: string): void {
  const points: ReadonlyArray<readonly [number, number]> = [
    [0.25, -1],
    [-0.6, 0.12],
    [-0.08, 0.12],
    [-0.35, 1],
    [0.62, -0.22],
    [0.06, -0.22],
  ];
  polygon(
    ctx,
    points.map(([px, py]) => [cx + px * scale, cy + py * scale] as const),
    fill,
    ink,
    1.3,
  );
}

function foxEar(ctx: Ctx, side: number, flick: number): void {
  ctx.save();
  ctx.translate(side * 17, -74);
  ctx.rotate(side * flick);
  ctx.translate(side * -17, 74);
  const outer: ReadonlyArray<readonly [number, number]> = [
    [side * 27, -70],
    [side * 24, -100],
    [side * 8, -84],
  ];
  polygon(ctx, outer, SPARKY.gold, SPARKY.ink);
  polygon(
    ctx,
    [
      [side * 23, -75],
      [side * 23.2, -91],
      [side * 13, -82.5],
    ],
    SPARKY.earInner,
    null,
  );
  // The cream tip.
  polygon(
    ctx,
    [
      [side * 24, -100],
      [side * 24.9, -91.6],
      [side * 19.2, -95.5],
    ],
    SPARKY.cream,
    SPARKY.ink,
    1.4,
  );
  lightningBolt(ctx, side * 24.5, -78, 4.6, SPARKY.goldLight, SPARKY.paw);
  ctx.restore();
}

function drawSparky(ctx: Ctx, moment: Moment): void {
  const { mood, t } = moment;
  const ink = SPARKY.ink;
  const wag = Math.sin(t * 5) * (mood === "happy" ? 0.28 : 0.16);

  // Bushy tail with a cream tip.
  ctx.save();
  ctx.translate(15, -22);
  ctx.rotate(wag);
  ctx.scale(0.8, 0.8);
  const tail = () => {
    ctx.beginPath();
    ctx.moveTo(0, 8);
    ctx.bezierCurveTo(22, 22, 52, 10, 50, -22);
    ctx.bezierCurveTo(50, -34, 46, -42, 40, -47);
    ctx.bezierCurveTo(40, -28, 24, -14, 0, -12);
    ctx.closePath();
  };
  tail();
  ctx.fillStyle = softFill(ctx, 26, -14, 28, 24, SPARKY.goldLight, SPARKY.gold);
  ctx.fill();
  ctx.save();
  tail();
  ctx.clip();
  ctx.beginPath();
  ctx.arc(46, -36, 21, 0, TAU);
  ctx.fillStyle = SPARKY.cream;
  ctx.fill();
  ctx.restore();
  tail();
  ctx.lineWidth = OUTLINE_WIDTH / 0.8;
  ctx.strokeStyle = ink;
  ctx.stroke();
  ctx.restore();

  oval(ctx, -11, -4, 9, 5.5, SPARKY.paw, ink);
  oval(ctx, 11, -4, 9, 5.5, SPARKY.paw, ink);

  oval(ctx, 0, -28, 21, 22, softFill(ctx, 0, -28, 21, 22, SPARKY.goldLight, SPARKY.gold), ink);
  oval(ctx, 0, -25, 12.5, 15, SPARKY.cream, "#FDE68A", 0, 1.2);

  const swing = armAngle(moment);
  arm(ctx, -20, -35, swing, 15, SPARKY.gold, SPARKY.paw, ink);
  arm(ctx, 20, -35, -swing, 15, SPARKY.gold, SPARKY.paw, ink);

  // Ears sit behind the head, and the fur tufts on the cheeks poke out from behind it.
  const flick = Math.sin(t * 2.7) * 0.06 + (mood === "happy" ? Math.sin(t * 9) * 0.05 : 0);
  foxEar(ctx, -1, flick);
  foxEar(ctx, 1, -flick);
  polygon(ctx, [[-23, -71], [-35, -62], [-24, -55]], SPARKY.gold, ink);
  polygon(ctx, [[23, -71], [35, -62], [24, -55]], SPARKY.gold, ink);

  oval(ctx, 0, -66, 27, 23, softFill(ctx, 0, -66, 27, 23, SPARKY.goldLight, SPARKY.gold), ink);
  lightningBolt(ctx, 1, -86, 6.4, SPARKY.goldLight, SPARKY.paw);

  // Teal adventurer scarf with a flapping tail.
  ctx.save();
  ctx.translate(13, -42);
  ctx.rotate(0.16 + Math.sin(t * 4) * 0.12);
  oval(ctx, 2, 9, 5.6, 10.5, SPARKY.scarf, ink, 0, 1.9);
  oval(ctx, 2, 12, 5.6, 2.2, SPARKY.scarfDark, SPARKY.scarfDark, 0, 0.6);
  ctx.restore();
  ctx.beginPath();
  ctx.moveTo(-21, -49);
  ctx.quadraticCurveTo(0, -40, 21, -49);
  ctx.quadraticCurveTo(24, -41, 20, -39);
  ctx.quadraticCurveTo(0, -31, -20, -39);
  ctx.quadraticCurveTo(-24, -41, -21, -49);
  ctx.closePath();
  paint(ctx, SPARKY.scarf, ink);
  ctx.beginPath();
  ctx.moveTo(-15, -42.5);
  ctx.quadraticCurveTo(0, -36.5, 15, -42.5);
  ctx.lineWidth = 2;
  ctx.strokeStyle = SPARKY.scarfLight;
  ctx.stroke();

  const face: Face = {
    eyeX: 11.5,
    eyeY: -68,
    eyeRadius: 4.6,
    mouthY: -56.2,
    mouthHalfWidth: 6.4,
    cheekX: 21,
    cheekY: -60,
    cheekRadius: 5.2,
    cheekColor: SPARKY.blush,
    blushAlpha: 0.55,
    ink,
    mouthStyle: "w",
  };
  oval(ctx, 0, -59, 13.5, 9.5, SPARKY.cream, "#FDE68A", 0, 1.2);
  drawCheeks(ctx, face, mood);
  oval(ctx, 0, -63.2, 3.7, 2.7, SPARKY.nose, ink, 0, 1.2);
  ctx.beginPath();
  ctx.arc(-1.1, -64, 0.9, 0, TAU);
  ctx.fillStyle = "#FFFFFF";
  ctx.fill();
  drawEyes(ctx, face, moment);
  drawMouth(ctx, face, moment);

  drawMoodExtras(ctx, moment, -102);
}

// ---------------------------------------------------------------------------------------------------------------------
// Puddles the Cheerful Piggy
// ---------------------------------------------------------------------------------------------------------------------

const PUDDLES = {
  pink: "#F9A8D4",
  pinkLight: "#FBCFE8",
  pinkDeep: "#F472B6",
  snout: "#FDA4AF",
  earInner: "#FB7185",
  nostril: "#9D174D",
  boot: "#38BDF8",
  bootDark: "#0EA5E9",
  ink: "#9D174D",
  blush: "#FB7185",
};

function rainBoot(ctx: Ctx, side: number, ink: string): void {
  const cx = side * 12;
  // The toe sticks out a little, so each boot points its own way.
  oval(ctx, cx + side * 3, -4.4, 10.5, 5, PUDDLES.boot, ink);
  roundedRectPath(ctx, cx - 8, -17, 16, 14, 4);
  paint(ctx, PUDDLES.boot, ink);
  roundedRectPath(ctx, cx - 9, -18.5, 18, 5, 2.4);
  paint(ctx, PUDDLES.bootDark, ink, 1.8);
  ctx.beginPath();
  ctx.moveTo(cx - 3.5 * side, -11.5);
  ctx.lineTo(cx - 3.5 * side, -6.5);
  ctx.lineWidth = 2;
  ctx.strokeStyle = "#E0F2FE";
  ctx.stroke();
}

function pigEar(ctx: Ctx, side: number, flick: number): void {
  ctx.save();
  ctx.translate(side * 20, -86);
  ctx.rotate(side * (0.45 + flick));
  oval(ctx, 0, -6, 9.2, 12, PUDDLES.pink, PUDDLES.ink);
  oval(ctx, 0, -5, 4.8, 7.4, PUDDLES.earInner, PUDDLES.earInner, 0, 0.6);
  ctx.restore();
}

function drawPuddles(ctx: Ctx, moment: Moment): void {
  const { mood, t } = moment;
  const ink = PUDDLES.ink;

  // Curly tail.
  ctx.save();
  ctx.translate(22, -30);
  ctx.rotate(Math.sin(t * 6) * 0.2);
  ctx.beginPath();
  for (let index = 0; index <= 22; index += 1) {
    const angle = 2.4 + index * 0.5;
    const reach = 1 + index * 0.3;
    const px = 8 + Math.cos(angle) * reach;
    const py = -6 + Math.sin(angle) * reach;
    if (index === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.lineWidth = 5.6;
  ctx.strokeStyle = ink;
  ctx.stroke();
  ctx.lineWidth = 3;
  ctx.strokeStyle = PUDDLES.pinkDeep;
  ctx.stroke();
  ctx.restore();

  oval(ctx, 0, -31, 25, 24.5, softFill(ctx, 0, -31, 25, 24.5, PUDDLES.pinkLight, PUDDLES.pink), ink);
  oval(ctx, 0, -27, 15, 15, PUDDLES.pinkLight, PUDDLES.pinkLight, 0, 0.6);
  rainBoot(ctx, -1, ink);
  rainBoot(ctx, 1, ink);

  const swing = armAngle(moment);
  arm(ctx, -23, -37, swing, 15, PUDDLES.pink, PUDDLES.pinkDeep, ink);
  arm(ctx, 23, -37, -swing, 15, PUDDLES.pink, PUDDLES.pinkDeep, ink);

  const flick = Math.sin(t * 3.1) * 0.07 + (mood === "happy" ? Math.sin(t * 9) * 0.06 : 0);
  pigEar(ctx, -1, flick);
  pigEar(ctx, 1, -flick);
  oval(ctx, 0, -68, 29, 25, softFill(ctx, 0, -68, 29, 25, PUDDLES.pinkLight, PUDDLES.pink), ink);

  const face: Face = {
    eyeX: 12.5,
    eyeY: -73.5,
    eyeRadius: 4.7,
    mouthY: -51.5,
    mouthHalfWidth: 6,
    cheekX: 22,
    cheekY: -62,
    cheekRadius: 6.4,
    cheekColor: PUDDLES.blush,
    blushAlpha: 0.6,
    ink,
    mouthStyle: "smile",
  };
  drawCheeks(ctx, face, mood);

  // The oval snout wiggles when the piggy is calm or celebrating.
  const wiggle = mood === "idle" || mood === "happy" ? 1 + 0.07 * Math.sin(t * 7) : 1;
  oval(ctx, 0, -62.5, 12.5 * wiggle, 8.6, PUDDLES.snout, ink, 0, 1.8);
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.ellipse(side * 4.3 * wiggle, -62.5, 1.9, 2.8, 0, 0, TAU);
    ctx.fillStyle = PUDDLES.nostril;
    ctx.fill();
  }
  drawEyes(ctx, face, moment);
  drawMouth(ctx, face, moment);

  drawMoodExtras(ctx, moment, -100);
}

// ---------------------------------------------------------------------------------------------------------------------
// Pip the Happy Dino
// ---------------------------------------------------------------------------------------------------------------------

const PIP = {
  mint: "#86EFAC",
  mintLight: "#BBF7D0",
  mintDeep: "#4ADE80",
  coral: "#FB7185",
  coralLight: "#FDA4AF",
  belly: "#FEF3C7",
  ridge: "#FDE68A",
  ink: "#166534",
  nostril: "#166534",
};

function spike(ctx: Ctx, cx: number, cy: number, width: number, height: number, rotation: number): void {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(rotation);
  polygon(
    ctx,
    [
      [-width / 2, 0],
      [0, -height],
      [width / 2, 0],
    ],
    PIP.coral,
    PIP.ink,
    1.9,
  );
  polygon(
    ctx,
    [
      [-width * 0.18, -height * 0.18],
      [-width * 0.02, -height * 0.7],
      [width * 0.16, -height * 0.18],
    ],
    PIP.coralLight,
    null,
  );
  ctx.restore();
}

function drawPip(ctx: Ctx, moment: Moment): void {
  const { mood, t } = moment;
  const ink = PIP.ink;
  const wag = Math.sin(t * 6) * (mood === "happy" ? 0.3 : 0.2);

  // Wagging tail with its own little spikes.
  ctx.save();
  ctx.translate(14, -16);
  ctx.rotate(wag);
  spike(ctx, 15, -16, 9, 9, 0.35);
  spike(ctx, 29, -19, 8, 8, 0.6);
  ctx.beginPath();
  ctx.moveTo(0, -15);
  ctx.bezierCurveTo(18, -19, 38, -16, 49, -27);
  ctx.quadraticCurveTo(56, -21, 48, -12);
  ctx.bezierCurveTo(36, 3, 18, 10, 2, 10);
  ctx.closePath();
  paint(ctx, softFill(ctx, 24, -6, 28, 15, PIP.mintLight, PIP.mint), ink);
  ctx.restore();

  // Soft coral back spikes peek out around the head and the sides of the body.
  spike(ctx, -19, -40, 11, 13, -1.15);
  spike(ctx, 19, -40, 11, 13, 1.15);

  oval(ctx, -11, -5, 10.5, 6, PIP.mint, ink);
  oval(ctx, 11, -5, 10.5, 6, PIP.mint, ink);
  for (const side of [-1, 1]) {
    for (const toe of [-5, 0, 5]) {
      ctx.beginPath();
      ctx.arc(side * 11 + toe, -1.8, 1.7, 0, TAU);
      ctx.fillStyle = PIP.belly;
      ctx.fill();
    }
  }

  oval(ctx, 0, -27, 24, 24.5, softFill(ctx, 0, -27, 24, 24.5, PIP.mintLight, PIP.mint), ink);
  oval(ctx, 0, -25, 14.5, 18, PIP.belly, PIP.ridge, 0, 1.3);
  for (const ridgeY of [-33, -26, -19]) {
    ctx.beginPath();
    ctx.moveTo(-8, ridgeY);
    ctx.quadraticCurveTo(0, ridgeY + 4, 8, ridgeY);
    ctx.lineWidth = 1.4;
    ctx.strokeStyle = PIP.ridge;
    ctx.stroke();
  }

  // Tiny happy arms.
  const swing = armAngle(moment);
  arm(ctx, -22, -33, swing, 10.5, PIP.mint, PIP.mintLight, ink);
  arm(ctx, 22, -33, -swing, 10.5, PIP.mint, PIP.mintLight, ink);

  spike(ctx, 0, -86, 13, 15, 0);
  spike(ctx, -14, -84, 11, 13, -0.5);
  spike(ctx, 14, -84, 11, 13, 0.5);
  oval(ctx, 0, -65, 28, 24, softFill(ctx, 0, -65, 28, 24, PIP.mintLight, PIP.mint), ink);

  const face: Face = {
    eyeX: 12,
    eyeY: -69.5,
    eyeRadius: 4.8,
    mouthY: -53.5,
    mouthHalfWidth: 6.6,
    cheekX: 21.5,
    cheekY: -59,
    cheekRadius: 5.6,
    cheekColor: PIP.coral,
    blushAlpha: 0.8,
    ink,
    mouthStyle: "smile",
  };
  oval(ctx, 0, -58.5, 14, 9, PIP.mintLight, PIP.mintDeep, 0, 1.2);
  drawCheeks(ctx, face, mood);
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.ellipse(side * 4.2, -61, 1.3, 1.7, 0, 0, TAU);
    ctx.fillStyle = PIP.nostril;
    ctx.fill();
  }
  drawEyes(ctx, face, moment);
  drawMouth(ctx, face, moment);

  drawMoodExtras(ctx, moment, -104);
}
