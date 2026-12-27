import { LANDMARK_KEYS, type BodyPose, type Landmark2D, type LandmarkKey, type PoseSource, type RawPoseLandmarks } from "../types";

export const SMOOTHING_ALPHA = 0.45;
export const MIN_LANDMARK_VISIBILITY = 0.45;

export interface PoseSmootherOptions {
  /** Weight of the newest frame in the exponential moving average (higher = snappier, lower = smoother). */
  alpha?: number;
  /** Landmarks seen with less confidence than this are treated as not seen. */
  minVisibility?: number;
}

function copy(point: Landmark2D | null): Landmark2D | null {
  return point ? { x: point.x, y: point.y, visibility: point.visibility } : null;
}

function isUsable(point: Landmark2D | null | undefined, minVisibility: number): point is Landmark2D {
  return !!point && Number.isFinite(point.x) && Number.isFinite(point.y) && Number.isFinite(point.visibility) && point.visibility >= minVisibility;
}

/** Midpoint of both sides, or the one visible side when only one is seen. */
function center(a: Landmark2D | null, b: Landmark2D | null): Landmark2D | null {
  if (a && b) return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, visibility: Math.min(a.visibility, b.visibility) };
  return copy(a ?? b);
}

/**
 * Turns raw tracker landmarks into the normalized `BodyPose` every game reads.
 *
 * Mirroring and sides: with `mirror = true` (the default, for a selfie view) each x becomes `1 - x`, but the
 * `left*` / `right*` names are kept as they come. Raw trackers name the subject's own left side "left", and that side
 * lands on the LEFT of the mirrored picture, just as in a mirror. So in the resulting pose, `left*` always means "the
 * left half of the screen the player is looking at": raising the real right hand moves `rightHand` on the right of the
 * screen, and a right-side target is hit by `rightHand` without any further flipping. Pass `mirror = false` for sources
 * that already produce mirrored coordinates (Practice Mode).
 */
export class PoseSmoother {
  readonly alpha: number;
  readonly minVisibility: number;
  private previous: Partial<Record<LandmarkKey, Landmark2D>> = {};

  constructor(options: PoseSmootherOptions = {}) {
    this.alpha = options.alpha ?? SMOOTHING_ALPHA;
    this.minVisibility = options.minVisibility ?? MIN_LANDMARK_VISIBILITY;
  }

  update(raw: RawPoseLandmarks, timestampMs: number, source: PoseSource, mirror = true): BodyPose {
    const next: Partial<Record<LandmarkKey, Landmark2D>> = {};
    const points = {} as Record<LandmarkKey, Landmark2D | null>;

    for (const key of LANDMARK_KEYS) {
      const seen = raw[key];
      if (!isUsable(seen, this.minVisibility)) {
        points[key] = null;
        continue;
      }

      const x = mirror ? 1 - seen.x : seen.x;
      const before = this.previous[key];
      // A point that just came back into view starts from where it is now instead of sliding in from where it was lost.
      const point: Landmark2D = before
        ? { x: before.x + this.alpha * (x - before.x), y: before.y + this.alpha * (seen.y - before.y), visibility: seen.visibility }
        : { x, y: seen.y, visibility: seen.visibility };
      next[key] = point;
      points[key] = copy(point);
    }
    this.previous = next;

    return {
      timestampMs,
      source,
      ...points,
      head: copy(points.nose),
      leftHand: copy(points.leftWrist),
      rightHand: copy(points.rightWrist),
      hipCenter: center(points.leftHip, points.rightHip),
      shoulderCenter: center(points.leftShoulder, points.rightShoulder),
      leftFoot: copy(points.leftAnkle),
      rightFoot: copy(points.rightAnkle),
    };
  }

  reset(): void {
    this.previous = {};
  }
}
