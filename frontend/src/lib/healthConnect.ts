import { Capacitor } from "@capacitor/core";
import { Health, type HealthDataType } from "@capgo/capacitor-health";

import type { DailyHealthMetricInput, DailyStepEntryInput, HealthWorkoutInput } from "../api/types";

export interface HealthConnectAvailability {
  isNativeAndroid: boolean;
  available: boolean;
  reason?: string;
}

export interface HealthConnectSnapshot {
  entries: DailyHealthMetricInput[];
  workouts: HealthWorkoutInput[];
  grantedTypes: HealthDataType[];
}

export const HEALTH_READ_TYPES: HealthDataType[] = [
  "steps",
  "distance",
  "calories",
  "flightsClimbed",
  "workouts",
];

const WALK_WORKOUT_TYPES = new Set(["walking", "hiking", "running", "runningTreadmill", "wheelchairWalkPace"]);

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

export async function getGrantedHealthTypes(): Promise<HealthDataType[]> {
  if (!isAndroidNativeApp()) return [];
  try {
    const status = await Health.checkAuthorization({ read: HEALTH_READ_TYPES });
    return status.readAuthorized;
  } catch {
    return [];
  }
}

export async function hasStepsReadPermission(): Promise<boolean> {
  const granted = await getGrantedHealthTypes();
  return granted.includes("steps");
}

export async function requestHealthReadPermissions(): Promise<HealthDataType[]> {
  if (!isAndroidNativeApp()) return [];
  const status = await Health.requestAuthorization({ read: HEALTH_READ_TYPES });
  return status.readAuthorized;
}

export async function requestStepsReadPermission(): Promise<boolean> {
  const granted = await requestHealthReadPermissions();
  return granted.includes("steps");
}

function buildDateKeys(days: number, now: Date): string[] {
  const keys: string[] = [];
  for (let offset = days - 1; offset >= 0; offset -= 1) {
    const d = new Date(now);
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() - offset);
    keys.push(toLocalIsoDate(d));
  }
  return keys;
}

async function readAggregatedByDay(
  dataType: "steps" | "distance" | "calories",
  startIso: string,
  endIso: string,
): Promise<Map<string, number>> {
  const totals = new Map<string, number>();
  const result = await Health.queryAggregated({
    dataType,
    startDate: startIso,
    endDate: endIso,
    bucket: "day",
    aggregation: "sum",
  });
  for (const sample of result.samples) {
    const raw = sample.values?.sum ?? sample.value;
    if (!Number.isFinite(raw) || raw < 0) continue;
    const key = toLocalIsoDate(new Date(sample.startDate));
    totals.set(key, Math.max(totals.get(key) ?? 0, raw));
  }
  return totals;
}

async function readTodayHourlySteps(now: Date): Promise<number[] | null> {
  try {
    const startOfToday = new Date(now);
    startOfToday.setHours(0, 0, 0, 0);
    const result = await Health.queryAggregated({
      dataType: "steps",
      startDate: startOfToday.toISOString(),
      endDate: now.toISOString(),
      bucket: "hour",
      aggregation: "sum",
    });
    const hours = Array.from({ length: 24 }, () => 0);
    for (const sample of result.samples) {
      const raw = sample.values?.sum ?? sample.value;
      if (!Number.isFinite(raw) || raw < 0) continue;
      const hour = new Date(sample.startDate).getHours();
      if (hour >= 0 && hour < 24) {
        hours[hour] = Math.round(raw);
      }
    }
    return hours;
  } catch {
    return null;
  }
}

async function readFloorsByDay(startIso: string, endIso: string): Promise<Map<string, number>> {
  const totals = new Map<string, number>();
  const result = await Health.readSamples({
    dataType: "flightsClimbed",
    startDate: startIso,
    endDate: endIso,
    limit: 500,
    ascending: true,
  });
  for (const sample of result.samples) {
    if (!Number.isFinite(sample.value) || sample.value < 0) continue;
    const key = toLocalIsoDate(new Date(sample.startDate));
    totals.set(key, (totals.get(key) ?? 0) + sample.value);
  }
  return totals;
}

