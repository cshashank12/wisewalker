import { Check, FlaskConical, PartyPopper, Play, RotateCw, Scale, Star, Zap } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";

import { ApiClientError, apiClient, formatLocalClock } from "../api/client";
import { friendlyMessage } from "../api/errors";
import type { DailyWindow, GuidanceToday } from "../api/types";
import { AnimatedWalker } from "../components/AnimatedWalker";
import { GlassButton, GlassCard } from "../components/GlassPrimitives";
import { GlassField } from "../components/GlassField";
import { GuidedTimerModal, readActiveTimer, type GuidedSessionSpec } from "../components/GuidedTimerModal";
import { MicroMoveFigure } from "../components/MicroMoveFigure";
import { NoticeBar } from "../components/NoticeBar";
import { ScienceDrawer } from "../components/ScienceDrawer";
import { StepsSyncCard } from "../components/StepsSyncCard";
import { WeeklyHabitRing } from "../components/WeeklyHabitRing";
import { useSignedInUserId } from "../context/AuthContext";
import { estimateCadenceSpm } from "../lib/movementMath";
import { setAnalyticsAgeBracket } from "../lib/analytics";
import { formatClockLabel, formatLocalDate, formatLongDate, greetingFor, toGuidedSession, windowToMove, type PlannedMove } from "../lib/dayPlan";
import { useQuickLog } from "../lib/useQuickLog";

const MIN_WEIGHT_KG = 25;
const MAX_WEIGHT_KG = 300;
const RELAXED_CELEBRATION_KMH = 4.2;

type LoadState = { status: "loading" } | { status: "error"; message: string } | { status: "ready"; guidance: GuidanceToday };

/** `70` stays `70`, `69.40` becomes `69.4`: the way a person would write their weight. */
function formatKg(value: number): string {
  return String(Number(value.toFixed(1)));
}

function tidyNumber(value: number): string {
  return String(Number(value.toFixed(1)));
}

function formatKcal(value: number): string {
  return value < 10 ? tidyNumber(value) : String(Math.round(value));
}

function loggedMinOf(slot: DailyWindow): number {
  return slot.logged_duration_min ?? 0;
}

function remainingMinOf(slot: DailyWindow): number {
  if (typeof slot.remaining_duration_min === "number") return slot.remaining_duration_min;
  return slot.status === "done" ? 0 : Math.max(0, Math.round((slot.duration_min - loggedMinOf(slot)) * 10) / 10);
}

function loggedKcalOf(slot: DailyWindow): number {
  return slot.logged_kcal ?? 0;
}

