import { Footprints, RefreshCw, Settings, Smartphone } from "lucide-react";
import { useCallback, useEffect, useId, useState } from "react";

import { apiClient } from "../api/client";
import { friendlyMessage } from "../api/errors";
import {
  checkHealthConnectAvailability,
  hasStepsReadPermission,
  isAndroidNativeApp,
  openHealthConnectSettings,
  readRecentDailySteps,
  requestStepsReadPermission,
} from "../lib/healthConnect";
import { GlassButton, GlassCard } from "./GlassPrimitives";

const DAILY_STEP_GOAL = 7000;
const SYNC_DAYS = 7;

type SyncState =
  | { status: "idle" }
  | { status: "syncing" }
  | { status: "synced"; count: number }
  | { status: "unavailable"; reason?: string }
  | { status: "denied" }
  | { status: "error"; message: string };

function formatSteps(steps: number): string {
  return steps.toLocaleString();
}

function formatSyncTime(iso: string | null): string | null {
  if (!iso) return null;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

export function StepsSyncCard() {
  const titleId = useId();
  const isAndroid = isAndroidNativeApp();
  const [todaySteps, setTodaySteps] = useState(0);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [connected, setConnected] = useState(false);
  const [syncState, setSyncState] = useState<SyncState>({ status: "idle" });

  const loadServerSteps = useCallback(async () => {
    try {
      const response = await apiClient.listSteps(SYNC_DAYS);
      setTodaySteps(response.today_steps);
      setLastSyncedAt(response.last_synced_at);
    } catch {
      // Quiet fallback so the Today plan stays usable even if step history cannot load right now.
    }
  }, []);

  const syncFromHealthConnect = useCallback(async (promptForPermission: boolean) => {
    if (!isAndroidNativeApp()) return;
    setSyncState({ status: "syncing" });

    const availability = await checkHealthConnectAvailability();
    if (!availability.available) {
      setConnected(false);
      setSyncState({ status: "unavailable", reason: availability.reason });
      return;
    }

    let granted = await hasStepsReadPermission();
    if (!granted && promptForPermission) {
      try {
        granted = await requestStepsReadPermission();
      } catch (error) {
        setSyncState({
          status: "error",
          message: error instanceof Error ? error.message : "Could not open Health Connect permissions.",
        });
        return;
      }
    }

    if (!granted) {
      setConnected(false);
      setSyncState(promptForPermission ? { status: "denied" } : { status: "idle" });
      return;
    }

    setConnected(true);
    try {
      const entries = await readRecentDailySteps(SYNC_DAYS);
      if (entries.length === 0) {
        setSyncState({ status: "synced", count: 0 });
        return;
      }
      const synced = await apiClient.syncSteps(entries);
      setTodaySteps(synced.today_steps);
      setLastSyncedAt(synced.last_synced_at);
      setSyncState({ status: "synced", count: synced.synced_count });
    } catch (error) {
      setSyncState({ status: "error", message: friendlyMessage(error) });
    }
  }, []);

  useEffect(() => {
    void loadServerSteps();
    if (isAndroid) {
      void syncFromHealthConnect(false);
    }
  }, [isAndroid, loadServerSteps, syncFromHealthConnect]);

  // On web, keep the card quiet unless the user has already synced steps from the Android app.
  if (!isAndroid && todaySteps === 0 && !lastSyncedAt) {
    return null;
  }

  const pct = Math.min(100, Math.round((todaySteps / DAILY_STEP_GOAL) * 100));
  const syncTime = formatSyncTime(lastSyncedAt);

  return (
    <GlassCard className="weight-card stack-tight" role="region" aria-labelledby={titleId} delay={0.08}>
      <div className="weight-head">
        <span className="weight-icon" aria-hidden="true">
          <Footprints size={20} />
        </span>
        <h2 id={titleId}>Daily Steps</h2>
      </div>

      <div className="stack-tight">
        <p className="today-stat-value" data-testid="daily-steps-count">
          {`${formatSteps(todaySteps)} steps`}
        </p>
        <p className="text-muted">
          {`${pct}% of ${formatSteps(DAILY_STEP_GOAL)} step goal`}
          {syncTime ? ` · synced ${syncTime}` : ""}
        </p>
      </div>

      {isAndroid ? (
        <div className="cluster">
          <GlassButton
            variant="secondary"
            disabled={syncState.status === "syncing"}
            onClick={() => void syncFromHealthConnect(true)}
          >
            <RefreshCw size={16} aria-hidden="true" />
            {syncState.status === "syncing" ? "Syncing…" : connected ? "Sync Steps" : "Connect Health Connect"}
          </GlassButton>
          {syncState.status === "unavailable" || syncState.status === "denied" ? (
            <GlassButton variant="secondary" onClick={() => void openHealthConnectSettings()}>
              <Settings size={16} aria-hidden="true" />
              Health Settings
            </GlassButton>
          ) : null}
        </div>
      ) : (
        <p className="text-muted" style={{ display: "flex", alignItems: "center", gap: "0.4rem" }}>
          <Smartphone size={15} aria-hidden="true" />
          Synced from WalkWise on Android (Health Connect)
        </p>
      )}

      {syncState.status === "unavailable" ? (
        <p className="text-muted" role="status">
          Install or enable Health Connect on your phone to sync daily steps automatically.
        </p>
      ) : null}
      {syncState.status === "denied" ? (
        <p className="text-muted" role="status">
          Step permission wasn't granted. Allow Steps access in Health Connect settings to sync.
        </p>
      ) : null}
      {syncState.status === "error" ? (
        <p className="form-alert" role="alert">
          {syncState.message}
        </p>
      ) : null}
      {syncState.status === "synced" && syncState.count > 0 ? (
        <p className="notice-bar" role="status">
          {`Synced ${syncState.count} ${syncState.count === 1 ? "day" : "days"} from Health Connect.`}
        </p>
      ) : null}
    </GlassCard>
  );
}
