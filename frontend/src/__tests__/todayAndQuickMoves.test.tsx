import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ApiClientError, apiClient } from "../api/client";
import type {
  AuthUser,
  DailyWindow,
  ExerciseLog,
  ExerciseRecommendation,
  GuidanceToday,
  RecommendationsResponse,
  ScienceBreakdown,
  WeeklySummary,
} from "../api/types";
import App, { ROUTER_FUTURE_FLAGS } from "../App";
import { ACTIVE_TIMER_STORAGE_KEY, type GuidedSessionSpec } from "../components/GuidedTimerModal";
import { ScienceDrawer } from "../components/ScienceDrawer";
import { WeeklyHabitRing } from "../components/WeeklyHabitRing";
import QuickMovesPage from "../pages/QuickMovesPage";
import TodayPage from "../pages/TodayPage";

const RAW_TERMS = /PITSS|FITT|MET-min|\bMETs?\b|EWMA/;
const PILLAR_LABELS = ["Goal & Move Variety", "Effort Level", "Right Timing", "Walking Pace", "Habit Consistency"];

/** Thursday 10 December 2026, 13:40 on the person's own clock. */
const NOW = new Date(2026, 11, 10, 13, 40, 0);

const BREAKFAST: DailyWindow = {
  id: "post_breakfast",
  timing_tag: "post_breakfast",
  window_label: "After Breakfast",
  scheduled_time: "08:45",
  featured: false,
  exercise_slug: "walk_steady",
  exercise_name: "Steady Walk",
  duration_min: 10,
  target_speed_kmh: 4.5,
  estimated_kcal: 38.5,
  talk_test_cue: "Comfortable pace, steady breathing",
  why_it_helps: "Smooths your morning energy with an easy, steady rhythm.",
  status: "done",
};

const LUNCH: DailyWindow = {
  id: "post_lunch",
  timing_tag: "post_lunch",
  window_label: "After Lunch",
  scheduled_time: "13:45",
  featured: true,
  exercise_slug: "walk_brisk",
  exercise_name: "Brisk Walk",
  duration_min: 10,
  target_speed_kmh: 5.4,
  estimated_kcal: 50.2,
  talk_test_cue: "Can speak sentences, can't sing",
  why_it_helps: "Blunts the afternoon slump and makes the most of your post-meal sweet spot.",
  status: "next_up",
};

const DESK: DailyWindow = {
  id: "desk_break",
  timing_tag: "desk_break",
  window_label: "Afternoon Desk Break",
  scheduled_time: "16:30",
  featured: false,
  exercise_slug: "stair_snack",
  exercise_name: "Stair Climb Snack",
  duration_min: 3,
  target_speed_kmh: null,
  estimated_kcal: 28,
  talk_test_cue: "Warm legs, light puff",
  why_it_helps: "Breaks up sitting stiffness in the least time possible.",
  status: "upcoming",
};

const DINNER: DailyWindow = {
  id: "post_dinner",
  timing_tag: "post_dinner",
  window_label: "After Dinner",
  scheduled_time: "20:15",
  featured: false,
  exercise_slug: "walk_stroll",
  exercise_name: "Relaxed Evening Walk",
  duration_min: 12,
  target_speed_kmh: 4.2,
  estimated_kcal: 41.3,
  talk_test_cue: "Relaxed — easy full conversation",
  why_it_helps: "Aids digestion and winds your evening down.",
  status: "upcoming",
};

const WEEKLY: WeeklySummary = {
  weekly_goal_pct: 74,
  active_days_last_7: 5,
  current_streak_days: 3,
  sustainability_tier: "building",
  pillars: [
    { key: "purpose_match", plain_label: "Goal & Move Variety", score: 82, status_tag: "Great" },
    { key: "effort_quality", plain_label: "Effort Level", score: 68, status_tag: "Strong" },
    { key: "timing_precision", plain_label: "Right Timing", score: 45, status_tag: "Building" },
    { key: "pace_progression", plain_label: "Walking Pace", score: 30, status_tag: "Focus Next" },
    { key: "consistency", plain_label: "Habit Consistency", score: 71, status_tag: "Strong" },
  ],
  simplest_next_win: "Take one 10-min brisk walk (5.4 km/h) 15 min after lunch — adds ~50 kcal and lifts your weekly ring from 74% to 85%.",
};

const SCIENCE: ScienceBreakdown = {
  weekly_met_minutes: 212.5,
  who_target_met_minutes: 750,
  who_optimal_min: 500,
  who_optimal_max: 1000,
  pillars: [
    { key: "purpose_match", plain_label: "Goal & Move Variety", pitss_label: "Purpose", fitt_label: "Type", score: 82, status_tag: "Great" },
    { key: "effort_quality", plain_label: "Effort Level", pitss_label: "Intensity", fitt_label: "Intensity", score: 68, status_tag: "Strong" },
    { key: "timing_precision", plain_label: "Right Timing", pitss_label: "Timing", fitt_label: "Time", score: 45, status_tag: "Building" },
    { key: "pace_progression", plain_label: "Walking Pace", pitss_label: "Speed", fitt_label: "Intensity (Pace)", score: 30, status_tag: "Focus Next" },
    { key: "consistency", plain_label: "Habit Consistency", pitss_label: "Sustainability", fitt_label: "Frequency & Progression", score: 71, status_tag: "Strong" },
  ],
};

const GUIDANCE: GuidanceToday = {
  profile_summary: { display_name: "Aarav", age: 36, current_weight_kg: 70, target_weight_kg: 65, primary_goal: "weight_loss", age_target_brisk_kmh: 5.4 },
  daily_windows: [BREAKFAST, LUNCH, DESK, DINNER],
  pace_ladder: [],
  weekly_summary: WEEKLY,
  science_breakdown: SCIENCE,
};

const LUNCH_DONE: GuidanceToday = {
  ...GUIDANCE,
  daily_windows: [BREAKFAST, { ...LUNCH, status: "done" }, { ...DESK, status: "next_up" }, DINNER],
  weekly_summary: { ...WEEKLY, weekly_goal_pct: 85 },
};

const LUNCH_LOG: ExerciseLog = {
  id: "log-lunch",
  exercise_slug: "walk_brisk",
  exercise_name: "Brisk Walk",
  category: "walk",
  duration_min: 10,
  speed_kmh: 5.4,
  incline_pct: 0,
  computed_met: 4.3,
  met_minutes: 43,
  estimated_kcal: 50.2,
  timing_tag: "post_lunch",
  purpose_tag: "weight_loss",
  started_at: "2026-12-10T08:00:00Z",
  ended_at: "2026-12-10T08:10:00Z",
  source: "manual_web",
  cadence_spm: 116,
  external_event_id: "web-quick-1",
  created_at: "2026-12-10T08:10:00Z",
};

const STAIRS: ExerciseRecommendation = {
  slug: "stair_snack",
  name: "Stair Climb Snack",
  category: "micro_burst",
  duration_min: 3,
  target_speed_kmh: null,
  met: 8,
  estimated_kcal: 28,
  talk_test_cue: "Warm legs, light puff",
  why_this_works: "Breaks up sitting stiffness in the least time possible.",
  score: 91,
};

const BRISK: ExerciseRecommendation = {
  slug: "walk_brisk",
  name: "Brisk Walk",
  category: "walk",
  duration_min: 5,
  target_speed_kmh: 5.4,
  met: 4.3,
  estimated_kcal: 25.1,
  talk_test_cue: "Can speak sentences, can't sing",
  why_this_works: "A quick desk break loosens up sitting stiffness fast.",
  score: 84,
};

