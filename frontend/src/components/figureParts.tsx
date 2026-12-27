import { useId, type CSSProperties, type ReactNode } from "react";

/** Shared pieces of the movement figures: one palette, one frame, one face. */

export const FIGURE_WIDTH = 240;
export const FIGURE_HEIGHT = 190;
export const DEFAULT_FIGURE_SIZE = 240;

export const FIGURE_COLORS = {
  frontLeg: "#0F766E",
  backLeg: "#2DD4BF",
  frontArm: "#0284C7",
  backArm: "#7DD3FC",
  shoe: "#EA580C",
  backShoe: "#FB923C",
  outline: "#047857",
} as const;

export interface FigureIds {
  body: string;
  head: string;
  ring: string;
  surface: string;
}

/** Gradient ids must be unique per figure, since several can share one page. */
export function useFigureIds(): FigureIds {
  const base = `fig${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  return { body: `${base}-body`, head: `${base}-head`, ring: `${base}-ring`, surface: `${base}-surface` };
}

export function FigureDefs({ ids }: { ids: FigureIds }) {
  return (
    <defs>
      <linearGradient id={ids.body} gradientUnits="userSpaceOnUse" x1="0" y1="52" x2="0" y2="136">
        <stop offset="0" stopColor="#10B981" />
        <stop offset="0.55" stopColor="#0D9488" />
        <stop offset="1" stopColor="#0284C7" />
      </linearGradient>
      <radialGradient id={ids.head} cx="0.4" cy="0.32" r="0.8">
        <stop offset="0" stopColor="#14776D" />
        <stop offset="1" stopColor="#0B3B35" />
      </radialGradient>
      <linearGradient id={ids.ring} gradientUnits="userSpaceOnUse" x1="40" y1="20" x2="200" y2="170">
        <stop offset="0" stopColor="#10B981" />
        <stop offset="1" stopColor="#0EA5E9" />
      </linearGradient>
      <linearGradient id={ids.surface} gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="240" y2="190">
        <stop offset="0" stopColor="rgba(16, 185, 129, 0.34)" />
        <stop offset="1" stopColor="rgba(2, 132, 199, 0.26)" />
      </linearGradient>
    </defs>
  );
}

export function clampNumber(value: number, low: number, high: number): number {
  return Math.max(low, Math.min(high, value));
}

/** CSS time value with at most three decimals, e.g. `0.909s`. */
export function seconds(value: number): string {
  return `${Number(value.toFixed(3))}s`;
}

interface FigureFrameProps {
  /** Which move this draws; lets tests and styles tell the figures apart. */
  move: string;
  label: string;
  size: number;
  paused: boolean;
  /** Seconds for one full cycle of the move; every loop in the figure keys off it. */
  cycleSec: number;
  vars?: Record<string, string>;
  children: ReactNode;
}

/** The accessible SVG shell. `animationPlayState` is inherited by every loop inside, so pausing is one switch. */
export function FigureFrame({ move, label, size, paused, cycleSec, vars, children }: FigureFrameProps) {
  const style = {
    "--stride-duration": seconds(cycleSec),
    ...vars,
    animationPlayState: paused ? "paused" : "running",
  } as CSSProperties;

  return (
    <svg
      className="fig-root"
      viewBox={`0 0 ${FIGURE_WIDTH} ${FIGURE_HEIGHT}`}
      width={size}
      height={Math.round((size * FIGURE_HEIGHT) / FIGURE_WIDTH)}
      role="img"
      aria-label={label}
      focusable="false"
      data-move={move}
      data-paused={paused ? "true" : "false"}
      style={style}
    >
      {children}
    </svg>
  );
}

interface FigureRingsProps {
  ids: FigureIds;
  cx: number;
  cy: number;
  r: number;
}

/** Two staggered rings that pulse once per cycle, like a heartbeat of the move's rhythm. */
export function FigureRings({ ids, cx, cy, r }: FigureRingsProps) {
  const origin = { transformOrigin: `${cx}px ${cy}px` };
  return (
    <>
      <circle className="fig-ring" cx={cx} cy={cy} r={r} stroke={`url(#${ids.ring})`} style={origin} />
      <circle className="fig-ring fig-ring--late" cx={cx} cy={cy} r={r} stroke={`url(#${ids.ring})`} style={origin} />
    </>
  );
}

interface FigureHeadProps {
  ids: FigureIds;
  cx: number;
  cy: number;
  r?: number;
  view: "side" | "front" | "calm";
}

