import { AlertTriangle, Camera, Check, CircleDashed, Flag, Heart, Keyboard, Maximize2, Minimize2, Pause, Play, ShieldCheck, Volume2, VolumeX, X } from "lucide-react";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type SyntheticEvent,
} from "react";
import { createPortal } from "react-dom";

import type { DailyWindow, ExerciseLog } from "../api/types";
import { formatCountdownClock } from "../lib/playFormat";
import { createSoundEngine, readMutedPreference, writeMutedPreference, type SoundEngine } from "../play/audio/soundEffects";
import type { PlayGameDefinition } from "../play/catalog";
import { CalibrationSampler, evaluateFraming, type FramingStatus } from "../play/engines/calibration";
import { roundDurationMin } from "../play/engines/engineUtils";
import { FAMILY_PRACTICE } from "../play/familyPractice";
import { getGameEngine, isPostureCoachState, type AnyGameState } from "../play/engines/registry";
import type { FormCheck } from "../play/engines/postureMath";
import { SafetyWatch, type SafetyStatus } from "../play/engines/safetyGuard";
import { createCameraTracker, stopMediaStream, type PoseTracker } from "../play/pose/createTracker";
import { KeyboardPoseController } from "../play/pose/keyboardPose";
import { renderPlayFrame } from "../play/render/stageRenderer";
import { recordKidsGameResult } from "../play/storage/kidsScores";
import { exitStageFullscreen, useFullscreenStage } from "../play/useFullscreenStage";
import {
  DEFAULT_CALIBRATION,
  type BodyPose,
  type BuddyId,
  type KidsGameId,
  type PoseSource,
  type StandingCalibration,
} from "../play/types";
import { GlassButton } from "./GlassPrimitives";
import { FacePlayStage, type FacePlayStageProps } from "./FacePlayStage";
import { PlayResults, REP_LABEL, type PlayRoundResult } from "./PlayResults";

export interface PlayStageModalProps {
  game: PlayGameDefinition;
  /** Length of the round, in seconds. */
  durationSec: number;
  buddy: BuddyId;
  /** Kids games only: a grown-up is playing along and wants the round saved to their own WalkWise log. */
  familyCoPlay: boolean;
  /** False for guests playing without signing in (hides workout-log saving). */
  canSaveToLog?: boolean;
  /** For the calorie estimate; `null` leaves the estimate out. */
  weightKg: number | null;
  /** Today's plan windows, used to pick the "after lunch" style tag for the save. */
  windows?: readonly DailyWindow[];
  /** Fixes the game's random sequence. Rounds are varied when this is left out. */
  seed?: number;
  onClose: () => void;
  onLogged?: (log: ExerciseLog) => void;
  /** Called after a kid's stars were written to this device, so a star shelf can refresh. */
  onKidsResult?: () => void;
}

type Phase = "starting" | "camera_error" | "framing" | "countdown" | "playing" | "results";
type InputMode = "camera" | "practice";
type ViewMode = "camera" | "avatar";
type CameraProblem = "denied" | "none" | "busy" | "unknown";

const ACTIVE_PHASES: ReadonlySet<Phase> = new Set<Phase>(["framing", "countdown", "playing"]);
const COUNTDOWN_SEC = 3;
/** How long a player has to stay framed before the countdown starts on its own. */
const READY_HOLD_SEC = 1;
/** A stalled page must never count as play, or push the game forward in one lurch. */
const MAX_FRAME_SEC = 0.5;
/** Guards the round clock against floating-point noise from adding thousands of frame times. */
const END_EPSILON_SEC = 1e-6;
const DEFAULT_ASPECT = { w: 4, h: 3 } as const;
const MIN_ASPECT_RATIO = 0.4;
const MAX_ASPECT_RATIO = 3;
const MAX_DEVICE_PIXEL_RATIO = 1.5;
const MAX_MOBILE_PIXEL_RATIO = 1.25;
const FOCUSABLE = 'button:not(:disabled), [href], input:not(:disabled), [tabindex]:not([tabindex="-1"])';
const CAMERA_CONSTRAINTS: MediaStreamConstraints = {
  video: { facingMode: "user", width: { ideal: 480 }, height: { ideal: 360 }, frameRate: { ideal: 30, max: 30 } },
  audio: false,
};

const CAMERA_PROBLEM_COPY: Record<CameraProblem, string> = {
  denied: "To use your camera, tap the camera icon in your browser's address bar, choose Allow, then try again.",
  none: "We couldn't find a camera on this device.",
  busy: "Another app may be using your camera right now. Close it, then try again.",
  unknown: "Your camera isn't available right now.",
};

const PRACTICE_HELP =
  "Arrow keys (or A / D) move you. Space jumps, Down ducks, Q and E raise your hands, 1 and 2 lift your knees, Z and C kick. A mouse or finger pops bubbles and orbs.";
const CROC_SWIM_CAMERA_START = "Move your arms like swimming to go fast! Move your head left or right to catch gems!";
const CROC_SWIM_PRACTICE_START = "Tap Q and E back and forth to swim! Use ← and → arrows to move left or right!";

/** Games where the camera's basic motion mode is a poor stand-in for a tracked body. */
const KEYBOARD_SHORTCUT_GAMES: ReadonlySet<string> = new Set(["adult_squats", "kids_buddy_jump", "adult_lantern_walk"]);

interface Hud {
  score: number;
  reps: number;
  combo: number;
  level: number | null;
  hearts: number | null;
  maxHearts: number | null;
  remainingSec: number;
  prompt: string;
  formAccuracyPct: number | null;
  formValid: boolean;
  checks: readonly FormCheck[];
}

