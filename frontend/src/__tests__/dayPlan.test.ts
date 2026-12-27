import { describe, expect, it } from "vitest";

import type { DailyWindow, TimingTag } from "../api/types";
import { inferAfterMealTimingTag, inferCurrentTimingTag, minutesOfDay, toQuickLogInput, type PlannedMove } from "../lib/dayPlan";

function at(hhmm: string): number {
  const [hours, minutes] = hhmm.split(":").map(Number);
  return (hours ?? 0) * 60 + (minutes ?? 0);
}

function slot(timingTag: TimingTag, scheduledTime: string): DailyWindow {
  return {
    id: timingTag,
    timing_tag: timingTag,
    window_label: timingTag,
    scheduled_time: scheduledTime,
    featured: false,
    exercise_slug: "walk_steady",
    exercise_name: "Steady Walk",
    duration_min: 10,
    target_speed_kmh: 4.5,
    estimated_kcal: 40,
    talk_test_cue: "Comfortable pace",
    why_it_helps: "Helps.",
    status: "upcoming",
  };
}

/** An early riser: breakfast 6:30, lunch 11:45, dinner 18:30 (windows 15 minutes later). */
const EARLY_PLAN = [slot("post_breakfast", "06:45"), slot("post_lunch", "12:00"), slot("desk_break", "14:45"), slot("post_dinner", "18:45")];

describe("After Meal follows the clock", () => {
  it.each([
    ["07:30", "post_breakfast"],
    ["09:30", "post_breakfast"],
    ["11:00", "post_breakfast"],
    ["12:30", "post_lunch"],
    ["13:45", "post_lunch"],
    ["16:30", "post_lunch"],
    ["17:30", "post_dinner"],
    ["21:00", "post_dinner"],
    ["00:30", "post_dinner"],
  ] as const)("at %s on the standard plan it means %s", (clock, expected) => {
    expect(inferAfterMealTimingTag(undefined, at(clock))).toBe(expected);
  });

  it("uses the person's own meal windows when they are known", () => {
    expect(inferAfterMealTimingTag(undefined, at("10:00"))).toBe("post_breakfast");
    expect(inferAfterMealTimingTag(EARLY_PLAN, at("10:00"))).toBe("post_lunch");
    expect(inferAfterMealTimingTag(EARLY_PLAN, at("16:30"))).toBe("post_dinner");
  });

  it("reads the person's own clock by default", () => {
    expect(minutesOfDay(new Date(2026, 11, 10, 9, 30))).toBe(at("09:30"));
  });
});

describe("a move started now joins the open window of the plan", () => {
  it.each([
    ["08:20", "post_breakfast"],
    ["10:10", "post_breakfast"],
    ["11:30", "other"],
    ["13:20", "post_lunch"],
    ["13:50", "post_lunch"],
    ["15:30", "desk_break"],
    ["16:40", "desk_break"],
    ["19:50", "post_dinner"],
    ["21:40", "post_dinner"],
    ["23:30", "other"],
    ["05:00", "other"],
  ] as const)("at %s on the standard plan it is %s", (clock, expected) => {
    expect(inferCurrentTimingTag(undefined, at(clock))).toBe(expected);
  });

  it("follows the windows in the person's own plan", () => {
    expect(inferCurrentTimingTag(EARLY_PLAN, at("12:20"))).toBe("post_lunch");
    expect(inferCurrentTimingTag(undefined, at("12:20"))).toBe("other");
    expect(inferCurrentTimingTag(EARLY_PLAN, at("14:50"))).toBe("desk_break");
    expect(inferCurrentTimingTag(EARLY_PLAN, at("19:30"))).toBe("post_dinner");
  });

  it("handles a dinner window that runs past midnight", () => {
    const lateDinner = [slot("post_lunch", "13:45"), slot("post_dinner", "00:05")];
    expect(inferCurrentTimingTag(lateDinner, at("23:50"))).toBe("post_dinner");
    expect(inferCurrentTimingTag(lateDinner, at("00:30"))).toBe("post_dinner");
    expect(inferAfterMealTimingTag(lateDinner, at("23:30"))).toBe("post_dinner");
  });
});

describe("one-tap logs", () => {
  it("never send a guessed step rhythm: cadence is kept for what a sensor really measures", () => {
    const move: PlannedMove = {
      slug: "walk_brisk",
      name: "Brisk Walk",
      category: "walk",
      durationMin: 10,
      speedKmh: 5.4,
      estimatedKcal: 55.9,
      talkTestCue: "Can speak sentences, can't sing",
      timingTag: "post_lunch",
    };
    expect(toQuickLogInput(move, "web-quick-1")).toMatchObject({ speed_kmh: 5.4, cadence_spm: null, timing_tag: "post_lunch" });
  });
});