const SQUATS: ExerciseRecommendation = {
  slug: "air_squats",
  name: "Air Squat Micro-Set",
  category: "micro_burst",
  duration_min: 5,
  target_speed_kmh: null,
  met: 5,
  estimated_kcal: 29.2,
  talk_test_cue: "Steady controlled reps, thighs warm",
  why_this_works: "Wakes up your biggest muscles in just a few minutes.",
  score: 77,
};

const MARCH: ExerciseRecommendation = {
  slug: "standing_march",
  name: "Standing March",
  category: "micro_burst",
  duration_min: 2,
  target_speed_kmh: null,
  met: 3.5,
  estimated_kcal: 8.2,
  talk_test_cue: "Easy breathing, relaxed shoulders",
  why_this_works: "Gets you moving gently, right where you are.",
  score: 70,
};

const FIVE_MINUTE_PICKS: RecommendationsResponse = { recommendations: [STAIRS, BRISK, SQUATS] };

const EARLIER_LOG: ExerciseLog = {
  ...LUNCH_LOG,
  id: "log-earlier",
  exercise_slug: "stair_snack",
  exercise_name: "Stair Climb Snack",
  category: "micro_burst",
  duration_min: 3,
  speed_kmh: null,
  estimated_kcal: 28,
  timing_tag: "desk_break",
  started_at: new Date(2026, 11, 10, 9, 0).toISOString(),
  ended_at: new Date(2026, 11, 10, 9, 3).toISOString(),
};

const YESTERDAY_LOG: ExerciseLog = {
  ...LUNCH_LOG,
  id: "log-yesterday",
  started_at: new Date(2026, 11, 9, 18, 30).toISOString(),
  ended_at: new Date(2026, 11, 9, 18, 40).toISOString(),
};

function LocationProbe() {
  return <p data-testid="location">{useLocation().pathname}</p>;
}

function renderPage(path: "/today" | "/moves") {
  return render(
    <MemoryRouter initialEntries={[path]} future={ROUTER_FUTURE_FLAGS}>
      <Routes>
        <Route path="/today" element={<TodayPage />} />
        <Route path="/moves" element={<QuickMovesPage />} />
        <Route path="/onboarding" element={<p>Finish setting up</p>} />
      </Routes>
      <LocationProbe />
    </MemoryRouter>,
  );
}

const renderToday = () => renderPage("/today");
const renderMoves = () => renderPage("/moves");

function seedTimer(session: GuidedSessionSpec) {
  localStorage.setItem(
    ACTIVE_TIMER_STORAGE_KEY,
    JSON.stringify({ session, startedAtMs: NOW.getTime() - 60_000, pausedElapsedSec: 0, isPaused: false, externalEventId: "seeded-event" }),
  );
}

const SEEDED_SESSION: GuidedSessionSpec = {
  exercise_slug: "air_squats",
  exercise_name: "Air Squat Micro-Set",
  category: "micro_burst",
  duration_min: 5,
  speed_kmh: null,
  cadence_spm: null,
  estimated_kcal: 29.2,
  timing_tag: "desk_break",
  talk_test_cue: "Steady controlled reps, thighs warm",
};

async function findRegion(name: string | RegExp) {
  return screen.findByRole("region", { name });
}

function planItem(label: string): HTMLElement {
  const plan = screen.getByRole("region", { name: "Your Daily Movement Plan" });
  const heading = within(plan).getByRole("heading", { level: 3, name: new RegExp(`^${label}`) });
  const item = heading.closest("li");
  if (!item) throw new Error(`No timeline entry for ${label}`);
  return item;
}

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
  localStorage.clear();
  document.body.style.overflow = "";
});

describe("WeeklyHabitRing", () => {
  it("shows the weekly percentage, active days, streak, all five plain habit bars and the simplest next win", () => {
    render(<WeeklyHabitRing summary={WEEKLY} />);

    const ring = screen.getByRole("progressbar", { name: "Weekly goal progress" });
    expect(ring).toHaveAttribute("aria-valuenow", "74");
    expect(ring).toHaveAttribute("aria-valuemin", "0");
    expect(ring).toHaveAttribute("aria-valuemax", "100");
    expect(within(ring).getByText("74%")).toBeInTheDocument();
    expect(screen.getByText("5 of 7 days active")).toBeInTheDocument();
    expect(screen.getByText("3-day streak")).toBeInTheDocument();

    for (const pillar of WEEKLY.pillars) {
      const bar = screen.getByRole("progressbar", { name: pillar.plain_label });
      expect(bar).toHaveAttribute("aria-valuenow", String(pillar.score));
      expect(bar).toHaveAttribute("aria-valuetext", expect.stringContaining(pillar.status_tag));
    }
    expect(screen.getAllByText("Great")).toHaveLength(1);
    expect(screen.getAllByText("Strong")).toHaveLength(2);
    expect(screen.getAllByText("Building")).toHaveLength(1);
    expect(screen.getAllByText("Focus Next")).toHaveLength(1);

    expect(screen.getByRole("heading", { name: "Today's Simplest Next Win" })).toBeInTheDocument();
    expect(screen.getByText(WEEKLY.simplest_next_win)).toBeInTheDocument();
  });

  it("animates the ring and the bars to their real values and keeps clinical terms out of sight", () => {
    const { container } = render(<WeeklyHabitRing summary={WEEKLY} />);

    const progress = container.querySelector<SVGCircleElement>(".habit-ring-progress");
    const circumference = 2 * Math.PI * 52;
    expect(progress).not.toBeNull();
    expect(parseFloat(progress?.getAttribute("stroke-dashoffset") ?? "")).toBeCloseTo(circumference * (1 - 0.74), 1);
    expect(progress?.style.getPropertyValue("--ring-full")).not.toBe("");

    const fills = Array.from(container.querySelectorAll<HTMLElement>(".habit-bar-fill")).map((fill) => fill.style.width);
    expect(fills).toEqual(["82%", "68%", "45%", "30%", "71%"]);

    const copy = container.textContent ?? "";
    expect(copy).not.toMatch(RAW_TERMS);
    for (const label of PILLAR_LABELS) expect(copy).toContain(label);
  });

  it("handles a brand-new week: no streak yet, a single day, and a ring that never overflows", () => {
    render(<WeeklyHabitRing summary={{ ...WEEKLY, weekly_goal_pct: 140, active_days_last_7: 1, current_streak_days: 0 }} />);

    expect(screen.getByRole("progressbar", { name: "Weekly goal progress" })).toHaveAttribute("aria-valuenow", "100");
    expect(screen.getByText("1 of 7 days active")).toBeInTheDocument();
    expect(screen.getByText("Start a streak today")).toBeInTheDocument();
  });

  it("omits the habit list when the plan arrives without pillars", () => {
    render(<WeeklyHabitRing summary={{ ...WEEKLY, pillars: [] }} />);

    expect(screen.queryByText("Effort Level")).not.toBeInTheDocument();
    expect(screen.getByRole("progressbar", { name: "Weekly goal progress" })).toBeInTheDocument();
  });
});

