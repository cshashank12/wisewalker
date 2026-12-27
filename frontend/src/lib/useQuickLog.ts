import { useCallback, useRef, useState } from "react";

import { apiClient } from "../api/client";
import { friendlyMessage } from "../api/errors";
import type { ExerciseLog } from "../api/types";
import { newQuickLogId, toQuickLogInput, type PlannedMove } from "./dayPlan";

export interface QuickLogNotice {
  tone: "success" | "error";
  text: string;
}

/**
 * One-tap logging shared by Today and Quick Moves. Only one save runs at a time, and a move whose save
 * failed is retried under the same event id, so a reply that got lost on the way can never log it twice.
 */
export function useQuickLog(onLogged: (log: ExerciseLog, move: PlannedMove) => void) {
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<QuickLogNotice | null>(null);
  const pendingIds = useRef(new Map<string, string>());
  const savingRef = useRef(false);
  const onLoggedRef = useRef(onLogged);
  onLoggedRef.current = onLogged;

  const quickLog = useCallback(async (key: string, move: PlannedMove) => {
    if (savingRef.current) return;
    savingRef.current = true;
    setBusyKey(key);
    setNotice(null);

    let eventId = pendingIds.current.get(key);
    if (!eventId) {
      eventId = newQuickLogId();
      pendingIds.current.set(key, eventId);
    }

    let log: ExerciseLog;
    try {
      log = await apiClient.logExercise(toQuickLogInput(move, eventId));
    } catch (error) {
      savingRef.current = false;
      setBusyKey(null);
      setNotice({ tone: "error", text: friendlyMessage(error) });
      return;
    }

    pendingIds.current.delete(key);
    savingRef.current = false;
    setBusyKey(null);
    setNotice({ tone: "success", text: `Logged ${move.name} — nice work!` });
    onLoggedRef.current(log, move);
  }, []);

  const clearNotice = useCallback(() => setNotice(null), []);

  return { busyKey, notice, quickLog, showNotice: setNotice, clearNotice };
}
