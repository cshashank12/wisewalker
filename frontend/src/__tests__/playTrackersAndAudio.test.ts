import { afterEach, describe, expect, it, vi } from "vitest";

import { PLAY_MUTED_STORAGE_KEY, createSoundEngine, readMutedPreference, writeMutedPreference } from "../play/audio/soundEffects";
import { evaluateFraming } from "../play/engines/calibration";
import { highKneesTargetLineY } from "../play/engines/adultHighKnees";
import { squatLines } from "../play/engines/adultSquats";
import { detectJumpTrigger } from "../play/engines/kidsBuddyJump";
import { SKY_ZONE_Y, FLOOR_ZONE_Y } from "../play/engines/kidsBubblePop";
import { createCameraTracker, stopMediaStream, type PoseTracker } from "../play/pose/createTracker";
import { KeyboardPoseController } from "../play/pose/keyboardPose";
import {
  MEDIAPIPE_CDN_URL,
  MEDIAPIPE_MODEL_URL,
  MEDIAPIPE_WASM_URL,
  MediaPipeTracker,
  loadMediaPipeTracker,
  type PoseLandmarkerLike,
} from "../play/pose/mediaPipeTracker";
import { MotionFallbackTracker } from "../play/pose/motionFallback";
import { DEFAULT_CALIBRATION, type GameSoundEvent } from "../play/types";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function fakeTracker() {
  const dispose = vi.fn<() => void>();
  const tracker: PoseTracker = { source: "mediapipe", detect: () => null, dispose };
  return Object.assign(tracker, { dispose });
}

