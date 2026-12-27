import type { DailyWindow, ExerciseCategory, ExerciseLogInput, ExerciseRecommendation, TimingTag } from "../api/types";
import type { GuidedSessionSpec } from "../components/GuidedTimerModal";
import { estimateCadenceSpm } from "./movementMath";

/** One move, whether it came from the daily plan or from the Quick Moves picks. */
export interface PlannedMove {
  slug: string;
  name: string;
  category: ExerciseCategory;
  durationMin: number;
  speedKmh: number | null;
  estimatedKcal: number;
  talkTestCue: string;
  timingTag: TimingTag;
}

/** The catalog's own grouping; the server refuses a log whose category disagrees with its slug. */
export function categoryForSlug(slug: string): ExerciseCategory {
  if (slug.startsWith("walk_")) return "walk";
  if (slug === "desk_mobility") return "mobility";
  return "micro_burst";
}

export function windowToMove(slot: DailyWindow): PlannedMove {
  const loggedMin = slot.logged_duration_min ?? 0;
  const remainingMin = slot.remaining_duration_min ?? Math.max(0, Math.round((slot.duration_min - loggedMin) * 10) / 10);
  const partial = loggedMin > 0 && remainingMin > 0;
  const durationMin = partial ? remainingMin : slot.duration_min;
  const estimatedKcal = partial && slot.duration_min > 0
    ? Math.round(slot.estimated_kcal * (remainingMin / slot.duration_min) * 10) / 10
    : slot.estimated_kcal;
  return {
    slug: slot.exercise_slug,
    name: slot.exercise_name,
    category: categoryForSlug(slot.exercise_slug),
    durationMin,
    speedKmh: slot.target_speed_kmh,
    estimatedKcal,
    talkTestCue: slot.talk_test_cue,
    timingTag: slot.timing_tag,
  };
}

export function recommendationToMove(pick: ExerciseRecommendation, timingTag: TimingTag): PlannedMove {
  return {
    slug: pick.slug,
    name: pick.name,
    category: pick.category,
    durationMin: pick.duration_min,
    speedKmh: pick.target_speed_kmh,
    estimatedKcal: pick.estimated_kcal,
    talkTestCue: pick.talk_test_cue,
    timingTag,
  };
}

function cadenceFor(speedKmh: number | null): number | null {
  return speedKmh === null ? null : estimateCadenceSpm(speedKmh);
}

export function toGuidedSession(move: PlannedMove): GuidedSessionSpec {
  return {
    exercise_slug: move.slug,
    exercise_name: move.name,
    category: move.category,
    duration_min: move.durationMin,
    speed_kmh: move.speedKmh,
    cadence_spm: cadenceFor(move.speedKmh),
    estimated_kcal: move.estimatedKcal,
    timing_tag: move.timingTag,
    talk_test_cue: move.talkTestCue,
  };
}

export function newQuickLogId(): string {
  const random = globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
  return `web-quick-${random}`;
}

/**
 * What a one-tap log sends; the server works out effort, MET-minutes and calories. Step rhythm is left
 * empty: `cadence_spm` is kept for rhythm a sensor really measured, never a figure guessed from the speed.
 */
export function toQuickLogInput(move: PlannedMove, externalEventId: string): ExerciseLogInput {
  return {
    exercise_slug: move.slug,
    exercise_name: move.name,
    category: move.category,
    duration_min: move.durationMin,
    speed_kmh: move.speedKmh,
    cadence_spm: null,
    timing_tag: move.timingTag,
    external_event_id: externalEventId,
  };
}

// --- which part of the day a move belongs to ------------------------------------------------

const MINUTES_PER_DAY = 1440;
/** A window counts as "now" from a little before its start until 90 minutes after it. */
const WINDOW_LEAD_MIN = 30;
const WINDOW_TAIL_MIN = 90;
const MEAL_TAGS = ["post_breakfast", "post_lunch", "post_dinner"] as const;
const PLAN_TAGS = ["post_breakfast", "post_lunch", "desk_break", "post_dinner"] as const;
type PlanTag = (typeof PLAN_TAGS)[number];

/** The standard plan's window times (meals at 8:30 AM, 1:30 PM and 8:00 PM), used until the person's own are known. */
const DEFAULT_WINDOW_START: Record<PlanTag, number> = {
  post_breakfast: 8 * 60 + 45,
  post_lunch: 13 * 60 + 45,
  desk_break: 16 * 60 + 30,
  post_dinner: 20 * 60 + 15,
};

const TIMING_LABELS: Record<TimingTag, string> = {
  post_breakfast: "After Breakfast",
  post_lunch: "After Lunch",
  desk_break: "Desk Break",
  post_dinner: "After Dinner",
  fasted: "Fasted / Morning",
  other: "Any Time",
};

/** Everyday name for a timing tag, e.g. `post_lunch` is `After Lunch`. */
export function timingLabel(tag: TimingTag): string {
  return TIMING_LABELS[tag];
}

/** Minutes after midnight on the person's own clock. */
export function minutesOfDay(now: Date = new Date()): number {
  return now.getHours() * 60 + now.getMinutes();
}

function clockMinutes(hhmm: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(hhmm);
  if (!match) return null;
  const minutes = Number(match[1]) * 60 + Number(match[2]);
  return minutes < MINUTES_PER_DAY ? minutes : null;
}

