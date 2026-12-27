import { LANDMARK_KEYS, MAX_POSE_AGE_MS, type BodyPose, type LandmarkKey, type RawPoseLandmarks } from "../types";
import { kneeSpans } from "./bodyMeasurements";
import type { PoseTracker } from "./createTracker";
import { PoseSmoother } from "./poseSmoothing";

export const MEDIAPIPE_CDN_URL = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/vision_bundle.mjs";
export const MEDIAPIPE_WASM_URL = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/wasm";
export const MEDIAPIPE_MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task";

/** Indices into the model's 33 body landmarks. */
const MEDIAPIPE_INDEX: Record<LandmarkKey, number> = {
  nose: 0,
  leftShoulder: 11,
  rightShoulder: 12,
  leftElbow: 13,
  rightElbow: 14,
  leftWrist: 15,
  rightWrist: 16,
  leftHip: 23,
  rightHip: 24,
  leftKnee: 25,
  rightKnee: 26,
  leftAnkle: 27,
  rightAnkle: 28,
};

/** `HTMLMediaElement.HAVE_CURRENT_DATA`: the video has a frame to look at. */
const HAVE_CURRENT_DATA = 2;

interface ModelLandmark {
  x: number;
  y: number;
  z?: number;
  visibility?: number;
}

/** The slice of the pose landmarker this tracker relies on. */
export interface PoseLandmarkerLike {
  detectForVideo(video: HTMLVideoElement, timestampMs: number): { landmarks: readonly (readonly ModelLandmark[])[] };
  close(): void;
}

interface VisionModule {
  FilesetResolver: { forVisionTasks(wasmRoot: string): Promise<unknown> };
  PoseLandmarker: {
    createFromOptions(
      fileset: unknown,
      options: { baseOptions: { modelAssetPath: string; delegate: "GPU" | "CPU" }; runningMode: "VIDEO"; numPoses: number },
    ): Promise<PoseLandmarkerLike>;
  };
}

export interface LoadMediaPipeOptions {
  /** Replaces the remote import, so the loader can be exercised without a network. */
  importModule?: (url: string) => Promise<unknown>;
}

/** Only throttle when a real inference call is slow enough to stall animations/input (e.g. mobile CPUs). */
const SLOW_INFERENCE_MS = 22;
const MAX_COOLDOWN_MS = 120;

function nowPerfMs(): number {
  return typeof performance !== "undefined" && typeof performance.now === "function" ? performance.now() : Date.now();
}

/** Wraps a loaded pose landmarker and turns its output into the shared mirrored `BodyPose`. */
export class MediaPipeTracker implements PoseTracker {
  readonly source = "mediapipe" as const;
  private landmarker: PoseLandmarkerLike | null;
  private readonly smoother = new PoseSmoother();
  private latest: BodyPose | null = null;
  private video: HTMLVideoElement | null = null;
  private frameRequest: number | null = null;
  private lastPresentedCount = 0;
  private lastVideoTime = Number.NEGATIVE_INFINITY;
  private lastTimestampMs = -1;
  private lastInferenceAtMs = -Infinity;
  private cooldownMs = 0;

  constructor(landmarker: PoseLandmarkerLike) {
    this.landmarker = landmarker;
  }

  detect(video: HTMLVideoElement | null, nowMs: number): BodyPose | null {
    if (!this.landmarker) return null;
    if (!video || video.readyState < HAVE_CURRENT_DATA) {
      this.cancelFrame();
      this.clearPose();
      return null;
    }
    if (video !== this.video) {
      this.cancelFrame();
      this.clearPose();
      this.video = video;
      this.lastPresentedCount = 0;
      this.lastVideoTime = -Infinity;
    }

    if (typeof video.requestVideoFrameCallback === "function") {
      if (this.frameRequest === null) {
        this.frameRequest = video.requestVideoFrameCallback((now, { presentationTime }) => {
          this.frameRequest = null;
          const age = now - presentationTime;
          if (video.readyState >= HAVE_CURRENT_DATA && age >= 0 && age <= MAX_POSE_AGE_MS) {
            if (this.cooldownMs === 0 || presentationTime - this.lastInferenceAtMs >= this.cooldownMs) {
              this.infer(video, presentationTime, true);
            }
          } else this.clearPose();
        });
      }
    } else if (typeof video.getVideoPlaybackQuality === "function") {
      const { totalVideoFrames, droppedVideoFrames } = video.getVideoPlaybackQuality();
      const presented = totalVideoFrames - droppedVideoFrames;
      if (!Number.isFinite(presented) || presented <= 0 || !Number.isFinite(nowMs)) this.clearPose();
      else if (presented !== this.lastPresentedCount && (this.cooldownMs === 0 || nowMs - this.lastInferenceAtMs >= this.cooldownMs)) {
        this.infer(video, nowMs, true);
      }
      this.lastPresentedCount = presented;
    } else if (video.currentTime !== this.lastVideoTime) {
      // Old browsers can still drive the avatar and other games, but their live clock cannot corroborate a knee lift.
      this.lastVideoTime = video.currentTime;
      if (this.cooldownMs === 0 || nowMs - this.lastInferenceAtMs >= this.cooldownMs) {
        this.infer(video, nowMs, false);
      }
    }
    if (this.latest && nowMs - this.latest.timestampMs > MAX_POSE_AGE_MS) this.clearPose();
    return this.latest;
  }

