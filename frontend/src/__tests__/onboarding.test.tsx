import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ApiClientError, apiClient } from "../api/client";
import type { AuthResponse, AuthUser, GuidanceToday, Profile, ProfileInput, WeightForecast, WeightLogsResponse } from "../api/types";
import App, { ROUTER_FUTURE_FLAGS } from "../App";

const NEW_USER: AuthUser = { id: "u1", email: "aarav@example.com", has_profile: false };
const ONBOARDED_USER: AuthUser = { ...NEW_USER, has_profile: true };

const SAVED_PROFILE: Profile = {
  display_name: "Aarav",
  age: 36,
  sex: "male",
  height_cm: 172,
  starting_weight_kg: 78,
  target_weight_kg: 72,
  primary_goal: "post_meal_balance",
  lifestyle_level: "sedentary",
  breakfast_time: "07:45",
  lunch_time: "12:50",
  dinner_time: "19:30",
  unit_system: "metric",
  updated_at: "2026-12-09T08:00:00Z",
  bmr: 1700,
  tdee: 2040,
  age_target_brisk_kmh: 5.6,
};

/** What the real Today page loads once a member lands on /today; these tests only care that it arrives. */
const TODAY_GUIDANCE: GuidanceToday = {
  profile_summary: { display_name: "Aarav", age: 36, current_weight_kg: 78, target_weight_kg: 72, primary_goal: "weight_loss", age_target_brisk_kmh: 5.4 },
  daily_windows: [],
  pace_ladder: [],
  weekly_summary: { weekly_goal_pct: 0, active_days_last_7: 0, current_streak_days: 0, sustainability_tier: "starter", pillars: [], simplest_next_win: "Take a ten-minute walk after lunch." },
  science_breakdown: { weekly_met_minutes: 0, who_target_met_minutes: 500, who_optimal_min: 500, who_optimal_max: 1000, pillars: [] },
};

/** What the real Weight Forecast page loads once a member lands on /weight; these tests only care that it arrives. */
const NO_WEIGHT_LOGS: WeightLogsResponse = { logs: [], current_trend_weight_kg: null };
const WEIGHT_FORECAST: WeightForecast = {
  current_trend_weight_kg: 78,
  model_mode: "cold_start",
  recent_exercise_kcal_per_day: 0,
  simulated_extra_kcal_per_day: 0,
  week_4_kg: 77.8,
  week_8_kg: 77.6,
  week_12_kg: 77.4,
  estimated_goal_date: null,
  weekly_points: Array.from({ length: 13 }, (_, week) => ({
    week,
    date: `2026-12-${String(10 + week).padStart(2, "0")}`,
    baseline_kg: 78 - week * 0.05,
    projected_kg: 78 - week * 0.05,
    band_low_kg: 78 - week * 0.05 - 0.1 * week,
    band_high_kg: 78 - week * 0.05 + 0.1 * week,
  })),
  disclaimer: "Informational wellness projection based on your weigh-ins and activity logs — not medical advice.",
  safety_note: null,
  target_weight_kg: 72,
  extra_daily_kcal: 0,
};

const AARAV_PAYLOAD: ProfileInput = {
  display_name: "Aarav",
  age: 36,
  sex: "male",
  height_cm: 172,
  starting_weight_kg: 78,
  target_weight_kg: 72,
  primary_goal: "weight_loss",
  lifestyle_level: "lightly_active",
  breakfast_time: "08:30",
  lunch_time: "13:30",
  dinner_time: "20:00",
  unit_system: "metric",
};

const FORBIDDEN_COPY = [/Framer/i, /FastAPI/i, /React/i, /Vite/i, /SQLAlchemy/i, /PITSS/i, /FITT/i, /EWMA/i, /\bMETs?\b/];

beforeEach(() => {
  vi.spyOn(apiClient, "getGuidanceToday").mockResolvedValue(TODAY_GUIDANCE);
  vi.spyOn(apiClient, "listWeights").mockResolvedValue(NO_WEIGHT_LOGS);
  vi.spyOn(apiClient, "getForecast").mockResolvedValue(WEIGHT_FORECAST);
});

