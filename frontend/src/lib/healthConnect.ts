import { Capacitor } from "@capacitor/core";
import { Health } from "@capgo/capacitor-health";

import type { DailyStepEntryInput } from "../api/types";

export interface HealthConnectAvailability {
  isNativeAndroid: boolean;
  available: boolean;
  reason?: string;
}

function toLocalIsoDate(value: Date): string {
  const year = value.getFullYear();
  const month = String(value.getMonth() + 1).padStart(2, "0");
  const day = String(value.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function isAndroidNativeApp(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android";
}

export async function checkHealthConnectAvailability(): Promise<HealthConnectAvailability> {
  if (!isAndroidNativeApp()) {
    return { isNativeAndroid: false, available: false, reason: "web" };
  }
  try {
    const result = await Health.isAvailable();
    return {
      isNativeAndroid: true,
      available: result.available,
      reason: result.reason,
    };
  } catch (error) {
    return {
      isNativeAndroid: true,
      available: false,
      reason: error instanceof Error ? error.message : "Health Connect is unavailable on this device.",
    };
  }
}

export async function hasStepsReadPermission(): Promise<boolean> {
  if (!isAndroidNativeApp()) return false;
  try {
    const status = await Health.checkAuthorization({ read: ["steps"] });
    return status.readAuthorized.includes("steps");
  } catch {
    return false;
  }
}

export async function requestStepsReadPermission(): Promise<boolean> {
  if (!isAndroidNativeApp()) return false;
  const status = await Health.requestAuthorization({ read: ["steps"] });
  return status.readAuthorized.includes("steps");
}

/**
 * Reads daily aggregated step totals from Android Health Connect (today included).
 * Uses Health Connect's native day buckets so overlapping sources (phone + watch) are deduplicated.
 */
export async function readRecentDailySteps(days = 7, now: Date = new Date()): Promise<DailyStepEntryInput[]> {
  if (!isAndroidNativeApp()) return [];

  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - Math.max(0, days - 1));

  const result = await Health.queryAggregated({
    dataType: "steps",
    startDate: start.toISOString(),
    endDate: now.toISOString(),
    bucket: "day",
    aggregation: "sum",
  });

  const totals = new Map<string, number>();
  for (const sample of result.samples) {
    const raw = sample.values?.sum ?? sample.value;
    if (!Number.isFinite(raw) || raw < 0) continue;
    const key = toLocalIsoDate(new Date(sample.startDate));
    const rounded = Math.round(raw);
    totals.set(key, Math.max(totals.get(key) ?? 0, rounded));
  }

  return Array.from(totals.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([recorded_date, steps]) => ({
      recorded_date,
      steps,
      source: "health_connect",
    }));
}

export async function openHealthConnectSettings(): Promise<void> {
  if (!isAndroidNativeApp()) return;
  await Health.openHealthConnectSettings();
}
