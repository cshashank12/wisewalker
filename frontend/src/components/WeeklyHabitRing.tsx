import { CalendarCheck, Flame, Lightbulb } from "lucide-react";
import { useId, type CSSProperties } from "react";

import type { WeeklySummary } from "../api/types";
import { GlassCard } from "./GlassPrimitives";

const RING_RADIUS = 52;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;
const WEEK_DAYS = 7;

/** One calm sentence under each habit, keyed by what the plan calls it behind the scenes. */
const HABIT_HINTS: Record<string, string> = {
  purpose_match: "Your moves fit your goal and mix walks with quick bursts.",
  effort_quality: "How much of your week gets your body nicely warmed up.",
  timing_precision: "Moving at the best moments: after meals and on desk breaks.",
  pace_progression: "How close your walking speed is to your brisk target.",
  consistency: "How many days this week you made time to move.",
};

type BadgeTone = "great" | "strong" | "building" | "focus" | "neutral";

const BADGE_TONES: Record<string, BadgeTone> = {
  Great: "great",
  Strong: "strong",
  Building: "building",
  "Focus Next": "focus",
};

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value)));
}

export interface WeeklyHabitRingProps {
  summary: WeeklySummary;
}

/** The week at a glance: a ring for the goal, five plain-English habit bars and the single easiest next win. */
export function WeeklyHabitRing({ summary }: WeeklyHabitRingProps) {
  const titleId = useId();
  const barsTitleId = useId();
  const winTitleId = useId();
  const gradientId = `${useId().replace(/[^a-zA-Z0-9_-]/g, "")}-ring`;

  const percent = clampPercent(summary.weekly_goal_pct);
  const offset = RING_CIRCUMFERENCE * (1 - percent / 100);
  const streak = summary.current_streak_days;
  const activeDays = Math.max(0, Math.min(WEEK_DAYS, summary.active_days_last_7));

  return (
    <GlassCard className="habit-card stack" role="region" aria-labelledby={titleId}>
      <header className="stack-tight">
        <p className="eyebrow">This week</p>
        <h2 id={titleId}>Weekly Progress</h2>
      </header>

      <div className="habit-ring-row">
        <div
          className="habit-ring"
          role="progressbar"
          aria-label="Weekly goal progress"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          aria-valuetext={`${percent}% of your weekly goal`}
        >
          <svg className="habit-ring-svg" viewBox="0 0 120 120" aria-hidden="true">
            <defs>
              <linearGradient id={gradientId} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0" stopColor="#10B981" />
                <stop offset="1" stopColor="#0284C7" />
              </linearGradient>
            </defs>
            <circle className="habit-ring-track" cx="60" cy="60" r={RING_RADIUS} />
            <circle
              className="habit-ring-progress"
              cx="60"
              cy="60"
              r={RING_RADIUS}
              stroke={`url(#${gradientId})`}
              strokeDasharray={RING_CIRCUMFERENCE}
              strokeDashoffset={offset}
              style={{ "--ring-full": RING_CIRCUMFERENCE.toFixed(2) } as CSSProperties}
            />
          </svg>
          <div className="habit-ring-readout" aria-hidden="true">
            <span className="habit-ring-percent">{`${percent}%`}</span>
            <span className="habit-ring-caption">of your weekly goal</span>
          </div>
        </div>

        <ul className="habit-facts">
          <li className="habit-fact">
            <CalendarCheck size={20} aria-hidden="true" />
            <span>{`${activeDays} of ${WEEK_DAYS} days active`}</span>
          </li>
          <li className={streak > 0 ? "habit-fact habit-fact--streak" : "habit-fact"}>
            <Flame size={20} aria-hidden="true" />
            <span>{streak > 0 ? `${streak}-day streak` : "Start a streak today"}</span>
          </li>
        </ul>
      </div>

      {summary.pillars.length > 0 ? (
        <section className="stack-tight" aria-labelledby={barsTitleId}>
          <h3 id={barsTitleId}>Your five habits</h3>
          <ul className="habit-bars">
            {summary.pillars.map((pillar) => (
              <HabitBar key={pillar.key} habitKey={pillar.key} label={pillar.plain_label} score={pillar.score} status={pillar.status_tag} />
            ))}
          </ul>
        </section>
      ) : null}

      <aside className="habit-win" aria-labelledby={winTitleId}>
        <span className="habit-win-icon" aria-hidden="true">
          <Lightbulb size={22} />
        </span>
        <div className="stack-tight">
          <h3 id={winTitleId}>Today's Simplest Next Win</h3>
          <p>{summary.simplest_next_win}</p>
        </div>
      </aside>
    </GlassCard>
  );
}

interface HabitBarProps {
  habitKey: string;
  label: string;
  score: number;
  status: string;
}

function HabitBar({ habitKey, label, score, status }: HabitBarProps) {
  const labelId = useId();
  const value = clampPercent(score);
  const hint = HABIT_HINTS[habitKey];

  return (
    <li className="habit-bar">
      <div className="habit-bar-head">
        <span id={labelId} className="habit-bar-label">
          {label}
        </span>
        <span className={`habit-badge habit-badge--${BADGE_TONES[status] ?? "neutral"}`}>{status}</span>
      </div>
      <div
        className="habit-bar-track"
        role="progressbar"
        aria-labelledby={labelId}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={value}
        aria-valuetext={`${value} out of 100, ${status}`}
      >
        <span className="habit-bar-fill" style={{ width: `${value}%` }} />
      </div>
      {hint ? <p className="habit-bar-hint">{hint}</p> : null}
    </li>
  );
}

export default WeeklyHabitRing;
