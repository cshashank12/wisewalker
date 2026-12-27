import { useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from "react";

import type { ForecastPoint, WeightForecast, WeightLog } from "../api/types";
import { formatLocalDate } from "../lib/dayPlan";

export interface ForecastChartProps {
  /** Recent weigh-ins, each with its smoothed trend value. */
  history: WeightLog[];
  forecast: WeightForecast;
  targetWeightKg: number;
}

type Point = readonly [number, number];

const FUTURE_DAYS = 84;
const MIN_PAST_DAYS = 14;
const MS_PER_DAY = 86_400_000;
const DEFAULT_WIDTH = 720;
const MIN_WIDTH = 300;
const MAX_WIDTH = 1100;
const NICE_STEPS = [0.5, 1, 2, 5, 10, 20, 50, 100];
const WEEK_LABELS = [
  { week: 4, text: "+4 wk" },
  { week: 8, text: "+8 wk" },
] as const;

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

/** Whole days since 1970 for a `YYYY-MM-DD` date, so day gaps never wobble with daylight saving. */
function dayNumber(isoDate: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate);
  if (!match) return Number.NaN;
  return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) / MS_PER_DAY;
}

const oneDecimal = (value: number) => value.toFixed(1);

function niceScale(low: number, high: number): { min: number; max: number; step: number; ticks: number[] } {
  const span = Math.max(high - low, 1);
  const rough = span / 6;
  const step = NICE_STEPS.find((candidate) => candidate >= rough) ?? 200;
  const min = Math.floor(low / step) * step;
  const max = Math.ceil(high / step) * step;
  const count = Math.round((max - min) / step);
  const ticks = Array.from({ length: count + 1 }, (_, index) => Math.round((min + index * step) * 100) / 100);
  return { min, max, step, ticks };
}

/** Smooth curve segments (Catmull-Rom turned into cubic Béziers) through evenly spaced points. */
function curveSegments(points: readonly Point[]): string {
  let path = "";
  points.forEach((from, index) => {
    const to = points[index + 1];
    if (!to) return;
    const before = points[index - 1] ?? from;
    const after = points[index + 2] ?? to;
    const c1x = from[0] + (to[0] - before[0]) / 6;
    const c1y = from[1] + (to[1] - before[1]) / 6;
    const c2x = to[0] - (after[0] - from[0]) / 6;
    const c2y = to[1] - (after[1] - from[1]) / 6;
    path += ` C ${oneDecimal(c1x)} ${oneDecimal(c1y)} ${oneDecimal(c2x)} ${oneDecimal(c2y)} ${oneDecimal(to[0])} ${oneDecimal(to[1])}`;
  });
  return path;
}

function curvePath(points: readonly Point[]): string {
  const [start] = points;
  return start ? `M ${oneDecimal(start[0])} ${oneDecimal(start[1])}${curveSegments(points)}` : "";
}

function linePath(points: readonly Point[]): string {
  return points.map(([x, y], index) => `${index === 0 ? "M" : "L"} ${oneDecimal(x)} ${oneDecimal(y)}`).join(" ");
}

function bandPath(upper: readonly Point[], lower: readonly Point[]): string {
  const backwards = [...lower].reverse();
  const [turn] = backwards;
  if (upper.length < 2 || !turn) return "";
  return `${curvePath(upper)} L ${oneDecimal(turn[0])} ${oneDecimal(turn[1])}${curveSegments(backwards)} Z`;
}

/** The chart is drawn in real pixels, so text stays readable on a phone instead of shrinking with the width. */
function useChartWidth(ref: RefObject<HTMLDivElement | null>): number {
  const [width, setWidth] = useState(DEFAULT_WIDTH);

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return undefined;
    const measure = () => {
      const measured = Math.round(element.getBoundingClientRect().width);
      if (measured > 0) setWidth(clamp(measured, MIN_WIDTH, MAX_WIDTH));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);

  return width;
}

/** Where the forecast's "today" sits, even if the first point is somehow missing. */
function todayNumber(forecast: WeightForecast, history: WeightLog[]): number {
  const fromForecast = dayNumber(forecast.weekly_points[0]?.date ?? "");
  if (Number.isFinite(fromForecast)) return fromForecast;
  const newest = Math.max(...history.map((log) => dayNumber(log.recorded_date)).filter(Number.isFinite));
  return Number.isFinite(newest) ? newest : dayNumber(formatLocalDate());
}