function LocationProbe() {
  return <p data-testid="location">{useLocation().pathname}</p>;
}

function authResponse(user: AuthUser): AuthResponse {
  return { access_token: "a1", refresh_token: "r1", token_type: "bearer", user };
}

function signedOut() {
  vi.spyOn(apiClient, "hasSession").mockReturnValue(false);
}

function signedIn(user: AuthUser) {
  vi.spyOn(apiClient, "hasSession").mockReturnValue(true);
  return vi.spyOn(apiClient, "me").mockResolvedValue(user);
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]} future={ROUTER_FUTURE_FLAGS}>
      <App />
      <LocationProbe />
    </MemoryRouter>,
  );
}

async function expectPath(path: string) {
  await waitFor(() => expect(screen.getByTestId("location").textContent).toBe(path));
}

interface StepOneValues {
  name?: string;
  age?: string;
  sex?: "Male" | "Female" | "Other";
  height?: string;
  weight?: string;
  target?: string;
}

async function fillStepOne(user: ReturnType<typeof userEvent.setup>, values: StepOneValues = {}) {
  const { name = "Aarav", age = "36", sex = "Male", height = "172", weight = "78", target = "72" } = values;
  if (name) await user.type(screen.getByLabelText("Name"), name);
  if (age) await user.type(screen.getByLabelText("Age"), age);
  await user.click(screen.getByRole("radio", { name: sex }));
  if (height) await user.type(screen.getByLabelText("Height (cm)"), height);
  if (weight) await user.type(screen.getByLabelText("Current Weight (kg)"), weight);
  if (target) await user.type(screen.getByLabelText("Target Weight (kg)"), target);
}

describe("onboarding step 1", () => {
  it("asks for a name before moving on", async () => {
    signedIn(NEW_USER);
    const user = userEvent.setup();
    renderAt("/onboarding");

    await screen.findByText("Step 1 of 2");
    await fillStepOne(user, { name: "" });
    await user.click(screen.getByRole("button", { name: "Continue" }));

    expect(await screen.findByText("Tell us what to call you.")).toBeInTheDocument();
    expect(screen.getByLabelText("Name")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText("Name")).toHaveFocus();
    expect(screen.getByText("Step 1 of 2")).toBeInTheDocument();
    expect(screen.queryByText("Step 2 of 2")).not.toBeInTheDocument();
  });

  it("rejects an age below 13 with a friendly message and stays on step 1", async () => {
    signedIn(NEW_USER);
    const user = userEvent.setup();
    renderAt("/onboarding");

    await screen.findByText("Step 1 of 2");
    await fillStepOne(user, { age: "10" });
    await user.click(screen.getByRole("button", { name: "Continue" }));

    expect(await screen.findByText("Please enter a whole-number age between 13 and 110.")).toBeInTheDocument();
    expect(screen.getByText("Step 1 of 2")).toBeInTheDocument();
    expect(screen.getByLabelText("Name")).toHaveValue("Aarav");
  });

  it("flags every empty field at once and clears a message as soon as it is fixed", async () => {
    signedIn(NEW_USER);
    const user = userEvent.setup();
    renderAt("/onboarding");

    await user.click(await screen.findByRole("button", { name: "Continue" }));

    expect(screen.getByText("Tell us what to call you.")).toBeInTheDocument();
    expect(screen.getByText("Please enter a whole-number age between 13 and 110.")).toBeInTheDocument();
    expect(screen.getByText("Choose the option that fits you best.")).toBeInTheDocument();
    expect(screen.getByText("Height should be between 90 and 250 cm.")).toBeInTheDocument();
    expect(screen.getByText("Current weight should be between 25 and 300 kg.")).toBeInTheDocument();
    expect(screen.getByText("Target weight should be between 25 and 300 kg.")).toBeInTheDocument();

    await user.type(screen.getByLabelText("Name"), "A");
    expect(screen.queryByText("Tell us what to call you.")).not.toBeInTheDocument();
  });
});