/** A friendly face: side view looks ahead and smiles, front view smiles, calm view rests with closed eyes. */
export function FigureHead({ ids, cx, cy, r = 13, view }: FigureHeadProps) {
  return (
    <g>
      <circle cx={cx} cy={cy} r={r} fill={`url(#${ids.head})`} />
      <path
        d={`M${cx - r + 1.4} ${cy - 4} Q${cx} ${cy - r - 3.4} ${cx + r - 1.4} ${cy - 4}`}
        fill="none"
        stroke={FIGURE_COLORS.shoe}
        strokeWidth="3.2"
        strokeLinecap="round"
      />
      {view === "side" ? (
        <>
          <circle cx={cx + 6} cy={cy + 0.5} r="1.7" fill="#fff" />
          <path d={`M${cx + 3} ${cy + 5.5} q3 2.6 6.2 0`} fill="none" stroke="#fff" strokeWidth="1.6" strokeLinecap="round" />
        </>
      ) : null}
      {view === "front" ? (
        <>
          <circle cx={cx - 4.8} cy={cy + 0.5} r="1.6" fill="#fff" />
          <circle cx={cx + 4.8} cy={cy + 0.5} r="1.6" fill="#fff" />
          <path d={`M${cx - 4} ${cy + 5} q4 3.4 8 0`} fill="none" stroke="#fff" strokeWidth="1.6" strokeLinecap="round" />
        </>
      ) : null}
      {view === "calm" ? (
        <>
          <path d={`M${cx - 8} ${cy + 0.5} q3 2.2 6 0`} fill="none" stroke="#fff" strokeWidth="1.5" strokeLinecap="round" />
          <path d={`M${cx + 2} ${cy + 0.5} q3 2.2 6 0`} fill="none" stroke="#fff" strokeWidth="1.5" strokeLinecap="round" />
          <path d={`M${cx - 3.4} ${cy + 6} q3.4 2.4 6.8 0`} fill="none" stroke="#fff" strokeWidth="1.5" strokeLinecap="round" />
        </>
      ) : null}
    </g>
  );
}

interface SideLegProps {
  hx: number;
  hy: number;
  legClass: string;
  shinClass: string;
  color: string;
  /** Draws a shoe on the shin when set; squats and calf raises plant their own. */
  shoeColor?: string;
  /** Wraps the shoe in its own group so it can be kept flat while the shin tilts. */
  shoeClass?: string;
}

/** Thigh and shin of a side-view leg; the shin group rotates at the knee inside the thigh group. */
export function SideLeg({ hx, hy, legClass, shinClass, color, shoeColor, shoeClass }: SideLegProps) {
  return (
    <g className={legClass}>
      <path className="fig-limb" d={`M${hx} ${hy} V${hy + 30}`} stroke={color} strokeWidth="9.5" />
      <g className={shinClass}>
        <path className="fig-limb" d={`M${hx} ${hy + 30} V${hy + 60}`} stroke={color} strokeWidth="9" />
        {shoeColor ? (
          <g className={shoeClass}>
            <path className="fig-limb" d={`M${hx - 6} ${hy + 63} H${hx + 10}`} stroke={shoeColor} strokeWidth="6.5" />
          </g>
        ) : null}
      </g>
    </g>
  );
}

interface SideArmProps {
  sx: number;
  sy: number;
  className: string;
  color: string;
  bend: "walk" | "pump" | "straight";
}

const ARM_SHAPES: Record<SideArmProps["bend"], (sx: number, sy: number) => string> = {
  walk: (sx, sy) => `M${sx} ${sy} V${sy + 22} L${sx + 11} ${sy + 35}`,
  pump: (sx, sy) => `M${sx} ${sy} V${sy + 19} L${sx + 17} ${sy + 19}`,
  straight: (sx, sy) => `M${sx} ${sy} V${sy + 40}`,
};

export function SideArm({ sx, sy, className, color, bend }: SideArmProps) {
  return (
    <g className={className}>
      <path className="fig-limb" d={ARM_SHAPES[bend](sx, sy)} stroke={color} strokeWidth="6.5" />
    </g>
  );
}

interface TorsoProps {
  ids: FigureIds;
  x: number;
  top: number;
  height: number;
  width?: number;
}

/** Pill-shaped shirt filled with the emerald-to-sky gradient. */
export function Torso({ ids, x, top, height, width = 19 }: TorsoProps) {
  return <rect x={x - width / 2} y={top} width={width} height={height} rx={width / 2} fill={`url(#${ids.body})`} />;
}
