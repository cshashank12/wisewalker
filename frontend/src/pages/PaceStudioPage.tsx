import { motion } from "framer-motion";
import { Pause, Play, RotateCw, Star } from "lucide-react";
import { useEffect, useId, useRef, useState, type CSSProperties } from "react";
import { useNavigate } from "react-router-dom";

import { ApiClientError, apiClient } from "../api/client";
import { friendlyMessage } from "../api/errors";
import type { ExerciseCategory, GuidanceToday, PaceLadderItem, TimingTag } from "../api/types";
import { GlassButton, GlassCard } from "../components/GlassPrimitives";
import { GuidedTimerModal, readActiveTimer, type GuidedSessionSpec } from "../components/GuidedTimerModal";
import { MicroMoveFigure } from "../components/MicroMoveFigure";
import { useSignedInUserId } from "../context/AuthContext";
import { inferCurrentTimingTag, timingLabel } from "../lib/dayPlan";
import { estimateCadenceSpm, minutesPer100Kcal, sessionKcal, walkingMet } from "../lib/movementMath";

const SPEED_MIN = 3;
const SPEED_MAX = 7;
const SPEED_STEP = 0.1;
const DEFAULT_CUSTOM_SPEED = 5.4;
const CUSTOM_KEY = "custom";
const CUSTOM_WALK_MINUTES = 10;
const FALLBACK_TALK_TEST = "Breathing comfortably while you move";
/** Where in the day a move can be placed; the same tags as the windows on Today. */
const MOVE_TIMINGS: TimingTag[] = ["post_breakfast", "post_lunch", "desk_break", "post_dinner", "fasted", "other"];

/** Everyday names for the pace ladder, whatever short label the plan arrives with. */
const PACE_NAMES: Record<string, string> = {
  walk_stroll: "Gentle Stroll",
  walk_steady: "Steady Walk",
  walk_brisk: "Brisk Walk",
  walk_power: "Power Walk",
  stair_snack: "Stair Climb Snack",
  air_squats: "Air Squat Micro-Set",
};

/** One pace on the stage: either a rung of the personal ladder or the speed picked on the slider. */
interface PaceChoice {
  key: string;
  slug: string;
  name: string;
  /** Name the saved move carries in the history. */
  moveName: string;
  category: ExerciseCategory;
  speedKmh: number | null;
  cadenceSpm: number | null;
  defaultMin: number;
  kcalPer10: number;
  kcalForSession: number;
  minutesPer100: number;
  talkTest: string;
  bestTime: string | null;
  featured: boolean;
}

function paceName(rung: PaceLadderItem): string {
  return PACE_NAMES[rung.slug] ?? rung.name;
}

function clamp(value: number, low: number, high: number): number {
  return Math.max(low, Math.min(high, value));
}

function roundToTenth(value: number): number {
  return Math.round(value * 10) / 10;
}

function fromRung(rung: PaceLadderItem): PaceChoice {
  const name = paceName(rung);
  return {
    key: rung.slug,
    slug: rung.slug,
    name,
    moveName: name,
    category: rung.category,
    speedKmh: rung.speed_kmh,
    cadenceSpm: rung.cadence_spm,
    defaultMin: rung.default_min,
    kcalPer10: rung.kcal_per_10_min,
    kcalForSession: rung.kcal_default_session,
    minutesPer100: rung.minutes_per_100_kcal,
    talkTest: rung.talk_test_cue,
    bestTime: rung.best_time_tip,
    featured: rung.featured,
  };
}

/** The talk-test wording of whichever ladder walk is closest in speed. */
function nearestTalkTest(ladder: PaceLadderItem[], speedKmh: number): string {
  let best: PaceLadderItem | null = null;
  for (const rung of ladder) {
    if (rung.speed_kmh === null) continue;
    if (!best || Math.abs(rung.speed_kmh - speedKmh) < Math.abs((best.speed_kmh ?? 0) - speedKmh)) best = rung;
  }
  return best?.talk_test_cue ?? FALLBACK_TALK_TEST;
}

