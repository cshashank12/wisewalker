import { Flame, Footprints, Layers, MapPin, RefreshCw, Settings, Smartphone } from "lucide-react";
import { useCallback, useEffect, useId, useState } from "react";

import { apiClient } from "../api/client";
import { friendlyMessage } from "../api/errors";
import type { DailyHealthMetric } from "../api/types";
import { trackEvent } from "../lib/analytics";
import {
  checkHealthConnectAvailability,
  getGrantedHealthTypes,
  isAndroidNativeApp,
  openHealthConnectSettings,
  readHealthConnectSnapshot,
  requestHealthReadPermissions,
} from "../lib/healthConnect";
import { GlassButton, GlassCard } from "./GlassPrimitives";

const DAILY_STEP_GOAL = 7000;
const SYNC_DAYS = 7;

type SyncState =
  | { status: "idle" }
  | { status: "syncing" }
  | { status: "synced"; days: number; workoutsImported: number }
  | { status: "unavailable"; reason?: string }
  | { status: "denied" }
  | { status: "error"; message: string };

function formatSteps(steps: number): string {
  return steps.toLocaleString();
}

function formatKm(meters: number): string {
  return `${(meters / 1000).toFixed(meters >= 10000 ? 1 : 2)} km`;
}

function formatSyncTime(iso: string | null): string | null {
  if (!iso) return null;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

function shortDayLabel(isoDate: string): string {
  const parsed = new Date(`${isoDate}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return isoDate.slice(5);
  return parsed.toLocaleDateString([], { weekday: "short" });
}

function HourlyStepLadder({ hours }: { hours: number[] }) {
  const peak = Math.max(250, ...hours);
  return (
    <div className="stack-tight" aria-label="Today's hourly step ladder">
      <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.78rem", color: "#475569" }}>
        <span>Hourly steps today</span>
        <span>{`Peak: ${formatSteps(Math.max(...hours))}`}</span>
      </div>
      <div
        role="img"
        aria-label={`Hourly steps across 24 hours, peak ${formatSteps(Math.max(...hours))} steps`}
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(24, 1fr)",
          gap: "2px",
          alignItems: "end",
          height: "44px",
          padding: "4px 6px",
          borderRadius: "10px",
          background: "rgba(15, 23, 42, 0.04)",
        }}
      >
        {hours.map((count, hour) => {
          const heightPct = count > 0 ? Math.max(10, Math.round((count / peak) * 100)) : 4;
          return (
            <span
              key={hour}
              title={`${String(hour).padStart(2, "0")}:00 — ${formatSteps(count)} steps`}
              style={{
                height: `${heightPct}%`,
                borderRadius: "3px",
                background: count > 0 ? "linear-gradient(180deg, #0ea5e9, #10b981)" : "rgba(148, 163, 184, 0.25)",
              }}
            />
          );
        })}
      </div>
      <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.7rem", color: "#64748b" }}>
        <span>12 AM</span>
        <span>6 AM</span>
        <span>12 PM</span>
        <span>6 PM</span>
        <span>11 PM</span>
      </div>
    </div>
  );
}

function WeeklyStepLadder({ logs }: { logs: DailyHealthMetric[] }) {
  if (logs.length === 0) return null;
  const maxSteps = Math.max(DAILY_STEP_GOAL, ...logs.map((entry) => entry.steps));
  const latestDate = logs[logs.length - 1]?.recorded_date;

  return (
    <div className="stack-tight" aria-label="7-day step ladder">
      <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.78rem", color: "#475569" }}>
        <span>7-day step ladder</span>
        <span>{`Goal: ${formatSteps(DAILY_STEP_GOAL)}`}</span>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: "0.35rem" }}>
        {[...logs].reverse().map((entry) => {
          const widthPct = entry.steps > 0 ? Math.max(3, Math.round((entry.steps / maxSteps) * 100)) : 0;
          const hitGoal = entry.steps >= DAILY_STEP_GOAL;
          const isToday = entry.recorded_date === latestDate;
          return (
            <div
              key={entry.recorded_date}
              style={{
                display: "grid",
                gridTemplateColumns: "2.4rem 1fr auto",
                gap: "0.5rem",
                alignItems: "center",
                fontSize: "0.8rem",
              }}
            >
              <span style={{ fontWeight: isToday ? 700 : 500, color: isToday ? "#0f172a" : "#475569" }}>
                {shortDayLabel(entry.recorded_date)}
              </span>
              <div
                style={{
                  height: "10px",
                  borderRadius: "999px",
                  background: "rgba(15, 23, 42, 0.08)",
                  overflow: "hidden",
                }}
              >
                <div
                  style={{
                    width: `${widthPct}%`,
                    height: "100%",
                    borderRadius: "999px",
                    background: hitGoal
                      ? "linear-gradient(90deg, #10b981, #059669)"
                      : "linear-gradient(90deg, #38bdf8, #0ea5e9)",
                  }}
                />
              </div>
              <span style={{ fontVariantNumeric: "tabular-nums", fontWeight: isToday ? 700 : 500, color: "#0f172a" }}>
                {formatSteps(entry.steps)}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function StepsSyncCard({ onSynced }: { onSynced?: () => void } = {}) {
  const titleId = useId();
  const isAndroid = isAndroidNativeApp();
  const [logs, setLogs] = useState<DailyHealthMetric[]>([]);
  const [today, setToday] = useState<DailyHealthMetric | null>(null);
  const [recentAvgSpeed, setRecentAvgSpeed] = useState<number | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [connected, setConnected] = useState(false);
  const [syncState, setSyncState] = useState<SyncState>({ status: "idle" });

  const loadServerMetrics = useCallback(async () => {
    try {
      const response = await apiClient.getDailyHealth(SYNC_DAYS);
      setLogs(response.logs);
      setToday(response.today);
      setRecentAvgSpeed(response.recent_avg_speed_kmh);
      setLastSyncedAt(response.last_synced_at);
    } catch {
      // Quiet fallback so Today stays usable offline or on older servers.
    }
  }, []);

  const syncFromHealthConnect = useCallback(
    async (promptForPermission: boolean) => {
      if (!isAndroidNativeApp()) return;
      setSyncState({ status: "syncing" });

      const availability = await checkHealthConnectAvailability();
      if (!availability.available) {
        setConnected(false);
        setSyncState({ status: "unavailable", reason: availability.reason });
        return;
      }

      let grantedTypes = await getGrantedHealthTypes();
      if (!grantedTypes.includes("steps") && promptForPermission) {
        try {
          grantedTypes = await requestHealthReadPermissions();
        } catch (error) {
          setSyncState({
            status: "error",
            message: error instanceof Error ? error.message : "Could not open Health Connect permissions.",
          });
          return;
        }
      }

      if (grantedTypes.length === 0) {
        setConnected(false);
        setSyncState(promptForPermission ? { status: "denied" } : { status: "idle" });
        return;
      }

      setConnected(true);
      try {
        const snapshot = await readHealthConnectSnapshot(grantedTypes, SYNC_DAYS);
        const synced = await apiClient.syncDailyHealth(snapshot.entries, snapshot.workouts);
        setLogs(synced.logs);
        setToday(synced.today);
        setRecentAvgSpeed(synced.recent_avg_speed_kmh);
        setLastSyncedAt(synced.last_synced_at);
        setSyncState({ status: "synced", days: synced.synced_days, workoutsImported: synced.workouts_imported });
        trackEvent("health_connect_sync", {
          synced_days: synced.synced_days,
          workouts_imported: synced.workouts_imported,
        });
        if (synced.workouts_imported > 0) {
          onSynced?.();
        }
      } catch (error) {
        setSyncState({ status: "error", message: friendlyMessage(error) });
      }
    },
    [onSynced],
  );

  useEffect(() => {
    void loadServerMetrics();
    if (!isAndroid) return;
    void syncFromHealthConnect(false);

    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        void syncFromHealthConnect(false);
      }
    };
    document.addEventListener("visibilitychange", handleVisibility);
    return () => document.removeEventListener("visibilitychange", handleVisibility);
  }, [isAndroid, loadServerMetrics, syncFromHealthConnect]);

  const todaySteps = today?.steps ?? 0;
  const todayFloors = today?.floors_climbed ?? 0;
  const todayDistance = today?.distance_meters ?? 0;
  const todayKcal = today?.active_kcal ?? 0;
  const pct = Math.min(100, Math.round((todaySteps / DAILY_STEP_GOAL) * 100));
  const syncTime = formatSyncTime(lastSyncedAt);
  const hasAnyData = logs.length > 0 || lastSyncedAt !== null;

  return (
    <GlassCard className="weight-card stack-tight" role="region" aria-labelledby={titleId} delay={0.08}>
      <div className="weight-head">
        <span className="weight-icon" aria-hidden="true">
          <Footprints size={20} />
        </span>
        <h2 id={titleId}>Google Health Steps &amp; Ladder</h2>
      </div>

      {hasAnyData || isAndroid ? (
        <>
          <div className="stack-tight">
            <p className="today-stat-value" data-testid="daily-steps-count">
              {`${formatSteps(todaySteps)} steps`}
            </p>
            <p className="text-muted">
              {`${pct}% of ${formatSteps(DAILY_STEP_GOAL)} step goal`}
              {syncTime ? ` · synced ${syncTime}` : ""}
            </p>
          </div>

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
              gap: "0.45rem",
            }}
          >
            <div style={{ padding: "0.5rem", borderRadius: "10px", background: "rgba(15, 23, 42, 0.04)" }}>
              <span style={{ display: "flex", alignItems: "center", gap: "0.25rem", fontSize: "0.72rem", color: "#64748b" }}>
                <Layers size={13} aria-hidden="true" /> Floors
              </span>
              <strong style={{ fontSize: "0.95rem" }} data-testid="daily-floors-count">
                {`${Number(todayFloors.toFixed(1))}`}
              </strong>
            </div>
            <div style={{ padding: "0.5rem", borderRadius: "10px", background: "rgba(15, 23, 42, 0.04)" }}>
              <span style={{ display: "flex", alignItems: "center", gap: "0.25rem", fontSize: "0.72rem", color: "#64748b" }}>
                <MapPin size={13} aria-hidden="true" /> Distance
              </span>
              <strong style={{ fontSize: "0.95rem" }} data-testid="daily-distance">
                {formatKm(todayDistance)}
              </strong>
            </div>
            <div style={{ padding: "0.5rem", borderRadius: "10px", background: "rgba(15, 23, 42, 0.04)" }}>
              <span style={{ display: "flex", alignItems: "center", gap: "0.25rem", fontSize: "0.72rem", color: "#64748b" }}>
                <Flame size={13} aria-hidden="true" /> Active
              </span>
              <strong style={{ fontSize: "0.95rem" }} data-testid="daily-active-kcal">
                {`${Math.round(todayKcal)} kcal`}
              </strong>
            </div>
          </div>

          {recentAvgSpeed !== null ? (
            <p className="text-muted" style={{ fontSize: "0.82rem" }}>
              {`Recent Health Connect walk pace: ${recentAvgSpeed.toFixed(1)} km/h (matched in Pace Studio)`}
            </p>
          ) : null}

          {today?.hourly_steps ? <HourlyStepLadder hours={today.hourly_steps} /> : null}
          {logs.length > 0 ? <WeeklyStepLadder logs={logs} /> : null}
        </>
      ) : (
        <p className="text-muted" style={{ display: "flex", alignItems: "flex-start", gap: "0.45rem", fontSize: "0.88rem" }}>
          <Smartphone size={16} aria-hidden="true" style={{ flexShrink: 0, marginTop: "2px" }} />
          <span>
            Google Health Connect runs on Android phones only (browsers cannot read it directly). Open WalkWise on Android and tap Connect Health Connect to sync exact steps, floors, distance, active calories, and walk pace here.
          </span>
        </p>
      )}

      {isAndroid ? (
        <div className="cluster">
          <GlassButton
            variant="secondary"
            disabled={syncState.status === "syncing"}
            onClick={() => void syncFromHealthConnect(true)}
          >
            <RefreshCw size={16} aria-hidden="true" />
            {syncState.status === "syncing" ? "Syncing…" : connected ? "Sync Now" : "Connect Health Connect"}
          </GlassButton>
          {syncState.status === "unavailable" || syncState.status === "denied" ? (
            <GlassButton variant="secondary" onClick={() => void openHealthConnectSettings()}>
              <Settings size={16} aria-hidden="true" />
              Health Settings
            </GlassButton>
          ) : null}
        </div>
      ) : null}

      {syncState.status === "unavailable" ? (
        <p className="text-muted" role="status">
          {`Health Connect is unavailable on this phone${syncState.reason ? ` (${syncState.reason})` : ""}. Install or enable Health Connect in Play Store / Settings.`}
        </p>
      ) : null}
      {syncState.status === "denied" ? (
        <p className="text-muted" role="status">
          Health Connect permission wasn't granted. Allow Steps (and Floors, Distance, Calories, Workouts) in Health Settings to sync.
        </p>
      ) : null}
      {syncState.status === "error" ? (
        <p className="form-alert" role="alert">
          {syncState.message}
        </p>
      ) : null}
      {syncState.status === "synced" ? (
        <p className="notice-bar" role="status">
          {syncState.workoutsImported > 0
            ? `Synced ${syncState.days} days & ${syncState.workoutsImported} new ${syncState.workoutsImported === 1 ? "walk" : "walks"} from Health Connect.`
            : `Synced ${syncState.days} ${syncState.days === 1 ? "day" : "days"} from Health Connect.`}
        </p>
      ) : null}
    </GlassCard>
  );
}
