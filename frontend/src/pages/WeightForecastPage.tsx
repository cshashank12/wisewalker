import { ArrowRight, Check, Flame, Info, RotateCw, Scale, Target, Trash2 } from "lucide-react";
import { motion } from "framer-motion";
import { useCallback, useEffect, useId, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";

import { ApiClientError, apiClient } from "../api/client";
import { friendlyMessage } from "../api/errors";
import type { WeightForecast, WeightLog, WeightLogInput, WeightLogsResponse } from "../api/types";
import { ForecastChart } from "../components/ForecastChart";
import { GlassField } from "../components/GlassField";
import { GlassButton, GlassCard } from "../components/GlassPrimitives";
import { GuidedTimerModal, readActiveTimer, type GuidedSessionSpec } from "../components/GuidedTimerModal";
import { NoticeBar } from "../components/NoticeBar";
import { useSignedInUserId } from "../context/AuthContext";
import { describeDay, describeDayWithYear, formatLocalDate } from "../lib/dayPlan";
import type { QuickLogNotice } from "../lib/useQuickLog";

const MIN_WEIGHT_KG = 25;
const MAX_WEIGHT_KG = 300;
const HISTORY_DAYS = 90;
const HISTORY_PREVIEW = 10;
const SIMULATION_DELAY_MS = 150;
const WALK_MINUTES = 10;
const MAX_WALKS = 3;
const MAX_BREAKS = 4;
const SPEED_CHOICES = [3.5, 4.5, 5.4, 6.4] as const;
const DEFAULT_SPEED = 5.4;
/** Each break shows the length it really has in the movement catalog. */
const BREAK_CHOICES = [
  { slug: "stair_snack", label: "3-min Stair Climb" },
  { slug: "air_squats", label: "5-min Air Squats" },
  { slug: "soleus_calf", label: "4-min Wall Sit & Calf Raises" },
  { slug: "standing_march", label: "4-min Standing March" },
] as const;
const DEFAULT_BREAK = BREAK_CHOICES[0].slug;

type LoadState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; weights: WeightLogsResponse; forecast: WeightForecast; version: number };

const kg = (value: number) => `${value.toFixed(1)} kg`;

function newestFirst(logs: WeightLog[]): WeightLog[] {
  return [...logs].sort((a, b) => b.recorded_date.localeCompare(a.recorded_date) || b.created_at.localeCompare(a.created_at));
}

function changeFrom(current: number, projected: number): string {
  const delta = projected - current;
  if (Math.abs(delta) < 0.05) return "Steady";
  return `${delta < 0 ? "Down" : "Up"} ${Math.abs(delta).toFixed(1)} kg`;
}