function customChoice(speedKmh: number, weightKg: number, ladder: PaceLadderItem[]): PaceChoice {
  const met = walkingMet(speedKmh);
  const kcalPer10 = sessionKcal(met, weightKg, 10);
  return {
    key: CUSTOM_KEY,
    slug: CUSTOM_KEY,
    name: "Your own pace",
    moveName: "Custom Pace Walk",
    category: "walk",
    speedKmh,
    cadenceSpm: estimateCadenceSpm(speedKmh),
    defaultMin: CUSTOM_WALK_MINUTES,
    kcalPer10,
    kcalForSession: sessionKcal(met, weightKg, CUSTOM_WALK_MINUTES),
    minutesPer100: minutesPer100Kcal(met, weightKg),
    talkTest: nearestTalkTest(ladder, speedKmh),
    bestTime: null,
    featured: false,
  };
}

function toSession(choice: PaceChoice, timing: TimingTag): GuidedSessionSpec {
  return {
    exercise_slug: choice.slug,
    exercise_name: choice.moveName,
    category: choice.category,
    duration_min: choice.defaultMin,
    speed_kmh: choice.speedKmh,
    cadence_spm: choice.cadenceSpm,
    estimated_kcal: choice.kcalForSession,
    timing_tag: timing,
    talk_test_cue: choice.talkTest,
  };
}

type LoadState = { status: "loading" } | { status: "error"; message: string } | { status: "ready"; guidance: GuidanceToday };

