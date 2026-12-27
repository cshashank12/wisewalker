import { motion } from "framer-motion";
import { Play, RotateCw, Trash2, Zap } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";

import { ApiClientError, apiClient } from "../api/client";
import { friendlyMessage } from "../api/errors";
import type { ExerciseLog, ExerciseRecommendation, TimingTag } from "../api/types";
import { GlassButton, GlassCard } from "../components/GlassPrimitives";
import { GuidedTimerModal, readActiveTimer, type GuidedSessionSpec } from "../components/GuidedTimerModal";
import { MicroMoveFigure } from "../components/MicroMoveFigure";
import { NoticeBar } from "../components/NoticeBar";
import { useSignedInUserId } from "../context/AuthContext";
import { describeWhen, inferAfterMealTimingTag, recommendationToMove, timingLabel, toGuidedSession, type PlannedMove } from "../lib/dayPlan";
import { estimateCadenceSpm } from "../lib/movementMath";
import { useQuickLog } from "../lib/useQuickLog";

const MINUTE_CHOICES = [2, 5, 10, 15] as const;
/** "After Meal" is worked out from the clock when picked: after breakfast, lunch or dinner. */
type TimingChoice = "after_meal" | "desk_break" | "fasted" | "post_dinner";
const TIMING_CHOICES: { label: string; choice: TimingChoice }[] = [
  { label: "After Meal", choice: "after_meal" },
  { label: "Desk Break", choice: "desk_break" },
  { label: "Fasted / Morning", choice: "fasted" },
  { label: "After Dinner", choice: "post_dinner" },
];
const DEFAULT_MINUTES = 5;
const DEFAULT_TIMING: TimingChoice = "desk_break";
const HISTORY_DAYS = 30;
const HISTORY_PREVIEW = 10;
const PICK_PLACEHOLDERS = 3;

function timingFor(choice: TimingChoice): TimingTag {
  return choice === "after_meal" ? inferAfterMealTimingTag() : choice;
}

type PicksState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; picks: ExerciseRecommendation[] };

type HistoryState = { status: "loading" } | { status: "error"; message: string } | { status: "ready"; logs: ExerciseLog[] };

function pickKey(pick: ExerciseRecommendation, timing: TimingTag): string {
  return `${pick.slug}|${pick.duration_min}|${timing}`;
}

function newestFirst(logs: ExerciseLog[]): ExerciseLog[] {
  return [...logs].sort((a, b) => Date.parse(b.started_at) - Date.parse(a.started_at));
}

function tidyNumber(value: number): string {
  return String(Number(value.toFixed(1)));
}

