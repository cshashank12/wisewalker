/** Small formatting helpers shared by the Play stage and its results card. */

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

/** `mm:ss`, rounded to the nearest second so tiny timing noise never shows up on screen. */
export function formatPlayClock(totalSec: number): string {
  const whole = Number.isFinite(totalSec) ? Math.max(0, Math.round(totalSec)) : 0;
  return `${pad(Math.floor(whole / 60))}:${pad(whole % 60)}`;
}

/** Time left in a round as `mm:ss`; a hair of floating-point noise never makes the clock show a second too many. */
export function formatCountdownClock(remainingSec: number): string {
  const whole = Number.isFinite(remainingSec) ? Math.max(0, Math.ceil(remainingSec - 1e-6)) : 0;
  return `${pad(Math.floor(whole / 60))}:${pad(whole % 60)}`;
}

/** `0.5`, `1`, `2.5`: minutes the way a person would write them. */
export function formatMinutes(minutes: number): string {
  return String(Number(minutes.toFixed(1)));
}

export function formatKcal(value: number): string {
  return value < 10 ? formatMinutes(value) : String(Math.round(value));
}

/** One id per finished round: saving it twice can never count it twice. */
export function newPlayLogId(): string {
  const random = globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
  return `web-play-${random}`;
}