describe("createCameraTracker (CDN failure and timeout fallback)", () => {
  it("resolves to the motion fallback when the loader rejects, instead of throwing", async () => {
    const tracker = await createCameraTracker({ loader: () => Promise.reject(new Error("offline")) });

    expect(tracker.source).toBe("motion_fallback");
    expect(tracker).toBeInstanceOf(MotionFallbackTracker);
    tracker.dispose();
  });

  it("resolves to the motion fallback when the loader throws synchronously", async () => {
    const tracker = await createCameraTracker({
      loader: () => {
        throw new Error("boom");
      },
    });

    expect(tracker.source).toBe("motion_fallback");
  });

  it("times out a loader that never settles and falls back to the motion tracker", async () => {
    vi.useFakeTimers();
    const pending = createCameraTracker({ timeoutMs: 8000, loader: () => new Promise<PoseTracker>(() => undefined) });

    await vi.advanceTimersByTimeAsync(7999);
    let settled = false;
    void pending.then(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(settled).toBe(false);

    await vi.advanceTimersByTimeAsync(1);
    const tracker = await pending;
    expect(tracker.source).toBe("motion_fallback");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("returns the loaded tracker when it arrives in time and leaves no timer running", async () => {
    vi.useFakeTimers();
    const loaded = fakeTracker();

    const tracker = await createCameraTracker({ loader: () => Promise.resolve(loaded) });

    expect(tracker).toBe(loaded);
    expect(loaded.dispose).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("clears the timeout timer when the loader fails fast", async () => {
    vi.useFakeTimers();

    await createCameraTracker({ loader: () => Promise.reject(new Error("offline")) });

    expect(vi.getTimerCount()).toBe(0);
  });

  it("disposes a tracker that finishes loading only after the timeout already fell back", async () => {
    vi.useFakeTimers();
    const late = fakeTracker();
    let release: (tracker: PoseTracker) => void = () => undefined;
    const pending = createCameraTracker({
      timeoutMs: 100,
      loader: () =>
        new Promise<PoseTracker>((resolve) => {
          release = resolve;
        }),
    });

    await vi.advanceTimersByTimeAsync(100);
    const tracker = await pending;
    expect(tracker.source).toBe("motion_fallback");

    release(late);
    await Promise.resolve();
    await Promise.resolve();
    expect(late.dispose).toHaveBeenCalledTimes(1);
  });

  it("falls back immediately for an already-aborted signal without calling the loader", async () => {
    const loader = vi.fn(() => Promise.resolve(fakeTracker()));
    const controller = new AbortController();
    controller.abort();

    const tracker = await createCameraTracker({ loader, signal: controller.signal });

    expect(tracker.source).toBe("motion_fallback");
    expect(loader).not.toHaveBeenCalled();
  });

  it("falls back on abort while loading and disposes the tracker that resolves afterwards", async () => {
    vi.useFakeTimers();
    const late = fakeTracker();
    let release: (tracker: PoseTracker) => void = () => undefined;
    const controller = new AbortController();
    const pending = createCameraTracker({
      signal: controller.signal,
      loader: () =>
        new Promise<PoseTracker>((resolve) => {
          release = resolve;
        }),
    });

    controller.abort();
    const tracker = await pending;
    expect(tracker.source).toBe("motion_fallback");
    expect(vi.getTimerCount()).toBe(0);

    release(late);
    await Promise.resolve();
    await Promise.resolve();
    expect(late.dispose).toHaveBeenCalledTimes(1);
  });
});

describe("stopMediaStream", () => {
  it("stops every track of the stream", () => {
    const tracks = [{ stop: vi.fn() }, { stop: vi.fn() }, { stop: vi.fn() }];
    const stream = { getTracks: () => tracks } as unknown as MediaStream;

    stopMediaStream(stream);

    for (const track of tracks) expect(track.stop).toHaveBeenCalledTimes(1);
  });

  it("keeps stopping the remaining tracks when one of them throws", () => {
    const second = { stop: vi.fn() };
    const stream = {
      getTracks: () => [
        {
          stop: () => {
            throw new Error("already gone");
          },
        },
        second,
      ],
    } as unknown as MediaStream;

    expect(() => stopMediaStream(stream)).not.toThrow();
    expect(second.stop).toHaveBeenCalledTimes(1);
  });

  it("is a safe no-op for a missing stream", () => {
    expect(() => stopMediaStream(null)).not.toThrow();
    expect(() => stopMediaStream(undefined)).not.toThrow();
  });
});

describe("KeyboardPoseController (Practice Mode)", () => {
  function settled(kb: KeyboardPoseController, nowMs: number) {
    return kb.detect(null, nowMs);
  }

  it("starts as a centered, fully visible standing body that the games accept", () => {
    const kb = new KeyboardPoseController();
    const pose = settled(kb, 0);

    expect(pose.source).toBe("practice");
    expect(kb.source).toBe("practice");
    expect(pose.hipCenter?.x).toBeCloseTo(0.5, 5);
    expect(pose.hipCenter?.y).toBeCloseTo(DEFAULT_CALIBRATION.standingHipY, 5);
    expect(pose.head!.y).toBeLessThan(pose.shoulderCenter!.y);
    expect(pose.shoulderCenter!.y).toBeLessThan(pose.hipCenter!.y);
    expect(pose.hipCenter!.y).toBeLessThan(pose.leftKnee!.y);
    expect(pose.leftKnee!.y).toBeLessThan(pose.leftFoot!.y);
    expect(pose.leftHand!.x).toBeLessThan(pose.rightHand!.x);
    expect(evaluateFraming(pose, ["hands", "torso", "knees", "feet"]).ready).toBe(true);
    expect(detectJumpTrigger(pose, DEFAULT_CALIBRATION)).toBe(false);
  });

  it("raises hips and ankles on Space for a real jump, then settles back", () => {
    const kb = new KeyboardPoseController();
    const rest = settled(kb, 0);

    kb.onKeyDown(" ");
    const jumping = settled(kb, 500);
    expect(jumping.hipCenter!.y).toBeLessThan(rest.hipCenter!.y - 0.08);
    expect(jumping.leftFoot!.y).toBeLessThan(rest.leftFoot!.y - 0.08);
    expect(jumping.rightFoot!.y).toBeLessThan(rest.rightFoot!.y - 0.08);
    expect(jumping.leftKnee!.y).toBeLessThan(rest.leftKnee!.y);
    expect(jumping.leftHand!.y).toBeLessThan(rest.leftHand!.y);
    expect(detectJumpTrigger(jumping, DEFAULT_CALIBRATION)).toBe(true);

    kb.onKeyUp(" ");
    const landed = settled(kb, 1500);
    expect(landed.hipCenter!.y).toBeCloseTo(rest.hipCenter!.y, 2);
    expect(detectJumpTrigger(landed, DEFAULT_CALIBRATION)).toBe(false);
  });

  it.each(["Space", "ArrowUp", "w"])("treats %s as a jump", (key) => {
    const kb = new KeyboardPoseController();
    settled(kb, 0);
    kb.onKeyDown(key);

    expect(detectJumpTrigger(settled(kb, 500), DEFAULT_CALIBRATION)).toBe(true);
  });

  it("still shows a jump when the key is tapped faster than one frame", () => {
    const kb = new KeyboardPoseController();
    settled(kb, 0);

    kb.onKeyDown("ArrowUp");
    kb.onKeyUp("ArrowUp");
    expect(detectJumpTrigger(settled(kb, 100), DEFAULT_CALIBRATION)).toBe(true);
    expect(detectJumpTrigger(settled(kb, 1500), DEFAULT_CALIBRATION)).toBe(false);
  });

  it.each(["ArrowDown", "s"])("lowers head and hips on %s to duck or squat", (key) => {
    const kb = new KeyboardPoseController();
    const rest = settled(kb, 0);

    kb.onKeyDown(key);
    const ducking = settled(kb, 600);

    expect(ducking.hipCenter!.y).toBeCloseTo(0.76, 1);
    expect(ducking.head!.y).toBeCloseTo(0.46, 1);
    expect(ducking.head!.y).toBeGreaterThan(rest.head!.y + 0.25);
    expect(ducking.hipCenter!.y).toBeGreaterThanOrEqual(squatLines(DEFAULT_CALIBRATION).targetLineY);
    expect(rest.hipCenter!.y).toBeLessThanOrEqual(squatLines(DEFAULT_CALIBRATION).standingLineY);
  });

  it("shifts the whole torso across the left, center and right lanes", () => {
    const kb = new KeyboardPoseController();
    expect(settled(kb, 0).hipCenter!.x).toBeCloseTo(0.5, 2);

    kb.onKeyDown("ArrowLeft");
    const left = settled(kb, 600);
    expect(left.hipCenter!.x).toBeCloseTo(0.24, 1);
    expect(left.head!.x).toBeCloseTo(0.24, 1);
    expect(left.shoulderCenter!.x).toBeCloseTo(0.24, 1);
    kb.onKeyUp("ArrowLeft");
    expect(settled(kb, 1500).hipCenter!.x).toBeCloseTo(0.5, 2);

    kb.onKeyDown("d");
    const right = settled(kb, 2100);
    expect(right.hipCenter!.x).toBeCloseTo(0.76, 1);
    expect(right.hipCenter!.x).toBeGreaterThan(left.hipCenter!.x + 0.4);
  });

  it("eases between lanes smoothly instead of teleporting", () => {
    const kb = new KeyboardPoseController();
    settled(kb, 0);
    kb.onKeyDown("a");

    const early = settled(kb, 16);
    expect(early.hipCenter!.x).toBeLessThan(0.5);
    expect(early.hipCenter!.x).toBeGreaterThan(0.3);
  });

  it("lets the most recent lateral key win when both are held", () => {
    const kb = new KeyboardPoseController();
    settled(kb, 0);
    kb.onKeyDown("ArrowLeft");
    kb.onKeyDown("ArrowRight");

    expect(settled(kb, 600).hipCenter!.x).toBeGreaterThan(0.6);
    kb.onKeyUp("ArrowRight");
    expect(settled(kb, 1200).hipCenter!.x).toBeLessThan(0.4);
  });

  it("raises the left and right hand overhead on Q and E", () => {
    const kb = new KeyboardPoseController();
    const rest = settled(kb, 0);

    kb.onKeyDown("q");
    const left = settled(kb, 600);
    expect(left.leftHand!.y).toBeLessThan(left.head!.y);
    expect(left.rightHand!.y).toBeCloseTo(rest.rightHand!.y, 2);

    kb.onKeyUp("q");
    kb.onKeyDown("e");
    const right = settled(kb, 1800);
    expect(right.rightHand!.y).toBeLessThan(right.head!.y);
    expect(right.leftHand!.y).toBeCloseTo(rest.leftHand!.y, 2);
  });

  it.each([
    ["1", "leftKnee"],
    ["j", "leftKnee"],
    ["2", "rightKnee"],
    ["k", "rightKnee"],
  ] as const)("lifts a knee high on %s (high-knee rhythm)", (key, side) => {
    const kb = new KeyboardPoseController();
    const rest = settled(kb, 0);
    const other = side === "leftKnee" ? "rightKnee" : "leftKnee";

    kb.onKeyDown(key);
    const lifted = settled(kb, 600);

    expect(lifted[side]!.y).toBeLessThanOrEqual(highKneesTargetLineY(DEFAULT_CALIBRATION.standingHipY));
    expect(lifted[other]!.y).toBeCloseTo(rest[other]!.y, 2);
    expect(rest[side]!.y).toBeGreaterThan(highKneesTargetLineY(DEFAULT_CALIBRATION.standingHipY) + 0.04);
  });

  it("kicks a foot out into the floor bubble zone on Z and C", () => {
    const kb = new KeyboardPoseController();
    const rest = settled(kb, 0);

    kb.onKeyDown("z");
    const left = settled(kb, 600);
    expect(left.leftFoot!.x).toBeLessThan(rest.leftFoot!.x - 0.15);
    expect(left.leftFoot!.y).toBeGreaterThanOrEqual(FLOOR_ZONE_Y.min);
    expect(left.leftFoot!.y).toBeLessThanOrEqual(FLOOR_ZONE_Y.max);
    expect(left.rightFoot!.x).toBeCloseTo(rest.rightFoot!.x, 2);

    kb.onKeyUp("z");
    kb.onKeyDown("c");
    const right = settled(kb, 1800);
    expect(right.rightFoot!.x).toBeGreaterThan(rest.rightFoot!.x + 0.15);
    expect(right.rightFoot!.y).toBeGreaterThanOrEqual(FLOOR_ZONE_Y.min);
  });

  it("moves the nearest hand to the pointer in the upper area", () => {
    const kb = new KeyboardPoseController();
    const rest = settled(kb, 0);

    kb.setPointer(0.2, 0.25);
    const pose = settled(kb, 16);
    expect(pose.leftHand!.x).toBeCloseTo(0.2, 5);
    expect(pose.leftHand!.y).toBeCloseTo(0.25, 5);
    expect(pose.leftWrist!.x).toBeCloseTo(0.2, 5);
    expect(pose.rightHand!.x).toBeCloseTo(rest.rightHand!.x, 5);
    expect(pose.rightHand!.y).toBeCloseTo(rest.rightHand!.y, 5);
    expect(pose.leftFoot!.y).toBeCloseTo(rest.leftFoot!.y, 5);
    expect(pose.leftHand!.y).toBeGreaterThanOrEqual(SKY_ZONE_Y.min);

    kb.setPointer(0.8, 0.3);
    expect(settled(kb, 32).rightHand).toMatchObject({ x: 0.8, y: 0.3 });
  });

  it("moves the nearest foot to the pointer in the lower area", () => {
    const kb = new KeyboardPoseController();
    const rest = settled(kb, 0);

    kb.setPointer(0.8, 0.78);
    const pose = settled(kb, 16);
    expect(pose.rightFoot!.x).toBeCloseTo(0.8, 5);
    expect(pose.rightFoot!.y).toBeCloseTo(0.78, 5);
    expect(pose.rightAnkle!.x).toBeCloseTo(0.8, 5);
    expect(pose.leftFoot!.x).toBeCloseTo(rest.leftFoot!.x, 5);
    expect(pose.rightHand!.y).toBeCloseTo(rest.rightHand!.y, 5);

    kb.setPointer(0.3, 0.62);
    expect(settled(kb, 32).leftFoot).toMatchObject({ x: 0.3, y: 0.62 });
  });

  it("clamps out-of-range pointers, ignores bad numbers and releases the pointer on clearPointer", () => {
    const kb = new KeyboardPoseController();
    const rest = settled(kb, 0);

    kb.setPointer(-2, 0.1);
    expect(settled(kb, 16).leftHand).toMatchObject({ x: 0, y: 0.1 });

    kb.setPointer(Number.NaN, 0.5);
    expect(settled(kb, 32).leftHand).toMatchObject({ x: 0, y: 0.1 });

    kb.clearPointer();
    expect(settled(kb, 600).leftHand!.y).toBeCloseTo(rest.leftHand!.y, 2);
  });

  it("reports whether a key drives the game and ignores unrelated keys", () => {
    const kb = new KeyboardPoseController();
    settled(kb, 0);

    expect(kb.onKeyDown("ArrowLeft")).toBe(true);
    expect(kb.onKeyDown("Tab")).toBe(false);
    expect(kb.onKeyDown("F5")).toBe(false);
    kb.onKeyUp("ArrowLeft");
    kb.onKeyUp("Tab");
  });

  it("reset() releases every key and the pointer, and dispose() leaves it usable", () => {
    const kb = new KeyboardPoseController();
    settled(kb, 0);
    kb.onKeyDown("ArrowLeft");
    kb.onKeyDown(" ");
    kb.onKeyDown("q");
    kb.setPointer(0.8, 0.78);
    settled(kb, 600);

    kb.reset();
    const pose = settled(kb, 700);
    expect(pose.hipCenter!.x).toBeCloseTo(0.5, 5);
    expect(pose.hipCenter!.y).toBeCloseTo(DEFAULT_CALIBRATION.standingHipY, 5);
    expect(pose.rightFoot!.x).toBeLessThan(0.6);

    kb.dispose();
    expect(() => settled(kb, 800)).not.toThrow();
  });
});

describe("MotionFallbackTracker (frame differencing)", () => {
  const W = 64;
  const H = 48;

  function frame(value = 0): Uint8ClampedArray {
    const data = new Uint8ClampedArray(W * H * 4);
    for (let index = 0; index < W * H; index += 1) {
      data[index * 4] = value;
      data[index * 4 + 1] = value;
      data[index * 4 + 2] = value;
      data[index * 4 + 3] = 255;
    }
    return data;
  }

  /** Paints a bright block in RAW camera pixels (the camera is not mirrored; the tracker mirrors it). */
  function withBlock(x0: number, y0: number, x1: number, y1: number, value = 255): Uint8ClampedArray {
    const data = frame(0);
    for (let y = y0; y < y1; y += 1) {
      for (let x = x0; x < x1; x += 1) {
        const index = (y * W + x) * 4;
        data[index] = value;
        data[index + 1] = value;
        data[index + 2] = value;
      }
    }
    return data;
  }

  function primed(): MotionFallbackTracker {
    const tracker = new MotionFallbackTracker();
    expect(tracker.detectFromFrame(frame(0), W, H, 0)).toBeNull();
    return tracker;
  }

  it("reports itself as the motion fallback source and needs a baseline frame first", () => {
    const tracker = new MotionFallbackTracker();

    expect(tracker.source).toBe("motion_fallback");
    expect(tracker.detectFromFrame(frame(0), W, H, 0)).toBeNull();
  });

  it("raises the mirrored left hand when the upper-left of the mirrored view moves", () => {
    const tracker = primed();

    // Raw upper-right is the upper-LEFT of the mirrored picture, where the user's left hand appears.
    const pose = tracker.detectFromFrame(withBlock(48, 4, 63, 20), W, H, 33)!;

    expect(pose.source).toBe("motion_fallback");
    expect(pose.timestampMs).toBe(33);
    expect(pose.leftHand!.y).toBeLessThan(0.4);
    expect(pose.leftHand!.x).toBeLessThan(0.3);
    expect(pose.leftHand!.visibility).toBeGreaterThanOrEqual(0.45);
    expect(pose.rightHand!.y).toBeGreaterThan(0.5);
    expect(pose.leftFoot!.y).toBeGreaterThan(0.8);
  });

  it("mirrors X so raw upper-left motion drives the right hand on the right of the screen", () => {
    const tracker = primed();

    const pose = tracker.detectFromFrame(withBlock(1, 4, 16, 20), W, H, 33)!;

    expect(pose.rightHand!.x).toBeGreaterThan(0.7);
    expect(pose.rightHand!.y).toBeLessThan(0.4);
    expect(pose.leftHand!.y).toBeGreaterThan(0.5);
  });

  it("lifts the matching knee and foot for motion in a lower zone", () => {
    const tracker = primed();

    // Raw lower-left is the lower-RIGHT of the mirrored picture.
    const pose = tracker.detectFromFrame(withBlock(4, 32, 20, 47), W, H, 33)!;

    expect(pose.rightFoot!.x).toBeGreaterThan(0.6);
    expect(pose.rightKnee!.y).toBeLessThan(pose.leftKnee!.y - 0.1);
    expect(pose.leftKnee!.y).toBeGreaterThan(0.65);
    expect(pose.rightKnee!.y).toBeLessThanOrEqual(highKneesTargetLineY(DEFAULT_CALIBRATION.standingHipY));
  });

  it("follows side-to-side body motion with the torso", () => {
    const tracker = primed();

    // Raw left-center is the right of the mirrored picture.
    const pose = tracker.detectFromFrame(withBlock(6, 14, 18, 30), W, H, 33)!;

    expect(pose.hipCenter!.x).toBeGreaterThan(0.62);
    expect(pose.shoulderCenter!.x).toBeGreaterThan(0.62);
    expect(pose.head!.x).toBeGreaterThan(0.62);
  });

  it("keeps a resting, fully framed body when nothing moves", () => {
    const tracker = primed();

    const pose = tracker.detectFromFrame(frame(0), W, H, 33)!;

    expect(pose.leftHand!.y).toBeGreaterThan(0.5);
    expect(pose.rightHand!.y).toBeGreaterThan(0.5);
    expect(pose.hipCenter!.x).toBeCloseTo(0.5, 2);
    expect(evaluateFraming(pose, ["hands", "torso", "knees", "feet"]).ready).toBe(true);
  });

  it("ignores faint sensor noise below the motion threshold", () => {
    const tracker = primed();

    const pose = tracker.detectFromFrame(withBlock(48, 4, 63, 20, 6), W, H, 33)!;

    expect(pose.leftHand!.y).toBeGreaterThan(0.5);
  });

  it("lets a raised hand settle back once the motion stops", () => {
    const tracker = primed();
    const raised = tracker.detectFromFrame(withBlock(48, 4, 63, 20), W, H, 33)!;

    let pose = raised;
    for (let step = 1; step <= 14; step += 1) pose = tracker.detectFromFrame(withBlock(48, 4, 63, 20), W, H, 33 + step * 100)!;

    expect(raised.leftHand!.y).toBeLessThan(0.4);
    expect(pose.leftHand!.y).toBeGreaterThan(0.5);
  });

  it("rejects malformed frames instead of throwing", () => {
    const tracker = primed();

    expect(tracker.detectFromFrame(new Uint8ClampedArray(10), W, H, 10)).toBeNull();
    expect(tracker.detectFromFrame(frame(0), 0, H, 10)).toBeNull();
    expect(tracker.detectFromFrame(frame(0), W, Number.NaN, 10)).toBeNull();
  });

  it("only samples the video when a new frame is ready", () => {
    const frames = [frame(0), withBlock(48, 4, 63, 20)];
    const drawImage = vi.fn();
    const getImageData = vi.fn(() => ({ data: frames.shift() ?? frame(0) }));
    const tracker = new MotionFallbackTracker({ createContext: () => ({ drawImage, getImageData }) as never });
    const video = { readyState: 4, currentTime: 0.04 } as HTMLVideoElement;

    expect(tracker.detect(null, 0)).toBeNull();
    expect(tracker.detect({ ...video, readyState: 1 } as HTMLVideoElement, 10)).toBeNull();
    expect(drawImage).not.toHaveBeenCalled();

    expect(tracker.detect(video, 20)).toBeNull();
    expect(drawImage).toHaveBeenCalledTimes(1);
    expect(drawImage).toHaveBeenCalledWith(video, 0, 0, 64, 48);

    const same = tracker.detect(video, 30);
    expect(drawImage).toHaveBeenCalledTimes(1);
    expect(same).toBeNull();

    video.currentTime = 0.08;
    const moved = tracker.detect(video, 50)!;
    expect(drawImage).toHaveBeenCalledTimes(2);
    expect(moved.leftHand!.y).toBeLessThan(0.4);

    video.currentTime = 0.08;
    expect(tracker.detect(video, 60)).toBe(moved);
  });

  it("survives a canvas that cannot be read and can be disposed", () => {
    const tracker = new MotionFallbackTracker({ createContext: () => null });
    expect(tracker.detect({ readyState: 4, currentTime: 1 } as HTMLVideoElement, 0)).toBeNull();

    const throwing = new MotionFallbackTracker({
      createContext: () =>
        ({
          drawImage: () => {
            throw new Error("tainted");
          },
          getImageData: vi.fn(),
        }) as never,
    });
    expect(throwing.detect({ readyState: 4, currentTime: 1 } as HTMLVideoElement, 0)).toBeNull();
    expect(() => throwing.dispose()).not.toThrow();
  });
});

describe("MediaPipeTracker and loader", () => {
  const NOSE = 0;
  const LEFT_SHOULDER = 11;
  const RIGHT_SHOULDER = 12;
  const LEFT_WRIST = 15;
  const RIGHT_WRIST = 16;
  const LEFT_HIP = 23;
  const RIGHT_HIP = 24;
  const LEFT_KNEE = 25;
  const RIGHT_ANKLE = 28;

  function landmarks(overrides: Record<number, { x: number; y: number; visibility?: number }> = {}) {
    return Array.from({ length: 33 }, (_, index) => ({ x: 0.5, y: 0.5, z: 0, visibility: 0.99, ...overrides[index] }));
  }

  function fakeLandmarker(result = { landmarks: [landmarks()] }) {
    const detectForVideo = vi.fn((_video: HTMLVideoElement, _timestampMs: number) => result);
    const close = vi.fn();
    const landmarker: PoseLandmarkerLike = { detectForVideo, close };
    return { landmarker, detectForVideo, close };
  }

  const standing = landmarks({
    [LEFT_SHOULDER]: { x: .6, y: .3 }, [RIGHT_SHOULDER]: { x: .4, y: .3 },
    [LEFT_HIP]: { x: .56, y: .56 }, [RIGHT_HIP]: { x: .44, y: .56 },
    [LEFT_KNEE]: { x: .57, y: .72 }, 26: { x: .43, y: .72 },
  });

  function video(currentTime: number, readyState = 4): HTMLVideoElement {
    return { currentTime, readyState } as HTMLVideoElement;
  }

  it("maps the 33-point model onto mirrored body landmarks", () => {
    const { landmarker } = fakeLandmarker({
      landmarks: [
        landmarks({
          [NOSE]: { x: 0.45, y: 0.15 },
          [LEFT_SHOULDER]: { x: 0.6, y: 0.3 },
          [RIGHT_SHOULDER]: { x: 0.4, y: 0.3 },
          [LEFT_WRIST]: { x: 0.8, y: 0.2 },
          [RIGHT_WRIST]: { x: 0.3, y: 0.55 },
          [LEFT_HIP]: { x: 0.56, y: 0.56 },
          [RIGHT_HIP]: { x: 0.44, y: 0.56 },
          [LEFT_KNEE]: { x: 0.57, y: 0.72 },
          [RIGHT_ANKLE]: { x: 0.43, y: 0.9 },
        }),
      ],
    });
    const tracker = new MediaPipeTracker(landmarker);

    const pose = tracker.detect(video(1), 1000)!;

    expect(tracker.source).toBe("mediapipe");
    expect(pose.source).toBe("mediapipe");
    expect(pose.timestampMs).toBe(1000);
    // The user's raw left side lands on the LEFT of the mirrored picture (x -> 1 - x).
    expect(pose.leftHand!.x).toBeCloseTo(0.2, 5);
    expect(pose.leftHand!.y).toBeCloseTo(0.2, 5);
    expect(pose.rightHand!.x).toBeCloseTo(0.7, 5);
    expect(pose.head!.x).toBeCloseTo(0.55, 5);
    expect(pose.leftKnee!.x).toBeCloseTo(0.43, 5);
    expect(pose.rightFoot!.x).toBeCloseTo(0.57, 5);
    expect(pose.hipCenter!.x).toBeCloseTo(0.5, 5);
    expect(pose.shoulderCenter!.y).toBeCloseTo(0.3, 5);
  });

  it("drops landmarks the model is unsure about", () => {
    const { landmarker } = fakeLandmarker({ landmarks: [landmarks({ [RIGHT_WRIST]: { x: 0.3, y: 0.5, visibility: 0.2 } })] });
    const tracker = new MediaPipeTracker(landmarker);

    const pose = tracker.detect(video(1), 100)!;

    expect(pose.rightHand).toBeNull();
    expect(pose.leftHand).not.toBeNull();
  });

  it("reports a pose with no visible body parts when nobody is in view", () => {
    const { landmarker } = fakeLandmarker({ landmarks: [] });
    const tracker = new MediaPipeTracker(landmarker);

    const pose = tracker.detect(video(1), 100)!;

    expect(pose.source).toBe("mediapipe");
    expect(pose.head).toBeNull();
    expect(pose.leftFoot).toBeNull();
  });

  it("keeps legacy rendering on playback time without treating it as knee evidence", () => {
    const { landmarker, detectForVideo } = fakeLandmarker({ landmarks: [standing] });
    const tracker = new MediaPipeTracker(landmarker);

    expect(tracker.detect(null, 0)).toBeNull();
    expect(tracker.detect(video(1, 1), 10)).toBeNull();
    expect(detectForVideo).not.toHaveBeenCalled();

    const frame = video(0.04);
    const first = tracker.detect(frame, 20)!;
    expect(detectForVideo).toHaveBeenCalledTimes(1);
    expect(first.head).not.toBeNull();
    expect(first.observedKneeSpans).toBeNull();

    expect(tracker.detect(frame, 36)).toBe(first);
    expect(tracker.detect(frame, 52)).toBe(first);
    expect(detectForVideo).toHaveBeenCalledTimes(1);

    frame.currentTime = 0.08;
    const second = tracker.detect(frame, 68)!;
    expect(detectForVideo).toHaveBeenCalledTimes(2);
    expect(second).not.toBe(first);
    expect(tracker.detect(null, 84)).toBeNull();
  });

  it.each(["callback", "counter"] as const)("preserves %s frame age and discards stale or lost camera input", signal => {
    const { landmarker } = fakeLandmarker({ landmarks: [standing] });
    const tracker = new MediaPipeTracker(landmarker);
    const source = video(0);
    let presented = 0, dropped = 0;
    let callback: VideoFrameRequestCallback | undefined;
    if (signal === "callback") {
      source.requestVideoFrameCallback = cb => { callback = cb; return 1; };
      source.cancelVideoFrameCallback = () => { callback = undefined; };
    } else {
      source.getVideoPlaybackQuality = () => ({
        totalVideoFrames: presented + dropped, droppedVideoFrames: dropped,
      } as VideoPlaybackQuality);
    }
    const tick = (ms: number, presentationTime?: number) => {
      source.currentTime = ms / 1000;
      if (presentationTime !== undefined) {
        presented++;
        const cb = callback;
        callback = undefined;
        cb?.(ms, { presentationTime, presentedFrames: presented } as VideoFrameCallbackMetadata);
      } else dropped++;
      return tracker.detect(source, ms);
    };
    expect.soft(tick(0)).toBeNull();
    const first = tick(110, 100);
    expect.soft(first?.timestampMs).toBe(signal === "callback" ? 100 : 110);
    expect.soft(first?.observedKneeSpans).toBeTruthy();
    expect.soft(tick(190)).toBe(first);
    expect.soft(tick(800)).toBeNull();
    expect.soft(tick(900, 890)?.observedKneeSpans).toBeTruthy();
    expect.soft(tracker.detect(null, 910)).toBeNull();
    expect.soft(tick(930)).toBeNull();
    expect.soft(tick(1000, 990)?.observedKneeSpans).toBeTruthy();
    if (signal === "callback") expect.soft(tick(1050, 2050)).toBeNull();
    tracker.dispose();
    expect(callback).toBeUndefined();
  });

  it("always hands MediaPipe strictly increasing integer timestamps", () => {
    const { landmarker, detectForVideo } = fakeLandmarker();
    const tracker = new MediaPipeTracker(landmarker);

    const clock = [100.7, 100.7, 100.2, 50, 51.9, 51.9, 5000.4, Number.NaN];
    clock.forEach((nowMs, index) => tracker.detect(video(index + 1), nowMs));

    const timestamps = detectForVideo.mock.calls.map((call) => call[1]);
    expect(timestamps).toHaveLength(clock.length);
    expect(timestamps.every((timestamp) => Number.isInteger(timestamp))).toBe(true);
    for (let index = 1; index < timestamps.length; index += 1) expect(timestamps[index]!).toBeGreaterThan(timestamps[index - 1]!);
  });

  it("keeps running when one inference throws and recovers on the next frame", () => {
    const { landmarker, detectForVideo } = fakeLandmarker();
    detectForVideo.mockImplementationOnce(() => {
      throw new Error("glitch");
    });
    const tracker = new MediaPipeTracker(landmarker);

    expect(tracker.detect(video(1), 10)).toBeNull();
    expect(tracker.detect(video(2), 20)).not.toBeNull();
  });

  it("closes the landmarker once on dispose and stops detecting afterwards", () => {
    const { landmarker, detectForVideo, close } = fakeLandmarker();
    const tracker = new MediaPipeTracker(landmarker);
    tracker.detect(video(1), 10);

    tracker.dispose();
    tracker.dispose();

    expect(close).toHaveBeenCalledTimes(1);
    expect(tracker.detect(video(2), 20)).toBeNull();
    expect(detectForVideo).toHaveBeenCalledTimes(1);
  });

  it("does not throw when closing the landmarker fails", () => {
    const { landmarker, close } = fakeLandmarker();
    close.mockImplementation(() => {
      throw new Error("already closed");
    });

    expect(() => new MediaPipeTracker(landmarker).dispose()).not.toThrow();
  });

  describe("loadMediaPipeTracker", () => {
    function fakeModule(createFromOptions: ReturnType<typeof vi.fn>) {
      const forVisionTasks = vi.fn(() => Promise.resolve({ wasm: true }));
      return { module: { FilesetResolver: { forVisionTasks }, PoseLandmarker: { createFromOptions } }, forVisionTasks };
    }

    it("imports the pinned CDN bundle and prefers the GPU delegate", async () => {
      const { landmarker } = fakeLandmarker();
      const createFromOptions = vi.fn(() => Promise.resolve(landmarker));
      const { module, forVisionTasks } = fakeModule(createFromOptions);
      const importModule = vi.fn(() => Promise.resolve(module));

      const tracker = await loadMediaPipeTracker({ importModule });

      expect(tracker.source).toBe("mediapipe");
      expect(importModule).toHaveBeenCalledWith(MEDIAPIPE_CDN_URL);
      expect(MEDIAPIPE_CDN_URL).toBe("https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/vision_bundle.mjs");
      expect(MEDIAPIPE_WASM_URL).toBe("https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/wasm");
      expect(forVisionTasks).toHaveBeenCalledWith(MEDIAPIPE_WASM_URL);
      expect(createFromOptions).toHaveBeenCalledTimes(1);
      expect(createFromOptions).toHaveBeenCalledWith(
        { wasm: true },
        {
          baseOptions: { modelAssetPath: MEDIAPIPE_MODEL_URL, delegate: "GPU" },
          runningMode: "VIDEO",
          numPoses: 1,
        },
      );
      expect(MEDIAPIPE_MODEL_URL).toBe(
        "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task",
      );
    });

    it("retries on the CPU delegate when the GPU delegate fails", async () => {
      const { landmarker } = fakeLandmarker();
      const createFromOptions = vi
        .fn()
        .mockRejectedValueOnce(new Error("no webgl"))
        .mockResolvedValueOnce(landmarker);
      const { module } = fakeModule(createFromOptions);

      const tracker = await loadMediaPipeTracker({ importModule: () => Promise.resolve(module) });

      expect(tracker.source).toBe("mediapipe");
      expect(createFromOptions.mock.calls.map((call) => call[1].baseOptions.delegate)).toEqual(["GPU", "CPU"]);
    });

    it("rejects when both delegates fail so createCameraTracker can fall back", async () => {
      const createFromOptions = vi.fn(() => Promise.reject(new Error("no wasm")));
      const { module } = fakeModule(createFromOptions);

      await expect(loadMediaPipeTracker({ importModule: () => Promise.resolve(module) })).rejects.toThrow("no wasm");
      expect(createFromOptions).toHaveBeenCalledTimes(2);
    });

    it("rejects when the CDN module cannot be imported or has the wrong shape", async () => {
      await expect(loadMediaPipeTracker({ importModule: () => Promise.reject(new Error("offline")) })).rejects.toThrow("offline");
      await expect(loadMediaPipeTracker({ importModule: () => Promise.resolve({}) })).rejects.toThrow();
    });
  });
});

describe("SoundEngine (Web Audio)", () => {
  const EVENTS: GameSoundEvent[] = ["rep", "pop", "jump", "star", "combo", "bonk", "complete"];

  class FakeParam {
    value = 0;
    setValueAtTime(): void {}
    linearRampToValueAtTime(): void {}
    exponentialRampToValueAtTime(): void {}
    cancelScheduledValues(): void {}
  }

  class FakeNode {
    connect(): void {}
    disconnect(): void {}
  }

  class FakeGain extends FakeNode {
    gain = new FakeParam();
  }

  class FakeOscillator extends FakeNode {
    type = "sine";
    frequency = new FakeParam();
    started: number[] = [];
    stopped: number[] = [];
    onended: (() => void) | null = null;
    start(when = 0): void {
      this.started.push(when);
    }
    stop(when = 0): void {
      this.stopped.push(when);
    }
  }

  function installFakeAudio() {
    const contexts: FakeAudioContext[] = [];
    class FakeAudioContext {
      currentTime = 0;
      state: "running" | "suspended" | "closed" = "suspended";
      destination = new FakeNode();
      oscillators: FakeOscillator[] = [];
      resume = vi.fn(() => {
        this.state = "running";
        return Promise.resolve();
      });
      close = vi.fn(() => {
        this.state = "closed";
        return Promise.resolve();
      });
      constructor() {
        contexts.push(this);
      }
      createGain(): FakeGain {
        return new FakeGain();
      }
      createOscillator(): FakeOscillator {
        const oscillator = new FakeOscillator();
        this.oscillators.push(oscillator);
        return oscillator;
      }
    }
    vi.stubGlobal("AudioContext", FakeAudioContext);
    return contexts;
  }

  it("plays every event safely when Web Audio is unavailable", () => {
    expect((globalThis as { AudioContext?: unknown }).AudioContext).toBeUndefined();
    const engine = createSoundEngine();

    for (const event of EVENTS) expect(() => engine.play(event)).not.toThrow();
    expect(engine.isMuted()).toBe(false);
    expect(() => engine.dispose()).not.toThrow();
  });

  it("starts unmuted, toggles mute and reports it", () => {
    const engine = createSoundEngine();

    expect(engine.isMuted()).toBe(false);
    engine.setMuted(true);
    expect(engine.isMuted()).toBe(true);
    engine.setMuted(false);
    expect(engine.isMuted()).toBe(false);
  });

  it("does not even create an audio context until the first unmuted play", () => {
    const contexts = installFakeAudio();
    const engine = createSoundEngine();
    expect(contexts).toHaveLength(0);

    engine.setMuted(true);
    engine.play("rep");
    expect(contexts).toHaveLength(0);

    engine.setMuted(false);
    engine.play("rep");
    expect(contexts).toHaveLength(1);
  });

  it("synthesizes a distinct tone sequence for every event with oscillators", () => {
    const contexts = installFakeAudio();
    const engine = createSoundEngine();
    const counts: number[] = [];

    for (const event of EVENTS) {
      const before = contexts[0]?.oscillators.length ?? 0;
      engine.play(event);
      counts.push((contexts[0]?.oscillators.length ?? 0) - before);
    }

    expect(counts.every((count) => count >= 1)).toBe(true);
    expect(counts[EVENTS.indexOf("combo")]!).toBeGreaterThan(counts[EVENTS.indexOf("rep")]!);
    expect(counts[EVENTS.indexOf("complete")]!).toBeGreaterThan(counts[EVENTS.indexOf("rep")]!);
    for (const oscillator of contexts[0]!.oscillators) {
      expect(oscillator.started).toHaveLength(1);
      expect(oscillator.stopped).toHaveLength(1);
    }
  });

  it("makes no sound while muted, and resumes a suspended context when it plays", () => {
    const contexts = installFakeAudio();
    const engine = createSoundEngine();
    engine.play("pop");
    const [context] = contexts;
    expect(context!.resume).toHaveBeenCalled();
    const played = context!.oscillators.length;

    engine.setMuted(true);
    for (const event of EVENTS) engine.play(event);
    expect(context!.oscillators.length).toBe(played);

    engine.setMuted(false);
    engine.play("star");
    expect(context!.oscillators.length).toBeGreaterThan(played);
    expect(contexts).toHaveLength(1);
  });

  it("unlock() wakes the context from a click, but not while muted or unsupported", () => {
    const engine = createSoundEngine();
    expect(() => engine.unlock()).not.toThrow();

    const contexts = installFakeAudio();
    const muted = createSoundEngine();
    muted.setMuted(true);
    muted.unlock();
    expect(contexts).toHaveLength(0);

    const unlocked = createSoundEngine();
    unlocked.unlock();
    expect(contexts).toHaveLength(1);
    expect(contexts[0]!.resume).toHaveBeenCalledTimes(1);
    expect(contexts[0]!.oscillators).toHaveLength(0);
  });

  it("closes its context on dispose and then stays silent", () => {
    const contexts = installFakeAudio();
    const engine = createSoundEngine();
    engine.play("jump");
    const [context] = contexts;
    const played = context!.oscillators.length;

    engine.dispose();
    engine.dispose();
    engine.play("jump");

    expect(context!.close).toHaveBeenCalledTimes(1);
    expect(context!.oscillators.length).toBe(played);
    expect(contexts).toHaveLength(1);
  });

  it("remembers the mute choice on this device and falls back to sound on when storage is blocked", () => {
    localStorage.removeItem(PLAY_MUTED_STORAGE_KEY);
    expect(PLAY_MUTED_STORAGE_KEY).toBe("walkwise_play_muted_v1");
    expect(readMutedPreference()).toBe(false);

    writeMutedPreference(true);
    expect(localStorage.getItem(PLAY_MUTED_STORAGE_KEY)).toBe("true");
    expect(readMutedPreference()).toBe(true);
    writeMutedPreference(false);
    expect(readMutedPreference()).toBe(false);

    localStorage.setItem(PLAY_MUTED_STORAGE_KEY, "true");
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("blocked", "SecurityError");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    expect(readMutedPreference()).toBe(false);
    expect(() => writeMutedPreference(true)).not.toThrow();
    vi.restoreAllMocks();
    localStorage.removeItem(PLAY_MUTED_STORAGE_KEY);
  });

  it("never throws even if the audio context misbehaves", () => {
    class BrokenAudioContext {
      constructor() {
        throw new Error("audio blocked");
      }
    }
    vi.stubGlobal("AudioContext", BrokenAudioContext);
    const engine = createSoundEngine();

    expect(() => engine.play("rep")).not.toThrow();
    expect(() => engine.play("complete")).not.toThrow();
  });
});
