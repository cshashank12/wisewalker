import { motion } from "framer-motion";
import { Flame, PartyPopper, Pause, Play, Trash2, TriangleAlert } from "lucide-react";
import { useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";

import { apiClient } from "../api/client";
import { friendlyMessage } from "../api/errors";
import type { ExerciseCategory, ExerciseLog, ExerciseLogInput, TimingTag } from "../api/types";
import { GlassButton, GlassCard } from "./GlassPrimitives";
import { MicroMoveFigure } from "./MicroMoveFigure";

/** Where an in-progress move is kept so a reload picks it up again. */
export const ACTIVE_TIMER_STORAGE_KEY = "walkwise_active_timer_v1";

export interface GuidedSessionSpec {
  exercise_slug: string;
  exercise_name: string;
  category: ExerciseCategory;
  duration_min: number;
  speed_kmh?: number | null;
  cadence_spm?: number | null;
  estimated_kcal: number;
  timing_tag: TimingTag;
  talk_test_cue: string;
}

/**
 * What is saved while a move is under way. Elapsed time is `pausedElapsedSec` plus, while running,
 * the wall-clock time since `startedAtMs` (the moment the clock last started or resumed).
 *
 * In storage the same moment is also written as `startedAt` (ISO text) and `elapsedSec` (the
 * paused elapsed seconds), the documented `{ session, startedAt, elapsedSec }` shape. Either
 * spelling is understood when reading; the fields above win when both are present.
 */
export interface ActiveTimerState {
  session: GuidedSessionSpec;
  startedAtMs: number;
  pausedElapsedSec: number;
  isPaused: boolean;
  /** One id for the whole workout, so saving it twice can never count it twice. */
  externalEventId: string;
  /** Who started the move. On a shared device another signed-in person never sees it or saves it. */
  userId?: string;
}

export interface GuidedTimerModalProps {
  /** The move to run; `null` keeps the timer closed. */
  session: GuidedSessionSpec | null;
  onClose: () => void;
  /** Called once the move has been saved, with the stored log. */
  onLogged?: (log: ExerciseLog) => void;
  /** The signed-in person: their unsaved move is resumed, anyone else's is left untouched and unseen. */
  userId?: string;
}

const TICK_MS = 250;
const CELEBRATION_MS = 4500;
const HELD_OVER_NOTICE = "You have an unsaved move — finish or discard it first.";
const RING_RADIUS = 52;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

// --- saved timer -------------------------------------------------------------------------

function browserStorage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isSession(value: unknown): value is GuidedSessionSpec {
  return (
    isRecord(value) &&
    typeof value.exercise_slug === "string" &&
    typeof value.exercise_name === "string" &&
    typeof value.duration_min === "number" &&
    Number.isFinite(value.duration_min) &&
    value.duration_min > 0
  );
}

function newExternalEventId(): string {
  const random = globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
  return `web-timer-${random}`;
}

function finiteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** A start time given as milliseconds or as ISO text. */
function startTimeMs(value: unknown): number | null {
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return finiteNumber(value);
}

function parseActiveTimer(raw: string): ActiveTimerState | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(parsed) || !isSession(parsed.session)) return null;

  const startedAtMs = startTimeMs(parsed.startedAtMs) ?? startTimeMs(parsed.startedAt);
  if (startedAtMs === null) return null;
  const pausedElapsedSec = Math.max(0, finiteNumber(parsed.pausedElapsedSec) ?? finiteNumber(parsed.elapsedSec) ?? 0);
  const externalEventId = typeof parsed.externalEventId === "string" && parsed.externalEventId ? parsed.externalEventId : newExternalEventId();
  const timer: ActiveTimerState = { session: parsed.session, startedAtMs, pausedElapsedSec, isPaused: parsed.isPaused === true, externalEventId };
  if (typeof parsed.userId === "string" && parsed.userId) timer.userId = parsed.userId;
  return timer;
}

function readStoredTimer(): ActiveTimerState | null {
  try {
    const raw = browserStorage()?.getItem(ACTIVE_TIMER_STORAGE_KEY) ?? null;
    return raw ? parseActiveTimer(raw) : null;
  } catch {
    return null;
  }
}

