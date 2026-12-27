import { AnimatedWalker } from "./AnimatedWalker";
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
  useFigureIds,
} from "./figureParts";

export interface MicroMoveFigureProps {
  /** Catalog slug such as `stair_snack`, or `custom`. Anything starting with `walk_` is drawn as a walker. */
  exerciseSlug: string;
  speedKmh?: number | null;
  cadenceSpm?: number | null;
  paused?: boolean;
  /** Width in pixels; the height follows. */
  size?: number;
}

interface FigureProps {
  cadenceSpm?: number | null;
  paused: boolean;
  size: number;
}

const WALK_DEFAULT_KMH: Record<string, number> = {
  walk_stroll: 3.5,
  walk_steady: 4.5,
  walk_brisk: 5.4,
  walk_power: 6.4,
  walk_indoor: 4.2,
};

/** Rhythm for a two-step cycle at the given steps per minute, or the move's own natural rhythm. */
function twoStepCycle(cadenceSpm: number | null | undefined, fallbackSec: number): number {
  return cadenceSpm && cadenceSpm > 0 ? 120 / cadenceSpm : fallbackSec;
}

// --- stairs ------------------------------------------------------------------------------

const STAIR_RUN = 34;
const STAIR_RISE = 22;

/** Top edge of a long staircase rising to the right, closed off below so it can be filled. */
function stairsPath(): string {
  const first = -4;
  const last = 8;
  const startX = 96 + STAIR_RUN * first;
  let d = `M${startX} ${166 - STAIR_RISE * first}`;
  for (let step = first; step <= last; step += 1) {
    d += ` H${130 + STAIR_RUN * step} V${166 - STAIR_RISE * (step + 1)}`;
  }
  return `${d} V400 H${startX} Z`;
}

const STAIRS_PATH = stairsPath();

function StairClimb({ cadenceSpm, paused, size }: FigureProps) {
  const ids = useFigureIds();
  const hip = { x: 122, y: 108 };
  const lean = `rotate(14 ${hip.x} ${hip.y})`;

  return (
    <FigureFrame move="stair_snack" label="Person climbing stairs" size={size} paused={paused} cycleSec={twoStepCycle(cadenceSpm, 1.3)} vars={{ "--arm-swing": "38deg" }}>
      <FigureDefs ids={ids} />
      <FigureRings ids={ids} cx={120} cy={92} r={64} />
      <g className="stair-steps">
        <path d={STAIRS_PATH} fill={`url(#${ids.surface})`} stroke={FIGURE_COLORS.outline} strokeWidth="3" strokeLinejoin="round" />
      </g>
      <g transform={lean}>
        <SideArm sx={123} sy={71} className="stair-arm stair-arm--back" color={FIGURE_COLORS.backArm} bend="pump" />
      </g>
      <SideLeg hx={hip.x} hy={hip.y} legClass="stair-leg stair-leg--back" shinClass="stair-shin" color={FIGURE_COLORS.backLeg} shoeColor={FIGURE_COLORS.backShoe} shoeClass="stair-shoe" />
      <g transform={lean}>
        <Torso ids={ids} x={hip.x + 0.5} top={62} height={50} />
        <FigureHead ids={ids} cx={125} cy={44} view="side" />
      </g>
      <SideLeg hx={hip.x} hy={hip.y} legClass="stair-leg" shinClass="stair-shin" color={FIGURE_COLORS.frontLeg} shoeColor={FIGURE_COLORS.shoe} shoeClass="stair-shoe" />
      <g transform={lean}>
        <SideArm sx={123} sy={71} className="stair-arm" color={FIGURE_COLORS.frontArm} bend="pump" />
      </g>
    </FigureFrame>
  );
}

// --- squats ------------------------------------------------------------------------------