export default function QuickMovesPage() {
  const navigate = useNavigate();
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;
  const questionId = useId();
  const timingQuestionId = useId();
  const [minutes, setMinutes] = useState<number>(DEFAULT_MINUTES);
  const [timingChoice, setTimingChoice] = useState<TimingChoice>(DEFAULT_TIMING);
  const [timing, setTiming] = useState<TimingTag>(() => timingFor(DEFAULT_TIMING));
  const [lowImpact, setLowImpact] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [picks, setPicks] = useState<PicksState>({ status: "loading" });
  const [history, setHistory] = useState<HistoryState>({ status: "loading" });
  const [showAll, setShowAll] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const userId = useSignedInUserId();
  // A move that was still running when the page was left or reloaded comes straight back.
  const [activeSession, setActiveSession] = useState<GuidedSessionSpec | null>(() => readActiveTimer(userId)?.session ?? null);
  const historyRequestRef = useRef(0);

  useEffect(() => {
    let cancelled = false;
    setPicks({ status: "loading" });
    apiClient
      .recommendExercises({ available_minutes: minutes, timing_tag: timing, low_impact_only: lowImpact })
      .then((response) => {
        if (!cancelled) setPicks({ status: "ready", picks: response.recommendations });
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        if (error instanceof ApiClientError && error.code === "PROFILE_REQUIRED") {
          navigateRef.current("/onboarding", { replace: true });
          return;
        }
        setPicks({ status: "error", message: friendlyMessage(error) });
      });
    return () => {
      cancelled = true;
    };
  }, [minutes, timing, lowImpact, attempt]);

  const loadHistory = useCallback(() => {
    const requestId = ++historyRequestRef.current;
    apiClient
      .listExerciseLogs(HISTORY_DAYS)
      .then((response) => {
        if (requestId === historyRequestRef.current) setHistory({ status: "ready", logs: response.logs });
      })
      .catch((error: unknown) => {
        if (requestId !== historyRequestRef.current) return;
        // A failed refresh keeps the list already on screen.
        setHistory((current) => (current.status === "ready" ? current : { status: "error", message: friendlyMessage(error) }));
      });
  }, []);

  useEffect(() => {
    loadHistory();
    return () => {
      historyRequestRef.current += 1;
    };
  }, [loadHistory]);

  function chooseTiming(choice: TimingChoice) {
    setTimingChoice(choice);
    setTiming(timingFor(choice));
  }

  const refreshHistory = useCallback(() => loadHistory(), [loadHistory]);
  const { busyKey, notice, quickLog, showNotice, clearNotice } = useQuickLog(refreshHistory);

  async function removeLog(log: ExerciseLog) {
    if (deletingId) return;
    setDeletingId(log.id);
    clearNotice();
    try {
      await apiClient.deleteExerciseLog(log.id);
    } catch (error) {
      showNotice({ tone: "error", text: friendlyMessage(error) });
      return;
    } finally {
      setDeletingId(null);
    }
    setHistory((current) => (current.status === "ready" ? { status: "ready", logs: current.logs.filter((entry) => entry.id !== log.id) } : current));
    showNotice({ tone: "success", text: `Removed ${log.exercise_name} from your history.` });
  }

  return (
    <main className="page-container moves-page">
      <header className="stack-tight moves-header">
        <p className="eyebrow">Short on time? No problem</p>
        <h1>Quick Moves</h1>
        <p className="lead">Tell us how long you have and when, and get a few perfect moves worked out for your body.</p>
      </header>

      <GlassCard className="moves-filters stack">
        <div className="stack-tight">
          <p id={questionId} className="moves-question">
            How many minutes do you have right now?
          </p>
          <div role="group" aria-labelledby={questionId} className="pace-pills">
            {MINUTE_CHOICES.map((choice) => (
              <motion.button
                key={choice}
                type="button"
                className="pace-pill"
                aria-pressed={minutes === choice}
                onClick={() => setMinutes(choice)}
                whileHover={{ y: -2 }}
                whileTap={{ scale: 0.97 }}
              >
                {`${choice}m`}
              </motion.button>
            ))}
          </div>
        </div>

        <div className="stack-tight">
          <p id={timingQuestionId} className="moves-question">
            When is this?
          </p>
          <div role="group" aria-labelledby={timingQuestionId} className="pace-pills">
            {TIMING_CHOICES.map((option) => (
              <motion.button
                key={option.choice}
                type="button"
                className="pace-pill"
                aria-pressed={timingChoice === option.choice}
                onClick={() => chooseTiming(option.choice)}
                whileHover={{ y: -2 }}
                whileTap={{ scale: 0.97 }}
              >
                {option.label}
              </motion.button>
            ))}
          </div>
          {timingChoice === "after_meal" ? <p className="text-muted moves-timing-note">{`Tagged as ${timingLabel(timing)} for this time of day.`}</p> : null}
        </div>

        <label className="moves-switch">
          <input type="checkbox" role="switch" checked={lowImpact} onChange={(event) => setLowImpact(event.target.checked)} />
          <span className="moves-switch-track" aria-hidden="true">
            <span className="moves-switch-thumb" />
          </span>
          <span>Gentle on joints / low impact only</span>
        </label>
      </GlassCard>

      <NoticeBar notice={notice} onDismiss={clearNotice} />

      <PicksSection
        state={picks}
        timing={timing}
        busyKey={busyKey}
        onRetry={() => setAttempt((count) => count + 1)}
        onStart={(move) => setActiveSession(toGuidedSession(move))}
        onQuickLog={quickLog}
      />

      <HistorySection
        state={history}
        showAll={showAll}
        deletingId={deletingId}
        onShowAll={() => setShowAll(true)}
        onDelete={(log) => void removeLog(log)}
        onRetry={loadHistory}
      />

      <GuidedTimerModal userId={userId} session={activeSession} onClose={() => setActiveSession(null)} onLogged={refreshHistory} />
    </main>
  );
}

interface PicksSectionProps {
  state: PicksState;
  timing: TimingTag;
  busyKey: string | null;
  onRetry: () => void;
  onStart: (move: PlannedMove) => void;
  onQuickLog: (key: string, move: PlannedMove) => void;
}

function PicksSection({ state, timing, busyKey, onRetry, onStart, onQuickLog }: PicksSectionProps) {
  const titleId = useId();

  return (
    <section className="stack moves-picks" aria-labelledby={titleId}>
      <h2 id={titleId}>Your top picks</h2>

      {state.status === "loading" ? (
        <div className="rec-grid rec-grid--loading" role="status" aria-label="Finding your moves" aria-busy="true">
          {Array.from({ length: PICK_PLACEHOLDERS }, (_, index) => (
            <span key={index} className="skeleton-block rec-skeleton" aria-hidden="true" />
          ))}
        </div>
      ) : null}

      {state.status === "error" ? (
        <GlassCard className="stack">
          <p className="form-alert" role="alert">
            {state.message}
          </p>
          <div>
            <GlassButton variant="secondary" onClick={onRetry}>
              <RotateCw size={18} aria-hidden="true" />
              Try again
            </GlassButton>
          </div>
        </GlassCard>
      ) : null}

      {state.status === "ready" && state.picks.length === 0 ? (
        <GlassCard>
          <p className="lead">Nothing fits those choices yet. Try a few more minutes, or switch off the low-impact filter.</p>
        </GlassCard>
      ) : null}

      {state.status === "ready" && state.picks.length > 0 ? (
        <ul className="rec-grid" aria-labelledby={titleId}>
          {state.picks.map((pick, index) => (
            <RecommendationCard
              key={pickKey(pick, timing)}
              pick={pick}
              best={index === 0}
              delay={index * 0.06}
              timing={timing}
              busyKey={busyKey}
              onStart={onStart}
              onQuickLog={onQuickLog}
            />
          ))}
        </ul>
      ) : null}
    </section>
  );
}