function cx(...names: (string | false | null | undefined)[]): string {
  return names.filter(Boolean).join(" ");
}

function readHud(state: AnyGameState, durationSec: number, elapsedSec: number): Hud {
  const heartGame =
    state.kind === "kids_dodge_balls" || state.kind === "kids_castle_builder" || state.kind === "kids_croc_swim"
      ? state
      : null;
  const castle = state.kind === "kids_castle_builder" ? state : null;
  const posture = isPostureCoachState(state) ? state : null;
  return {
    score: state.score,
    reps: state.reps,
    combo: state.combo,
    level: castle ? castle.level : null,
    hearts: heartGame ? heartGame.hearts : null,
    maxHearts: heartGame ? heartGame.maxHearts : null,
    remainingSec: Math.max(0, Math.ceil(durationSec - elapsedSec - END_EPSILON_SEC)),
    prompt: state.prompt,
    formAccuracyPct: posture ? posture.formAccuracyPct : null,
    formValid: posture ? posture.formValid : true,
    checks: posture ? posture.checks : [],
  };
}

function sameChecks(a: readonly FormCheck[], b: readonly FormCheck[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i]?.id !== b[i]?.id || a[i]?.ok !== b[i]?.ok || a[i]?.measured !== b[i]?.measured) return false;
  }
  return true;
}

function sameHud(a: Hud, b: Hud): boolean {
  return (
    a.score === b.score &&
    a.reps === b.reps &&
    a.combo === b.combo &&
    a.level === b.level &&
    a.hearts === b.hearts &&
    a.maxHearts === b.maxHearts &&
    a.remainingSec === b.remainingSec &&
    a.prompt === b.prompt &&
    a.formAccuracyPct === b.formAccuracyPct &&
    a.formValid === b.formValid &&
    sameChecks(a.checks, b.checks)
  );
}

function sameFraming(a: FramingStatus | null, b: FramingStatus): boolean {
  return !!a && a.hands === b.hands && a.body === b.body && a.feet === b.feet && a.ready === b.ready && a.hint === b.hint;
}

function classifyCameraError(error: unknown): CameraProblem {
  const name = typeof error === "object" && error !== null && "name" in error ? String((error as { name: unknown }).name) : "";
  if (name === "NotAllowedError" || name === "SecurityError" || name === "PermissionDeniedError") return "denied";
  if (name === "NotFoundError" || name === "DevicesNotFoundError" || name === "OverconstrainedError") return "none";
  if (name === "NotReadableError" || name === "TrackStartError" || name === "AbortError") return "busy";
  return "unknown";
}

