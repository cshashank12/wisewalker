import { Camera, Check, Keyboard, Maximize2, Minimize2, RotateCcw, Volume2, VolumeX, X } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";

import { formatCountdownClock } from "../lib/playFormat";
import { createSoundEngine, readMutedPreference, writeMutedPreference, type SoundEngine } from "../play/audio/soundEffects";
import { getCartoonBuddy, type FaceGameDefinition } from "../play/catalog";
import type { ExpressionLiveStatus, ExpressionUpdate, FaceGesture } from "../play/face/expressions";
import { createFaceRound, stepFaceRound, type FaceGameId, type FaceRound } from "../play/face/faceGames";
import { useFaceCamera } from "../play/face/useFaceCamera";
import { recordKidsGameResult } from "../play/storage/kidsScores";
import { exitStageFullscreen, useFullscreenStage } from "../play/useFullscreenStage";
import type { BuddyId, PlayMode } from "../play/types";
import { FacePlayScene, GESTURE_LABEL } from "./FacePlayScene";
import { GlassButton } from "./GlassPrimitives";

export interface FacePlayStageProps {
  faceGame: FaceGameDefinition;
  audience: PlayMode;
  buddy: BuddyId;
  launcher: HTMLButtonElement;
  onClose: () => void;
  onKidsResult?: () => void;
}

type Mode = "setup" | "opening" | "camera" | "practice" | "error" | "results";
type SequenceRound = Extract<FaceRound, { playheadSec: number }>;

const PRACTICE = "Play with keys or touch";
const FRAMING_HINT = {
  calibrating: "Hold a comfortable, relaxed face for a moment.",
  missing: "Bring one face into the frame, then relax.",
  stale: "The picture has paused. Face the camera and relax to resume.",
} as const;

const SETUP_STEPS: Record<FaceGameId, readonly string[]> = {
  firefly_garden: [
    "Give a small, gentle smile to light up the firefly on the leaf.",
    "Relax your face to let the firefly float up into the night sky.",
  ],
  eyebrow_elevator: [
    "Raise your eyebrows gently to lift the elevator up a floor.",
    "Relax your face to open the doors and meet a surprise friend!",
  ],
  silent_sound_studio: [
    "Watch the puppet show 3 silent mouth shapes: Oo (round lips) or Ee (wide smile).",
    "Copy the 3 shapes in the exact same order when it is your turn.",
    "Create your own 3-shape tune and watch the puppet sing it back!",
  ],
  mirror_mischief: [
    "Watch your buddy do 2 moves in the mirror: Smile or Raise brows.",
    "Copy those 2 moves in order when it is your turn.",
    "Choose 2 moves of your own and watch your buddy echo you!",
  ],
};

const EMPTY_LIVE: ExpressionLiveStatus = { livePose: null, needsRelax: false };

function phaseBadgeFor(round: FaceRound, waiting: boolean): { text: string; tone: "wait" | "watch" | "turn" | "create" | "relax" | "celebrate" } {
  if (waiting) return { text: "Finding your face…", tone: "wait" };
  if (round.phase === "demo" || round.phase === "retry") return { text: "WATCH", tone: "watch" };
  if (round.phase === "listen") return { text: "YOUR TURN — COPY", tone: "turn" };
  if (round.phase === "compose") return { text: "YOUR TURN — CREATE", tone: "create" };
  if (round.phase === "replay") return { text: "PLAYING YOUR CREATION", tone: "celebrate" };
  if (round.phase === "act") return { text: "STEP 1 OF 2", tone: "turn" };
  return { text: "STEP 2 OF 2 — NOW RELAX", tone: "relax" };
}

function liveCameraText(waiting: boolean, status: ExpressionLiveStatus): string {
  if (waiting) return "Finding a relaxed face…";
  const poseName = status.livePose === "rest" ? "Relaxed" : status.livePose ? GESTURE_LABEL[status.livePose] : "Ready";
  if (status.needsRelax) return `Camera sees: ${poseName} · Relax your face first`;
  return `Camera sees: ${poseName}`;
}

