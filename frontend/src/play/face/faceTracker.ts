import { MEDIAPIPE_CDN_URL, MEDIAPIPE_WASM_URL, type LoadMediaPipeOptions } from "../pose/mediaPipeTracker";
import type { FaceSample } from "./expressions";

const FACE_MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task";

export interface FaceTracker {
  detect(video: HTMLVideoElement | null, nowMs: number): FaceSample | null;
  dispose(): void;
}

interface Category {
  categoryName: string;
  score: number;
}

interface FaceLandmarker {
  detectForVideo(video: HTMLVideoElement, timestampMs: number): { faceBlendshapes: { categories: Category[] }[] };
  close(): void;
}

interface VisionModule {
  FilesetResolver: { forVisionTasks(wasmRoot: string): Promise<unknown> };
  FaceLandmarker: {
    createFromOptions(fileset: unknown, options: {
      baseOptions: { modelAssetPath: string; delegate: "GPU" | "CPU" };
      runningMode: "VIDEO"; numFaces: number; outputFaceBlendshapes: boolean;
    }): Promise<FaceLandmarker>;
  };
}

function toSample(categories: readonly Category[] | undefined, timestampMs: number): FaceSample | null {
  if (!categories?.length) return null;
  const scores = new Map<string, number>();
  for (const { categoryName, score } of categories) {
    if (Number.isFinite(score)) scores.set(categoryName, Math.min(1, Math.max(0, score)));
  }
  // An incomplete result must not turn into zero strengths (a synthetic release).
  const value = (name: string) => scores.get(name) ?? NaN;
  const pair = (name: string) => (value(`${name}Left`) + value(`${name}Right`)) / 2;
  const strengths = {
    oo: Math.max(value("mouthPucker"), value("mouthFunnel")),
    ee: pair("mouthStretch"),
    smile: pair("mouthSmile"),
    brows: Math.max(value("browInnerUp"), pair("browOuterUp")),
  };
  return Object.values(strengths).every(Number.isFinite) ? { timestampMs, strengths } : null;
}

const SLOW_FACE_MS = 25;
const MAX_FACE_COOLDOWN_MS = 140;

function track(model: FaceLandmarker): FaceTracker {
  let landmarker: FaceLandmarker | null = model;
  let source: HTMLVideoElement | null = null;
  let frameRequest: number | null = null;
  let lastPresentedCount = 0;
  let lastInferenceMs = -Infinity;
  let lastRunAtMs = -Infinity;
  let cooldownMs = 0;
  let latest: FaceSample | null = null;

  function cancelFrame() {
    if (frameRequest !== null) source?.cancelVideoFrameCallback(frameRequest);
    frameRequest = null;
  }

  function infer(video: HTMLVideoElement, timestampMs: number) {
    if (!landmarker || video.readyState < 2 || !Number.isFinite(timestampMs)) {
      latest = null;
      return;
    }
    if (cooldownMs > 0 && timestampMs - lastRunAtMs < cooldownMs) return;
    lastRunAtMs = timestampMs;
    lastInferenceMs = Math.max(Math.floor(timestampMs), lastInferenceMs + 1);
    const t0 = typeof performance !== "undefined" && typeof performance.now === "function" ? performance.now() : Date.now();
    try {
      const result = landmarker.detectForVideo(video, lastInferenceMs);
      latest = toSample(result.faceBlendshapes[0]?.categories, timestampMs);
      const spent = (typeof performance !== "undefined" && typeof performance.now === "function" ? performance.now() : Date.now()) - t0;
      cooldownMs = spent > SLOW_FACE_MS ? Math.min(MAX_FACE_COOLDOWN_MS, spent * 1.6) : 0;
    } catch {
      cooldownMs = 0;
      latest = null;
    }
  }

  return {
    detect(video, nowMs) {
      if (!landmarker || !video || video.readyState < 2 || !Number.isFinite(nowMs)) {
        cancelFrame();
        latest = null;
        return null;
      }
      if (video !== source) {
        cancelFrame();
        source = video;
        lastPresentedCount = 0;
        latest = null;
      }
      if (typeof video.requestVideoFrameCallback === "function") {
        if (frameRequest === null) {
          frameRequest = video.requestVideoFrameCallback((_now, { presentationTime }) => {
            frameRequest = null;
            infer(video, presentationTime);
          });
        }
      } else {
        const quality = video.getVideoPlaybackQuality?.();
        const presented = quality ? quality.totalVideoFrames - quality.droppedVideoFrames : 0;
        if (!Number.isFinite(presented) || presented <= 0) latest = null;
        else if (presented !== lastPresentedCount) infer(video, nowMs);
        lastPresentedCount = presented;
      }
      return latest;
    },
    dispose() {
      cancelFrame();
      source = null;
      const active = landmarker;
      landmarker = null;
      latest = null;
      active?.close();
    },
  };
}

/** Call only after camera opt-in. Downloads static assets, never sends frame data. */
export async function loadFaceTracker(options: LoadMediaPipeOptions = {}): Promise<FaceTracker> {
  const load = options.importModule ?? ((url: string) => import(/* @vite-ignore */ url));
  const vision = await load(MEDIAPIPE_CDN_URL) as Partial<VisionModule> | null;
  if (!vision?.FilesetResolver?.forVisionTasks || !vision.FaceLandmarker?.createFromOptions) {
    throw new Error("The face library did not load correctly");
  }
  const fileset = await vision.FilesetResolver.forVisionTasks(MEDIAPIPE_WASM_URL);
  const { FaceLandmarker } = vision;
  const create = (delegate: "GPU" | "CPU") => FaceLandmarker.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: FACE_MODEL_URL, delegate },
    runningMode: "VIDEO",
    numFaces: 1,
    outputFaceBlendshapes: true,
  });
  let model: FaceLandmarker;
  try {
    model = await create("GPU");
  } catch {
    model = await create("CPU");
  }
  return track(model);
}