export default function TodayPage() {
  const navigate = useNavigate();
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;
  const requestRef = useRef(0);
  const [load, setLoad] = useState<LoadState>({ status: "loading" });
  const [refreshFailed, setRefreshFailed] = useState(false);
  const userId = useSignedInUserId();
  // A move that was still running when the page was left or reloaded comes straight back.
  const [activeSession, setActiveSession] = useState<GuidedSessionSpec | null>(() => readActiveTimer(userId)?.session ?? null);
  const [scienceOpen, setScienceOpen] = useState(false);

  /** Fetches today's plan on the person's own clock. A quiet refresh keeps the current plan on screen meanwhile. */
  const loadGuidance = useCallback((quiet: boolean) => {
    const requestId = ++requestRef.current;
    if (!quiet) setLoad({ status: "loading" });
    setRefreshFailed(false);

    apiClient
      .getGuidanceToday(formatLocalClock())
      .then((guidance) => {
        if (requestId === requestRef.current) {
          setAnalyticsAgeBracket(guidance.profile_summary.age);
          setLoad({ status: "ready", guidance });
        }
      })
      .catch((error: unknown) => {
        if (requestId !== requestRef.current) return;
        if (error instanceof ApiClientError && error.code === "PROFILE_REQUIRED") {
          navigateRef.current("/onboarding", { replace: true });
          return;
        }
        if (quiet) setRefreshFailed(true);
        else setLoad({ status: "error", message: friendlyMessage(error) });
      });
  }, []);

  useEffect(() => {
    loadGuidance(false);
    return () => {
      requestRef.current += 1;
    };
  }, [loadGuidance]);

  const refreshQuietly = useCallback(() => loadGuidance(true), [loadGuidance]);
  const { busyKey, notice, quickLog, clearNotice } = useQuickLog(refreshQuietly);

  const startMove = useCallback((move: PlannedMove) => setActiveSession(toGuidedSession(move)), []);
  const guidance = load.status === "ready" ? load.guidance : null;
  const now = new Date();

  return (
    <main className="page-container today-page">
      <header className="stack-tight today-header">
        <p className="eyebrow">{formatLongDate(now)}</p>
        <h1>Your daily plan</h1>
        {guidance ? <p className="lead">{`${greetingFor(now)}, ${guidance.profile_summary.display_name}. One small move at a time.`}</p> : null}
      </header>

      {load.status === "loading" ? <TodaySkeleton /> : null}
      {load.status === "error" ? (
        <GlassCard className="stack">
          <p className="form-alert" role="alert">
            {load.message}
          </p>
          <div>
            <GlassButton variant="secondary" onClick={() => loadGuidance(false)}>
              <RotateCw size={18} aria-hidden="true" />
              Try again
            </GlassButton>
          </div>
        </GlassCard>
      ) : null}

      {guidance ? (
        <div className="today-layout stack">
          {refreshFailed ? (
            <div className="form-alert today-refresh-alert" role="alert">
              <p>We couldn't refresh your plan just now. Your move is saved.</p>
              <GlassButton variant="secondary" onClick={() => loadGuidance(true)}>
                <RotateCw size={18} aria-hidden="true" />
                Refresh
              </GlassButton>
            </div>
          ) : null}
          <NoticeBar notice={notice} onDismiss={clearNotice} />
          <NextMoveHero windows={guidance.daily_windows} busyKey={busyKey} onStart={startMove} onQuickLog={quickLog} />

          <div className="today-grid">
            <PlanTimeline windows={guidance.daily_windows} busyKey={busyKey} onStart={startMove} onQuickLog={quickLog} />
            <div className="today-side stack">
              <WeeklyHabitRing summary={guidance.weekly_summary} />
              <StepsSyncCard onSynced={refreshQuietly} />
              <WeightWidget currentKg={guidance.profile_summary.current_weight_kg} onSaved={refreshQuietly} />
              <button type="button" className="science-link" onClick={() => setScienceOpen(true)}>
                <FlaskConical size={18} aria-hidden="true" />
                How we calculate this
              </button>
            </div>
          </div>
        </div>
      ) : null}

      <GuidedTimerModal userId={userId} session={activeSession} onClose={() => setActiveSession(null)} onLogged={refreshQuietly} />
      {guidance ? <ScienceDrawer open={scienceOpen} onClose={() => setScienceOpen(false)} science={guidance.science_breakdown} /> : null}
    </main>
  );
}

function TodaySkeleton() {
  return (
    <GlassCard className="stack today-skeleton" role="status" aria-live="polite" aria-busy="true">
      <p className="lead">Lining up your moves…</p>
      <div className="today-skeleton-grid" aria-hidden="true">
        <span className="skeleton-block skeleton-block--art" />
        <span className="stack-tight">
          <span className="skeleton-block skeleton-block--line" />
          <span className="skeleton-block skeleton-block--line" />
          <span className="skeleton-block skeleton-block--tiles" />
        </span>
      </div>
    </GlassCard>
  );
}

interface MoveActions {
  busyKey: string | null;
  onStart: (move: PlannedMove) => void;
  onQuickLog: (key: string, move: PlannedMove) => void;
}

/** The window to spotlight: the server's pick, or the first one still open if it somehow named none. */
function spotlightIndex(windows: DailyWindow[]): number {
  const named = windows.findIndex((slot) => slot.status === "next_up");
  return named === -1 ? windows.findIndex((slot) => slot.status !== "done") : named;
}

