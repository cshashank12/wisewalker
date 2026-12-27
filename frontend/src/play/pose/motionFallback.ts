import type { BodyPose, Landmark2D, RawPoseLandmarks } from "../types";
import type { PoseTracker } from "./createTracker";
import { PoseSmoother } from "./poseSmoothing";

/** The offscreen picture the camera frame is shrunk to before comparing. Small on purpose: cheap and noise-tolerant. */
export const MOTION_WIDTH = 64;
export const MOTION_HEIGHT = 48;

/** How much a pixel's brightness (0..255) has to change between two frames to count as movement. */
const LUMA_DELTA_THRESHOLD = 28;
/** A limb zone counts as moving once this share of its pixels moved; smaller flickers are sensor noise. */
const MIN_MOVING_FRACTION = 0.02;
/** A limb zone with this share of moving pixels is at full strength. */
const FULL_STRENGTH_FRACTION = 0.12;
/** The head and body only slide the torso when this much of them moves: arms waving at the edges are too thin to count. */
const TORSO_MIN_MOVING_FRACTION = 0.05;
/** Below this strength a limb is treated as still, so one old movement does not hold it up forever. */
const ENGAGED_STRENGTH = 0.25;
const STRENGTH_DECAY_SEC = 0.3;
const DEFAULT_FRAME_SEC = 1 / 30;
const MAX_FRAME_SEC = 0.5;

/** Limbs that are not moving are still reported (at a resting spot) so the games always see a framed body. */
const REST_VISIBILITY = 0.6;
const MOVING_VISIBILITY = 0.9;

const REST = {
  headY: 0.15,
  shoulderY: 0.3,
  hipY: 0.56,
  kneeY: 0.72,
  ankleY: 0.88,
  wristY: 0.56,
  shoulderHalfWidth: 0.1,
  hipHalfWidth: 0.06,
  kneeHalfWidth: 0.07,
  ankleHalfWidth: 0.07,
  wristHalfWidth: 0.17,
} as const;
const LIFTED_KNEE_Y = 0.48;
const FOOT_Y_RANGE = { min: 0.7, max: 0.95 } as const;
const TORSO_X_RANGE = { min: 0.2, max: 0.8 } as const;

type LimbZone = "leftHand" | "rightHand" | "leftFoot" | "rightFoot";
type BodyZone = "head" | "torso";
type ZoneName = LimbZone | BodyZone;
type Side = "left" | "right";

interface ZoneBounds {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

/**
 * Six regions of the MIRRORED picture (x already flipped, so "left" is the left of the screen the player faces).
 * The hand zones split the frame down the middle so a hand raised above the head still belongs to its own side.
 */
const ZONES: Record<ZoneName, ZoneBounds> = {
  leftHand: { x0: 0, x1: 0.5, y0: 0, y1: 0.55 },
  rightHand: { x0: 0.5, x1: 1, y0: 0, y1: 0.55 },
  head: { x0: 0.2, x1: 0.8, y0: 0, y1: 0.3 },
  torso: { x0: 0.1, x1: 0.9, y0: 0.3, y1: 0.7 },
  leftFoot: { x0: 0.05, x1: 0.5, y0: 0.62, y1: 1 },
  rightFoot: { x0: 0.5, x1: 0.95, y0: 0.62, y1: 1 },
};
const ZONE_NAMES = Object.keys(ZONES) as ZoneName[];
const LIMB_ZONES: readonly LimbZone[] = ["leftHand", "rightHand", "leftFoot", "rightFoot"];

interface ZoneMeasure {
  area: number;
  /** Moving pixels in the zone. */
  count: number;
  /** Where the moving pixels are on average, in mirrored normalized coordinates. Zero when nothing moved. */
  x: number;
  y: number;
}

/** The slice of a 2D canvas context the tracker reads video frames through. */
export type MotionContext = Pick<CanvasRenderingContext2D, "drawImage" | "getImageData">;

export interface MotionFallbackOptions {
  /** Replaces the offscreen canvas, so frame sampling can be exercised without a browser canvas. */
  createContext?: () => MotionContext | null;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function lerp(from: number, to: number, amount: number): number {
  return from + (to - from) * amount;
}

function point(x: number, y: number, visibility: number): Landmark2D {
  return { x, y, visibility };
}

function createOffscreenContext(): MotionContext | null {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = MOTION_WIDTH;
  canvas.height = MOTION_HEIGHT;
  return canvas.getContext("2d", { willReadFrequently: true });
}

/**
 * A camera tracker with no downloads: it compares each video frame with the last one on a tiny 64 x 48 picture and
 * reads where the movement is. Movement in the upper corners drives the hands, the lower corners drive the feet and
 * knees, and movement across the middle slides the torso from side to side. It cannot see a squat or a jump, but it
 * keeps the games playable when the pose model cannot load.
 */
export class MotionFallbackTracker implements PoseTracker {
  readonly source = "motion_fallback" as const;
  private readonly createContext: () => MotionContext | null;
  private context: MotionContext | null = null;
  private contextUnavailable = false;
  private readonly smoother = new PoseSmoother();
  private latest: BodyPose | null = null;
  private lastVideoTime = Number.NEGATIVE_INFINITY;