export default function PaceStudioPage() {
  const navigate = useNavigate();
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;
  const [attempt, setAttempt] = useState(0);
  const [load, setLoad] = useState<LoadState>({ status: "loading" });
  const [recentAvgSpeedKmh, setRecentAvgSpeedKmh] = useState<number | null>(null);
  const userId = useSignedInUserId();
  // A move that was still running when the page was left or reloaded comes straight back.
  const [activeSession, setActiveSession] = useState<GuidedSessionSpec | null>(() => readActiveTimer(userId)?.session ?? null);

  useEffect(() => {
    let cancelled = false;
    setLoad({ status: "loading" });
    apiClient
      .getGuidanceToday()
      .then((guidance) => {
        if (!cancelled) setLoad({ status: "ready", guidance });
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        if (error instanceof ApiClientError && error.code === "PROFILE_REQUIRED") {
          navigateRef.current("/onboarding", { replace: true });
          return;
        }
        setLoad({ status: "error", message: friendlyMessage(error) });
      });
    apiClient
      .getDailyHealth(7)
      .then((health) => {
        if (!cancelled) setRecentAvgSpeedKmh(health.recent_avg_speed_kmh);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  return (
    <main className="page-container pace-studio">
      <header className="stack-tight pace-header">
        <p className="eyebrow">Find the pace that feels right</p>
        <h1>Pace Studio</h1>
        <p className="lead">Tap a pace to watch it come alive, then see what it does for your effort, worked out for your body.</p>
      </header>

      {load.status === "loading" ? <PaceSkeleton /> : null}
      {load.status === "error" ? (
        <GlassCard className="stack">
          <p className="form-alert" role="alert">
            {load.message}
          </p>
          <div>
            <GlassButton variant="secondary" onClick={() => setAttempt((count) => count + 1)}>
              <RotateCw size={18} aria-hidden="true" />
              Try again
            </GlassButton>
          </div>
        </GlassCard>
      ) : null}
      {load.status === "ready" ? (
        <PaceStage guidance={load.guidance} recentAvgSpeedKmh={recentAvgSpeedKmh} onStart={setActiveSession} />
      ) : null}

      <GuidedTimerModal userId={userId} session={activeSession} onClose={() => setActiveSession(null)} />
    </main>
  );
}

function PaceSkeleton() {
  return (
    <GlassCard className="stack pace-skeleton" role="status" aria-live="polite" aria-busy="true">
      <p className="lead">Getting your paces ready…</p>
      <div className="pace-skeleton-grid" aria-hidden="true">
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

interface PaceStageProps {
  guidance: GuidanceToday;
  recentAvgSpeedKmh?: number | null;
  onStart: (session: GuidedSessionSpec) => void;
}

function closestWalkSlug(ladder: PaceLadderItem[], speedKmh: number | null): string | null {
  if (speedKmh === null) return null;
  let best: PaceLadderItem | null = null;
  for (const rung of ladder) {
    if (rung.speed_kmh === null) continue;
    if (!best || Math.abs(rung.speed_kmh - speedKmh) < Math.abs((best.speed_kmh ?? 0) - speedKmh)) {
      best = rung;
    }
  }
  return best?.slug ?? null;
}

function PaceStage({ guidance, recentAvgSpeedKmh = null, onStart }: PaceStageProps) {
  const ladder = guidance.pace_ladder;
  const weightKg = guidance.profile_summary.current_weight_kg;
  const featured = ladder.find((rung) => rung.featured) ?? ladder[0];
  const matchedHcSlug = closestWalkSlug(ladder, recentAvgSpeedKmh);
  const sliderId = useId();
  const compareId = useId();
  const timingId = useId();
  const [pick, setPick] = useState<string>(featured?.slug ?? CUSTOM_KEY);
  // A walk started near lunch counts as the after-lunch walk on Today; the person can still change it.
  const [timing, setTiming] = useState<TimingTag>(() => inferCurrentTimingTag(guidance.daily_windows));
  const [customSpeed, setCustomSpeed] = useState(featured?.speed_kmh ? clamp(roundToTenth(featured.speed_kmh), SPEED_MIN, SPEED_MAX) : DEFAULT_CUSTOM_SPEED);
  const [motionPaused, setMotionPaused] = useState(false);

  const pickedRung = ladder.find((rung) => rung.slug === pick);
  const choice = pickedRung ? fromRung(pickedRung) : customChoice(customSpeed, weightKg, ladder);
  const sliderValue = choice.speedKmh === null ? customSpeed : clamp(roundToTenth(choice.speedKmh), SPEED_MIN, SPEED_MAX);
  const isWalk = choice.speedKmh !== null;

  function choosePace(rung: PaceLadderItem) {
    setPick(rung.slug);
    if (rung.speed_kmh !== null) setCustomSpeed(clamp(roundToTenth(rung.speed_kmh), SPEED_MIN, SPEED_MAX));
  }

  function slideSpeed(value: number) {
    setCustomSpeed(roundToTenth(value));
    setPick(CUSTOM_KEY);
  }

  const comparison = buildComparison(ladder, choice, pickedRung === undefined);
  const baseline = comparison.baseline;
  const gain = baseline && choice.key !== baseline.key ? choice.kcalPer10 / baseline.kcalPer10 : null;
  const sliderFill = ((sliderValue - SPEED_MIN) / (SPEED_MAX - SPEED_MIN)) * 100;

  return (
    <>
      <GlassCard className="pace-stage">
        <div className="pace-art">
          <button
            type="button"
            className="pace-motion-toggle"
            aria-label={motionPaused ? "Play the animation" : "Pause the animation"}
            onClick={() => setMotionPaused((paused) => !paused)}
          >
            {motionPaused ? <Play size={16} aria-hidden="true" /> : <Pause size={16} aria-hidden="true" />}
          </button>
          <MicroMoveFigure exerciseSlug={choice.slug} speedKmh={choice.speedKmh} cadenceSpm={choice.cadenceSpm} paused={motionPaused} size={340} />
          <p className="pace-art-caption">{choice.name}</p>
          {choice.featured ? (
            <p className="pace-art-badge">
              <Star size={14} aria-hidden="true" /> Your sweet spot
            </p>
          ) : null}
        </div>

        <div className="pace-controls stack">
          <div role="group" aria-label="Choose your pace" className="pace-pills">
            {ladder.map((rung) => (
              <motion.button
                key={rung.slug}
                type="button"
                className="pace-pill"
                aria-pressed={pick === rung.slug}
                onClick={() => choosePace(rung)}
                whileHover={{ y: -2 }}
                whileTap={{ scale: 0.97 }}
              >
                {paceName(rung)}
                {rung.featured ? (
                  <>
                    <span className="pace-pill-star" aria-hidden="true">
                      {" ★"}
                    </span>
                    <span className="visually-hidden"> (your sweet spot)</span>
                  </>
                ) : null}
                {matchedHcSlug === rung.slug ? (
                  <span style={{ marginLeft: "0.35rem", fontSize: "0.72rem", opacity: 0.8 }}>
                    · Your avg
                  </span>
                ) : null}
              </motion.button>
            ))}
          </div>

          {recentAvgSpeedKmh !== null ? (
            <p className="text-muted" style={{ fontSize: "0.85rem" }} data-testid="hc-pace-match">
              {`Synced from Health Connect: your recent average walk speed is ${recentAvgSpeedKmh.toFixed(1)} km/h.`}
            </p>
          ) : null}

          <div className="pace-slider">
            <label htmlFor={sliderId}>Your own walking speed</label>
            <input
              id={sliderId}
              className="pace-range"
              type="range"
              min={SPEED_MIN}
              max={SPEED_MAX}
              step={SPEED_STEP}
              value={sliderValue}
              aria-valuetext={`${sliderValue.toFixed(1)} kilometres per hour`}
              style={{ "--pace-fill": `${sliderFill}%` } as CSSProperties}
              onChange={(event) => slideSpeed(Number(event.target.value))}
            />
            <div className="pace-slider-ends" aria-hidden="true">
              <span>Slower</span>
              <span>Faster</span>
            </div>
          </div>

          <section className="pace-glance" aria-label="Your pace at a glance" aria-live="polite">
            <motion.dl
              key={choice.key}
              className="pace-stats"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ type: "spring", stiffness: 170, damping: 16 }}
            >
              <div className="pace-stat">
                <dt>{isWalk ? "Walking speed" : "Move length"}</dt>
                <dd className="pace-stat-value">{isWalk ? `${choice.speedKmh?.toFixed(1)} km/h` : `${choice.defaultMin}-minute burst`}</dd>
              </div>
              <div className="pace-stat">
                <dt>{isWalk ? "Step rhythm" : "Best moment"}</dt>
                <dd className={isWalk ? "pace-stat-value" : "pace-stat-text"}>{isWalk ? `${choice.cadenceSpm} steps/min` : (choice.bestTime ?? "Whenever you have a moment")}</dd>
              </div>
              <div className="pace-stat">
                <dt>Calories per 10 min</dt>
                <dd className="pace-stat-value pace-stat-value--energy">{`${choice.kcalPer10.toFixed(1)} kcal`}</dd>
              </div>
              <div className="pace-stat">
                <dt>Minutes to burn 100 kcal</dt>
                <dd className="pace-stat-value">{`${choice.minutesPer100.toFixed(1)} min`}</dd>
              </div>
              <div className="pace-stat pace-stat--wide">
                <dt>The talk test</dt>
                <dd className="pace-stat-text">{choice.talkTest}</dd>
              </div>
            </motion.dl>
            <p className="pace-footnote">Worked out for your current weight of {Number(weightKg.toFixed(1))} kg.</p>
          </section>

          <div className="pace-cta">
            <div className="stack-tight pace-timing">
              <p id={timingId} className="pace-timing-question">
                When is this move?
              </p>
              <div role="group" aria-labelledby={timingId} className="pace-pills">
                {MOVE_TIMINGS.map((tag) => (
                  <button key={tag} type="button" className="pace-pill pace-pill--compact" aria-pressed={timing === tag} onClick={() => setTiming(tag)}>
                    {timingLabel(tag)}
                  </button>
                ))}
              </div>
              <p className="text-muted pace-timing-note">Picked from the time of day so it counts toward the right part of your plan.</p>
            </div>
            <GlassButton onClick={() => onStart(toSession(choice, timing))}>
              <Play size={20} aria-hidden="true" />
              Start This Move
            </GlassButton>
            <p className="text-muted">
              {choice.defaultMin} min · about {Math.round(choice.kcalForSession)} kcal
            </p>
          </div>
        </div>
      </GlassCard>

      <GlassCard className="stack pace-compare" role="region" aria-labelledby={compareId} delay={0.08}>
        <div className="stack-tight">
          <h2 id={compareId}>Same time, bigger return</h2>
          <p className="lead">
            {gain === null
              ? "A gentle stroll is your easy starting point. Every step up from here adds to what the same time returns."
              : `${choice.name} returns ${gain.toFixed(1)}× a gentle stroll in the same time — about ${(choice.kcalPer10 - (baseline?.kcalPer10 ?? 0)).toFixed(1)} more kcal every 10 minutes.`}
          </p>
        </div>
        <div className="pace-compare-grid">
          <BarGroup title="Calories in 10 minutes" hint="A longer bar means more calories." rows={comparison.rows} metric="kcal" />
          <BarGroup title="Minutes to burn 100 kcal" hint="A shorter bar means you get there sooner." rows={comparison.rows} metric="minutes" />
        </div>
      </GlassCard>
    </>
  );
}

interface BarRow {
  key: string;
  label: string;
  kcalPer10: number;
  minutesPer100: number;
  active: boolean;
}

interface Comparison {
  rows: BarRow[];
  /** The easiest walk, the yardstick every other pace is measured against. */
  baseline: PaceChoice | null;
}

function buildComparison(ladder: PaceLadderItem[], choice: PaceChoice, choiceIsCustom: boolean): Comparison {
  const rows: BarRow[] = ladder.map((rung) => ({
    key: rung.slug,
    label: paceName(rung),
    kcalPer10: rung.kcal_per_10_min,
    minutesPer100: rung.minutes_per_100_kcal,
    active: !choiceIsCustom && rung.slug === choice.slug,
  }));

  if (choiceIsCustom) {
    const row: BarRow = { key: CUSTOM_KEY, label: "Custom pace", kcalPer10: choice.kcalPer10, minutesPer100: choice.minutesPer100, active: true };
    const speeds = ladder.map((rung) => rung.speed_kmh);
    const slot = speeds.findIndex((speed) => speed !== null && speed > (choice.speedKmh ?? 0));
    rows.splice(slot === -1 ? rows.length : slot, 0, row);
  }

  const walks = ladder.filter((rung) => rung.speed_kmh !== null);
  const slowest = walks.reduce<PaceLadderItem | null>((best, rung) => (best === null || rung.kcal_per_10_min < best.kcal_per_10_min ? rung : best), null);
  return { rows, baseline: slowest ? fromRung(slowest) : null };
}

interface BarGroupProps {
  title: string;
  hint?: string;
  rows: BarRow[];
  metric: "kcal" | "minutes";
}

function BarGroup({ title, hint, rows, metric }: BarGroupProps) {
  const valueOf = (row: BarRow) => (metric === "kcal" ? row.kcalPer10 : row.minutesPer100);
  const largest = Math.max(...rows.map(valueOf), 1);

  return (
    <div className="stack-tight">
      <h3>{title}</h3>
      {hint ? <p className="text-muted pace-bar-hint">{hint}</p> : null}
      <ul className="pace-bars">
        {rows.map((row) => (
          <li key={row.key} className={row.active ? "pace-bar pace-bar--active" : "pace-bar"}>
            <span className="pace-bar-label">{row.label}</span>
            <span className="pace-bar-track" aria-hidden="true">
              <span className="pace-bar-fill" style={{ width: `${(valueOf(row) / largest) * 100}%` }} />
            </span>
            <span className="pace-bar-value">{metric === "kcal" ? `${row.kcalPer10.toFixed(1)} kcal` : `${row.minutesPer100.toFixed(1)} min`}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
