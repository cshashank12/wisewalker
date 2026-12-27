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
    hasStepsReadPermission: vi.fn(),
    requestStepsReadPermission: vi.fn(),
    readRecentDailySteps: vi.fn(),
    openHealthConnectSettings: vi.fn(),
  };
});

describe("StepsSyncCard", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("stays hidden on web when no steps have been synced from Android yet", async () => {
    vi.mocked(healthConnect.isAndroidNativeApp).mockReturnValue(false);
    vi.spyOn(apiClient, "listSteps").mockResolvedValue({ logs: [], today_steps: 0, last_synced_at: null });

    const { container } = render(<StepsSyncCard />);
    await waitFor(() => expect(apiClient.listSteps).toHaveBeenCalledWith(7));
    expect(container.textContent).toBe("");
  });

  it("shows synced Android steps on web when present", async () => {
    vi.mocked(healthConnect.isAndroidNativeApp).mockReturnValue(false);
    vi.spyOn(apiClient, "listSteps").mockResolvedValue({
      logs: [{ recorded_date: "2026-12-27", steps: 6420, source: "health_connect", synced_at: "2026-12-27T08:30:00Z" }],
      today_steps: 6420,
      last_synced_at: "2026-12-27T08:30:00Z",
    });

    render(<StepsSyncCard />);
    expect(await screen.findByTestId("daily-steps-count")).toHaveTextContent("6,420 steps");
    expect(screen.getByText(/Synced from WalkWise on Android/i)).toBeInTheDocument();
  });

  it("connects to Health Connect on Android, reads steps, and syncs them to the API", async () => {
    vi.mocked(healthConnect.isAndroidNativeApp).mockReturnValue(true);
    vi.mocked(healthConnect.checkHealthConnectAvailability).mockResolvedValue({ isNativeAndroid: true, available: true });
    vi.mocked(healthConnect.hasStepsReadPermission).mockResolvedValue(false);
    vi.mocked(healthConnect.requestStepsReadPermission).mockResolvedValue(true);
    vi.mocked(healthConnect.readRecentDailySteps).mockResolvedValue([
      { recorded_date: "2026-12-26", steps: 4800, source: "health_connect" },
      { recorded_date: "2026-12-27", steps: 5300, source: "health_connect" },
    ]);
    vi.spyOn(apiClient, "listSteps").mockResolvedValue({ logs: [], today_steps: 0, last_synced_at: null });
    const syncSpy = vi.spyOn(apiClient, "syncSteps").mockResolvedValue({
      synced_count: 2,
      today_steps: 5300,
      last_synced_at: "2026-12-27T09:00:00Z",
      logs: [
        { recorded_date: "2026-12-26", steps: 4800, source: "health_connect", synced_at: "2026-12-27T09:00:00Z" },
        { recorded_date: "2026-12-27", steps: 5300, source: "health_connect", synced_at: "2026-12-27T09:00:00Z" },
      ],
    });

    render(<StepsSyncCard />);
    const connectBtn = await screen.findByRole("button", { name: /Connect Health Connect/i });
    await userEvent.setup().click(connectBtn);

    await waitFor(() => expect(syncSpy).toHaveBeenCalledTimes(1));
    expect(await screen.findByTestId("daily-steps-count")).toHaveTextContent("5,300 steps");
    expect(screen.getByText(/Synced 2 days from Health Connect/i)).toBeInTheDocument();
  });

  it("offers Health Settings when permission is denied on Android", async () => {
    vi.mocked(healthConnect.isAndroidNativeApp).mockReturnValue(true);
    vi.mocked(healthConnect.checkHealthConnectAvailability).mockResolvedValue({ isNativeAndroid: true, available: true });
    vi.mocked(healthConnect.hasStepsReadPermission).mockResolvedValue(false);
    vi.mocked(healthConnect.requestStepsReadPermission).mockResolvedValue(false);
    vi.spyOn(apiClient, "listSteps").mockResolvedValue({ logs: [], today_steps: 0, last_synced_at: null });

    render(<StepsSyncCard />);
    await userEvent.setup().click(await screen.findByRole("button", { name: /Connect Health Connect/i }));

    expect(await screen.findByText(/Step permission wasn't granted/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Health Settings/i })).toBeInTheDocument();
  });
});