const freshRound = (game: FaceGameDefinition) => createFaceRound(game.id, Math.floor(Math.random() * 0x7fffffff));
function caption(round: FaceRound, buddy: BuddyId) {
  if (round.id === "firefly_garden") return `${round.scene.released} released · ${round.scene.lit ? "Firefly lit" : "Firefly resting"}`;
  if (round.id === "eyebrow_elevator") return `Floor ${round.scene.floor} · ${round.scene.passenger ?? "Doors closed"}`;
  const input = round.phase === "listen" || round.phase === "compose";
  const who = round.id === "mirror_mischief" ? getCartoonBuddy(buddy).name : "Puppet stage";
  if (input) return `Your ${round.phase === "listen" ? "copy" : "creation"} · ${round.scene.input.map((g) => GESTURE_LABEL[g]).join(" → ") || "Ready"}`;
  return `${who} · ${round.phase === "replay" ? "Playing your creation" : "Watch the demonstration"}`;
}

export function FacePlayStage({ faceGame, audience, buddy, launcher, onClose, onKidsResult }: FacePlayStageProps) {
  const titleId = useId();
  const dialog = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const { start, read, release } = useFaceCamera(video);
  const {
    supported: fullscreenSupported,
    isFullscreen,
    enter: enterFullscreen,
    exit: exitFullscreen,
    toggle: toggleFullscreen,
  } = useFullscreenStage();
  const [mode, setMode] = useState<Mode>("setup");
  const [duration, setDuration] = useState<30 | 60>(30);
  const [remaining, setRemaining] = useState<number>(duration);
  const [framing, setFraming] = useState<ExpressionUpdate["framing"]>("calibrating");
  const [liveStatus, setLiveStatus] = useState<ExpressionLiveStatus>(EMPTY_LIVE);
  const liveStatusRef = useRef<ExpressionLiveStatus>(EMPTY_LIVE);
  const [error, setError] = useState("");
  const [round, setRound] = useState(() => freshRound(faceGame));
  const current = useRef(round);
  const elapsed = useRef(0);
  const beforePair = useRef<FaceRound | null>(null);
  const [encore, setEncore] = useState<SequenceRound | null>(null);
  const [encoreNumber, setEncoreNumber] = useState(0);
  const [muted, setMuted] = useState(readMutedPreference);
  const sound = useRef<SoundEngine | null>(null);

  const syncLiveStatus = useCallback((next: ExpressionLiveStatus) => {
    const prev = liveStatusRef.current;
    if (prev.livePose === next.livePose && prev.needsRelax === next.needsRelax) return;
    liveStatusRef.current = next;
    setLiveStatus(next);
  }, []);

  const closeAll = useCallback(() => {
    exitFullscreen();
    release();
    onClose();
  }, [exitFullscreen, onClose, release]);

  useEffect(() => {
    const engine = createSoundEngine();
    engine.setMuted(readMutedPreference());
    sound.current = engine;
    const overflow = document.body.style.overflow;
    const background = Array.from(document.body.children).filter((node): node is HTMLElement =>
      node instanceof HTMLElement && !node.contains(dialog.current) && !node.inert);
    for (const node of background) node.inert = true;
    document.body.style.overflow = "hidden";
    dialog.current?.focus();
    return () => {
      exitStageFullscreen();
      engine.dispose();
      for (const node of background) node.inert = false;
      document.body.style.overflow = overflow;
      launcher.focus();
    };
  }, [launcher]);

  useEffect(() => {
    // Starting playback can disable the control the player just used; some browsers drop focus to body.
    if (!dialog.current?.contains(document.activeElement) || document.activeElement?.matches(":disabled")) dialog.current?.focus();
  }, [mode, round.phase]);

  const step = useCallback((dt: number, gesture: FaceGesture | null) => {
    const prev = current.current;
    const next = stepFaceRound(prev, dt, gesture);
    if (prev.phase === "act" && next.phase === "relax") beforePair.current = prev;
    if (next.phase !== "relax") beforePair.current = null;
    current.current = next;
    // Playback time changes every frame; only a new visible cue needs a render.
    if (prev.prompt !== next.prompt || prev.phase !== next.phase || prev.turns !== next.turns) setRound(next);
    for (const event of next.events) sound.current?.play(event.note);
  }, []);

  const discardUnfinishedPair = useCallback(() => {
    // A disappearance is neither a release nor a reason to leave a lit firefly waiting for one.
    if (!beforePair.current) return;
    current.current = beforePair.current;
    setRound(beforePair.current);
    beforePair.current = null;
  }, []);

  function useCamera() {
    sound.current?.unlock();
    enterFullscreen();
    setMode("opening");
    setFraming("calibrating");
    syncLiveStatus(EMPTY_LIVE);
    void start(faceGame.gestures, () => setMode("camera"), (message) => {
      discardUnfinishedPair();
      syncLiveStatus(EMPTY_LIVE);
      setError(message);
      setMode("error");
    });
  }
  function practice() {
    sound.current?.unlock();
    enterFullscreen();
    release();
    discardUnfinishedPair();
    syncLiveStatus(EMPTY_LIVE);
    setMode("practice");
  }
  function reset() {
    const next = freshRound(faceGame);
    current.current = next;
    setRound(next);
    beforePair.current = null;
    elapsed.current = 0;
    setRemaining(duration);
    setEncoreNumber(0);
    setEncore(null);
    syncLiveStatus(EMPTY_LIVE);
    setMode("setup");
  }
  function toggleMute() {
    setMuted(!muted);
    sound.current?.setMuted(!muted);
    writeMutedPreference(!muted);
    if (muted) sound.current?.unlock();
  }

  useEffect(() => {
    if (mode !== "practice" && mode !== "camera") return;
    function visiblePracticeStart() {
      return mode === "practice" && document.visibilityState !== "hidden" ? performance.now() : null;
    }
    let last = visiblePracticeStart();
    let raf: number;
    function advanceClock(now: number) {
      const delta = last === null ? 0 : Math.max(0, now - last) / 1000;
      elapsed.current = Math.min(duration, elapsed.current + delta);
      return delta;
    }
    function tick() {
      const now = performance.now();
      let gesture: FaceGesture | null = null;
      let ready = document.visibilityState !== "hidden";
      if (mode === "camera" && ready) {
        // A newly presented video frame can be newer than this RAF's scheduled timestamp.
        const update = read(now);
        setFraming(update.framing);
        syncLiveStatus({ livePose: update.livePose, needsRelax: update.needsRelax });
        ready = update.framing === "ready";
        gesture = update.gesture;
        if (!ready) discardUnfinishedPair();
      }
      if (ready) {
        const delta = advanceClock(now);
        step(delta, gesture); // Playback clamps its own animation step, not the round clock.
        const left = Math.max(0, Math.ceil(duration - elapsed.current - 1e-6));
        setRemaining(left);
        if (left === 0) {
          release();
          discardUnfinishedPair();
          syncLiveStatus(EMPTY_LIVE);
          setRound(current.current);
          setMode("results");
          const { id, turns } = current.current;
          if (audience === "kids" && id !== "firefly_garden") {
            recordKidsGameResult(id, turns, Math.min(3, turns));
            onKidsResult?.();
          }
          return;
        }
      }
      last = ready ? now : null;
      raf = requestAnimationFrame(tick);
    }
    function visibilityChanged() {
      if (mode === "practice" && document.visibilityState === "hidden") advanceClock(performance.now());
      last = visiblePracticeStart();
    }
    document.addEventListener("visibilitychange", visibilityChanged);
    raf = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(raf); document.removeEventListener("visibilitychange", visibilityChanged); };
  }, [mode, read, discardUnfinishedPair, duration, step, release, audience, onKidsResult, syncLiveStatus]);

  useEffect(() => {
    const final = current.current;
    if (mode !== "results" || !encoreNumber || !("playheadSec" in final) || !final.scene.creation.length) return;
    let play: FaceRound = { ...final, phase: "replay", playheadSec: 0, events: [], scene: { ...final.scene, cue: null, input: [], lastMismatch: null } };
    let last: number | null = null;
    let frame: number;
    function tick(now: number) {
      play = stepFaceRound(play, last === null ? 0 : (now - last) / 1000, null);
      last = now;
      if (play.phase !== "replay") { setEncore(null); return; }
      setEncore(play);
      for (const event of play.events) sound.current?.play(event.note);
      frame = requestAnimationFrame(tick);
    }
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [mode, encoreNumber]);

  function handleKey(event: KeyboardEvent<HTMLDivElement>) {
    if (event.repeat && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); return; }
    if (event.key === "Escape") { event.preventDefault(); closeAll(); return; }
    if (event.key === "Tab") {
      const nodes = dialog.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)");
      const first = nodes?.[0];
      const last = nodes?.[nodes.length - 1];
      if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog.current)) {
        event.preventDefault(); last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault(); first?.focus();
      }
    }
    if (mode !== "practice" || event.ctrlKey || event.metaKey || event.altKey || !["1", "2"].includes(event.key)) return;
    event.preventDefault();
    const choice = faceGame.gestures[Number(event.key) - 1];
    if (!event.repeat && choice) step(0, choice);
  }

  const playing = mode === "practice" || mode === "camera";
  const waiting = mode === "camera" && framing !== "ready";
  const showing = encore ?? round;
  const creation = "creation" in round.scene ? round.scene.creation : [];
  const accepting = !["demo", "retry", "replay"].includes(round.phase);
  const turns = `${round.turns} ${round.turns === 1 ? "turn" : "turns"}`;
  const stars = Math.min(3, round.turns);
  const curtainCall = mode === "results" && !encore && "creation" in round.scene;
  const sceneCaption = mode === "setup" ? faceGame.tagline : curtainCall
    ? `${round.id === "silent_sound_studio" ? "Puppet stage" : getCartoonBuddy(buddy).name} · Curtain call`
    : caption(showing, buddy);
  const phaseBadge = phaseBadgeFor(round, waiting);
  const isTwoStep = round.id === "firefly_garden" || round.id === "eyebrow_elevator";
  const sequenceRound = "target" in round ? round : null;

  return <div className={`play-overlay face-overlay${playing ? " face-overlay--playing" : ""}`}>
    <div ref={dialog} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}
      className={`face-dialog${playing ? " face-dialog--playing" : ""}`}
      style={{ "--face-ink": faceGame.accentColor } as CSSProperties} onKeyDown={handleKey}>
      <header className="face-header">
        <div>
          <p className="eyebrow">WalkWise arcade / Face Play</p>
          <h2 id={titleId}>{faceGame.title}</h2>
        </div>
        {playing && (
          <div className="face-hud face-hud--header">
            <span className="face-hud-chip" role="timer" aria-label="Time left">{formatCountdownClock(remaining)}</span>
            <span className="face-hud-chip" aria-label="Completed turns">{turns}</span>
          </div>
        )}
        <div className="face-actions">
          {fullscreenSupported && (
            <button type="button" className="play-icon-btn" onClick={toggleFullscreen}
              aria-label={isFullscreen ? "Exit full screen" : "Enter full screen"}>
              {isFullscreen ? <Minimize2 size={18} aria-hidden="true" /> : <Maximize2 size={18} aria-hidden="true" />}
            </button>
          )}
          <button type="button" className="play-icon-btn" onClick={toggleMute} aria-label={muted ? "Unmute sound" : "Mute sound"}>
            {muted ? <VolumeX aria-hidden="true" /> : <Volume2 aria-hidden="true" />}
          </button>
          <button type="button" className="play-icon-btn" aria-label="Close game" onClick={closeAll}><X aria-hidden="true" /></button>
        </div>
      </header>

      {/* Keep the video element mounted across modes so useFaceCamera always has a live ref; visible only in active camera play. */}
      <video ref={video} className={mode === "camera" ? "face-preview face-preview--corner" : "play-video"} playsInline muted aria-hidden="true" />

      {playing ? (
        <div className="face-theater">
          <div className="face-stage-banner">
            <span className="face-phase-pill" data-testid="face-phase-banner" data-tone={phaseBadge.tone}>{phaseBadge.text}</span>
            <p className="face-prompt" role="status">{waiting ? FRAMING_HINT[framing] : round.prompt}</p>
          </div>

          <figure className="face-figure face-figure--theater">
            <FacePlayScene round={showing} buddy={buddy} poster={false} curtainCall={false} />
            <figcaption className="face-figure-bar">
              <span>{sceneCaption}</span>
              {mode === "camera" && (
                <span className="face-live-badge" data-testid="face-live-status" data-relax={liveStatus.needsRelax ? "true" : "false"}>
                  {liveCameraText(waiting, liveStatus)}
                </span>
              )}
            </figcaption>
          </figure>

          {isTwoStep ? (
            <ol className="face-two-step" aria-label="Two-step guide">
              <li className="face-step-card" data-active={round.phase === "act" ? "true" : "false"} data-done={round.phase === "relax" ? "true" : "false"}>
                <span className="face-step-num">{round.phase === "relax" ? <Check size={14} aria-hidden="true" /> : "1"}</span>
                <span>{round.id === "firefly_garden" ? "Smile gently to light the firefly" : "Raise eyebrows to go up a floor"}</span>
              </li>
              <li className="face-step-card" data-active={round.phase === "relax" ? "true" : "false"} data-done="false">
                <span className="face-step-num">2</span>
                <span>{round.id === "firefly_garden" ? "Relax your face to release it" : "Relax your face to open the doors"}</span>
              </li>
            </ol>
          ) : sequenceRound ? (
            <ol className="face-slots" aria-label="Sequence progress">
              {sequenceRound.target.map((_, idx) => {
                const isPlayback = sequenceRound.phase === "demo" || sequenceRound.phase === "retry" || sequenceRound.phase === "replay";
                const activeCue = isPlayback && sequenceRound.scene.cue?.index === idx ? sequenceRound.scene.cue.gesture : null;
                const filledInput = !isPlayback && idx < sequenceRound.scene.input.length ? sequenceRound.scene.input[idx] : null;
                const isNextInput = !isPlayback && idx === sequenceRound.scene.input.length;
                return (
                  <li
                    key={idx}
                    className="face-slot"
                    data-active={activeCue || isNextInput ? "true" : "false"}
                    data-done={filledInput ? "true" : "false"}
                  >
                    <span className="face-slot-num">{filledInput ? <Check size={14} aria-hidden="true" /> : idx + 1}</span>
                    <span className="face-slot-val">
                      {activeCue ? GESTURE_LABEL[activeCue] : filledInput ? GESTURE_LABEL[filledInput] : isNextInput ? "Your move" : "…"}
                    </span>
                  </li>
                );
              })}
            </ol>
          ) : null}

          <div className="face-controls-bar">
            {mode === "practice" ? (
              <>
                <div className="face-keys" role="group" aria-label="Practice controls">
                  {faceGame.gestures.map((g, i) => {
                    const isNext = isTwoStep
                      ? (round.phase === "act" ? g !== "rest" : g === "rest")
                      : accepting;
                    return (
                      <button
                        key={g}
                        type="button"
                        className={isNext ? "face-key face-key--next" : "face-key"}
                        data-next={isNext ? "true" : "false"}
                        disabled={!accepting}
                        aria-keyshortcuts={String(i + 1)}
                        onClick={() => step(0, g)}
                      >
                        {GESTURE_LABEL[g]} <kbd>{i + 1}</kbd>
                      </button>
                    );
                  })}
                </div>
                <p className="face-tip">
                  {accepting ? "Tap a button or press 1 / 2." : "Watch first — the buttons light up on your turn."}
                </p>
              </>
            ) : (
              <div className="face-camera-footer">
                <p className="face-tip">Small movements work best. Return to a relaxed face between repeated moves. Video stays on your device.</p>
                <GlassButton variant="secondary" onClick={practice}>
                  <Keyboard size={18} aria-hidden="true" /> {PRACTICE}
                </GlassButton>
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="face-layout">
          <figure className="face-figure">
            <FacePlayScene round={showing} buddy={buddy} poster={mode === "setup"} curtainCall={curtainCall} />
            <figcaption>{sceneCaption}</figcaption>
          </figure>
          <div className="face-panel">
            {mode === "setup" && <>
              <p className="eyebrow">How to play</p>
              <ol className="face-setup-steps" aria-label="Steps to play">
                {SETUP_STEPS[faceGame.id].map((stepText, idx) => (
                  <li key={idx}>
                    <span className="face-step-num">{idx + 1}</span>
                    <span>{stepText}</span>
                  </li>
                ))}
              </ol>
              <div className="stack-tight"><strong>Round length</strong>
                <div role="group" aria-label="Face round length" className="pace-pills">
                  {([30, 60] as const).map((sec) => <button key={sec} type="button" className="pace-pill" aria-pressed={duration === sec}
                    onClick={() => { setDuration(sec); setRemaining(sec); }}>{sec} seconds</button>)}
                </div>
              </div>
              <p className="face-tip">Camera play starts with one relaxed face. Video stays on this device. No recordings or microphone.</p>
            </>}
            {mode === "opening" && <p role="status">Opening your camera and loading face tracking… Keep one comfortably relaxed face in view.</p>}
            {mode === "error" && <p role="alert" className="face-tip">{error}</p>}
            {mode === "results" && <>
              <p className="eyebrow">Face Play / Finale</p><h3>Round complete!</h3>
              <p>{duration} seconds of play · {turns}</p>
              {round.id === "firefly_garden" ? <p>{round.scene.released} {round.turns === 1 ? "firefly" : "fireflies"} released into the garden.</p> :
                round.id === "eyebrow_elevator" ? <p>{round.turns} {round.turns === 1 ? "passenger" : "passengers"} met at the lift.</p> :
                  creation.length > 0 ? <>
                    <strong>{round.id === "silent_sound_studio" ? "Your tune" : "Your moves"}: {creation.map((g) => GESTURE_LABEL[g]).join(" → ")}</strong>
                    {encore && <p role="status">{encore.prompt}</p>}
                    <GlassButton variant="secondary" onClick={() => { sound.current?.unlock(); setEncoreNumber((n) => n + 1); }}>
                      <RotateCcw size={16} aria-hidden="true" /> Replay {round.id === "silent_sound_studio" ? "my tune" : "my moves"}
                    </GlassButton>
                  </> : <p>{round.phase === "compose" && round.scene.input.length ? `Your first shapes: ${round.scene.input.map((g) => GESTURE_LABEL[g]).join(" → ")}` : "Try another round to make your own sequence."}</p>}
              {audience === "kids" && <p className="face-tip">{stars} {stars === 1 ? "star" : "stars"} for your shelf on this device.</p>}
              <GlassButton onClick={reset}>Play again</GlassButton>
              <GlassButton variant="secondary" onClick={closeAll}>Back to games</GlassButton>
            </>}
            <div className={mode !== "results" ? "face-cta-bar" : "face-cta-bar face-cta-bar--inline"}>
              {(mode === "setup" || mode === "error") && <GlassButton onClick={useCamera}><Camera size={18} aria-hidden="true" />
                {mode === "error" ? "Retry camera" : "Use camera"}</GlassButton>}
              {mode !== "results" && <GlassButton variant="secondary" onClick={practice}>
                <Keyboard size={18} aria-hidden="true" /> {PRACTICE}</GlassButton>}
            </div>
          </div>
        </div>
      )}
    </div>
  </div>;
}