interface NextMoveHeroProps extends MoveActions {
  windows: DailyWindow[];
}

function NextMoveHero({ windows, busyKey, onStart, onQuickLog }: NextMoveHeroProps) {
  const titleId = useId();
  const index = spotlightIndex(windows);
  const spotlight = windows[index];

  if (!spotlight) {
    if (windows.length === 0) return null;
    return (
      <GlassCard className="today-hero today-hero--done" role="region" aria-label="All moves complete">
        <div className="today-hero-copy stack">
          <p className="eyebrow">Day complete</p>
          <h2>{`All ${windows.length} windows completed today!`}</h2>
          <p className="lead">Every window of your day got its move. That is how a steady habit is built. Enjoy the rest of your day.</p>
          <div>
            <Link to="/moves" className="glass-btn glass-btn-secondary">
              <Zap size={18} aria-hidden="true" />
              Fancy a bonus? Try Quick Moves
            </Link>
          </div>
        </div>
        <div className="today-hero-art">
          <span className="today-hero-badge" aria-hidden="true">
            <PartyPopper size={30} />
          </span>
          <AnimatedWalker speedKmh={RELAXED_CELEBRATION_KMH} size={280} label="Person enjoying a relaxed victory stroll" />
        </div>
      </GlassCard>
    );
  }

  const move = windowToMove(spotlight);
  const speed = spotlight.target_speed_kmh;
  const saving = busyKey === spotlight.id;
  const loggedMin = loggedMinOf(spotlight);
  const remainingMin = remainingMinOf(spotlight);
  const partial = loggedMin > 0 && remainingMin > 0;
  const loggedKcal = loggedKcalOf(spotlight);

  return (
    <GlassCard className="today-hero" role="region" aria-label="Your best next move">
      <div className="today-hero-copy stack">
        <div className="stack-tight">
          <div className="today-hero-tags">
            <p className="eyebrow">{partial ? "Finish this window" : "Your best next move"}</p>
            {spotlight.featured ? (
              <p className="today-sweet">
                <Star size={14} aria-hidden="true" /> Your sweet spot
              </p>
            ) : null}
          </div>
          <h2 id={titleId}>{spotlight.exercise_name}</h2>
          <p className="today-when">{`${spotlight.window_label} · around ${formatClockLabel(spotlight.scheduled_time)}`}</p>
        </div>

        <dl className="today-stats">
          {speed !== null ? (
            <div className="today-stat">
              <dt>Target speed</dt>
              <dd className="today-stat-value">{`${speed.toFixed(1)} km/h`}</dd>
            </div>
          ) : null}
          <div className="today-stat">
            <dt>Time</dt>
            <dd className="today-stat-value">{partial ? `${tidyNumber(remainingMin)} min left` : `${spotlight.duration_min} min`}</dd>
            {partial ? <dd className="today-stat-sub">{`${tidyNumber(loggedMin)} of ${spotlight.duration_min} min logged`}</dd> : null}
          </div>
          <div className="today-stat">
            <dt>Energy</dt>
            <dd className="today-stat-value today-stat-value--energy">
              {partial ? `${tidyNumber(loggedKcal)} kcal burned` : `about ${formatKcal(spotlight.estimated_kcal)} kcal`}
            </dd>
          </div>
          <div className="today-stat today-stat--wide">
            <dt>The talk test</dt>
            <dd className="today-stat-text">{spotlight.talk_test_cue}</dd>
          </div>
        </dl>

        <p className="text-muted">{spotlight.why_it_helps}</p>

        <div className="cluster today-hero-actions">
          <GlassButton onClick={() => onStart(move)} aria-describedby={titleId}>
            <Play size={20} aria-hidden="true" />
            {partial ? "Continue Move" : "Start Guided Move"}
          </GlassButton>
          <GlassButton variant="secondary" onClick={() => onQuickLog(spotlight.id, move)} disabled={busyKey !== null} aria-describedby={titleId}>
            <Zap size={18} aria-hidden="true" />
            {saving ? "Logging…" : "Quick Log"}
          </GlassButton>
        </div>
      </div>

      <div className="today-hero-art">
        <MicroMoveFigure
          exerciseSlug={spotlight.exercise_slug}
          speedKmh={speed}
          cadenceSpm={speed === null ? null : estimateCadenceSpm(speed)}
          size={320}
        />
      </div>
    </GlassCard>
  );
}

