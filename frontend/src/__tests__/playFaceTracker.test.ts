import { describe, expect, it, vi } from "vitest";

import { ExpressionDecoder, type FaceGesture, type FaceSample } from "../play/face/expressions";
import { loadFaceTracker } from "../play/face/faceTracker";
import { MEDIAPIPE_CDN_URL, MEDIAPIPE_WASM_URL } from "../play/pose/mediaPipeTracker";

const relaxed = { oo: 0.02, ee: 0.04, smile: 0.4, brows: 0.12 };
const smiling = { ...relaxed, smile: 0.8 };

function player(allowed: FaceGesture[]) {
  const decoder = new ExpressionDecoder(allowed);
  const events: FaceGesture[] = [];
  let time = 0;
  const hold = (strengths: FaceSample["strengths"] | null, frames = 18) => {
    let update;
    for (let i = 0; i < frames; i++) {
      time += 40;
      update = decoder.update(strengths && { timestampMs: time, strengths }, time);
      if (update.gesture !== null) events.push(update.gesture);
    }
    return update!;
  };
  return { hold, events };
}

describe("ExpressionDecoder", () => {
  it("settles a held smile and its release once, relative to a nonzero personal neutral", () => {
    const { hold, events } = player(["smile", "rest"]);
    expect(hold(relaxed, 1).framing).toBe("calibrating");
    expect(hold(relaxed).framing).toBe("ready");
    hold(smiling, 1); // A twitch, not a held action.
    hold(relaxed);
    hold(smiling);
    hold({ ...relaxed, smile: 0.55 }); // Between release and activation.
    hold(smiling);
    hold(relaxed);
    expect(events).toEqual(["smile", "rest"]);
  });

  it("pauses on loss and reacquisition while smiling; returning to neutral silently rearms", () => {
    const { hold, events } = player(["smile", "rest"]);
    hold(relaxed);
    hold(smiling);
    expect(events.splice(0)).toEqual(["smile"]);
    expect(hold(null).framing).toBe("missing");
    expect(hold(smiling).framing).toBe("calibrating");
    expect(hold(relaxed).framing).toBe("ready");
    expect(events).toEqual([]);
    hold(smiling);
    hold(relaxed);
    expect(events).toEqual(["smile", "rest"]);
  });

  it("ignores an ee action outside a smile game's vocabulary but can silently rearm", () => {
    const { hold, events } = player(["smile"]);
    hold(relaxed);
    hold({ ...relaxed, ee: 0.85 });
    expect(events).toEqual([]);
    hold(smiling);
    hold(relaxed);
    hold(smiling);
    expect(events).toEqual(["smile", "smile"]);
  });

  it("can settle rounded lips, spread lips and brow lifts on successive fresh frames", () => {
    const { hold, events } = player(["oo", "ee", "brows", "rest"]);
    hold(relaxed);
    hold({ ...relaxed, oo: 0.85 });
    hold({ ...relaxed, ee: 0.75 });
    hold({ ...relaxed, brows: 0.9 });
    hold(relaxed);
    expect(events).toEqual(["oo", "ee", "brows", "rest"]);
  });

  it("does not repeat a held smile when only the competing brow lift releases", () => {
    const { hold, events } = player(["smile", "brows", "rest"]);
    const neutral = { ...relaxed, smile: 0, brows: 0 };
    const smile = { ...neutral, smile: 0.5 };
    hold(neutral);
    hold(smile);
    hold({ ...smile, brows: 0.8 });
    hold(smile);
    expect(events).toEqual(["smile", "brows"]);
    hold(neutral, 1); // A twitch does not rearm the smile.
    hold(smile);
    hold({ ...neutral, brows: 0.15 }); // Release smile, but not a whole-face rest.
    hold(smile);
    hold(neutral);
    expect(events).toEqual(["smile", "brows", "smile", "rest"]);
  });

  it("ignores raised brows for smile-game releases, but not for setup or reacquisition", () => {
    const { hold, events } = player(["smile", "rest"]);
    const browsUp = { ...relaxed, brows: 0.8 };
    for (let i = 0; i < 16; i++) expect(hold(i % 2 ? browsUp : relaxed, 1).framing).toBe("calibrating");
    hold(relaxed);
    for (let turn = 0; turn < 2; turn++) {
      hold({ ...smiling, brows: 0.8 });
      hold(browsUp);
    }
    expect(events.splice(0)).toEqual(["smile", "rest", "smile", "rest"]);
    hold(null);
    expect(hold(browsUp).framing).toBe("calibrating");
    expect(hold(relaxed).framing).toBe("ready");
    expect(events).toEqual([]);
  });

  it("does not turn competing lip shapes into toggles when neither clearly leads", () => {
    const { hold, events } = player(["oo", "ee"]);
    hold(relaxed);
    hold({ ...relaxed, oo: 0.8 });
    hold({ ...relaxed, oo: 0.78, ee: 0.82 });
    hold({ ...relaxed, oo: 0.8 });
    expect(events).toEqual(["oo"]);
  });

  it("waits for a stable relaxed calibration window instead of averaging across motion", () => {
    const { hold } = player(["smile"]);
    for (let i = 0; i < 20; i++) expect(hold(i % 2 ? relaxed : smiling, 1).framing).toBe("calibrating");
    expect(hold(relaxed).framing).toBe("ready");
  });

  it("does not calibrate or settle from a frozen frame and marks stale input explicitly", () => {
    const decoder = new ExpressionDecoder(["smile", "rest"]);
    const frame = { timestampMs: 0, strengths: relaxed };
    for (let t = 0; t <= 1000; t += 20) {
      expect(decoder.update(frame, t).framing).not.toBe("ready");
    }
    for (let t = 1040; t <= 2000; t += 40) decoder.update({ ...frame, timestampMs: t }, t);
    const onset = { timestampMs: 2040, strengths: smiling };
    for (let t = 2040; t <= 3040; t += 20) expect(decoder.update(onset, t).gesture).toBeNull();
    expect(decoder.update(onset, 3080)).toEqual({ framing: "stale", gesture: null });
    expect(decoder.update({ ...onset, timestampMs: 3120 }, 3120).framing).toBe("calibrating");
  });

  it("treats a gap between fresh observations as loss even without a render tick during the gap", () => {
    const decoder = new ExpressionDecoder(["smile"]);
    for (let t = 0; t <= 1000; t += 40) decoder.update({ timestampMs: t, strengths: relaxed }, t);
    decoder.update({ timestampMs: 1040, strengths: smiling }, 1040);
    for (let t = 3000; t <= 4000; t += 40) {
      expect(decoder.update({ timestampMs: t, strengths: smiling }, t)).toEqual({ framing: "calibrating", gesture: null });
    }
  });

  it("reports categorical livePose and needsRelax via liveStatus without changing update() output", () => {
    const decoder = new ExpressionDecoder(["smile", "rest"]);
    expect(decoder.liveStatus()).toEqual({ livePose: null, needsRelax: false });

    let time = 0;
    const feed = (strengths: FaceSample["strengths"] | null, frames = 18) => {
      for (let i = 0; i < frames; i++) {
        time += 40;
        decoder.update(strengths && { timestampMs: time, strengths }, time);
      }
    };

    // Calibrating -> null status
    feed(relaxed, 1);
    expect(decoder.liveStatus()).toEqual({ livePose: null, needsRelax: false });

    // Ready & relaxed -> livePose: "rest", needsRelax: false
    feed(relaxed, 18);
    expect(decoder.liveStatus()).toEqual({ livePose: "rest", needsRelax: false });

    // Smile held -> latched, so livePose: "smile", needsRelax: true
    feed(smiling, 10);
    expect(decoder.liveStatus()).toEqual({ livePose: "smile", needsRelax: true });

    // Relaxed again -> latch clears
    feed(relaxed, 10);
    expect(decoder.liveStatus()).toEqual({ livePose: "rest", needsRelax: false });

    // Missing face -> clears live status
    feed(null, 1);
    expect(decoder.liveStatus()).toEqual({ livePose: null, needsRelax: false });
  });
});