interface RecommendationCardProps {
  pick: ExerciseRecommendation;
  best: boolean;
  delay: number;
  timing: TimingTag;
  busyKey: string | null;
  onStart: (move: PlannedMove) => void;
  onQuickLog: (key: string, move: PlannedMove) => void;
}

function RecommendationCard({ pick, best, delay, timing, busyKey, onStart, onQuickLog }: RecommendationCardProps) {
  const titleId = useId();
  const key = pickKey(pick, timing);
  const move = recommendationToMove(pick, timing);
  const speed = pick.target_speed_kmh;
  const saving = busyKey === key;

  return (
    <li>
      <GlassCard className="rec-card" delay={delay}>
        <div className="rec-art">
          <MicroMoveFigure exerciseSlug={pick.slug} speedKmh={speed} cadenceSpm={speed === null ? null : estimateCadenceSpm(speed)} size={190} />
          {best ? <p className="rec-badge">Best match</p> : null}
        </div>
        <div className="rec-body stack-tight">
          <h3 id={titleId}>{pick.name}</h3>
          <div className="rec-chips">
            <span className="rec-chip">{`${tidyNumber(pick.duration_min)} min`}</span>
            {speed === null ? null : <span className="rec-chip">{`${speed.toFixed(1)} km/h`}</span>}
            <span className="rec-chip rec-chip--energy">{`about ${Math.round(pick.estimated_kcal)} kcal`}</span>
          </div>
          <p className="rec-cue">
            <span className="rec-cue-label">The talk test</span>
            <span>{pick.talk_test_cue}</span>
          </p>
          <p className="text-muted rec-why">{pick.why_this_works}</p>
          <div className="cluster rec-actions">
            <GlassButton onClick={() => onStart(move)} aria-describedby={titleId}>
              <Play size={18} aria-hidden="true" />
              Start Timer
            </GlassButton>
            <GlassButton variant="secondary" onClick={() => onQuickLog(key, move)} disabled={busyKey !== null} aria-describedby={titleId}>
              <Zap size={18} aria-hidden="true" />
              {saving ? "Logging…" : "Quick Log"}
            </GlassButton>
          </div>
        </div>
      </GlassCard>
    </li>
  );
}

interface HistorySectionProps {
  state: HistoryState;
  showAll: boolean;
  deletingId: string | null;
  onShowAll: () => void;
  onDelete: (log: ExerciseLog) => void;
  onRetry: () => void;
}

function HistorySection({ state, showAll, deletingId, onShowAll, onDelete, onRetry }: HistorySectionProps) {
  const titleId = useId();
  const logs = state.status === "ready" ? newestFirst(state.logs) : [];
  const visible = showAll ? logs : logs.slice(0, HISTORY_PREVIEW);
  const now = new Date();

  return (
    <GlassCard className="history-card stack" role="region" aria-labelledby={titleId} delay={0.1}>
      <header className="stack-tight">
        <h2 id={titleId}>Recent activity</h2>
        <p className="text-muted">Everything you have logged over the last {HISTORY_DAYS} days.</p>
      </header>

      {state.status === "loading" ? (
        <p className="text-muted" role="status">
          Loading your recent moves…
        </p>
      ) : null}

      {state.status === "error" ? (
        <div className="stack-tight">
          <p className="form-alert" role="alert">
            {state.message}
          </p>
          <div>
            <GlassButton variant="secondary" onClick={onRetry}>
              <RotateCw size={18} aria-hidden="true" />
              Try again
            </GlassButton>
          </div>
        </div>
      ) : null}

      {state.status === "ready" && logs.length === 0 ? <p className="lead">Your first move will show up here. Pick one above and give it a go.</p> : null}

      {visible.length > 0 ? (
        <ul className="history-list">
          {visible.map((log) => (
            <li key={log.id} className="history-item">
              <div className="history-copy">
                <p className="history-name">{log.exercise_name}</p>
                <p className="history-meta">{`${describeWhen(log.started_at, now)} · ${tidyNumber(log.duration_min)} min · ${log.estimated_kcal < 10 ? tidyNumber(log.estimated_kcal) : Math.round(log.estimated_kcal)} kcal`}</p>
              </div>
              <button
                type="button"
                className="history-delete"
                aria-label={`Delete ${log.exercise_name}`}
                disabled={deletingId !== null}
                onClick={() => onDelete(log)}
              >
                <Trash2 size={16} aria-hidden="true" />
                <span aria-hidden="true">Delete</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      {!showAll && logs.length > HISTORY_PREVIEW ? (
        <div>
          <GlassButton variant="secondary" onClick={onShowAll}>
            {`Show ${logs.length - HISTORY_PREVIEW} older moves`}
          </GlassButton>
        </div>
      ) : null}
    </GlassCard>
  );
}
