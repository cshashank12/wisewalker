import { useCallback, useEffect, useState } from "react";

export interface FullscreenStageControls {
  supported: boolean;
  isFullscreen: boolean;
  enter: () => void;
  exit: () => void;
  toggle: () => void;
}

/** True when the current browser exposes the Fullscreen API on the document root. */
export function isFullscreenSupported(): boolean {
  return (
    typeof document !== "undefined" &&
    typeof document.documentElement?.requestFullscreen === "function"
  );
}

/** Requests browser full screen on the document root, silently ignoring unsupported or blocked attempts. */
export function requestStageFullscreen(): void {
  if (!isFullscreenSupported() || document.fullscreenElement) return;
  try {
    void Promise.resolve(document.documentElement.requestFullscreen()).catch(() => undefined);
  } catch {
    // Blocked or unsupported — edge-to-edge full-viewport CSS still fills the window cleanly.
  }
}

/** Exits browser full screen only when active, silently ignoring errors. */
export function exitStageFullscreen(): void {
  if (typeof document === "undefined" || !document.fullscreenElement || typeof document.exitFullscreen !== "function") return;
  try {
    void Promise.resolve(document.exitFullscreen()).catch(() => undefined);
  } catch {
    // Already exited or unsupported.
  }
}

/**
 * Shared Fullscreen API lifecycle hook for Movement and Face Play stages.
 * Syncs with browser `fullscreenchange` events and leaves edge-to-edge layout working cleanly when unavailable.
 */
export function useFullscreenStage(): FullscreenStageControls {
  const supported = isFullscreenSupported();
  const [isFullscreen, setIsFullscreen] = useState<boolean>(() =>
    typeof document !== "undefined" && Boolean(document.fullscreenElement),
  );

  useEffect(() => {
    if (typeof document === "undefined") return;
    const sync = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", sync);
    sync();
    return () => document.removeEventListener("fullscreenchange", sync);
  }, []);

  const enter = useCallback(() => requestStageFullscreen(), []);
  const exit = useCallback(() => exitStageFullscreen(), []);
  const toggle = useCallback(() => {
    if (typeof document !== "undefined" && document.fullscreenElement) exitStageFullscreen();
    else requestStageFullscreen();
  }, []);

  return { supported, isFullscreen, enter, exit, toggle };
}
