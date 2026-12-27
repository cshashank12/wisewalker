import type {
  AuthResponse,
  AuthUser,
  DailyHealthMetricInput,
  DailyStepEntryInput,
  DailyStepsResponse,
  DailyStepsSyncResponse,
  ExerciseCatalogResponse,
  ExerciseLog,
  ExerciseLogInput,
  ExerciseLogsResponse,
  GuidanceToday,
  HealthMetricsListResponse,
  HealthMetricsSyncResponse,
  HealthWorkoutInput,
  Profile,
  ProfileInput,
  RecommendRequest,
  RecommendationsResponse,
  TokenPair,
  WeightForecast,
  WeightLog,
  WeightLogInput,
  WeightLogsResponse,
  WeightSimulationInput,
} from "./types";

export const ACCESS_TOKEN_KEY = "walkwise_access_token";
export const REFRESH_TOKEN_KEY = "walkwise_refresh_token";

const API_PREFIX = "/api/v1";
const FRIENDLY_FALLBACK = "Something went wrong. Please try again.";
const FRIENDLY_OFFLINE = "We couldn't reach WalkWise. Check your connection and try again.";
const SIGN_IN_AGAIN = "Please sign in again.";

export class ApiClientError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: unknown[];

  constructor(status: number, code: string, message: string, details: unknown[] = []) {
    super(message);
    this.name = "ApiClientError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export interface TokenStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface ApiClientOptions {
  fetchImpl?: typeof fetch;
  storage?: TokenStorage;
  baseUrl?: string;
  /** The person's UTC offset in minutes east of UTC; read on every request so a clock change is picked up. */
  tzOffsetMinutes?: () => number;
}