describe("ScienceDrawer", () => {
  it("renders nothing, and none of the technical wording, while closed", () => {
    render(<ScienceDrawer open={false} onClose={vi.fn()} science={SCIENCE} />);

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(RAW_TERMS);
  });

  it("opens as a modal dialog with the weekly numbers, the WHO zone and the pillar bridge", () => {
    render(<ScienceDrawer open onClose={vi.fn()} science={SCIENCE} />);

    const dialog = screen.getByRole("dialog", { name: "How we calculate this" });
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(within(dialog).getByText("212.5 MET-min")).toBeInTheDocument();
    expect(within(dialog).getByText("750 MET-min")).toBeInTheDocument();
    expect(within(dialog).getByText(/500.1000 MET-min/)).toBeInTheDocument();

    const meter = within(dialog).getByRole("progressbar", { name: /MET-min this week/i });
    expect(meter).toHaveAttribute("aria-valuenow", "212.5");
    expect(meter).toHaveAttribute("aria-valuetext", expect.stringContaining("212.5"));

    const table = within(dialog).getByRole("table", { name: /habit/i });
    for (const header of ["What you see", "PITSS", "FITT-VP", "Score", "Status"]) {
      expect(within(table).getByRole("columnheader", { name: new RegExp(header) })).toBeInTheDocument();
    }
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(5);
    const first = within(rows[0]!).getAllByRole("cell").map((cell) => cell.textContent);
    expect(first).toEqual(["Purpose", "Type", "82/100", "Great"]);
    expect(within(rows[0]!).getByRole("rowheader")).toHaveTextContent("Goal & Move Variety");
    expect(within(rows[3]!).getAllByRole("cell").map((cell) => cell.textContent)).toEqual(["Speed", "Intensity (Pace)", "30/100", "Focus Next"]);
  });

  it("closes from the Close button, the backdrop and the Escape key, but not from clicks inside", async () => {
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(<ScienceDrawer open onClose={onClose} science={SCIENCE} />);
    const dialog = screen.getByRole("dialog");

    await user.click(within(dialog).getByRole("heading", { name: "How we calculate this" }));
    expect(onClose).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledTimes(1);

    await user.click(document.querySelector(".science-backdrop") as HTMLElement);
    expect(onClose).toHaveBeenCalledTimes(2);

    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  it("moves focus into the drawer, keeps Tab inside it and hands focus back when it closes", async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <>
        <button type="button">Opener</button>
        <ScienceDrawer open={false} onClose={vi.fn()} science={SCIENCE} />
      </>,
    );
    screen.getByRole("button", { name: "Opener" }).focus();

    rerender(
      <>
        <button type="button">Opener</button>
        <ScienceDrawer open onClose={vi.fn()} science={SCIENCE} />
      </>,
    );
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveFocus();
    expect(document.body.style.overflow).toBe("hidden");

    const close = within(dialog).getByRole("button", { name: "Close" });
    close.focus();
    await user.tab();
    expect(dialog.contains(document.activeElement)).toBe(true);
    await user.tab({ shift: true });
    expect(dialog.contains(document.activeElement)).toBe(true);

    rerender(
      <>
        <button type="button">Opener</button>
        <ScienceDrawer open={false} onClose={vi.fn()} science={SCIENCE} />
      </>,
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Opener" })).toHaveFocus();
    expect(document.body.style.overflow).toBe("");
  });
});

describe("TodayPage", () => {
  it("asks for today's plan with the person's own clock and shows a gentle placeholder while it loads", async () => {
    let resolveGuidance: (value: GuidanceToday) => void = () => undefined;
    const getGuidance = vi.spyOn(apiClient, "getGuidanceToday").mockReturnValue(new Promise((resolve) => (resolveGuidance = resolve)));

    renderToday();

    expect(screen.getByRole("status")).toHaveTextContent(/lining up your moves/i);
    expect(getGuidance).toHaveBeenCalledTimes(1);
    expect(getGuidance).toHaveBeenCalledWith("13:40");

    await act(async () => resolveGuidance(GUIDANCE));
    expect(await findRegion("Your best next move")).toBeInTheDocument();
    expect(screen.queryByText(/lining up your moves/i)).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "Your daily plan" })).toBeInTheDocument();
    expect(screen.getByText(/Good afternoon, Aarav/)).toBeInTheDocument();
  });

  it("spotlights the next-up move with its figure, plain-English targets and the two ways to log it", async () => {
    vi.spyOn(apiClient, "getGuidanceToday").mockResolvedValue(GUIDANCE);
    renderToday();

    const hero = await findRegion("Your best next move");
    expect(within(hero).getByRole("heading", { level: 2, name: "Brisk Walk" })).toBeInTheDocument();
    expect(within(hero).getByText(/After Lunch/)).toBeInTheDocument();
    expect(within(hero).getByText(/1:45 PM/)).toBeInTheDocument();
    expect(within(hero).getByText("5.4 km/h")).toBeInTheDocument();
    expect(within(hero).getByText("10 min")).toBeInTheDocument();
    expect(within(hero).getByText("about 50 kcal")).toBeInTheDocument();
    expect(within(hero).getByText("Can speak sentences, can't sing")).toBeInTheDocument();
    expect(within(hero).getByText(/Blunts the afternoon slump/)).toBeInTheDocument();
    expect(within(hero).getByText(/Your sweet spot/)).toBeInTheDocument();
    expect(within(hero).getByRole("img", { name: /walking at 5\.4 km\/h/i })).toBeInTheDocument();
    expect(within(hero).getByRole("button", { name: "Start Guided Move" })).toBeInTheDocument();
    expect(within(hero).getByRole("button", { name: "Quick Log" })).toBeInTheDocument();
  });

  it("shows a stair snack as a short burst without a walking speed", async () => {
    vi.spyOn(apiClient, "getGuidanceToday").mockResolvedValue({
      ...GUIDANCE,
      daily_windows: [{ ...BREAKFAST }, { ...LUNCH, status: "done" }, { ...DESK, status: "next_up" }, DINNER],
    });
    renderToday();

    const hero = await findRegion("Your best next move");
    expect(within(hero).getByRole("heading", { level: 2, name: "Stair Climb Snack" })).toBeInTheDocument();
    expect(within(hero).queryByText(/km\/h/)).not.toBeInTheDocument();
    expect(within(hero).getByText("3 min")).toBeInTheDocument();
    expect(within(hero).getByRole("img", { name: /stairs/i })).toBeInTheDocument();
  });

  it("lays out all four windows with a clear status and 1-tap actions on whatever is still to do", async () => {
    vi.spyOn(apiClient, "getGuidanceToday").mockResolvedValue(GUIDANCE);
    renderToday();
    await findRegion("Your best next move");

    const plan = screen.getByRole("region", { name: "Your Daily Movement Plan" });
    expect(within(plan).getAllByRole("listitem")).toHaveLength(4);

    const breakfast = planItem("After Breakfast");
    expect(within(breakfast).getByText("Done")).toBeInTheDocument();
    expect(within(breakfast).queryByRole("button")).not.toBeInTheDocument();
    expect(within(breakfast).getByText(/8:45 AM/)).toBeInTheDocument();

    const lunch = planItem("After Lunch");
    expect(within(lunch).getByText("Next up")).toBeInTheDocument();
    expect(within(lunch).getByText(/Brisk Walk/)).toBeInTheDocument();
    expect(within(lunch).getByText(/5\.4 km\/h/)).toBeInTheDocument();
    expect(within(lunch).getByText(/about 50 kcal/)).toBeInTheDocument();
    expect(within(lunch).getByText(/your sweet spot/i)).toBeInTheDocument();
    expect(within(lunch).getByRole("button", { name: "Start" })).toBeInTheDocument();
    expect(within(lunch).getByRole("button", { name: "Quick Log" })).toBeInTheDocument();

    const desk = planItem("Afternoon Desk Break");
    expect(within(desk).getByText("Later today")).toBeInTheDocument();
    expect(within(desk).getByText(/3 min/)).toBeInTheDocument();
    expect(within(desk).queryByText(/km\/h/)).not.toBeInTheDocument();
    expect(within(desk).getByRole("button", { name: "Start" })).toBeInTheDocument();
    expect(within(desk).getByRole("button", { name: "Quick Log" })).toBeInTheDocument();
    expect(within(desk).queryByText(/haven't logged/i)).not.toBeInTheDocument();

    const dinner = planItem("After Dinner");
    expect(within(dinner).getByText("Later today")).toBeInTheDocument();
    expect(within(dinner).getByText(/8:15 PM/)).toBeInTheDocument();
  });

  it("is kind about an earlier window that was never logged: still open, not 'later today'", async () => {
    vi.spyOn(apiClient, "getGuidanceToday").mockResolvedValue({
      ...GUIDANCE,
      daily_windows: [{ ...BREAKFAST, status: "upcoming" }, { ...LUNCH, status: "upcoming" }, { ...DESK, status: "next_up" }, DINNER],
    });
    renderToday();
    await findRegion("Your best next move");

    for (const label of ["After Breakfast", "After Lunch"]) {
      const item = planItem(label);
      expect(within(item).getByText("Still open")).toBeInTheDocument();
      expect(within(item).getByText(/haven't logged this one yet/i)).toBeInTheDocument();
      expect(within(item).getByRole("button", { name: "Quick Log" })).toBeInTheDocument();
    }
    expect(within(planItem("Afternoon Desk Break")).getByText("Next up")).toBeInTheDocument();
    expect(within(planItem("After Dinner")).getByText("Later today")).toBeInTheDocument();
  });

  it("celebrates when every window is done and offers a bonus move instead of a start button", async () => {
    vi.spyOn(apiClient, "getGuidanceToday").mockResolvedValue({
      ...GUIDANCE,
      daily_windows: GUIDANCE.daily_windows.map((window) => ({ ...window, status: "done" as const })),
    });
    renderToday();

    const hero = await findRegion(/all moves complete/i);
    expect(within(hero).getByRole("heading", { level: 2, name: "All 4 windows completed today!" })).toBeInTheDocument();
    expect(within(hero).queryByRole("button", { name: "Start Guided Move" })).not.toBeInTheDocument();
    expect(within(hero).getByRole("link", { name: /Quick Moves/ })).toHaveAttribute("href", "/moves");
    const plan = screen.getByRole("region", { name: "Your Daily Movement Plan" });
    expect(within(plan).getAllByText("Done")).toHaveLength(4);
    expect(within(plan).queryByRole("button")).not.toBeInTheDocument();
  });

  it("shows the weekly ring and the five habit bars beside the plan", async () => {
    vi.spyOn(apiClient, "getGuidanceToday").mockResolvedValue(GUIDANCE);
    renderToday();

    const weekly = await findRegion("Weekly Progress");
    expect(within(weekly).getByRole("progressbar", { name: "Weekly goal progress" })).toHaveAttribute("aria-valuenow", "74");
    expect(within(weekly).getByText("5 of 7 days active")).toBeInTheDocument();
    for (const label of PILLAR_LABELS) expect(within(weekly).getByRole("progressbar", { name: label })).toBeInTheDocument();
    expect(within(weekly).getByText(WEEKLY.simplest_next_win)).toBeInTheDocument();
  });

  it("keeps PITSS, FITT and MET-minutes out of sight until 'How we calculate this' is opened", async () => {
    vi.spyOn(apiClient, "getGuidanceToday").mockResolvedValue(GUIDANCE);
    const user = userEvent.setup();
    renderToday();
    await findRegion("Weekly Progress");

    expect(document.body.textContent).not.toMatch(RAW_TERMS);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    const opener = screen.getByRole("button", { name: "How we calculate this" });
    await user.click(opener);

    const dialog = await screen.findByRole("dialog", { name: "How we calculate this" });
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(within(dialog).getByText("212.5 MET-min")).toBeInTheDocument();
    expect(within(dialog).getByText("750 MET-min")).toBeInTheDocument();
    expect(within(dialog).getAllByText(/PITSS/).length).toBeGreaterThan(0);
    expect(within(dialog).getAllByText(/FITT/).length).toBeGreaterThan(0);
    expect(within(dialog).getByRole("cell", { name: "Frequency & Progression" })).toBeInTheDocument();

    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(document.body.textContent).not.toMatch(RAW_TERMS);
    expect(opener).toHaveFocus();
  });

  it("uses everyday wording throughout the page", async () => {
    vi.spyOn(apiClient, "getGuidanceToday").mockResolvedValue(GUIDANCE);
    renderToday();
    await findRegion("Weekly Progress");

    const labels = Array.from(document.body.querySelectorAll("[aria-label],[title],[placeholder]")).map(
      (element) => `${element.getAttribute("aria-label") ?? ""} ${element.getAttribute("title") ?? ""}`,
    );
    const copy = `${document.body.textContent ?? ""} ${labels.join(" ")}`;
    expect(copy).not.toMatch(/PITSS|FITT|EWMA|Framer|React|Vite|FastAPI|SQLAlchemy|\bMETs?\b/);
  });

  it("starts a guided move from the hero and refreshes the plan once the move is saved", async () => {
    const getGuidance = vi.spyOn(apiClient, "getGuidanceToday").mockResolvedValueOnce(GUIDANCE).mockResolvedValue(LUNCH_DONE);
    const logExercise = vi.spyOn(apiClient, "logExercise").mockResolvedValue(LUNCH_LOG);
    const user = userEvent.setup();
    renderToday();

    const hero = await findRegion("Your best next move");
    await user.click(within(hero).getByRole("button", { name: "Start Guided Move" }));

    const timer = await screen.findByRole("dialog", { name: "Brisk Walk" });
    expect(within(timer).getByRole("timer", { name: "Time remaining" })).toHaveTextContent("10:00");

    await user.click(within(timer).getByRole("button", { name: "Finish & Save Move" }));

    await waitFor(() => expect(logExercise).toHaveBeenCalledTimes(1));
    expect(logExercise).toHaveBeenCalledWith(expect.objectContaining({ exercise_slug: "walk_brisk", timing_tag: "post_lunch", speed_kmh: 5.4 }));
    await waitFor(() => expect(getGuidance).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(within(planItem("After Lunch")).getByText("Done")).toBeInTheDocument());
  });

  it("starts any other window from its own Start button", async () => {
    vi.spyOn(apiClient, "getGuidanceToday").mockResolvedValue(GUIDANCE);
    const user = userEvent.setup();
    renderToday();
    await findRegion("Your best next move");

    await user.click(within(planItem("After Dinner")).getByRole("button", { name: "Start" }));

    const timer = await screen.findByRole("dialog", { name: "Relaxed Evening Walk" });
    expect(within(timer).getByText("4.2 km/h")).toBeInTheDocument();
  });

  it("shows actual logged minutes and calories for a partially walked window and resumes only the remaining time", async () => {
    const partialLunch: DailyWindow = {
      ...LUNCH,
      logged_duration_min: 3.5,
      remaining_duration_min: 6.5,
      logged_kcal: 17.6,
      status: "next_up",
    };
    const doneBreakfast: DailyWindow = {
      ...BREAKFAST,
      logged_duration_min: 12.5,
      remaining_duration_min: 0,
      logged_kcal: 48.1,
      status: "done",
    };
    vi.spyOn(apiClient, "getGuidanceToday").mockResolvedValue({
      ...GUIDANCE,
      daily_windows: [doneBreakfast, partialLunch, DESK, DINNER],
    });
    const user = userEvent.setup();
    renderToday();

    const hero = await findRegion("Your best next move");
    expect(within(hero).getByText("6.5 min left")).toBeInTheDocument();
    expect(within(hero).getByText(/3\.5 of 10 min logged/i)).toBeInTheDocument();

    const lunchSlot = planItem("After Lunch");
    expect(within(lunchSlot).getByText("In progress")).toBeInTheDocument();
    expect(within(lunchSlot).getByText(/3\.5 of 10 min logged/i)).toBeInTheDocument();
    expect(within(lunchSlot).getByText(/17\.6 kcal burned/i)).toBeInTheDocument();

    const breakfastSlot = planItem("After Breakfast");
    expect(within(breakfastSlot).getByText(/12\.5 min logged/i)).toBeInTheDocument();
    expect(within(breakfastSlot).getByText(/48\.1 kcal burned/i)).toBeInTheDocument();

    // Starting the partially done walk runs the timer for the remaining 6.5 min (06:30), not 10:00.
    await user.click(within(hero).getByRole("button", { name: "Continue Move" }));
    const timer = await screen.findByRole("dialog", { name: "Brisk Walk" });
    expect(within(timer).getByRole("timer", { name: "Time remaining" })).toHaveTextContent("06:30");
  });

  it("logs the featured move in one tap, confirms it and refreshes the plan", async () => {
    const getGuidance = vi.spyOn(apiClient, "getGuidanceToday").mockResolvedValueOnce(GUIDANCE).mockResolvedValue(LUNCH_DONE);
    const logExercise = vi.spyOn(apiClient, "logExercise").mockResolvedValue(LUNCH_LOG);
    const user = userEvent.setup();
    renderToday();

    const hero = await findRegion("Your best next move");
    await user.click(within(hero).getByRole("button", { name: "Quick Log" }));

    await waitFor(() => expect(logExercise).toHaveBeenCalledTimes(1));
    expect(logExercise).toHaveBeenCalledWith({
      exercise_slug: "walk_brisk",
      exercise_name: "Brisk Walk",
      category: "walk",
      duration_min: 10,
      speed_kmh: 5.4,
      cadence_spm: null,
      timing_tag: "post_lunch",
      external_event_id: expect.stringMatching(/^web-quick-/),
    });
    expect(await screen.findByText(/Logged Brisk Walk/)).toBeInTheDocument();
    await waitFor(() => expect(getGuidance).toHaveBeenCalledTimes(2));

    expect(await within(planItem("After Lunch")).findByText("Done")).toBeInTheDocument();
    expect(within(await findRegion("Your best next move")).getByRole("heading", { level: 2, name: "Stair Climb Snack" })).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Weekly Progress" })).getByRole("progressbar", { name: "Weekly goal progress" })).toHaveAttribute("aria-valuenow", "85");
  });

  it("logs a timeline window with its own timing and ignores a second tap while the first is saving", async () => {
    vi.spyOn(apiClient, "getGuidanceToday").mockResolvedValue(GUIDANCE);
    let finish: (log: ExerciseLog) => void = () => undefined;
    const logExercise = vi.spyOn(apiClient, "logExercise").mockReturnValue(new Promise((resolve) => (finish = resolve)));
    renderToday();
    await findRegion("Your best next move");

    const quickLog = within(planItem("After Dinner")).getByRole("button", { name: "Quick Log" });
    fireEvent.click(quickLog);
    fireEvent.click(quickLog);

    await waitFor(() => expect(logExercise).toHaveBeenCalledTimes(1));
    expect(logExercise).toHaveBeenCalledWith(expect.objectContaining({ exercise_slug: "walk_stroll", timing_tag: "post_dinner", duration_min: 12, speed_kmh: 4.2 }));
    expect(quickLog).toBeDisabled();

    await act(async () => finish(LUNCH_LOG));
    await waitFor(() => expect(within(planItem("After Dinner")).getByRole("button", { name: "Quick Log" })).toBeEnabled());
  });

  it("says so kindly when a quick log cannot be saved and lets the person try again", async () => {
    vi.spyOn(apiClient, "getGuidanceToday").mockResolvedValue(GUIDANCE);
    const logExercise = vi
      .spyOn(apiClient, "logExercise")
      .mockRejectedValueOnce(new ApiClientError(0, "NETWORK_ERROR", "We couldn't reach WalkWise. Check your connection and try again."))
      .mockResolvedValue(LUNCH_LOG);
    const user = userEvent.setup();
    renderToday();

    const hero = await findRegion("Your best next move");
    await user.click(within(hero).getByRole("button", { name: "Quick Log" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("We couldn't reach WalkWise. Check your connection and try again.");

    await user.click(within(hero).getByRole("button", { name: "Quick Log" }));
    await waitFor(() => expect(logExercise).toHaveBeenCalledTimes(2));
    const sentIds = logExercise.mock.calls.map(([input]) => input.external_event_id);
    expect(sentIds[0]).toBe(sentIds[1]);
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
  });

  it("logs today's weight from the inline widget, prefilled with the current weight, and confirms it", async () => {
    const getGuidance = vi.spyOn(apiClient, "getGuidanceToday").mockResolvedValue(GUIDANCE);
    const logWeight = vi.spyOn(apiClient, "logWeight").mockResolvedValue({
      id: "w1",
      recorded_date: "2026-12-10",
      weight_kg: 69.4,
      trend_weight_kg: 69.8,
      note: null,
      source: "manual_web",
      created_at: "2026-12-10T08:10:00Z",
    });
    const user = userEvent.setup();
    renderToday();

    const widget = await screen.findByRole("form", { name: "Log Today's Weight" });
    const input = within(widget).getByLabelText("Weight (kg)");
    expect(input).toHaveValue(70);

    await user.clear(input);
    await user.type(input, "69.4");
    await user.click(within(widget).getByRole("button", { name: "Save Weight" }));

    await waitFor(() => expect(logWeight).toHaveBeenCalledTimes(1));
    expect(logWeight).toHaveBeenCalledWith({ recorded_date: "2026-12-10", weight_kg: 69.4 });
    expect(await within(widget).findByText(/Weight saved/)).toHaveTextContent("69.4 kg");
    await waitFor(() => expect(getGuidance).toHaveBeenCalledTimes(2));
    expect(input).toHaveValue(69.4);
  });

  it("asks for a sensible weight instead of sending one the server would refuse", async () => {
    vi.spyOn(apiClient, "getGuidanceToday").mockResolvedValue(GUIDANCE);
    const logWeight = vi.spyOn(apiClient, "logWeight");
    const user = userEvent.setup();
    renderToday();

    const widget = await screen.findByRole("form", { name: "Log Today's Weight" });
    const input = within(widget).getByLabelText("Weight (kg)");

    await user.clear(input);
    await user.click(within(widget).getByRole("button", { name: "Save Weight" }));
    expect(await within(widget).findByText("Enter your weight in kilograms.")).toBeInTheDocument();

    await user.type(input, "5");
    await user.click(within(widget).getByRole("button", { name: "Save Weight" }));
    expect(await within(widget).findByText("Weight should be between 25 and 300 kg.")).toBeInTheDocument();
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(logWeight).not.toHaveBeenCalled();
  });

  it("shows the server's friendly message when the weight cannot be saved", async () => {
    vi.spyOn(apiClient, "getGuidanceToday").mockResolvedValue(GUIDANCE);
    vi.spyOn(apiClient, "logWeight").mockRejectedValue(new ApiClientError(422, "VALIDATION_ERROR", "That weight doesn't look right."));
    const user = userEvent.setup();
    renderToday();

    const widget = await screen.findByRole("form", { name: "Log Today's Weight" });
    await user.click(within(widget).getByRole("button", { name: "Save Weight" }));

    expect(await within(widget).findByRole("alert")).toHaveTextContent("That weight doesn't look right.");
    expect(within(widget).getByRole("button", { name: "Save Weight" })).toBeEnabled();
  });

  it("sends a member who has not finished onboarding back to the setup", async () => {
    vi.spyOn(apiClient, "getGuidanceToday").mockRejectedValue(new ApiClientError(409, "PROFILE_REQUIRED", "Finish setting up your profile first."));
    renderToday();

    expect(await screen.findByText("Finish setting up")).toBeInTheDocument();
    expect(screen.getByTestId("location").textContent).toBe("/onboarding");
  });

  it("explains a failed load kindly and tries again on request", async () => {
    const getGuidance = vi
      .spyOn(apiClient, "getGuidanceToday")
      .mockRejectedValueOnce(new ApiClientError(0, "NETWORK_ERROR", "We couldn't reach WalkWise. Check your connection and try again."))
      .mockResolvedValue(GUIDANCE);
    const user = userEvent.setup();
    renderToday();

    expect(await screen.findByRole("alert")).toHaveTextContent("We couldn't reach WalkWise. Check your connection and try again.");
    await user.click(screen.getByRole("button", { name: "Try again" }));

    expect(await findRegion("Your best next move")).toBeInTheDocument();
    expect(getGuidance).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("keeps the plan on screen and offers a refresh when the plan cannot be refreshed after logging", async () => {
    vi.spyOn(apiClient, "getGuidanceToday")
      .mockResolvedValueOnce(GUIDANCE)
      .mockRejectedValueOnce(new ApiClientError(0, "NETWORK_ERROR", "We couldn't reach WalkWise. Check your connection and try again."))
      .mockResolvedValue(LUNCH_DONE);
    vi.spyOn(apiClient, "logExercise").mockResolvedValue(LUNCH_LOG);
    const user = userEvent.setup();
    renderToday();

    const hero = await findRegion("Your best next move");
    await user.click(within(hero).getByRole("button", { name: "Quick Log" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/couldn't refresh your plan/i);
    expect(screen.getByRole("region", { name: "Your Daily Movement Plan" })).toBeInTheDocument();

    await user.click(within(alert).getByRole("button", { name: "Refresh" }));
    expect(await within(planItem("After Lunch")).findByText("Done")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("brings back an unsaved timer from an earlier visit", async () => {
    seedTimer(SEEDED_SESSION);
    vi.spyOn(apiClient, "getGuidanceToday").mockResolvedValue(GUIDANCE);
    renderToday();

    const timer = await screen.findByRole("dialog", { name: "Air Squat Micro-Set" });
    expect(within(timer).getByRole("button", { name: "Finish & Save Move" })).toBeInTheDocument();
  });
});

describe("QuickMovesPage", () => {
  function mockMoves(options: { recommend?: RecommendationsResponse; logs?: ExerciseLog[] } = {}) {
    const recommend = vi.spyOn(apiClient, "recommendExercises").mockResolvedValue(options.recommend ?? FIVE_MINUTE_PICKS);
    const listLogs = vi.spyOn(apiClient, "listExerciseLogs").mockResolvedValue({ logs: options.logs ?? [EARLIER_LOG, YESTERDAY_LOG] });
    return { recommend, listLogs };
  }

  function pressedPill(group: HTMLElement): string | undefined {
    return within(group)
      .getAllByRole("button")
      .find((button) => button.getAttribute("aria-pressed") === "true")?.textContent ?? undefined;
  }

  it("starts on 5 minutes at a desk break and fetches three personalised picks straight away", async () => {
    const { recommend, listLogs } = mockMoves();
    renderMoves();

    expect(await screen.findByRole("heading", { level: 3, name: "Stair Climb Snack" })).toBeInTheDocument();
    expect(recommend).toHaveBeenCalledTimes(1);
    expect(recommend).toHaveBeenCalledWith({ available_minutes: 5, timing_tag: "desk_break", low_impact_only: false });
    expect(listLogs).toHaveBeenCalledWith(30);

    expect(screen.getByRole("heading", { level: 1, name: "Quick Moves" })).toBeInTheDocument();
    const minutes = screen.getByRole("group", { name: "How many minutes do you have right now?" });
    expect(within(minutes).getAllByRole("button").map((button) => button.textContent)).toEqual(["2m", "5m", "10m", "15m"]);
    expect(pressedPill(minutes)).toBe("5m");

    const timing = screen.getByRole("group", { name: "When is this?" });
    expect(within(timing).getAllByRole("button").map((button) => button.textContent)).toEqual(["After Meal", "Desk Break", "Fasted / Morning", "After Dinner"]);
    expect(pressedPill(timing)).toBe("Desk Break");

    expect(screen.getByRole("switch", { name: "Gentle on joints / low impact only" })).not.toBeChecked();
  });

  it("shows each pick with its figure, duration, speed, calories, talk test, reason and both actions", async () => {
    mockMoves();
    renderMoves();

    const picks = await screen.findByRole("list", { name: "Your top picks" });
    const cards = within(picks).getAllByRole("listitem");
    expect(cards).toHaveLength(3);

    const stairs = cards[0]!;
    expect(within(stairs).getByRole("heading", { level: 3, name: "Stair Climb Snack" })).toBeInTheDocument();
    expect(within(stairs).getByText("3 min")).toBeInTheDocument();
    expect(within(stairs).getByText("about 28 kcal")).toBeInTheDocument();
    expect(within(stairs).queryByText(/km\/h/)).not.toBeInTheDocument();
    expect(within(stairs).getByText("Warm legs, light puff")).toBeInTheDocument();
    expect(within(stairs).getByText("Breaks up sitting stiffness in the least time possible.")).toBeInTheDocument();
    expect(within(stairs).getByRole("img", { name: /stairs/i })).toBeInTheDocument();
    expect(within(stairs).getByRole("button", { name: "Start Timer" })).toBeInTheDocument();
    expect(within(stairs).getByRole("button", { name: "Quick Log" })).toBeInTheDocument();

    const brisk = cards[1]!;
    expect(within(brisk).getByText("5 min")).toBeInTheDocument();
    expect(within(brisk).getByText("5.4 km/h")).toBeInTheDocument();
    expect(within(brisk).getByRole("img", { name: /walking at 5\.4 km\/h/i })).toBeInTheDocument();
  });

  it("asks again whenever the minutes change", async () => {
    const { recommend } = mockMoves();
    const user = userEvent.setup();
    renderMoves();
    await screen.findByRole("heading", { level: 3, name: "Stair Climb Snack" });
    const minutes = screen.getByRole("group", { name: "How many minutes do you have right now?" });

    await user.click(within(minutes).getByRole("button", { name: "2m" }));
    await waitFor(() => expect(recommend).toHaveBeenLastCalledWith({ available_minutes: 2, timing_tag: "desk_break", low_impact_only: false }));
    expect(pressedPill(minutes)).toBe("2m");

    await user.click(within(minutes).getByRole("button", { name: "10m" }));
    await waitFor(() => expect(recommend).toHaveBeenLastCalledWith({ available_minutes: 10, timing_tag: "desk_break", low_impact_only: false }));

    await user.click(within(minutes).getByRole("button", { name: "15m" }));
    await waitFor(() => expect(recommend).toHaveBeenLastCalledWith({ available_minutes: 15, timing_tag: "desk_break", low_impact_only: false }));
    expect(recommend).toHaveBeenCalledTimes(4);
  });

  it("asks again for each timing choice and maps it to the right window", async () => {
    const { recommend } = mockMoves();
    const user = userEvent.setup();
    renderMoves();
    await screen.findByRole("heading", { level: 3, name: "Stair Climb Snack" });
    const timing = screen.getByRole("group", { name: "When is this?" });

    for (const [label, tag] of [
      ["After Meal", "post_lunch"],
      ["Fasted / Morning", "fasted"],
      ["After Dinner", "post_dinner"],
      ["Desk Break", "desk_break"],
    ] as const) {
      await user.click(within(timing).getByRole("button", { name: label }));
      await waitFor(() => expect(recommend).toHaveBeenLastCalledWith({ available_minutes: 5, timing_tag: tag, low_impact_only: false }));
      expect(pressedPill(timing)).toBe(label);
    }
  });

  it.each([
    [new Date(2026, 11, 10, 9, 30), "post_breakfast", "After Breakfast"],
    [new Date(2026, 11, 10, 13, 45), "post_lunch", "After Lunch"],
    [new Date(2026, 11, 10, 19, 0), "post_dinner", "After Dinner"],
  ] as const)("turns After Meal at %s into %s, says so, and logs picks with that timing", async (now, tag, label) => {
    vi.setSystemTime(now);
    const { recommend } = mockMoves();
    const logExercise = vi.spyOn(apiClient, "logExercise").mockResolvedValue({ ...LUNCH_LOG, id: "log-new" });
    const user = userEvent.setup();
    renderMoves();
    await screen.findByRole("heading", { level: 3, name: "Stair Climb Snack" });
    expect(screen.queryByText(/Tagged as/)).not.toBeInTheDocument();
    const timing = screen.getByRole("group", { name: "When is this?" });

    await user.click(within(timing).getByRole("button", { name: "After Meal" }));

    await waitFor(() => expect(recommend).toHaveBeenLastCalledWith({ available_minutes: 5, timing_tag: tag, low_impact_only: false }));
    expect(pressedPill(timing)).toBe("After Meal");
    expect(screen.getByText(`Tagged as ${label} for this time of day.`)).toBeInTheDocument();

    const brisk = (await screen.findByRole("heading", { level: 3, name: "Brisk Walk" })).closest("li") as HTMLElement;
    await user.click(within(brisk).getByRole("button", { name: "Quick Log" }));
    await waitFor(() => expect(logExercise).toHaveBeenCalledWith(expect.objectContaining({ exercise_slug: "walk_brisk", timing_tag: tag })));
  });

  it("asks again, keeping the other choices, when the low-impact switch is flipped", async () => {
    const { recommend } = mockMoves();
    const user = userEvent.setup();
    renderMoves();
    await screen.findByRole("heading", { level: 3, name: "Stair Climb Snack" });

    await user.click(screen.getByRole("group", { name: "How many minutes do you have right now?" }).querySelectorAll("button")[2] as HTMLElement);
    await waitFor(() => expect(recommend).toHaveBeenLastCalledWith({ available_minutes: 10, timing_tag: "desk_break", low_impact_only: false }));

    const lowImpact = screen.getByRole("switch", { name: "Gentle on joints / low impact only" });
    await user.click(lowImpact);

    await waitFor(() => expect(recommend).toHaveBeenLastCalledWith({ available_minutes: 10, timing_tag: "desk_break", low_impact_only: true }));
    expect(lowImpact).toBeChecked();

    await user.click(lowImpact);
    await waitFor(() => expect(recommend).toHaveBeenLastCalledWith({ available_minutes: 10, timing_tag: "desk_break", low_impact_only: false }));
  });

  it("never lets a slow, outdated answer replace the picks for the choices on screen", async () => {
    let releaseSlow: (value: RecommendationsResponse) => void = () => undefined;
    vi.spyOn(apiClient, "listExerciseLogs").mockResolvedValue({ logs: [] });
    vi.spyOn(apiClient, "recommendExercises").mockImplementation((input) => {
      if (input.available_minutes === 2) return new Promise((resolve) => (releaseSlow = resolve));
      if (input.available_minutes === 10) return Promise.resolve({ recommendations: [SQUATS] });
      return Promise.resolve(FIVE_MINUTE_PICKS);
    });
    const user = userEvent.setup();
    renderMoves();
    await screen.findByRole("heading", { level: 3, name: "Stair Climb Snack" });
    const minutes = screen.getByRole("group", { name: "How many minutes do you have right now?" });

    await user.click(within(minutes).getByRole("button", { name: "2m" }));
    expect(screen.getByRole("status", { name: /finding your moves/i })).toBeInTheDocument();
    await user.click(within(minutes).getByRole("button", { name: "10m" }));
    expect(await screen.findByRole("heading", { level: 3, name: "Air Squat Micro-Set" })).toBeInTheDocument();

    await act(async () => releaseSlow({ recommendations: [MARCH] }));

    expect(screen.getByRole("heading", { level: 3, name: "Air Squat Micro-Set" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { level: 3, name: "Standing March" })).not.toBeInTheDocument();
  });

  it("logs a pick in one tap with the chosen timing, then refreshes the recent activity", async () => {
    const { listLogs } = mockMoves();
    const logExercise = vi.spyOn(apiClient, "logExercise").mockResolvedValue({ ...LUNCH_LOG, id: "log-new" });
    const user = userEvent.setup();
    renderMoves();

    const brisk = (await screen.findByRole("heading", { level: 3, name: "Brisk Walk" })).closest("li") as HTMLElement;
    listLogs.mockResolvedValue({ logs: [{ ...LUNCH_LOG, id: "log-new", started_at: new Date(2026, 11, 10, 13, 41).toISOString() }, EARLIER_LOG, YESTERDAY_LOG] });
    await user.click(within(brisk).getByRole("button", { name: "Quick Log" }));

    await waitFor(() => expect(logExercise).toHaveBeenCalledTimes(1));
    expect(logExercise).toHaveBeenCalledWith({
      exercise_slug: "walk_brisk",
      exercise_name: "Brisk Walk",
      category: "walk",
      duration_min: 5,
      speed_kmh: 5.4,
      cadence_spm: null,
      timing_tag: "desk_break",
      external_event_id: expect.stringMatching(/^web-quick-/),
    });
    expect(await screen.findByText(/Logged Brisk Walk/)).toBeInTheDocument();
    await waitFor(() => expect(listLogs).toHaveBeenCalledTimes(2));

    const history = screen.getByRole("region", { name: "Recent activity" });
    await waitFor(() => expect(within(history).getAllByRole("listitem")).toHaveLength(3));
  });

  it("opens the guided timer from Start Timer and refreshes the activity once the move is saved", async () => {
    const { listLogs } = mockMoves();
    const logExercise = vi.spyOn(apiClient, "logExercise").mockResolvedValue(LUNCH_LOG);
    const user = userEvent.setup();
    renderMoves();

    const squats = (await screen.findByRole("heading", { level: 3, name: "Air Squat Micro-Set" })).closest("li") as HTMLElement;
    await user.click(within(squats).getByRole("button", { name: "Start Timer" }));

    const timer = await screen.findByRole("dialog", { name: "Air Squat Micro-Set" });
    expect(within(timer).getByRole("timer", { name: "Time remaining" })).toHaveTextContent("05:00");
    await user.click(within(timer).getByRole("button", { name: "Finish & Save Move" }));

    await waitFor(() => expect(logExercise).toHaveBeenCalledWith(expect.objectContaining({ exercise_slug: "air_squats", timing_tag: "desk_break" })));
    await waitFor(() => expect(listLogs).toHaveBeenCalledTimes(2));
  });

  it("lists recent activity newest first with friendly days and removes a move on request", async () => {
    mockMoves();
    const deleteLog = vi.spyOn(apiClient, "deleteExerciseLog").mockResolvedValue(undefined);
    const user = userEvent.setup();
    renderMoves();

    const history = await screen.findByRole("region", { name: "Recent activity" });
    const items = within(history).getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(within(items[0]!).getByText("Stair Climb Snack")).toBeInTheDocument();
    expect(within(items[0]!).getByText(/Today, 9:00 AM/)).toBeInTheDocument();
    expect(within(items[0]!).getByText(/3 min/)).toBeInTheDocument();
    expect(within(items[0]!).getByText(/28 kcal/)).toBeInTheDocument();
    expect(within(items[1]!).getByText("Brisk Walk")).toBeInTheDocument();
    expect(within(items[1]!).getByText(/Yesterday, 6:30 PM/)).toBeInTheDocument();

    await user.click(within(items[0]!).getByRole("button", { name: "Delete Stair Climb Snack" }));

    await waitFor(() => expect(deleteLog).toHaveBeenCalledWith("log-earlier"));
    await waitFor(() => expect(within(history).getAllByRole("listitem")).toHaveLength(1));
    expect(within(history).queryByText("Stair Climb Snack")).not.toBeInTheDocument();
    expect(await screen.findByText(/Removed Stair Climb Snack/)).toBeInTheDocument();
  });

  it("keeps a move in the history and explains when it cannot be removed", async () => {
    mockMoves();
    vi.spyOn(apiClient, "deleteExerciseLog").mockRejectedValue(new ApiClientError(404, "LOG_NOT_FOUND", "Exercise log not found."));
    const user = userEvent.setup();
    renderMoves();

    const history = await screen.findByRole("region", { name: "Recent activity" });
    await user.click(within(history).getByRole("button", { name: "Delete Stair Climb Snack" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Exercise log not found.");
    expect(within(history).getAllByRole("listitem")).toHaveLength(2);
  });

  it("invites the first move when there is no history yet", async () => {
    mockMoves({ logs: [] });
    renderMoves();

    const history = await screen.findByRole("region", { name: "Recent activity" });
    expect(await within(history).findByText(/Your first move will show up here/)).toBeInTheDocument();
  });

  it("suggests changing the choices when nothing fits", async () => {
    mockMoves({ recommend: { recommendations: [] } });
    renderMoves();

    expect(await screen.findByText(/Nothing fits those choices yet/)).toBeInTheDocument();
  });

  it("explains a failed lookup and tries again on request", async () => {
    const { recommend } = mockMoves();
    recommend.mockRejectedValueOnce(new ApiClientError(0, "NETWORK_ERROR", "We couldn't reach WalkWise. Check your connection and try again."));
    const user = userEvent.setup();
    renderMoves();

    expect(await screen.findByRole("alert")).toHaveTextContent("We couldn't reach WalkWise. Check your connection and try again.");
    await user.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("heading", { level: 3, name: "Stair Climb Snack" })).toBeInTheDocument();
    expect(recommend).toHaveBeenCalledTimes(2);
  });

  it("sends a member who has not finished onboarding back to the setup", async () => {
    mockMoves();
    vi.spyOn(apiClient, "recommendExercises").mockRejectedValue(new ApiClientError(409, "PROFILE_REQUIRED", "Finish setting up your profile first."));
    renderMoves();

    expect(await screen.findByText("Finish setting up")).toBeInTheDocument();
    expect(screen.getByTestId("location").textContent).toBe("/onboarding");
  });

  it("brings back an unsaved timer from an earlier visit", async () => {
    seedTimer(SEEDED_SESSION);
    mockMoves();
    renderMoves();

    const timer = await screen.findByRole("dialog", { name: "Air Squat Micro-Set" });
    expect(within(timer).getByRole("button", { name: "Finish & Save Move" })).toBeInTheDocument();
  });

  it("uses everyday wording throughout the page", async () => {
    mockMoves();
    renderMoves();
    await screen.findByRole("heading", { level: 3, name: "Stair Climb Snack" });

    const copy = document.body.textContent ?? "";
    expect(copy).not.toMatch(/PITSS|FITT|EWMA|Framer|React|Vite|FastAPI|SQLAlchemy|\bMETs?\b/);
  });
});

describe("routes", () => {
  const ONBOARDED: AuthUser = { id: "u1", email: "aarav@example.com", has_profile: true };

  function renderApp(path: string) {
    vi.spyOn(apiClient, "hasSession").mockReturnValue(true);
    vi.spyOn(apiClient, "me").mockResolvedValue(ONBOARDED);
    return render(
      <MemoryRouter initialEntries={[path]} future={ROUTER_FUTURE_FLAGS}>
        <App />
        <LocationProbe />
      </MemoryRouter>,
    );
  }

  it("serves the real Today dashboard at /today inside the navigation", async () => {
    const getGuidance = vi.spyOn(apiClient, "getGuidanceToday").mockResolvedValue(GUIDANCE);
    renderApp("/today");

    expect(await findRegion("Your best next move")).toBeInTheDocument();
    expect(getGuidance).toHaveBeenCalledWith("13:40");
    expect(screen.getByRole("navigation", { name: "Main navigation" })).toBeInTheDocument();
    expect(screen.getByTestId("location").textContent).toBe("/today");
  });

  it("serves the real Quick Moves page at /moves inside the navigation", async () => {
    const recommend = vi.spyOn(apiClient, "recommendExercises").mockResolvedValue(FIVE_MINUTE_PICKS);
    vi.spyOn(apiClient, "listExerciseLogs").mockResolvedValue({ logs: [] });
    renderApp("/moves");

    expect(await screen.findByRole("heading", { level: 3, name: "Stair Climb Snack" })).toBeInTheDocument();
    expect(recommend).toHaveBeenCalledWith({ available_minutes: 5, timing_tag: "desk_break", low_impact_only: false });
    expect(screen.getByRole("navigation", { name: "Main navigation" })).toBeInTheDocument();
  });
});