async function readRecentWalkWorkouts(startIso: string, endIso: string): Promise<HealthWorkoutInput[]> {
  const result = await Health.queryWorkouts({
    startDate: startIso,
    endDate: endIso,
    limit: 50,
    ascending: false,
  });
  const workouts: HealthWorkoutInput[] = [];
  for (const w of result.workouts) {
    if (!WALK_WORKOUT_TYPES.has(w.workoutType)) continue;
    const durationMin = w.duration / 60;
    if (!Number.isFinite(durationMin) || durationMin < 0.5 || durationMin > 300) continue;
    const platformId = w.platformId || `${w.workoutType}-${w.startDate}`;
    workouts.push({
      platform_id: platformId.slice(0, 100),
      workout_type: w.workoutType,
      duration_min: Math.round(durationMin * 10) / 10,
      distance_meters: typeof w.totalDistance === "number" && w.totalDistance >= 0 ? Math.round(w.totalDistance) : null,
      kcal: typeof w.totalEnergyBurned === "number" && w.totalEnergyBurned >= 0 ? Math.round(w.totalEnergyBurned * 10) / 10 : null,
      started_at: w.startDate,
      ended_at: w.endDate,
    });
  }
  return workouts;
}

/**
 * Reads steps (daily + today hourly ladder), distance, active kcal, floors climbed, and walking workouts
 * from Android Health Connect. Gracefully handles partial permissions (e.g. if only Steps was granted).
 */
export async function readHealthConnectSnapshot(
  grantedTypes: HealthDataType[],
  days = 7,
  now: Date = new Date(),
): Promise<HealthConnectSnapshot> {
  if (!isAndroidNativeApp() || grantedTypes.length === 0) {
    return { entries: [], workouts: [], grantedTypes };
  }

  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - Math.max(0, days - 1));
  const startIso = start.toISOString();
  const endIso = now.toISOString();
  const todayKey = toLocalIsoDate(now);
  const dateKeys = buildDateKeys(days, now);

  const [stepsMap, distanceMap, caloriesMap, floorsMap, hourlyToday, workouts] = await Promise.all([
    grantedTypes.includes("steps") ? readAggregatedByDay("steps", startIso, endIso).catch(() => new Map<string, number>()) : Promise.resolve(new Map<string, number>()),
    grantedTypes.includes("distance") ? readAggregatedByDay("distance", startIso, endIso).catch(() => new Map<string, number>()) : Promise.resolve(new Map<string, number>()),
    grantedTypes.includes("calories") ? readAggregatedByDay("calories", startIso, endIso).catch(() => new Map<string, number>()) : Promise.resolve(new Map<string, number>()),
    grantedTypes.includes("flightsClimbed") ? readFloorsByDay(startIso, endIso).catch(() => new Map<string, number>()) : Promise.resolve(new Map<string, number>()),
    grantedTypes.includes("steps") ? readTodayHourlySteps(now) : Promise.resolve(null),
    grantedTypes.includes("workouts") ? readRecentWalkWorkouts(startIso, endIso).catch(() => [] as HealthWorkoutInput[]) : Promise.resolve([] as HealthWorkoutInput[]),
  ]);

  const entries: DailyHealthMetricInput[] = dateKeys.map((recorded_date) => ({
    recorded_date,
    steps: Math.round(stepsMap.get(recorded_date) ?? 0),
    floors_climbed: Math.round((floorsMap.get(recorded_date) ?? 0) * 10) / 10,
    distance_meters: Math.round(distanceMap.get(recorded_date) ?? 0),
    active_kcal: Math.round((caloriesMap.get(recorded_date) ?? 0) * 10) / 10,
    hourly_steps: recorded_date === todayKey ? hourlyToday : null,
    source: "health_connect",
  }));

  return { entries, workouts, grantedTypes };
}

/** Convenience wrapper kept for callers requesting steps only. */
export async function readRecentDailySteps(days = 7, now: Date = new Date()): Promise<DailyStepEntryInput[]> {
  const snapshot = await readHealthConnectSnapshot(["steps"], days, now);
  return snapshot.entries.map(({ recorded_date, steps, source }) => ({ recorded_date, steps, source }));
}

export async function openHealthConnectSettings(): Promise<void> {
  if (!isAndroidNativeApp()) return;
  await Health.openHealthConnectSettings();
}
