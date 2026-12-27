import { describe, expect, it, vi } from "vitest";

import { adultHighKneesEngine, type HighKneesState } from "../play/engines/adultHighKnees";
import { adultOverheadTapEngine, type OverheadOrb, type OverheadTapState } from "../play/engines/adultOverheadTap";
import { adultSideStepEngine, type SideStepState } from "../play/engines/adultSideStep";
import { adultSquatsEngine, type SquatsState } from "../play/engines/adultSquats";
import { kidsBubblePopEngine, type BubblePopState, type PopBubble } from "../play/engines/kidsBubblePop";
import { kidsBuddyJumpEngine, type BuddyJumpState } from "../play/engines/kidsBuddyJump";
import { kidsDodgeBallsEngine, type DodgeBall, type DodgeBallsState } from "../play/engines/kidsDodgeBalls";
import { getGameEngine, type AnyGameState } from "../play/engines/registry";
import { drawCartoonBuddy } from "../play/render/cartoonBuddies";
import { renderPlayFrame } from "../play/render/stageRenderer";
import { DEFAULT_CALIBRATION, type BodyPose, type BuddyId, type GameId, type Landmark2D, type RenderableParticle } from "../play/types";

type Mood = "idle" | "jump" | "happy" | "bonk";

const BUDDIES: readonly BuddyId[] = ["sparky", "puddles", "pip"];
const MOODS: readonly Mood[] = ["idle", "jump", "happy", "bonk"];
const BORROWED_NAMES = /Mario|Luigi|Pok[eé]mon|Pikachu|Sonic|Disney|Peppa|Bluey|Minecraft|Angry Birds|Pac-?Man|Spongebob|Mickey|Kirby|Yoshi|Crash Bandicoot|Spyro|Barney/i;

// ---------------------------------------------------------------------------------------------------------------------
// A recording Canvas 2D context. It remembers every call, flags non-finite numbers, and throws where a real canvas does.
// ---------------------------------------------------------------------------------------------------------------------

interface Call {
  method: string;
  args: unknown[];
}

interface Recorder {
  ctx: CanvasRenderingContext2D;
  calls: Call[];
  problems: string[];
  depth(): number;
  prop(name: string): unknown;
}

interface MockGradient {
  kind: "linear" | "radial";
  args: number[];
  stops: Array<[number, string]>;
  addColorStop(offset: number, color: string): void;
}