const modelScores = {
  mouthPucker: 0.25, mouthFunnel: 0.75, mouthStretchLeft: 0.5, mouthStretchRight: 0.25,
  mouthSmileLeft: 1, mouthSmileRight: 0.75, browInnerUp: 0.125, browOuterUpLeft: 0.75, browOuterUpRight: 0.25,
};
const result = (scores: Record<string, number>) => ({
  faceBlendshapes: [{ categories: Object.entries(scores).map(([categoryName, score]) => ({ categoryName, score })) }],
});

function stubVision() {
  const detectForVideo = vi.fn((_video: HTMLVideoElement, _ms: number) => result(modelScores));
  const close = vi.fn();
  const createFromOptions = vi.fn(async (_fileset: unknown, _options: unknown) => ({ detectForVideo, close }));
  const forVisionTasks = vi.fn(async () => ({}));
  const importModule = vi.fn(async () => ({ FilesetResolver: { forVisionTasks }, FaceLandmarker: { createFromOptions } }));
  return { importModule, createFromOptions, forVisionTasks, detectForVideo, close };
}

const video = (frames: number, readyState = 4) => ({
  currentTime: frames / 25, readyState,
  getVideoPlaybackQuality: () => ({ totalVideoFrames: frames, droppedVideoFrames: 0 }),
} as HTMLVideoElement);

