import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { ACCESS_TOKEN_KEY, ApiClientError, REFRESH_TOKEN_KEY, createApiClient, type TokenStorage } from "../api/client";
import type { AuthUser } from "../api/types";
import { AuthProvider, useAuth } from "../context/AuthContext";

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

const USER: AuthUser = { id: "u1", email: "aarav@example.com", has_profile: true };
const TOKENS = { access_token: "a2", refresh_token: "r2", token_type: "bearer" };

function Probe() {
  const auth = useAuth();
  return (
    <div>
      <p data-testid="state">{auth.isLoading ? "loading" : (auth.user?.email ?? "signed-out")}</p>
      <p data-testid="profile">{String(auth.user?.has_profile ?? "none")}</p>
      <button onClick={() => void auth.login("aarav@example.com", "secret-pass")}>login</button>
      <button onClick={() => void auth.register("aarav@example.com", "secret-pass")}>register</button>
      <button onClick={() => auth.logout()}>logout</button>
      <button onClick={() => void auth.refreshMe()}>refresh</button>
    </div>
  );
}

function setup(initial: Record<string, string> = {}) {
  const fetchImpl = vi.fn<typeof fetch>();
  const storage = memoryStorage(initial);
  const client = createApiClient({ fetchImpl, storage });
  render(
    <AuthProvider client={client}>
      <Probe />
    </AuthProvider>,
  );
  return { fetchImpl, storage, client };
}

describe("AuthProvider", () => {
  it("is signed out without calling the API when there is no stored session", async () => {
    const { fetchImpl } = setup();

    await waitFor(() => expect(screen.getByTestId("state")).toHaveTextContent("signed-out"));
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("restores the signed-in user from a stored session", async () => {
    const { fetchImpl } = setup({ [ACCESS_TOKEN_KEY]: "a1", [REFRESH_TOKEN_KEY]: "r1" });
    fetchImpl.mockResolvedValueOnce(json(200, USER));

    expect(screen.getByTestId("state")).toHaveTextContent("loading");
    await waitFor(() => expect(screen.getByTestId("state")).toHaveTextContent("aarav@example.com"));
  });

  it("drops a stored session the server no longer accepts", async () => {
    const { fetchImpl, storage } = setup({ [ACCESS_TOKEN_KEY]: "a1", [REFRESH_TOKEN_KEY]: "r1" });
    fetchImpl
      .mockResolvedValueOnce(json(401, { error: { code: "INVALID_TOKEN", message: "Expired.", details: [] } }))
      .mockResolvedValueOnce(json(401, { error: { code: "INVALID_TOKEN", message: "Expired.", details: [] } }));

    await waitFor(() => expect(screen.getByTestId("state")).toHaveTextContent("signed-out"));
    expect(storage.data.size).toBe(0);
  });

  it("logs in, registers and logs out", async () => {
    const { fetchImpl, storage } = setup();
    fetchImpl.mockResolvedValueOnce(json(200, { ...TOKENS, user: USER }));
    await waitFor(() => expect(screen.getByTestId("state")).toHaveTextContent("signed-out"));

    await userEvent.click(screen.getByText("login"));
    await waitFor(() => expect(screen.getByTestId("state")).toHaveTextContent("aarav@example.com"));
    expect(storage.data.get(ACCESS_TOKEN_KEY)).toBe("a2");

    await userEvent.click(screen.getByText("logout"));
    await waitFor(() => expect(screen.getByTestId("state")).toHaveTextContent("signed-out"));
    expect(storage.data.size).toBe(0);

    fetchImpl.mockResolvedValueOnce(json(201, { ...TOKENS, user: { ...USER, has_profile: false } }));
    await userEvent.click(screen.getByText("register"));
    await waitFor(() => expect(screen.getByTestId("profile")).toHaveTextContent("false"));
  });

  it("refreshMe picks up a profile that was just created", async () => {
    const { fetchImpl } = setup({ [ACCESS_TOKEN_KEY]: "a1", [REFRESH_TOKEN_KEY]: "r1" });
    fetchImpl.mockResolvedValueOnce(json(200, { ...USER, has_profile: false }));
    await waitFor(() => expect(screen.getByTestId("profile")).toHaveTextContent("false"));

    fetchImpl.mockResolvedValueOnce(json(200, USER));
    await userEvent.click(screen.getByText("refresh"));

    await waitFor(() => expect(screen.getByTestId("profile")).toHaveTextContent("true"));
  });

  it("signs the user out when the session expires mid-use", async () => {
    const { fetchImpl, client } = setup({ [ACCESS_TOKEN_KEY]: "a1", [REFRESH_TOKEN_KEY]: "r1" });
    fetchImpl.mockResolvedValueOnce(json(200, USER));
    await waitFor(() => expect(screen.getByTestId("state")).toHaveTextContent("aarav@example.com"));

    fetchImpl
      .mockResolvedValueOnce(json(401, { error: { code: "INVALID_TOKEN", message: "Expired.", details: [] } }))
      .mockResolvedValueOnce(json(401, { error: { code: "INVALID_TOKEN", message: "Expired.", details: [] } }));
    await act(async () => {
      await client.getProfile().catch((error: unknown) => error);
    });

    expect(screen.getByTestId("state")).toHaveTextContent("signed-out");
  });

  it("surfaces login failures to the caller", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    fetchImpl.mockResolvedValueOnce(
      json(401, { error: { code: "INVALID_CREDENTIALS", message: "Incorrect email or password.", details: [] } }),
    );
    const client = createApiClient({ fetchImpl, storage: memoryStorage() });
    let captured: ReturnType<typeof useAuth> | undefined;
    function Capture() {
      captured = useAuth();
      return null;
    }
    render(
      <AuthProvider client={client}>
        <Capture />
      </AuthProvider>,
    );

    await expect(captured?.login("a@b.co", "wrong")).rejects.toBeInstanceOf(ApiClientError);
  });

  it("refuses to be used outside the provider", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(() => render(<Probe />)).toThrow(/AuthProvider/);
    spy.mockRestore();
  });
});