/**
 * The move saved by an earlier visit, or `null` when none is under way. Reading never changes what is
 * stored: only a confirmed save or an explicit discard lets go of a move, however old it is.
 *
 * Given the signed-in person's `userId`, a move someone else started is treated as absent (and left
 * in place for them). A move saved before moves were tagged with their owner belongs to whoever reads it.
 */
export function readActiveTimer(userId?: string): ActiveTimerState | null {
  const timer = readStoredTimer();
  if (timer && userId && timer.userId && timer.userId !== userId) return null;
  return timer;
}

function writeActiveTimer(timer: ActiveTimerState): void {
  try {
    const stored = { ...timer, startedAt: new Date(timer.startedAtMs).toISOString(), elapsedSec: timer.pausedElapsedSec };
    browserStorage()?.setItem(ACTIVE_TIMER_STORAGE_KEY, JSON.stringify(stored));
  } catch {
    // Private browsing can refuse writes; the timer still runs, it just will not survive a reload.
  }
}

function clearActiveTimer(): void {
  try {
    browserStorage()?.removeItem(ACTIVE_TIMER_STORAGE_KEY);
  } catch {
    // Nothing stored, nothing to clear.
  }
}

/**
 * Called when a person signs out: lets go of their unsaved move (and of one with no recorded owner) so
 * the next person on this device can never inherit it. A move that belongs to someone else stays put.
 */
export function clearActiveTimerOnSignOut(userId: string | undefined): void {
  const timer = readStoredTimer();
  if (timer?.userId && timer.userId !== userId) return;
  clearActiveTimer();
}

function sameMove(a: GuidedSessionSpec, b: GuidedSessionSpec): boolean {
  return a.exercise_slug === b.exercise_slug && a.duration_min === b.duration_min && (a.speed_kmh ?? null) === (b.speed_kmh ?? null);
}

interface StartedTimer {
  timer: ActiveTimerState;
  /** True when an unsaved move for something else was already waiting, so that one is shown instead. */
  heldOver: boolean;
}

/**
 * Picks up the saved timer when it is this very move; otherwise starts a fresh one. A saved move for
 * something else is never replaced: it stays on screen until it is saved or explicitly discarded.
 */
function resumeOrStart(session: GuidedSessionSpec, userId: string | undefined): StartedTimer {
  const saved = readActiveTimer(userId);
  if (saved) return { timer: userId && !saved.userId ? { ...saved, userId } : saved, heldOver: !sameMove(saved.session, session) };
  const timer: ActiveTimerState = { session, startedAtMs: Date.now(), pausedElapsedSec: 0, isPaused: false, externalEventId: newExternalEventId() };
  if (userId) timer.userId = userId;
  return { timer, heldOver: false };
}

// --- time and saving ---------------------------------------------------------------------

function totalSeconds(session: GuidedSessionSpec): number {
  return session.duration_min * 60;
}

function elapsedAt(timer: ActiveTimerState, nowMs: number): number {
  const running = timer.isPaused ? 0 : Math.max(0, (nowMs - timer.startedAtMs) / 1000);
  return Math.min(totalSeconds(timer.session), Math.max(0, timer.pausedElapsedSec + running));
}