function readReducedMotion(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function randomSeed(): number {
  return Math.floor(Math.random() * 0x7fffffff);
}

function attachStream(video: HTMLVideoElement | null, stream: MediaStream | null): void {
  if (!video) return;
  if (video.srcObject !== stream) video.srcObject = stream;
  if (stream) void Promise.resolve(video.play()).catch(() => undefined);
}

export function PlayStageModal(props: PlayStageModalProps | FacePlayStageProps) {
  return createPortal("faceGame" in props ? <FacePlayStage {...props} /> : <StageDialog {...props} />, document.body);
}

function StageDialog({ game, durationSec, buddy, familyCoPlay, canSaveToLog = true, weightKg, windows, seed, onClose, onLogged, onKidsResult }: PlayStageModalProps) {
  const titleId = useId();
  const engine = useMemo(() => getGameEngine(game.id), [game.id]);
  const practiceGuide = FAMILY_PRACTICE[game.id];

  const defaultViewMode: ViewMode = game.mode === "kids" ? "avatar" : "camera";
  const [initialState] = useState<AnyGameState>(() => engine.createInitialState({ durationSec, buddy, seed: seed ?? randomSeed() }));
  const [phase, setPhaseState] = useState<Phase>("starting");
  const [inputMode, setInputModeState] = useState<InputMode>("camera");
  const [viewMode, setViewModeState] = useState<ViewMode>(defaultViewMode);
  const [paused, setPausedState] = useState(false);
  const [muted, setMuted] = useState(readMutedPreference);
  const [aspect, setAspect] = useState<{ w: number; h: number }>(DEFAULT_ASPECT);
  const [framing, setFraming] = useState<FramingStatus | null>(null);
  const [problem, setProblem] = useState<CameraProblem | null>(null);
  const [trackerSource, setTrackerSource] = useState<PoseSource | null>(null);
  const [countdownShown, setCountdownShown] = useState<number>(COUNTDOWN_SEC);
  const [hud, setHud] = useState<Hud>(() => readHud(initialState, durationSec, 0));
  const [result, setResult] = useState<PlayRoundResult | null>(null);
  const [resultUsedPractice, setResultUsedPractice] = useState(false);
  const [resultsSaving, setResultsSavingState] = useState(false);
  const [roundId, setRoundId] = useState(0);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [safetyBanner, setSafetyBanner] = useState<{ status: Exclude<SafetyStatus, "safe">; message: string } | null>(null);
  const [safetyAutoPaused, setSafetyAutoPausedState] = useState(false);
  const {
    supported: fullscreenSupported,
    isFullscreen,
    enter: enterFullscreen,
    exit: exitFullscreen,
    toggle: toggleFullscreen,
  } = useFullscreenStage();

  // The loop reads everything below through refs, so it never works from a stale render.
  const phaseRef = useRef<Phase>("starting");
  const modeRef = useRef<InputMode>("camera");
  const viewModeRef = useRef<ViewMode>(defaultViewMode);
  const pausedRef = useRef(false);
  const safetyAutoPausedRef = useRef(false);
  const safetyStatusRef = useRef<SafetyStatus>("safe");
  const safetyWatchRef = useRef(new SafetyWatch());
  const mutedRef = useRef(muted);
  /** Keyboard, mouse or touch played some of this round, so it is practice and never reaches the WalkWise log. */
  const usedPracticeRef = useRef(false);
  const resultsSavingRef = useRef(false);
  const unmountedRef = useRef(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const ctxRef = useRef<{ canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const trackerRef = useRef<PoseTracker | null>(null);
  const practiceRef = useRef<KeyboardPoseController | null>(null);
  const soundRef = useRef<SoundEngine | null>(null);
  const samplerRef = useRef(new CalibrationSampler());
  const calibrationRef = useRef<StandingCalibration>({ ...DEFAULT_CALIBRATION });
  const gameStateRef = useRef<AnyGameState>(initialState);
  const elapsedRef = useRef(0);
  const countdownRef = useRef<number>(COUNTDOWN_SEC);
  const readyHoldRef = useRef(0);
  const lastTsRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);
  const reducedMotionRef = useRef(readReducedMotion());
  const attemptRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const frameRef = useRef<(ts: number) => void>(() => undefined);
  const wasPausedBeforeLeaveRef = useRef(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const onKidsResultRef = useRef(onKidsResult);
  onKidsResultRef.current = onKidsResult;

  const setPhase = useCallback((next: Phase) => {
    phaseRef.current = next;
    setPhaseState(next);
  }, []);
  const setPaused = useCallback((next: boolean) => {
    pausedRef.current = next;
    setPausedState(next);
  }, []);
  const setInputMode = useCallback((next: InputMode) => {
    modeRef.current = next;
    setInputModeState(next);
  }, []);
  const chooseView = useCallback((next: ViewMode) => {
    viewModeRef.current = next;
    setViewModeState(next);
  }, []);
  const setResultsSaving = useCallback((saving: boolean) => {
    resultsSavingRef.current = saving;
    setResultsSavingState(saving);
  }, []);

  // --- camera and hardware ---------------------------------------------------------------------------------------

  /** Lets go of the camera light and cancels any camera request still waiting, whatever stage it has reached. */
  const cancelCamera = useCallback(() => {
    attemptRef.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    stopMediaStream(streamRef.current);
    streamRef.current = null;
    attachStream(videoRef.current, null);
  }, []);

  const releaseEverything = useCallback(() => {
    cancelCamera();
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    rafRef.current = null;
    trackerRef.current?.dispose();
    trackerRef.current = null;
    practiceRef.current = null;
    soundRef.current?.dispose();
    soundRef.current = null;
  }, [cancelCamera]);

  const setVideoElement = useCallback((element: HTMLVideoElement | null) => {
    videoRef.current = element;
    if (element && streamRef.current) attachStream(element, streamRef.current);
  }, []);

  const clearSafety = useCallback(() => {
    safetyWatchRef.current.reset();
    safetyStatusRef.current = "safe";
    safetyAutoPausedRef.current = false;
    setSafetyAutoPausedState(false);
    setSafetyBanner(null);
  }, []);

  const resumeFromSafety = useCallback(() => {
    safetyWatchRef.current.resumeManually();
    safetyStatusRef.current = "safe";
    safetyAutoPausedRef.current = false;
    setSafetyAutoPausedState(false);
    setSafetyBanner(null);
  }, []);

  const resetRound = useCallback(() => {
    const state = engine.createInitialState({ durationSec, buddy, seed: seed ?? randomSeed() });
    gameStateRef.current = state;
    elapsedRef.current = 0;
    readyHoldRef.current = 0;
    reducedMotionRef.current = readReducedMotion();
    clearSafety();
    setHud(readHud(state, durationSec, 0));
  }, [engine, durationSec, buddy, seed, clearSafety]);

  const beginCountdown = useCallback(() => {
    resetRound();
    countdownRef.current = COUNTDOWN_SEC;
    setCountdownShown(COUNTDOWN_SEC);
    setPaused(false);
    lastTsRef.current = null;
    setPhase("countdown");
  }, [resetRound, setPaused, setPhase]);

  const enterPlaying = useCallback(() => {
    soundRef.current?.unlock();
    setPaused(false);
    lastTsRef.current = null;
    setPhase("playing");
  }, [setPaused, setPhase]);

  /** Fixes the standing baseline from what was seen while framing. After this, no pose may change it. */
  const lockCalibration = useCallback(() => {
    calibrationRef.current = modeRef.current === "camera" ? samplerRef.current.buildCalibration() : { ...DEFAULT_CALIBRATION };
  }, []);

  const beginCamera = useCallback(() => {
    attemptRef.current += 1;
    const attempt = attemptRef.current;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const isStale = () => unmountedRef.current || attemptRef.current !== attempt;

    if (trackerRef.current?.source === "practice") {
      trackerRef.current.dispose();
      trackerRef.current = null;
      practiceRef.current = null;
    }
    usedPracticeRef.current = false;
    setInputMode("camera");
    setProblem(null);
    setFraming(null);
    setPaused(false);
    clearSafety();
    samplerRef.current.reset();
    readyHoldRef.current = 0;
    setPhase("starting");

    void (async () => {
      const media = typeof navigator === "undefined" ? undefined : navigator.mediaDevices;
      if (!media || typeof media.getUserMedia !== "function") {
        if (!isStale()) {
          setProblem("unknown");
          setPhase("camera_error");
        }
        return;
      }

      let stream: MediaStream;
      try {
        stream = await media.getUserMedia(CAMERA_CONSTRAINTS);
      } catch (error) {
        if (!isStale()) {
          setProblem(classifyCameraError(error));
          setPhase("camera_error");
        }
        return;
      }
      // The stage may have closed, or switched to Practice Mode, while the browser was asking.
      if (isStale()) {
        stopMediaStream(stream);
        return;
      }
      stopMediaStream(streamRef.current);
      streamRef.current = stream;
      attachStream(videoRef.current, stream);

      let tracker = trackerRef.current;
      if (!tracker) {
        const loaded = await createCameraTracker({ signal: controller.signal });
        if (isStale()) {
          loaded.dispose();
          stopMediaStream(stream);
          return;
        }
        trackerRef.current = loaded;
        tracker = loaded;
      }
      setTrackerSource(tracker.source);
      lastTsRef.current = null;
      setPhase("framing");
    })();
  }, [clearSafety, setInputMode, setPaused, setPhase]);

  /** Plays with the keyboard, mouse and touch. Mid-round, the round carries on where it was. */
  const startPractice = useCallback(() => {
    const midRound = phaseRef.current === "playing";
    cancelCamera();
    trackerRef.current?.dispose();
    const controller = new KeyboardPoseController(practiceGuide?.poseMode);
    trackerRef.current = controller;
    practiceRef.current = controller;
    usedPracticeRef.current = true;
    setInputMode("practice");
    setTrackerSource("practice");
    setProblem(null);
    setFraming(null);
    clearSafety();
    soundRef.current?.unlock();
    enterFullscreen();
    calibrationRef.current = { ...DEFAULT_CALIBRATION };
    if (!midRound) beginCountdown();
  }, [beginCountdown, cancelCamera, clearSafety, enterFullscreen, practiceGuide, setInputMode]);

  const startNow = useCallback(() => {
    enterFullscreen();
    if (phaseRef.current === "framing") lockCalibration();
    resetRound();
    enterPlaying();
  }, [enterFullscreen, enterPlaying, lockCalibration, resetRound]);

  const finish = useCallback(() => {
    if (phaseRef.current !== "playing") return;
    const elapsedSec = Math.min(Math.max(elapsedRef.current, 0), durationSec);
    const summary = engine.summarize(gameStateRef.current, elapsedSec);
    if (game.mode === "kids") {
      recordKidsGameResult(game.id as KidsGameId, summary.score, summary.stars);
      onKidsResultRef.current?.();
    }
    soundRef.current?.play("complete");
    // The round is over, so the camera light goes off straight away.
    cancelCamera();
    clearSafety();
    setPaused(false);
    setConfirmLeave(false);
    setResult({ summary, elapsedSec, durationMin: roundDurationMin(elapsedSec) });
    setResultUsedPractice(usedPracticeRef.current);
    setPhase("results");
  }, [cancelCamera, clearSafety, durationSec, engine, game.id, game.mode, setPaused, setPhase]);

  const playAgain = useCallback(() => {
    if (practiceGuide) practiceRef.current?.reset();
    setResult(null);
    setRoundId((id) => id + 1);
    if (modeRef.current === "practice") beginCountdown();
    else beginCamera();
  }, [beginCamera, beginCountdown, practiceGuide]);

  const requestClose = useCallback(() => {
    exitFullscreen();
    releaseEverything();
    onCloseRef.current();
  }, [exitFullscreen, releaseEverything]);

  const askToLeave = useCallback(() => {
    // A save on its way must finish (or fail) before the stage can close, exactly like Play Again and Back to Play.
    if (resultsSavingRef.current) return;
    if (phaseRef.current === "playing" || phaseRef.current === "countdown") {
      wasPausedBeforeLeaveRef.current = pausedRef.current;
      setPaused(true);
      setConfirmLeave(true);
      return;
    }
    requestClose();
  }, [requestClose, setPaused]);

  const keepPlaying = useCallback(() => {
    setConfirmLeave(false);
    setPaused(wasPausedBeforeLeaveRef.current);
  }, [setPaused]);

  // --- the frame loop --------------------------------------------------------------------------------------------

  function draw(ts: number, pose: BodyPose | null) {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (ctxRef.current?.canvas !== canvas) {
      const created = canvas.getContext("2d", { alpha: false });
      if (!created) return;
      ctxRef.current = { canvas, ctx: created };
    }
    const ctx = ctxRef.current.ctx;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    const isCoarse =
      typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;
    const cap = isCoarse ? MAX_MOBILE_PIXEL_RATIO : MAX_DEVICE_PIXEL_RATIO;
    const ratio = Math.min(window.devicePixelRatio || 1, cap);
    const pixelWidth = Math.max(1, Math.round(width * ratio));
    const pixelHeight = Math.max(1, Math.round(height * ratio));
    if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
    if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, width, height);
    renderPlayFrame(ctx, {
      width,
      height,
      video: videoRef.current,
      viewMode: viewModeRef.current,
      pose,
      gameState: gameStateRef.current,
      buddy,
      timeSec: ts / 1000,
      reducedMotion: reducedMotionRef.current,
      safetyWarning: safetyStatusRef.current,
    });
  }

  function detectPose(ts: number): BodyPose | null {
    const tracker = trackerRef.current;
    if (!tracker) return null;
    try {
      return tracker.detect(modeRef.current === "practice" ? null : videoRef.current, ts);
    } catch {
      // A tracker that trips on one frame must never end the round.
      return null;
    }
  }

  function frame(ts: number) {
    rafRef.current = null;
    if (unmountedRef.current) return;
    const current = phaseRef.current;
    if (!ACTIVE_PHASES.has(current)) return;

    const previous = lastTsRef.current;
    lastTsRef.current = ts;
    const dt = previous === null ? 0 : Math.min(MAX_FRAME_SEC, Math.max(0, (ts - previous) / 1000));
    const pose = detectPose(ts);

    if (modeRef.current === "camera" && (current === "framing" || (current === "playing" && !pausedRef.current))) {
      const safety = safetyWatchRef.current.step(dt, pose, calibrationRef.current, {
        seatedFriendly: game.seatedFriendly,
        allowAutoPause: current === "playing",
      });
      if (safety.playChime) soundRef.current?.play("warning");
      safetyStatusRef.current = safety.warning;
      const nextBanner =
        safety.warning === "safe" || !safety.message ? null : { status: safety.warning, message: safety.message };
      setSafetyBanner((before) =>
        before?.status === nextBanner?.status && before?.message === nextBanner?.message ? before : nextBanner,
      );
      if (safetyAutoPausedRef.current !== safety.autoPaused) {
        safetyAutoPausedRef.current = safety.autoPaused;
        setSafetyAutoPausedState(safety.autoPaused);
      }
    }

    if (current === "framing") {
      // The standing baseline is only measured here, while the player is framed and still.
      samplerRef.current.addSample(pose);
      const upperBodyOnly =
        game.seatedFriendly &&
        !game.requiredZones.includes("hips") &&
        !game.requiredZones.includes("knees") &&
        !game.requiredZones.includes("feet");
      const status = evaluateFraming(pose, game.requiredZones, { seatedFriendly: game.seatedFriendly });
      setFraming((before) => (sameFraming(before, status) ? before : status));
      const calibrationReady = samplerRef.current.isReady() || upperBodyOnly;
      readyHoldRef.current = status.ready && calibrationReady ? readyHoldRef.current + dt : 0;
      if (readyHoldRef.current >= READY_HOLD_SEC) {
        lockCalibration();
        beginCountdown();
      }
    } else if (current === "countdown") {
      if (!pausedRef.current) {
        countdownRef.current -= dt;
        if (countdownRef.current <= END_EPSILON_SEC) {
          enterPlaying();
        } else {
          const shown = Math.ceil(countdownRef.current - END_EPSILON_SEC);
          setCountdownShown((before) => (before === shown ? before : shown));
        }
      }
    } else if (!pausedRef.current && !safetyAutoPausedRef.current) {
      const stepped = engine.step(gameStateRef.current, {
        dtSec: dt,
        pose,
        calibration: calibrationRef.current,
        reducedMotion: reducedMotionRef.current,
      });
      gameStateRef.current = stepped.state;
      for (const event of stepped.events) soundRef.current?.play(event);
      elapsedRef.current += dt;

      if (stepped.state.ended || elapsedRef.current >= durationSec - END_EPSILON_SEC) {
        draw(ts, pose);
        finish();
        return;
      }
      const next = readHud(stepped.state, durationSec, elapsedRef.current);
      setHud((before) => (sameHud(before, next) ? before : next));
    }

    draw(ts, pose);
    if (ACTIVE_PHASES.has(phaseRef.current)) rafRef.current = requestAnimationFrame(tick);
  }
  frameRef.current = frame;
  const tick = useCallback((ts: number) => frameRef.current(ts), []);

  useEffect(() => {
    if (!ACTIVE_PHASES.has(phase) || rafRef.current !== null) return;
    rafRef.current = requestAnimationFrame(tick);
  }, [phase, tick]);

  // --- lifecycle -------------------------------------------------------------------------------------------------

  useEffect(() => {
    unmountedRef.current = false;
    const sound = createSoundEngine();
    sound.setMuted(mutedRef.current);
    soundRef.current = sound;
    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    dialogRef.current?.focus();
    beginCamera();

    return () => {
      unmountedRef.current = true;
      exitStageFullscreen();
      releaseEverything();
      document.body.style.overflow = previousOverflow;
      previouslyFocused?.focus();
    };
    // Runs once per mount: a remount (as in development) cleans up and starts over.
  }, [beginCamera, releaseEverything]);

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState !== "hidden") return;
      const current = phaseRef.current;
      if ((current === "playing" || current === "countdown") && !pausedRef.current) setPaused(true);
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [setPaused]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      const current = phaseRef.current;
      if (current === "playing") {
        if (!pausedRef.current) setPaused(true);
      } else if (current !== "countdown" && current !== "results") {
        // A finished round is left with Back to Play, so Escape can never throw an unsaved workout away.
        requestClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [requestClose, setPaused]);

  useEffect(() => {
    if (inputMode !== "practice") return;
    // Keys this page swallowed on the way down, so their release is swallowed too.
    const swallowed = new Set<string>();

    const onKeyDown = (event: KeyboardEvent) => {
      // Shortcuts such as Cmd/Ctrl + C, S or R belong to the browser, never to the game.
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (practiceGuide && event.key === " " && event.target instanceof HTMLButtonElement) return;
      const current = phaseRef.current;
      if ((current !== "playing" && current !== "countdown") || pausedRef.current) return;
      if (practiceRef.current?.onKeyDown(event.key)) {
        swallowed.add(event.key);
        event.preventDefault();
      }
    };
    const onKeyUp = (event: KeyboardEvent) => {
      // Always let go, even with a modifier held, so a key can never stick down.
      practiceRef.current?.onKeyUp(event.key);
      if (swallowed.delete(event.key)) event.preventDefault();
    };
    const onBlur = () => {
      swallowed.clear();
      practiceRef.current?.reset();
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, [inputMode, practiceGuide]);

  // --- small handlers --------------------------------------------------------------------------------------------

  function adoptVideoShape(event: SyntheticEvent<HTMLVideoElement>) {
    const { videoWidth, videoHeight } = event.currentTarget;
    if (!(videoWidth > 0) || !(videoHeight > 0)) return;
    const ratio = videoWidth / videoHeight;
    if (ratio < MIN_ASPECT_RATIO || ratio > MAX_ASPECT_RATIO) return;
    setAspect((before) => (before.w === videoWidth && before.h === videoHeight ? before : { w: videoWidth, h: videoHeight }));
  }

  function followPointer(event: ReactPointerEvent<HTMLDivElement>) {
    const controller = practiceRef.current;
    if (!controller) return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (!(rect.width > 0) || !(rect.height > 0)) return;
    controller.setPointer((event.clientX - rect.left) / rect.width, (event.clientY - rect.top) / rect.height);
  }

  function releasePointer(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.type === "pointerleave" || event.pointerType === "touch") practiceRef.current?.clearPointer();
  }

  function toggleSound() {
    const next = !muted;
    mutedRef.current = next;
    setMuted(next);
    writeMutedPreference(next);
    soundRef.current?.setMuted(next);
    if (!next) soundRef.current?.unlock();
  }

  function keepFocusInside(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key !== "Tab") return;
    const focusable = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []);
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (!first || !last) return;
    const active = document.activeElement;
    if (event.shiftKey && (active === first || active === dialogRef.current)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  }

  // --- view ------------------------------------------------------------------------------------------------------

  const camera = inputMode === "camera";
  const inRound = phase === "playing" || phase === "countdown";
  const showFallbackPill = camera && trackerSource === "motion_fallback" && ACTIVE_PHASES.has(phase);
  const mural = game.id === "kids_family_mural";
  const fallbackShortcut = mural ? "Switch to Brush Practice" : KEYBOARD_SHORTCUT_GAMES.has(game.id) ? "Switch to Keyboard Controls" : null;
  const stageStyle = { "--play-ratio": (aspect.w / aspect.h).toFixed(4) } as CSSProperties;

  const hasStageCard =
    phase === "starting" ||
    phase === "camera_error" ||
    phase === "framing" ||
    (phase === "countdown" && !paused) ||
    (phase === "playing" && (paused || safetyAutoPaused)) ||
    confirmLeave;

  return (
    <div
      className={cx(
        "play-overlay",
        ACTIVE_PHASES.has(phase) && "play-overlay--fullscreen",
        hasStageCard && "play-overlay--has-card",
        ACTIVE_PHASES.has(phase) && !camera && "play-overlay--practice",
        ACTIVE_PHASES.has(phase) && !camera && Boolean(practiceGuide) && "play-overlay--guided",
      )}
    >
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} className="play-dialog" onKeyDown={keepFocusInside}>
        <header className="play-head">
          <div className="play-title">
            <p className="eyebrow">{game.bodyLabel}</p>
            <h2 id={titleId}>{game.title}</h2>
          </div>

          {phase !== "results" ? (
            <div className="play-pills">
              {camera ? (
                <span className="play-pill play-pill--privacy">
                  <ShieldCheck size={14} aria-hidden="true" /> Camera stays on your device
                </span>
              ) : (
                <span className="play-pill">
                  <Keyboard size={14} aria-hidden="true" /> Practice Mode · no camera in use
                </span>
              )}
              {showFallbackPill ? (
                <span className="play-pill play-pill--quiet">
                  {mural ? "Basic motion mode can’t reach the lower dots. Brush practice keeps your picture."
                    : game.postureFocus ? "Basic motion mode · full joint-angle coaching needs body tracking" : "Basic motion mode"}
                </span>
              ) : null}
              {showFallbackPill && fallbackShortcut ? (
                <button type="button" className="play-link-btn" onClick={startPractice}>
                  {fallbackShortcut}
                </button>
              ) : null}
            </div>
          ) : null}

          {camera && ACTIVE_PHASES.has(phase) ? (
            <div role="group" aria-label="View" className="play-segment">
              <button type="button" aria-pressed={viewMode === "camera"} onClick={() => chooseView("camera")}>
                Camera + Glow
              </button>
              <button type="button" aria-pressed={viewMode === "avatar"} onClick={() => chooseView("avatar")}>
                Cartoon Avatar Only
              </button>
            </div>
          ) : null}

          <div className="play-tools">
            {fullscreenSupported ? (
              <button
                type="button"
                className="play-icon-btn"
                aria-label={isFullscreen ? "Exit full screen" : "Enter full screen"}
                onClick={toggleFullscreen}
              >
                {isFullscreen ? <Minimize2 size={18} aria-hidden="true" /> : <Maximize2 size={18} aria-hidden="true" />}
              </button>
            ) : null}
            <button type="button" className="play-icon-btn" aria-label={muted ? "Turn sound on" : "Mute sound"} onClick={toggleSound}>
              {muted ? <VolumeX size={20} aria-hidden="true" /> : <Volume2 size={20} aria-hidden="true" />}
            </button>
            <button type="button" className="play-icon-btn" aria-label="Close" onClick={askToLeave} disabled={phase === "results" && resultsSaving}>
              <X size={20} aria-hidden="true" />
            </button>
          </div>
        </header>

        <div className="play-body">
          {phase === "results" && result ? (
            <PlayResults
              key={roundId}
              game={game}
              result={result}
              weightKg={weightKg}
              windows={windows}
              familyCoPlay={familyCoPlay}
              canSaveToLog={canSaveToLog}
              usedPractice={resultUsedPractice}
              onPlayAgain={playAgain}
              onDone={requestClose}
              onLogged={onLogged}
              onSavingChange={setResultsSaving}
            />
          ) : (
            <div className="play-arena" data-testid="play-stage" data-aspect={`${aspect.w} / ${aspect.h}`} style={stageStyle}>
              <div
                className={cx("play-stage", !camera && "play-stage--practice")}
                onPointerMove={followPointer}
                onPointerDown={followPointer}
                onPointerUp={releasePointer}
                onPointerCancel={releasePointer}
                onPointerLeave={releasePointer}
              >
                <canvas ref={canvasRef} className="play-canvas" role="img" aria-label={`${game.title} play area`} />
                <video
                  ref={setVideoElement}
                  className="play-video"
                  autoPlay
                  muted
                  playsInline
                  aria-hidden="true"
                  tabIndex={-1}
                  onLoadedMetadata={adoptVideoShape}
                  onResize={adoptVideoShape}
                />
                {phase === "playing" ? <PlayHud hud={hud} repLabel={REP_LABEL[game.id]} sharedMural={mural} announce={!!practiceGuide} /> : null}
                {safetyBanner && (phase === "framing" || phase === "playing") && !safetyAutoPaused ? (
                  <div
                    role="alert"
                    data-testid="play-safety-banner"
                    className={cx(
                      "play-safety-banner",
                      safetyBanner.status === "too_close" ? "play-safety-banner--too_close" : "play-safety-banner--edge",
                    )}
                  >
                    <AlertTriangle size={18} aria-hidden="true" />
                    <span>{safetyBanner.message}</span>
                  </div>
                ) : null}
              </div>

              {phase === "starting" ? (
                <OverlayCard>
                  <p className="play-card-title" role="status">
                    Getting your camera ready…
                  </p>
                  <p className="text-muted">Your browser may ask to use your camera. Everything stays on your device.</p>
                  <GlassButton variant="secondary" onClick={startPractice}>
                    Play in Practice Mode
                  </GlassButton>
                </OverlayCard>
              ) : null}

              {phase === "camera_error" ? (
                <OverlayCard role="alert">
                  <Camera size={34} aria-hidden="true" className="play-card-icon" />
                  <h3 className="play-card-title">We couldn't open your camera</h3>
                  <p className="text-muted">{CAMERA_PROBLEM_COPY[problem ?? "unknown"]}</p>
                  <p className="text-muted">No worries, you can still play right now with your keyboard, mouse or finger.</p>
                  <div className="cluster play-card-actions">
                    <GlassButton onClick={startPractice}>Play in Practice Mode</GlassButton>
                    <GlassButton variant="secondary" onClick={beginCamera}>
                      Try Camera Again
                    </GlassButton>
                  </div>
                </OverlayCard>
              ) : null}

              {phase === "framing" ? (
                <FramingCard
                  game={game}
                  framing={framing ?? evaluateFraming(null, game.requiredZones, { seatedFriendly: game.seatedFriendly })}
                  onStartNow={startNow}
                  onKeyboard={startPractice}
                />
              ) : null}

              {phase === "countdown" && !paused ? (
                <OverlayCard>
                  <p className="play-countdown" data-testid="play-countdown" aria-live="assertive">
                    {countdownShown}
                  </p>
                  <p className="play-card-title">{game.id === "kids_croc_swim" ? "Get ready to swim!" : "Get ready!"}</p>
                  {game.id === "kids_croc_swim" ? (
                    <p className="text-muted play-help">{camera ? CROC_SWIM_CAMERA_START : CROC_SWIM_PRACTICE_START}</p>
                  ) : !camera ? (
                    <p className="text-muted play-help">{practiceGuide?.help ?? PRACTICE_HELP}</p>
                  ) : null}
                  <GlassButton variant="secondary" onClick={startNow}>
                    Start Now
                  </GlassButton>
                </OverlayCard>
              ) : null}

              {phase === "playing" && safetyAutoPaused && !paused && !confirmLeave ? (
                <OverlayCard role="alert" className="play-card--safety">
                  <AlertTriangle size={34} aria-hidden="true" className="play-card-icon" />
                  <h3 className="play-card-title">Step back from the screen</h3>
                  <p className="text-muted">
                    You're very close to your device. Take a step back into your safe play space — the round will resume automatically.
                  </p>
                  <GlassButton onClick={resumeFromSafety}>
                    <Play size={18} aria-hidden="true" /> I'm back — Continue
                  </GlassButton>
                </OverlayCard>
              ) : null}

              {inRound && paused && !confirmLeave ? (
                <OverlayCard>
                  <h3 className="play-card-title">Paused</h3>
                  <p className="text-muted">Your time is on hold. Take a breather, then jump back in.</p>
                  <GlassButton onClick={() => setPaused(false)}>
                    <Play size={18} aria-hidden="true" /> Resume
                  </GlassButton>
                </OverlayCard>
              ) : null}

              {confirmLeave ? (
                <OverlayCard role="group" label="Leave this round?">
                  <h3 className="play-card-title">Leave this round?</h3>
                  <p className="text-muted">Nothing from this round will be saved.</p>
                  <div className="cluster play-card-actions">
                    <GlassButton onClick={keepPlaying}>Keep Playing</GlassButton>
                    <GlassButton variant="secondary" onClick={requestClose}>
                      Leave
                    </GlassButton>
                  </div>
                </OverlayCard>
              ) : null}
            </div>
          )}

          {phase === "playing" ? (
            <div className="play-actions">
              {!paused ? (
                <button type="button" className="play-chip-btn" onClick={() => setPaused(true)}>
                  <Pause size={16} aria-hidden="true" /> Pause
                </button>
              ) : null}
              <button type="button" className="play-chip-btn" onClick={finish}>
                <Flag size={16} aria-hidden="true" /> Finish
              </button>
            </div>
          ) : null}
          {phase === "playing" && !camera && !paused ? <>
            {practiceGuide && <div className="cluster" role="group" aria-label={`${game.title} practice controls`}>
              {practiceGuide.actions.map(([label, ...keys]) => (
                <button key={label} type="button" className="play-chip-btn" onClick={() => {
                  for (const key of keys) {
                    practiceRef.current?.onKeyDown(key);
                    practiceRef.current?.onKeyUp(key);
                  }
                }}>{label}</button>
              ))}
            </div>}
            <p className="text-muted play-help play-help--below">
              {game.id === "kids_croc_swim" ? CROC_SWIM_PRACTICE_START : (practiceGuide?.help ?? PRACTICE_HELP)}
            </p>
          </> : null}
        </div>
      </div>
    </div>
  );
}