function AirSquats({ paused, size }: FigureProps) {
  const ids = useFigureIds();
  const hip = { x: 120, y: 104 };

  return (
    <FigureFrame move="air_squats" label="Person doing air squats" size={size} paused={paused} cycleSec={3.4}>
      <FigureDefs ids={ids} />
      <FigureRings ids={ids} cx={120} cy={92} r={64} />
      <ellipse className="fig-shadow" cx={hip.x} cy="172" rx="44" ry="4.5" />
      <path className="fig-limb" d="M109 167 H125" stroke={FIGURE_COLORS.backShoe} strokeWidth="6.5" />
      <path className="fig-limb" d="M114 167 H130" stroke={FIGURE_COLORS.shoe} strokeWidth="6.5" />
      <g className="squat-body">
        <g transform="translate(-5 0)">
          <SquatLeg hx={hip.x} hy={hip.y} color={FIGURE_COLORS.backLeg} />
        </g>
        <g className="squat-torso">
          <g transform="translate(-4 0)">
            <SideArm sx={121} sy={67} className="squat-arm" color={FIGURE_COLORS.backArm} bend="straight" />
          </g>
          <Torso ids={ids} x={hip.x + 0.5} top={58} height={50} />
          <FigureHead ids={ids} cx={123} cy={40} view="side" />
          <SideArm sx={121} sy={67} className="squat-arm" color={FIGURE_COLORS.frontArm} bend="straight" />
        </g>
        <SquatLeg hx={hip.x} hy={hip.y} color={FIGURE_COLORS.frontLeg} />
      </g>
    </FigureFrame>
  );
}

function SquatLeg({ hx, hy, color }: { hx: number; hy: number; color: string }) {
  return <SideLeg hx={hx} hy={hy} legClass="squat-thigh" shinClass="squat-shin" color={color} />;
}

// --- calf raises -------------------------------------------------------------------------

function CalfRaises({ paused, size }: FigureProps) {
  const ids = useFigureIds();
  const hip = { x: 128, y: 104 };
  const shoulder = { x: 129, y: 67 };

  return (
    <FigureFrame move="soleus_calf" label="Person rising onto their toes for calf raises" size={size} paused={paused} cycleSec={1.8}>
      <FigureDefs ids={ids} />
      <FigureRings ids={ids} cx={120} cy={92} r={64} />
      <rect x="170" y="12" width="9" height="160" rx="4.5" fill={`url(#${ids.surface})`} stroke={FIGURE_COLORS.outline} strokeWidth="2" />
      <ellipse className="fig-shadow" cx={hip.x + 6} cy="172" rx="40" ry="4.5" />
      <g transform="translate(-5 0)">
        <path className="fig-limb calf-shoe" d="M127 167 H144" stroke={FIGURE_COLORS.backShoe} strokeWidth="6.5" />
      </g>
      <path className="fig-limb calf-shoe" d="M127 167 H144" stroke={FIGURE_COLORS.shoe} strokeWidth="6.5" />
      <g className="calf-body">
        <path className="fig-limb" d={`M${hip.x - 5} ${hip.y} V164`} stroke={FIGURE_COLORS.backLeg} strokeWidth="9.5" />
        <g transform={`rotate(-82 ${shoulder.x} ${shoulder.y})`}>
          <SideArm sx={shoulder.x - 3} sy={shoulder.y} className="calf-arm" color={FIGURE_COLORS.backArm} bend="straight" />
        </g>
        <Torso ids={ids} x={hip.x + 0.5} top={58} height={50} />
        <FigureHead ids={ids} cx={131} cy={40} view="side" />
        <path className="fig-limb" d={`M${hip.x} ${hip.y} V164`} stroke={FIGURE_COLORS.frontLeg} strokeWidth="9.5" />
        <ellipse className="calf-glow" cx={hip.x - 1} cy="142" rx="6" ry="13" />
        <g transform={`rotate(-82 ${shoulder.x} ${shoulder.y})`}>
          <SideArm sx={shoulder.x} sy={shoulder.y} className="calf-arm" color={FIGURE_COLORS.frontArm} bend="straight" />
        </g>
      </g>
    </FigureFrame>
  );
}

