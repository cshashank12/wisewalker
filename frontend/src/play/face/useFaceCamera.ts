import { useCallback, useEffect, useRef, type RefObject } from "react";

import { stopMediaStream } from "../pose/createTracker";
import { ExpressionDecoder, type ExpressionLiveStatus, type ExpressionUpdate, type FaceGesture } from "./expressions";
import { loadFaceTracker, type FaceTracker } from "./faceTracker";

export type FaceCameraRead = ExpressionUpdate & ExpressionLiveStatus;

interface Attempt {
  stream: MediaStream | null;
  tracker: FaceTracker | null;
  decoder: ExpressionDecoder;
  timer?: ReturnType<typeof setTimeout>;
  listeners: AbortController;
  fail: (message: string) => void;
}

const START_TIMEOUT_MS = 15_000;
const FRAMING_TIMEOUT_MS = 20_000;

/** Nothing opens on mount. Each consent click owns exactly one stream, decoder and tracker. */
export function useFaceCamera(video: RefObject<HTMLVideoElement | null>) {
  const active = useRef<Attempt | null>(null);

  const release = useCallback(() => {
    const attempt = active.current;
    if (!attempt) return;
    active.current = null;
    clearTimeout(attempt.timer);
    attempt.listeners.abort();
    stopMediaStream(attempt.stream);
    if (video.current) video.current.srcObject = null;
    attempt.tracker?.dispose();
  }, [video]);
  useEffect(() => release, [release]);

  const start = useCallback(async (gestures: readonly FaceGesture[], ready: () => void, error: (message: string) => void) => {
    release();
    const attempt: Attempt = {
      stream: null, tracker: null, listeners: new AbortController(), decoder: new ExpressionDecoder(gestures),
      fail(message) {
        if (active.current !== attempt) return;
        release();
        error(message);
      },
    };
    active.current = attempt;
    const { signal } = attempt.listeners;
    attempt.timer = setTimeout(() => attempt.fail("Starting the camera and face tracking took too long."), START_TIMEOUT_MS);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") attempt.fail("Camera stopped while you were away.");
    }, { signal });
    let problem = "Camera unavailable. Check your camera connection and browser permission.";
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user", width: { ideal: 480 }, height: { ideal: 360 }, frameRate: { ideal: 30, max: 30 } }, audio: false,
      });
      if (active.current !== attempt) { stopMediaStream(stream); return; }
      attempt.stream = stream;
      const disconnected = () => attempt.fail("Camera disconnected or stopped. Your round is paused.");
      const tracks = stream.getVideoTracks();
      if (!tracks.length || tracks.some((track) => track.readyState === "ended")) { disconnected(); return; }
      for (const track of tracks) track.addEventListener("ended", disconnected, { signal });
      if (!video.current) { disconnected(); return; }
      video.current.addEventListener("error", disconnected, { signal });
      video.current.srcObject = stream;
      await video.current.play();
      if (active.current !== attempt) return;

      problem = "Face tracking couldn't start. Check your connection or play without a camera.";
      const tracker = await loadFaceTracker();
      if (active.current !== attempt) { tracker.dispose(); return; }
      attempt.tracker = tracker;
      clearTimeout(attempt.timer);
      attempt.timer = undefined;
      ready();
    } catch (cause) {
      const denied = cause instanceof DOMException && ["NotAllowedError", "SecurityError"].includes(cause.name);
      attempt.fail(denied ? "Camera permission is off. Allow camera access in your browser to try again." : problem);
    }
  }, [release, video]);

  const read = useCallback((nowMs: number): FaceCameraRead => {
    const attempt = active.current;
    if (!attempt?.tracker) return { framing: "missing", gesture: null, livePose: null, needsRelax: false };
    const result = attempt.decoder.update(attempt.tracker.detect(video.current, nowMs), nowMs);
    if (result.framing === "ready") {
      clearTimeout(attempt.timer);
      attempt.timer = undefined;
    } else if (attempt.timer === undefined) {
      attempt.timer = setTimeout(() => attempt.fail("Face tracking couldn't find a steady, relaxed face. Try facing a light, or play with keys or touch."), FRAMING_TIMEOUT_MS);
    }
    return { ...result, ...attempt.decoder.liveStatus() };
  }, [video]);
  return { start, release, read };
}