function OverlayCard({ children, role, label, className }: { children: ReactNode; role?: "alert" | "group"; label?: string; className?: string }) {
  return (
    <div className={cx("play-card", className)} role={role} aria-label={label}>
      {children}
    </div>
  );
}

function PlayHud({ hud, repLabel, sharedMural, announce }: { hud: Hud; repLabel: string; sharedMural: boolean; announce: boolean }) {
  return (
    <>
      <div className="play-hud">
        {!sharedMural && <div className="play-hud-chip">
          <span>Score</span>
          <strong>{hud.score}</strong>
        </div>}
        <div className="play-hud-chip">
          <span>{repLabel}</span>
          <strong>{hud.reps}</strong>
        </div>
        {hud.level !== null ? (
          <div className="play-hud-chip play-hud-chip--level">
            <span>Level</span>
            <strong>{hud.level}</strong>
          </div>
        ) : null}
        {hud.hearts !== null && hud.maxHearts !== null ? (
          <div className="play-hud-chip" role="img" aria-label={`${hud.hearts} of ${hud.maxHearts} hearts left`}>
            {Array.from({ length: hud.maxHearts }, (_, index) => (
              <Heart key={index} size={18} aria-hidden="true" className={index < (hud.hearts ?? 0) ? "play-heart play-heart--on" : "play-heart"} />
            ))}
          </div>
        ) : null}
        {hud.formAccuracyPct !== null ? (
          <div className={cx("play-hud-chip", hud.formValid ? "play-hud-chip--form-ok" : "play-hud-chip--form-warn")}>
            <span>Form</span>
            <strong>{`${hud.formAccuracyPct}%`}</strong>
          </div>
        ) : null}
        {hud.combo > 1 ? (
          <div className="play-hud-chip play-hud-chip--combo">
            <span>Streak</span>
            <strong>{`x${hud.combo}`}</strong>
          </div>
        ) : null}
        <div className="play-hud-chip play-hud-chip--time">
          <span>Time left</span>
          <strong role="timer" aria-label="Time left">
            {formatCountdownClock(hud.remainingSec)}
          </strong>
        </div>
      </div>
      {hud.checks.length > 0 ? (
        <ul className="play-form-checks" aria-label="Live posture checks">
          {hud.checks.map((check) => (
            <li key={check.id} data-ok={check.ok ? "true" : "false"}>
              <span>{check.label}</span>
              <strong>{check.measured}</strong>
            </li>
          ))}
        </ul>
      ) : null}
      <p className="play-prompt" aria-live={announce ? "polite" : undefined}>{hud.prompt}</p>
    </>
  );
}

