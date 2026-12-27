import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  ACCESS_TOKEN_KEY,
  ApiClientError,
  REFRESH_TOKEN_KEY,
  apiClient,
  createApiClient,
  formatLocalClock,
  localTzOffsetMinutes,
  type TokenStorage,
} from "../api/client";

function memoryStorage(initial: Record<string, string> = {}): TokenStorage & { data: Map<string, string> } {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
  };
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function errorBody(code: string, message: string, details: unknown[] = []) {
  return { error: { code, message, details } };
}

const SESSION = { [ACCESS_TOKEN_KEY]: "old-access", [REFRESH_TOKEN_KEY]: "old-refresh" };
const NEW_TOKENS = { access_token: "new-access", refresh_token: "new-refresh", token_type: "bearer" };

/** India Standard Time (UTC+05:30), pinned so request URLs never depend on the machine's time zone. */
const IST_OFFSET_MIN = 330;

function setup(initialStorage: Record<string, string> = SESSION) {
  const fetchImpl = vi.fn<typeof fetch>();
  const storage = memoryStorage(initialStorage);
  const client = createApiClient({ fetchImpl, storage, tzOffsetMinutes: () => IST_OFFSET_MIN });
  return { fetchImpl, storage, client };
}

function callOf(fetchImpl: ReturnType<typeof vi.fn<typeof fetch>>, index: number) {
  const [url, init] = fetchImpl.mock.calls[index] ?? [];
  const headers = new Headers(init?.headers);
  return {
    url: String(url),
    method: init?.method ?? "GET",
    headers,
    body: typeof init?.body === "string" ? (JSON.parse(init.body) as unknown) : undefined,
  };
}

describe("token storage", () => {
  it("uses the documented localStorage keys", () => {
    expect(ACCESS_TOKEN_KEY).toBe("walkwise_access_token");
    expect(REFRESH_TOKEN_KEY).toBe("walkwise_refresh_token");
  });

  it("persists the token pair from login and sends no Authorization header while signing in", async () => {
    const { fetchImpl, storage, client } = setup({});
    const user = { id: "u1", email: "a@b.co", has_profile: false };
    fetchImpl.mockResolvedValueOnce(json(200, { ...NEW_TOKENS, user }));

    await expect(client.login("a@b.co", "secret-pass")).resolves.toMatchObject({ user });

    expect(callOf(fetchImpl, 0)).toMatchObject({
      url: "/api/v1/auth/login",
      method: "POST",
      body: { email: "a@b.co", password: "secret-pass" },
    });
    expect(callOf(fetchImpl, 0).headers.has("Authorization")).toBe(false);
    expect(storage.data.get(ACCESS_TOKEN_KEY)).toBe("new-access");
    expect(storage.data.get(REFRESH_TOKEN_KEY)).toBe("new-refresh");
    expect(client.hasSession()).toBe(true);
  });

  it("clearTokens removes both keys", () => {
    const { storage, client } = setup();
    client.clearTokens();
    expect(storage.data.size).toBe(0);
    expect(client.hasSession()).toBe(false);
  });

  it("defaults to the browser localStorage and global fetch", async () => {
    localStorage.setItem(ACCESS_TOKEN_KEY, "browser-access");
    const globalFetch = vi.fn<typeof fetch>().mockResolvedValue(json(200, { id: "u1", email: "a@b.co", has_profile: true }));
    vi.stubGlobal("fetch", globalFetch);
    try {
      await apiClient.me();
      expect(new Headers(globalFetch.mock.calls[0]?.[1]?.headers).get("Authorization")).toBe("Bearer browser-access");
    } finally {
      vi.unstubAllGlobals();
      localStorage.clear();
    }
  });
});