describe("on-device FaceLandmarker adapter", () => {
  it("loads the pinned video-only model and extracts just the first face's normalized expression channels", async () => {
    const stub = stubVision();
    const tracker = await loadFaceTracker(stub);
    expect(stub.importModule).toHaveBeenCalledWith(MEDIAPIPE_CDN_URL);
    expect(stub.forVisionTasks).toHaveBeenCalledWith(MEDIAPIPE_WASM_URL);
    expect(stub.createFromOptions).toHaveBeenCalledWith({}, {
      runningMode: "VIDEO", numFaces: 1, outputFaceBlendshapes: true,
      baseOptions: {
        modelAssetPath: "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task",
        delegate: "GPU",
      },
    });
    stub.detectForVideo.mockReturnValueOnce({
      faceBlendshapes: [...result({ ...modelScores, mouthFunnel: 1.01 }).faceBlendshapes, ...result({}).faceBlendshapes],
    });
    const frame = video(1);
    expect(tracker.detect(frame, 42)).toEqual({ timestampMs: 42, strengths: { oo: 1, ee: 0.375, smile: 0.875, brows: 0.5 } });
    expect(stub.detectForVideo).toHaveBeenCalledWith(frame, 42);
    tracker.dispose();
    tracker.dispose();
    expect(stub.close).toHaveBeenCalledTimes(1);
    expect(tracker.detect(video(2), 82)).toBeNull();
    expect(stub.detectForVideo).toHaveBeenCalledTimes(1);
  });

  it("reuses the original timestamp for a duplicate frame and never returns cached input for missing video", async () => {
    const stub = stubVision();
    const tracker = await loadFaceTracker(stub);
    const frame = video(1);
    const first = tracker.detect(frame, 100);
    expect(first?.timestampMs).toBe(100);
    expect(tracker.detect(frame, 180)?.timestampMs).toBe(100);
    expect(tracker.detect(null, 220)).toBeNull();
    expect(tracker.detect(video(1, 1), 260)).toBeNull();
    expect(tracker.detect(frame, 300)).toBeNull();
    expect(stub.detectForVideo).toHaveBeenCalledTimes(1);
    expect(tracker.detect(video(2), 340)?.timestampMs).toBe(340);
  });

  it.each(["callback", "counter"] as const)("does not calibrate or settle from playback time when %s frames stop", async (mode) => {
    const stub = stubVision();
    stub.detectForVideo.mockReturnValue(result({ ...modelScores, mouthSmileLeft: 0, mouthSmileRight: 0 }));
    const tracker = await loadFaceTracker(stub);
    const decoder = new ExpressionDecoder(["smile"]);
    let presented = 0;
    let dropped = 0;
    let callback: VideoFrameRequestCallback | undefined;
    const frame = video(0);
    if (mode === "counter") {
      frame.getVideoPlaybackQuality = () => ({
        totalVideoFrames: presented + dropped, droppedVideoFrames: dropped,
      } as VideoPlaybackQuality);
    } else {
      frame.requestVideoFrameCallback = cb => { callback = cb; return 1; };
      frame.cancelVideoFrameCallback = () => { callback = undefined; };
    }
    const tick = (ms: number, newFrame = false) => {
      frame.currentTime = ms / 1000; // The playback clock advances even if the camera stalls.
      if (newFrame) {
        presented++;
        const cb = callback;
        callback = undefined;
        cb?.(ms, { presentationTime: ms, presentedFrames: presented } as VideoFrameCallbackMetadata);
      } else dropped++;
      return decoder.update(tracker.detect(frame, ms), ms);
    };
    tick(0);
    tick(40, true);
    for (let t = 80; t <= 480; t += 40) tick(t);
    expect.soft(tick(520)).toEqual({ framing: "stale", gesture: null });
    for (let t = 560; t < 1000; t += 40) tick(t, true);
    expect(tick(1000, true).framing).toBe("ready");

    stub.detectForVideo.mockReturnValue(result(modelScores));
    tick(1040, true);
    for (let t = 1080; t <= 1400; t += 40) expect(tick(t).gesture).toBeNull();
    expect(tick(1440)).toEqual({ framing: "stale", gesture: null });
    tracker.dispose();
    expect(callback).toBeUndefined();
  });

  it("returns no input when playback time is the only frame signal", async () => {
    const tracker = await loadFaceTracker(stubVision());
    const frame = { currentTime: 0, readyState: 4 } as HTMLVideoElement;
    for (let t = 0; t <= 500; t += 50) {
      frame.currentTime = t / 1000;
      expect(tracker.detect(frame, t)).toBeNull();
    }
    tracker.dispose();
  });

  it("returns no sample for absent, incomplete or failed inference and recovers on a later frame", async () => {
    const stub = stubVision();
    const tracker = await loadFaceTracker(stub);
    stub.detectForVideo.mockReturnValueOnce({ faceBlendshapes: [] })
      .mockReturnValueOnce(result({ jawOpen: 0.7 }))
      .mockReturnValueOnce(result({ ...modelScores, mouthSmileLeft: Number.NaN }))
      .mockImplementationOnce(() => { throw new Error("bad frame"); });
    for (let t = 1; t <= 4; t++) expect(tracker.detect(video(t), t)).toBeNull();
    expect(tracker.detect(video(5), 5)?.strengths.smile).toBe(0.875);
  });

  it("retries initialization on CPU, but surfaces a failure rather than substituting motion", async () => {
    const stub = stubVision();
    stub.createFromOptions.mockRejectedValueOnce(new Error("GPU unavailable"));
    const tracker = await loadFaceTracker(stub);
    expect(stub.createFromOptions).toHaveBeenNthCalledWith(2, {}, expect.objectContaining({
      baseOptions: expect.objectContaining({ delegate: "CPU" }),
    }));
    expect(tracker.detect(video(1), 10)?.strengths.ee).toBe(0.375);
    stub.createFromOptions.mockRejectedValue(new Error("model unavailable"));
    await expect(loadFaceTracker(stub)).rejects.toThrow("model unavailable");
  });
});