  private cancelFrame(): void {
    if (this.frameRequest !== null) this.video?.cancelVideoFrameCallback(this.frameRequest);
    this.frameRequest = null;
  }

  private clearPose(): void {
    this.latest = null;
    this.smoother.reset();
  }

  dispose(): void {
    this.cancelFrame();
    this.video = null;
    const landmarker = this.landmarker;
    this.landmarker = null;
    this.clearPose();
    if (!landmarker) return;
    try {
      landmarker.close();
    } catch {
      // Already closed or never fully started.
    }
  }

  /** MediaPipe throws when a timestamp repeats or goes backwards, so always move forward by at least 1 ms. */
  private nextTimestampMs(nowMs: number): number {
    const wanted = Number.isFinite(nowMs) ? Math.floor(nowMs) : this.lastTimestampMs + 1;
    this.lastTimestampMs = Math.max(wanted, this.lastTimestampMs + 1);
    return this.lastTimestampMs;
  }

  private infer(video: HTMLVideoElement, timestampMs: number, delivered: boolean): void {
    if (!this.landmarker) return;
    this.lastInferenceAtMs = timestampMs;
    const t0 = nowPerfMs();
    try {
      const result = this.landmarker.detectForVideo(video, this.nextTimestampMs(timestampMs));
      this.latest = this.toPose(result.landmarks[0], timestampMs, delivered);
      const spentMs = nowPerfMs() - t0;
      this.cooldownMs = spentMs > SLOW_INFERENCE_MS ? Math.min(MAX_COOLDOWN_MS, spentMs * 1.6) : 0;
    } catch {
      // One bad frame should not end the session: try again immediately on the next frame.
      this.cooldownMs = 0;
      this.clearPose();
    }
  }

  private toPose(points: readonly ModelLandmark[] | undefined, nowMs: number, delivered: boolean): BodyPose {
    const raw: RawPoseLandmarks = {};
    if (points) {
      for (const key of LANDMARK_KEYS) {
        const point = points[MEDIAPIPE_INDEX[key]];
        if (point) raw[key] = { x: point.x, y: point.y, visibility: typeof point.visibility === "number" ? point.visibility : 1 };
      }
    }
    const pose = this.smoother.update(raw, nowMs, "mediapipe", true);
    pose.observedKneeSpans = delivered ? kneeSpans(raw) : null;
    return pose;
  }
}

function isVisionModule(value: unknown): value is VisionModule {
  const module = value as Partial<VisionModule> | null | undefined;
  return typeof module?.FilesetResolver?.forVisionTasks === "function" && typeof module.PoseLandmarker?.createFromOptions === "function";
}

// The URL is only known at run time: `@vite-ignore` stops the offline build from trying to bundle the remote module.
const importFromCdn = (url: string): Promise<unknown> => import(/* @vite-ignore */ url);

/**
 * Downloads the pose model on demand (never at build or page load) and starts a pose tracker for live video.
 * Tries the GPU first and retries on the CPU when the GPU cannot be used. Rejects when anything cannot be loaded;
 * `createCameraTracker` turns that into the motion fallback.
 */
export async function loadMediaPipeTracker(options: LoadMediaPipeOptions = {}): Promise<PoseTracker> {
  const vision = await (options.importModule ?? importFromCdn)(MEDIAPIPE_CDN_URL);
  if (!isVisionModule(vision)) throw new Error("The pose library did not load correctly");

  const fileset = await vision.FilesetResolver.forVisionTasks(MEDIAPIPE_WASM_URL);
  const create = (delegate: "GPU" | "CPU") =>
    vision.PoseLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: MEDIAPIPE_MODEL_URL, delegate },
      runningMode: "VIDEO",
      numPoses: 1,
    });

  let landmarker: PoseLandmarkerLike;
  try {
    landmarker = await create("GPU");
  } catch {
    landmarker = await create("CPU");
  }
  return new MediaPipeTracker(landmarker);
}