  private previousLuma: Uint8Array | null = null;
  private previousWidth = 0;
  private previousHeight = 0;
  private lastNowMs: number | null = null;
  private torsoX = 0.5;
  private readonly strength: Record<LimbZone, number> = { leftHand: 0, rightHand: 0, leftFoot: 0, rightFoot: 0 };
  /** Where each limb zone last saw movement. */
  private readonly anchor: Record<LimbZone, { x: number; y: number }> = {
    leftHand: { x: 0.25, y: 0.3 },
    rightHand: { x: 0.75, y: 0.3 },
    leftFoot: { x: 0.3, y: 0.85 },
    rightFoot: { x: 0.7, y: 0.85 },
  };

  constructor(options: MotionFallbackOptions = {}) {
    this.createContext = options.createContext ?? createOffscreenContext;
  }

  /** Samples the video (once per new camera frame) and returns the latest pose, which is `null` until two frames were seen. */
  detect(video: HTMLVideoElement | null, nowMs: number): BodyPose | null {
    if (!video || video.readyState < 2) return this.latest;
    if (video.currentTime === this.lastVideoTime) return this.latest;
    this.lastVideoTime = video.currentTime;

    try {
      if (!this.context && !this.contextUnavailable) {
        this.context = this.createContext();
        this.contextUnavailable = !this.context;
      }
      if (!this.context) return this.latest;
      this.context.drawImage(video, 0, 0, MOTION_WIDTH, MOTION_HEIGHT);
      const frame = this.context.getImageData(0, 0, MOTION_WIDTH, MOTION_HEIGHT);
      this.latest = this.detectFromFrame(frame.data, MOTION_WIDTH, MOTION_HEIGHT, nowMs);
    } catch {
      // A frame that cannot be read (for example a video that just stopped) is skipped.
    }
    return this.latest;
  }

  /**
   * The pure core: compares an RGBA frame (raw camera orientation, not mirrored) with the previous one.
   * Returns `null` for the first frame, which only becomes the baseline, and for frames that cannot be read.
   */
  detectFromFrame(rgba: Uint8ClampedArray, width: number, height: number, nowMs: number): BodyPose | null {
    if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0 || rgba.length < width * height * 4) return null;

    const luma = new Uint8Array(width * height);
    for (let index = 0; index < luma.length; index += 1) {
      const offset = index * 4;
      luma[index] = (77 * (rgba[offset] ?? 0) + 150 * (rgba[offset + 1] ?? 0) + 29 * (rgba[offset + 2] ?? 0)) >> 8;
    }

    const previous = this.previousLuma;
    const sameSize = this.previousWidth === width && this.previousHeight === height;
    this.previousLuma = luma;
    this.previousWidth = width;
    this.previousHeight = height;
    if (!previous || !sameSize) return null;

    const moving = new Uint8Array(luma.length);
    for (let index = 0; index < luma.length; index += 1) {
      moving[index] = Math.abs((luma[index] ?? 0) - (previous[index] ?? 0)) > LUMA_DELTA_THRESHOLD ? 1 : 0;
    }

    const zones = this.measureZones(moving, width, height);
    this.updateLimbs(zones, this.frameSeconds(nowMs));
    this.updateTorso(zones);

    this.latest = this.smoother.update(this.buildLandmarks(), Number.isFinite(nowMs) ? nowMs : 0, "motion_fallback", false);
    return this.latest;
  }

  dispose(): void {
    this.context = null;
    this.previousLuma = null;
    this.latest = null;
    this.smoother.reset();
  }

  private frameSeconds(nowMs: number): number {
    const previous = this.lastNowMs;
    if (Number.isFinite(nowMs)) this.lastNowMs = nowMs;
    if (previous === null || !Number.isFinite(nowMs)) return DEFAULT_FRAME_SEC;
    return clamp((nowMs - previous) / 1000, 0, MAX_FRAME_SEC);
  }

