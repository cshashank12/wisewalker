import { afterEach, describe, expect, it, vi } from "vitest";

import {
  getAgeBracket,
  initAnalytics,
  resetAnalyticsForTests,
  setAnalyticsAgeBracket,
  trackEvent,
  trackPageView,
} from "../lib/analytics";

describe("analytics (GA4)", () => {
  afterEach(() => {
    resetAnalyticsForTests();
    delete window.gtag;
    delete window.dataLayer;
    document.querySelectorAll("script[data-ga-id]").forEach((node) => node.remove());
  });

  it("stays disabled cleanly when no valid Measurement ID is configured", () => {
    expect(initAnalytics("")).toBe(false);
    expect(initAnalytics("invalid")).toBe(false);
    trackEvent("play_game_start", { game_id: "kids_balloon_boop" });
    expect(window.gtag).toBeUndefined();
  });

  it("initializes GA4 with ad personalization off and tags events with app_platform", () => {
    expect(initAnalytics("G-TEST123456")).toBe(true);
    const script = document.querySelector('script[data-ga-id="G-TEST123456"]');
    expect(script).toBeTruthy();

    const calls = (window.dataLayer ?? []) as unknown[][];
    const configCall = calls.find((entry) => entry[0] === "config");
    expect(configCall?.[1]).toBe("G-TEST123456");
    expect(configCall?.[2]).toMatchObject({
      send_page_view: false,
      allow_google_signals: false,
      allow_ad_personalization_signals: false,
    });

    const spy = vi.spyOn(window, "gtag");
    trackPageView("/play");
    expect(spy).toHaveBeenCalledWith(
      "event",
      "page_view",
      expect.objectContaining({ page_path: "/play", app_platform: "web" }),
    );

    trackEvent("play_game_start", { game_id: "kids_balloon_boop", mode: "kids" });
    expect(spy).toHaveBeenCalledWith("event", "play_game_start", {
      app_platform: "web",
      game_id: "kids_balloon_boop",
      mode: "kids",
    });

    setAnalyticsAgeBracket(36);
    expect(spy).toHaveBeenCalledWith("set", "user_properties", {
      age_bracket: "35-44",
      app_platform: "web",
    });
  });

  it("buckets ages without sending exact age or underage buckets", () => {
    expect(getAgeBracket(10)).toBeNull();
    expect(getAgeBracket(16)).toBe("13-17");
    expect(getAgeBracket(22)).toBe("18-24");
    expect(getAgeBracket(31)).toBe("25-34");
    expect(getAgeBracket(44)).toBe("35-44");
    expect(getAgeBracket(68)).toBe("65+");
  });
});
