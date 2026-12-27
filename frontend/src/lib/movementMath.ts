/**
 * Client-side mirror of the walking maths in backend/app/domain/met_engine.py, so a custom speed on the
 * Pace Studio slider is worked out live with the same anchors the server uses when the move is saved.
 */

const MIN_MET = 1.5;
const MAX_MET = 18;
const WALKING_MAX_KMH = 7.5;

/** Published walking anchors: [speed km/h, flat effort]. */
const WALKING_ANCHORS: readonly (readonly [number, number])[] = [
  [2.0, 2.0],
  [3.2, 2.5],
  [3.5, 2.7],
  [4.5, 3.3],
  [5.4, 4.3],
  [6.4, 5.0],
  [7.2, 7.0],
  [7.5, 7.5],
];

function clamp(value: number, low: number, high: number): number {
  return Math.max(low, Math.min(high, value));
}

function round(value: number, places: number): number {
  const factor = 10 ** places;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

function flatWalkingMet(speedKmh: number): number {
  const [firstSpeed, firstMet] = WALKING_ANCHORS[0]!;
  if (speedKmh <= firstSpeed) return firstMet;
  for (let index = 1; index < WALKING_ANCHORS.length; index += 1) {
    const [x0, y0] = WALKING_ANCHORS[index - 1]!;
    const [x1, y1] = WALKING_ANCHORS[index]!;
    if (speedKmh <= x1) return y0 + ((y1 - y0) * (speedKmh - x0)) / (x1 - x0);
  }
  return WALKING_ANCHORS[WALKING_ANCHORS.length - 1]![1];
}

/** Effort level of walking flat at `speedKmh`; matches the server to two decimals. */
export function walkingMet(speedKmh: number): number {
  if (speedKmh <= 0) throw new RangeError("speedKmh must be greater than 0");
  if (speedKmh <= WALKING_MAX_KMH) return round(clamp(flatWalkingMet(speedKmh), MIN_MET, MAX_MET), 2);
  const metersPerMinute = (speedKmh * 1000) / 60;
  return round(clamp((3.5 + 0.2 * metersPerMinute) / 3.5, MIN_MET, MAX_MET), 2);
}

/** Steps per minute a person naturally takes at `speedKmh`. */
export function estimateCadenceSpm(speedKmh: number): number {
  return Math.round(clamp(70 + (speedKmh - 2.5) * 16, 75, 155));
}

/** Calories for `durationMin` minutes at `met` for someone weighing `weightKg`. */
export function sessionKcal(met: number, weightKg: number, durationMin: number): number {
  return round(met * weightKg * (durationMin / 60), 1);
}

/** Minutes of this effort it takes to burn 100 kcal. */
export function minutesPer100Kcal(met: number, weightKg: number): number {
  return round(100 / ((met * weightKg) / 60), 1);
}