interface PlanTimelineProps extends MoveActions {
  windows: DailyWindow[];
}

function PlanTimeline({ windows, busyKey, onStart, onQuickLog }: PlanTimelineProps) {
  const titleId = useId();
  if (windows.length === 0) return null;
  const spotlight = spotlightIndex(windows);

  return (
    <GlassCard className="plan-card stack" role="region" aria-labelledby={titleId} delay={0.06}>
      <header className="stack-tight">
        <p className="eyebrow">Small windows through your day</p>
        <h2 id={titleId}>Your Daily Movement Plan</h2>
      </header>
      <ol className="plan-list">
        {windows.map((slot, index) => (
          <PlanSlot key={slot.id} slot={slot} index={index} spotlight={spotlight} busyKey={busyKey} onStart={onStart} onQuickLog={onQuickLog} />
        ))}
      </ol>
    </GlassCard>
  );
}

type SlotState = "done" | "progress" | "next" | "open" | "later";

const SLOT_CHIPS: Record<SlotState, string> = {
  done: "Done",
  progress: "In progress",
  next: "Next up",
  open: "Still open",
  later: "Later today",
};

function slotStateOf(slot: DailyWindow, index: number, spotlight: number): SlotState {
  if (slot.status === "done") return "done";
  if (loggedMinOf(slot) > 0) return "progress";
  if (index === spotlight) return "next";
  // An earlier window that never got logged is still there for the taking, not something "later".
  return spotlight !== -1 && index < spotlight ? "open" : "later";
}

interface PlanSlotProps extends MoveActions {
  slot: DailyWindow;
  index: number;
  spotlight: number;
}

