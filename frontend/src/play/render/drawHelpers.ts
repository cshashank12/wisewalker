/** Small, pure drawing helpers shared by the buddy sprites and the stage renderer. No state, no randomness, no DOM. */

import { MIN_LANDMARK_VISIBILITY } from "../pose/poseSmoothing";
import type { BodyPose, BuddyId, Landmark2D } from "../types";

export const TAU = Math.PI * 2;

/** What every stage layer needs to know about the frame being drawn. */
export interface Stage {
  ctx: CanvasRenderingContext2D;
  w: number;
  h: number;
  /** Size unit for round things: the geometric mean of width and height, so they stay round on any stage shape. */
  u: number;
  /** Animation clock in seconds. Always 0 with reduced motion, so nothing moves with the clock. */
  clock: number;
  reduced: boolean;
  /** `true` while the live camera feed is what is behind the game. */
  cameraShown: boolean;
  buddy: BuddyId;
  pose: BodyPose | null;
}

/** A landmark the tracker can actually see, or `null`. Never a NaN, never a point below the visibility floor. */
export function usable(point: Landmark2D | null | undefined): Landmark2D | null {
  if (!point) return null;
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y) || !Number.isFinite(point.visibility)) return null;
  return point.visibility >= MIN_LANDMARK_VISIBILITY ? point : null;
}

/** `value` when it is a real number, otherwise `fallback`. Keeps NaN and infinity out of every Canvas call. */
export function finiteOr(value: number | null | undefined, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

/** Clamps into `[min, max]`; anything that is not a real number becomes `min`. */
export function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

export function clamp01(value: number): number {
  return clamp(value, 0, 1);
}

/** `part / whole` clamped to `[0, 1]`, and 0 (never NaN) when there is no whole to speak of. */
export function fraction(part: number, whole: number): number {
  return whole > 0 && Number.isFinite(part) && Number.isFinite(whole) ? clamp01(part / whole) : 0;
}

/** Always-positive modulo, so a looping animation can never go negative. */
export function wrap(value: number, period: number): number {
  if (!(period > 0) || !Number.isFinite(value)) return 0;
  const remainder = value % period;
  return remainder < 0 ? remainder + period : remainder;
}

const HEX_COLOR = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;

function hexDigits(color: string): string | null {
  const match = HEX_COLOR.exec(color.trim());
  const body = match?.[1];
  if (!body) return null;
  return body.length === 3 ? body.replace(/./g, (digit) => digit + digit) : body;
}

/** `#RGB` / `#RRGGBB` plus an alpha as a CSS color. Anything unreadable falls back to white, so it still draws. */
export function rgba(color: string, alpha: number): string {
  const digits = hexDigits(color);
  const red = digits ? parseInt(digits.slice(0, 2), 16) : 255;
  const green = digits ? parseInt(digits.slice(2, 4), 16) : 255;
  const blue = digits ? parseInt(digits.slice(4, 6), 16) : 255;
  return `rgba(${red},${green},${blue},${clamp01(alpha).toFixed(3)})`;
}

/** `#RRGGBB` for any readable hex color, else `fallback`. Colors from game state go through here before they reach Canvas. */
export function asHex(color: string, fallback = "#FFFFFF"): string {
  const digits = hexDigits(color);
  return digits ? `#${digits.toUpperCase()}` : fallback;
}

/** Mixes `color` toward white (`amount` > 0) or black (`amount` < 0). Returns `#RRGGBB`; unreadable colors come back as they were. */
export function mixColor(color: string, amount: number): string {
  const digits = hexDigits(color);
  if (!digits) return color;
  const target = amount >= 0 ? 255 : 0;
  const weight = clamp01(Math.abs(amount));
  const channel = (offset: number) =>
    Math.round(parseInt(digits.slice(offset, offset + 2), 16) * (1 - weight) + target * weight)
      .toString(16)
      .padStart(2, "0");
  return `#${channel(0)}${channel(2)}${channel(4)}`;
}

export function roundedRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, radius: number): void {
  const r = clamp(radius, 0, Math.min(Math.abs(width), Math.abs(height)) / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.arcTo(x + width, y, x + width, y + r, r);
  ctx.lineTo(x + width, y + height - r);
  ctx.arcTo(x + width, y + height, x + width - r, y + height, r);
  ctx.lineTo(x + r, y + height);
  ctx.arcTo(x, y + height, x, y + height - r, r);
  ctx.lineTo(x, y + r);
  ctx.arcTo(x, y, x + r, y, r);
  ctx.closePath();
}

/** A star with `points` tips (5 is the classic star, 4 a twinkle). Starts with a tip pointing straight up before `rotation`. */
export function starPath(ctx: CanvasRenderingContext2D, cx: number, cy: number, outerRadius: number, innerRadius: number, points: number, rotation = 0): void {
  ctx.beginPath();
  const steps = points * 2;
  for (let index = 0; index < steps; index += 1) {
    const radius = index % 2 === 0 ? outerRadius : innerRadius;
    const angle = rotation - Math.PI / 2 + (index * Math.PI) / points;
    const px = cx + Math.cos(angle) * radius;
    const py = cy + Math.sin(angle) * radius;
    if (index === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

/** A regular polygon with `sides` corners, the first one pointing straight up before `rotation`. */
export function regularPolygonPath(ctx: CanvasRenderingContext2D, cx: number, cy: number, radius: number, sides: number, rotation = 0): void {
  ctx.beginPath();
  for (let index = 0; index < sides; index += 1) {
    const angle = rotation - Math.PI / 2 + (index * TAU) / sides;
    const px = cx + Math.cos(angle) * radius;
    const py = cy + Math.sin(angle) * radius;
    if (index === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

/** A heart centered on `(cx, cy)` that fits inside a box about `size` wide. */
export function heartPath(ctx: CanvasRenderingContext2D, cx: number, cy: number, size: number): void {
  const s = size / 2;
  ctx.beginPath();
  ctx.moveTo(cx, cy + s * 0.9);
  ctx.bezierCurveTo(cx - s * 1.5, cy - s * 0.1, cx - s * 0.95, cy - s * 1.1, cx, cy - s * 0.4);
  ctx.bezierCurveTo(cx + s * 0.95, cy - s * 1.1, cx + s * 1.5, cy - s * 0.1, cx, cy + s * 0.9);
  ctx.closePath();
}