function formatClock(totalSec: number): string {
  const whole = Math.max(0, Math.ceil(totalSec));
  const minutes = Math.floor(whole / 60);
  const seconds = whole % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

function formatElapsedClock(totalSec: number): string {
  const whole = Math.max(0, Math.floor(totalSec));
  const minutes = Math.floor(whole / 60);
  const seconds = whole % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

function roundToTenth(value: number): number {
  return Math.round(value * 10) / 10;
}

/** What gets saved, fixed the moment a person finishes so every retry sends exactly the same workout. */
interface SaveSnapshot {
  elapsedSec: number;
  durationMin: number;
  startedAt: string;
  endedAt: string;
}

function snapshotFor(timer: ActiveTimerState, nowMs: number): SaveSnapshot {
  const total = totalSeconds(timer.session);
  const elapsedSec = elapsedAt(timer, nowMs);
  const completed = elapsedSec >= total - 0.001;
  const durationMin = completed ? timer.session.duration_min : Math.max(0.1, roundToTenth(elapsedSec / 60));
  const completedAtMs = timer.startedAtMs + (total - timer.pausedElapsedSec) * 1000;
  const endedAtMs = completed && !timer.isPaused ? Math.min(nowMs, completedAtMs) : nowMs;
  return {
    elapsedSec,
    durationMin,
    startedAt: new Date(endedAtMs - durationMin * 60_000).toISOString(),
    endedAt: new Date(endedAtMs).toISOString(),
  };
}

function toLogInput(session: GuidedSessionSpec, externalEventId: string, snapshot: SaveSnapshot): ExerciseLogInput {
  return {
    exercise_slug: session.exercise_slug,
    exercise_name: session.exercise_name,
    category: session.category,
    duration_min: snapshot.durationMin,
    speed_kmh: session.speed_kmh ?? null,
    // The rhythm on screen is estimated from the speed; only a sensor's measured rhythm is ever saved.
    cadence_spm: null,
    timing_tag: session.timing_tag,
    started_at: snapshot.startedAt,
    ended_at: snapshot.endedAt,
    external_event_id: externalEventId,
  };
}

// --- dialog ------------------------------------------------------------------------------

type Phase = "running" | "saving" | "failed" | "saved";

const FOCUSABLE = 'button:not(:disabled), [href], input:not(:disabled), [tabindex]:not([tabindex="-1"])';

function sessionKey(session: GuidedSessionSpec): string {
  return `${session.exercise_slug}|${session.duration_min}|${session.speed_kmh ?? ""}`;
}

export function GuidedTimerModal({ session, onClose, onLogged, userId }: GuidedTimerModalProps) {
  if (!session) return null;
  return createPortal(
    <TimerDialog key={`${userId ?? ""}|${sessionKey(session)}`} session={session} onClose={onClose} onLogged={onLogged} userId={userId} />,
    document.body,
  );
}

interface TimerDialogProps {
  session: GuidedSessionSpec;
  onClose: () => void;
  onLogged?: (log: ExerciseLog) => void;
  userId?: string;
}

function TimerDialog({ session: requested, onClose, onLogged, userId }: TimerDialogProps) {
  const titleId = useId();
  const ringId = `${useId().replace(/[^a-zA-Z0-9_-]/g, "")}-ring`;
  const [started] = useState<StartedTimer>(() => resumeOrStart(requested, userId));
  const [timer, setTimer] = useState<ActiveTimerState>(started.timer);
  // The move on screen is the one in storage, which is not always the one that was asked for.
  const session = timer.session;
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [phase, setPhase] = useState<Phase>("running");
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saved, setSaved] = useState<ExerciseLog | null>(null);
  const [confirmingDiscard, setConfirmingDiscard] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  const snapshotRef = useRef<SaveSnapshot | null>(null);
  const savingRef = useRef(false);
  const mountedRef = useRef(true);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const total = totalSeconds(session);
  const elapsedSec = elapsedAt(timer, nowMs);
  const remainingSec = Math.max(0, total - elapsedSec);
  const complete = remainingSec <= 0;
  const ticking = phase === "running" && !timer.isPaused && !complete;
  const burnedKcal = complete ? session.estimated_kcal : session.estimated_kcal * (elapsedSec / total);
  const progress = total > 0 ? elapsedSec / total : 0;
  const speed = session.speed_kmh ?? null;

  function commit(next: ActiveTimerState, atMs: number) {
    setTimer(next);
    setNowMs(atMs);
    writeActiveTimer(next);
  }

  useEffect(() => {
    writeActiveTimer(timer);
    // Only the move as first shown is remembered here; later changes are written where they happen.
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    dialogRef.current?.focus();
    return () => {
      mountedRef.current = false;
      document.body.style.overflow = previousOverflow;
      previouslyFocused?.focus();
    };
  }, []);

  useEffect(() => {
    if (!ticking) return;
    setNowMs(Date.now());
    const id = setInterval(() => setNowMs(Date.now()), TICK_MS);
    return () => clearInterval(id);
  }, [ticking]);

  useEffect(() => {
    if (phase !== "saved") return;
    const id = setTimeout(() => onCloseRef.current(), CELEBRATION_MS);
    return () => clearTimeout(id);
  }, [phase]);

  function pause() {
    const atMs = Date.now();
    commit({ ...timer, isPaused: true, pausedElapsedSec: elapsedAt(timer, atMs), startedAtMs: atMs }, atMs);
  }

  function resume() {
    const atMs = Date.now();
    commit({ ...timer, isPaused: false, startedAtMs: atMs }, atMs);
  }

  function discard() {
    clearActiveTimer();
    onClose();
  }

  async function finish() {
    if (savingRef.current) return;
    savingRef.current = true;
    setSaveError(null);
    setPhase("saving");

    let log: ExerciseLog;
    try {
      if (!snapshotRef.current) {
        const atMs = Date.now();
        const snapshot = snapshotFor(timer, atMs);
        snapshotRef.current = snapshot;
        // Freeze the clock so a failed save leaves exactly this workout waiting, even across a reload.
        commit({ ...timer, isPaused: true, pausedElapsedSec: snapshot.elapsedSec, startedAtMs: atMs }, atMs);
      }
      log = await apiClient.logExercise(toLogInput(session, timer.externalEventId, snapshotRef.current));
    } catch (error) {
      savingRef.current = false;
      if (mountedRef.current) {
        setSaveError(friendlyMessage(error));
        setPhase("failed");
      }
      return;
    }

    // Only a confirmed save lets go of the remembered timer.
    clearActiveTimer();
    savingRef.current = false;
    if (mountedRef.current) {
      setSaved(log);
      setPhase("saved");
    }
    onLogged?.(log);
  }

  function keepFocusInside(event: KeyboardEvent<HTMLDivElement>) {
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

  const figurePaused = timer.isPaused || complete || phase !== "running";
  const finishing = phase === "saving";
  const clockNote = complete ? "all done" : timer.isPaused ? "paused" : "left";

  return (
    <div className="timer-overlay">
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} className="timer-dialog-frame" onKeyDown={keepFocusInside}>
        <GlassCard className="timer-dialog stack">
          <header className="timer-head">
            <p className="eyebrow">Guided move</p>
            <h2 id={titleId}>{session.exercise_name}</h2>
            <p className="text-muted">{session.talk_test_cue}</p>
          </header>

          {started.heldOver && phase !== "saved" ? (
            <p className="timer-notice" role="status">
              {HELD_OVER_NOTICE}
              {` Then you can start ${requested.exercise_name}.`}
            </p>
          ) : null}

          {phase === "saved" ? (
            <Celebration session={session} log={saved} minutes={snapshotRef.current?.durationMin ?? session.duration_min} onDone={onClose} />
          ) : (
            <>
              <div className="timer-layout">
                <div className="timer-stage">
                  <MicroMoveFigure exerciseSlug={session.exercise_slug} speedKmh={speed} cadenceSpm={session.cadence_spm} paused={figurePaused} size={280} />
                </div>

                <div className="timer-core">
                  <div className={complete ? "timer-ring-wrap timer-ring-wrap--done" : "timer-ring-wrap"}>
                    <svg className="timer-ring" viewBox="0 0 120 120" aria-hidden="true">
                      <defs>
                        <linearGradient id={ringId} x1="0" y1="0" x2="1" y2="1">
                          <stop offset="0" stopColor="#10B981" />
                          <stop offset="1" stopColor="#0284C7" />
                        </linearGradient>
                      </defs>
                      <circle className="timer-ring-track" cx="60" cy="60" r={RING_RADIUS} />
                      <circle
                        className="timer-ring-progress"
                        cx="60"
                        cy="60"
                        r={RING_RADIUS}
                        stroke={`url(#${ringId})`}
                        strokeDasharray={RING_CIRCUMFERENCE}
                        strokeDashoffset={RING_CIRCUMFERENCE * Math.min(1, progress)}
                      />
                    </svg>
                    <div className="timer-readout">
                      <p className="timer-time" role="timer" aria-label="Time remaining">
                        {formatClock(remainingSec)}
                      </p>
                      <p className="timer-time-note">{clockNote}</p>
                      <p className="timer-elapsed">{`${formatElapsedClock(elapsedSec)} ${speed === null ? "moved" : "walked"}`}</p>
                    </div>
                  </div>

                  <dl className="timer-stats">
                    <div className="timer-stat">
                      <dt>
                        <Flame size={16} aria-hidden="true" /> Calories burned
                      </dt>
                      <dd>
                        <span className="timer-kcal">{burnedKcal.toFixed(1)} kcal</span>
                        <small>of about {Math.round(session.estimated_kcal)} kcal</small>
                      </dd>
                    </div>
                    <div className="timer-stat">
                      <dt>{speed === null ? "Goal" : "Pace"}</dt>
                      <dd>
                        <span className="timer-kcal">{speed === null ? `${session.duration_min} min` : `${speed.toFixed(1)} km/h`}</span>
                        {speed === null ? null : <small>for {session.duration_min} min</small>}
                      </dd>
                    </div>
                  </dl>
                </div>
              </div>

              {complete && phase !== "failed" ? (
                <p className="timer-cheer" aria-live="polite">
                  You did it! Save your move to keep it in your day.
                </p>
              ) : null}

              {phase === "failed" ? (
                <div className="timer-alert" role="alert">
                  <TriangleAlert size={22} aria-hidden="true" />
                  <div className="stack-tight">
                    <p className="timer-alert-title">We couldn't save your move just yet.</p>
                    <p>{saveError} Your timer and progress are safe.</p>
                  </div>
                  <GlassButton variant="secondary" onClick={() => void finish()}>
                    Try Saving Again
                  </GlassButton>
                </div>
              ) : null}

              {confirmingDiscard ? (
                <div className="timer-confirm" role="group" aria-label="Discard this move?">
                  <p>Discard this move? Nothing will be saved.</p>
                  <div className="cluster">
                    <GlassButton variant="secondary" onClick={discard}>
                      Yes, discard
                    </GlassButton>
                    <GlassButton variant="secondary" onClick={() => setConfirmingDiscard(false)}>
                      No, keep going
                    </GlassButton>
                  </div>
                </div>
              ) : (
                <div className="timer-actions">
                  {phase === "running" && !complete ? (
                    <GlassButton variant="secondary" onClick={timer.isPaused ? resume : pause}>
                      {timer.isPaused ? <Play size={18} aria-hidden="true" /> : <Pause size={18} aria-hidden="true" />}
                      {timer.isPaused ? "Resume" : "Pause"}
                    </GlassButton>
                  ) : null}
                  <GlassButton variant="secondary" onClick={() => setConfirmingDiscard(true)} disabled={finishing}>
                    <Trash2 size={18} aria-hidden="true" />
                    Discard
                  </GlassButton>
                  <GlassButton onClick={() => void finish()} disabled={finishing}>
                    {finishing ? "Saving…" : "Finish & Save Move"}
                  </GlassButton>
                </div>
              )}
            </>
          )}
        </GlassCard>
      </div>
    </div>
  );
}

const CONFETTI_PIECES = 10;

interface CelebrationProps {
  session: GuidedSessionSpec;
  /** The stored log; the planned figures stand in if the server's reply is ever thinner than expected. */
  log: ExerciseLog | null;
  minutes: number;
  onDone: () => void;
}

function Celebration({ session, log, minutes, onDone }: CelebrationProps) {
  const savedMinutes = typeof log?.duration_min === "number" ? log.duration_min : minutes;
  const proportionalKcal = session.duration_min > 0 ? roundToTenth(session.estimated_kcal * (savedMinutes / session.duration_min)) : 0;
  const savedKcal = typeof log?.estimated_kcal === "number" ? log.estimated_kcal : proportionalKcal;
  return (
    <motion.div className="timer-celebration" role="status" initial={{ opacity: 0, scale: 0.92 }} animate={{ opacity: 1, scale: 1 }} transition={{ type: "spring", stiffness: 160, damping: 14 }}>
      <div className="timer-celebration-badge" aria-hidden="true">
        {Array.from({ length: CONFETTI_PIECES }, (_, index) => (
          <i key={index} className="timer-confetti" style={{ "--angle": `${(360 / CONFETTI_PIECES) * index}deg` } as CSSProperties} />
        ))}
        <PartyPopper size={34} />
      </div>
      <h3>Move saved — nicely done!</h3>
      <p className="lead">
        {savedMinutes} min of {log?.exercise_name ?? session.exercise_name} burned about {savedKcal.toFixed(1)} kcal. Small moves really do add up.
      </p>
      <GlassButton onClick={onDone}>Done</GlassButton>
    </motion.div>
  );
}

export default GuidedTimerModal;