const READINESS: ReadonlyArray<{ key: "hands" | "body" | "feet"; label: string }> = [
  { key: "hands", label: "Hands" },
  { key: "body", label: "Body" },
  { key: "feet", label: "Feet" },
];

function FramingCard({
  game,
  framing,
  onStartNow,
  onKeyboard,
}: {
  game: PlayGameDefinition;
  framing: FramingStatus;
  onStartNow: () => void;
  onKeyboard: () => void;
}) {
  return (
    // Sits low on the stage so the player can still see their whole body while stepping back into view.
    <OverlayCard className="play-card--framing">
      <BodyGuide />
      <h3 className="play-card-title">Let's get you in the picture</h3>
      <p className="play-framing-hint" aria-live="polite">
        {framing.ready ? "All set — starting automatically in a moment!" : framing.hint}
      </p>
      <p className="text-muted play-framing-space">Clear a small space around you before moving</p>
      <ul className="play-ready-pills" aria-label="What we can see">
        {READINESS.filter(({ key }) => framing.needs[key]).map(({ key, label }) => (
          <li key={key} data-ready={framing[key] ? "true" : "false"}>
            {framing[key] ? <Check size={14} aria-hidden="true" /> : <CircleDashed size={14} aria-hidden="true" />}
            <span>{label}</span>
            <span className="visually-hidden">{framing[key] ? "ready" : "not in view yet"}</span>
          </li>
        ))}
      </ul>
      {game.id === "kids_buddy_jump" ? (
        <p className="text-muted">On a quiet floor? Raise both hands high to hop your buddy over the hurdles.</p>
      ) : null}
      <div className="cluster play-card-actions">
        <GlassButton onClick={onStartNow}>Start Now</GlassButton>
        <GlassButton variant="secondary" onClick={onKeyboard}>
          Play with Keyboard
        </GlassButton>
      </div>
    </OverlayCard>
  );
}

/** A gentle dotted outline that shows where to stand. */
function BodyGuide() {
  return (
    <svg className="play-body-guide" viewBox="0 0 80 120" aria-hidden="true" focusable="false">
      <g fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeDasharray="1 6">
        <circle cx="40" cy="16" r="9" />
        <path d="M24 34 Q40 28 56 34 L60 70 L52 70 L50 112 L42 112 L40 80 L38 112 L30 112 L28 70 L20 70 Z" />
      </g>
    </svg>
  );
}
