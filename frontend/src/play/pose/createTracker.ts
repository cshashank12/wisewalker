import type { BodyPose, PoseSource } from "../types";
import { loadMediaPipeTracker } from "./mediaPipeTracker";
import { MotionFallbackTracker } from "./motionFallback";

/** Anything that can turn the current camera (or keyboard) state into a `BodyPose`. */
export interface PoseTracker {
  readonly source: PoseSource;
  /**
   * Called once per animation frame. Implementations may return the pose they computed for an earlier video frame
   * when no new frame is ready, so the stage can keep drawing at full speed. `video` may be `null` (Practice Mode).
   */
  detect(video: HTMLVideoElement | null, nowMs: number): BodyPose | null;
  dispose(): void;
}

export type MediaPipeLoader = () => Promise<PoseTracker>;

export const DEFAULT_TRACKER_TIMEOUT_MS = 8000;

export interface CreateCameraTrackerOptions {
  /** How long the camera tracker may take to load before the motion fallback takes over. */
  timeoutMs?: number;
  loader?: MediaPipeLoader;
  /** Aborting (for example when the stage closes while loading) hands back the fallback and disposes a late tracker. */
  signal?: AbortSignal;
}

function disposeQuietly(tracker: PoseTracker): void {
  try {
    tracker.dispose();
  } catch {
    // Nothing useful to do if a tracker that nobody will use fails to clean up.
  }
}

/**
 * Loads the best tracker available for a live camera. It never rejects: if the pose model cannot be loaded (offline,
 * blocked CDN, no WebGL or WebAssembly, or it simply takes too long), the dependency-free motion tracker is returned
 * instead. A tracker that finishes loading after the fallback was already chosen is disposed so it cannot leak.
 */
export function createCameraTracker(options: CreateCameraTrackerOptions = {}): Promise<PoseTracker> {
  const { timeoutMs = DEFAULT_TRACKER_TIMEOUT_MS, loader = loadMediaPipeTracker, signal } = options;

  return new Promise<PoseTracker>((resolve) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const finish = (tracker: PoseTracker): void => {
      settled = true;
      if (timer !== undefined) clearTimeout(timer);
      signal?.removeEventListener("abort", useFallback);
      resolve(tracker);
    };
    function useFallback(): void {
      if (!settled) finish(new MotionFallbackTracker());
    }

    if (signal?.aborted) {
      useFallback();
      return;
    }
    signal?.addEventListener("abort", useFallback, { once: true });
    timer = setTimeout(useFallback, timeoutMs);

    let loading: Promise<PoseTracker>;
    try {
      loading = Promise.resolve(loader());
    } catch {
      useFallback();
      return;
    }
    loading.then(
      (tracker) => {
        if (settled) disposeQuietly(tracker);
        else finish(tracker);
      },
      useFallback,
    );
  });
}

/** Stops every track of a camera stream so the camera light goes off. Safe for `null` and for tracks that fail to stop. */
export function stopMediaStream(stream: MediaStream | null | undefined): void {
  if (!stream) return;
  for (const track of stream.getTracks()) {
    try {
      track.stop();
    } catch {
      // Keep going: the remaining tracks still have to be released.
    }
  }
}