describe("authorization and the single refresh retry", () => {
  it("attaches the bearer token to authenticated calls", async () => {
    const { fetchImpl, client } = setup();
    fetchImpl.mockResolvedValueOnce(json(200, { id: "u1", email: "a@b.co", has_profile: true }));

    await client.me();

    expect(callOf(fetchImpl, 0)).toMatchObject({ url: "/api/v1/auth/me", method: "GET" });
    expect(callOf(fetchImpl, 0).headers.get("Authorization")).toBe("Bearer old-access");
  });

  it("retries getGuidanceToday exactly once after refreshing on a 401", async () => {
    const { fetchImpl, storage, client } = setup();
    const guidance = { daily_windows: [] };
    fetchImpl
      .mockResolvedValueOnce(json(401, errorBody("INVALID_TOKEN", "Please sign in again.")))
      .mockResolvedValueOnce(json(200, NEW_TOKENS))
      .mockResolvedValueOnce(json(200, guidance));

    await expect(client.getGuidanceToday()).resolves.toEqual(guidance);

    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(callOf(fetchImpl, 0)).toMatchObject({ url: "/api/v1/guidance/today?tz_offset_min=330", method: "GET" });
    expect(callOf(fetchImpl, 0).headers.get("Authorization")).toBe("Bearer old-access");
    expect(callOf(fetchImpl, 1)).toMatchObject({
      url: "/api/v1/auth/refresh",
      method: "POST",
      body: { refresh_token: "old-refresh" },
    });
    expect(callOf(fetchImpl, 1).headers.has("Authorization")).toBe(false);
    expect(callOf(fetchImpl, 2)).toMatchObject({ url: "/api/v1/guidance/today?tz_offset_min=330", method: "GET" });
    expect(callOf(fetchImpl, 2).headers.get("Authorization")).toBe("Bearer new-access");
    expect(storage.data.get(ACCESS_TOKEN_KEY)).toBe("new-access");
    expect(storage.data.get(REFRESH_TOKEN_KEY)).toBe("new-refresh");
  });

  it("does not loop when the retried call is rejected again", async () => {
    const { fetchImpl, client } = setup();
    fetchImpl
      .mockResolvedValueOnce(json(401, errorBody("INVALID_TOKEN", "Please sign in again.")))
      .mockResolvedValueOnce(json(200, NEW_TOKENS))
      .mockResolvedValueOnce(json(401, errorBody("INVALID_TOKEN", "Please sign in again.")));

    await expect(client.getGuidanceToday()).rejects.toMatchObject({ status: 401, code: "INVALID_TOKEN" });
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it("never recurses when the refresh itself fails, and ends the session", async () => {
    const { fetchImpl, storage, client } = setup();
    const expired = vi.fn();
    client.onSessionExpired(expired);
    fetchImpl
      .mockResolvedValueOnce(json(401, errorBody("INVALID_TOKEN", "Please sign in again.")))
      .mockResolvedValueOnce(json(401, errorBody("INVALID_TOKEN", "Refresh token expired.")));

    const failure = await client.getGuidanceToday().catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(ApiClientError);
    expect(failure).toMatchObject({ status: 401, code: "INVALID_TOKEN" });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(storage.data.size).toBe(0);
    expect(expired).toHaveBeenCalledTimes(1);
  });

  it("keeps the session when the refresh fails only because the network is down", async () => {
    const { fetchImpl, storage, client } = setup();
    fetchImpl
      .mockResolvedValueOnce(json(401, errorBody("INVALID_TOKEN", "Please sign in again.")))
      .mockRejectedValueOnce(new TypeError("Failed to fetch"));

    await expect(client.getGuidanceToday()).rejects.toMatchObject({ status: 0, code: "NETWORK_ERROR" });
    expect(storage.data.get(REFRESH_TOKEN_KEY)).toBe("old-refresh");
  });

  it("shares one refresh between concurrent 401s", async () => {
    const { fetchImpl, client } = setup();
    fetchImpl.mockImplementation((input, init) => {
      const url = String(input);
      if (url === "/api/v1/auth/refresh") return Promise.resolve(json(200, NEW_TOKENS));
      const bearer = new Headers(init?.headers).get("Authorization");
      return Promise.resolve(
        bearer === "Bearer new-access" ? json(200, { ok: url }) : json(401, errorBody("INVALID_TOKEN", "Expired.")),
      );
    });

    const [today, profile] = await Promise.all([client.getGuidanceToday(), client.getProfile()]);

    expect(today).toEqual({ ok: "/api/v1/guidance/today?tz_offset_min=330" });
    expect(profile).toEqual({ ok: "/api/v1/profile" });
    const refreshCalls = fetchImpl.mock.calls.filter(([url]) => String(url) === "/api/v1/auth/refresh");
    expect(refreshCalls).toHaveLength(1);
  });

  it("retries without a second refresh when a newer token already exists", async () => {
    const { fetchImpl, storage, client } = setup();
    fetchImpl.mockImplementationOnce(() => {
      storage.data.set(ACCESS_TOKEN_KEY, "rotated-elsewhere");
      return Promise.resolve(json(401, errorBody("INVALID_TOKEN", "Expired.")));
    });
    fetchImpl.mockResolvedValueOnce(json(200, { id: "u1", email: "a@b.co", has_profile: true }));

    await client.me();

    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(callOf(fetchImpl, 1).headers.get("Authorization")).toBe("Bearer rotated-elsewhere");
  });

  it("does not try to refresh a rejected login", async () => {
    const { fetchImpl, client } = setup({});
    fetchImpl.mockResolvedValueOnce(json(401, errorBody("INVALID_CREDENTIALS", "Incorrect email or password.")));

    await expect(client.login("a@b.co", "nope")).rejects.toMatchObject({
      status: 401,
      code: "INVALID_CREDENTIALS",
      message: "Incorrect email or password.",
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("does not try to refresh when there is no refresh token", async () => {
    const { fetchImpl, client } = setup({ [ACCESS_TOKEN_KEY]: "lonely-access" });
    fetchImpl.mockResolvedValueOnce(json(401, errorBody("INVALID_TOKEN", "Please sign in again.")));

    await expect(client.me()).rejects.toMatchObject({ status: 401 });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("refresh() rotates and stores the new pair", async () => {
    const { fetchImpl, storage, client } = setup();
    fetchImpl.mockResolvedValueOnce(json(200, NEW_TOKENS));

    await expect(client.refresh()).resolves.toEqual(NEW_TOKENS);
    expect(storage.data.get(ACCESS_TOKEN_KEY)).toBe("new-access");
    expect(storage.data.get(REFRESH_TOKEN_KEY)).toBe("new-refresh");
  });
});

describe("error parsing", () => {
  it("turns the error envelope into an ApiClientError without refreshing on a 409", async () => {
    const { fetchImpl, client } = setup();
    fetchImpl.mockResolvedValueOnce(
      json(409, errorBody("PROFILE_REQUIRED", "Complete your profile to personalize your plan.", [{ hint: "onboarding" }])),
    );

    const failure = await client.getGuidanceToday().catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(ApiClientError);
    expect(failure).toMatchObject({
      name: "ApiClientError",
      status: 409,
      code: "PROFILE_REQUIRED",
      message: "Complete your profile to personalize your plan.",
      details: [{ hint: "onboarding" }],
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("keeps validation details from a 422", async () => {
    const { fetchImpl, client } = setup();
    const details = [{ loc: ["body", "age"], message: "Input should be >= 13", type: "greater_than_equal" }];
    fetchImpl.mockResolvedValueOnce(json(422, errorBody("VALIDATION_ERROR", "Request validation failed.", details)));

    await expect(
      client.putProfile({
        display_name: "Aarav",
        age: 10,
        sex: "male",
        height_cm: 172,
        starting_weight_kg: 78,
        target_weight_kg: 72,
        primary_goal: "weight_loss",
        lifestyle_level: "sedentary",
      }),
    ).rejects.toMatchObject({ status: 422, code: "VALIDATION_ERROR", details });
  });

  it("falls back to a friendly message when the body is not the standard envelope", async () => {
    const { fetchImpl, client } = setup();
    fetchImpl.mockResolvedValueOnce(new Response("<html>Bad gateway</html>", { status: 502 }));

    await expect(client.getForecast()).rejects.toMatchObject({
      status: 502,
      code: "HTTP_502",
      message: "Something went wrong. Please try again.",
      details: [],
    });
  });

  it("reports a dropped connection as a NETWORK_ERROR", async () => {
    const { fetchImpl, client } = setup();
    fetchImpl.mockRejectedValueOnce(new TypeError("Failed to fetch"));

    await expect(client.getProfile()).rejects.toMatchObject({
      status: 0,
      code: "NETWORK_ERROR",
      message: expect.stringContaining("connection"),
    });
  });
});

describe("endpoint contract", () => {
  const profile = {
    display_name: "Aarav",
    age: 36,
    sex: "male",
    height_cm: 172,
    starting_weight_kg: 78,
    target_weight_kg: 72,
    primary_goal: "weight_loss",
    lifestyle_level: "sedentary",
  } as const;
  const exerciseLog = { exercise_slug: "walk_brisk", duration_min: 10, timing_tag: "post_lunch", external_event_id: "evt-1" } as const;
  const weightLog = { recorded_date: "2026-12-09", weight_kg: 77.4, note: "morning" };
  const simulation = {
    daily_walks_count: 2,
    walk_duration_min: 10,
    walk_speed_kmh: 5.4,
    daily_snacks_count: 1,
    snack_slug: "stair_snack",
  };

  const cases: [string, (client: ReturnType<typeof createApiClient>) => Promise<unknown>, string, string, unknown?][] = [
    ["me", (c) => c.me(), "GET", "/api/v1/auth/me"],
    ["getProfile", (c) => c.getProfile(), "GET", "/api/v1/profile"],
    ["putProfile", (c) => c.putProfile(profile), "PUT", "/api/v1/profile", profile],
    ["getGuidanceToday", (c) => c.getGuidanceToday(), "GET", "/api/v1/guidance/today?tz_offset_min=330"],
    ["getGuidanceToday(time)", (c) => c.getGuidanceToday("13:45"), "GET", "/api/v1/guidance/today?current_time=13%3A45&tz_offset_min=330"],
    [
      "recommendExercises",
      (c) => c.recommendExercises({ available_minutes: 5, timing_tag: "desk_break", low_impact_only: true }),
      "POST",
      "/api/v1/exercises/recommend?tz_offset_min=330",
      { available_minutes: 5, timing_tag: "desk_break", low_impact_only: true },
    ],
    ["listExerciseLogs", (c) => c.listExerciseLogs(), "GET", "/api/v1/exercises/logs?tz_offset_min=330"],
    ["listExerciseLogs(days)", (c) => c.listExerciseLogs(7), "GET", "/api/v1/exercises/logs?days=7&tz_offset_min=330"],
    ["logExercise", (c) => c.logExercise(exerciseLog), "POST", "/api/v1/exercises/logs", exerciseLog],
    ["listWeights", (c) => c.listWeights(), "GET", "/api/v1/weights?tz_offset_min=330"],
    ["listWeights(days)", (c) => c.listWeights(30), "GET", "/api/v1/weights?days=30&tz_offset_min=330"],
    ["logWeight", (c) => c.logWeight(weightLog), "POST", "/api/v1/weights", weightLog],
    ["getForecast", (c) => c.getForecast(), "GET", "/api/v1/weights/forecast?tz_offset_min=330"],
    ["simulateForecast", (c) => c.simulateForecast(simulation), "POST", "/api/v1/weights/simulate?tz_offset_min=330", simulation],
  ];

  it.each(cases)("%s sends the expected request", async (_name, invoke, method, url, body) => {
    const { fetchImpl, client } = setup();
    fetchImpl.mockResolvedValueOnce(json(200, { ok: true }));

    await expect(invoke(client)).resolves.toEqual({ ok: true });

    const call = callOf(fetchImpl, 0);
    expect(call).toMatchObject({ url, method });
    expect(call.body).toEqual(body);
    expect(call.headers.get("Authorization")).toBe("Bearer old-access");
    expect(call.headers.get("Content-Type")).toBe(body === undefined ? null : "application/json");
  });

  it("register posts credentials and stores the returned tokens", async () => {
    const { fetchImpl, storage, client } = setup({});
    fetchImpl.mockResolvedValueOnce(json(201, { ...NEW_TOKENS, user: { id: "u1", email: "a@b.co", has_profile: false } }));

    await client.register("a@b.co", "long-enough-pass");

    expect(callOf(fetchImpl, 0)).toMatchObject({
      url: "/api/v1/auth/register",
      method: "POST",
      body: { email: "a@b.co", password: "long-enough-pass" },
    });
    expect(storage.data.get(ACCESS_TOKEN_KEY)).toBe("new-access");
  });

  it("getCatalog is public and sends no Authorization header", async () => {
    const { fetchImpl, client } = setup();
    fetchImpl.mockResolvedValueOnce(json(200, { items: [] }));

    await client.getCatalog();

    expect(callOf(fetchImpl, 0)).toMatchObject({ url: "/api/v1/exercises/catalog", method: "GET" });
    expect(callOf(fetchImpl, 0).headers.has("Authorization")).toBe(false);
  });

  it.each([
    ["deleteExerciseLog", (c: ReturnType<typeof createApiClient>) => c.deleteExerciseLog("log/1"), "/api/v1/exercises/logs/log%2F1"],
    ["deleteWeight", (c: ReturnType<typeof createApiClient>) => c.deleteWeight("w-1"), "/api/v1/weights/w-1"],
  ])("%s issues a DELETE and resolves on 204", async (_name, invoke, url) => {
    const { fetchImpl, client } = setup();
    fetchImpl.mockResolvedValueOnce(new Response(null, { status: 204 }));

    await expect(invoke(client)).resolves.toBeUndefined();

    expect(callOf(fetchImpl, 0)).toMatchObject({ url, method: "DELETE" });
    expect(callOf(fetchImpl, 0).headers.get("Authorization")).toBe("Bearer old-access");
  });

  it("prefixes an injected base URL", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValueOnce(json(200, { status: "ok" }));
    const client = createApiClient({ fetchImpl, storage: memoryStorage(), baseUrl: "https://api.example.test" });

    await client.me();

    expect(callOf(fetchImpl, 0).url).toBe("https://api.example.test/api/v1/auth/me");
  });
});

describe("the person's own calendar day", () => {
  it("reads minutes east of UTC from the browser clock, the sign the API expects", () => {
    const offset = vi.spyOn(Date.prototype, "getTimezoneOffset");
    offset.mockReturnValue(-330);
    expect(localTzOffsetMinutes()).toBe(330);
    offset.mockReturnValue(480);
    expect(localTzOffsetMinutes()).toBe(-480);
    offset.mockReturnValue(-660);
    expect(localTzOffsetMinutes()).toBe(660);
    offset.mockReturnValue(0);
    expect(Object.is(localTzOffsetMinutes(), 0)).toBe(true);
  });

  it("sends the browser's offset with every day-bucketed request and keeps other query values", async () => {
    vi.spyOn(Date.prototype, "getTimezoneOffset").mockReturnValue(480);
    const fetchImpl = vi.fn<typeof fetch>().mockImplementation(() => Promise.resolve(json(200, { ok: true })));
    const client = createApiClient({ fetchImpl, storage: memoryStorage(SESSION) });

    await client.getGuidanceToday("17:00");
    await client.listWeights(90);
    await client.getForecast();
    await client.simulateForecast({ daily_walks_count: 1 } as Parameters<typeof client.simulateForecast>[0]);
    await client.recommendExercises({ available_minutes: 5, timing_tag: "desk_break" });

    expect(fetchImpl.mock.calls.map(([url]) => String(url))).toEqual([
      "/api/v1/guidance/today?current_time=17%3A00&tz_offset_min=-480",
      "/api/v1/weights?days=90&tz_offset_min=-480",
      "/api/v1/weights/forecast?tz_offset_min=-480",
      "/api/v1/weights/simulate?tz_offset_min=-480",
      "/api/v1/exercises/recommend?tz_offset_min=-480",
    ]);
  });
});

describe("blocked browser storage", () => {
  function blockLocalStorage() {
    const refuse = () => {
      throw new DOMException("The operation is insecure.", "SecurityError");
    };
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(refuse);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(refuse);
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(refuse);
  }

  it("keeps the session in memory until the tab closes when localStorage refuses access", async () => {
    blockLocalStorage();
    const user = { id: "u1", email: "a@b.co", has_profile: true };
    const globalFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(json(200, { ...NEW_TOKENS, user }))
      .mockResolvedValueOnce(json(200, user));
    vi.stubGlobal("fetch", globalFetch);
    try {
      await apiClient.login("a@b.co", "secret-pass");
      expect(apiClient.hasSession()).toBe(true);

      await expect(apiClient.me()).resolves.toEqual(user);
      expect(new Headers(globalFetch.mock.calls[1]?.[1]?.headers).get("Authorization")).toBe("Bearer new-access");

      apiClient.clearTokens();
      expect(apiClient.hasSession()).toBe(false);
    } finally {
      vi.unstubAllGlobals();
      apiClient.clearTokens();
    }
  });

  it("prefers localStorage again once it accepts writes, so another tab's sign-out is honoured", async () => {
    const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    });
    const user = { id: "u1", email: "a@b.co", has_profile: true };
    const globalFetch = vi.fn<typeof fetch>().mockImplementation(() => Promise.resolve(json(200, { ...NEW_TOKENS, user })));
    vi.stubGlobal("fetch", globalFetch);
    try {
      await apiClient.login("a@b.co", "secret-pass");
      expect(localStorage.getItem(ACCESS_TOKEN_KEY)).toBeNull();
      expect(apiClient.hasSession()).toBe(true);

      setItem.mockRestore();
      await apiClient.login("a@b.co", "secret-pass");
      expect(localStorage.getItem(ACCESS_TOKEN_KEY)).toBe("new-access");

      localStorage.clear();
      expect(apiClient.hasSession()).toBe(false);
    } finally {
      vi.unstubAllGlobals();
      apiClient.clearTokens();
      localStorage.clear();
    }
  });
});

describe("formatLocalClock", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("zero-pads the local HH:MM the guidance endpoint expects", () => {
    expect(formatLocalClock(new Date(2026, 11, 9, 7, 5))).toBe("07:05");
    vi.setSystemTime(new Date(2026, 11, 9, 23, 59));
    expect(formatLocalClock()).toBe("23:59");
  });
});