function describeChart(forecast: WeightForecast, last: ForecastPoint | undefined, targetWeightKg: number): string {
  const parts = [`Weight forecast chart. Your smoothed trend is ${oneDecimal(forecast.current_trend_weight_kg)} kg today.`];
  const projected = `In 12 weeks you are projected to be at ${oneDecimal(forecast.week_12_kg)} kg`;
  const atCurrentPace = last && forecast.simulated_extra_kcal_per_day > 0 ? `, compared with ${oneDecimal(last.baseline_kg)} kg at your current pace` : "";
  const range = last ? `, most likely between ${oneDecimal(last.band_low_kg)} and ${oneDecimal(last.band_high_kg)} kg.` : ".";
  parts.push(`${projected}${atCurrentPace}${range}`);
  if (isFiniteNumber(targetWeightKg)) parts.push(`Your goal is ${oneDecimal(targetWeightKg)} kg.`);
  return parts.join(" ");
}

/**
 * Lets a forecast curve glide to its new shape in browsers that can animate a path; others simply redraw.
 * The paths are re-created when the chart is resized, so resizing never drags a curve behind the axes.
 */
function morphStyle(path: string): CSSProperties {
  return { d: `path("${path}")` } as CSSProperties;
}

export function ForecastChart({ history, forecast, targetWeightKg }: ForecastChartProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const width = useChartWidth(containerRef);
  const compact = width < 520;
  const height = Math.round(clamp(width * 0.52, 250, 380));
  const margin = { top: 30, right: compact ? 14 : 22, bottom: 42, left: compact ? 40 : 48 };
  const plotWidth = width - margin.left - margin.right;
  const plotHeight = height - margin.top - margin.bottom;
  const plotRight = margin.left + plotWidth;
  const plotBottom = margin.top + plotHeight;

  const points = forecast.weekly_points.filter((point) =>
    [point.week, point.baseline_kg, point.projected_kg, point.band_low_kg, point.band_high_kg].every(isFiniteNumber),
  );
  const nowDay = todayNumber(forecast, history);
  const past = history
    .map((log) => ({ log, offset: Math.min(0, dayNumber(log.recorded_date) - nowDay) }))
    .filter((row) => Number.isFinite(row.offset) && isFiniteNumber(row.log.weight_kg) && isFiniteNumber(row.log.trend_weight_kg))
    .sort((a, b) => a.offset - b.offset);

  const pastDays = Math.max(MIN_PAST_DAYS, ...past.map((row) => -row.offset));
  const pastShare = past.length > 0 ? clamp(pastDays / (pastDays + FUTURE_DAYS), 0.22, 0.4) : 0.22;
  const nowX = margin.left + plotWidth * pastShare;
  const xForPast = (offset: number) => nowX + (clamp(offset, -pastDays, 0) / pastDays) * (nowX - margin.left);
  const xForWeek = (week: number) => nowX + (clamp(week * 7, 0, FUTURE_DAYS) / FUTURE_DAYS) * (plotRight - nowX);

  const values = [
    ...past.flatMap((row) => [row.log.weight_kg, row.log.trend_weight_kg]),
    ...points.flatMap((point) => [point.baseline_kg, point.projected_kg, point.band_low_kg, point.band_high_kg]),
    forecast.current_trend_weight_kg,
    targetWeightKg,
  ].filter(isFiniteNumber);
  const lowest = values.length > 0 ? Math.min(...values) : 50;
  const highest = values.length > 0 ? Math.max(...values) : 100;
  const pad = Math.max((highest - lowest) * 0.08, 0.4);
  const scale = niceScale(lowest - pad, highest + pad);
  const yFor = (kg: number) => margin.top + ((scale.max - kg) / (scale.max - scale.min)) * plotHeight;

  const trendDots = past.map((row) => ({ id: row.log.id, x: xForPast(row.offset), y: yFor(row.log.weight_kg) }));
  const trendLine = past.map((row) => [xForPast(row.offset), yFor(row.log.trend_weight_kg)] as const);
  const baselineLine = points.map((point) => [xForWeek(point.week), yFor(point.baseline_kg)] as const);
  const projectedLine = points.map((point) => [xForWeek(point.week), yFor(point.projected_kg)] as const);
  const bandHigh = points.map((point) => [xForWeek(point.week), yFor(point.band_high_kg)] as const);
  const bandLow = points.map((point) => [xForWeek(point.week), yFor(point.band_low_kg)] as const);
  const last = points[points.length - 1];
  const startY = yFor(isFiniteNumber(forecast.current_trend_weight_kg) ? forecast.current_trend_weight_kg : (points[0]?.projected_kg ?? scale.min));

  const goalVisible = isFiniteNumber(targetWeightKg);
  const goalY = goalVisible ? yFor(targetWeightKg) : 0;
  const goalLabelY = goalY - 7 < margin.top + 8 ? goalY + 15 : goalY - 7;
  const tickDecimals = scale.step < 1 ? 1 : 0;
  const axisY = plotBottom + 22;

  const projectionPath = curvePath(projectedLine);
  const baselinePath = curvePath(baselineLine);
  const bandShape = bandPath(bandHigh, bandLow);

  return (
    <div className="forecast-chart" ref={containerRef}>
      <svg
        className="forecast-chart-svg"
        viewBox={`0 0 ${width} ${height}`}
        width="100%"
        height={height}
        role="img"
        aria-label={describeChart(forecast, last, targetWeightKg)}
      >
        <text className="chart-axis-text chart-unit" x={margin.left - 8} y={margin.top - 12} textAnchor="end">
          kg
        </text>
        {scale.ticks.map((tick) => (
          <g key={tick}>
            <line className="chart-grid" x1={margin.left} x2={plotRight} y1={yFor(tick)} y2={yFor(tick)} />
            <text className="chart-axis-text" x={margin.left - 8} y={yFor(tick) + 4} textAnchor="end">
              {tick.toFixed(tickDecimals)}
            </text>
          </g>
        ))}

        {bandShape ? <path key={`band-${width}`} className="chart-band chart-morph" d={bandShape} style={morphStyle(bandShape)} /> : null}

        {goalVisible ? (
          <g>
            <line className="chart-goal" x1={margin.left} x2={plotRight} y1={goalY} y2={goalY} />
            <text className="chart-goal-text" x={margin.left + 8} y={goalLabelY} textAnchor="start">
              {`Goal: ${oneDecimal(targetWeightKg)} kg`}
            </text>
          </g>
        ) : null}

        <line className="chart-today" x1={nowX} x2={nowX} y1={margin.top} y2={plotBottom} />
        <text className="chart-today-text" x={nowX} y={margin.top - 10} textAnchor="middle">
          Today
        </text>

        {trendLine.length >= 2 ? <path className="chart-trend" d={linePath(trendLine)} /> : null}
        {baselinePath ? <path key={`pace-${width}`} className="chart-baseline chart-morph" d={baselinePath} style={morphStyle(baselinePath)} /> : null}
        {projectionPath ? <path key={`projection-${width}`} className="chart-projection chart-morph" d={projectionPath} style={morphStyle(projectionPath)} /> : null}

        {trendDots.map((dot) => (
          <circle key={dot.id} className="chart-dot" cx={dot.x} cy={dot.y} r={3.4} />
        ))}
        <circle className="chart-start" cx={nowX} cy={startY} r={4.6} />
        {last ? <circle className="chart-endpoint" cx={xForWeek(last.week)} cy={yFor(last.projected_kg)} r={6} /> : null}

        <text className="chart-axis-text" x={margin.left} y={axisY} textAnchor="start">
          Past
        </text>
        <text className="chart-axis-text chart-axis-text--now" x={nowX} y={axisY} textAnchor="middle">
          Now
        </text>
        {WEEK_LABELS.map(({ week, text }) => (
          <text key={week} className="chart-axis-text" x={xForWeek(week)} y={axisY} textAnchor="middle">
            {text}
          </text>
        ))}
        <text className="chart-axis-text" x={plotRight} y={axisY} textAnchor="end">
          +12 wk
        </text>
      </svg>

      <ul className="chart-legend" aria-label="Chart key">
        <li>
          <span className="legend-swatch legend-swatch--dot" aria-hidden="true" />
          Weigh-ins
        </li>
        <li>
          <span className="legend-swatch legend-swatch--trend" aria-hidden="true" />
          Smoothed trend
        </li>
        <li>
          <span className="legend-swatch legend-swatch--pace" aria-hidden="true" />
          Current pace
        </li>
        <li>
          <span className="legend-swatch legend-swatch--forecast" aria-hidden="true" />
          {forecast.simulated_extra_kcal_per_day > 0 ? "With your small moves" : "Your forecast"}
        </li>
        <li>
          <span className="legend-swatch legend-swatch--band" aria-hidden="true" />
          Likely range
        </li>
        <li>
          <span className="legend-swatch legend-swatch--goal" aria-hidden="true" />
          Goal
        </li>
      </ul>
    </div>
  );
}

export default ForecastChart;
