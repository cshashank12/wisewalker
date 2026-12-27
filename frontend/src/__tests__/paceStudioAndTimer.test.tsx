import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ApiClientError, apiClient } from "../api/client";
import type { AuthUser, DailyWindow, ExerciseLog, GuidanceToday, PaceLadderItem, TimingTag } from "../api/types";
import App, { ROUTER_FUTURE_FLAGS } from "../App";
import { AnimatedWalker } from "../components/AnimatedWalker";
import { ACTIVE_TIMER_STORAGE_KEY, GuidedTimerModal, readActiveTimer, type GuidedSessionSpec } from "../components/GuidedTimerModal";
import { MicroMoveFigure } from "../components/MicroMoveFigure";
import { AuthProvider, useAuth } from "../context/AuthContext";
import { estimateCadenceSpm, walkingMet } from "../lib/movementMath";
import PaceStudioPage from "../pages/PaceStudioPage";
import glassCss from "../theme/glass.css?raw";

const FORBIDDEN_COPY = [/Framer/i, /FastAPI/i, /React/i, /Vite/i, /SQLAlchemy/i, /PITSS/i, /FITT/i, /EWMA/i, /Compendium/i, /ACSM/, /\bMETs?\b/];

const LADDER: PaceLadderItem[] = [
  { slug: "walk_stroll", name: "Stroll", category: "walk", speed_kmh: 3.5, cadence_spm: 86, default_min: 10, met: 2.7, kcal_per_10_min: 31.5, kcal_default_session: 31.5, minutes_per_100_kcal: 31.7, talk_test_cue: "Relaxed — easy full conversation", featured: false, best_time_tip: "Best after dinner or after breakfast" },
  { slug: "walk_steady", name: "Steady", category: "walk", speed_kmh: 4.5, cadence_spm: 102, default_min: 10, met: 3.3, kcal_per_10_min: 38.5, kcal_default_session: 38.5, minutes_per_100_kcal: 26.0, talk_test_cue: "Comfortable pace, steady breathing", featured: false, best_time_tip: "Best after breakfast or after dinner" },
  { slug: "walk_brisk", name: "Brisk", category: "walk", speed_kmh: 5.4, cadence_spm: 116, default_min: 10, met: 4.3, kcal_per_10_min: 50.2, kcal_default_session: 50.2, minutes_per_100_kcal: 19.9, talk_test_cue: "Can speak sentences, can't sing", featured: true, best_time_tip: "Best after lunch, after dinner or first thing in the morning" },
  { slug: "walk_power", name: "Power", category: "walk", speed_kmh: 6.4, cadence_spm: 132, default_min: 12, met: 5.0, kcal_per_10_min: 58.3, kcal_default_session: 70.0, minutes_per_100_kcal: 17.1, talk_test_cue: "Pumping arms, short phrases only", featured: false, best_time_tip: "Best first thing in the morning or after lunch" },
  { slug: "stair_snack", name: "3-Min Stairs", category: "micro_burst", speed_kmh: null, cadence_spm: null, default_min: 3, met: 8.0, kcal_per_10_min: 93.3, kcal_default_session: 28.0, minutes_per_100_kcal: 10.7, talk_test_cue: "Warm legs, light puff — 3 min max return", featured: false, best_time_tip: "Best during a desk break or first thing in the morning" },
  { slug: "air_squats", name: "5-Min Air Squats", category: "micro_burst", speed_kmh: null, cadence_spm: null, default_min: 5, met: 5.0, kcal_per_10_min: 58.3, kcal_default_session: 29.2, minutes_per_100_kcal: 17.1, talk_test_cue: "Steady controlled reps, thighs warm", featured: false, best_time_tip: "Best during a desk break or after lunch" },
];

const GUIDANCE: GuidanceToday = {
  profile_summary: { display_name: "Aarav", age: 36, current_weight_kg: 70, target_weight_kg: 65, primary_goal: "weight_loss", age_target_brisk_kmh: 5.4 },
  daily_windows: [],
  pace_ladder: LADDER,
  weekly_summary: { weekly_goal_pct: 40, active_days_last_7: 3, current_streak_days: 2, sustainability_tier: "building", pillars: [], simplest_next_win: "Take a ten-minute walk after lunch." },
  science_breakdown: { weekly_met_minutes: 120, who_target_met_minutes: 500, who_optimal_min: 500, who_optimal_max: 1000, pillars: [] },
};

const BRISK_SESSION: GuidedSessionSpec = {
  exercise_slug: "walk_brisk",
  exercise_name: "Brisk Walk",
  category: "walk",
  duration_min: 10,
  speed_kmh: 5.4,
  cadence_spm: 116,
  estimated_kcal: 50.2,
  timing_tag: "post_lunch",
  talk_test_cue: "Can speak sentences, can't sing",
};

const SAVED_LOG: ExerciseLog = {
  id: "log-1",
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
  started_at: "2026-12-10T09:00:00Z",
  ended_at: "2026-12-10T09:10:00Z",
  source: "manual_web",
  cadence_spm: 116,
  external_event_id: "web-timer-1",
  created_at: "2026-12-10T09:10:00Z",
};

const NOW = new Date("2026-12-10T09:30:00Z");

const POWER_SESSION: GuidedSessionSpec = { ...BRISK_SESSION, exercise_slug: "walk_power", exercise_name: "Power Walk", duration_min: 12, speed_kmh: 6.4, cadence_spm: 132, estimated_kcal: 70 };

function LocationProbe() {
  return <p data-testid="location">{useLocation().pathname}</p>;
}

function renderPace() {
  return render(
    <MemoryRouter initialEntries={["/pace"]} future={ROUTER_FUTURE_FLAGS}>
      <Routes>
        <Route path="/pace" element={<PaceStudioPage />} />
        <Route path="/onboarding" element={<p>Finish setting up</p>} />
      </Routes>
      <LocationProbe />
    </MemoryRouter>,
  );
}

function seedTimer(overrides: Record<string, unknown> = {}) {
  localStorage.setItem(
    ACTIVE_TIMER_STORAGE_KEY,
    JSON.stringify({
      session: BRISK_SESSION,
      startedAtMs: NOW.getTime() - 4 * 60 * 1000,
      pausedElapsedSec: 0,
      isPaused: false,
      externalEventId: "seeded-event-1",
      ...overrides,
    }),
  );
}

function storedTimer(): Record<string, unknown> | null {
  const raw = localStorage.getItem(ACTIVE_TIMER_STORAGE_KEY);
  return raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
}

/** Everything a person could read or hear: visible text plus accessible names. */
function readableCopy(root: ParentNode = document.body): string {
  const parts = [root instanceof Element ? (root.textContent ?? "") : (document.body.textContent ?? "")];
  root.querySelectorAll("[aria-label],[title],[placeholder]").forEach((element) => {
    parts.push(element.getAttribute("aria-label") ?? "", element.getAttribute("title") ?? "", element.getAttribute("placeholder") ?? "");
  });
  return parts.join(" | ");
}