function PlanSlot({ slot, index, spotlight, busyKey, onStart, onQuickLog }: PlanSlotProps) {
  const titleId = useId();
  const state = slotStateOf(slot, index, spotlight);
  const move = windowToMove(slot);
  const speed = slot.target_speed_kmh;
  const loggedMin = loggedMinOf(slot);
  const remainingMin = remainingMinOf(slot);
  const loggedKcal = loggedKcalOf(slot);

  let details: string;
  if (state === "progress") {
    details = [
      `${tidyNumber(loggedMin)} of ${slot.duration_min} min logged (${tidyNumber(remainingMin)} min left)`,
      speed === null ? null : `${speed.toFixed(1)} km/h`,
      `${tidyNumber(loggedKcal)} kcal burned`,
    ]
      .filter(Boolean)
      .join(" · ");
  } else if (state === "done" && loggedMin > 0) {
    details = [
      `${tidyNumber(loggedMin)} min logged`,
      speed === null ? null : `${speed.toFixed(1)} km/h`,
      `${tidyNumber(loggedKcal)} kcal burned`,
    ]
      .filter(Boolean)
      .join(" · ");
  } else {
    details = [`${slot.duration_min} min`, speed === null ? null : `${speed.toFixed(1)} km/h`, `about ${formatKcal(slot.estimated_kcal)} kcal`]
      .filter(Boolean)
      .join(" · ");
  }
  const saving = busyKey === slot.id;

  return (
    <li className={`plan-slot plan-slot--${state}`}>
      <span className="plan-marker" aria-hidden="true">
        {state === "done" ? <Check size={18} strokeWidth={3} /> : index + 1}
      </span>
      <div className="plan-body stack-tight">
        <div className="plan-top">
          <h3 id={titleId}>
            {slot.window_label}
            {slot.featured ? (
              <>
                <span className="plan-star" aria-hidden="true">
                  {" ★"}
                </span>
                <span className="visually-hidden"> (your sweet spot)</span>
              </>
            ) : null}
          </h3>
          <span className={`plan-chip plan-chip--${state}`}>{SLOT_CHIPS[state]}</span>
        </div>
        <p className="plan-when">{formatClockLabel(slot.scheduled_time)}</p>
        <p className="plan-move">
          <strong>{slot.exercise_name}</strong>
          {` · ${details}`}
        </p>
        <p className="text-muted plan-why">{slot.why_it_helps}</p>
        {state === "open" ? <p className="plan-note">You haven't logged this one yet — you can still fit it in today.</p> : null}
        {state !== "done" ? (
          <div className="cluster plan-actions">
            <GlassButton variant="secondary" className="plan-action" onClick={() => onStart(move)} aria-describedby={titleId}>
              <Play size={16} aria-hidden="true" />
              {state === "progress" ? `Continue (${tidyNumber(remainingMin)} min)` : "Start"}
            </GlassButton>
            <GlassButton variant="secondary" className="plan-action" onClick={() => onQuickLog(slot.id, move)} disabled={busyKey !== null} aria-describedby={titleId}>
              <Zap size={16} aria-hidden="true" />
              {saving ? "Logging…" : "Quick Log"}
            </GlassButton>
          </div>
        ) : null}
      </div>
    </li>
  );
}

interface WeightWidgetProps {
  currentKg: number;
  onSaved: () => void;
}

function WeightWidget({ currentKg, onSaved }: WeightWidgetProps) {
  const titleId = useId();
  // Until the person types, the box simply follows their current weight.
  const [typed, setTyped] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<string | null>(null);
  const savingRef = useRef(false);
  const value = typed ?? formatKg(currentKg);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (savingRef.current) return;
    setConfirmation(null);
    setSaveError(null);

    const raw = value.trim();
    if (raw === "") {
      setFieldError("Enter your weight in kilograms.");
      return;
    }
    const kg = Number(raw);
    if (!Number.isFinite(kg) || kg < MIN_WEIGHT_KG || kg > MAX_WEIGHT_KG) {
      setFieldError(`Weight should be between ${MIN_WEIGHT_KG} and ${MAX_WEIGHT_KG} kg.`);
      return;
    }

    setFieldError(null);
    savingRef.current = true;
    setSaving(true);
    try {
      await apiClient.logWeight({ recorded_date: formatLocalDate(), weight_kg: kg });
    } catch (error) {
      setSaveError(friendlyMessage(error));
      return;
    } finally {
      savingRef.current = false;
      setSaving(false);
    }

    setTyped(formatKg(kg));
    setConfirmation(`Weight saved — ${formatKg(kg)} kg logged for today.`);
    onSaved();
  }

  return (
    <GlassCard className="weight-card" delay={0.1}>
      <form className="stack-tight" aria-labelledby={titleId} onSubmit={(event) => void submit(event)} noValidate>
        <div className="weight-head">
          <span className="weight-icon" aria-hidden="true">
            <Scale size={20} />
          </span>
          <h2 id={titleId}>Log Today's Weight</h2>
        </div>
        <div className="weight-row">
          <GlassField
            label="Weight (kg)"
            type="number"
            inputMode="decimal"
            step="0.1"
            min={MIN_WEIGHT_KG}
            max={MAX_WEIGHT_KG}
            value={value}
            error={fieldError}
            onChange={(event) => {
              setTyped(event.target.value);
              setFieldError(null);
              setConfirmation(null);
            }}
          />
          <GlassButton type="submit" disabled={saving}>
            {saving ? "Saving…" : "Save Weight"}
          </GlassButton>
        </div>
        {saveError ? (
          <p className="form-alert" role="alert">
            {saveError}
          </p>
        ) : null}
        {confirmation ? (
          <p className="notice-bar weight-saved" role="status">
            <Check size={16} aria-hidden="true" /> {confirmation}
          </p>
        ) : null}
      </form>
    </GlassCard>
  );
}