export default function WeightForecastPage() {
  const navigate = useNavigate();
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;
  const loadRequestRef = useRef(0);
  const [load, setLoad] = useState<LoadState>({ status: "loading" });
  const [refreshFailed, setRefreshFailed] = useState(false);
  const [notice, setNotice] = useState<QuickLogNotice | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const userId = useSignedInUserId();
  // A move that was still running when the page was left or reloaded comes straight back.
  const [activeSession, setActiveSession] = useState<GuidedSessionSpec | null>(() => readActiveTimer(userId)?.session ?? null);

  const [walks, setWalks] = useState(0);
  const [speed, setSpeed] = useState<number>(DEFAULT_SPEED);
  const [breaks, setBreaks] = useState(0);
  const [breakSlug, setBreakSlug] = useState<string>(DEFAULT_BREAK);
  const [simulation, setSimulation] = useState<WeightForecast | null>(null);
  const [simulating, setSimulating] = useState(false);
  const [simulationError, setSimulationError] = useState<string | null>(null);
  const [simulationAttempt, setSimulationAttempt] = useState(0);

  /** Fetches the weigh-ins and the forecast together. A quiet reload keeps the current screen while it runs. */
  const loadAll = useCallback((quiet: boolean) => {
    const requestId = ++loadRequestRef.current;
    if (!quiet) setLoad({ status: "loading" });
    setRefreshFailed(false);

    Promise.all([apiClient.listWeights(HISTORY_DAYS), apiClient.getForecast()])
      .then(([weights, forecast]) => {
        if (requestId !== loadRequestRef.current) return;
        setLoad((current) => ({ status: "ready", weights, forecast, version: current.status === "ready" ? current.version + 1 : 1 }));
      })
      .catch((error: unknown) => {
        if (requestId !== loadRequestRef.current) return;
        if (error instanceof ApiClientError && error.code === "PROFILE_REQUIRED") {
          navigateRef.current("/onboarding", { replace: true });
          return;
        }
        if (quiet) setRefreshFailed(true);
        else setLoad({ status: "error", message: friendlyMessage(error) });
      });
  }, []);

  useEffect(() => {
    loadAll(false);
    return () => {
      loadRequestRef.current += 1;
    };
  }, [loadAll]);

  const refreshQuietly = useCallback(() => loadAll(true), [loadAll]);
  const clearNotice = useCallback(() => setNotice(null), []);

  const ready = load.status === "ready";
  const loadVersion = load.status === "ready" ? load.version : 0;
  const whatIfActive = walks > 0 || breaks > 0;

  // A short pause after the last slider move, then one request; an answer for an older position is dropped.
  useEffect(() => {
    if (!ready) return undefined;
    if (!whatIfActive) {
      setSimulation(null);
      setSimulating(false);
      setSimulationError(null);
      return undefined;
    }

    let cancelled = false;
    setSimulating(true);
    setSimulationError(null);
    const timer = setTimeout(() => {
      apiClient
        .simulateForecast({
          daily_walks_count: walks,
          walk_duration_min: WALK_MINUTES,
          walk_speed_kmh: speed,
          daily_snacks_count: breaks,
          snack_slug: breakSlug,
        })
        .then((forecast) => {
          if (cancelled) return;
          setSimulation(forecast);
          setSimulating(false);
        })
        .catch((error: unknown) => {
          if (cancelled) return;
          if (error instanceof ApiClientError && error.code === "PROFILE_REQUIRED") {
            navigateRef.current("/onboarding", { replace: true });
            return;
          }
          setSimulating(false);
          setSimulationError(friendlyMessage(error));
        });
    }, SIMULATION_DELAY_MS);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [ready, loadVersion, whatIfActive, walks, speed, breaks, breakSlug, simulationAttempt]);

  async function removeWeighIn(log: WeightLog) {
    if (deletingId) return;
    setDeletingId(log.id);
    setNotice(null);
    try {
      await apiClient.deleteWeight(log.id);
    } catch (error) {
      setNotice({ tone: "error", text: friendlyMessage(error) });
      return;
    } finally {
      setDeletingId(null);
    }
    setNotice({ tone: "success", text: "Weigh-in removed." });
    refreshQuietly();
  }

  const baseline = load.status === "ready" ? load.forecast : null;
  const forecast = baseline && whatIfActive && simulation ? simulation : baseline;

  return (
    <main className="page-container weight-page">
      <header className="stack-tight weight-header">
        <p className="eyebrow">Where your small habits lead</p>
        <h1>Weight Forecast</h1>
        <p className="lead">See your true trend, a gentle 12-week outlook, and what a few small daily moves could change.</p>
      </header>

      {load.status === "loading" ? <ForecastSkeleton /> : null}
      {load.status === "error" ? (
        <GlassCard className="stack">
          <p className="form-alert" role="alert">
            {load.message}
          </p>
          <div>
            <GlassButton variant="secondary" onClick={() => loadAll(false)}>
              <RotateCw size={18} aria-hidden="true" />
              Try again
            </GlassButton>
          </div>
        </GlassCard>
      ) : null}

      {load.status === "ready" && baseline && forecast ? (
        <div className="weight-layout stack">
          {refreshFailed ? (
            <div className="form-alert" role="alert">
              <p>We couldn't refresh your forecast just now. What you saved is safe.</p>
              <GlassButton variant="secondary" onClick={refreshQuietly}>
                <RotateCw size={18} aria-hidden="true" />
                Refresh
              </GlassButton>
            </div>
          ) : null}
          <NoticeBar notice={notice} onDismiss={clearNotice} />

          <Outlook forecast={forecast} />
          <ProjectionTiles forecast={forecast} />
          <ChartCard forecast={forecast} history={load.weights.logs} />

          <div className="forecast-grid">
            <WhatIfSimulator
              walks={walks}
              speed={speed}
              breaks={breaks}
              breakSlug={breakSlug}
              active={whatIfActive}
              updating={simulating}
              error={simulationError}
              onWalks={setWalks}
              onSpeed={setSpeed}
              onBreaks={setBreaks}
              onBreakSlug={setBreakSlug}
              onClear={() => {
                setWalks(0);
                setBreaks(0);
              }}
              onRetry={() => setSimulationAttempt((count) => count + 1)}
            />
            <LogWeighIn
              onSaved={(saved) => {
                setNotice({ tone: "success", text: `Weigh-in saved — ${kg(saved.weightKg)} on ${describeDay(saved.date)}.` });
                refreshQuietly();
              }}
            />
          </div>

          <WeighInHistory logs={load.weights.logs} deletingId={deletingId} onDelete={(log) => void removeWeighIn(log)} />
        </div>
      ) : null}

      <GuidedTimerModal userId={userId} session={activeSession} onClose={() => setActiveSession(null)} onLogged={refreshQuietly} />
    </main>
  );
}

function ForecastSkeleton() {
  return (
    <GlassCard className="stack" role="status" aria-live="polite" aria-busy="true">
      <p className="lead">Working out your forecast…</p>
      <div className="stack-tight" aria-hidden="true">
        <span className="skeleton-block skeleton-block--line" />
        <span className="skeleton-block skeleton-block--art" />
      </div>
    </GlassCard>
  );
}

function Outlook({ forecast }: { forecast: WeightForecast }) {
  const extra = Math.round(forecast.simulated_extra_kcal_per_day);

  return (
    <GlassCard className="forecast-hero" role="region" aria-label="Your 12-week outlook">
      <div className="forecast-journey">
        <div className="forecast-journey-stop">
          <p className="forecast-journey-label">Smoothed trend now</p>
          <p className="forecast-journey-value">{kg(forecast.current_trend_weight_kg)}</p>
        </div>
        <ArrowRight className="forecast-journey-arrow" size={28} strokeWidth={2.4} aria-hidden="true" />
        <div className="forecast-journey-stop">
          <p className="forecast-journey-label">In 12 weeks</p>
          <motion.p
            key={forecast.week_12_kg}
            className="forecast-journey-value forecast-journey-value--projected"
            initial={{ opacity: 0.4, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ type: "spring", stiffness: 170, damping: 16 }}
          >
            {kg(forecast.week_12_kg)}
          </motion.p>
        </div>
      </div>

      <div className="forecast-hero-meta stack-tight">
        {extra > 0 ? (
          <p className="forecast-badge forecast-badge--boost">
            <Flame size={16} aria-hidden="true" />
            {`+${extra} kcal/day`}
          </p>
        ) : (
          <p className="forecast-badge">At your current pace</p>
        )}
        {forecast.estimated_goal_date ? (
          <p className="forecast-goal-date">
            <Target size={16} aria-hidden="true" />
            Estimated goal date: <strong>{describeDayWithYear(forecast.estimated_goal_date)}</strong>
          </p>
        ) : null}
      </div>
    </GlassCard>
  );
}

const TILE_WEEKS = [
  { week: 4, label: "4 weeks", pick: (forecast: WeightForecast) => forecast.week_4_kg },
  { week: 8, label: "8 weeks", pick: (forecast: WeightForecast) => forecast.week_8_kg },
  { week: 12, label: "12 weeks", pick: (forecast: WeightForecast) => forecast.week_12_kg },
] as const;

function ProjectionTiles({ forecast }: { forecast: WeightForecast }) {
  const boosted = forecast.simulated_extra_kcal_per_day > 0;

  return (
    <ul className="forecast-tiles" role="list" aria-label="Projected weight" aria-live="polite">
      {TILE_WEEKS.map(({ week, label, pick }, index) => {
        const projected = pick(forecast);
        const atCurrentPace = forecast.weekly_points.find((point) => point.week === week)?.baseline_kg;
        const lower = boosted && atCurrentPace !== undefined ? atCurrentPace - projected : 0;
        return (
          <li key={week}>
            <GlassCard className="forecast-tile" delay={index * 0.05}>
              <p className="forecast-tile-label">{label}</p>
              <p className="forecast-tile-value">{kg(projected)}</p>
              <p className="forecast-tile-change">{changeFrom(forecast.current_trend_weight_kg, projected)}</p>
              {lower >= 0.05 ? <p className="forecast-tile-boost">{`${lower.toFixed(1)} kg lower than at your current pace`}</p> : null}
            </GlassCard>
          </li>
        );
      })}
    </ul>
  );
}

interface ChartCardProps {
  forecast: WeightForecast;
  history: WeightLog[];
}

function ChartCard({ forecast, history }: ChartCardProps) {
  const titleId = useId();
  const early = forecast.model_mode === "cold_start";

  return (
    <GlassCard className="chart-card stack" role="region" aria-labelledby={titleId} delay={0.05}>
      <header className="stack-tight">
        <p className="eyebrow">Your next 12 weeks</p>
        <h2 id={titleId}>12-Week Forecast</h2>
      </header>

      <ForecastChart history={history} forecast={forecast} targetWeightKg={forecast.target_weight_kg} />

      <p className="forecast-accuracy">
        {early
          ? "This is an early estimate. It leans on your profile and the moves you log, so the shaded range is wide. Regular weigh-ins, even a few a week, sharpen your true trend and narrow the range."
          : "Your range has narrowed. Your regular weigh-ins show how your body is really responding, so this forecast follows your own true trend. Keep checking in to keep it sharp."}
      </p>

      {forecast.safety_note ? (
        <div className="forecast-safety" role="note">
          <Info size={20} aria-hidden="true" />
          <p>{forecast.safety_note}</p>
        </div>
      ) : null}

      <p className="forecast-disclaimer">{forecast.disclaimer}</p>
    </GlassCard>
  );
}

interface WhatIfSimulatorProps {
  walks: number;
  speed: number;
  breaks: number;
  breakSlug: string;
  active: boolean;
  updating: boolean;
  error: string | null;
  onWalks: (count: number) => void;
  onSpeed: (speedKmh: number) => void;
  onBreaks: (count: number) => void;
  onBreakSlug: (slug: string) => void;
  onClear: () => void;
  onRetry: () => void;
}

function WhatIfSimulator({ walks, speed, breaks, breakSlug, active, updating, error, onWalks, onSpeed, onBreaks, onBreakSlug, onClear, onRetry }: WhatIfSimulatorProps) {
  const titleId = useId();
  const walksId = useId();
  const speedLabelId = useId();
  const breaksId = useId();
  const breakLabelId = useId();

  return (
    <GlassCard className="whatif-card stack" role="region" aria-labelledby={titleId} delay={0.08}>
      <header className="stack-tight">
        <p className="eyebrow">Small moves, big picture</p>
        <h2 id={titleId}>What-If Small Move Simulator</h2>
        <p className="text-muted">Slide to see how a few small daily moves could bend your 12-week curve.</p>
      </header>

      <div className="whatif-control">
        <div className="whatif-control-head">
          <label htmlFor={walksId}>Post-Meal Brisk Walks</label>
          <span className="whatif-value" aria-hidden="true">
            {walks === 0 ? "None" : `${walks} a day · ${WALK_MINUTES} min each`}
          </span>
        </div>
        <input
          id={walksId}
          className="pace-range"
          type="range"
          min={0}
          max={MAX_WALKS}
          step={1}
          value={walks}
          aria-valuetext={walks === 0 ? "No walks" : `${walks} ${walks === 1 ? "walk" : "walks"} a day`}
          style={{ "--pace-fill": `${(walks / MAX_WALKS) * 100}%` } as CSSProperties}
          onChange={(event) => onWalks(Number(event.target.value))}
        />
        <p id={speedLabelId} className="whatif-sub">
          Walking speed
        </p>
        <div role="group" aria-labelledby={speedLabelId} className="pace-pills">
          {SPEED_CHOICES.map((choice) => (
            <motion.button
              key={choice}
              type="button"
              className="pace-pill"
              aria-pressed={speed === choice}
              onClick={() => onSpeed(choice)}
              whileHover={{ y: -2 }}
              whileTap={{ scale: 0.97 }}
            >
              {`${choice.toFixed(1)} km/h`}
            </motion.button>
          ))}
        </div>
      </div>

      <div className="whatif-control">
        <div className="whatif-control-head">
          <label htmlFor={breaksId}>Daily Quick-Burst Breaks</label>
          <span className="whatif-value" aria-hidden="true">
            {breaks === 0 ? "None" : `${breaks} a day`}
          </span>
        </div>
        <input
          id={breaksId}
          className="pace-range"
          type="range"
          min={0}
          max={MAX_BREAKS}
          step={1}
          value={breaks}
          aria-valuetext={breaks === 0 ? "No breaks" : `${breaks} ${breaks === 1 ? "break" : "breaks"} a day`}
          style={{ "--pace-fill": `${(breaks / MAX_BREAKS) * 100}%` } as CSSProperties}
          onChange={(event) => onBreaks(Number(event.target.value))}
        />
        <p id={breakLabelId} className="whatif-sub">
          Quick-burst break
        </p>
        <div role="group" aria-labelledby={breakLabelId} className="pace-pills">
          {BREAK_CHOICES.map((choice) => (
            <motion.button
              key={choice.slug}
              type="button"
              className="pace-pill"
              aria-pressed={breakSlug === choice.slug}
              onClick={() => onBreakSlug(choice.slug)}
              whileHover={{ y: -2 }}
              whileTap={{ scale: 0.97 }}
            >
              {choice.label}
            </motion.button>
          ))}
        </div>
      </div>

      <div className="whatif-footer">
        <p className="whatif-status text-muted" aria-live="polite">
          {updating ? "Updating your forecast…" : active ? "Your forecast above includes these extra moves." : "Move a slider to try it."}
        </p>
        {active ? (
          <GlassButton variant="secondary" onClick={onClear}>
            Clear what-if
          </GlassButton>
        ) : null}
      </div>

      {error ? (
        <div className="stack-tight">
          <p className="form-alert" role="alert">
            {error}
          </p>
          <div>
            <GlassButton variant="secondary" onClick={onRetry}>
              <RotateCw size={18} aria-hidden="true" />
              Try again
            </GlassButton>
          </div>
        </div>
      ) : null}
    </GlassCard>
  );
}

interface SavedWeighIn {
  weightKg: number;
  date: string;
}

function LogWeighIn({ onSaved }: { onSaved: (saved: SavedWeighIn) => void }) {
  const titleId = useId();
  const [date, setDate] = useState(() => formatLocalDate());
  const [weight, setWeight] = useState("");
  const [note, setNote] = useState("");
  const [dateError, setDateError] = useState<string | null>(null);
  const [weightError, setWeightError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (savingRef.current) return;
    setSaveError(null);

    const typed = weight.trim();
    const value = Number(typed);
    const nextDateError = date === "" ? "Pick the day of your weigh-in." : date > formatLocalDate() ? "Weigh-ins can't be dated in the future." : null;
    const nextWeightError =
      typed === ""
        ? "Enter your weight in kilograms."
        : !Number.isFinite(value) || value < MIN_WEIGHT_KG || value > MAX_WEIGHT_KG
          ? `Weight should be between ${MIN_WEIGHT_KG} and ${MAX_WEIGHT_KG} kg.`
          : null;
    setDateError(nextDateError);
    setWeightError(nextWeightError);
    if (nextDateError || nextWeightError) return;

    const trimmedNote = note.trim();
    const input: WeightLogInput = { recorded_date: date, weight_kg: value, ...(trimmedNote ? { note: trimmedNote } : {}) };
    savingRef.current = true;
    setSaving(true);
    try {
      await apiClient.logWeight(input);
    } catch (error) {
      setSaveError(friendlyMessage(error));
      return;
    } finally {
      savingRef.current = false;
      setSaving(false);
    }

    setWeight("");
    setNote("");
    setDate(formatLocalDate());
    onSaved({ weightKg: value, date: input.recorded_date });
  }

  return (
    <GlassCard className="weigh-card" delay={0.1}>
      <form className="stack-tight" aria-labelledby={titleId} onSubmit={(event) => void submit(event)} noValidate>
        <div className="weight-head">
          <span className="weight-icon" aria-hidden="true">
            <Scale size={20} />
          </span>
          <h2 id={titleId}>Log a Weigh-In</h2>
        </div>
        <GlassField
          label="Date"
          type="date"
          value={date}
          max={formatLocalDate()}
          error={dateError}
          hint="Saving again for the same day replaces that day's weigh-in."
          onChange={(event) => {
            setDate(event.target.value);
            setDateError(null);
          }}
        />
        <GlassField
          label="Weight (kg)"
          type="number"
          inputMode="decimal"
          step="0.1"
          min={MIN_WEIGHT_KG}
          max={MAX_WEIGHT_KG}
          value={weight}
          error={weightError}
          onChange={(event) => {
            setWeight(event.target.value);
            setWeightError(null);
          }}
        />
        <GlassField label="Note (optional)" type="text" maxLength={200} value={note} onChange={(event) => setNote(event.target.value)} />
        {saveError ? (
          <p className="form-alert" role="alert">
            {saveError}
          </p>
        ) : null}
        <div>
          <GlassButton type="submit" disabled={saving}>
            <Check size={18} aria-hidden="true" />
            {saving ? "Saving…" : "Save Weigh-In"}
          </GlassButton>
        </div>
      </form>
    </GlassCard>
  );
}

interface WeighInHistoryProps {
  logs: WeightLog[];
  deletingId: string | null;
  onDelete: (log: WeightLog) => void;
}

function WeighInHistory({ logs, deletingId, onDelete }: WeighInHistoryProps) {
  const titleId = useId();
  const [showAll, setShowAll] = useState(false);
  const ordered = newestFirst(logs);
  const visible = showAll ? ordered : ordered.slice(0, HISTORY_PREVIEW);

  return (
    <GlassCard className="history-card stack" role="region" aria-labelledby={titleId} delay={0.12}>
      <header className="stack-tight">
        <h2 id={titleId}>Recent Weigh-In History</h2>
        <p className="text-muted">Each weigh-in next to your smoothed trend, which irons out the day-to-day ups and downs.</p>
      </header>

      {ordered.length === 0 ? <p className="lead">Your first weigh-in will show up here. Log one above to start your trend.</p> : null}

      {visible.length > 0 ? (
        <ul className="history-list">
          {visible.map((log) => (
            <li key={log.id} className="history-item">
              <div className="history-copy">
                <p className="history-name">{describeDay(log.recorded_date)}</p>
                <p className="history-meta">{`${kg(log.weight_kg)} · Trend ${kg(log.trend_weight_kg)}`}</p>
                {log.note ? <p className="weigh-note">{log.note}</p> : null}
              </div>
              <button
                type="button"
                className="history-delete"
                aria-label={`Delete weigh-in from ${describeDay(log.recorded_date)}`}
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

      {!showAll && ordered.length > HISTORY_PREVIEW ? (
        <div>
          <GlassButton variant="secondary" onClick={() => setShowAll(true)}>
            {`Show ${ordered.length - HISTORY_PREVIEW} older weigh-ins`}
          </GlassButton>
        </div>
      ) : null}
    </GlassCard>
  );
}