// --- standing march ----------------------------------------------------------------------

function StandingMarch({ cadenceSpm, paused, size }: FigureProps) {
  const ids = useFigureIds();
  const hip = { x: 120, y: 104 };

  return (
    <FigureFrame move="standing_march" label="Person marching in place with high knees" size={size} paused={paused} cycleSec={twoStepCycle(cadenceSpm, 1)} vars={{ "--arm-swing": "40deg" }}>
      <FigureDefs ids={ids} />
      <FigureRings ids={ids} cx={120} cy={92} r={64} />
      <ellipse className="fig-shadow" cx={hip.x} cy="172" rx="42" ry="4.5" />
      <line className="march-floor" x1="16" y1="171" x2="224" y2="171" />
      <ellipse className="march-tap" cx="108" cy="171" rx="16" ry="3.5" />
      <ellipse className="march-tap march-tap--late" cx="132" cy="171" rx="16" ry="3.5" />
      <g className="march-body">
        <SideArm sx={121} sy={67} className="march-arm march-arm--back" color={FIGURE_COLORS.backArm} bend="pump" />
        <SideLeg hx={hip.x} hy={hip.y} legClass="march-leg march-leg--back" shinClass="march-shin" color={FIGURE_COLORS.backLeg} shoeColor={FIGURE_COLORS.backShoe} />
        <Torso ids={ids} x={hip.x + 0.5} top={58} height={50} />
        <FigureHead ids={ids} cx={123} cy={40} view="side" />
        <SideLeg hx={hip.x} hy={hip.y} legClass="march-leg" shinClass="march-shin" color={FIGURE_COLORS.frontLeg} shoeColor={FIGURE_COLORS.shoe} />
        <SideArm sx={121} sy={67} className="march-arm" color={FIGURE_COLORS.frontArm} bend="pump" />
      </g>
    </FigureFrame>
  );
}

// --- desk reset --------------------------------------------------------------------------

function DeskMobility({ paused, size }: FigureProps) {
  const ids = useFigureIds();

  return (
    <FigureFrame move="desk_mobility" label="Person doing a gentle seated stretch" size={size} paused={paused} cycleSec={5.2}>
      <FigureDefs ids={ids} />
      <path className="desk-halo" d="M46 114 A74 74 0 0 1 194 114" />
      <rect x="170" y="116" width="62" height="8" rx="4" fill={`url(#${ids.surface})`} stroke={FIGURE_COLORS.outline} strokeWidth="2" />
      <path className="fig-limb" d="M222 124 V174" stroke={FIGURE_COLORS.outline} strokeWidth="4" opacity="0.5" />
      <rect x="94" y="84" width="52" height="48" rx="14" fill={`url(#${ids.surface})`} />
      <path className="fig-limb" d="M120 138 V172 M100 174 H140" stroke={FIGURE_COLORS.outline} strokeWidth="4" opacity="0.5" />
      <path className="fig-limb" d="M100 136 V170" stroke={FIGURE_COLORS.backLeg} strokeWidth="9.5" />
      <path className="fig-limb" d="M140 136 V170" stroke={FIGURE_COLORS.frontLeg} strokeWidth="9.5" />
      <path className="fig-limb" d="M92 172 H106" stroke={FIGURE_COLORS.backShoe} strokeWidth="6.5" />
      <path className="fig-limb" d="M134 172 H148" stroke={FIGURE_COLORS.shoe} strokeWidth="6.5" />
      <rect x="86" y="130" width="68" height="9" rx="4.5" fill={`url(#${ids.surface})`} stroke={FIGURE_COLORS.outline} strokeWidth="2" />
      <path className="fig-limb" d="M102 132 H138" stroke={FIGURE_COLORS.frontLeg} strokeWidth="9.5" />
      <g className="desk-upper">
        <Torso ids={ids} x={120} top={74} height={60} width={26} />
        <FigureHead ids={ids} cx={120} cy={56} view="front" />
        <g className="desk-arms">
          <path className="fig-limb" d="M111 82 Q88 54 119 24" stroke={FIGURE_COLORS.backArm} strokeWidth="6.5" />
          <path className="fig-limb" d="M129 82 Q152 54 121 24" stroke={FIGURE_COLORS.frontArm} strokeWidth="6.5" />
        </g>
      </g>
    </FigureFrame>
  );
}

