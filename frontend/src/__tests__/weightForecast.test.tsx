import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ApiClientError, apiClient } from "../api/client";
import type { ForecastPoint, WeightForecast, WeightLog, WeightLogsResponse } from "../api/types";
import { ROUTER_FUTURE_FLAGS } from "../App";
import { ACTIVE_TIMER_STORAGE_KEY, type GuidedSessionSpec } from "../components/GuidedTimerModal";
import { ForecastChart } from "../components/ForecastChart";
import WeightForecastPage from "../pages/WeightForecastPage";

const FORBIDDEN_COPY = [/EWMA/, /PITSS/, /FITT/, /\bMETs?\b/, /\bTDEE\b/, /\bBMR\b/, /Framer/i, /FastAPI/i, /React/i, /Vite/i, /SQLAlchemy/i];
const DISCLAIMER = "Informational wellness projection based on your weigh-ins and activity logs — not medical advice.";
const SAFETY_NOTE = "Your projected pace is quicker than the gentle 1 kg a week we usually suggest. Small, steady changes are easier to keep.";

/** Thursday 10 December 2026, 09:00 on the person's own clock. */
const NOW = new Date(2026, 11, 10, 9, 0, 0);

function isoDay(offset: number): string {
  const day = new Date(2026, 11, 10 + offset);
  return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function weighIn(id: string, offset: number, raw: number, trend: number, note: string | null = null): WeightLog {
  return { id, recorded_date: isoDay(offset), weight_kg: raw, trend_weight_kg: trend, note, source: "manual_web", created_at: `${isoDay(offset)}T07:30:00Z` };
}

const WEIGH_INS: WeightLog[] = [
  weighIn("w1", -6, 79.4, 79.4),
  weighIn("w2", -4, 79.0, 79.3),
  weighIn("w3", -3, 78.9, 79.2, "After a long walk"),
  weighIn("w4", -1, 78.6, 79.1),
  weighIn("w5", 0, 78.4, 78.9),
];

const WEIGHTS: WeightLogsResponse = { logs: WEIGH_INS, current_trend_weight_kg: 78.9 };
const NO_WEIGHTS: WeightLogsResponse = { logs: [], current_trend_weight_kg: null };

function curve(start: number, baselinePerWeek: number, projectedPerWeek: number, sigma: number): ForecastPoint[] {
  return Array.from({ length: 13 }, (_, week) => {
    const projected = start + projectedPerWeek * week;
    const half = sigma * Math.sqrt(week);
    return {
      week,
      date: isoDay(week * 7),
      baseline_kg: round2(start + baselinePerWeek * week),
      projected_kg: round2(projected),
      band_low_kg: round2(projected - half),
      band_high_kg: round2(projected + half),
    };
  });
}

function forecastOf(points: ForecastPoint[], overrides: Partial<WeightForecast> = {}): WeightForecast {
  const weekly = (week: number) => points[week] as ForecastPoint;
  return {
    current_trend_weight_kg: weekly(0).projected_kg,
    model_mode: "hybrid_trend",
    recent_exercise_kcal_per_day: 41.5,
    simulated_extra_kcal_per_day: 0,
    week_4_kg: weekly(4).projected_kg,
    week_8_kg: weekly(8).projected_kg,
    week_12_kg: weekly(12).projected_kg,
    estimated_goal_date: null,
    weekly_points: points,
    disclaimer: DISCLAIMER,
    safety_note: null,
    target_weight_kg: 72,
    extra_daily_kcal: 0,
    ...overrides,
  };
}

/** 78.9 now, 76.5 in twelve weeks at the current pace. */
const BASELINE = forecastOf(curve(78.9, -0.2, -0.2, 0.2));

/** The same start, but 12 weeks of two extra brisk walks a day end at 74.7. */
function simulated(perWeek: number, extra: number): WeightForecast {
  return forecastOf(curve(78.9, -0.2, perWeek, 0.2), { simulated_extra_kcal_per_day: extra, extra_daily_kcal: extra });
}

const SIM_ONE_WALK = simulated(-0.3, 95.2);
const SIM_TWO_WALKS = simulated(-0.4, 190.4);

const COLD_FORECAST = forecastOf(curve(80, -0.05, -0.05, 0.45), { model_mode: "cold_start", recent_exercise_kcal_per_day: 0, estimated_goal_date: "2027-09-02" });

function LocationProbe() {
  return <p data-testid="location">{useLocation().pathname}</p>;
}

function renderPage() {
  return render(
    <MemoryRouter initialEntries={["/weight"]} future={ROUTER_FUTURE_FLAGS}>
      <Routes>
        <Route path="/weight" element={<WeightForecastPage />} />
        <Route path="/onboarding" element={<p>Finish setting up</p>} />
      </Routes>
      <LocationProbe />
    </MemoryRouter>,
  );
}

function mockLoad(weights: WeightLogsResponse = WEIGHTS, forecast: WeightForecast = BASELINE) {
  return {
    listWeights: vi.spyOn(apiClient, "listWeights").mockResolvedValue(weights),
    getForecast: vi.spyOn(apiClient, "getForecast").mockResolvedValue(forecast),
  };
}

async function renderLoaded(weights?: WeightLogsResponse, forecast?: WeightForecast) {
  const mocks = mockLoad(weights, forecast);
  renderPage();
  await screen.findByRole("list", { name: "Projected weight" });
  return mocks;
}

function tile(label: string): HTMLElement {
  const tiles = screen.getByRole("list", { name: "Projected weight" });
  const match = within(tiles)
    .getAllByRole("listitem")
    .find((item) => within(item).queryByText(label));
  if (!match) throw new Error(`No projection tile for ${label}`);
  return match;
}

function simulator(): HTMLElement {
  return screen.getByRole("region", { name: "What-If Small Move Simulator" });
}

function walksSlider(): HTMLInputElement {
  return within(simulator()).getByLabelText("Post-Meal Brisk Walks");
}

function snacksSlider(): HTMLInputElement {
  return within(simulator()).getByLabelText("Daily Quick-Burst Breaks");
}

function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  let reject: (reason: unknown) => void = () => {};
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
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

describe("Weight Forecast page", () => {
  it("loads 90 days of weigh-ins and the forecast together and shows the outlook, tiles, chart, history and disclaimer", async () => {
    const { listWeights, getForecast } = await renderLoaded();

    expect(listWeights).toHaveBeenCalledWith(90);
    expect(getForecast).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("heading", { level: 1, name: "Weight Forecast" })).toBeInTheDocument();

    const outlook = screen.getByRole("region", { name: "Your 12-week outlook" });
    expect(within(outlook).getByText("78.9 kg")).toBeInTheDocument();
    expect(within(outlook).getByText("76.5 kg")).toBeInTheDocument();
    expect(within(outlook).getByText("At your current pace")).toBeInTheDocument();

    expect(within(tile("4 weeks")).getByText("78.1 kg")).toBeInTheDocument();
    expect(within(tile("8 weeks")).getByText("77.3 kg")).toBeInTheDocument();
    expect(within(tile("12 weeks")).getByText("76.5 kg")).toBeInTheDocument();
    expect(within(tile("12 weeks")).getByText("Down 2.4 kg")).toBeInTheDocument();

    expect(screen.getByRole("img", { name: /Weight forecast chart/ })).toBeInTheDocument();
    expect(screen.getByText(DISCLAIMER)).toBeInTheDocument();
    expect(screen.queryByText(SAFETY_NOTE)).not.toBeInTheDocument();
  });

  it("lists weigh-ins newest first with the raw weight, the smoothed trend and any note", async () => {
    await renderLoaded();

    const history = screen.getByRole("region", { name: "Recent Weigh-In History" });
    const items = within(history).getAllByRole("listitem");
    expect(items).toHaveLength(5);
    expect(items[0]).toHaveTextContent("Thu 10 Dec");
    expect(items[0]).toHaveTextContent("78.4 kg");
    expect(items[0]).toHaveTextContent("Trend 78.9 kg");
    expect(items[4]).toHaveTextContent("Fri 4 Dec");
    expect(within(history).getByText("After a long walk")).toBeInTheDocument();
    expect(within(history).getAllByRole("button", { name: /Delete weigh-in/ })).toHaveLength(5);
  });

  it("shows the estimated goal date when there is one", async () => {
    await renderLoaded(NO_WEIGHTS, COLD_FORECAST);

    expect(screen.getByText(/Estimated goal date/)).toHaveTextContent("2 Sep 2027");
  });

  it("explains an early estimate in plain English and welcomes the first weigh-in when there are none yet", async () => {
    await renderLoaded(NO_WEIGHTS, COLD_FORECAST);

    expect(screen.getByText(/early estimate/i)).toBeInTheDocument();
    expect(screen.getByText(/regular weigh-ins/i)).toBeInTheDocument();
    expect(screen.getByText(/Your first weigh-in will show up here/)).toBeInTheDocument();
    const chart = screen.getByRole("img", { name: /Weight forecast chart/ });
    expect(chart.outerHTML).not.toContain("NaN");
    expect(within(tile("12 weeks")).getByText("79.4 kg")).toBeInTheDocument();
  });

  it("tells you the range has narrowed once regular weigh-ins shape the forecast", async () => {
    await renderLoaded();

    expect(screen.getByText(/range has narrowed/i)).toBeInTheDocument();
    expect(screen.queryByText(/early estimate/i)).not.toBeInTheDocument();
  });

  it("shows the gentle safety note when the forecast carries one", async () => {
    await renderLoaded(WEIGHTS, { ...BASELINE, safety_note: SAFETY_NOTE });

    expect(screen.getByText(SAFETY_NOTE)).toBeInTheDocument();
    expect(screen.getByText(DISCLAIMER)).toBeInTheDocument();
  });

  it("sends a person with no profile to onboarding", async () => {
    vi.spyOn(apiClient, "listWeights").mockResolvedValue(WEIGHTS);
    vi.spyOn(apiClient, "getForecast").mockRejectedValue(new ApiClientError(409, "PROFILE_REQUIRED", "Finish your profile first."));
    renderPage();

    await waitFor(() => expect(screen.getByTestId("location").textContent).toBe("/onboarding"));
  });

  it("shows a friendly retry card when loading fails and recovers on Try again", async () => {
    const user = userEvent.setup();
    vi.spyOn(apiClient, "listWeights").mockResolvedValue(WEIGHTS);
    const getForecast = vi.spyOn(apiClient, "getForecast").mockRejectedValueOnce(new ApiClientError(0, "NETWORK_ERROR", "We couldn't reach WalkWise. Check your connection and try again."));
    renderPage();

    expect(await screen.findByRole("alert")).toHaveTextContent("We couldn't reach WalkWise");
    getForecast.mockResolvedValue(BASELINE);
    await user.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("list", { name: "Projected weight" })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("brings back a move that was still running when the page was left", async () => {
    const session: GuidedSessionSpec = {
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
    localStorage.setItem(ACTIVE_TIMER_STORAGE_KEY, JSON.stringify({ session, startedAtMs: NOW.getTime() - 60_000, pausedElapsedSec: 0, isPaused: false, externalEventId: "seeded-event" }));
    mockLoad();
    renderPage();

    expect(await screen.findByRole("dialog")).toHaveTextContent("Air Squat Micro-Set");
  });
});

describe("What-If Small Move Simulator", () => {
  it("starts with no extra moves and sends nothing until a slider moves", async () => {
    const simulate = vi.spyOn(apiClient, "simulateForecast");
    await renderLoaded();

    expect(walksSlider()).toHaveValue("0");
    expect(snacksSlider()).toHaveValue("0");
    expect(walksSlider()).toHaveAttribute("min", "0");
    expect(walksSlider()).toHaveAttribute("max", "3");
    expect(snacksSlider()).toHaveAttribute("max", "4");
    expect(simulate).not.toHaveBeenCalled();
  });

  it("re-runs the forecast after a short pause and updates the 12-week weight, the tiles and the kcal badge", async () => {
    const simulate = vi.spyOn(apiClient, "simulateForecast").mockResolvedValue(SIM_ONE_WALK);
    await renderLoaded();
    expect(screen.queryByText(/^\+\d+ kcal\/day$/)).not.toBeInTheDocument();

    fireEvent.change(walksSlider(), { target: { value: "1" } });
    expect(simulate).not.toHaveBeenCalled();

    await waitFor(() => expect(simulate).toHaveBeenCalledTimes(1));
    expect(simulate).toHaveBeenCalledWith({ daily_walks_count: 1, walk_duration_min: 10, walk_speed_kmh: 5.4, daily_snacks_count: 0, snack_slug: "stair_snack" });

    expect(await screen.findByText("+95 kcal/day")).toBeInTheDocument();
    expect(within(tile("12 weeks")).getByText("75.3 kg")).toBeInTheDocument();
    expect(within(tile("4 weeks")).getByText("77.7 kg")).toBeInTheDocument();
    expect(within(tile("12 weeks")).getByText(/1\.2 kg lower than at your current pace/)).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Your 12-week outlook" })).getByText("75.3 kg")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: /75\.3 kg/ })).toBeInTheDocument();
  });

  it("sends only the final position of a quick drag", async () => {
    const simulate = vi.spyOn(apiClient, "simulateForecast").mockResolvedValue(SIM_TWO_WALKS);
    await renderLoaded();

    fireEvent.change(walksSlider(), { target: { value: "1" } });
    fireEvent.change(walksSlider(), { target: { value: "2" } });
    fireEvent.change(walksSlider(), { target: { value: "3" } });

    await waitFor(() => expect(simulate).toHaveBeenCalledTimes(1));
    expect(simulate).toHaveBeenCalledWith(expect.objectContaining({ daily_walks_count: 3 }));
  });

  it("ignores a slow answer for an earlier slider position", async () => {
    const first = deferred<WeightForecast>();
    const second = deferred<WeightForecast>();
    const simulate = vi.spyOn(apiClient, "simulateForecast").mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    await renderLoaded();

    fireEvent.change(walksSlider(), { target: { value: "1" } });
    await waitFor(() => expect(simulate).toHaveBeenCalledTimes(1));
    fireEvent.change(walksSlider(), { target: { value: "2" } });
    await waitFor(() => expect(simulate).toHaveBeenCalledTimes(2));

    second.resolve(SIM_TWO_WALKS);
    expect(await screen.findByText("+190 kcal/day")).toBeInTheDocument();
    first.resolve(SIM_ONE_WALK);
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(screen.getByText("+190 kcal/day")).toBeInTheDocument();
    expect(screen.queryByText("+95 kcal/day")).not.toBeInTheDocument();
    expect(within(tile("12 weeks")).getByText("74.1 kg")).toBeInTheDocument();
  });

  it("sends the chosen walk speed", async () => {
    const user = userEvent.setup();
    const simulate = vi.spyOn(apiClient, "simulateForecast").mockResolvedValue(SIM_ONE_WALK);
    await renderLoaded();

    const speeds = within(simulator()).getByRole("group", { name: "Walking speed" });
    expect(within(speeds).getAllByRole("button").map((button) => button.textContent)).toEqual(["3.5 km/h", "4.5 km/h", "5.4 km/h", "6.4 km/h"]);
    expect(within(speeds).getByRole("button", { name: "5.4 km/h" })).toHaveAttribute("aria-pressed", "true");

    fireEvent.change(walksSlider(), { target: { value: "2" } });
    await waitFor(() => expect(simulate).toHaveBeenCalledTimes(1));
    await user.click(within(speeds).getByRole("button", { name: "6.4 km/h" }));

    expect(within(speeds).getByRole("button", { name: "6.4 km/h" })).toHaveAttribute("aria-pressed", "true");
    await waitFor(() => expect(simulate).toHaveBeenCalledTimes(2));
    expect(simulate).toHaveBeenLastCalledWith({ daily_walks_count: 2, walk_duration_min: 10, walk_speed_kmh: 6.4, daily_snacks_count: 0, snack_slug: "stair_snack" });
  });

  it("names each quick-burst break with its true length and sends its catalog slug", async () => {
    const user = userEvent.setup();
    const simulate = vi.spyOn(apiClient, "simulateForecast").mockResolvedValue(SIM_ONE_WALK);
    await renderLoaded();

    const breaks = within(simulator()).getByRole("group", { name: "Quick-burst break" });
    expect(within(breaks).getAllByRole("button").map((button) => button.textContent)).toEqual([
      "3-min Stair Climb",
      "5-min Air Squats",
      "4-min Wall Sit & Calf Raises",
      "4-min Standing March",
    ]);
    expect(within(breaks).getByRole("button", { name: "3-min Stair Climb" })).toHaveAttribute("aria-pressed", "true");

    const expectedSlugs: [string, string][] = [
      ["5-min Air Squats", "air_squats"],
      ["4-min Wall Sit & Calf Raises", "soleus_calf"],
      ["4-min Standing March", "standing_march"],
      ["3-min Stair Climb", "stair_snack"],
    ];
    fireEvent.change(snacksSlider(), { target: { value: "2" } });
    await waitFor(() => expect(simulate).toHaveBeenCalledTimes(1));
    expect(simulate).toHaveBeenLastCalledWith({ daily_walks_count: 0, walk_duration_min: 10, walk_speed_kmh: 5.4, daily_snacks_count: 2, snack_slug: "stair_snack" });

    for (const [label, slug] of expectedSlugs) {
      const calls = simulate.mock.calls.length;
      await user.click(within(breaks).getByRole("button", { name: label }));
      await waitFor(() => expect(simulate).toHaveBeenCalledTimes(calls + 1));
      expect(simulate).toHaveBeenLastCalledWith(expect.objectContaining({ daily_snacks_count: 2, snack_slug: slug }));
    }
  });

  it("returns to the current-pace forecast, without asking again, when both sliders go back to zero", async () => {
    const simulate = vi.spyOn(apiClient, "simulateForecast").mockResolvedValue(SIM_ONE_WALK);
    await renderLoaded();

    fireEvent.change(walksSlider(), { target: { value: "1" } });
    expect(await screen.findByText("+95 kcal/day")).toBeInTheDocument();

    fireEvent.change(walksSlider(), { target: { value: "0" } });

    expect(await screen.findByText("At your current pace")).toBeInTheDocument();
    expect(screen.queryByText("+95 kcal/day")).not.toBeInTheDocument();
    expect(within(tile("12 weeks")).getByText("76.5 kg")).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 250));
    expect(simulate).toHaveBeenCalledTimes(1);
  });

  it("clears both sliders with one tap", async () => {
    const user = userEvent.setup();
    vi.spyOn(apiClient, "simulateForecast").mockResolvedValue(SIM_ONE_WALK);
    await renderLoaded();

    fireEvent.change(walksSlider(), { target: { value: "1" } });
    fireEvent.change(snacksSlider(), { target: { value: "3" } });
    await screen.findByText("+95 kcal/day");
    await user.click(within(simulator()).getByRole("button", { name: "Clear what-if" }));

    expect(walksSlider()).toHaveValue("0");
    expect(snacksSlider()).toHaveValue("0");
    expect(await screen.findByText("At your current pace")).toBeInTheDocument();
  });

  it("keeps the last forecast and shows a friendly message when the what-if fails", async () => {
    vi.spyOn(apiClient, "simulateForecast").mockRejectedValue(new ApiClientError(0, "NETWORK_ERROR", "We couldn't reach WalkWise. Check your connection and try again."));
    await renderLoaded();

    fireEvent.change(walksSlider(), { target: { value: "1" } });

    expect(await within(simulator()).findByRole("alert")).toHaveTextContent("We couldn't reach WalkWise");
    expect(within(tile("12 weeks")).getByText("76.5 kg")).toBeInTheDocument();
  });
});

describe("Log Weigh-In", () => {
  it("defaults the date to today, saves the weigh-in and refreshes both the history and the forecast", async () => {
    const user = userEvent.setup();
    const { listWeights, getForecast } = await renderLoaded();
    const saved: WeightLog = weighIn("w6", 0, 78.1, 78.8, "Morning, before breakfast");
    const logWeight = vi.spyOn(apiClient, "logWeight").mockResolvedValue(saved);
    listWeights.mockResolvedValue({ logs: [...WEIGH_INS.slice(0, 4), saved], current_trend_weight_kg: 78.8 });
    getForecast.mockResolvedValue(forecastOf(curve(78.8, -0.2, -0.2, 0.2)));

    const form = screen.getByRole("form", { name: "Log a Weigh-In" });
    expect(within(form).getByLabelText("Date")).toHaveValue("2026-12-10");
    await user.type(within(form).getByLabelText("Weight (kg)"), "78.1");
    await user.type(within(form).getByLabelText(/Note/), "Morning, before breakfast");
    await user.click(within(form).getByRole("button", { name: "Save Weigh-In" }));

    await waitFor(() => expect(logWeight).toHaveBeenCalledTimes(1));
    expect(logWeight).toHaveBeenCalledWith({ recorded_date: "2026-12-10", weight_kg: 78.1, note: "Morning, before breakfast" });
    await waitFor(() => expect(listWeights).toHaveBeenCalledTimes(2));
    expect(getForecast).toHaveBeenCalledTimes(2);

    expect(await screen.findByText(/Weigh-in saved/)).toBeInTheDocument();
    expect(await screen.findByText("Morning, before breakfast", { selector: ".weigh-note" })).toBeInTheDocument();
    expect(within(form).getByLabelText("Weight (kg)")).toHaveValue(null);
    expect(within(form).getByLabelText(/Note/)).toHaveValue("");
    expect(within(tile("4 weeks")).getByText("78.0 kg")).toBeInTheDocument();
  });

  it("leaves the note out when it is blank and lets the date be changed", async () => {
    const user = userEvent.setup();
    await renderLoaded();
    const logWeight = vi.spyOn(apiClient, "logWeight").mockResolvedValue(weighIn("w6", -2, 79.1, 79.2));

    const form = screen.getByRole("form", { name: "Log a Weigh-In" });
    fireEvent.change(within(form).getByLabelText("Date"), { target: { value: "2026-12-08" } });
    await user.type(within(form).getByLabelText("Weight (kg)"), "79.1");
    await user.click(within(form).getByRole("button", { name: "Save Weigh-In" }));

    await waitFor(() => expect(logWeight).toHaveBeenCalledWith({ recorded_date: "2026-12-08", weight_kg: 79.1 }));
  });

  it.each([
    ["", "Enter your weight in kilograms."],
    ["24", "Weight should be between 25 and 300 kg."],
    ["301", "Weight should be between 25 and 300 kg."],
  ])("does not save a weight of %j and says what to fix", async (typed, message) => {
    const user = userEvent.setup();
    await renderLoaded();
    const logWeight = vi.spyOn(apiClient, "logWeight");

    const form = screen.getByRole("form", { name: "Log a Weigh-In" });
    if (typed) await user.type(within(form).getByLabelText("Weight (kg)"), typed);
    await user.click(within(form).getByRole("button", { name: "Save Weigh-In" }));

    expect(await within(form).findByText(message)).toBeInTheDocument();
    expect(logWeight).not.toHaveBeenCalled();
  });

  it("does not save a weigh-in dated in the future", async () => {
    const user = userEvent.setup();
    await renderLoaded();
    const logWeight = vi.spyOn(apiClient, "logWeight");

    const form = screen.getByRole("form", { name: "Log a Weigh-In" });
    fireEvent.change(within(form).getByLabelText("Date"), { target: { value: "2026-12-20" } });
    await user.type(within(form).getByLabelText("Weight (kg)"), "78");
    await user.click(within(form).getByRole("button", { name: "Save Weigh-In" }));

    expect(await within(form).findByText("Weigh-ins can't be dated in the future.")).toBeInTheDocument();
    expect(logWeight).not.toHaveBeenCalled();
  });

  it("keeps what was typed and shows a friendly message when saving fails", async () => {
    const user = userEvent.setup();
    const { listWeights } = await renderLoaded();
    vi.spyOn(apiClient, "logWeight").mockRejectedValue(new ApiClientError(0, "NETWORK_ERROR", "We couldn't reach WalkWise. Check your connection and try again."));

    const form = screen.getByRole("form", { name: "Log a Weigh-In" });
    await user.type(within(form).getByLabelText("Weight (kg)"), "78.1");
    await user.click(within(form).getByRole("button", { name: "Save Weigh-In" }));

    expect(await within(form).findByRole("alert")).toHaveTextContent("We couldn't reach WalkWise");
    expect(within(form).getByLabelText("Weight (kg)")).toHaveValue(78.1);
    expect(listWeights).toHaveBeenCalledTimes(1);
  });

  it("re-runs an active what-if against the refreshed forecast after saving", async () => {
    const user = userEvent.setup();
    const simulate = vi.spyOn(apiClient, "simulateForecast").mockResolvedValue(SIM_ONE_WALK);
    await renderLoaded();
    fireEvent.change(walksSlider(), { target: { value: "1" } });
    await screen.findByText("+95 kcal/day");
    vi.spyOn(apiClient, "logWeight").mockResolvedValue(weighIn("w6", 0, 78.1, 78.8));

    const form = screen.getByRole("form", { name: "Log a Weigh-In" });
    await user.type(within(form).getByLabelText("Weight (kg)"), "78.1");
    await user.click(within(form).getByRole("button", { name: "Save Weigh-In" }));

    await waitFor(() => expect(simulate).toHaveBeenCalledTimes(2));
  });
});

describe("Recent Weigh-In History", () => {
  it("deletes a weigh-in and reloads the history and the forecast", async () => {
    const user = userEvent.setup();
    const { listWeights, getForecast } = await renderLoaded();
    const deleteWeight = vi.spyOn(apiClient, "deleteWeight").mockResolvedValue(undefined);
    listWeights.mockResolvedValue({ logs: WEIGH_INS.slice(0, 4), current_trend_weight_kg: 79.1 });

    await user.click(screen.getByRole("button", { name: "Delete weigh-in from Thu 10 Dec" }));

    await waitFor(() => expect(deleteWeight).toHaveBeenCalledWith("w5"));
    await waitFor(() => expect(listWeights).toHaveBeenCalledTimes(2));
    expect(getForecast).toHaveBeenCalledTimes(2);
    const history = screen.getByRole("region", { name: "Recent Weigh-In History" });
    await waitFor(() => expect(within(history).getAllByRole("listitem")).toHaveLength(4));
    expect(await screen.findByText(/Weigh-in removed/)).toBeInTheDocument();
  });

  it("shows a friendly message and keeps the entry when deleting fails", async () => {
    const user = userEvent.setup();
    const { listWeights } = await renderLoaded();
    vi.spyOn(apiClient, "deleteWeight").mockRejectedValue(new ApiClientError(404, "WEIGHT_LOG_NOT_FOUND", "Weight log not found."));

    await user.click(screen.getByRole("button", { name: "Delete weigh-in from Thu 10 Dec" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Weight log not found.");
    expect(within(screen.getByRole("region", { name: "Recent Weigh-In History" })).getAllByRole("listitem")).toHaveLength(5);
    expect(listWeights).toHaveBeenCalledTimes(1);
  });

  it("previews the ten newest weigh-ins and reveals older ones on request", async () => {
    const user = userEvent.setup();
    const many = Array.from({ length: 14 }, (_, index) => weighIn(`m${index}`, index - 13, 80 - index * 0.1, 80 - index * 0.1));
    await renderLoaded({ logs: many, current_trend_weight_kg: 78.8 });

    const history = screen.getByRole("region", { name: "Recent Weigh-In History" });
    expect(within(history).getAllByRole("listitem")).toHaveLength(10);
    await user.click(within(history).getByRole("button", { name: "Show 4 older weigh-ins" }));
    expect(within(history).getAllByRole("listitem")).toHaveLength(14);
  });
});

describe("copy hygiene", () => {
  it("keeps technical and clinical terms off the page, including with a what-if running", async () => {
    vi.spyOn(apiClient, "simulateForecast").mockResolvedValue({ ...SIM_ONE_WALK, safety_note: SAFETY_NOTE });
    await renderLoaded(WEIGHTS, { ...BASELINE, estimated_goal_date: "2027-03-14" });
    fireEvent.change(walksSlider(), { target: { value: "1" } });
    await screen.findByText("+95 kcal/day");

    const text = document.body.textContent ?? "";
    for (const pattern of FORBIDDEN_COPY) expect(text).not.toMatch(pattern);
    const chartLabel = screen.getByRole("img", { name: /Weight forecast chart/ }).getAttribute("aria-label") ?? "";
    for (const pattern of FORBIDDEN_COPY) expect(chartLabel).not.toMatch(pattern);
  });
});

describe("ForecastChart", () => {
  function chartMarkup(history: WeightLog[], forecast: WeightForecast, target = forecast.target_weight_kg) {
    const { container } = render(<ForecastChart history={history} forecast={forecast} targetWeightKg={target} />);
    return container;
  }

  it("describes the trend and the 12-week forecast for assistive technology", () => {
    chartMarkup(WEIGH_INS, BASELINE);

    const chart = screen.getByRole("img", { name: /Weight forecast chart/ });
    const label = chart.getAttribute("aria-label") ?? "";
    expect(label).toContain("78.9 kg");
    expect(label).toContain("76.5 kg");
    expect(label).toContain("72.0 kg");
  });

  it("plots dots, a trend line, the pace line, the band, the projection, the goal line and the axis labels", () => {
    const container = chartMarkup(WEIGH_INS, simulated(-0.4, 190.4));

    expect(container.querySelectorAll("circle.chart-dot")).toHaveLength(5);
    expect(container.querySelector("path.chart-trend")).not.toBeNull();
    expect(container.querySelector("path.chart-baseline")).not.toBeNull();
    expect(container.querySelector("path.chart-band")).not.toBeNull();
    expect(container.querySelector("path.chart-projection")).not.toBeNull();
    expect(container.querySelector("circle.chart-endpoint")).not.toBeNull();
    expect(container.querySelector("line.chart-today")).not.toBeNull();
    expect(container.querySelector("line.chart-goal")).not.toBeNull();
    expect(container.querySelectorAll("line.chart-grid").length).toBeGreaterThanOrEqual(3);

    const text = container.textContent ?? "";
    for (const label of ["Today", "Goal: 72.0 kg", "Past", "Now", "+4 wk", "+8 wk", "+12 wk"]) expect(text).toContain(label);
    expect(container.innerHTML).not.toContain("NaN");
    expect(container.innerHTML).not.toContain("Infinity");
  });

  it("draws with no weigh-ins at all and never emits NaN", () => {
    const container = chartMarkup([], COLD_FORECAST);

    expect(container.querySelectorAll("circle.chart-dot")).toHaveLength(0);
    expect(container.querySelector("path.chart-trend")).toBeNull();
    expect(container.querySelector("path.chart-projection")).not.toBeNull();
    expect(container.innerHTML).not.toContain("NaN");
  });

  it("draws a single weigh-in and a perfectly flat forecast without NaN", () => {
    const flat = forecastOf(curve(78, 0, 0, 0), { target_weight_kg: 78 });
    const container = chartMarkup(WEIGH_INS.slice(0, 1), flat);

    expect(container.querySelectorAll("circle.chart-dot")).toHaveLength(1);
    expect(container.innerHTML).not.toContain("NaN");
    expect(container.querySelectorAll("line.chart-grid").length).toBeGreaterThanOrEqual(2);
  });

  it("leaves room for a goal far below the forecast", () => {
    const container = chartMarkup(WEIGH_INS, BASELINE, 60);

    expect(container.textContent).toContain("Goal: 60.0 kg");
    const goalY = Number(container.querySelector("line.chart-goal")?.getAttribute("y1"));
    expect(goalY).toBeGreaterThan(0);
    expect(goalY).toBeLessThan(Number(container.querySelector("svg")?.getAttribute("viewBox")?.split(" ")[3]));
  });

  it("keeps a weigh-in dated just after the forecast's today on the page", () => {
    const container = chartMarkup([...WEIGH_INS, weighIn("future", 1, 78.2, 78.7)], BASELINE);

    expect(container.innerHTML).not.toContain("NaN");
    for (const dot of Array.from(container.querySelectorAll("circle.chart-dot"))) {
      expect(Number(dot.getAttribute("cx"))).toBeLessThanOrEqual(Number(container.querySelector("line.chart-today")?.getAttribute("x1")));
    }
  });
});