function expectEveryday(copy: string) {
  for (const pattern of FORBIDDEN_COPY) expect(copy).not.toMatch(pattern);
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.useRealTimers();
  localStorage.clear();
  document.body.style.overflow = "";
});

describe("movement maths", () => {
  it("matches the engine's published walking anchors and step rhythm", () => {
    expect(walkingMet(3.5)).toBe(2.7);
    expect(walkingMet(5.4)).toBe(4.3);
    expect(walkingMet(5)).toBe(3.86);
    expect(walkingMet(6)).toBe(4.72);
    expect(walkingMet(6.4)).toBe(5);
    expect(walkingMet(3)).toBe(2.42);
    expect(estimateCadenceSpm(3)).toBe(78);
    expect(estimateCadenceSpm(5)).toBe(110);
    expect(estimateCadenceSpm(6.4)).toBe(132);
    expect(estimateCadenceSpm(1)).toBe(75);
    expect(estimateCadenceSpm(12)).toBe(155);
  });
});

describe("AnimatedWalker", () => {
  it("times one full stride from the step rhythm and the ground track from the speed", () => {
    const { container } = render(<AnimatedWalker speedKmh={5.4} cadenceSpm={120} />);
    const walker = container.querySelector("svg") as SVGElement;

    expect(walker.style.getPropertyValue("--stride-duration")).toBe("1s");
    expect(parseFloat(walker.style.getPropertyValue("--ground-duration"))).toBeCloseTo(4.05 / 5.4, 2);
    expect(screen.getByRole("img", { name: /walking at 5\.4 km\/h/i })).toBeInTheDocument();
  });

  it("derives the rhythm from the speed when none is given, so faster means a quicker stride", () => {
    const slow = render(<AnimatedWalker speedKmh={3.5} />);
    const slowStride = parseFloat((slow.container.querySelector("svg") as SVGElement).style.getPropertyValue("--stride-duration"));
    slow.unmount();
    const fast = render(<AnimatedWalker speedKmh={6.4} />);
    const fastStride = parseFloat((fast.container.querySelector("svg") as SVGElement).style.getPropertyValue("--stride-duration"));

    expect(slowStride).toBeCloseTo(60 / (86 / 2), 2);
    expect(fastStride).toBeCloseTo(60 / (132 / 2), 2);
    expect(fastStride).toBeLessThan(slowStride);
  });

  it("freezes every loop while paused and honours a custom label and size", () => {
    const { container, rerender } = render(<AnimatedWalker speedKmh={4.5} paused size={180} label="Your walking pace" />);
    const walker = container.querySelector("svg") as SVGElement;

    expect(walker).toHaveAttribute("data-paused", "true");
    expect(walker.style.animationPlayState).toBe("paused");
    expect(walker.getAttribute("width")).toBe("180");
    expect(screen.getByRole("img", { name: "Your walking pace" })).toBe(walker);

    rerender(<AnimatedWalker speedKmh={4.5} size={180} />);
    expect(walker).toHaveAttribute("data-paused", "false");
    expect(walker.style.animationPlayState).toBe("running");
  });
});

describe("MicroMoveFigure", () => {
  it("hands every walking move to the walker, with the cadence it was given", () => {
    const { container } = render(<MicroMoveFigure exerciseSlug="walk_power" speedKmh={6.4} cadenceSpm={132} />);
    const figure = container.querySelector("svg") as SVGElement;

    expect(figure).toHaveAttribute("data-move", "walk");
    expect(figure.style.getPropertyValue("--stride-duration")).toBe("0.909s");
  });

  it.each([
    ["stair_snack", /stairs/i],
    ["air_squats", /squat/i],
    ["soleus_calf", /calf/i],
    ["standing_march", /march/i],
    ["desk_mobility", /stretch/i],
    ["custom", /breath/i],
  ])("draws its own animated figure for %s", (slug, label) => {
    const { container } = render(<MicroMoveFigure exerciseSlug={slug} />);

    expect(container.querySelector("svg")).toHaveAttribute("data-move", slug);
    expect(screen.getByRole("img", { name: label })).toBeInTheDocument();
  });

  it("treats a custom walk with a speed as a walk and pauses on request", () => {
    const { container } = render(<MicroMoveFigure exerciseSlug="custom" speedKmh={5} paused />);
    const figure = container.querySelector("svg") as SVGElement;

    expect(figure).toHaveAttribute("data-move", "walk");
    expect(figure).toHaveAttribute("data-paused", "true");
  });

  it("pauses the non-walking figures too", () => {
    const { container } = render(<MicroMoveFigure exerciseSlug="air_squats" paused />);

    expect(container.querySelector("svg")).toHaveAttribute("data-paused", "true");
  });
});

describe("motion preferences", () => {
  it("stops the movement figures' loops for visitors who prefer reduced motion", () => {
    const reduced = /@media \(prefers-reduced-motion: reduce\) \{([\s\S]*)\}\s*$/.exec(glassCss);

    expect(reduced).not.toBeNull();
    expect(reduced?.[1]).toMatch(/\.fig-root[\s\S]*animation:\s*none/);
    expect(reduced?.[1]).toMatch(/\.timer-ring-progress[\s\S]*transition:\s*none/);
  });
});

