import type { KneeSpans, Landmark2D, RawPoseLandmarks } from "../types";
import { MIN_LANDMARK_VISIBILITY } from "./poseSmoothing";

export function inView(point: Landmark2D | null | undefined): point is Landmark2D {
  return !!point && Number.isFinite(point.visibility) && point.visibility >= MIN_LANDMARK_VISIBILITY &&
    point.x >= 0 && point.x <= 1 && point.y >= 0 && point.y <= 1;
}

export function kneeSpans({ leftShoulder, rightShoulder, leftHip, leftKnee, rightHip, rightKnee }: RawPoseLandmarks): KneeSpans | null {
  if (!inView(leftShoulder) || !inView(rightShoulder) || !inView(leftHip) || !inView(rightHip) ||
      !inView(leftKnee) || !inView(rightKnee)) return null;
  const leftTorso = leftHip.y - leftShoulder.y, rightTorso = rightHip.y - rightShoulder.y;
  // Don't amplify jitter from collapsed or inverted landmarks into a low step.
  if (Math.min(leftTorso, rightTorso) < 0.05) return null;
  // Width follows camera distance without turning a shoulder dip into movement of both knees.
  const bodyWidth = Math.max(Math.abs(leftShoulder.x - rightShoulder.x), Math.abs(leftHip.x - rightHip.x));
  if (bodyWidth < 0.05) return null;
  return { left: (leftKnee.y - leftHip.y) / bodyWidth, right: (rightKnee.y - rightHip.y) / bodyWidth };
}