describe("onboarding wizard", () => {
  it("builds the plan from both steps, saves the full profile and lands on Today", async () => {
    const me = signedIn(NEW_USER);
    const putProfile = vi.spyOn(apiClient, "putProfile").mockImplementation(async () => {
      me.mockResolvedValue(ONBOARDED_USER);
      return SAVED_PROFILE;
    });
    const getProfile = vi.spyOn(apiClient, "getProfile");
    const user = userEvent.setup();
    renderAt("/onboarding");

    await screen.findByText("Step 1 of 2");
    await fillStepOne(user);
    await user.click(screen.getByRole("button", { name: "Continue" }));

    expect(await screen.findByText("Step 2 of 2")).toBeInTheDocument();
    expect(screen.getByLabelText("Breakfast")).toHaveValue("08:30");
    expect(screen.getByLabelText("Lunch")).toHaveValue("13:30");
    expect(screen.getByLabelText("Dinner")).toHaveValue("20:00");
    expect(screen.queryByRole("button", { name: "Save Changes" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("radio", { name: "Steady Weight Loss" }));
    await user.click(screen.getByRole("button", { name: "Build My Daily Plan" }));

    await expectPath("/today");
    expect(putProfile).toHaveBeenCalledTimes(1);
    expect(putProfile).toHaveBeenCalledWith(AARAV_PAYLOAD);
    expect(me).toHaveBeenCalledTimes(2);
    expect(getProfile).not.toHaveBeenCalled();
    expect(await screen.findByRole("heading", { name: /Your daily plan/ })).toBeInTheDocument();
  });

  it("asks for a goal before saving", async () => {
    signedIn(NEW_USER);
    const putProfile = vi.spyOn(apiClient, "putProfile");
    const user = userEvent.setup();
    renderAt("/onboarding");

    await screen.findByText("Step 1 of 2");
    await fillStepOne(user);
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.click(await screen.findByRole("button", { name: "Build My Daily Plan" }));

    expect(await screen.findByText("Pick the goal that matters most to you.")).toBeInTheDocument();
    expect(putProfile).not.toHaveBeenCalled();
    expect(screen.getByTestId("location").textContent).toBe("/onboarding");
  });

  it("keeps step 1 answers when going back and sends decimal weights and edited meal times", async () => {
    const me = signedIn(NEW_USER);
    const putProfile = vi.spyOn(apiClient, "putProfile").mockImplementation(async () => {
      me.mockResolvedValue(ONBOARDED_USER);
      return SAVED_PROFILE;
    });
    const user = userEvent.setup();
    renderAt("/onboarding");

    await screen.findByText("Step 1 of 2");
    await fillStepOne(user, { sex: "Other", weight: "78.5" });
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.click(await screen.findByRole("radio", { name: "Build a Daily Habit" }));
    await user.click(screen.getByRole("radio", { name: "Moderately Active" }));
    await user.click(screen.getByRole("button", { name: "Back" }));

    expect(await screen.findByText("Step 1 of 2")).toBeInTheDocument();
    expect(screen.getByLabelText("Name")).toHaveValue("Aarav");
    expect(screen.getByLabelText("Current Weight (kg)")).toHaveValue(78.5);
    expect(screen.getByRole("radio", { name: "Other" })).toBeChecked();

    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(await screen.findByRole("radio", { name: "Build a Daily Habit" })).toBeChecked();
    await user.clear(screen.getByLabelText("Lunch"));
    await user.click(screen.getByRole("button", { name: "Build My Daily Plan" }));

    await expectPath("/today");
    expect(putProfile).toHaveBeenCalledWith({
      ...AARAV_PAYLOAD,
      sex: "other",
      starting_weight_kg: 78.5,
      primary_goal: "daily_habit",
      lifestyle_level: "moderately_active",
      lunch_time: "13:30",
    });
  });

  it("shows a friendly message and stays put when the plan cannot be saved", async () => {
    signedIn(NEW_USER);
    const putProfile = vi
      .spyOn(apiClient, "putProfile")
      .mockRejectedValueOnce(new ApiClientError(0, "NETWORK_ERROR", "We couldn't reach WalkWise. Check your connection and try again."));
    const user = userEvent.setup();
    renderAt("/onboarding");

    await screen.findByText("Step 1 of 2");
    await fillStepOne(user);
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.click(await screen.findByRole("radio", { name: "Steady Weight Loss" }));
    await user.click(screen.getByRole("button", { name: "Build My Daily Plan" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("We couldn't reach WalkWise. Check your connection and try again.");
    expect(screen.getByTestId("location").textContent).toBe("/onboarding");
    expect(screen.getByRole("button", { name: "Build My Daily Plan" })).toBeEnabled();
    expect(putProfile).toHaveBeenCalledTimes(1);
  });

  it("explains when the plan was saved but the account could not be refreshed, and succeeds on retry", async () => {
    const me = signedIn(NEW_USER);
    vi.spyOn(apiClient, "putProfile").mockResolvedValue(SAVED_PROFILE);
    const user = userEvent.setup();
    renderAt("/onboarding");

    await screen.findByText("Step 1 of 2");
    await fillStepOne(user);
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.click(await screen.findByRole("radio", { name: "Steady Weight Loss" }));

    me.mockRejectedValueOnce(new ApiClientError(0, "NETWORK_ERROR", "offline"));
    await user.click(screen.getByRole("button", { name: "Build My Daily Plan" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Your details were saved, but we couldn't finish loading your plan.");
    expect(screen.getByTestId("location").textContent).toBe("/onboarding");

    me.mockResolvedValue(ONBOARDED_USER);
    await user.click(screen.getByRole("button", { name: "Build My Daily Plan" }));
    await expectPath("/today");
  });
});

describe("editing the profile", () => {
  it("opens from the profile pill with every saved answer filled in", async () => {
    signedIn(ONBOARDED_USER);
    const getProfile = vi.spyOn(apiClient, "getProfile").mockResolvedValue(SAVED_PROFILE);
    const user = userEvent.setup();
    renderAt("/today");

    await user.click(await screen.findByRole("link", { name: /Your profile/ }));
    await expectPath("/onboarding");

    await waitFor(() => expect(screen.getByLabelText("Name")).toHaveValue("Aarav"));
    expect(getProfile).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText("Age")).toHaveValue(36);
    expect(screen.getByRole("radio", { name: "Male" })).toBeChecked();
    expect(screen.getByLabelText("Height (cm)")).toHaveValue(172);
    expect(screen.getByLabelText("Current Weight (kg)")).toHaveValue(78);
    expect(screen.getByLabelText("Target Weight (kg)")).toHaveValue(72);

    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(await screen.findByRole("radio", { name: "Balance After Meals" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "Mostly Seated" })).toBeChecked();
    expect(screen.getByLabelText("Breakfast")).toHaveValue("07:45");
    expect(screen.getByLabelText("Lunch")).toHaveValue("12:50");
    expect(screen.getByLabelText("Dinner")).toHaveValue("19:30");
    expect(screen.queryByRole("button", { name: "Build My Daily Plan" })).not.toBeInTheDocument();
  });

  it("saves edits as a complete profile and returns to Today", async () => {
    signedIn(ONBOARDED_USER);
    vi.spyOn(apiClient, "getProfile").mockResolvedValue(SAVED_PROFILE);
    const putProfile = vi.spyOn(apiClient, "putProfile").mockResolvedValue({ ...SAVED_PROFILE, age: 37 });
    const user = userEvent.setup();
    renderAt("/onboarding");

    await waitFor(() => expect(screen.getByLabelText("Name")).toHaveValue("Aarav"));
    await user.clear(screen.getByLabelText("Age"));
    await user.type(screen.getByLabelText("Age"), "37");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.click(await screen.findByRole("radio", { name: "Boost Stamina" }));
    await user.click(screen.getByRole("button", { name: "Save Changes" }));

    await expectPath("/today");
    expect(putProfile).toHaveBeenCalledWith({
      display_name: "Aarav",
      age: 37,
      sex: "male",
      height_cm: 172,
      starting_weight_kg: 78,
      target_weight_kg: 72,
      primary_goal: "cardio_stamina",
      lifestyle_level: "sedentary",
      breakfast_time: "07:45",
      lunch_time: "12:50",
      dinner_time: "19:30",
      unit_system: "metric",
    });
  });

  it("lets people re-enter their details when the saved ones cannot be loaded", async () => {
    signedIn(ONBOARDED_USER);
    vi.spyOn(apiClient, "getProfile").mockRejectedValue(new ApiClientError(0, "NETWORK_ERROR", "We couldn't reach WalkWise."));
    renderAt("/onboarding");

    expect(await screen.findByRole("alert")).toHaveTextContent("We couldn't load your saved details");
    expect(screen.getByLabelText("Name")).toHaveValue("");
  });
});

describe("landing and sign in", () => {
  it("greets visitors with the promise, a preview badge and the account card", async () => {
    signedOut();
    renderAt("/auth");

    expect(await screen.findByRole("heading", { level: 1, name: /Small daily moves, scientifically timed for your body/ })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: /walk/i })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Sign In" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: "Sign Up" })).toHaveAttribute("aria-selected", "false");
    expect(screen.getByLabelText("Email")).toBeInTheDocument();
    expect(screen.getByLabelText("Password")).toBeInTheDocument();
  });

  it("signs a returning member in and opens Today", async () => {
    signedOut();
    const login = vi.spyOn(apiClient, "login").mockResolvedValue(authResponse(ONBOARDED_USER));
    const user = userEvent.setup();
    renderAt("/auth");

    await user.type(await screen.findByLabelText("Email"), "aarav@example.com");
    await user.type(screen.getByLabelText("Password"), "secret-pass");
    await user.click(screen.getByRole("button", { name: "Sign In" }));

    await expectPath("/today");
    expect(login).toHaveBeenCalledWith("aarav@example.com", "secret-pass");
  });

  it("sends a member without a profile straight to onboarding after signing in", async () => {
    signedOut();
    vi.spyOn(apiClient, "login").mockResolvedValue(authResponse(NEW_USER));
    const user = userEvent.setup();
    renderAt("/auth");

    await user.type(await screen.findByLabelText("Email"), "aarav@example.com");
    await user.type(screen.getByLabelText("Password"), "secret-pass");
    await user.click(screen.getByRole("button", { name: "Sign In" }));

    await expectPath("/onboarding");
    expect(await screen.findByText("Step 1 of 2")).toBeInTheDocument();
  });

  it("creates an account from the Sign Up tab and begins onboarding", async () => {
    signedOut();
    const register = vi.spyOn(apiClient, "register").mockResolvedValue(authResponse(NEW_USER));
    const user = userEvent.setup();
    renderAt("/auth");

    await user.click(await screen.findByRole("tab", { name: "Sign Up" }));
    expect(screen.getByRole("tab", { name: "Sign Up" })).toHaveAttribute("aria-selected", "true");
    await user.type(screen.getByLabelText("Email"), "aarav@example.com");
    await user.type(screen.getByLabelText("Password"), "secret-pass");
    await user.click(screen.getByRole("button", { name: "Create My Account" }));

    await expectPath("/onboarding");
    expect(register).toHaveBeenCalledWith("aarav@example.com", "secret-pass");
  });

  it("checks the email and password before contacting the server", async () => {
    signedOut();
    const register = vi.spyOn(apiClient, "register");
    const user = userEvent.setup();
    renderAt("/auth");

    await user.click(await screen.findByRole("tab", { name: "Sign Up" }));
    await user.type(screen.getByLabelText("Email"), "not-an-email");
    await user.type(screen.getByLabelText("Password"), "short");
    await user.click(screen.getByRole("button", { name: "Create My Account" }));

    expect(await screen.findByText("Enter a valid email address.")).toBeInTheDocument();
    expect(screen.getByText("Use at least 8 characters for your password.")).toBeInTheDocument();
    expect(screen.getByLabelText("Email")).toHaveFocus();
    expect(register).not.toHaveBeenCalled();
  });

  it("shows the server's friendly message when sign in is refused", async () => {
    signedOut();
    vi.spyOn(apiClient, "login").mockRejectedValue(new ApiClientError(401, "INVALID_CREDENTIALS", "Incorrect email or password."));
    const user = userEvent.setup();
    renderAt("/auth");

    await user.type(await screen.findByLabelText("Email"), "aarav@example.com");
    await user.type(screen.getByLabelText("Password"), "wrong-pass");
    await user.click(screen.getByRole("button", { name: "Sign In" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Incorrect email or password.");
    expect(screen.getByTestId("location").textContent).toBe("/auth");
    expect(screen.getByRole("button", { name: "Sign In" })).toBeEnabled();
  });

  it("signs out from the navigation and returns to the landing page", async () => {
    signedIn(ONBOARDED_USER);
    const user = userEvent.setup();
    renderAt("/today");

    await user.click(await screen.findByRole("button", { name: "Sign Out" }));

    await expectPath("/auth");
    expect(await screen.findByLabelText("Email")).toBeInTheDocument();
  });
});

describe("route guards", () => {
  it.each(["/", "/today", "/pace", "/moves", "/weight", "/onboarding", "/nowhere"])("sends a signed-out visitor from %s to /auth", async (path) => {
    signedOut();
    renderAt(path);

    await expectPath("/auth");
    expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent("Small daily moves");
  });

  it.each(["/", "/auth", "/today", "/pace", "/moves", "/weight"])("keeps a member without a profile on /onboarding instead of %s", async (path) => {
    signedIn(NEW_USER);
    renderAt(path);

    await expectPath("/onboarding");
    expect(await screen.findByText("Step 1 of 2")).toBeInTheDocument();
  });

  it.each(["/", "/auth", "/nowhere"])("sends an onboarded member from %s to /today", async (path) => {
    signedIn(ONBOARDED_USER);
    renderAt(path);

    await expectPath("/today");
    expect(await screen.findByRole("heading", { name: /Your daily plan/ })).toBeInTheDocument();
  });

  it("opens the Weight Forecast page at /weight for an onboarded member", async () => {
    signedIn(ONBOARDED_USER);
    renderAt("/weight");

    expect(await screen.findByRole("heading", { level: 1, name: /Weight Forecast/ })).toBeInTheDocument();
    expect(await screen.findByRole("list", { name: "Projected weight" })).toBeInTheDocument();
    expect(screen.getByTestId("location").textContent).toBe("/weight");
    expect(screen.getByRole("navigation", { name: "Main navigation" })).toBeInTheDocument();
  });

  it("waits for a stored session to be checked instead of flashing the sign-in page", async () => {
    vi.spyOn(apiClient, "hasSession").mockReturnValue(true);
    let finish: (user: AuthUser) => void = () => {};
    vi.spyOn(apiClient, "me").mockReturnValue(new Promise<AuthUser>((resolve) => (finish = resolve)));
    renderAt("/weight");

    expect(screen.getByRole("status")).toHaveTextContent("Getting your day ready");
    expect(screen.getByTestId("location").textContent).toBe("/weight");

    finish(ONBOARDED_USER);
    expect(await screen.findByRole("heading", { level: 1, name: /Weight Forecast/ })).toBeInTheDocument();
    expect(screen.getByTestId("location").textContent).toBe("/weight");
  });

  it("shows only a slim brand bar, not the full navigation, until the profile exists", async () => {
    signedIn(NEW_USER);
    renderAt("/onboarding");

    await screen.findByText("Step 1 of 2");
    expect(screen.queryByRole("navigation", { name: "Main navigation" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sign Out" })).toBeInTheDocument();
  });
});

describe("copy hygiene", () => {
  it("keeps technical terms out of the landing page and both onboarding steps", async () => {
    signedOut();
    const landing = renderAt("/auth");
    await screen.findByLabelText("Email");
    const landingText = document.body.textContent ?? "";
    landing.unmount();

    signedIn(NEW_USER);
    const user = userEvent.setup();
    renderAt("/onboarding");
    await screen.findByText("Step 1 of 2");
    const stepOneText = document.body.textContent ?? "";
    await fillStepOne(user);
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await screen.findByText("Step 2 of 2");
    const stepTwoText = document.body.textContent ?? "";

    for (const text of [landingText, stepOneText, stepTwoText]) {
      expect(text.length).toBeGreaterThan(100);
      for (const term of FORBIDDEN_COPY) expect(text).not.toMatch(term);
    }
  });
});