describe("PaceStudioPage", () => {
  it("shows a gentle placeholder while the paces load, then the personalised pace ladder", async () => {
    let resolveGuidance: (value: GuidanceToday) => void = () => undefined;
    vi.spyOn(apiClient, "getGuidanceToday").mockReturnValue(new Promise((resolve) => (resolveGuidance = resolve)));

    renderPace();
    expect(screen.getByRole("status")).toHaveTextContent(/getting your paces ready/i);

    await act(async () => resolveGuidance(GUIDANCE));

    const picker = await screen.findByRole("group", { name: /choose your pace/i });
    for (const name of ["Gentle Stroll", "Steady Walk", "Brisk Walk", "Power Walk", "Stair Climb Snack", "Air Squat Micro-Set"]) {
      expect(within(picker).getByRole("button", { name: new RegExp(name) })).toBeInTheDocument();
    }
    expect(within(picker).getByRole("button", { name: /Brisk Walk/ })).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("starts on the sweet-spot brisk pace with numbers calibrated to the person's weight", async () => {
    vi.spyOn(apiClient, "getGuidanceToday").mockResolvedValue(GUIDANCE);
    renderPace();

    const glance = await screen.findByRole("region", { name: /your pace at a glance/i });
    expect(within(glance).getByText("5.4 km/h")).toBeInTheDocument();
    expect(within(glance).getByText("116 steps/min")).toBeInTheDocument();
    expect(within(glance).getByText("50.2 kcal")).toBeInTheDocument();
    expect(within(glance).getByText("19.9 min")).toBeInTheDocument();
    expect(within(glance).getByText("Can speak sentences, can't sing")).toBeInTheDocument();
  });

  it("updates the speed, step rhythm, talk test and calories live when Power Walk is picked", async () => {
    vi.spyOn(apiClient, "getGuidanceToday").mockResolvedValue(GUIDANCE);
    renderPace();
    const glance = await screen.findByRole("region", { name: /your pace at a glance/i });

    await userEvent.click(screen.getByRole("button", { name: /Power Walk/ }));

    expect(screen.getByRole("button", { name: /Power Walk/ })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: /Brisk Walk/ })).toHaveAttribute("aria-pressed", "false");
    expect(within(glance).getByText("6.4 km/h")).toBeInTheDocument();
    expect(within(glance).getByText("132 steps/min")).toBeInTheDocument();
    expect(within(glance).getByText("Pumping arms, short phrases only")).toBeInTheDocument();
    expect(within(glance).getByText("58.3 kcal")).toBeInTheDocument();
    expect(within(glance).getByText("17.1 min")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: /walking at 6\.4 km\/h/i })).toBeInTheDocument();
  });

  it("lets a custom speed slider (3.0 to 7.0, in 0.1 steps) drive the walker, rhythm and calories", async () => {
    vi.spyOn(apiClient, "getGuidanceToday").mockResolvedValue(GUIDANCE);
    renderPace();
    const glance = await screen.findByRole("region", { name: /your pace at a glance/i });

    const slider = screen.getByRole("slider", { name: /your own walking speed/i });
    expect(slider).toHaveAttribute("min", "3");
    expect(slider).toHaveAttribute("max", "7");
    expect(slider).toHaveAttribute("step", "0.1");

    fireEvent.change(slider, { target: { value: "5" } });

    expect(within(glance).getByText("5.0 km/h")).toBeInTheDocument();
    expect(within(glance).getByText("110 steps/min")).toBeInTheDocument();
    expect(within(glance).getByText("45.0 kcal")).toBeInTheDocument();
    expect(within(glance).getByText("22.2 min")).toBeInTheDocument();
    expect(within(glance).getByText("Can speak sentences, can't sing")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: /walking at 5\.0 km\/h/i })).toBeInTheDocument();
    expect(within(screen.getByRole("group", { name: /choose your pace/i })).queryAllByRole("button", { pressed: true })).toHaveLength(0);
    expect(screen.getByText("Your own pace")).toBeInTheDocument();

    fireEvent.change(slider, { target: { value: "3.2" } });
    expect(within(glance).getByText("3.2 km/h")).toBeInTheDocument();
    expect(within(glance).getByText("81 steps/min")).toBeInTheDocument();
    expect(within(glance).getByText("Relaxed — easy full conversation")).toBeInTheDocument();
  });

  it("keeps the slider in step with the chosen pace", async () => {
    vi.spyOn(apiClient, "getGuidanceToday").mockResolvedValue(GUIDANCE);
    renderPace();
    await screen.findByRole("group", { name: /choose your pace/i });

    await userEvent.click(screen.getByRole("button", { name: /Gentle Stroll/ }));

    expect(screen.getByRole("slider", { name: /your own walking speed/i })).toHaveValue("3.5");
  });

  it("shows a stair burst as a short move rather than a speed", async () => {
    vi.spyOn(apiClient, "getGuidanceToday").mockResolvedValue(GUIDANCE);
    renderPace();
    const glance = await screen.findByRole("region", { name: /your pace at a glance/i });

    await userEvent.click(screen.getByRole("button", { name: /Stair Climb Snack/ }));

    expect(within(glance).getByText("3-minute burst")).toBeInTheDocument();
    expect(within(glance).getByText("93.3 kcal")).toBeInTheDocument();
    expect(within(glance).getByText("10.7 min")).toBeInTheDocument();
    expect(within(glance).queryByText(/km\/h/)).not.toBeInTheDocument();
    expect(screen.getByRole("img", { name: /stairs/i })).toBeInTheDocument();
  });

  it("compares the calorie return of every pace in the same time", async () => {
    vi.spyOn(apiClient, "getGuidanceToday").mockResolvedValue(GUIDANCE);
    renderPace();

    const compare = await screen.findByRole("region", { name: /same time, bigger return/i });
    expect(within(compare).getByText("31.5 kcal")).toBeInTheDocument();
    expect(within(compare).getByText("93.3 kcal")).toBeInTheDocument();
    expect(within(compare).getByText(/1\.6× a gentle stroll/i)).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: /Stair Climb Snack/ }));
    expect(within(compare).getByText(/3\.0× a gentle stroll/i)).toBeInTheDocument();
  });

  it("starts the guided timer for the chosen pace with one tap", async () => {
    // Late morning sits between the after-breakfast and after-lunch windows: an "any time" move.
    vi.useFakeTimers({ now: new Date(2026, 11, 10, 11, 30), toFake: ["Date"] });
    vi.spyOn(apiClient, "getGuidanceToday").mockResolvedValue(GUIDANCE);
    renderPace();
    await screen.findByRole("group", { name: /choose your pace/i });

    await userEvent.click(screen.getByRole("button", { name: /Power Walk/ }));
    await userEvent.click(screen.getByRole("button", { name: "Start This Move" }));

    const dialog = await screen.findByRole("dialog", { name: /Power Walk/ });
    expect(within(dialog).getByRole("timer")).toHaveTextContent("12:00");
    expect(storedTimer()).toMatchObject({
      session: { exercise_slug: "walk_power", duration_min: 12, speed_kmh: 6.4, cadence_spm: 132, estimated_kcal: 70, timing_tag: "other" },
      isPaused: false,
      pausedElapsedSec: 0,
    });
  });

  it("tags a walk started near lunch as the after-lunch walk, so it ticks off that window on Today", async () => {
    vi.useFakeTimers({ now: new Date(2026, 11, 10, 13, 50), toFake: ["Date"] });
    vi.spyOn(apiClient, "getGuidanceToday").mockResolvedValue(GUIDANCE);
    renderPace();

    const when = await screen.findByRole("group", { name: "When is this move?" });
    expect(within(when).getAllByRole("button").map((button) => button.textContent)).toEqual([
      "After Breakfast",
      "After Lunch",
      "Desk Break",
      "After Dinner",
      "Fasted / Morning",
      "Any Time",
    ]);
    expect(within(when).getByRole("button", { name: "After Lunch" })).toHaveAttribute("aria-pressed", "true");

    await userEvent.click(screen.getByRole("button", { name: "Start This Move" }));

    await screen.findByRole("dialog", { name: /Brisk Walk/ });
    expect(storedTimer()).toMatchObject({ session: { exercise_slug: "walk_brisk", timing_tag: "post_lunch" } });
  });

  it("follows the person's own plan times and lets them change the timing right beside Start", async () => {
    vi.useFakeTimers({ now: new Date(2026, 11, 10, 12, 20), toFake: ["Date"] });
    const window = (timing_tag: TimingTag, scheduled_time: string): DailyWindow => ({
      id: timing_tag,
      timing_tag,
      window_label: timing_tag,
      scheduled_time,
      featured: false,
      exercise_slug: "walk_steady",
      exercise_name: "Steady Walk",
      duration_min: 10,
      target_speed_kmh: 4.5,
      estimated_kcal: 38.5,
      talk_test_cue: "Comfortable pace, steady breathing",
      why_it_helps: "Smooths your energy.",
      status: "upcoming",
    });
    const earlyLunch: GuidanceToday = {
      ...GUIDANCE,
      daily_windows: [window("post_breakfast", "07:15"), window("post_lunch", "12:00"), window("desk_break", "14:45"), window("post_dinner", "19:15")],
    };
    vi.spyOn(apiClient, "getGuidanceToday").mockResolvedValue(earlyLunch);
    renderPace();

    const when = await screen.findByRole("group", { name: "When is this move?" });
    expect(within(when).getByRole("button", { name: "After Lunch" })).toHaveAttribute("aria-pressed", "true");

    await userEvent.click(within(when).getByRole("button", { name: "Desk Break" }));
    expect(within(when).getByRole("button", { name: "Desk Break" })).toHaveAttribute("aria-pressed", "true");
    expect(within(when).getByRole("button", { name: "After Lunch" })).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(screen.getByRole("button", { name: "Start This Move" }));

    await screen.findByRole("dialog", { name: /Brisk Walk/ });
    expect(storedTimer()).toMatchObject({ session: { timing_tag: "desk_break" } });
  });

  it("starts a custom-speed walk as its own move at the chosen speed", async () => {
    vi.spyOn(apiClient, "getGuidanceToday").mockResolvedValue(GUIDANCE);
    renderPace();
    await screen.findByRole("group", { name: /choose your pace/i });

    fireEvent.change(screen.getByRole("slider", { name: /your own walking speed/i }), { target: { value: "5" } });
    await userEvent.click(screen.getByRole("button", { name: "Start This Move" }));

    await screen.findByRole("dialog");
    expect(storedTimer()).toMatchObject({
      session: { exercise_slug: "custom", exercise_name: "Custom Pace Walk", category: "walk", duration_min: 10, speed_kmh: 5, cadence_spm: 110, estimated_kcal: 45 },
    });
  });

  it("reopens a move that was still running when the page was reloaded", async () => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    seedTimer();
    vi.spyOn(apiClient, "getGuidanceToday").mockResolvedValue(GUIDANCE);

    renderPace();

    const dialog = await screen.findByRole("dialog", { name: /Brisk Walk/ });
    expect(within(dialog).getByRole("timer")).toHaveTextContent("06:00");
  });

  it("keeps a long-finished unsaved move open for saving or discarding when the page is reopened", async () => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    seedTimer({ startedAtMs: NOW.getTime() - 13 * 60 * 60 * 1000 });
    vi.spyOn(apiClient, "getGuidanceToday").mockResolvedValue(GUIDANCE);

    renderPace();

    const dialog = await screen.findByRole("dialog", { name: /Brisk Walk/ });
    expect(within(dialog).getByRole("timer")).toHaveTextContent("00:00");
    expect(within(dialog).getByRole("button", { name: "Finish & Save Move" })).toBeEnabled();
    expect(storedTimer()).toMatchObject({ externalEventId: "seeded-event-1" });
  });

  it("shows the unsaved move, not a new one, when Start is tapped while another is waiting", async () => {
    vi.spyOn(apiClient, "getGuidanceToday").mockResolvedValue(GUIDANCE);
    renderPace();
    await screen.findByRole("group", { name: /choose your pace/i });
    seedTimer({ session: POWER_SESSION, startedAtMs: Date.now() - 2 * 60 * 1000 });

    await userEvent.click(screen.getByRole("button", { name: "Start This Move" }));

    const dialog = await screen.findByRole("dialog", { name: /Power Walk/ });
    expect(within(dialog).getByRole("status")).toHaveTextContent("You have an unsaved move — finish or discard it first.");
    expect(storedTimer()).toMatchObject({ session: { exercise_slug: "walk_power" }, externalEventId: "seeded-event-1" });
  });

  it("sends people who have not finished setting up to onboarding", async () => {
    vi.spyOn(apiClient, "getGuidanceToday").mockRejectedValue(new ApiClientError(409, "PROFILE_REQUIRED", "Complete your profile to personalize your plan."));

    renderPace();

    await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent("/onboarding"));
    expect(screen.getByText("Finish setting up")).toBeInTheDocument();
  });

  it("explains a failed load kindly and lets people try again", async () => {
    const guidance = vi
      .spyOn(apiClient, "getGuidanceToday")
      .mockRejectedValueOnce(new ApiClientError(0, "NETWORK_ERROR", "We couldn't reach WalkWise. Check your connection and try again."))
      .mockResolvedValueOnce(GUIDANCE);

    renderPace();

    expect(await screen.findByRole("alert")).toHaveTextContent("We couldn't reach WalkWise. Check your connection and try again.");
    await userEvent.click(screen.getByRole("button", { name: /try again/i }));

    expect(await screen.findByRole("group", { name: /choose your pace/i })).toBeInTheDocument();
    expect(guidance).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("is wired to /pace inside the signed-in app", async () => {
    const user: AuthUser = { id: "u1", email: "aarav@example.com", has_profile: true };
    vi.spyOn(apiClient, "hasSession").mockReturnValue(true);
    vi.spyOn(apiClient, "me").mockResolvedValue(user);
    vi.spyOn(apiClient, "getGuidanceToday").mockResolvedValue(GUIDANCE);

    render(
      <MemoryRouter initialEntries={["/pace"]} future={ROUTER_FUTURE_FLAGS}>
        <App />
      </MemoryRouter>,
    );

    expect(await screen.findByRole("group", { name: /choose your pace/i })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/pace/i);
  });

  it("keeps the page and its timer in everyday, encouraging words", async () => {
    vi.spyOn(apiClient, "getGuidanceToday").mockResolvedValue(GUIDANCE);
    renderPace();
    await screen.findByRole("group", { name: /choose your pace/i });
    expectEveryday(readableCopy());

    for (const pill of screen.getAllByRole("button", { pressed: false })) {
      await userEvent.click(pill);
      expectEveryday(readableCopy());
    }
    await userEvent.click(screen.getByRole("button", { name: "Start This Move" }));
    await screen.findByRole("dialog");
    expectEveryday(readableCopy());
  });
});