// --- calm breathing ----------------------------------------------------------------------

function CalmBreath({ paused, size }: FigureProps) {
  const ids = useFigureIds();

  return (
    <FigureFrame move="custom" label="Person taking a calm, steady breath" size={size} paused={paused} cycleSec={5}>
      <FigureDefs ids={ids} />
      <circle className="breathe-ring" cx="120" cy="96" r="70" stroke={`url(#${ids.ring})`} />
      <circle className="breathe-ring breathe-ring--late" cx="120" cy="96" r="70" stroke={`url(#${ids.ring})`} />
      <ellipse className="fig-shadow" cx="120" cy="172" rx="38" ry="4.5" />
      <path className="fig-limb" d="M112 128 V166" stroke={FIGURE_COLORS.backLeg} strokeWidth="9.5" />
      <path className="fig-limb" d="M128 128 V166" stroke={FIGURE_COLORS.frontLeg} strokeWidth="9.5" />
      <path className="fig-limb" d="M105 169 H118" stroke={FIGURE_COLORS.backShoe} strokeWidth="6.5" />
      <path className="fig-limb" d="M122 169 H135" stroke={FIGURE_COLORS.shoe} strokeWidth="6.5" />
      <g className="breathe-chest">
        <path className="fig-limb breathe-arm breathe-arm--left" d="M108 82 L98 106 L101 126" stroke={FIGURE_COLORS.backArm} strokeWidth="6.5" />
        <path className="fig-limb breathe-arm breathe-arm--right" d="M132 82 L142 106 L139 126" stroke={FIGURE_COLORS.frontArm} strokeWidth="6.5" />
        <Torso ids={ids} x={120} top={70} height={64} width={28} />
        <FigureHead ids={ids} cx={120} cy={50} r={14} view="calm" />
      </g>
    </FigureFrame>
  );
}

// --- entry point -------------------------------------------------------------------------

/**
 * The animated figure for any move: walks go to the walker, each small move has its own motion,
 * and anything else (a "custom" move) rests in a gentle breathing pulse.
 */
export function MicroMoveFigure({ exerciseSlug, speedKmh, cadenceSpm, paused = false, size = DEFAULT_FIGURE_SIZE }: MicroMoveFigureProps) {
  const hasSpeed = typeof speedKmh === "number" && speedKmh > 0;
  if (exerciseSlug.startsWith("walk_") || (exerciseSlug === "custom" && hasSpeed)) {
    return (
      <AnimatedWalker
        speedKmh={hasSpeed ? speedKmh : (WALK_DEFAULT_KMH[exerciseSlug] ?? 4.5)}
        cadenceSpm={cadenceSpm ?? undefined}
        paused={paused}
        size={size}
      />
    );
  }

  const figureProps: FigureProps = { cadenceSpm, paused, size };
  switch (exerciseSlug) {
    case "stair_snack":
      return <StairClimb {...figureProps} />;
    case "air_squats":
      return <AirSquats {...figureProps} />;
    case "soleus_calf":
      return <CalfRaises {...figureProps} />;
    case "standing_march":
      return <StandingMarch {...figureProps} />;
    case "desk_mobility":
      return <DeskMobility {...figureProps} />;
    default:
      return <CalmBreath {...figureProps} />;
  }
}

export default MicroMoveFigure;