const COLOR_PATTERN = /^(#[0-9a-f]{3,4}|#[0-9a-f]{6}|#[0-9a-f]{8}|rgba?\([0-9.,%\s/-]+\)|hsla?\([0-9.,%\s/a-z-]+\)|transparent|[a-z]+)$/i;
const BAD_TOKEN = /NaN|undefined|null|Infinity/;
const INITIAL_PROPS: Record<string, unknown> = {
  fillStyle: "#000000",
  strokeStyle: "#000000",
  globalAlpha: 1,
  lineWidth: 1,
  lineCap: "butt",
  lineJoin: "miter",
  miterLimit: 10,
  lineDashOffset: 0,
  font: "10px sans-serif",
  textAlign: "start",
  textBaseline: "alphabetic",
  globalCompositeOperation: "source-over",
  shadowBlur: 0,
  shadowColor: "rgba(0, 0, 0, 0)",
  shadowOffsetX: 0,
  shadowOffsetY: 0,
  imageSmoothingEnabled: true,
};

function createRecorder(options: { failDrawImage?: boolean } = {}): Recorder {
  const calls: Call[] = [];
  const problems: string[] = [];
  let props: Record<string, unknown> = { ...INITIAL_PROPS };
  const stack: Array<Record<string, unknown>> = [];

  const record = (method: string, args: unknown[]): void => {
    calls.push({ method, args });
    args.forEach((arg, index) => {
      if (typeof arg === "number" && !Number.isFinite(arg)) problems.push(`${method} argument ${index} is ${String(arg)}`);
    });
  };
  const checkColor = (where: string, color: unknown): void => {
    if (typeof color !== "string" || BAD_TOKEN.test(color) || !COLOR_PATTERN.test(color.trim())) problems.push(`${where} got invalid color ${String(color)}`);
  };
  const num = (args: unknown[], index: number): number => (typeof args[index] === "number" ? (args[index] as number) : Number.NaN);

  const plain = (name: string) => (...args: unknown[]) => {
    record(name, args);
  };
  const methods: Record<string, (...args: unknown[]) => unknown> = {
    save: (...args) => {
      record("save", args);
      stack.push({ ...props });
    },
    restore: (...args) => {
      record("restore", args);
      const previous = stack.pop();
      if (!previous) problems.push("restore() without a matching save()");
      else props = previous;
    },
    arc: (...args) => {
      record("arc", args);
      if (num(args, 2) < 0) throw new Error("IndexSizeError: arc radius is negative");
    },
    arcTo: (...args) => {
      record("arcTo", args);
      if (num(args, 4) < 0) throw new Error("IndexSizeError: arcTo radius is negative");
    },
    ellipse: (...args) => {
      record("ellipse", args);
      if (num(args, 2) < 0 || num(args, 3) < 0) throw new Error("IndexSizeError: ellipse radius is negative");
    },
    scale: (...args) => {
      record("scale", args);
      if (num(args, 0) === 0 || num(args, 1) === 0) problems.push("scale() collapsed an axis to zero");
    },
    fillText: (...args) => {
      record("fillText", args);
      if (typeof args[0] !== "string" || BAD_TOKEN.test(args[0])) problems.push(`fillText got bad text ${String(args[0])}`);
      if (args.length > 3 && !(num(args, 3) > 0)) problems.push("fillText maxWidth must be positive");
    },
    drawImage: (...args) => {
      record("drawImage", args);
      if (typeof args[0] !== "object" || args[0] === null) problems.push("drawImage needs an image source");
      if (args.length >= 5 && (!(num(args, 3) > 0) || !(num(args, 4) > 0))) problems.push("drawImage destination has no size");
      if (options.failDrawImage) throw new Error("InvalidStateError: the video cannot be drawn");
    },
    setLineDash: (...args) => {
      record("setLineDash", args);
      const segments = args[0];
      if (!Array.isArray(segments) || segments.some((value) => typeof value !== "number" || !Number.isFinite(value) || value < 0)) {
        problems.push("setLineDash got an invalid pattern");
      }
    },
    measureText: (...args) => {
      record("measureText", args);
      return { width: String(args[0]).length * 6 };
    },
    createLinearGradient: (...args) => {
      record("createLinearGradient", args);
      return makeGradient("linear", args);
    },
    createRadialGradient: (...args) => {
      record("createRadialGradient", args);
      if (num(args, 2) < 0 || num(args, 5) < 0) throw new Error("IndexSizeError: gradient radius is negative");
      return makeGradient("radial", args);
    },
  };
  for (const name of [
    "beginPath",
    "closePath",
    "moveTo",
    "lineTo",
    "quadraticCurveTo",
    "bezierCurveTo",
    "rect",
    "fill",
    "stroke",
    "clip",
    "fillRect",
    "strokeRect",
    "clearRect",
    "translate",
    "rotate",
    "transform",
    "setTransform",
    "resetTransform",
  ]) {
    methods[name] = plain(name);
  }

  const makeGradient = (kind: "linear" | "radial", args: unknown[]): MockGradient => {
    const gradient: MockGradient = {
      kind,
      args: args.filter((value): value is number => typeof value === "number"),
      stops: [],
      addColorStop: (offset: number, color: string) => {
        if (!(offset >= 0 && offset <= 1)) throw new Error(`IndexSizeError: color stop offset ${String(offset)}`);
        checkColor("addColorStop", color);
        gradient.stops.push([offset, color]);
      },
    };
    return gradient;
  };

  const ctx = new Proxy(
    {},
    {
      get(_target, prop) {
        if (typeof prop !== "string") return undefined;
        const method = methods[prop];
        if (method) return method;
        return props[prop];
      },
      set(_target, prop, value) {
        if (typeof prop !== "string" || !(prop in INITIAL_PROPS)) {
          problems.push(`assigned unknown canvas property ${String(prop)}`);
          return true;
        }
        record(`set:${prop}`, [value]);
        if (prop === "fillStyle" || prop === "strokeStyle" || prop === "shadowColor") {
          if (typeof value !== "object" || value === null) checkColor(prop, value);
        } else if (prop === "globalAlpha") {
          if (typeof value !== "number" || !(value >= 0 && value <= 1)) problems.push(`globalAlpha out of range: ${String(value)}`);
        } else if (prop === "lineWidth") {
          if (typeof value !== "number" || !(value > 0)) problems.push(`lineWidth must be positive: ${String(value)}`);
        } else if (prop === "shadowBlur" || prop === "miterLimit") {
          if (typeof value !== "number" || !(value >= 0)) problems.push(`${prop} out of range: ${String(value)}`);
        }
        props[prop] = value;
        return true;
      },
    },
  ) as unknown as CanvasRenderingContext2D;

  return { ctx, calls, problems, depth: () => stack.length, prop: (name) => props[name] };
}

function signature(recorder: Recorder): string {
  return JSON.stringify(recorder.calls);
}

function fillColors(recorder: Recorder): Set<string> {
  const colors = new Set<string>();
  for (const call of recorder.calls) {
    if ((call.method === "set:fillStyle" || call.method === "set:strokeStyle") && typeof call.args[0] === "string") colors.add(call.args[0].toLowerCase());
  }
  for (const call of recorder.calls) {
    const style = call.args[0];
    if (call.method.startsWith("set:") && typeof style === "object" && style !== null && "stops" in style) {
      for (const [, color] of (style as MockGradient).stops) colors.add(color.toLowerCase());
    }
  }
  return colors;
}

function countOf(recorder: Recorder, method: string): number {
  return recorder.calls.filter((call) => call.method === method).length;
}

function arcsAt(recorder: Recorder, x: number, y: number): Call[] {
  return recorder.calls.filter((call) => call.method === "arc" && Math.abs((call.args[0] as number) - x) < 1e-6 && Math.abs((call.args[1] as number) - y) < 1e-6);
}

/** Something was drawn centered on `(x, y)`: an arc there, or a translate there for art drawn in its own local space. */
function drawnAt(recorder: Recorder, x: number, y: number): boolean {
  return recorder.calls.some(
    (call) => (call.method === "arc" || call.method === "translate") && Math.abs((call.args[0] as number) - x) < 1e-6 && Math.abs((call.args[1] as number) - y) < 1e-6,
  );
}

function hasSegment(recorder: Recorder, a: { x: number; y: number }, b: { x: number; y: number }): boolean {
  const near = (call: Call | undefined, point: { x: number; y: number }) =>
    call !== undefined && Math.abs((call.args[0] as number) - point.x) < 1e-6 && Math.abs((call.args[1] as number) - point.y) < 1e-6;
  return recorder.calls.some((call, index) => {
    const next = recorder.calls[index + 1];
    if (call.method !== "moveTo" || next?.method !== "lineTo") return false;
    return (near(call, a) && near(next, b)) || (near(call, b) && near(next, a));
  });
}

function expectCleanRecorder(recorder: Recorder): void {
  expect(recorder.problems).toEqual([]);
  expect(recorder.depth()).toBe(0);
}

// ---------------------------------------------------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------------------------------------------------

function lm(x: number, y: number, visibility = 0.9): Landmark2D {
  return { x, y, visibility };
}

function makePose(overrides: Partial<BodyPose> = {}): BodyPose {
  return {
    timestampMs: 0,
    source: "practice",
    nose: lm(0.5, 0.15),
    leftShoulder: lm(0.4, 0.3),
    rightShoulder: lm(0.6, 0.3),
    leftElbow: lm(0.35, 0.42),
    rightElbow: lm(0.65, 0.42),
    leftWrist: lm(0.32, 0.54),
    rightWrist: lm(0.68, 0.54),
    leftHip: lm(0.44, 0.56),
    rightHip: lm(0.56, 0.56),
    leftKnee: lm(0.43, 0.72),
    rightKnee: lm(0.57, 0.72),
    leftAnkle: lm(0.43, 0.88),
    rightAnkle: lm(0.57, 0.88),
    head: lm(0.5, 0.15),
    leftHand: lm(0.32, 0.54),
    rightHand: lm(0.68, 0.54),
    hipCenter: lm(0.5, 0.56),
    shoulderCenter: lm(0.5, 0.3),
    leftFoot: lm(0.43, 0.9),
    rightFoot: lm(0.57, 0.9),
    ...overrides,
  };
}

const POSE = makePose();
const PARTIAL_POSE = makePose({
  head: null,
  leftHand: null,
  rightKnee: null,
  rightAnkle: null,
  rightFoot: null,
  leftElbow: lm(0.35, 0.42, 0.1),
  rightWrist: lm(Number.NaN, 0.5),
});

const PARTICLES: RenderableParticle[] = [
  { x: 0.3, y: 0.4, vx: 0.1, vy: -0.1, color: "#FDE68A", radius: 0.012, life: 0.4, maxLife: 0.8, shape: "circle" },
  { x: 0.62, y: 0.35, vx: -0.1, vy: 0.05, color: "#F472B6", radius: 0.016, life: 0.7, maxLife: 0.9, shape: "star" },
  { x: 0.5, y: 0.5, vx: 0, vy: 0, color: "#FFFFFF", radius: 0.01, life: 0.2, maxLife: 0 },
];

function config(buddy: BuddyId = "sparky") {
  return { durationSec: 60, seed: 11, buddy };
}

/** Plays a real engine forward with a gently moving pose, so fixtures hold what the engine really produces. */
function advance<T extends AnyGameState>(id: GameId, state: T, seconds: number, stopWhen: (state: T) => boolean = () => false): T {
  const engine = getGameEngine(id);
  let current: AnyGameState = state;
  for (let frame = 0; frame < seconds * 30 && !stopWhen(current as T); frame += 1) {
    const sway = Math.sin(frame / 7) * 0.05;
    const pose = makePose({ leftHand: lm(0.3 + sway, 0.3), rightHand: lm(0.7 - sway, 0.25), hipCenter: lm(0.5 + sway, 0.56), shoulderCenter: lm(0.5 + sway, 0.3) });
    current = engine.step(current, { dtSec: 1 / 30, pose, calibration: DEFAULT_CALIBRATION, reducedMotion: false }).state;
  }
  return current as T;
}

function ball(overrides: Partial<DodgeBall> = {}): DodgeBall {
  return { id: "b", x: 0.5, y: 0.4, vx: 0, vy: 0, radius: 0.06, color: "#38BDF8", style: "beach", warningSec: 0, dodged: false, hit: false, ...overrides };
}

function orb(overrides: Partial<OverheadOrb> = {}): OverheadOrb {
  return { id: "o", x: 0.5, y: 0.2, radius: 0.075, hitRadius: 0.11, ageSec: 1, maxAgeSec: 4.5, color: "#F59E0B", zone: 1, ...overrides };
}

function bubble(overrides: Partial<PopBubble> = {}): PopBubble {
  return { id: "p", x: 0.4, y: 0.3, vx: 0, vy: 0, radius: 0.068, hitRadius: 0.115, zone: "hand", color: "#38BDF8", ageSec: 1, maxAgeSec: 6.5, ...overrides };
}

const squats = adultSquatsEngine.createInitialState(config());
const highKnees = adultHighKneesEngine.createInitialState(config());
const overhead = adultOverheadTapEngine.createInitialState(config());
const sideStep = adultSideStepEngine.createInitialState(config());
const dodge = kidsDodgeBallsEngine.createInitialState(config());
const buddyJump = kidsBuddyJumpEngine.createInitialState(config());
const bubblePop = kidsBubblePopEngine.createInitialState(config());

const SCENARIOS: Array<[string, AnyGameState]> = [
  ["adult_squats fresh", { ...squats, particles: PARTICLES }],
  ["adult_squats popped", { ...squats, phase: "down", hipY: 0.66, chargeProgress: 1, popFlash: 1, celebrateSec: 0.5, particles: PARTICLES } satisfies SquatsState],
  ["adult_high_knees left", { ...highKnees, liftProgress: 0.6, pulse: 0.3, particles: PARTICLES }],
  ["adult_high_knees right", { ...highKnees, expectedSide: "right", liftProgress: 1, pulse: 0.9 } satisfies HighKneesState],
  [
    "adult_overhead_tap orbs",
    {
      ...overhead,
      orbs: [orb(), orb({ id: "o2", x: 0.2, ageSec: 4.4, color: "#38BDF8", zone: 0 }), orb({ id: "o3", x: 0.8, ageSec: 0, maxAgeSec: 0, zone: 2 })],
      particles: PARTICLES,
    } satisfies OverheadTapState,
  ],
  ["adult_overhead_tap empty", { ...overhead, orbs: [] }],
  ["adult_side_step lane 0", { ...sideStep, activeLane: 0, currentLane: 0, torsoX: 0.2, particles: PARTICLES } satisfies SideStepState],
  ["adult_side_step unseen", { ...sideStep, activeLane: 2, currentLane: null, torsoX: null }],
  ["adult_side_step matched", { ...sideStep, activeLane: 1, currentLane: 1, torsoX: 0.5, celebrateSec: 0.5 }],
  [
    "kids_dodge_balls all styles",
    {
      ...dodge,
      invulnerableSec: 1.2,
      hearts: 3,
      playerVisible: true,
      balls: [
        ball({ id: "b1", style: "beach", x: 0.3, y: 0.5 }),
        ball({ id: "b2", style: "soccer", x: 0.7, y: 0.45, color: "#F8FAFC" }),
        ball({ id: "b3", style: "star", x: 0.5, y: 0.2, color: "#FDE047", hit: true }),
        ball({ id: "b4", x: -0.06, y: 0.4, warningSec: 0.4 }),
        ball({ id: "b5", x: 1.06, y: 0.3, warningSec: 0.2, style: "soccer" }),
        ball({ id: "b6", x: 0.6, y: -0.06, warningSec: 0.5, style: "star" }),
      ],
      particles: PARTICLES,
    } satisfies DodgeBallsState,
  ],
  ["kids_dodge_balls no hearts", { ...dodge, hearts: 0, balls: [], celebrateSec: 0.4, ended: true } satisfies DodgeBallsState],
  [
    "kids_buddy_jump course",
    {
      ...buddyJump,
      scrollOffset: 3.37,
      buddyY: 0.6,
      jumpHeight: 0.18,
      buddyVy: -0.4,
      celebrateSec: 0.4,
      obstacles: [
        { id: "ob1", x: 0.5, width: 0.09, height: 0.075, kind: "log", cleared: false, hit: false },
        { id: "ob2", x: 0.7, width: 0.14, height: 0.03, kind: "puddle", cleared: false, hit: false },
        { id: "ob3", x: 0.9, width: 0.06, height: 0.11, kind: "fence", cleared: false, hit: true },
        { id: "ob4", x: 0.1, width: 0.06, height: 0.11, kind: "fence", cleared: true, hit: false },
      ],
      goldStars: [
        { id: "s1", x: 0.55, y: 0.55, collected: false },
        { id: "s2", x: 0.8, y: 0.5, collected: true },
      ],
      particles: PARTICLES,
    } satisfies BuddyJumpState,
  ],
  ["kids_buddy_jump stumble", { ...buddyJump, stumbleSec: 0.8, buddyVy: 0.5, buddyY: 0.7, jumpHeight: 0.08 } satisfies BuddyJumpState],
  [
    "kids_bubble_pop bubbles",
    {
      ...bubblePop,
      bubbles: [
        bubble(),
        bubble({ id: "p2", zone: "foot", x: 0.6, y: 0.75, color: "#FB7185", ageSec: 6.2 }),
        bubble({ id: "p3", x: 0.8, y: 0.2, ageSec: 0, color: "#FACC15" }),
        bubble({ id: "p4", zone: "foot", x: 0.2, y: 0.8, ageSec: 3, maxAgeSec: 0, color: "#34D399" }),
      ],
      celebrateSec: 0.5,
      particles: PARTICLES,
    } satisfies BubblePopState,
  ],
  ["kids_bubble_pop empty", { ...bubblePop, bubbles: [] }],
];

const EMPTY_BUBBLES: BubblePopState = { ...bubblePop, bubbles: [], particles: [] };

const FRAME_ARGS = { width: 960, height: 540, buddy: "sparky" as BuddyId, timeSec: 12.345 };
const READY_VIDEO = { videoWidth: 640, videoHeight: 480 } as unknown as HTMLVideoElement;

function render(
  overrides: Partial<Parameters<typeof renderPlayFrame>[1]> & { gameState: AnyGameState },
  recorder: Recorder = createRecorder(),
): Recorder {
  renderPlayFrame(recorder.ctx, {
    ...FRAME_ARGS,
    video: READY_VIDEO,
    viewMode: "camera",
    pose: POSE,
    reducedMotion: false,
    ...overrides,
  });
  return recorder;
}

// ---------------------------------------------------------------------------------------------------------------------

describe("recording canvas mock", () => {
  it("catches the mistakes a real canvas throws on or silently ignores", () => {
    const strict = createRecorder();
    expect(() => strict.ctx.arc(1, 1, -2, 0, 1)).toThrow();
    expect(() => strict.ctx.createLinearGradient(0, 0, 1, 1).addColorStop(1.5, "#fff")).toThrow();
    strict.ctx.moveTo(Number.NaN, 0);
    strict.ctx.globalAlpha = 2;
    strict.ctx.restore();
    expect(strict.problems.length).toBe(3);
  });
});

describe("drawCartoonBuddy", () => {
  const cases = BUDDIES.flatMap((buddy) => MOODS.map((mood) => [buddy, mood] as const));

  it.each(cases)("draws %s in the %s mood with finite coordinates, at any moment, with or without reduced motion", (buddy, mood) => {
    for (const reducedMotion of [false, true]) {
      for (const timeSec of [0, 0.37, 1.91, 3.4, 123.456]) {
        const recorder = createRecorder();
        drawCartoonBuddy(recorder.ctx, buddy, { x: 200, y: 300, size: 160, timeSec, mood, tilt: 0.2, reducedMotion });
        expectCleanRecorder(recorder);
        expect(countOf(recorder, "fill")).toBeGreaterThan(15);
        expect(countOf(recorder, "stroke")).toBeGreaterThan(5);
      }
    }
  });

  it("gives every buddy and every mood its own look", () => {
    const seen = new Set<string>();
    for (const buddy of BUDDIES) {
      for (const mood of MOODS) {
        const recorder = createRecorder();
        drawCartoonBuddy(recorder.ctx, buddy, { x: 100, y: 200, size: 120, timeSec: 1, mood });
        seen.add(signature(recorder));
      }
    }
    expect(seen.size).toBe(BUDDIES.length * MOODS.length);
  });

  it("paints each buddy in its own signature colors", () => {
    const palette = (buddy: BuddyId) => {
      const recorder = createRecorder();
      drawCartoonBuddy(recorder.ctx, buddy, { x: 100, y: 200, size: 120, timeSec: 1, mood: "idle" });
      return fillColors(recorder);
    };
    const sparky = palette("sparky");
    expect(sparky.has("#facc15")).toBe(true);
    expect(sparky.has("#14b8a6")).toBe(true);
    const puddles = palette("puddles");
    expect(puddles.has("#f9a8d4")).toBe(true);
    expect(puddles.has("#38bdf8")).toBe(true);
    const pip = palette("pip");
    expect(pip.has("#86efac")).toBe(true);
    expect(pip.has("#fb7185")).toBe(true);
  });

  it("leans by the tilt it is given", () => {
    const recorder = createRecorder();
    drawCartoonBuddy(recorder.ctx, "pip", { x: 100, y: 200, size: 120, timeSec: 0, mood: "idle", tilt: 0.3, reducedMotion: true });
    const rotations = recorder.calls.filter((call) => call.method === "rotate").map((call) => call.args[0] as number);
    expect(rotations.some((angle) => Math.abs(angle - 0.3) < 1e-9)).toBe(true);
  });

  it("holds perfectly still with reduced motion, whatever the clock says", () => {
    for (const buddy of BUDDIES) {
      for (const mood of MOODS) {
        const early = createRecorder();
        const late = createRecorder();
        drawCartoonBuddy(early.ctx, buddy, { x: 100, y: 200, size: 120, timeSec: 0.1, mood, reducedMotion: true });
        drawCartoonBuddy(late.ctx, buddy, { x: 100, y: 200, size: 120, timeSec: 77.7, mood, reducedMotion: true });
        expect(signature(early)).toBe(signature(late));
      }
    }
  });

  it("bounces and blinks when motion is welcome", () => {
    for (const buddy of BUDDIES) {
      const signatures = new Set<string>();
      for (const timeSec of [0.1, 0.4, 0.8, 1.3, 2.9, 3.62]) {
        const recorder = createRecorder();
        drawCartoonBuddy(recorder.ctx, buddy, { x: 100, y: 200, size: 120, timeSec, mood: "idle" });
        signatures.add(signature(recorder));
      }
      expect(signatures.size).toBeGreaterThan(3);
    }
  });

  it("draws nothing, and never throws, for an unusable size or position", () => {
    for (const bad of [0, -20, Number.NaN, Number.POSITIVE_INFINITY]) {
      const recorder = createRecorder();
      drawCartoonBuddy(recorder.ctx, "sparky", { x: 10, y: 10, size: bad, timeSec: 1, mood: "idle" });
      expect(recorder.calls).toEqual([]);
    }
    for (const mood of MOODS) {
      const recorder = createRecorder();
      drawCartoonBuddy(recorder.ctx, "puddles", { x: Number.NaN, y: Number.POSITIVE_INFINITY, size: 90, timeSec: Number.NaN, mood, tilt: Number.NaN });
      expectCleanRecorder(recorder);
    }
  });

  it("uses only original names and designs", () => {
    const sources = import.meta.glob("../play/render/*.ts", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
    const files = Object.keys(sources);
    expect(files.some((file) => file.endsWith("cartoonBuddies.ts"))).toBe(true);
    for (const [file, text] of Object.entries(sources)) {
      expect(BORROWED_NAMES.test(text), file).toBe(false);
    }
  });
});

describe("renderPlayFrame fixtures", () => {
  it("come from the real engines and hold the things the renderer must draw", () => {
    const playedDodge = advance("kids_dodge_balls", dodge, 12, (state) => state.balls.some((entry) => entry.warningSec <= 0));
    expect(playedDodge.balls.length).toBeGreaterThan(0);
    const playedOverhead = advance("adult_overhead_tap", overhead, 1);
    expect(playedOverhead.orbs.length).toBeGreaterThan(0);
    expect(bubblePop.bubbles.some((entry) => entry.zone === "hand")).toBe(true);
    expect(bubblePop.bubbles.some((entry) => entry.zone === "foot")).toBe(true);
    const playedJump = advance("kids_buddy_jump", buddyJump, 4);
    expect(playedJump.obstacles.length).toBeGreaterThan(0);
  });
});

describe("renderPlayFrame", () => {
  it("shows a changing lantern path, different buddy hand demonstrations, and the painted roof after the handoff", () => {
    const initial = (id: GameId) => getGameEngine(id).createInitialState({ durationSec: 90 });
    const lantern = initial("adult_lantern_walk"), buddy = initial("kids_buddy_says"), mural = initial("kids_family_mural");
    if (lantern.kind !== "adult_lantern_walk" || buddy.kind !== "kids_buddy_says" || mural.kind !== "kids_family_mural") throw Error("wrong engine");
    for (const viewMode of ["camera", "avatar"] as const) {
      const frame = (gameState: AnyGameState) => {
        const recorder = render({ gameState, viewMode, pose: null, reducedMotion: true });
        expectCleanRecorder(recorder);
        return recorder;
      };
      expect(signature(frame({ ...lantern, reps: 2, lightProgress: 0.5 }))).not.toEqual(signature(frame(lantern)));
      expect(signature(frame({ ...buddy, shown: "left" }))).not.toEqual(signature(frame({ ...buddy, shown: "right" })));
      const roofInk = "#b64736";
      expect(fillColors(frame(mural))).not.toContain(roofInk);
      expect(fillColors(frame({ ...mural, pointsInStroke: 2 }))).toContain(roofInk);
      expect(fillColors(frame({ ...mural, reps: 1, handoffSec: 1 }))).toContain(roofInk);
    }
  });
  const matrix = SCENARIOS.flatMap(([name, gameState]) =>
    (["camera", "avatar"] as const).flatMap((viewMode) =>
      [true, false].flatMap((withPose) => [true, false].map((reducedMotion) => ({ name, gameState, viewMode, withPose, reducedMotion }))),
    ),
  );

  it.each(matrix)("renders $name in $viewMode view (pose: $withPose, reducedMotion: $reducedMotion) with no NaN and balanced state", ({ gameState, viewMode, withPose, reducedMotion }) => {
    const recorder = render({ gameState, viewMode, pose: withPose ? POSE : null, reducedMotion });
    expectCleanRecorder(recorder);
    expect(recorder.calls.length).toBeGreaterThan(5);
    expect(recorder.prop("globalAlpha")).toBe(1);
  });

  it("covers all seven games", () => {
    const kinds = new Set(SCENARIOS.map(([, state]) => state.kind));
    expect(kinds.size).toBe(7);
  });

  it("renders states the engines have actually played, across sizes and a partly visible body", () => {
    const played: AnyGameState[] = [
      advance("adult_squats", squats, 3),
      advance("adult_high_knees", highKnees, 3),
      advance("adult_overhead_tap", overhead, 5),
      advance("adult_side_step", sideStep, 3),
      advance("kids_dodge_balls", dodge, 9),
      advance("kids_buddy_jump", buddyJump, 6),
      advance("kids_bubble_pop", bubblePop, 5),
    ];
    for (const gameState of played) {
      for (const [width, height] of [
        [960, 540],
        [360, 640],
        [4, 3],
        [1, 1],
      ] as const) {
        for (const pose of [POSE, PARTIAL_POSE, null]) {
          for (const viewMode of ["camera", "avatar"] as const) {
            const recorder = render({ gameState, width, height, viewMode, pose });
            expectCleanRecorder(recorder);
          }
        }
      }
    }
  });

  it("does nothing at all for a stage with no size", () => {
    const sizes: Array<[number, number]> = [
      [0, 0],
      [0, 540],
      [960, 0],
      [-10, 540],
      [Number.NaN, 540],
      [960, Number.POSITIVE_INFINITY],
    ];
    for (const [width, height] of sizes) {
      for (const [, gameState] of SCENARIOS.slice(0, 3)) {
        const recorder = render({ gameState, width, height });
        expect(recorder.calls).toEqual([]);
        expect(recorder.problems).toEqual([]);
      }
    }
  });

  it("copes with timestamps that are not usable numbers", () => {
    for (const timeSec of [Number.NaN, Number.POSITIVE_INFINITY, -5]) {
      for (const [, gameState] of SCENARIOS) {
        expectCleanRecorder(render({ gameState, timeSec, viewMode: "avatar", pose: null }));
      }
    }
  });

  it("draws the mirrored, cover-scaled camera feed in camera view", () => {
    const recorder = render({ gameState: squats });
    const images = recorder.calls.filter((call) => call.method === "drawImage");
    expect(images).toHaveLength(1);
    const image = images[0] as Call;
    expect(image.args[0]).toBe(READY_VIDEO);
    const [, dx, dy, dw, dh] = image.args as [unknown, number, number, number, number];
    expect(dw).toBeGreaterThanOrEqual(960);
    expect(dh).toBeGreaterThanOrEqual(540);
    expect(dx + dw / 2).toBeCloseTo(480, 6);
    expect(dy + dh / 2).toBeCloseTo(270, 6);
    expect(dw / dh).toBeCloseTo(640 / 480, 6);
    const imageIndex = recorder.calls.indexOf(image);
    const mirrored = recorder.calls.slice(0, imageIndex).some((call) => call.method === "scale" && call.args[0] === -1 && call.args[1] === 1);
    expect(mirrored).toBe(true);
  });

  it("puts a soft vignette over the camera feed", () => {
    const recorder = render({ gameState: squats });
    const imageIndex = recorder.calls.findIndex((call) => call.method === "drawImage");
    const afterVideo = recorder.calls.slice(imageIndex + 1, imageIndex + 40);
    expect(afterVideo.some((call) => call.method === "createRadialGradient")).toBe(true);
  });

  it("falls back to the sunlit backdrop while the camera is not ready", () => {
    for (const video of [null, { videoWidth: 0, videoHeight: 0 } as unknown as HTMLVideoElement, { videoWidth: 640, videoHeight: 0 } as unknown as HTMLVideoElement]) {
      const recorder = render({ gameState: squats, video });
      expect(countOf(recorder, "drawImage")).toBe(0);
      expect(countOf(recorder, "createLinearGradient")).toBeGreaterThan(0);
      expect(recorder.calls.some((call) => call.method === "fillRect" && call.args[0] === 0 && call.args[1] === 0 && call.args[2] === 960 && call.args[3] === 540)).toBe(true);
      expectCleanRecorder(recorder);
    }
  });

  it("falls back to the backdrop if the browser refuses to draw the video", () => {
    const recorder = createRecorder({ failDrawImage: true });
    expect(() => render({ gameState: squats }, recorder)).not.toThrow();
    expectCleanRecorder(recorder);
    expect(countOf(recorder, "drawImage")).toBe(1);
    expect(recorder.calls.some((call) => call.method === "fillRect" && call.args[2] === 960 && call.args[3] === 540)).toBe(true);
  });

  it("never shows the camera in privacy (avatar) view", () => {
    for (const [, gameState] of SCENARIOS) {
      const recorder = render({ gameState, viewMode: "avatar" });
      expect(countOf(recorder, "drawImage")).toBe(0);
      expect(recorder.calls.some((call) => call.method === "fillRect" && call.args[2] === 960 && call.args[3] === 540)).toBe(true);
    }
  });

  it("draws different backdrops for adult studio games and kids meadow games", () => {
    const adult = render({ gameState: squats, viewMode: "avatar", pose: null, reducedMotion: true });
    const kids = render({ gameState: bubblePop, viewMode: "avatar", pose: null, reducedMotion: true });
    const adultColors = fillColors(adult);
    const kidsColors = fillColors(kids);
    expect([...kidsColors].some((color) => !adultColors.has(color))).toBe(true);
    // Hills and clouds are curved shapes; the studio is built from soft gradients.
    expect(countOf(kids, "arc")).toBeGreaterThan(countOf(adult, "arc"));
  });

  it("draws sleek skeleton lines and game-relevant limb rings without a giant waist bullseye", () => {
    const withPose = render({ gameState: EMPTY_BUBBLES, viewMode: "camera" });
    const without = render({ gameState: EMPTY_BUBBLES, viewMode: "camera", pose: null });
    for (const key of ["leftHand", "rightHand", "leftFoot", "rightFoot"] as const) {
      const point = POSE[key] as Landmark2D;
      expect(arcsAt(withPose, point.x * 960, point.y * 540).length, key).toBeGreaterThan(0);
      expect(arcsAt(without, point.x * 960, point.y * 540).length, key).toBe(0);
    }
    // No awkward yellow pelvis bullseye at hipCenter.
    const hip = POSE.hipCenter as Landmark2D;
    const hipArcs = arcsAt(withPose, hip.x * 960, hip.y * 540).filter((call) => Number(call.args[2]) > 12);
    expect(hipArcs).toHaveLength(0);

    for (const [a, b] of [
      [POSE.leftShoulder, POSE.leftElbow],
      [POSE.leftElbow, POSE.leftWrist],
      [POSE.rightShoulder, POSE.rightElbow],
      [POSE.leftShoulder, POSE.rightShoulder],
      [POSE.shoulderCenter, POSE.hipCenter],
      [POSE.leftHip, POSE.leftKnee],
      [POSE.leftKnee, POSE.leftAnkle],
      [POSE.rightKnee, POSE.rightAnkle],
    ] as const) {
      const from = a as Landmark2D;
      const to = b as Landmark2D;
      expect(hasSegment(withPose, { x: from.x * 960, y: from.y * 540 }, { x: to.x * 960, y: to.y * 540 })).toBe(true);
    }
    expect(withPose.calls.length).toBeGreaterThan(without.calls.length);
  });

  it("hides off-frame hallucinated lower-body joints and skips fake skeleton lines in motion fallback", () => {
    // Hips and knees projected past the bottom of a laptop webcam frame must not draw stray lines.
    const offFramePose = makePose({
      leftHip: lm(0.42, 1.12, 0.9),
      rightHip: lm(0.58, 1.12, 0.9),
      hipCenter: lm(0.5, 1.12, 0.9),
      leftKnee: lm(0.42, 1.35, 0.9),
      rightKnee: lm(0.58, 1.35, 0.9),
    });
    const cropped = render({ gameState: overhead, pose: offFramePose });
    expectCleanRecorder(cropped);
    expect(hasSegment(cropped, { x: 0.5 * 960, y: 0.3 * 540 }, { x: 0.5 * 960, y: 1.12 * 540 })).toBe(false);

    // Basic motion fallback over real camera video must not overlay a synthetic stick skeleton.
    const fallbackPose = makePose({ source: "motion_fallback" });
    const fallback = render({ gameState: overhead, viewMode: "camera", pose: fallbackPose });
    expectCleanRecorder(fallback);
    expect(hasSegment(fallback, { x: 0.4 * 960, y: 0.3 * 540 }, { x: 0.6 * 960, y: 0.3 * 540 })).toBe(false);
    // Active hands still get subtle rings.
    expect(arcsAt(fallback, (fallbackPose.leftHand as Landmark2D).x * 960, (fallbackPose.leftHand as Landmark2D).y * 540).length).toBeGreaterThan(0);
  });

  it("keeps skeleton lines off the animated cartoon character in kids avatar view", () => {
    const kidsAvatar = render({ gameState: buddyJump, viewMode: "avatar", pose: POSE });
    expectCleanRecorder(kidsAvatar);
    expect(hasSegment(kidsAvatar, { x: 0.4 * 960, y: 0.3 * 540 }, { x: 0.6 * 960, y: 0.3 * 540 })).toBe(false);
  });

  it("renders all five seated games cleanly in both camera and avatar views without NaN", () => {
    const seatedIds = [
      "adult_boxing_jabs",
      "adult_butterfly_press",
      "adult_posture_stretch",
      "kids_star_catcher",
      "kids_balloon_boop",
    ] as const;
    for (const id of seatedIds) {
      const initial = getGameEngine(id).createInitialState({ durationSec: 90, seed: 42, buddy: "puddles" });
      for (const viewMode of ["camera", "avatar"] as const) {
        const recorder = render({ gameState: initial, viewMode, pose: POSE });
        expectCleanRecorder(recorder);
        expect(recorder.calls.length).toBeGreaterThan(5);
      }
    }
  });

  it("renders all five posture-accuracy exercises with live angle wedges and alignment guides without NaN", () => {
    const postureIds = [
      "adult_posture_squat_form",
      "adult_posture_wall_angel",
      "adult_posture_shoulder_press",
      "adult_posture_neck_alignment",
      "adult_posture_tree_balance",
    ] as const;
    for (const id of postureIds) {
      const engine = getGameEngine(id);
      const stepped = engine.step(engine.createInitialState({ durationSec: 120, seed: 12 }), {
        dtSec: 0.05,
        pose: POSE,
        calibration: DEFAULT_CALIBRATION,
        reducedMotion: false,
      }).state;
      for (const viewMode of ["camera", "avatar"] as const) {
        const recorder = render({ gameState: stepped, viewMode, pose: POSE });
        expectCleanRecorder(recorder);
        expect(recorder.calls.length).toBeGreaterThan(10);
      }
    }
  });

  it("renders all eight yoga posture games with pose pills and hold rings cleanly in camera and avatar views", () => {
    const yogaIds = [
      "adult_yoga_seated_sun",
      "adult_yoga_seated_crescent",
      "adult_yoga_chair_flow",
      "adult_yoga_warrior_two",
      "adult_yoga_goddess_star",
      "adult_yoga_basic_flow",
      "kids_yoga_seated_buddies",
      "kids_yoga_nature_poses",
    ] as const;
    for (const id of yogaIds) {
      const engine = getGameEngine(id);
      const stepped = engine.step(engine.createInitialState({ durationSec: 120, seed: 19, buddy: "sparky" }), {
        dtSec: 0.1,
        pose: POSE,
        calibration: DEFAULT_CALIBRATION,
        reducedMotion: false,
      }).state;
      for (const viewMode of ["camera", "avatar"] as const) {
        const recorder = render({ gameState: stepped, viewMode, pose: POSE, buddy: "sparky" });
        expectCleanRecorder(recorder);
        const texts = recorder.calls.filter((c) => c.method === "fillText").map((c) => String(c.args[0]));
        expect(texts.some((t) => t.endsWith("%")), `${id} ${viewMode} hold ring`).toBe(true);
        // Kids Yoga in Cartoon Avatar Only view draws the buddy without raw camera-space degree badges over the meadow.
        if (id.startsWith("kids_") && viewMode === "avatar") {
          expect(texts.some((t) => t.endsWith("°"))).toBe(false);
        }
      }
    }
  });

  it("renders Sky Castle Builder across all 5 levels and draws safety boundary rails cleanly without NaN", () => {
    const engine = getGameEngine("kids_castle_builder");
    const base = engine.createInitialState({ durationSec: 90, seed: 42, buddy: "sparky" });
    if (base.kind !== "kids_castle_builder") throw new Error("expected castle builder state");

    for (const level of [1, 2, 3, 4, 5] as const) {
      const state = {
        ...base,
        level,
        levelUpBannerSec: level === 3 ? 1.5 : 0,
        levelUpText: level === 3 ? "Level 3 · Windy Fortress!" : "",
        invulnerableSec: level === 4 ? 0.8 : 0,
      };
      for (const viewMode of ["camera", "avatar"] as const) {
        const recorder = render({ gameState: state, viewMode, pose: POSE, buddy: "sparky" });
        expectCleanRecorder(recorder);
        const texts = recorder.calls.filter((c) => c.method === "fillText").map((c) => String(c.args[0]));
        expect(texts.some((t) => t.includes(`Level ${level}`))).toBe(true);
      }
    }

    for (const safetyWarning of ["too_close", "near_left_edge", "near_right_edge"] as const) {
      const recorder = createRecorder();
      renderPlayFrame(recorder.ctx, {
        width: 960,
        height: 540,
        video: READY_VIDEO,
        viewMode: "camera",
        pose: POSE,
        gameState: base,
        buddy: "sparky",
        timeSec: 1.5,
        reducedMotion: false,
        safetyWarning,
      });
      expectCleanRecorder(recorder);
      expect(recorder.calls.length).toBeGreaterThan(15);
    }
  });

  it("renders Crocodile River Dash cleanly in Avatar View, Camera View, and Reduced Motion", () => {
    const engine = getGameEngine("kids_croc_swim");
    const base = engine.createInitialState({ durationSec: 90, seed: 42, buddy: "puddles" });
    if (base.kind !== "kids_croc_swim") throw new Error("expected croc swim state");

    for (const viewMode of ["avatar", "camera"] as const) {
      const recorder = render({ gameState: base, viewMode, pose: POSE, buddy: "puddles" });
      expectCleanRecorder(recorder);
      expect(recorder.calls.length).toBeGreaterThan(30);
    }

    const redA = render({ gameState: base, viewMode: "avatar", pose: POSE, buddy: "puddles", reducedMotion: true, timeSec: 0 });
    const redB = render({ gameState: base, viewMode: "avatar", pose: POSE, buddy: "puddles", reducedMotion: true, timeSec: 7.5 });
    expectCleanRecorder(redA);
    expect(signature(redA)).toBe(signature(redB));
  });

  it("skips limbs the tracker cannot see instead of guessing", () => {
    const recorder = render({ gameState: EMPTY_BUBBLES, viewMode: "camera", pose: PARTIAL_POSE });
    expectCleanRecorder(recorder);
    const hidden = POSE.leftHand as Landmark2D;
    expect(arcsAt(recorder, hidden.x * 960, hidden.y * 540)).toHaveLength(0);
    const foot = POSE.leftFoot as Landmark2D;
    expect(arcsAt(recorder, foot.x * 960, foot.y * 540).length).toBeGreaterThan(0);
  });

  it("mirrors the pose onto a body avatar with a head for adult games in privacy view only", () => {
    const head = POSE.head as Landmark2D;
    const avatar = render({ gameState: highKnees, viewMode: "avatar" });
    const camera = render({ gameState: highKnees, viewMode: "camera" });
    expect(arcsAt(avatar, head.x * 960, head.y * 540).length).toBeGreaterThan(0);
    expect(arcsAt(camera, head.x * 960, head.y * 540)).toHaveLength(0);
    const moved = render({ gameState: highKnees, viewMode: "avatar", pose: makePose({ head: lm(0.3, 0.2), nose: lm(0.3, 0.2) }) });
    expect(arcsAt(moved, 0.3 * 960, 0.2 * 540).length).toBeGreaterThan(0);
    expect(hasSegment(avatar, { x: 0.4 * 960, y: 0.3 * 540 }, { x: 0.35 * 960, y: 0.42 * 540 })).toBe(true);
  });

  it("mirrors the pose onto the chosen buddy for kids games in privacy view", () => {
    for (const buddy of BUDDIES) {
      const catalogBody = { sparky: "#facc15", puddles: "#f9a8d4", pip: "#86efac" }[buddy];
      const recorder = render({ gameState: EMPTY_BUBBLES, viewMode: "avatar", buddy });
      expect(fillColors(recorder).has(catalogBody), buddy).toBe(true);
    }
    const poseAtLeft = render({ gameState: EMPTY_BUBBLES, viewMode: "avatar", pose: makePose({ hipCenter: lm(0.2, 0.56), shoulderCenter: lm(0.2, 0.3), head: lm(0.2, 0.15) }) });
    const poseAtRight = render({ gameState: EMPTY_BUBBLES, viewMode: "avatar", pose: makePose({ hipCenter: lm(0.8, 0.56), shoulderCenter: lm(0.8, 0.3), head: lm(0.8, 0.15) }) });
    expect(signature(poseAtLeft)).not.toBe(signature(poseAtRight));
  });

  it("shows a resting buddy in privacy view before a body is seen", () => {
    const recorder = render({ gameState: EMPTY_BUBBLES, viewMode: "avatar", pose: null, buddy: "pip" });
    expect(fillColors(recorder).has("#86efac")).toBe(true);
  });

  it("does not paint a buddy over the live camera in the bubble game", () => {
    const recorder = render({ gameState: EMPTY_BUBBLES, buddy: "pip", pose: null });
    expect(fillColors(recorder).has("#86efac")).toBe(false);
  });

  it("draws the squat target bar at its line, with a hip marker and a charge meter that fills", () => {
    const base = { ...squats, targetLineY: 0.7, standingLineY: 0.58, hipY: 0.62, chargeProgress: 0 };
    const empty = render({ gameState: base, pose: null });
    const full = render({ gameState: { ...base, chargeProgress: 1 }, pose: null });
    const nearBar = (recorder: Recorder) => recorder.calls.some((call) => ["fillRect", "moveTo", "lineTo", "arc"].includes(call.method) && Math.abs((call.args[1] as number) - 0.7 * 540) < 12);
    expect(nearBar(empty)).toBe(true);
    const markerMoved = render({ gameState: { ...base, hipY: 0.5 }, pose: null });
    expect(signature(markerMoved)).not.toBe(signature(empty));
    expect(signature(full)).not.toBe(signature(empty));
    expect(render({ gameState: { ...base, hipY: null }, pose: null }).problems).toEqual([]);
  });

  it("lights the expected knee ring and fills it as the knee rises", () => {
    const left = render({ gameState: { ...highKnees, expectedSide: "left" }, pose: null });
    const right = render({ gameState: { ...highKnees, expectedSide: "right" }, pose: null });
    expect(signature(left)).not.toBe(signature(right));
    for (const recorder of [left, right]) {
      for (const ringX of [highKnees.leftRingX, highKnees.rightRingX]) {
        expect(arcsAt(recorder, ringX * 960, highKnees.targetLineY * 540).length).toBeGreaterThan(0);
      }
    }
    const lifted = render({ gameState: { ...highKnees, liftProgress: 0.9 }, pose: null });
    const resting = render({ gameState: { ...highKnees, liftProgress: 0 }, pose: null });
    expect(signature(lifted)).not.toBe(signature(resting));
  });

  it("draws each orb with a countdown ring that shrinks as it ages", () => {
    const young = render({ gameState: { ...overhead, orbs: [orb({ ageSec: 0.5 })] }, pose: null, reducedMotion: true });
    const old = render({ gameState: { ...overhead, orbs: [orb({ ageSec: 4 })] }, pose: null, reducedMotion: true });
    expect(signature(young)).not.toBe(signature(old));
    const sweep = (recorder: Recorder) =>
      recorder.calls
        .filter((call) => call.method === "arc" && Math.abs((call.args[0] as number) - 480) < 1e-6)
        .map((call) => Math.abs((call.args[4] as number) - (call.args[3] as number)))
        .filter((angle) => angle > 0.1 && angle < Math.PI * 2 - 1e-6);
    expect(Math.max(...sweep(young))).toBeGreaterThan(Math.max(...sweep(old)));
  });

  it("highlights the side-step lane the player stands in by currentLane, never by raw torso position", () => {
    const base = { ...sideStep, activeLane: 2 as const, currentLane: 1 as const };
    const here = render({ gameState: { ...base, torsoX: 0.45 }, pose: null, reducedMotion: true });
    const wobbling = render({ gameState: { ...base, torsoX: 0.9 }, pose: null, reducedMotion: true });
    expect(signature(wobbling)).toBe(signature(here));
    const moved = render({ gameState: { ...base, currentLane: 0 as const }, pose: null, reducedMotion: true });
    expect(signature(moved)).not.toBe(signature(here));
    const nextActive = render({ gameState: { ...base, activeLane: 0 as const }, pose: null, reducedMotion: true });
    expect(signature(nextActive)).not.toBe(signature(here));
    const unseen = render({ gameState: { ...base, currentLane: null, torsoX: null }, pose: null, reducedMotion: true });
    expect(unseen.problems).toEqual([]);
    expect(signature(unseen)).not.toBe(signature(here));
  });

  it("warns at the screen edge before a ball arrives, and only then", () => {
    const quiet = render({ gameState: { ...dodge, balls: [] }, pose: null, reducedMotion: true });
    const warned = render({ gameState: { ...dodge, balls: [ball({ x: -0.06, y: 0.4, warningSec: 0.4 })] }, pose: null, reducedMotion: true });
    expect(warned.calls.length).toBeGreaterThan(quiet.calls.length + 5);
    const flying = render({ gameState: { ...dodge, balls: [ball({ x: 0.2, y: 0.4, warningSec: 0 })] }, pose: null, reducedMotion: true });
    expect(flying.calls.length).toBeGreaterThan(quiet.calls.length + 10);
  });

  it("draws a golden shield only while the buddy is invulnerable, and the hearts that are left", () => {
    const base = { ...dodge, balls: [], hearts: 5 };
    const plain = render({ gameState: base, pose: null, reducedMotion: true });
    const shielded = render({ gameState: { ...base, invulnerableSec: 1.2 }, pose: null, reducedMotion: true });
    expect(shielded.calls.length).toBeGreaterThan(plain.calls.length + 5);
    const gold = [...fillColors(shielded)].filter((color) => !fillColors(plain).has(color));
    expect(gold.length).toBeGreaterThan(0);
    const hurt = render({ gameState: { ...base, hearts: 2 }, pose: null, reducedMotion: true });
    expect(signature(hurt)).not.toBe(signature(plain));
    expect(render({ gameState: { ...base, hearts: 0 }, pose: null }).problems).toEqual([]);
  });

  it("rides the chosen buddy on the player in the dodge game", () => {
    for (const [buddy, body] of [
      ["sparky", "#facc15"],
      ["puddles", "#f9a8d4"],
      ["pip", "#86efac"],
    ] as const) {
      const recorder = render({ gameState: { ...dodge, balls: [] }, buddy, pose: null });
      expect(fillColors(recorder).has(body), buddy).toBe(true);
    }
    const left = render({ gameState: { ...dodge, balls: [], playerX: 0.2 }, pose: null });
    const right = render({ gameState: { ...dodge, balls: [], playerX: 0.8 }, pose: null });
    expect(signature(left)).not.toBe(signature(right));
  });

  it("scrolls the meadow and lets the buddy leap with the jump height", () => {
    const base = { ...buddyJump, obstacles: [], goldStars: [], particles: [] };
    const still = render({ gameState: base, pose: null, viewMode: "avatar", reducedMotion: true });
    const scrolled = render({ gameState: { ...base, scrollOffset: 0.37 }, pose: null, viewMode: "avatar", reducedMotion: true });
    expect(signature(scrolled)).not.toBe(signature(still));
    const jumping = render({ gameState: { ...base, buddyY: 0.55, jumpHeight: 0.23 }, pose: null, viewMode: "avatar", reducedMotion: true });
    expect(signature(jumping)).not.toBe(signature(still));
    const stumbling = render({ gameState: { ...base, stumbleSec: 0.9 }, pose: null, viewMode: "avatar", reducedMotion: true });
    expect(signature(stumbling)).not.toBe(signature(still));
  });

  it("draws every hurdle kind and the gold stars that are still up for grabs", () => {
    const base = { ...buddyJump, obstacles: [], goldStars: [], particles: [] };
    const empty = render({ gameState: base, pose: null, reducedMotion: true });
    for (const kind of ["log", "puddle", "fence"] as const) {
      const recorder = render({ gameState: { ...base, obstacles: [{ id: "x", x: 0.6, width: 0.09, height: 0.07, kind, cleared: false, hit: false }] }, pose: null, reducedMotion: true });
      expect(recorder.calls.length, kind).toBeGreaterThan(empty.calls.length + 4);
    }
    const star = render({ gameState: { ...base, goldStars: [{ id: "s", x: 0.6, y: 0.5, collected: false }] }, pose: null, reducedMotion: true });
    expect(star.calls.length).toBeGreaterThan(empty.calls.length + 4);
    const taken = render({ gameState: { ...base, goldStars: [{ id: "s", x: 0.6, y: 0.5, collected: true }] }, pose: null, reducedMotion: true });
    expect(signature(taken)).toBe(signature(empty));
  });

  it("shows the sky and floor zones and draws each bubble where it floats", () => {
    const none = render({ gameState: { ...bubblePop, bubbles: [] }, pose: null, reducedMotion: true });
    expect(countOf(none, "createLinearGradient")).toBeGreaterThan(0);
    const one = render({ gameState: { ...bubblePop, bubbles: [bubble({ x: 0.4, y: 0.3 })] }, pose: null, reducedMotion: true });
    expect(drawnAt(one, 0.4 * 960, 0.3 * 540)).toBe(true);
    const sky = render({ gameState: { ...bubblePop, bubbles: [bubble({ zone: "hand" })] }, pose: null, reducedMotion: true });
    const floor = render({ gameState: { ...bubblePop, bubbles: [bubble({ zone: "foot", y: 0.3 })] }, pose: null, reducedMotion: true });
    expect(signature(sky)).not.toBe(signature(floor));
    const fresh = render({ gameState: { ...bubblePop, bubbles: [bubble({ ageSec: 0 })] }, pose: null, reducedMotion: true });
    const fading = render({ gameState: { ...bubblePop, bubbles: [bubble({ ageSec: 6.4 })] }, pose: null, reducedMotion: true });
    expect(signature(fresh)).not.toBe(signature(fading));
  });

  it("draws every particle as a fading circle or five-point star", () => {
    const base = { ...squats, particles: [] };
    const empty = render({ gameState: base, pose: null });
    const circle: RenderableParticle = { x: 0.31, y: 0.41, vx: 0, vy: 0, color: "#FDE68A", radius: 0.012, life: 0.4, maxLife: 0.8, shape: "circle" };
    const star: RenderableParticle = { ...circle, x: 0.72, y: 0.28, shape: "star" };
    const withCircle = render({ gameState: { ...base, particles: [circle] }, pose: null });
    expect(arcsAt(withCircle, 0.31 * 960, 0.41 * 540).length).toBeGreaterThan(0);
    const withStar = render({ gameState: { ...base, particles: [star] }, pose: null });
    expect(countOf(withStar, "lineTo")).toBeGreaterThanOrEqual(countOf(empty, "lineTo") + 9);
    const alphas = (recorder: Recorder) => recorder.calls.filter((call) => call.method === "set:globalAlpha").map((call) => call.args[0] as number);
    expect(alphas(withCircle).some((alpha) => alpha > 0 && alpha < 1)).toBe(true);
    const nearlyGone = render({ gameState: { ...base, particles: [{ ...circle, life: 0.05 }] }, pose: null });
    expect(alphas(nearlyGone).some((alpha) => Math.abs(alpha - 0.05 / 0.8) < 0.02)).toBe(true);
  });

  it("still shows particles with reduced motion, but without spin", () => {
    const star: RenderableParticle = { x: 0.72, y: 0.28, vx: 0, vy: 0, color: "#FDE68A", radius: 0.014, life: 0.4, maxLife: 0.8, shape: "star" };
    const state = { ...squats, particles: [star] };
    const empty = render({ gameState: { ...squats, particles: [] }, pose: null, reducedMotion: true });
    const still = render({ gameState: state, pose: null, reducedMotion: true });
    expect(countOf(still, "lineTo")).toBeGreaterThan(countOf(empty, "lineTo"));
  });

  it("is perfectly still with reduced motion, whatever the clock says", () => {
    for (const [name, gameState] of SCENARIOS) {
      for (const viewMode of ["camera", "avatar"] as const) {
        const early = render({ gameState, viewMode, timeSec: 1.1, reducedMotion: true });
        const late = render({ gameState, viewMode, timeSec: 987.65, reducedMotion: true });
        expect(signature(early), `${name} / ${viewMode}`).toBe(signature(late));
      }
    }
  });

  it("animates the kids' world and glass orbs over time when motion is welcome", () => {
    for (const [name, gameState] of SCENARIOS.filter(([title]) => /orbs|course|bubbles|all styles/.test(title))) {
      const early = render({ gameState, viewMode: "avatar", timeSec: 1.1 });
      const late = render({ gameState, viewMode: "avatar", timeSec: 1.7 });
      expect(signature(early), name).not.toBe(signature(late));
    }
  });

  it("is deterministic and never rolls its own dice", () => {
    const dice = vi.spyOn(Math, "random").mockImplementation(() => {
      throw new Error("renderer must not use Math.random");
    });
    for (const [, gameState] of SCENARIOS) {
      expect(signature(render({ gameState, viewMode: "avatar" }))).toBe(signature(render({ gameState, viewMode: "avatar" })));
    }
    expect(dice).not.toHaveBeenCalled();
  });

  it("does not mutate the game state or the pose it is given", () => {
    for (const [, gameState] of SCENARIOS) {
      const stateBefore = JSON.stringify(gameState);
      const poseBefore = JSON.stringify(POSE);
      render({ gameState });
      expect(JSON.stringify(gameState)).toBe(stateBefore);
      expect(JSON.stringify(POSE)).toBe(poseBefore);
    }
  });

  it("keeps the whole frame inside a 60 FPS budget of drawing calls", () => {
    for (const [name, gameState] of SCENARIOS) {
      const recorder = render({ gameState, viewMode: "avatar" });
      expect(recorder.calls.length, name).toBeLessThan(6000);
    }
  });

  it("uses only original names and designs in the stage renderer", () => {
    const sources = import.meta.glob("../play/render/stageRenderer.ts", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
    const text = Object.values(sources).join("\n");
    expect(text.length).toBeGreaterThan(1000);
    expect(BORROWED_NAMES.test(text)).toBe(false);
  });
});
