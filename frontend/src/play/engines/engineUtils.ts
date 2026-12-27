import { MIN_LANDMARK_VISIBILITY } from "../pose/poseSmoothing";
import type { GameId, GameResultSummary, Landmark2D, RenderableParticle } from "../types";

/** The longest slice of time one `step()` will simulate, so a resumed tab never fast-forwards a game. */
export const MAX_STEP_SEC = 0.1;
export const DEFAULT_SEED = 0x57414c4b;

export const BURST_PARTICLE_COUNT = 12;
export const REDUCED_BURST_PARTICLE_COUNT = 4;
/** Keeps a long streak of bursts from piling up more particles than a frame can draw. */
export const MAX_PARTICLES = 60;

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** `Math.min(0.1, Math.max(0, dtSec))`, also treating NaN and infinity as "no time passed". */
export function clampDt(dtSec: number): number {
  return Number.isFinite(dtSec) ? Math.min(MAX_STEP_SEC, Math.max(0, dtSec)) : 0;
}

/** Moves `current` toward `target`, covering most of the gap at `rate` per second without ever overshooting. */
export function approach(current: number, target: number, rate: number, dt: number): number {
  return current + (target - current) * (1 - Math.exp(-rate * dt));
}

/** A landmark the tracker is confident about, or `null`. */
export function usablePoint(point: Landmark2D | null | undefined): Landmark2D | null {
  if (!point) return null;
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y) || !Number.isFinite(point.visibility)) return null;
  return point.visibility >= MIN_LANDMARK_VISIBILITY ? point : null;
}

export interface SeededRng {
  /** Uniform in `[0, 1)`. */
  next(): number;
  range(min: number, max: number): number;
  pick<T>(items: readonly T[]): T;
  /** Where the sequence stands now; store it in game state so the next `step()` carries on from here. */
  readonly seed: number;
}

/** Mulberry32: tiny, fast and fully deterministic, so tests and replays see the same game. */
export function createRng(seed: number): SeededRng {
  let a = Math.trunc(Number.isFinite(seed) ? seed : DEFAULT_SEED) | 0;
  const next = (): number => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    range: (min, max) => min + (max - min) * next(),
    pick: <T>(items: readonly T[]): T => items[Math.min(items.length - 1, Math.floor(next() * items.length))] as T,
    get seed() {
      return a;
    },
  };
}

/** A ring of sparkles flying out from `(x, y)`. Reduced motion gets a few short-lived ones that do not fall. */
export function spawnBurst(rng: SeededRng, x: number, y: number, palette: readonly string[], reducedMotion: boolean): RenderableParticle[] {
  const count = reducedMotion ? REDUCED_BURST_PARTICLE_COUNT : BURST_PARTICLE_COUNT;
  const particles: RenderableParticle[] = [];
  for (let index = 0; index < count; index += 1) {
    const angle = ((index + rng.next() * 0.6) / count) * Math.PI * 2;
    const speed = reducedMotion ? rng.range(0.08, 0.16) : rng.range(0.22, 0.5);
    const life = reducedMotion ? rng.range(0.25, 0.35) : rng.range(0.6, 0.95);
    particles.push({
      x,
      y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - (reducedMotion ? 0 : 0.12),
      color: palette[index % palette.length] ?? "#FFFFFF",
      radius: reducedMotion ? rng.range(0.008, 0.012) : rng.range(0.008, 0.016),
      life,
      maxLife: life,
      shape: index % 3 === 0 ? "star" : "circle",
    });
  }
  return particles;
}

const PARTICLE_GRAVITY = 0.7;

/** Ages and moves particles, dropping the ones that have faded. Returns new objects and leaves the input untouched. */
export function stepParticles(particles: readonly RenderableParticle[], dt: number, reducedMotion: boolean): RenderableParticle[] {
  const next: RenderableParticle[] = [];
  for (const particle of particles) {
    const life = particle.life - dt;
    if (life <= 0) continue;
    next.push({
      ...particle,
      x: particle.x + particle.vx * dt,
      y: particle.y + particle.vy * dt,
      vy: reducedMotion ? particle.vy : particle.vy + PARTICLE_GRAVITY * dt,
      life,
    });
  }
  return next;
}

export function appendParticles(existing: readonly RenderableParticle[], added: readonly RenderableParticle[]): RenderableParticle[] {
  const merged = [...existing, ...added];
  return merged.length > MAX_PARTICLES ? merged.slice(merged.length - MAX_PARTICLES) : merged;
}

function sanitizeElapsed(elapsedSec: number): number {
  return Number.isFinite(elapsedSec) ? Math.max(0, elapsedSec) : 0;
}

/** Played minutes to the nearest 0.1, never less than 0.1 (6 seconds). */
export function roundDurationMin(elapsedSec: number): number {
  return Math.max(0.1, Math.round((sanitizeElapsed(elapsedSec) / 60) * 10) / 10);
}

export function honestElapsedSec(elapsedSec: number): number {
  return sanitizeElapsed(elapsedSec);
}

/** `m:ss`, e.g. `0:42`. */
export function formatElapsed(elapsedSec: number): string {
  const whole = Math.floor(sanitizeElapsed(elapsedSec));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

export function starsForReps(reps: number, twoStarsAt: number, threeStarsAt: number): 1 | 2 | 3 {
  if (reps >= threeStarsAt) return 3;
  if (reps >= twoStarsAt) return 2;
  return 1;
}

export function countLabel(count: number, singular: string, plural: string): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

export interface SummarySpec {
  gameId: GameId;
  state: { score: number; reps: number; maxCombo: number };
  elapsedSec: number;
  twoStarsAt: number;
  threeStarsAt: number;
  /** What one rep is called, e.g. `squat` / `squats`. */
  unit: { singular: string; plural: string };
  /** Shown instead of a score line when nothing was counted. */
  emptyDetail: string;
}

/** Plain-language results card text shared by the adult games: honest time, honest reps, no jargon. */
export function buildSummary(spec: SummarySpec): GameResultSummary {
  const { state } = spec;
  const stars = starsForReps(state.reps, spec.twoStarsAt, spec.threeStarsAt);
  const elapsedSec = honestElapsedSec(spec.elapsedSec);
  const base = {
    gameId: spec.gameId,
    score: state.score,
    reps: state.reps,
    maxCombo: state.maxCombo,
    stars,
    elapsedSec,
    durationMin: roundDurationMin(elapsedSec),
  };
  if (state.reps === 0) {
    return { ...base, headline: "Warm-up complete", detail: spec.emptyDetail };
  }
  const praise = stars === 3 ? "fantastic!" : stars === 2 ? "nice work!" : "a great start!";
  return {
    ...base,
    headline: `${countLabel(state.reps, spec.unit.singular, spec.unit.plural)} — ${praise}`,
    detail: `You kept moving for ${formatElapsed(elapsedSec)}. Your best streak was ${state.maxCombo} in a row, worth ${state.score} points.`,
  };
}