/** Minutes from `from` forward to `to` around the clock, in `[0, 1440)`. */
function minutesAfter(from: number, to: number): number {
  return (((to - from) % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
}

/** Signed minutes from `from` to `to`, whichever way round the clock is shorter, in `[-720, 720)`. */
function clockOffset(from: number, to: number): number {
  const ahead = minutesAfter(from, to);
  return ahead >= MINUTES_PER_DAY / 2 ? ahead - MINUTES_PER_DAY : ahead;
}

function windowStarts(windows: readonly DailyWindow[] | undefined): Record<PlanTag, number> {
  const starts = { ...DEFAULT_WINDOW_START };
  for (const slot of windows ?? []) {
    const start = clockMinutes(slot.scheduled_time);
    if (start !== null && (PLAN_TAGS as readonly string[]).includes(slot.timing_tag)) starts[slot.timing_tag as PlanTag] = start;
  }
  return starts;
}

/**
 * "After Meal" means the meal whose after-meal window is closest on the clock right now: 9:30 AM is after
 * breakfast, 1:45 PM after lunch, late evening after dinner. The person's own windows refine it when known.
 */
export function inferAfterMealTimingTag(windows?: readonly DailyWindow[], nowMinutes: number = minutesOfDay()): TimingTag {
  const starts = windowStarts(windows);
  let nearest: TimingTag = MEAL_TAGS[0];
  let nearestDistance = Number.POSITIVE_INFINITY;
  for (const tag of MEAL_TAGS) {
    const distance = Math.abs(clockOffset(starts[tag], nowMinutes));
    if (distance < nearestDistance) {
      nearest = tag;
      nearestDistance = distance;
    }
  }
  return nearest;
}

/**
 * The daily-plan window a move started now belongs to, so it ticks that window off on Today: the window
 * that is open (from 30 minutes before it until 90 minutes after), the afternoon desk break between
 * lunch and dinner, and "any time" otherwise.
 */
export function inferCurrentTimingTag(windows?: readonly DailyWindow[], nowMinutes: number = minutesOfDay()): TimingTag {
  const starts = windowStarts(windows);
  let open: TimingTag | null = null;
  let openDistance = Number.POSITIVE_INFINITY;
  for (const tag of PLAN_TAGS) {
    const offset = clockOffset(starts[tag], nowMinutes);
    if (offset < -WINDOW_LEAD_MIN || offset > WINDOW_TAIL_MIN) continue;
    if (Math.abs(offset) < openDistance) {
      open = tag;
      openDistance = Math.abs(offset);
    }
  }
  if (open) return open;

  const lunchToDinner = minutesAfter(starts.post_lunch, starts.post_dinner);
  const afternoonStart = starts.post_lunch + WINDOW_TAIL_MIN;
  const afternoonLength = lunchToDinner - WINDOW_TAIL_MIN - WINDOW_LEAD_MIN;
  if (afternoonLength > 0 && minutesAfter(afternoonStart, nowMinutes) <= afternoonLength) return "desk_break";
  return "other";
}

// --- the person's own clock ----------------------------------------------------------------

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;
const LONG_WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
const LONG_MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"] as const;
const MS_PER_DAY = 86_400_000;

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

/** Today's date where the person is, as `YYYY-MM-DD` (never the UTC date). */
export function formatLocalDate(now: Date = new Date()): string {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function twelveHour(hours: number, minutes: number): string {
  const suffix = hours >= 12 ? "PM" : "AM";
  return `${hours % 12 === 0 ? 12 : hours % 12}:${pad(minutes)} ${suffix}`;
}

/** `13:45` becomes `1:45 PM`; anything that is not a clock time is returned untouched. */
export function formatClockLabel(hhmm: string): string {
  const match = /^(\d{1,2}):(\d{2})$/.exec(hhmm);
  if (!match) return hhmm;
  return twelveHour(Number(match[1]) % 24, Number(match[2]));
}

export function greetingFor(now: Date = new Date()): string {
  const hour = now.getHours();
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

/** `Thursday, 10 December`. */
export function formatLongDate(now: Date = new Date()): string {
  return `${LONG_WEEKDAYS[now.getDay()]}, ${now.getDate()} ${LONG_MONTHS[now.getMonth()]}`;
}

function startOfDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

/** `Today, 9:00 AM`, `Yesterday, 6:30 PM` or `Mon 8 Dec, 6:30 PM`, in the person's own time zone. */
export function describeWhen(iso: string, now: Date = new Date()): string {
  const when = new Date(iso);
  if (Number.isNaN(when.getTime())) return "";
  const daysAgo = Math.round((startOfDay(now) - startOfDay(when)) / MS_PER_DAY);
  const day =
    daysAgo === 0 ? "Today" : daysAgo === 1 ? "Yesterday" : `${WEEKDAYS[when.getDay()]} ${when.getDate()} ${MONTHS[when.getMonth()]}`;
  return `${day}, ${twelveHour(when.getHours(), when.getMinutes())}`;
}

/** A `YYYY-MM-DD` calendar date as that day on the person's own calendar; `null` when it is not one. */
function parseCalendarDate(isoDate: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate);
  if (!match) return null;
  const day = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isNaN(day.getTime()) ? null : day;
}

/** `2026-12-10` becomes `Thu 10 Dec`; anything that is not a date is returned untouched. */
export function describeDay(isoDate: string): string {
  const day = parseCalendarDate(isoDate);
  return day ? `${WEEKDAYS[day.getDay()]} ${day.getDate()} ${MONTHS[day.getMonth()]}` : isoDate;
}

/** `2027-09-02` becomes `2 Sep 2027`; anything that is not a date is returned untouched. */
export function describeDayWithYear(isoDate: string): string {
  const day = parseCalendarDate(isoDate);
  return day ? `${day.getDate()} ${MONTHS[day.getMonth()]} ${day.getFullYear()}` : isoDate;
}