describe("unsaved moves on a shared device", () => {
  const USER_A: AuthUser = { id: "user-a", email: "a@example.com", has_profile: true };
  const USER_B: AuthUser = { id: "user-b", email: "b@example.com", has_profile: true };

  function renderAppAs(user: AuthUser) {
    vi.spyOn(apiClient, "hasSession").mockReturnValue(true);
    vi.spyOn(apiClient, "me").mockResolvedValue(user);
    vi.spyOn(apiClient, "getGuidanceToday").mockResolvedValue(GUIDANCE);
    render(
      <MemoryRouter initialEntries={["/pace"]} future={ROUTER_FUTURE_FLAGS}>
        <App />
      </MemoryRouter>,
    );
  }

  it("never shows the next person someone else's unsaved move, and leaves it in place for its owner", async () => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    seedTimer({ userId: "user-a" });

    renderAppAs(USER_B);

    expect(await screen.findByRole("group", { name: /choose your pace/i })).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(storedTimer()).toMatchObject({ userId: "user-a", externalEventId: "seeded-event-1" });
    expect(readActiveTimer("user-b")).toBeNull();
    expect(readActiveTimer("user-a")).toMatchObject({ userId: "user-a", externalEventId: "seeded-event-1" });
  });

  it("brings back the signed-in person's own unsaved move", async () => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    seedTimer({ userId: "user-b" });

    renderAppAs(USER_B);

    const dialog = await screen.findByRole("dialog", { name: /Brisk Walk/ });
    expect(within(dialog).getByRole("timer")).toHaveTextContent("06:00");
  });

  it("starts the person's own move, stamped with their id, instead of handing them someone else's", () => {
    seedTimer({ session: POWER_SESSION, userId: "user-a" });

    render(<GuidedTimerModal userId="user-b" session={BRISK_SESSION} onClose={vi.fn()} />);

    const dialog = screen.getByRole("dialog", { name: "Brisk Walk" });
    expect(within(dialog).queryByText(/unsaved move/)).not.toBeInTheDocument();
    expect(storedTimer()).toMatchObject({ userId: "user-b", session: { exercise_slug: "walk_brisk" } });
  });

  it("claims a move saved before moves carried an owner for whoever resumes it", () => {
    seedTimer();

    render(<GuidedTimerModal userId="user-b" session={BRISK_SESSION} onClose={vi.fn()} />);

    expect(storedTimer()).toMatchObject({ userId: "user-b", externalEventId: "seeded-event-1" });
  });

  function SignOutProbe() {
    const { user, logout } = useAuth();
    return (
      <div>
        <p data-testid="who">{user?.id ?? "signed-out"}</p>
        <button onClick={logout}>Sign out</button>
      </div>
    );
  }

  it.each([
    ["clears the signed-out person's own unsaved move", "user-a", true],
    ["clears an unsaved move with no recorded owner", undefined, true],
    ["leaves someone else's unsaved move alone", "user-b", false],
  ] as const)("signing out %s", async (_behaviour, owner, cleared) => {
    vi.spyOn(apiClient, "hasSession").mockReturnValue(true);
    vi.spyOn(apiClient, "me").mockResolvedValue(USER_A);
    vi.spyOn(apiClient, "clearTokens").mockImplementation(() => undefined);
    render(
      <AuthProvider>
        <SignOutProbe />
      </AuthProvider>,
    );
    await waitFor(() => expect(screen.getByTestId("who")).toHaveTextContent("user-a"));
    seedTimer(owner ? { userId: owner } : {});

    await userEvent.click(screen.getByRole("button", { name: "Sign out" }));

    expect(screen.getByTestId("who")).toHaveTextContent("signed-out");
    if (cleared) expect(storedTimer()).toBeNull();
    else expect(storedTimer()).toMatchObject({ userId: owner });
  });
});

