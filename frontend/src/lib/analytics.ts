import { Capacitor } from "@capacitor/core";

export type AppPlatform = "web" | "android" | "ios";

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: (...args: unknown[]) => void;
  }
}

const PUBLIC_WEB_ORIGIN = "https://walkwise-72788759513.us-central1.run.app";

let initializedId: string | null = null;

export function getAppPlatform(): AppPlatform {
  if (Capacitor.isNativePlatform()) {
    const platform = Capacitor.getPlatform();
    if (platform === "android") return "android";
    if (platform === "ios") return "ios";
  }
  return "web";
}

export function getAgeBracket(age: number | null | undefined): string | null {
  if (typeof age !== "number" || !Number.isFinite(age) || age < 13) return null;
  if (age < 18) return "13-17";
  if (age < 25) return "18-24";
  if (age < 35) return "25-34";
  if (age < 45) return "35-44";
  if (age < 55) return "45-54";
  if (age < 65) return "55-64";
  return "65+";
}

function getConfiguredMeasurementId(): string {
  const value = import.meta.env.VITE_GA_MEASUREMENT_ID;
  return typeof value === "string" ? value.trim() : "";
}

/**
 * Initializes Google Analytics 4 (gtag.js) for both Web and Capacitor Android.
 * Strictly privacy-safe: ad personalization and Google Signals are disabled, and no PII
 * (email, name, exact weight, or raw health values) is ever sent.
 * Returns `false` when `VITE_GA_MEASUREMENT_ID` is not configured.
 */
export function initAnalytics(overrideMeasurementId?: string): boolean {
  if (typeof window === "undefined" || typeof document === "undefined") return false;
  const measurementId = (overrideMeasurementId ?? getConfiguredMeasurementId()).trim();
  if (!measurementId || !/^G-[A-Z0-9]+$/i.test(measurementId)) return false;
  if (initializedId === measurementId) return true;

  const platform = getAppPlatform();
  window.dataLayer = window.dataLayer ?? [];
  if (typeof window.gtag !== "function") {
    window.gtag = (...args: unknown[]) => {
      window.dataLayer?.push(args);
    };
  }

  // Inject gtag.js once.
  const existing = document.querySelector<HTMLScriptElement>(`script[data-ga-id="${measurementId}"]`);
  if (!existing) {
    const script = document.createElement("script");
    script.async = true;
    script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(measurementId)}`;
    script.dataset.gaId = measurementId;
    document.head.appendChild(script);
  }

  window.gtag("js", new Date());
  window.gtag("config", measurementId, {
    send_page_view: false, // SPA route changes call trackPageView explicitly.
    anonymize_ip: true,
    allow_google_signals: false,
    allow_ad_personalization_signals: false,
    cookie_flags: "SameSite=None;Secure",
  });
  window.gtag("set", "user_properties", {
    app_platform: platform,
  });

  initializedId = measurementId;
  return true;
}

export function trackEvent(name: string, params: Record<string, string | number | boolean> = {}): void {
  if (!initializedId || typeof window === "undefined" || typeof window.gtag !== "function") return;
  window.gtag("event", name, {
    app_platform: getAppPlatform(),
    ...params,
  });
}

export function trackPageView(pathname: string): void {
  if (!initializedId || typeof window === "undefined" || typeof window.gtag !== "function") return;
  const platform = getAppPlatform();
  // On Capacitor Android, window.location.origin is https://localhost; send the real app path cleanly.
  const pageLocation = platform === "web" ? `${window.location.origin}${pathname}` : `${PUBLIC_WEB_ORIGIN}${pathname}`;
  window.gtag("event", "page_view", {
    page_path: pathname,
    page_location: pageLocation,
    app_platform: platform,
  });
}

export function setAnalyticsAgeBracket(age: number | null | undefined): void {
  const bracket = getAgeBracket(age);
  if (!bracket || !initializedId || typeof window === "undefined" || typeof window.gtag !== "function") return;
  window.gtag("set", "user_properties", {
    age_bracket: bracket,
    app_platform: getAppPlatform(),
  });
}

export function resetAnalyticsForTests(): void {
  initializedId = null;
}