/** Local `HH:MM` clock, the format `GET /guidance/today?current_time=` expects. */
export function formatLocalClock(now: Date = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${pad(now.getHours())}:${pad(now.getMinutes())}`;
}

/**
 * Minutes east of UTC on the person's own clock (India +330, US Pacific -480), the `tz_offset_min` the API
 * uses to put "today", streaks and daily windows on their calendar instead of the server's UTC one.
 */
export function localTzOffsetMinutes(now: Date = new Date()): number {
  return 0 - now.getTimezoneOffset();
}

/** Tokens kept for this tab only, used when localStorage is missing or refuses access. */
const tabOnlyTokens = new Map<string, string>();

/** Browser storage looked up on every call, so a blocked or missing localStorage never breaks the app. */
const browserStorage: TokenStorage = {
  getItem(key) {
    try {
      const stored = globalThis.localStorage?.getItem(key) ?? null;
      if (stored !== null) return stored;
    } catch {
      // Blocked storage: fall back to the copy kept for this tab.
    }
    return tabOnlyTokens.get(key) ?? null;
  },
  setItem(key, value) {
    try {
      const storage = globalThis.localStorage;
      if (!storage) throw new Error("localStorage is unavailable");
      storage.setItem(key, value);
      tabOnlyTokens.delete(key);
    } catch {
      // Private browsing can refuse writes; keeping the token in memory makes the session last until the tab closes.
      tabOnlyTokens.set(key, value);
    }
  },
  removeItem(key) {
    tabOnlyTokens.delete(key);
    try {
      globalThis.localStorage?.removeItem(key);
    } catch {
      // Nothing stored, nothing to remove.
    }
  },
};

const browserFetch: typeof fetch = (input, init) => globalThis.fetch(input, init);

interface RequestOptions {
  method?: "GET" | "POST" | "PUT" | "DELETE";
  body?: unknown;
  query?: Record<string, string | number | undefined>;
  /** Public endpoints (sign in, catalog) send no bearer token and never trigger a refresh. */
  authenticated?: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

async function readJson<T>(response: Response): Promise<T> {
  try {
    return (await response.json()) as T;
  } catch {
    throw new ApiClientError(response.status, "INVALID_RESPONSE", FRIENDLY_FALLBACK);
  }
}

async function toApiError(response: Response): Promise<ApiClientError> {
  try {
    const body: unknown = await response.json();
    const envelope = isRecord(body) ? body.error : undefined;
    if (isRecord(envelope) && typeof envelope.code === "string" && typeof envelope.message === "string") {
      return new ApiClientError(
        response.status,
        envelope.code,
        envelope.message,
        Array.isArray(envelope.details) ? envelope.details : [],
      );
    }
  } catch {
    // Not JSON (for example a proxy error page): fall through to the generic message.
  }
  return new ApiClientError(response.status, `HTTP_${response.status}`, FRIENDLY_FALLBACK);
}

function isTokenRejection(error: ApiClientError): boolean {
  return error.status >= 400 && error.status < 500 && error.status !== 408 && error.status !== 429;
}

export function createApiClient(options: ApiClientOptions = {}) {
  const fetchImpl = options.fetchImpl ?? browserFetch;
  const storage = options.storage ?? browserStorage;
  const baseUrl = (options.baseUrl ?? "").replace(/\/+$/, "");
  const tzOffsetMinutes = options.tzOffsetMinutes ?? (() => localTzOffsetMinutes());
  const sessionExpiredListeners = new Set<() => void>();
  let refreshInFlight: Promise<TokenPair> | null = null;

  const accessToken = () => storage.getItem(ACCESS_TOKEN_KEY);
  const refreshToken = () => storage.getItem(REFRESH_TOKEN_KEY);

  function storeTokens(tokens: TokenPair): void {
    storage.setItem(ACCESS_TOKEN_KEY, tokens.access_token);
    storage.setItem(REFRESH_TOKEN_KEY, tokens.refresh_token);
  }

  function clearTokens(): void {
    storage.removeItem(ACCESS_TOKEN_KEY);
    storage.removeItem(REFRESH_TOKEN_KEY);
  }

  function endSession(): void {
    clearTokens();
    sessionExpiredListeners.forEach((listener) => listener());
  }

  async function send(path: string, { method = "GET", body, query, authenticated = true }: RequestOptions, token: string | null) {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query ?? {})) {
      if (value !== undefined) params.set(key, String(value));
    }
    const queryString = params.toString();
    const search = queryString ? `?${queryString}` : "";
    const headers: Record<string, string> = { Accept: "application/json" };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (authenticated && token) headers.Authorization = `Bearer ${token}`;

    try {
      return await fetchImpl(`${baseUrl}${API_PREFIX}${path}${search}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      throw new ApiClientError(0, "NETWORK_ERROR", FRIENDLY_OFFLINE);
    }
  }

  async function postForTokens<T extends TokenPair>(path: string, body: unknown): Promise<T> {
    const response = await send(path, { method: "POST", body, authenticated: false }, null);
    if (!response.ok) throw await toApiError(response);
    return readJson<T>(response);
  }

  function refreshTokens(): Promise<TokenPair> {
    refreshInFlight ??= (async () => {
      const stored = refreshToken();
      if (!stored) throw new ApiClientError(401, "INVALID_TOKEN", SIGN_IN_AGAIN);
      const tokens = await postForTokens("/auth/refresh", { refresh_token: stored });
      storeTokens(tokens);
      return tokens;
    })().finally(() => {
      refreshInFlight = null;
    });
    return refreshInFlight;
  }

  /** Renews the session after a 401; returns false when the refresh was refused and the session is over. */
  async function recoverSession(rejectedToken: string | null): Promise<boolean> {
    const current = accessToken();
    if (current && current !== rejectedToken) return true;
    if (!refreshToken()) return false;
    try {
      await refreshTokens();
      return true;
    } catch (error) {
      if (error instanceof ApiClientError && isTokenRejection(error)) {
        // Concurrent callers share one refresh; only the first to see it fail ends the session.
        if (accessToken() || refreshToken()) endSession();
        return false;
      }
      throw error;
    }
  }

  async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
    const authenticated = options.authenticated ?? true;
    const sentToken = authenticated ? accessToken() : null;
    let response = await send(path, options, sentToken);

    if (response.status === 401 && authenticated) {
      const original = await toApiError(response);
      if (!(await recoverSession(sentToken))) throw original;
      response = await send(path, options, accessToken());
    }

    if (!response.ok) throw await toApiError(response);
    if (response.status === 204) return undefined as T;
    return readJson<T>(response);
  }

  /** Query for endpoints whose "today" follows the person's own calendar day. */
  function onLocalCalendar(query: Record<string, string | number | undefined> = {}) {
    return { ...query, tz_offset_min: tzOffsetMinutes() };
  }

  async function signIn(path: "/auth/login" | "/auth/register", email: string, password: string): Promise<AuthResponse> {
    const auth = await postForTokens<AuthResponse>(path, { email, password });
    storeTokens(auth);
    return auth;
  }

  return {
    hasSession: () => Boolean(accessToken() ?? refreshToken()),
    clearTokens,
    /** Subscribes to "the session ended and could not be renewed"; returns the unsubscribe function. */
    onSessionExpired(listener: () => void): () => void {
      sessionExpiredListeners.add(listener);
      return () => void sessionExpiredListeners.delete(listener);
    },

    register: (email: string, password: string) => signIn("/auth/register", email, password),
    login: (email: string, password: string) => signIn("/auth/login", email, password),
    refresh: refreshTokens,
    me: () => request<AuthUser>("/auth/me"),

    getProfile: () => request<Profile>("/profile"),
    putProfile: (profile: ProfileInput) => request<Profile>("/profile", { method: "PUT", body: profile }),

    getGuidanceToday: (currentTime?: string) =>
      request<GuidanceToday>("/guidance/today", { query: onLocalCalendar({ current_time: currentTime }) }),

    getCatalog: () => request<ExerciseCatalogResponse>("/exercises/catalog", { authenticated: false }),
    recommendExercises: (input: RecommendRequest) =>
      request<RecommendationsResponse>("/exercises/recommend", { method: "POST", body: input, query: onLocalCalendar() }),
    listExerciseLogs: (days?: number) =>
      request<ExerciseLogsResponse>("/exercises/logs", { query: onLocalCalendar({ days }) }),
    logExercise: (input: ExerciseLogInput) => request<ExerciseLog>("/exercises/logs", { method: "POST", body: input }),
    deleteExerciseLog: (id: string) =>
      request<void>(`/exercises/logs/${encodeURIComponent(id)}`, { method: "DELETE" }),

    listWeights: (days?: number) => request<WeightLogsResponse>("/weights", { query: onLocalCalendar({ days }) }),
    logWeight: (input: WeightLogInput) => request<WeightLog>("/weights", { method: "POST", body: input }),
    deleteWeight: (id: string) => request<void>(`/weights/${encodeURIComponent(id)}`, { method: "DELETE" }),
    getForecast: () => request<WeightForecast>("/weights/forecast", { query: onLocalCalendar() }),
    simulateForecast: (input: WeightSimulationInput) =>
      request<WeightForecast>("/weights/simulate", { method: "POST", body: input, query: onLocalCalendar() }),

    listSteps: (days?: number) => request<DailyStepsResponse>("/steps", { query: onLocalCalendar({ days }) }),
    syncSteps: (entries: DailyStepEntryInput[]) =>
      request<DailyStepsSyncResponse>("/steps/sync", { method: "POST", body: { entries }, query: onLocalCalendar() }),

    getDailyHealth: (days?: number) =>
      request<HealthMetricsListResponse>("/health-sync/daily", { query: onLocalCalendar({ days }) }),
    syncDailyHealth: (entries: DailyHealthMetricInput[], workouts: HealthWorkoutInput[] = []) =>
      request<HealthMetricsSyncResponse>("/health-sync/daily", {
        method: "POST",
        body: { entries, workouts },
        query: onLocalCalendar(),
      }),
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;

const configuredBaseUrl = typeof import.meta.env.VITE_API_BASE_URL === "string" ? import.meta.env.VITE_API_BASE_URL : "";

export const apiClient: ApiClient = createApiClient({ baseUrl: configuredBaseUrl });