  /** Counts moving pixels per zone and where they are. The camera picture is flipped here, so x is already mirrored. */
  private measureZones(moving: Uint8Array, width: number, height: number): Record<ZoneName, ZoneMeasure> {
    const measures = {} as Record<ZoneName, ZoneMeasure>;
    for (const name of ZONE_NAMES) {
      const zone = ZONES[name];
      let area = 0;
      let count = 0;
      let sumX = 0;
      let sumY = 0;
      for (let row = 0; row < height; row += 1) {
        const y = (row + 0.5) / height;
        if (y < zone.y0 || y >= zone.y1) continue;
        for (let column = 0; column < width; column += 1) {
          const x = 1 - (column + 0.5) / width;
          if (x < zone.x0 || x >= zone.x1) continue;
          area += 1;
          if (moving[row * width + column]) {
            count += 1;
            sumX += x;
            sumY += y;
          }
        }
      }
      measures[name] = { area, count, x: count > 0 ? sumX / count : 0, y: count > 0 ? sumY / count : 0 };
    }
    return measures;
  }

  private updateLimbs(zones: Record<ZoneName, ZoneMeasure>, dtSec: number): void {
    const decay = Math.exp(-dtSec / STRENGTH_DECAY_SEC);
    for (const name of LIMB_ZONES) {
      const zone = zones[name];
      const fraction = zone.area > 0 ? zone.count / zone.area : 0;
      const moved = fraction >= MIN_MOVING_FRACTION;
      const level = moved ? Math.min(1, fraction / FULL_STRENGTH_FRACTION) : 0;
      this.strength[name] = Math.max(level, this.strength[name] * decay);
      if (moved) this.anchor[name] = { x: zone.x, y: zone.y };
    }
  }

  /** The torso follows where the movement across the head and body is, and stays put when everything is still. */
  private updateTorso(zones: Record<ZoneName, ZoneMeasure>): void {
    const { head, torso } = zones;
    const count = head.count + torso.count;
    if (count === 0 || count / Math.max(1, head.area + torso.area) < TORSO_MIN_MOVING_FRACTION) return;
    const x = (head.x * head.count + torso.x * torso.count) / count;
    this.torsoX = clamp(x, TORSO_X_RANGE.min, TORSO_X_RANGE.max);
  }

  private buildLandmarks(): RawPoseLandmarks {
    const cx = this.torsoX;
    const leftShoulder = point(cx - REST.shoulderHalfWidth, REST.shoulderY, REST_VISIBILITY);
    const rightShoulder = point(cx + REST.shoulderHalfWidth, REST.shoulderY, REST_VISIBILITY);
    return {
      nose: point(cx, REST.headY, REST_VISIBILITY),
      leftShoulder,
      rightShoulder,
      leftHip: point(cx - REST.hipHalfWidth, REST.hipY, REST_VISIBILITY),
      rightHip: point(cx + REST.hipHalfWidth, REST.hipY, REST_VISIBILITY),
      ...this.buildSide("left", cx, leftShoulder),
      ...this.buildSide("right", cx, rightShoulder),
    };
  }

  private buildSide(side: Side, cx: number, shoulder: Landmark2D): RawPoseLandmarks {
    const sign = side === "left" ? -1 : 1;
    const handZone: LimbZone = side === "left" ? "leftHand" : "rightHand";
    const footZone: LimbZone = side === "left" ? "leftFoot" : "rightFoot";

    const handMoving = this.strength[handZone] >= ENGAGED_STRENGTH;
    const handBounds = ZONES[handZone];
    const handAnchor = this.anchor[handZone];
    const wrist = handMoving
      ? point(clamp(handAnchor.x, handBounds.x0, handBounds.x1), clamp(handAnchor.y, handBounds.y0, handBounds.y1), MOVING_VISIBILITY)
      : point(cx + sign * REST.wristHalfWidth, REST.wristY, REST_VISIBILITY);
    const elbow = point((shoulder.x + wrist.x) / 2, (shoulder.y + wrist.y) / 2, handMoving ? MOVING_VISIBILITY : REST_VISIBILITY);

    // How hard the leg zone is moving decides how high the knee is lifted, so marching in place reads as high knees.
    const lift = this.strength[footZone] >= ENGAGED_STRENGTH ? this.strength[footZone] : 0;
    const footBounds = ZONES[footZone];
    const footAnchor = this.anchor[footZone];
    const knee = point(cx + sign * REST.kneeHalfWidth, lerp(REST.kneeY, LIFTED_KNEE_Y, lift), lift > 0 ? MOVING_VISIBILITY : REST_VISIBILITY);
    const ankle =
      lift > 0
        ? point(clamp(footAnchor.x, footBounds.x0, footBounds.x1), clamp(footAnchor.y, FOOT_Y_RANGE.min, FOOT_Y_RANGE.max), MOVING_VISIBILITY)
        : point(cx + sign * REST.ankleHalfWidth, REST.ankleY, REST_VISIBILITY);

    return side === "left"
      ? { leftWrist: wrist, leftElbow: elbow, leftKnee: knee, leftAnkle: ankle }
      : { rightWrist: wrist, rightElbow: elbow, rightKnee: knee, rightAnkle: ankle };
  }
}