describe("GuidedTimerModal", () => {
  it("renders nothing without a move", () => {
    const { container } = render(<GuidedTimerModal session={null} onClose={vi.fn()} />);

    expect(container).toBeEmptyDOMElement();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(localStorage.getItem(ACTIVE_TIMER_STORAGE_KEY)).toBeNull();
  });

  it("starts a fresh move at its full time and remembers it with a stable id", () => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    render(<GuidedTimerModal session={BRISK_SESSION} onClose={vi.fn()} />);

    const dialog = screen.getByRole("dialog", { name: /Brisk Walk/ });
    expect(within(dialog).getByRole("timer")).toHaveTextContent("10:00");
    expect(within(dialog).getByText("0.0 kcal")).toBeInTheDocument();
    expect(within(dialog).getByText("Can speak sentences, can't sing")).toBeInTheDocument();
    expect(within(dialog).getByRole("img", { name: /walking at 5\.4 km\/h/i })).toBeInTheDocument();

    const stored = storedTimer();
    expect(stored).toMatchObject({ session: BRISK_SESSION, startedAtMs: NOW.getTime(), pausedElapsedSec: 0, isPaused: false });
    expect(typeof stored?.externalEventId).toBe("string");
    expect((stored?.externalEventId as string).length).toBeGreaterThan(8);
  });

  it("restores the exact remaining time after a reload instead of starting over", () => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    seedTimer();

    render(<GuidedTimerModal session={BRISK_SESSION} onClose={vi.fn()} />);

    expect(screen.getByRole("timer")).toHaveTextContent("06:00");
    expect(screen.queryByText("10:00")).not.toBeInTheDocument();
    expect(screen.getByText("20.1 kcal")).toBeInTheDocument();
    expect(storedTimer()?.externalEventId).toBe("seeded-event-1");
  });

  it("restores a paused move exactly where it was paused, however long ago", () => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    seedTimer({ isPaused: true, pausedElapsedSec: 150, startedAtMs: NOW.getTime() - 3 * 60 * 60 * 1000 });

    render(<GuidedTimerModal session={BRISK_SESSION} onClose={vi.fn()} />);

    expect(screen.getByRole("timer")).toHaveTextContent("07:30");
    expect(screen.getByRole("button", { name: "Resume" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: /walking at 5\.4 km\/h/i })).toHaveAttribute("data-paused", "true");
  });

  it("reads the documented { session, startedAt, elapsedSec } shape too, with ISO text or milliseconds", () => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    const startedAt = NOW.getTime() - 4 * 60 * 1000;

    localStorage.setItem(ACTIVE_TIMER_STORAGE_KEY, JSON.stringify({ session: BRISK_SESSION, startedAt: new Date(startedAt).toISOString(), elapsedSec: 0 }));
    const { unmount } = render(<GuidedTimerModal session={BRISK_SESSION} onClose={vi.fn()} />);
    expect(screen.getByRole("timer")).toHaveTextContent("06:00");
    unmount();

    // elapsedSec is what was already moved before the clock last (re)started.
    localStorage.setItem(ACTIVE_TIMER_STORAGE_KEY, JSON.stringify({ session: BRISK_SESSION, startedAt: NOW.getTime() - 3 * 60 * 1000, elapsedSec: 60 }));
    render(<GuidedTimerModal session={BRISK_SESSION} onClose={vi.fn()} />);
    expect(screen.getByRole("timer")).toHaveTextContent("06:00");
    expect(screen.queryByText("10:00")).not.toBeInTheDocument();
  });

  it("fills in what a documented-shape timer leaves out: running, with a stable id", () => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    localStorage.setItem(ACTIVE_TIMER_STORAGE_KEY, JSON.stringify({ session: BRISK_SESSION, startedAt: new Date(NOW.getTime() - 60 * 1000).toISOString(), elapsedSec: 0 }));

    const restored = readActiveTimer();

    expect(restored).toMatchObject({ session: BRISK_SESSION, startedAtMs: NOW.getTime() - 60 * 1000, pausedElapsedSec: 0, isPaused: false });
    expect(restored?.externalEventId).toEqual(expect.stringMatching(/^web-timer-.{8,}/));
  });

  it("rejects a saved timer with no readable start time", () => {
    localStorage.setItem(ACTIVE_TIMER_STORAGE_KEY, JSON.stringify({ session: BRISK_SESSION, startedAt: "not a date", elapsedSec: 10 }));

    expect(readActiveTimer()).toBeNull();
  });

  it("writes the documented fields next to its own, so either reader finds the same moment", () => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date", "setInterval", "clearInterval"] });
    render(<GuidedTimerModal session={BRISK_SESSION} onClose={vi.fn()} />);
    act(() => void vi.advanceTimersByTime(65_000));
    fireEvent.click(screen.getByRole("button", { name: "Pause" }));

    expect(storedTimer()).toMatchObject({
      session: BRISK_SESSION,
      startedAtMs: NOW.getTime() + 65_000,
      startedAt: new Date(NOW.getTime() + 65_000).toISOString(),
      pausedElapsedSec: 65,
      elapsedSec: 65,
      isPaused: true,
    });
    expect(readActiveTimer()).toMatchObject({ startedAtMs: NOW.getTime() + 65_000, pausedElapsedSec: 65, isPaused: true });
  });

  it("keeps an unsaved move on screen instead of replacing it with a different one", async () => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    const logExercise = vi.spyOn(apiClient, "logExercise");
    const onClose = vi.fn();
    seedTimer({ session: POWER_SESSION });
    const before = localStorage.getItem(ACTIVE_TIMER_STORAGE_KEY);

    render(<GuidedTimerModal session={BRISK_SESSION} onClose={onClose} />);

    const dialog = screen.getByRole("dialog", { name: /Power Walk/ });
    expect(within(dialog).queryByText("Brisk Walk")).not.toBeInTheDocument();
    expect(within(dialog).getByRole("timer")).toHaveTextContent("08:00");
    expect(within(dialog).getByRole("status")).toHaveTextContent("You have an unsaved move — finish or discard it first.");
    expect(within(dialog).getByRole("status")).toHaveTextContent("Brisk Walk");
    expect(storedTimer()).toMatchObject({ session: { exercise_slug: "walk_power" }, externalEventId: "seeded-event-1" });
    expect(JSON.parse(localStorage.getItem(ACTIVE_TIMER_STORAGE_KEY) ?? "{}")).toMatchObject(JSON.parse(before ?? "{}"));
    expect(logExercise).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expectEveryday(readableCopy());
  });

  it("lets the held-over move be saved as itself, after which the new move can start", async () => {
    const logExercise = vi.spyOn(apiClient, "logExercise").mockResolvedValue({ ...SAVED_LOG, exercise_slug: "walk_power", exercise_name: "Power Walk" });
    const onLogged = vi.fn();
    seedTimer({ session: POWER_SESSION, startedAtMs: Date.now() - 4 * 60 * 1000 });
    const { unmount } = render(<GuidedTimerModal session={BRISK_SESSION} onClose={vi.fn()} onLogged={onLogged} />);

    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Finish & Save Move" })));

    expect(logExercise).toHaveBeenCalledTimes(1);
    expect(logExercise).toHaveBeenCalledWith(expect.objectContaining({ exercise_slug: "walk_power", external_event_id: "seeded-event-1" }));
    expect(onLogged).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(ACTIVE_TIMER_STORAGE_KEY)).toBeNull();
    expect(screen.queryByText(/unsaved move/i)).not.toBeInTheDocument();
    unmount();

    render(<GuidedTimerModal session={BRISK_SESSION} onClose={vi.fn()} />);
    expect(screen.getByRole("dialog", { name: /Brisk Walk/ })).toBeInTheDocument();
    expect(screen.getByRole("timer")).toHaveTextContent("10:00");
    expect(screen.queryByText(/unsaved move/i)).not.toBeInTheDocument();
  });

  it("only lets a different move start once the saved one is explicitly discarded", async () => {
    const onClose = vi.fn();
    seedTimer({ session: POWER_SESSION });
    const { rerender } = render(<GuidedTimerModal session={BRISK_SESSION} onClose={onClose} />);
    expect(screen.getByRole("dialog", { name: /Power Walk/ })).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Discard" }));
    await userEvent.click(screen.getByRole("button", { name: /yes, discard/i }));

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(ACTIVE_TIMER_STORAGE_KEY)).toBeNull();

    rerender(<GuidedTimerModal session={null} onClose={onClose} />);
    rerender(<GuidedTimerModal session={BRISK_SESSION} onClose={onClose} />);

    expect(screen.getByRole("dialog", { name: /Brisk Walk/ })).toBeInTheDocument();
    expect(screen.getByRole("timer")).toHaveTextContent("10:00");
    expect(screen.queryByText(/unsaved move/i)).not.toBeInTheDocument();
    expect(storedTimer()).toMatchObject({ session: { exercise_slug: "walk_brisk" } });
  });

  it("keeps a move that failed to save safe when a different move is asked for later", async () => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    vi.spyOn(apiClient, "logExercise").mockRejectedValue(new Error("offline"));
    seedTimer();
    const { unmount } = render(<GuidedTimerModal session={BRISK_SESSION} onClose={vi.fn()} />);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Finish & Save Move" })));
    unmount();

    render(<GuidedTimerModal session={POWER_SESSION} onClose={vi.fn()} />);

    expect(screen.getByRole("dialog", { name: /Brisk Walk/ })).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(/unsaved move/i);
    expect(storedTimer()).toMatchObject({ session: { exercise_slug: "walk_brisk" }, isPaused: true, pausedElapsedSec: 240, externalEventId: "seeded-event-1" });
  });

  it("never throws away an old unsaved move: reading leaves it alone and it shows as finished", async () => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    seedTimer({ startedAtMs: NOW.getTime() - 13 * 60 * 60 * 1000 });
    const before = localStorage.getItem(ACTIVE_TIMER_STORAGE_KEY);

    expect(readActiveTimer()).toMatchObject({ startedAtMs: NOW.getTime() - 13 * 60 * 60 * 1000, externalEventId: "seeded-event-1" });
    expect(localStorage.getItem(ACTIVE_TIMER_STORAGE_KEY)).toBe(before);

    render(<GuidedTimerModal session={BRISK_SESSION} onClose={vi.fn()} />);

    expect(screen.getByRole("timer")).toHaveTextContent("00:00");
    expect(screen.getByText(/you did it/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Finish & Save Move" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Discard" })).toBeEnabled();
    expect(storedTimer()).toMatchObject({ externalEventId: "seeded-event-1", isPaused: false });
    expect(screen.queryByText(/unsaved move/i)).not.toBeInTheDocument();
  });

  it("saves an old finished move with the times it really happened, then lets it go", async () => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    const logExercise = vi.spyOn(apiClient, "logExercise").mockResolvedValue(SAVED_LOG);
    const startedAtMs = NOW.getTime() - 13 * 60 * 60 * 1000;
    seedTimer({ startedAtMs });
    render(<GuidedTimerModal session={BRISK_SESSION} onClose={vi.fn()} />);

    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Finish & Save Move" })));

    expect(logExercise).toHaveBeenCalledWith(
      expect.objectContaining({
        duration_min: 10,
        started_at: new Date(startedAtMs).toISOString(),
        ended_at: new Date(startedAtMs + 10 * 60 * 1000).toISOString(),
        external_event_id: "seeded-event-1",
      }),
    );
    expect(localStorage.getItem(ACTIVE_TIMER_STORAGE_KEY)).toBeNull();
  });
  it("ignores a damaged saved timer", () => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    localStorage.setItem(ACTIVE_TIMER_STORAGE_KEY, "{not json");

    render(<GuidedTimerModal session={BRISK_SESSION} onClose={vi.fn()} />);

    expect(screen.getByRole("timer")).toHaveTextContent("10:00");
    expect(storedTimer()).toMatchObject({ session: BRISK_SESSION });
  });

  it("counts down, shows live elapsed walking time, ticks calories up, and holds still while paused", () => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date", "setInterval", "clearInterval"] });
    render(<GuidedTimerModal session={BRISK_SESSION} onClose={vi.fn()} />);

    expect(screen.getByText("00:00 walked")).toBeInTheDocument();
    act(() => void vi.advanceTimersByTime(65_000));
    expect(screen.getByRole("timer")).toHaveTextContent("08:55");
    expect(screen.getByText("01:05 walked")).toBeInTheDocument();
    expect(screen.getByText("5.4 kcal")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Pause" }));
    expect(screen.getByRole("img", { name: /walking at 5\.4 km\/h/i })).toHaveAttribute("data-paused", "true");
    expect(storedTimer()).toMatchObject({ isPaused: true, pausedElapsedSec: 65 });

    act(() => void vi.advanceTimersByTime(30_000));
    expect(screen.getByRole("timer")).toHaveTextContent("08:55");
    expect(screen.getByText("01:05 walked")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Resume" }));
    expect(storedTimer()).toMatchObject({ isPaused: false, pausedElapsedSec: 65 });
    act(() => void vi.advanceTimersByTime(5_000));
    expect(screen.getByRole("timer")).toHaveTextContent("08:50");
    expect(screen.getByText("01:10 walked")).toBeInTheDocument();
  });

  it("stops at 00:00 and cheers the person on", () => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date", "setInterval", "clearInterval"] });
    render(<GuidedTimerModal session={BRISK_SESSION} onClose={vi.fn()} />);

    act(() => void vi.advanceTimersByTime(11 * 60 * 1000));

    expect(screen.getByRole("timer")).toHaveTextContent("00:00");
    expect(screen.getByText("50.2 kcal")).toBeInTheDocument();
    expect(screen.getByText(/you did it/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Pause" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Finish & Save Move" })).toBeEnabled();
  });

  it("saves the planned time when the countdown reaches zero, then clears the saved timer and celebrates", async () => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date", "setInterval", "clearInterval"] });
    const logExercise = vi.spyOn(apiClient, "logExercise").mockResolvedValue(SAVED_LOG);
    const onLogged = vi.fn();
    render(<GuidedTimerModal session={BRISK_SESSION} onClose={vi.fn()} onLogged={onLogged} />);
    const externalEventId = storedTimer()?.externalEventId;
    act(() => void vi.advanceTimersByTime(12 * 60 * 1000));

    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Finish & Save Move" })));

    expect(logExercise).toHaveBeenCalledTimes(1);
    expect(logExercise).toHaveBeenCalledWith({
      exercise_slug: "walk_brisk",
      exercise_name: "Brisk Walk",
      category: "walk",
      duration_min: 10,
      speed_kmh: 5.4,
      cadence_spm: null,
      timing_tag: "post_lunch",
      started_at: new Date(NOW.getTime()).toISOString(),
      ended_at: new Date(NOW.getTime() + 10 * 60 * 1000).toISOString(),
      external_event_id: externalEventId,
    });
    expect(onLogged).toHaveBeenCalledWith(SAVED_LOG);
    expect(localStorage.getItem(ACTIVE_TIMER_STORAGE_KEY)).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent(/move saved/i);
    expect(screen.getByRole("status")).toHaveTextContent("50.2 kcal");
  });

  it("logs the exact minutes actually moved when finished early, including sub-minute stops", async () => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date", "setInterval", "clearInterval"] });
    const logExercise = vi.spyOn(apiClient, "logExercise").mockResolvedValue(SAVED_LOG);
    const { unmount } = render(<GuidedTimerModal session={BRISK_SESSION} onClose={vi.fn()} />);
    act(() => void vi.advanceTimersByTime(4 * 60 * 1000 + 30_000));

    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Finish & Save Move" })));

    expect(logExercise).toHaveBeenLastCalledWith(expect.objectContaining({ duration_min: 4.5 }));
    unmount();

    // Stopping after 30 seconds records 0.5 min instead of inflating to 1 min or 10 min.
    const second = render(<GuidedTimerModal session={BRISK_SESSION} onClose={vi.fn()} />);
    act(() => void vi.advanceTimersByTime(30_000));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Finish & Save Move" })));

    expect(logExercise).toHaveBeenLastCalledWith(expect.objectContaining({ duration_min: 0.5 }));
    second.unmount();

    // An immediate click clamps to the minimum 0.1 min (6s), never 10 min.
    render(<GuidedTimerModal session={BRISK_SESSION} onClose={vi.fn()} />);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Finish & Save Move" })));

    expect(logExercise).toHaveBeenLastCalledWith(expect.objectContaining({ duration_min: 0.1 }));
  });

  it("still celebrates with proportional calories when the saved reply carries less detail than expected", async () => {
    vi.spyOn(apiClient, "logExercise").mockResolvedValue({ id: "log-2" } as ExerciseLog);
    const onLogged = vi.fn();
    seedTimer({ startedAtMs: Date.now() - 4 * 60 * 1000 });
    render(<GuidedTimerModal session={BRISK_SESSION} onClose={vi.fn()} onLogged={onLogged} />);

    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Finish & Save Move" })));

    expect(screen.getByRole("status")).toHaveTextContent(/move saved/i);
    expect(screen.getByRole("status")).toHaveTextContent("4 min of Brisk Walk burned about 20.1 kcal");
    expect(onLogged).toHaveBeenCalledWith({ id: "log-2" });
    expect(localStorage.getItem(ACTIVE_TIMER_STORAGE_KEY)).toBeNull();
  });

  it("keeps the finished move safe when saving fails, and saves it on the next try", async () => {
    const logExercise = vi
      .spyOn(apiClient, "logExercise")
      .mockRejectedValueOnce(new ApiClientError(0, "NETWORK_ERROR", "We couldn't reach WalkWise. Check your connection and try again."))
      .mockResolvedValueOnce(SAVED_LOG);
    const onLogged = vi.fn();
    const onClose = vi.fn();
    seedTimer({ startedAtMs: Date.now() - 4 * 60 * 1000 });
    render(<GuidedTimerModal session={BRISK_SESSION} onClose={onClose} onLogged={onLogged} />);

    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Finish & Save Move" })));

    const banner = screen.getByRole("alert");
    expect(banner).toHaveTextContent(/couldn't save your move/i);
    expect(banner).toHaveTextContent("We couldn't reach WalkWise. Check your connection and try again.");
    expect(within(banner).getByRole("button", { name: "Try Saving Again" })).toBeEnabled();
    expect(onLogged).not.toHaveBeenCalled();
    expect(localStorage.getItem(ACTIVE_TIMER_STORAGE_KEY)).not.toBeNull();
    expect(screen.getByRole("timer")).toHaveTextContent(/0[56]:\d\d/);
    expect(screen.getByRole("button", { name: "Finish & Save Move" })).toBeEnabled();

    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Finish & Save Move" })));

    expect(logExercise).toHaveBeenCalledTimes(2);
    expect(onLogged).toHaveBeenCalledTimes(1);
    expect(onLogged).toHaveBeenCalledWith(SAVED_LOG);
    expect(localStorage.getItem(ACTIVE_TIMER_STORAGE_KEY)).toBeNull();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(/move saved/i);
  });

  it("retries with the very same workout details so a repeat save can never double-count", async () => {
    const logExercise = vi
      .spyOn(apiClient, "logExercise")
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(SAVED_LOG);
    seedTimer({ startedAtMs: Date.now() - 4 * 60 * 1000 });
    render(<GuidedTimerModal session={BRISK_SESSION} onClose={vi.fn()} />);

    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Finish & Save Move" })));
    expect(screen.getByRole("alert")).toHaveTextContent("Something went wrong. Please try again.");
    expect(storedTimer()?.externalEventId).toBe("seeded-event-1");

    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Try Saving Again" })));

    const [first, second] = logExercise.mock.calls.map(([input]) => input);
    expect(first?.external_event_id).toBe("seeded-event-1");
    expect(second).toEqual(first);
    expect(localStorage.getItem(ACTIVE_TIMER_STORAGE_KEY)).toBeNull();
  });

  it("freezes the clock once a person finishes, so a failed save can be retried later or after a reload", async () => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date", "setInterval", "clearInterval"] });
    vi.spyOn(apiClient, "logExercise").mockRejectedValue(new Error("offline"));
    seedTimer();
    const { unmount } = render(<GuidedTimerModal session={BRISK_SESSION} onClose={vi.fn()} />);

    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Finish & Save Move" })));
    act(() => void vi.advanceTimersByTime(90_000));

    expect(screen.getByRole("timer")).toHaveTextContent("06:00");
    expect(storedTimer()).toMatchObject({ isPaused: true, pausedElapsedSec: 240, externalEventId: "seeded-event-1" });
    unmount();

    render(<GuidedTimerModal session={BRISK_SESSION} onClose={vi.fn()} />);
    expect(screen.getByRole("timer")).toHaveTextContent("06:00");
  });

  it("asks before throwing a move away, then clears it and closes", async () => {
    const onClose = vi.fn();
    const logExercise = vi.spyOn(apiClient, "logExercise");
    seedTimer();
    render(<GuidedTimerModal session={BRISK_SESSION} onClose={onClose} />);

    await userEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect(screen.getByText(/discard this move/i)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /keep going/i }));
    expect(screen.queryByText(/discard this move/i)).not.toBeInTheDocument();
    expect(localStorage.getItem(ACTIVE_TIMER_STORAGE_KEY)).not.toBeNull();
    expect(onClose).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: "Discard" }));
    await userEvent.click(screen.getByRole("button", { name: /yes, discard/i }));

    expect(localStorage.getItem(ACTIVE_TIMER_STORAGE_KEY)).toBeNull();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(logExercise).not.toHaveBeenCalled();
  });

  it("closes from the celebration without logging anything twice", async () => {
    const logExercise = vi.spyOn(apiClient, "logExercise").mockResolvedValue(SAVED_LOG);
    const onClose = vi.fn();
    render(<GuidedTimerModal session={BRISK_SESSION} onClose={onClose} />);

    await userEvent.click(screen.getByRole("button", { name: "Finish & Save Move" }));
    await userEvent.click(await screen.findByRole("button", { name: "Done" }));

    expect(logExercise).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("shows a figure that fits each kind of move", () => {
    const stairs: GuidedSessionSpec = { ...BRISK_SESSION, exercise_slug: "stair_snack", exercise_name: "Stair Climb Snack", category: "micro_burst", duration_min: 3, speed_kmh: null, cadence_spm: null };

    render(<GuidedTimerModal session={stairs} onClose={vi.fn()} />);

    expect(screen.getByRole("img", { name: /stairs/i })).toHaveAttribute("data-move", "stair_snack");
    expect(screen.getByRole("timer")).toHaveTextContent("03:00");
  });

  it("keeps its words everyday while running, failing and celebrating", async () => {
    vi.spyOn(apiClient, "logExercise").mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(SAVED_LOG);
    render(<GuidedTimerModal session={BRISK_SESSION} onClose={vi.fn()} />);
    expectEveryday(readableCopy());

    await userEvent.click(screen.getByRole("button", { name: "Finish & Save Move" }));
    await screen.findByRole("alert");
    expectEveryday(readableCopy());

    await userEvent.click(screen.getByRole("button", { name: "Try Saving Again" }));
    await screen.findByRole("button", { name: "Done" });
    expectEveryday(readableCopy());
  });
});
