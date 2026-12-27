import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { apiClient } from "../api/client";
import { StepsSyncCard } from "../components/StepsSyncCard";
import * as healthConnect from "../lib/healthConnect";

vi.mock("../lib/healthConnect", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/healthConnect")>();
  return {
    ...actual,
    isAndroidNativeApp: vi.fn(),
    checkHealthConnectAvailability: vi.fn(),
    getGrantedHealthTypes: vi.fn(),
    requestHealthReadPermissions: vi.fn(),
    readHealthConnectSnapshot: vi.fn(),
    openHealthConnectSettings: vi.fn(),
  };
});

describe("StepsSyncCard", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("shows a friendly Android Connect note on web when no data has been synced yet", async () => {
    vi.mocked(healthConnect.isAndroidNativeApp).mockReturnValue(false);
    vi.spyOn(apiClient, "getDailyHealth").mockResolvedValue({
      logs: [],
      today: null,
      recent_avg_speed_kmh: null,
      last_synced_at: null,
    });

    render(<StepsSyncCard />);
    expect(await screen.findByRole("heading", { name: /Google Health Steps & Ladder/i })).toBeInTheDocument();
    expect(screen.getByText(/browsers cannot read it directly/i)).toBeInTheDocument();
  });

  it("shows synced Android steps, floors, distance, active kcal, and ladders on web", async () => {
    const hours = Array.from({ length: 24 }, (_, idx) => (idx === 9 ? 1400 : 0));
    vi.mocked(healthConnect.isAndroidNativeApp).mockReturnValue(false);
    vi.spyOn(apiClient, "getDailyHealth").mockResolvedValue({
      logs: [
        {
          recorded_date: "2026-12-26",
          steps: 5100,
          floors_climbed: 4,
          distance_meters: 3800,
          active_kcal: 190,
          avg_speed_kmh: 4.8,
          hourly_steps: null,
          source: "health_connect",
          synced_at: "2026-12-27T08:30:00Z",
        },
        {
          recorded_date: "2026-12-27",
          steps: 6420,
          floors_climbed: 7,
          distance_meters: 4850,
          active_kcal: 245,
          avg_speed_kmh: 5.3,
          hourly_steps: hours,
          source: "health_connect",
          synced_at: "2026-12-27T08:30:00Z",
        },
      ],
      today: {
        recorded_date: "2026-12-27",
        steps: 6420,
        floors_climbed: 7,
        distance_meters: 4850,
        active_kcal: 245,
        avg_speed_kmh: 5.3,
        hourly_steps: hours,
        source: "health_connect",
        synced_at: "2026-12-27T08:30:00Z",
      },
      recent_avg_speed_kmh: 5.1,
      last_synced_at: "2026-12-27T08:30:00Z",
    });

    render(<StepsSyncCard />);
    expect(await screen.findByTestId("daily-steps-count")).toHaveTextContent("6,420 steps");
    expect(screen.getByTestId("daily-floors-count")).toHaveTextContent("7");
    expect(screen.getByTestId("daily-distance")).toHaveTextContent("4.85 km");
    expect(screen.getByTestId("daily-active-kcal")).toHaveTextContent("245 kcal");
    expect(screen.getByText(/7-day step ladder/i)).toBeInTheDocument();
    expect(screen.getByText(/Hourly steps today/i)).toBeInTheDocument();
    expect(screen.getByText(/5\.1 km\/h/i)).toBeInTheDocument();
  });

  it("connects to Health Connect on Android, reads full metrics & workouts, and syncs them", async () => {
    const onSynced = vi.fn();
    vi.mocked(healthConnect.isAndroidNativeApp).mockReturnValue(true);
    vi.mocked(healthConnect.checkHealthConnectAvailability).mockResolvedValue({ isNativeAndroid: true, available: true });
    vi.mocked(healthConnect.getGrantedHealthTypes).mockResolvedValue([]);
    vi.mocked(healthConnect.requestHealthReadPermissions).mockResolvedValue([
      "steps",
      "distance",
      "calories",
      "flightsClimbed",
      "workouts",
    ]);
    vi.mocked(healthConnect.readHealthConnectSnapshot).mockResolvedValue({
      entries: [
        {
          recorded_date: "2026-12-27",
          steps: 5300,
          floors_climbed: 5,
          distance_meters: 4100,
          active_kcal: 205,
          hourly_steps: Array.from({ length: 24 }, () => 200),
          source: "health_connect",
        },
      ],
      workouts: [
        {
          platform_id: "w-1",
          workout_type: "walking",
          duration_min: 18,
          distance_meters: 1620,
          kcal: 88,
          started_at: "2026-12-27T07:00:00Z",
          ended_at: "2026-12-27T07:18:00Z",
        },
      ],
      grantedTypes: ["steps", "distance", "calories", "flightsClimbed", "workouts"],
    });
    vi.spyOn(apiClient, "getDailyHealth").mockResolvedValue({
      logs: [],
      today: null,
      recent_avg_speed_kmh: null,
      last_synced_at: null,
    });
    const syncSpy = vi.spyOn(apiClient, "syncDailyHealth").mockResolvedValue({
      synced_days: 1,
      workouts_imported: 1,
      workouts_skipped: 0,
      today: {
        recorded_date: "2026-12-27",
        steps: 5300,
        floors_climbed: 5,
        distance_meters: 4100,
        active_kcal: 205,
        avg_speed_kmh: 5.4,
        hourly_steps: Array.from({ length: 24 }, () => 200),
        source: "health_connect",
        synced_at: "2026-12-27T09:00:00Z",
      },
      logs: [
        {
          recorded_date: "2026-12-27",
          steps: 5300,
          floors_climbed: 5,
          distance_meters: 4100,
          active_kcal: 205,
          avg_speed_kmh: 5.4,
          hourly_steps: Array.from({ length: 24 }, () => 200),
          source: "health_connect",
          synced_at: "2026-12-27T09:00:00Z",
        },
      ],
      recent_avg_speed_kmh: 5.4,
      last_synced_at: "2026-12-27T09:00:00Z",
    });

    render(<StepsSyncCard onSynced={onSynced} />);
    await userEvent.setup().click(await screen.findByRole("button", { name: /Connect Health Connect/i }));

    await waitFor(() => expect(syncSpy).toHaveBeenCalledTimes(1));
    expect(await screen.findByText(/1 new walk from Health Connect/i)).toBeInTheDocument();
    expect(onSynced).toHaveBeenCalledTimes(1);
  });

  it("offers Health Settings when permission is denied on Android", async () => {
    vi.mocked(healthConnect.isAndroidNativeApp).mockReturnValue(true);
    vi.mocked(healthConnect.checkHealthConnectAvailability).mockResolvedValue({ isNativeAndroid: true, available: true });
    vi.mocked(healthConnect.getGrantedHealthTypes).mockResolvedValue([]);
    vi.mocked(healthConnect.requestHealthReadPermissions).mockResolvedValue([]);
    vi.spyOn(apiClient, "getDailyHealth").mockResolvedValue({
      logs: [],
      today: null,
      recent_avg_speed_kmh: null,
      last_synced_at: null,
    });

    render(<StepsSyncCard />);
    await userEvent.setup().click(await screen.findByRole("button", { name: /Connect Health Connect/i }));

    expect(await screen.findByText(/permission wasn't granted/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Health Settings/i })).toBeInTheDocument();
  });
});
