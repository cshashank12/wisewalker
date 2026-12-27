import { estimateCadenceSpm } from "../lib/movementMath";
import {
  DEFAULT_FIGURE_SIZE,
  FIGURE_COLORS,
  FigureDefs,
  FigureFrame,
  FigureHead,
  FigureRings,
  SideArm,
  SideLeg,
  Torso,
  clampNumber,
  seconds,
  useFigureIds,
} from "./figureParts";

export interface AnimatedWalkerProps {
  /** Pace in km/h; drives the ground track, the length of each swing and the lean. */
  speedKmh: number;
  /** Steps per minute; worked out from the speed when left out. */
  cadenceSpm?: number;
  /** Freezes every loop in place. */
  paused?: boolean;
  /** Width in pixels; the height follows. */
  size?: number;
  /** Spoken description; defaults to the current pace. */
  label?: string;
}

const HIP = { x: 120, y: 104 } as const;
const GROUND_Y = 171;
/** One ground pattern (18 units) slides by every 0.9 s at 4.5 km/h, so a faster walk scrolls it quicker. */
const GROUND_LOOP_SECONDS_PER_KMH = 4.05;

/**
 * A walking figure whose whole rhythm follows the pace: one full stride lasts `60 / (cadence / 2)` seconds,
 * the swings and bob grow with speed, and the ground track scrolls in step with it.
 */
export function AnimatedWalker({ speedKmh, cadenceSpm, paused = false, size = DEFAULT_FIGURE_SIZE, label }: AnimatedWalkerProps) {
  const ids = useFigureIds();
  const speed = Number.isFinite(speedKmh) && speedKmh > 0 ? speedKmh : 0.5;
  const cadence = clampNumber(cadenceSpm && cadenceSpm > 0 ? cadenceSpm : estimateCadenceSpm(speed), 40, 220);
  const strideSec = 60 / (cadence / 2);
  const groundSec = clampNumber(GROUND_LOOP_SECONDS_PER_KMH / speed, 0.3, 3);
  const legSwing = clampNumber(14 + speed * 2.4, 20, 32);
  const armSwing = clampNumber(12 + speed * 3, 22, 36);
  const lean = clampNumber((speed - 3) * 1.6, 0, 7);
  // The hips dip as the legs spread, by exactly the height the swing costs.
  const dip = 60 * (1 - Math.cos((legSwing * Math.PI) / 180));
  const leanTransform = `rotate(${lean.toFixed(1)} ${HIP.x} ${HIP.y})`;

  return (
    <FigureFrame
      move="walk"
      label={label ?? `Person walking at ${speed.toFixed(1)} km/h`}
      size={size}
      paused={paused}
      cycleSec={strideSec}
      vars={{
        "--ground-duration": seconds(groundSec),
        "--leg-swing": `${legSwing.toFixed(1)}deg`,
        "--arm-swing": `${armSwing.toFixed(1)}deg`,
        "--dip": `${dip.toFixed(1)}px`,
      }}
    >
      <FigureDefs ids={ids} />
      <FigureRings ids={ids} cx={120} cy={92} r={64} />
      <ellipse className="walker-shadow" cx={HIP.x} cy={GROUND_Y + 1} rx="40" ry="4.5" />
      <line className="walker-ground-far" x1="16" y1={GROUND_Y + 8} x2="224" y2={GROUND_Y + 8} />
      <line className="walker-ground" x1="16" y1={GROUND_Y} x2="224" y2={GROUND_Y} />
      <g className="walker-body">
        <g transform={leanTransform}>
          <SideArm sx={121} sy={67} className="walker-arm walker-arm--back" color={FIGURE_COLORS.backArm} bend="walk" />
        </g>
        <SideLeg hx={HIP.x} hy={HIP.y} legClass="walker-leg walker-leg--back" shinClass="walker-shin" color={FIGURE_COLORS.backLeg} shoeColor={FIGURE_COLORS.backShoe} />
        <g transform={leanTransform}>
          <Torso ids={ids} x={HIP.x + 0.5} top={58} height={50} />
          <FigureHead ids={ids} cx={123} cy={40} view="side" />
        </g>
        <SideLeg hx={HIP.x} hy={HIP.y} legClass="walker-leg" shinClass="walker-shin" color={FIGURE_COLORS.frontLeg} shoeColor={FIGURE_COLORS.shoe} />
        <g transform={leanTransform}>
          <SideArm sx={121} sy={67} className="walker-arm" color={FIGURE_COLORS.frontArm} bend="walk" />
        </g>
      </g>
    </FigureFrame>
  );
}

export default AnimatedWalker;
