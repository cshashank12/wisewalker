import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

import { apiClient, type ApiClient } from "../api/client";
import type { AuthUser } from "../api/types";
import { clearActiveTimerOnSignOut } from "../components/GuidedTimerModal";
import { trackEvent } from "../lib/analytics";

export interface AuthContextValue {
  user: AuthUser | null;
  /** True while a stored session is being restored on first load. */
  isLoading: boolean;
  login: (email: string, password: string) => Promise<AuthUser>;
  register: (email: string, password: string) => Promise<AuthUser>;
  logout: () => void;
  /** Re-reads the signed-in user, e.g. after onboarding creates their profile. */
  refreshMe: () => Promise<AuthUser>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export interface AuthProviderProps {
  children: ReactNode;
  client?: ApiClient;
}

export function AuthProvider({ children, client = apiClient }: AuthProviderProps) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [isLoading, setIsLoading] = useState(() => client.hasSession());

  useEffect(() => {
    if (!client.hasSession()) {
      setIsLoading(false);
      return;
    }
    let cancelled = false;
    void (async () => {
      // Yield once so a discarded double-mount (StrictMode) never sends a duplicate request.
      await Promise.resolve();
      if (cancelled) return;
      try {
        const current = await client.me();
        if (!cancelled) setUser(current);
      } catch {
        // A rejected session is already cleared by the client; a dropped connection keeps it for the next visit.
        if (!cancelled) setUser(null);
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [client]);

  useEffect(() => client.onSessionExpired(() => setUser(null)), [client]);

  const login = useCallback(
    async (email: string, password: string) => {
      const { user: signedIn } = await client.login(email, password);
      setUser(signedIn);
      trackEvent("login", { method: "email" });
      return signedIn;
    },
    [client],
  );

  const register = useCallback(
    async (email: string, password: string) => {
      const { user: created } = await client.register(email, password);
      setUser(created);
      trackEvent("sign_up", { method: "email" });
      return created;
    },
    [client],
  );

  const signedInId = user?.id;
  const logout = useCallback(() => {
    // On a shared device the next person must never inherit this person's unsaved move.
    clearActiveTimerOnSignOut(signedInId);
    client.clearTokens();
    setUser(null);
  }, [client, signedInId]);

  const refreshMe = useCallback(async () => {
    const current = await client.me();
    setUser(current);
    return current;
  }, [client]);

  const value = useMemo<AuthContextValue>(
    () => ({ user, isLoading, login, register, logout, refreshMe }),
    [user, isLoading, login, register, logout, refreshMe],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

/** The signed-in person's id; `undefined` when signed out or outside an `AuthProvider`. */
export function useSignedInUserId(): string | undefined {
  return useContext(AuthContext)?.user?.id;
}

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth must be used inside an AuthProvider.");
  return value;
}
