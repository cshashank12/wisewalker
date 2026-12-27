import { describe, expect, it } from "vitest";

import { adultHighKneesEngine } from "../play/engines/adultHighKnees";
import { adultOverheadTapEngine } from "../play/engines/adultOverheadTap";
import { adultSideStepEngine } from "../play/engines/adultSideStep";
import { adultSquatsEngine } from "../play/engines/adultSquats";
import { kidsBubblePopEngine, type BubblePopState, type PopBubble } from "../play/engines/kidsBubblePop";
import { kidsBuddyJumpEngine, type BuddyJumpState, type JumpObstacle, type JumpStar } from "../play/engines/kidsBuddyJump";
import { kidsDodgeBallsEngine, type DodgeBall, type DodgeBallsState } from "../play/engines/kidsDodgeBalls";
import { getGameEngine } from "../play/engines/registry";
import { PLAY_GAMES } from "../play/catalog";
import {
  DEFAULT_CALIBRATION,
  type BodyPose,
  type GameEngine,
  type GameId,
  type GameSoundEvent,
  type Landmark2D,
  type StandingCalibration,
} from "../play/types";

const FRAME = 1 / 30;
const JARGON = /MediaPipe|WASM|WebGL|Canvas|React|Framer|PITSS|FITT|\bMET\b/;
const BORROWED_NAMES = /Mario|Luigi|Pok[eé]mon|Pikachu|Sonic|Disney|Peppa|Bluey|Minecraft|Angry Birds|Pac-?Man|Spongebob|Mickey/i;

function lm(x: number, y: number, visibility = 0.9): Landmark2D {
  return { x, y, visibility };
}

/** A mirrored, front-facing standing pose in normalized space. `left*` sits on the left of the screen. */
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

interface RunOptions {
  dtSec?: number;
  calibration?: StandingCalibration;
  reducedMotion?: boolean;
}

/** Steps `engine` for `seconds` with a constant pose and gathers every sound event emitted along the way. */
function run<TState>(
  engine: GameEngine<TState>,
  initial: TState,
  pose: BodyPose | null,
  seconds: number,
  options: RunOptions = {},
): { state: TState; events: GameSoundEvent[] } {
  const dtSec = options.dtSec ?? FRAME;
  const frames = Math.max(1, Math.round(seconds / dtSec));
  let state = initial;
  const events: GameSoundEvent[] = [];
  for (let i = 0; i < frames; i += 1) {
    const result = engine.step(state, {
      dtSec,
      pose,
      calibration: options.calibration ?? DEFAULT_CALIBRATION,
      reducedMotion: options.reducedMotion ?? false,
    });
    state = result.state;
    events.push(...result.events);
  }
  return { state, events };
}

function expectFiniteNumbers(value: unknown, path = "state"): void {
  if (typeof value === "number") {
    expect(Number.isFinite(value), `${path} should be finite`).toBe(true);
  } else if (Array.isArray(value)) {
    value.forEach((item, index) => expectFiniteNumbers(item, `${path}[${index}]`));
  } else if (value && typeof value === "object") {
    Object.entries(value).forEach(([key, item]) => expectFiniteNumbers(item, `${path}.${key}`));
  }
}

function count(events: readonly GameSoundEvent[], event: GameSoundEvent): number {
  return events.filter((entry) => entry === event).length;
}

/* ------------------------------------------------------------------ Dodge the Bouncy Balls */

function makeBall(overrides: Partial<DodgeBall> = {}): DodgeBall {
  return {
    id: "ball-t",
    x: 0.5,
    y: 0.22,
    vx: 0,
    vy: 0,
    radius: 0.055,
    color: "#38BDF8",
    style: "beach",
    warningSec: 0,
    dodged: false,
    hit: false,
    ...overrides,
  };
}

/** A fresh game with the random spawner switched off, so a test sees only the balls it placed. */
function dodgeState(overrides: Partial<DodgeBallsState> = {}): DodgeBallsState {
  return { ...kidsDodgeBallsEngine.createInitialState({ durationSec: 90, seed: 11 }), spawnTimerSec: 99, ...overrides };
}

/** Head at (0.5, 0.15) and shoulders at (0.5, 0.3): the player sits around (0.5, 0.22). */
const standingPose = makePose();
const duckingPose = makePose({ head: lm(0.5, 0.5), nose: lm(0.5, 0.5), shoulderCenter: lm(0.5, 0.66) });
const sidesteppedPose = makePose({ head: lm(0.84, 0.15), nose: lm(0.84, 0.15), shoulderCenter: lm(0.84, 0.3) });

describe("kidsDodgeBallsEngine", () => {
  it("starts with five friendly hearts, no shield and a clear playfield", () => {
    const initial = kidsDodgeBallsEngine.createInitialState({ durationSec: 90, seed: 3 });
    expect(initial).toMatchObject({
      kind: "kids_dodge_balls",
      ended: false,
      hearts: 5,
      maxHearts: 5,
      invulnerableSec: 0,
      dodgedCount: 0,
      wave: 1,
      score: 0,
      reps: 0,
      combo: 0,
      balls: [],
    });
    expect(initial.prompt.length).toBeGreaterThan(0);
    expect(initial.playerRadius).toBeGreaterThan(0);
  });

  it("launches a ball from an edge with a 0.55 s warning, holds it still, then lets it fly", () => {
    let state = kidsDodgeBallsEngine.createInitialState({ durationSec: 90, seed: 3 });
    for (let frame = 0; frame < 300 && state.balls.length === 0; frame += 1) {
      state = kidsDodgeBallsEngine.step(state, { dtSec: FRAME, pose: standingPose, calibration: DEFAULT_CALIBRATION, reducedMotion: false }).state;
    }
    expect(state.balls).toHaveLength(1);
    const ball = state.balls[0]!;
    expect(ball.warningSec).toBe(0.55);
    expect(ball.x < 0 || ball.x > 1 || ball.y < 0).toBe(true);
    expect(["beach", "soccer", "star"]).toContain(ball.style);
    expect(ball.dodged).toBe(false);

    const waiting = kidsDodgeBallsEngine.step(state, { dtSec: FRAME, pose: standingPose, calibration: DEFAULT_CALIBRATION, reducedMotion: false }).state.balls[0]!;
    expect(waiting.x).toBe(ball.x);
    expect(waiting.y).toBe(ball.y);
    expect(waiting.warningSec).toBeCloseTo(0.55 - FRAME, 6);

    const flying = run(kidsDodgeBallsEngine, state, standingPose, 0.75).state.balls.find((entry) => entry.id === ball.id);
    expect(flying).toBeDefined();
    expect(flying!.warningSec).toBe(0);
    expect(flying!.x !== ball.x || flying!.y !== ball.y).toBe(true);
  });

  it("does not launch new balls while nobody is in view", () => {
    const { state } = run(kidsDodgeBallsEngine, kidsDodgeBallsEngine.createInitialState({ durationSec: 90, seed: 3 }), null, 5);
    expect(state.balls).toHaveLength(0);
    expect(state.hearts).toBe(5);
  });

  it("follows the head and shoulders with a protective circle", () => {
    const pose = makePose({ head: lm(0.3, 0.2), nose: lm(0.3, 0.2), shoulderCenter: lm(0.34, 0.36) });
    const { state } = run(kidsDodgeBallsEngine, dodgeState(), pose, FRAME);
    expect(state.playerX).toBeCloseTo(0.32, 2);
    expect(state.playerY).toBeCloseTo(0.28, 2);
    expect(state.playerRadius).toBeGreaterThanOrEqual(0.09);

    const away = run(kidsDodgeBallsEngine, state, null, FRAME).state;
    expect(away.playerX).toBe(state.playerX);
    expect(away.playerY).toBe(state.playerY);
  });

  it("scores a ball that flies safely past: dodged count, reps, streak points and a rep sound", () => {
    const state = dodgeState({ balls: [makeBall({ x: 0.9, y: 0.75, vx: 0.5, vy: -0.2 })] });
    const result = run(kidsDodgeBallsEngine, state, standingPose, 1.2);
    expect(result.state.balls).toHaveLength(0);
    expect(result.state).toMatchObject({ dodgedCount: 1, reps: 1, combo: 1, maxCombo: 1, score: 10, hearts: 5, invulnerableSec: 0 });
    expect(count(result.events, "rep")).toBe(1);
    expect(count(result.events, "bonk")).toBe(0);
  });

  it("builds streak points, announces every 5th dodge and moves up a wave every 6 dodges", () => {
    let state = dodgeState();
    const events: GameSoundEvent[] = [];
    for (let dodge = 1; dodge <= 6; dodge += 1) {
      const result = run(kidsDodgeBallsEngine, { ...state, balls: [makeBall({ id: `d${dodge}`, x: 0.9, y: 0.75, vx: 0.8, vy: 0 })] }, standingPose, 0.6);
      state = result.state;
      events.push(...result.events);
      if (dodge === 5) expect(state.wave).toBe(1);
    }
    expect(state.dodgedCount).toBe(6);
    expect(state.score).toBe(10 + 20 + 30 + 40 + 40 + 40);
    expect(count(events, "combo")).toBe(1);
    expect(state.wave).toBe(2);
  });

  it("lets a duck or a sidestep dodge a ball that would otherwise bonk", () => {
    const fromLeft = (): DodgeBallsState => dodgeState({ balls: [makeBall({ x: 0.05, y: 0.2, vx: 0.9, vy: -0.1 })] });
    const fromTop = (): DodgeBallsState => dodgeState({ balls: [makeBall({ x: 0.5, y: -0.05, vx: 0, vy: 0.3 })] });

    const stood = run(kidsDodgeBallsEngine, fromLeft(), standingPose, 2);
    expect(stood.state.hearts).toBe(4);
    expect(count(stood.events, "bonk")).toBe(1);
    expect(stood.state.dodgedCount).toBe(0);

    const ducked = run(kidsDodgeBallsEngine, fromLeft(), duckingPose, 2);
    expect(ducked.state).toMatchObject({ hearts: 5, dodgedCount: 1, score: 10 });
    expect(count(ducked.events, "bonk")).toBe(0);

    const stayed = run(kidsDodgeBallsEngine, fromTop(), standingPose, 2);
    expect(stayed.state.hearts).toBe(4);

    const stepped = run(kidsDodgeBallsEngine, fromTop(), sidesteppedPose, 2);
    expect(stepped.state).toMatchObject({ hearts: 5, dodgedCount: 1 });
  });

  it("deducts one heart, raises a 1.4 s shield, resets the streak, bounces the ball away and puffs stars on a bonk", () => {
    const state = dodgeState({ combo: 4, maxCombo: 4, balls: [makeBall({ id: "hit-me" })] });
    const { state: after, events } = kidsDodgeBallsEngine.step(state, { dtSec: FRAME, pose: standingPose, calibration: DEFAULT_CALIBRATION, reducedMotion: false });
    expect(events).toEqual(["bonk"]);
    expect(after.hearts).toBe(4);
    expect(after.invulnerableSec).toBe(1.4);
    expect(after.combo).toBe(0);
    expect(after.maxCombo).toBe(4);
    expect(after.ended).toBe(false);
    expect(after.particles.length).toBeGreaterThan(0);
    const bounced = after.balls.find((entry) => entry.id === "hit-me")!;
    expect(bounced.hit).toBe(true);
    expect(bounced.vx !== 0 || bounced.vy !== 0).toBe(true);
  });

  it("never drains more than one heart while the shield is up, however many overlapping frames or balls", () => {
    const crowd = dodgeState({ balls: [makeBall({ id: "a" }), makeBall({ id: "b" }), makeBall({ id: "c" })] });
    const first = kidsDodgeBallsEngine.step(crowd, { dtSec: FRAME, pose: standingPose, calibration: DEFAULT_CALIBRATION, reducedMotion: false });
    expect(first.state.hearts).toBe(4);
    expect(count(first.events, "bonk")).toBe(1);

    let state = first.state;
    const events: GameSoundEvent[] = [];
    for (let frame = 0; frame < 39; frame += 1) {
      const result = kidsDodgeBallsEngine.step(
        { ...state, balls: [...state.balls, makeBall({ id: `again-${frame}` })] },
        { dtSec: FRAME, pose: standingPose, calibration: DEFAULT_CALIBRATION, reducedMotion: false },
      );
      state = result.state;
      events.push(...result.events);
    }
    expect(state.hearts).toBe(4);
    expect(count(events, "bonk")).toBe(0);
    expect(state.invulnerableSec).toBeGreaterThan(0);

    const calm = run(kidsDodgeBallsEngine, { ...state, balls: [] }, standingPose, 0.3).state;
    expect(calm.invulnerableSec).toBe(0);
    const again = kidsDodgeBallsEngine.step({ ...calm, balls: [makeBall({ id: "late" })] }, { dtSec: FRAME, pose: standingPose, calibration: DEFAULT_CALIBRATION, reducedMotion: false });
    expect(again.state.hearts).toBe(3);
    expect(again.state.invulnerableSec).toBe(1.4);
    expect(again.events).toEqual(["bonk"]);
  });

  it("does not give dodge points for a ball that bounced off the player or touched the shield", () => {
    const state = dodgeState({ balls: [makeBall({ id: "hit-me", y: 0.22 })] });
    const result = run(kidsDodgeBallsEngine, state, standingPose, 3);
    expect(result.state.balls).toHaveLength(0);
    expect(result.state.dodgedCount).toBe(0);
    expect(result.state.score).toBe(0);
    expect(result.state.hearts).toBe(4);
  });

  it("ends the round gently with a completion sound when the last heart goes", () => {
    const state = dodgeState({ hearts: 1, dodgedCount: 7, reps: 7, score: 180, balls: [makeBall()] });
    const { state: after, events } = kidsDodgeBallsEngine.step(state, { dtSec: FRAME, pose: standingPose, calibration: DEFAULT_CALIBRATION, reducedMotion: false });
    expect(after.hearts).toBe(0);
    expect(after.ended).toBe(true);
    expect(events).toEqual(["bonk", "complete"]);
    expect(after.prompt).not.toMatch(/bonk|game over|lost|fail/i);

    const later = kidsDodgeBallsEngine.step(after, { dtSec: FRAME, pose: standingPose, calibration: DEFAULT_CALIBRATION, reducedMotion: false });
    expect(later.events).toEqual([]);
    expect(later.state).toEqual(after);
    expect(kidsDodgeBallsEngine.summarize(after, 61).reps).toBe(7);
  });

  it("never hurts, and never rewards, a player who is out of view", () => {
    const hidden = run(kidsDodgeBallsEngine, dodgeState({ balls: [makeBall({ vx: 0.1 })] }), null, 8);
    expect(hidden.state.hearts).toBe(5);
    expect(hidden.state.dodgedCount).toBe(0);
    expect(hidden.state.score).toBe(0);
    expect(hidden.state.prompt).toMatch(/see/i);
  });

  it("emits fewer burst particles with reduced motion", () => {
    const bonked = (reducedMotion: boolean) =>
      kidsDodgeBallsEngine.step(dodgeState({ balls: [makeBall()] }), { dtSec: FRAME, pose: standingPose, calibration: DEFAULT_CALIBRATION, reducedMotion }).state;
    const full = bonked(false);
    const calm = bonked(true);
    expect(calm.particles.length).toBeGreaterThan(0);
    expect(calm.particles.length).toBeLessThan(full.particles.length);
  });

  it("clamps a huge dtSec (tab resume) to 0.1 s and never produces NaN", () => {
    const state = dodgeState({ invulnerableSec: 1.4, balls: [makeBall({ id: "waiting", x: -0.06, warningSec: 0.55 })] });
    const jump = kidsDodgeBallsEngine.step(state, { dtSec: 5, pose: standingPose, calibration: DEFAULT_CALIBRATION, reducedMotion: false });
    expect(jump.state.invulnerableSec).toBeCloseTo(1.3, 6);
    expect(jump.state.balls[0]!.warningSec).toBeCloseTo(0.45, 6);
    expectFiniteNumbers(jump.state);

    for (const dtSec of [Number.NaN, -3, Number.POSITIVE_INFINITY]) {
      const odd = kidsDodgeBallsEngine.step(state, { dtSec, pose: standingPose, calibration: DEFAULT_CALIBRATION, reducedMotion: false });
      expectFiniteNumbers(odd.state);
      expect(odd.state.invulnerableSec).toBe(1.4);
    }
  });

  it("plays the same game from the same seed and does not mutate the state it was given", () => {
    const initial = kidsDodgeBallsEngine.createInitialState({ durationSec: 90, seed: 21 });
    const a = run(kidsDodgeBallsEngine, initial, standingPose, 20);
    const b = run(kidsDodgeBallsEngine, initial, standingPose, 20);
    expect(b.state).toEqual(a.state);
    expectFiniteNumbers(a.state);
    expect(a.state.hearts).toBeGreaterThanOrEqual(0);
    expect(a.state.hearts).toBeLessThanOrEqual(5);

    const snapshot = structuredClone(a.state);
    kidsDodgeBallsEngine.step(a.state, { dtSec: FRAME, pose: duckingPose, calibration: DEFAULT_CALIBRATION, reducedMotion: false });
    expect(a.state).toEqual(snapshot);
  });

  it("summarizes honestly in plain language", () => {
    const base = kidsDodgeBallsEngine.createInitialState({ durationSec: 90, seed: 3 });
    const none = kidsDodgeBallsEngine.summarize(base, 42);
    expect(none).toMatchObject({ gameId: "kids_dodge_balls", reps: 0, score: 0, elapsedSec: 42, durationMin: 0.7, stars: 1 });

    const some = kidsDodgeBallsEngine.summarize({ ...base, dodgedCount: 14, reps: 14, maxCombo: 6, score: 380 }, 42);
    expect(some).toMatchObject({ reps: 14, maxCombo: 6, score: 380, elapsedSec: 42, durationMin: 0.7, stars: 2 });
    expect(kidsDodgeBallsEngine.summarize({ ...base, reps: 30 }, 90).stars).toBe(3);
    expect(kidsDodgeBallsEngine.summarize({ ...base, reps: 1 }, 3).durationMin).toBe(0.1);
    expect(some.headline).toMatch(/14/);
    for (const summary of [none, some]) {
      expect(summary.headline.length).toBeGreaterThan(0);
      expect(summary.detail.length).toBeGreaterThan(0);
      expect(`${summary.headline} ${summary.detail}`).not.toMatch(JARGON);
    }
  });
});

/* ------------------------------------------------------------------ Buddy Jump Hurdles */

const GROUND_Y = 0.78;

function makeLog(overrides: Partial<JumpObstacle> = {}): JumpObstacle {
  return { id: "log-t", x: 0.5, width: 0.09, height: 0.075, kind: "log", cleared: false, hit: false, ...overrides };
}

function makeStar(overrides: Partial<JumpStar> = {}): JumpStar {
  return { id: "star-t", x: 0.5, y: GROUND_Y - 0.22, collected: false, ...overrides };
}

/** A fresh meadow with the random spawner switched off, so a test sees only what it placed. */
function jumpState(overrides: Partial<BuddyJumpState> = {}): BuddyJumpState {
  return { ...kidsBuddyJumpEngine.createInitialState({ durationSec: 90, seed: 4, buddy: "pip" }), nextSpawnIn: 99, ...overrides };
}

const neutralPose = makePose();
const hipLiftPose = makePose({ hipCenter: lm(0.5, 0.48) });
const feetLiftPose = makePose({ leftFoot: lm(0.43, 0.8), rightFoot: lm(0.57, 0.8) });
const handsUpPose = makePose({ leftHand: lm(0.4, 0.06), rightHand: lm(0.6, 0.06) });

function stepOnce(state: BuddyJumpState, pose: BodyPose | null, calibration: StandingCalibration = DEFAULT_CALIBRATION) {
  return kidsBuddyJumpEngine.step(state, { dtSec: FRAME, pose, calibration, reducedMotion: false });
}

describe("kidsBuddyJumpEngine", () => {
  it("starts with the chosen buddy running on the meadow ground", () => {
    const initial = kidsBuddyJumpEngine.createInitialState({ durationSec: 90, seed: 4, buddy: "puddles" });
    expect(initial).toMatchObject({
      kind: "kids_buddy_jump",
      ended: false,
      buddy: "puddles",
      buddyX: 0.24,
      groundY: 0.78,
      buddyY: 0.78,
      buddyVy: 0,
      jumpHeight: 0,
      scrollOffset: 0,
      clearedCount: 0,
      starsCollected: 0,
      obstacles: [],
      goldStars: [],
    });
    expect(kidsBuddyJumpEngine.createInitialState({ durationSec: 90 }).buddy).toBe("sparky");
  });

  it.each([
    ["a real hip lift", hipLiftPose],
    ["both feet lifted", feetLiftPose],
    ["both hands raised above the head (quiet-floor assist)", handsUpPose],
  ])("launches the buddy with a jump sound and a puff on %s", (_name, pose) => {
    const { state, events } = stepOnce(jumpState(), pose);
    expect(events).toEqual(["jump"]);
    expect(state.buddyVy).toBeLessThan(0);
    expect(state.buddyY).toBeLessThan(GROUND_Y);
    expect(state.jumpHeight).toBeCloseTo(GROUND_Y - state.buddyY, 9);
    expect(state.particles.length).toBeGreaterThan(0);
  });

  it("stays on the ground for movement that is not a jump", () => {
    const calm: [string, BodyPose | null, StandingCalibration?][] = [
      ["standing still", neutralPose],
      ["nobody in view", null],
      ["a hip lift under the 0.045 threshold", makePose({ hipCenter: lm(0.5, 0.52) })],
      ["one foot lifted", makePose({ leftFoot: lm(0.43, 0.8) })],
      ["one hand raised", makePose({ leftHand: lm(0.4, 0.06) })],
      ["hands raised but below the head", makePose({ leftHand: lm(0.4, 0.2), rightHand: lm(0.6, 0.2) })],
      ["hidden hands", makePose({ leftHand: lm(0.4, 0.06, 0.2), rightHand: lm(0.6, 0.06, 0.2) })],
      ["a hip lift too small for a tall torso", makePose({ hipCenter: lm(0.5, 0.5) }), { ...DEFAULT_CALIBRATION, torsoHeight: 0.5 }],
    ];
    for (const [name, pose, calibration] of calm) {
      const { state, events } = stepOnce(jumpState(), pose, calibration);
      expect(events, name).toEqual([]);
      expect(state.buddyY, name).toBe(GROUND_Y);
    }
  });

  it("scales the hip-lift threshold to the player's torso and reads hands against the calibrated shoulder line when the head is hidden", () => {
    const tall = { ...DEFAULT_CALIBRATION, torsoHeight: 0.5 };
    expect(stepOnce(jumpState(), makePose({ hipCenter: lm(0.5, 0.56 - 0.09) }), tall).events).toEqual(["jump"]);

    const noHead = (handY: number) => makePose({ head: null, leftHand: lm(0.4, handY), rightHand: lm(0.6, handY) });
    expect(stepOnce(jumpState(), noHead(0.2)).events).toEqual(["jump"]);
    expect(stepOnce(jumpState(), noHead(0.26)).events).toEqual([]);
  });

  it("jumps once per raise: holding hands up does not bounce the buddy forever, lowering and raising again does", () => {
    const held = run(kidsBuddyJumpEngine, jumpState(), handsUpPose, 3);
    expect(count(held.events, "jump")).toBe(1);

    const lowered = run(kidsBuddyJumpEngine, held.state, neutralPose, 0.2);
    const again = run(kidsBuddyJumpEngine, lowered.state, handsUpPose, 0.2);
    expect(count(again.events, "jump")).toBe(1);
  });

  it("latches each jump source on its own: ankles stuck above the baseline never freeze the hands-up assist", () => {
    // Stepping back can leave the ankles reading 0.05 above the standing baseline for the whole round.
    const driftedFeet = { leftFoot: lm(0.43, DEFAULT_CALIBRATION.standingAnkleY - 0.05), rightFoot: lm(0.57, DEFAULT_CALIBRATION.standingAnkleY - 0.05) };
    const driftedStanding = makePose(driftedFeet);
    const driftedHandsUp = makePose({ ...driftedFeet, leftHand: lm(0.4, 0.06), rightHand: lm(0.6, 0.06) });

    // The drifted feet count as one lift, launch once, then stay latched while they stay drifted.
    const settled = run(kidsBuddyJumpEngine, jumpState(), driftedStanding, 2);
    expect(count(settled.events, "jump")).toBe(1);
    expect(settled.state).toMatchObject({ feetTriggerSpent: true, handsTriggerSpent: false, buddyY: GROUND_Y });

    let state = settled.state;
    const jumpsPerRaise: number[] = [];
    for (let raise = 0; raise < 5; raise += 1) {
      const up = run(kidsBuddyJumpEngine, state, driftedHandsUp, 0.2);
      expect(up.state.handsTriggerSpent).toBe(true);
      const down = run(kidsBuddyJumpEngine, up.state, driftedStanding, 1.5);
      expect(down.state.handsTriggerSpent).toBe(false);
      expect(down.state.feetTriggerSpent).toBe(true);
      jumpsPerRaise.push(count([...up.events, ...down.events], "jump"));
      state = down.state;
    }
    expect(jumpsPerRaise).toEqual([1, 1, 1, 1, 1]);

    // Once the feet settle back down, their latch clears too and a real feet lift jumps again.
    const feetDown = run(kidsBuddyJumpEngine, state, neutralPose, 0.2);
    expect(feetDown.state.feetTriggerSpent).toBe(false);
    expect(count(stepOnce(feetDown.state, feetLiftPose).events, "jump")).toBe(1);
  });

  it.each([
    ["zero", 0],
    ["NaN", Number.NaN],
    ["negative", -0.5],
  ])("never launches or spends the hands trigger on a %s dtSec frame, so the next real frame jumps cleanly", (_name, dtSec) => {
    const frozen = kidsBuddyJumpEngine.step(jumpState(), { dtSec, pose: handsUpPose, calibration: DEFAULT_CALIBRATION, reducedMotion: false });
    expect(frozen.events).not.toContain("jump");
    expect(frozen.state).toMatchObject({ handsTriggerSpent: false, buddyY: GROUND_Y, buddyVy: 0, jumpHeight: 0 });

    const next = stepOnce(frozen.state, handsUpPose);
    expect(next.events).toEqual(["jump"]);
    expect(next.state.handsTriggerSpent).toBe(true);
    expect(next.state.buddyY).toBeLessThan(GROUND_Y);
  });

  it("arcs up gently, lands back on the ground, and waits a short moment before the next jump", () => {
    let state = stepOnce(jumpState(), hipLiftPose).state;
    let peak = 0;
    let landedAt = -1;
    for (let frame = 1; frame < 120; frame += 1) {
      state = stepOnce(state, neutralPose).state;
      peak = Math.max(peak, state.jumpHeight);
      if (landedAt < 0 && state.buddyY === GROUND_Y) landedAt = frame;
    }
    expect(peak).toBeGreaterThan(0.25);
    expect(peak).toBeLessThan(0.5);
    expect(landedAt).toBeGreaterThan(20);
    expect(state).toMatchObject({ buddyY: GROUND_Y, buddyVy: 0, jumpHeight: 0 });

    const landing = run(kidsBuddyJumpEngine, stepOnce(jumpState(), hipLiftPose).state, neutralPose, 1.12);
    expect(landing.state.buddyY).toBe(GROUND_Y);
    expect(landing.state.jumpCooldownSec).toBeGreaterThan(0);
    expect(stepOnce(landing.state, handsUpPose).events).toEqual([]);
    expect(run(kidsBuddyJumpEngine, landing.state, handsUpPose, 0.5).events).toContain("jump");
  });

  it.each([
    ["a real hip lift", hipLiftPose],
    ["both hands raised above the nose", handsUpPose],
  ])("clears an approaching hurdle with %s: cleared count, rep, 15 points and no bonk", (_name, jumpPose) => {
    let state = jumpState({ obstacles: [makeLog({ x: 0.5 })] });
    const events: GameSoundEvent[] = [];
    for (const [pose, seconds] of [
      [neutralPose, 0.3],
      [jumpPose, 0.1],
      [neutralPose, 2],
    ] as const) {
      const result = run(kidsBuddyJumpEngine, state, pose, seconds);
      state = result.state;
      events.push(...result.events);
    }
    expect(state).toMatchObject({ clearedCount: 1, reps: 1, combo: 1, score: 15 });
    expect(state.obstacles.every((entry) => entry.cleared && !entry.hit)).toBe(true);
    expect(count(events, "jump")).toBe(1);
    expect(count(events, "rep")).toBe(1);
    expect(count(events, "bonk")).toBe(0);
  });

  it("announces every 5th cleared hurdle with a combo sound", () => {
    const base = jumpState({ combo: 4, maxCombo: 4, obstacles: [makeLog({ x: 0.5 })] });
    const afterJump = run(kidsBuddyJumpEngine, base, neutralPose, 0.3).state;
    const jumped = run(kidsBuddyJumpEngine, afterJump, handsUpPose, 0.1).state;
    const result = run(kidsBuddyJumpEngine, jumped, neutralPose, 2);
    expect(result.state.combo).toBe(5);
    expect(result.events).toContain("combo");
  });

  it("gently bonks on a hurdle it did not jump: once, with a 1.2 s stumble shield, and the fun goes on", () => {
    const state = jumpState({ combo: 4, maxCombo: 4, obstacles: [makeLog({ x: 0.5 }), makeLog({ id: "log-2", x: 0.8 })] });
    const result = run(kidsBuddyJumpEngine, state, neutralPose, 2.2);
    expect(count(result.events, "bonk")).toBe(1);
    expect(result.state).toMatchObject({ clearedCount: 0, reps: 0, combo: 0, maxCombo: 4, score: 0, ended: false });
    expect(result.state.obstacles.every((entry) => entry.hit && !entry.cleared)).toBe(true);

    const bonk = run(kidsBuddyJumpEngine, jumpState({ obstacles: [makeLog({ x: 0.3 })] }), neutralPose, 0.2);
    expect(count(bonk.events, "bonk")).toBe(1);
    expect(bonk.state.stumbleSec).toBeGreaterThan(0);
    expect(bonk.state.stumbleSec).toBeLessThanOrEqual(1.2);
    expect(stepOnce(jumpState({ obstacles: [makeLog({ x: 0.3 })] }), neutralPose).state.stumbleSec).toBe(1.2);

    const keepGoing = run(kidsBuddyJumpEngine, bonk.state, handsUpPose, 0.3);
    expect(keepGoing.events).toContain("jump");
  });

  it("collects a floating gold star by jumping up to it: star count, 25 points, star sound and sparkles", () => {
    const withStar = jumpState({ goldStars: [makeStar({ x: 0.5, y: GROUND_Y - 0.28 })] });
    const jumped = run(kidsBuddyJumpEngine, withStar, handsUpPose, 0.1);
    const result = run(kidsBuddyJumpEngine, jumped.state, neutralPose, 1.4);
    expect(result.state.starsCollected).toBe(1);
    expect(result.state.score).toBe(25);
    expect(result.state.goldStars.every((star) => star.collected)).toBe(true);
    expect([...jumped.events, ...result.events].filter((event) => event === "star")).toHaveLength(1);

    const grounded = run(kidsBuddyJumpEngine, withStar, neutralPose, 1.6);
    expect(grounded.state.starsCollected).toBe(0);
    expect(grounded.events).not.toContain("star");
  });

  it("scrolls the meadow, spawning logs, puddles and fences with stars above them", () => {
    const { state } = run(kidsBuddyJumpEngine, kidsBuddyJumpEngine.createInitialState({ durationSec: 90, seed: 9 }), neutralPose, 12);
    expect(state.scrollOffset).toBeGreaterThan(2);
    expect(state.scrollOffset).toBeLessThan(6);
    expectFiniteNumbers(state);

    const seen = new Set<string>();
    let stars = 0;
    let probe = kidsBuddyJumpEngine.createInitialState({ durationSec: 90, seed: 9 });
    for (let frame = 0; frame < 30 * 80; frame += 1) {
      probe = stepOnce(probe, handsUpPose).state;
      probe.obstacles.forEach((obstacle) => {
        seen.add(obstacle.kind);
        expect(obstacle.width).toBeGreaterThan(0);
        expect(obstacle.height).toBeGreaterThan(0);
      });
      stars = Math.max(stars, probe.goldStars.length);
    }
    expect([...seen].sort()).toEqual(["fence", "log", "puddle"]);
    expect(stars).toBeGreaterThan(0);
    expect(probe.obstacles.length).toBeLessThan(10);
  });

  it("emits fewer jump puffs with reduced motion", () => {
    const full = kidsBuddyJumpEngine.step(jumpState(), { dtSec: FRAME, pose: handsUpPose, calibration: DEFAULT_CALIBRATION, reducedMotion: false }).state;
    const calm = kidsBuddyJumpEngine.step(jumpState(), { dtSec: FRAME, pose: handsUpPose, calibration: DEFAULT_CALIBRATION, reducedMotion: true }).state;
    expect(calm.particles.length).toBeGreaterThan(0);
    expect(calm.particles.length).toBeLessThan(full.particles.length);
  });

  it("clamps a huge dtSec (tab resume) to 0.1 s and never produces NaN", () => {
    const state = jumpState({ obstacles: [makeLog({ x: 0.9 })], stumbleSec: 1.2 });
    const jump = kidsBuddyJumpEngine.step(state, { dtSec: 5, pose: neutralPose, calibration: DEFAULT_CALIBRATION, reducedMotion: false });
    expect(jump.state.stumbleSec).toBeCloseTo(1.1, 6);
    expect(jump.state.scrollOffset).toBeLessThan(0.05);
    expect(jump.state.scrollOffset).toBeGreaterThan(0);
    expectFiniteNumbers(jump.state);

    for (const dtSec of [Number.NaN, -3, Number.POSITIVE_INFINITY]) {
      const odd = kidsBuddyJumpEngine.step(state, { dtSec, pose: handsUpPose, calibration: DEFAULT_CALIBRATION, reducedMotion: false });
      expectFiniteNumbers(odd.state);
      expect(odd.state.scrollOffset).toBe(0);
    }
  });

  it("plays the same game from the same seed and does not mutate the state it was given", () => {
    const initial = kidsBuddyJumpEngine.createInitialState({ durationSec: 90, seed: 31, buddy: "sparky" });
    const a = run(kidsBuddyJumpEngine, initial, handsUpPose, 20);
    const b = run(kidsBuddyJumpEngine, initial, handsUpPose, 20);
    expect(b.state).toEqual(a.state);

    const snapshot = structuredClone(a.state);
    kidsBuddyJumpEngine.step(a.state, { dtSec: FRAME, pose: neutralPose, calibration: DEFAULT_CALIBRATION, reducedMotion: false });
    expect(a.state).toEqual(snapshot);
  });

  it("summarizes honestly in plain language", () => {
    const base = kidsBuddyJumpEngine.createInitialState({ durationSec: 90, seed: 4 });
    const none = kidsBuddyJumpEngine.summarize(base, 42);
    expect(none).toMatchObject({ gameId: "kids_buddy_jump", reps: 0, score: 0, elapsedSec: 42, durationMin: 0.7, stars: 1 });

    const some = kidsBuddyJumpEngine.summarize({ ...base, clearedCount: 11, reps: 11, maxCombo: 6, score: 290, starsCollected: 5 }, 42);
    expect(some).toMatchObject({ reps: 11, score: 290, elapsedSec: 42, durationMin: 0.7, stars: 2 });
    expect(kidsBuddyJumpEngine.summarize({ ...base, reps: 24 }, 90).stars).toBe(3);
    expect(kidsBuddyJumpEngine.summarize({ ...base, reps: 1 }, 3).durationMin).toBe(0.1);
    expect(some.headline).toMatch(/11/);
    for (const summary of [none, some]) {
      expect(summary.headline.length).toBeGreaterThan(0);
      expect(summary.detail.length).toBeGreaterThan(0);
      expect(`${summary.headline} ${summary.detail}`).not.toMatch(JARGON);
    }
  });
});

/* ------------------------------------------------------------------ Bubble Pop (Hands & Feet) */

function makeBubble(overrides: Partial<PopBubble> = {}): PopBubble {
  return {
    id: "bubble-t",
    x: 0.3,
    y: 0.3,
    vx: 0,
    vy: 0,
    radius: 0.068,
    hitRadius: 0.115,
    zone: "hand",
    color: "#38BDF8",
    ageSec: 0,
    maxAgeSec: 6.5,
    ...overrides,
  };
}

const skyBubble = (overrides: Partial<PopBubble> = {}) => makeBubble({ id: "sky", zone: "hand", x: 0.3, y: 0.3, ...overrides });
const floorBubble = (overrides: Partial<PopBubble> = {}) => makeBubble({ id: "floor", zone: "foot", x: 0.8, y: 0.78, color: "#FB7185", ...overrides });

function bubbleState(overrides: Partial<BubblePopState> = {}): BubblePopState {
  return { ...kidsBubblePopEngine.createInitialState({ durationSec: 90, seed: 8 }), bubbles: [skyBubble(), floorBubble()], ...overrides };
}

/** Hands and feet parked well away from every bubble the tests place. */
function bubblePose(overrides: Partial<BodyPose> = {}): BodyPose {
  return makePose({ leftHand: lm(0.02, 0.99), rightHand: lm(0.98, 0.99), leftFoot: lm(0.02, 0.99), rightFoot: lm(0.98, 0.99), ...overrides });
}

function stepBubbles(state: BubblePopState, pose: BodyPose | null, reducedMotion = false) {
  return kidsBubblePopEngine.step(state, { dtSec: FRAME, pose, calibration: DEFAULT_CALIBRATION, reducedMotion });
}

describe("kidsBubblePopEngine", () => {
  it("keeps two sky bubbles in the upper zone and two floor bubbles in the lower zone", () => {
    const initial = kidsBubblePopEngine.createInitialState({ durationSec: 90, seed: 8 });
    expect(initial).toMatchObject({ kind: "kids_bubble_pop", ended: false, handPops: 0, footPops: 0, reps: 0, score: 0, combo: 0 });
    const sky = initial.bubbles.filter((bubble) => bubble.zone === "hand");
    const floor = initial.bubbles.filter((bubble) => bubble.zone === "foot");
    expect(sky).toHaveLength(2);
    expect(floor).toHaveLength(2);
    for (const bubble of sky) {
      expect(bubble.y).toBeGreaterThanOrEqual(0.14);
      expect(bubble.y).toBeLessThanOrEqual(0.54);
    }
    for (const bubble of floor) {
      expect(bubble.y).toBeGreaterThanOrEqual(0.64);
      expect(bubble.y).toBeLessThanOrEqual(0.88);
    }
    for (const bubble of initial.bubbles) {
      expect(bubble).toMatchObject({ radius: 0.068, hitRadius: 0.115, maxAgeSec: 6.5, ageSec: 0 });
    }
  });

  it("lets bubbles drift and bounce without ever leaving their own zone, and replaces the ones that float away", () => {
    let state = kidsBubblePopEngine.createInitialState({ durationSec: 90, seed: 8 });
    const ids = new Set(state.bubbles.map((bubble) => bubble.id));
    let moved = false;
    const start = structuredClone(state.bubbles);
    for (let frame = 0; frame < 30 * 40; frame += 1) {
      state = stepBubbles(state, null).state;
      expect(state.bubbles.filter((bubble) => bubble.zone === "hand")).toHaveLength(2);
      expect(state.bubbles.filter((bubble) => bubble.zone === "foot")).toHaveLength(2);
      for (const bubble of state.bubbles) {
        ids.add(bubble.id);
        expect(bubble.x).toBeGreaterThanOrEqual(0.05);
        expect(bubble.x).toBeLessThanOrEqual(0.95);
        if (bubble.zone === "hand") {
          expect(bubble.y).toBeGreaterThanOrEqual(0.14);
          expect(bubble.y).toBeLessThanOrEqual(0.54);
        } else {
          expect(bubble.y).toBeGreaterThanOrEqual(0.64);
          expect(bubble.y).toBeLessThanOrEqual(0.88);
        }
        expect(bubble.ageSec).toBeLessThan(bubble.maxAgeSec + FRAME);
      }
      if (state.bubbles.some((bubble, index) => bubble.id === start[index]?.id && (bubble.x !== start[index]?.x || bubble.y !== start[index]?.y))) moved = true;
    }
    expect(moved).toBe(true);
    expect(ids.size).toBeGreaterThan(8);
    expect(state.score).toBe(0);
    expect(state.combo).toBe(0);
    expectFiniteNumbers(state);
  });

  it("pops a sky bubble with the left hand: hand pop, rep, points, pop sound, rainbow burst", () => {
    const { state, events } = stepBubbles(bubbleState(), bubblePose({ leftHand: lm(0.3, 0.3) }));
    expect(events).toEqual(["pop"]);
    expect(state).toMatchObject({ handPops: 1, footPops: 0, reps: 1, combo: 1, maxCombo: 1, score: 10 });
    expect(state.bubbles.some((bubble) => bubble.id === "sky")).toBe(false);
    expect(state.bubbles.some((bubble) => bubble.id === "floor")).toBe(true);
    expect(state.bubbles.filter((bubble) => bubble.zone === "hand")).toHaveLength(2);
    expect(state.particles.length).toBeGreaterThan(0);
    expect(new Set(state.particles.map((particle) => particle.shape))).toEqual(new Set(["star", "circle"]));
    expect(new Set(state.particles.map((particle) => particle.color)).size).toBeGreaterThan(2);
  });

  it("pops a sky bubble with the right hand too", () => {
    const { state, events } = stepBubbles(bubbleState({ bubbles: [skyBubble({ x: 0.7 })] }), bubblePose({ rightHand: lm(0.7, 0.3) }));
    expect(events).toEqual(["pop"]);
    expect(state).toMatchObject({ handPops: 1, footPops: 0 });
  });

  it("does NOT let a hand pop a floor bubble", () => {
    const state = bubbleState({ bubbles: [floorBubble(), skyBubble({ x: 0.2, y: 0.2 })] });
    for (const pose of [bubblePose({ leftHand: lm(0.8, 0.78) }), bubblePose({ rightHand: lm(0.8, 0.78) })]) {
      const { state: after, events } = stepBubbles(state, pose);
      expect(events).toEqual([]);
      expect(after).toMatchObject({ handPops: 0, footPops: 0, reps: 0, score: 0 });
      expect(after.bubbles.some((bubble) => bubble.id === "floor")).toBe(true);
    }
  });

  it("pops a floor bubble with the right foot (and the left foot): foot pop, rep, points, pop sound", () => {
    const right = stepBubbles(bubbleState(), bubblePose({ rightFoot: lm(0.8, 0.78) }));
    expect(right.events).toEqual(["pop"]);
    expect(right.state).toMatchObject({ handPops: 0, footPops: 1, reps: 1, combo: 1, score: 10 });
    expect(right.state.bubbles.some((bubble) => bubble.id === "floor")).toBe(false);
    expect(right.state.bubbles.some((bubble) => bubble.id === "sky")).toBe(true);
    expect(right.state.bubbles.filter((bubble) => bubble.zone === "foot")).toHaveLength(2);

    const left = stepBubbles(bubbleState({ bubbles: [floorBubble({ x: 0.3 })] }), bubblePose({ leftFoot: lm(0.3, 0.78) }));
    expect(left.events).toEqual(["pop"]);
    expect(left.state.footPops).toBe(1);
  });

  it("does NOT let a foot pop a sky bubble", () => {
    const state = bubbleState({ bubbles: [skyBubble(), floorBubble({ x: 0.8 })] });
    for (const pose of [bubblePose({ leftFoot: lm(0.3, 0.3) }), bubblePose({ rightFoot: lm(0.3, 0.3) })]) {
      const { state: after, events } = stepBubbles(state, pose);
      expect(events).toEqual([]);
      expect(after).toMatchObject({ handPops: 0, footPops: 0, reps: 0 });
      expect(after.bubbles.some((bubble) => bubble.id === "sky")).toBe(true);
    }
  });

  it("pops with a generous 0.115 reach and ignores hands it cannot see", () => {
    const near = stepBubbles(bubbleState({ bubbles: [skyBubble()] }), bubblePose({ leftHand: lm(0.3 + 0.11, 0.3) }));
    expect(near.state.handPops).toBe(1);
    const far = stepBubbles(bubbleState({ bubbles: [skyBubble()] }), bubblePose({ leftHand: lm(0.3 + 0.13, 0.3) }));
    expect(far.state.handPops).toBe(0);
    const hidden = stepBubbles(bubbleState({ bubbles: [skyBubble()] }), bubblePose({ leftHand: lm(0.3, 0.3, 0.2) }));
    expect(hidden.state.handPops).toBe(0);
    const nobody = stepBubbles(bubbleState({ bubbles: [skyBubble()] }), null);
    expect(nobody.state.handPops).toBe(0);
  });

  it("pops both a hand bubble and a foot bubble in the same frame and counts each", () => {
    const { state, events } = stepBubbles(bubbleState(), bubblePose({ leftHand: lm(0.3, 0.3), rightFoot: lm(0.8, 0.78) }));
    expect(events.filter((event) => event === "pop")).toHaveLength(2);
    expect(state).toMatchObject({ handPops: 1, footPops: 1, reps: 2, combo: 2 });
    expect(state.score).toBe(10 + 20);
  });

  it("builds a star combo across hands and feet, and announces every 5th pop", () => {
    let state = bubbleState();
    const events: GameSoundEvent[] = [];
    for (let pop = 1; pop <= 5; pop += 1) {
      const isHand = pop % 2 === 1;
      const bubble = isHand ? skyBubble({ id: `s${pop}`, x: 0.3 }) : floorBubble({ id: `f${pop}`, x: 0.8 });
      const pose = isHand ? bubblePose({ leftHand: lm(0.3, 0.3) }) : bubblePose({ rightFoot: lm(0.8, 0.78) });
      const result = stepBubbles({ ...state, bubbles: [bubble] }, pose);
      state = result.state;
      events.push(...result.events);
    }
    expect(state).toMatchObject({ handPops: 3, footPops: 2, reps: 5, combo: 5, maxCombo: 5 });
    expect(state.score).toBe(10 + 20 + 30 + 40 + 40);
    expect(count(events, "pop")).toBe(5);
    expect(count(events, "combo")).toBe(1);
  });

  it("lets a bubble float away after 6.5 s without punishing the player, and drops an idle streak", () => {
    const old = bubbleState({ combo: 3, maxCombo: 3, bubbles: [skyBubble({ ageSec: 6.49 })] });
    const { state, events } = stepBubbles(old, bubblePose());
    expect(events).toEqual([]);
    expect(state.bubbles.some((bubble) => bubble.id === "sky")).toBe(false);
    expect(state.bubbles.filter((bubble) => bubble.zone === "hand")).toHaveLength(2);
    expect(state.combo).toBe(3);
    expect(state.score).toBe(0);

    const idle = run(kidsBubblePopEngine, bubbleState({ combo: 3, maxCombo: 3 }), bubblePose(), 7).state;
    expect(idle.combo).toBe(0);
    expect(idle.maxCombo).toBe(3);
  });

  it("emits fewer burst particles with reduced motion", () => {
    const full = stepBubbles(bubbleState(), bubblePose({ leftHand: lm(0.3, 0.3) }), false).state;
    const calm = stepBubbles(bubbleState(), bubblePose({ leftHand: lm(0.3, 0.3) }), true).state;
    expect(calm.particles.length).toBeGreaterThan(0);
    expect(calm.particles.length).toBeLessThan(full.particles.length);
  });

  it("clamps a huge dtSec (tab resume) to 0.1 s and never produces NaN", () => {
    const state = bubbleState({ bubbles: [skyBubble({ vx: 0.05 }), floorBubble()] });
    const jump = kidsBubblePopEngine.step(state, { dtSec: 5, pose: bubblePose(), calibration: DEFAULT_CALIBRATION, reducedMotion: false });
    const sky = jump.state.bubbles.find((bubble) => bubble.id === "sky")!;
    expect(sky.ageSec).toBeCloseTo(0.1, 6);
    expect(sky.x).toBeCloseTo(0.305, 6);
    expectFiniteNumbers(jump.state);

    for (const dtSec of [Number.NaN, -3, Number.POSITIVE_INFINITY]) {
      const odd = kidsBubblePopEngine.step(state, { dtSec, pose: bubblePose(), calibration: DEFAULT_CALIBRATION, reducedMotion: false });
      expectFiniteNumbers(odd.state);
      expect(odd.state.bubbles.find((bubble) => bubble.id === "sky")!.ageSec).toBe(0);
    }
  });

  it("plays the same game from the same seed and does not mutate the state it was given", () => {
    const initial = kidsBubblePopEngine.createInitialState({ durationSec: 90, seed: 77 });
    const pose = bubblePose({ leftHand: lm(0.4, 0.3) });
    const a = run(kidsBubblePopEngine, initial, pose, 20);
    const b = run(kidsBubblePopEngine, initial, pose, 20);
    expect(b.state).toEqual(a.state);

    const snapshot = structuredClone(a.state);
    stepBubbles(a.state, bubblePose({ rightFoot: lm(0.5, 0.8) }));
    expect(a.state).toEqual(snapshot);
  });

  it("summarizes honestly in plain language, naming hand and foot pops", () => {
    const base = kidsBubblePopEngine.createInitialState({ durationSec: 90, seed: 8 });
    const none = kidsBubblePopEngine.summarize(base, 42);
    expect(none).toMatchObject({ gameId: "kids_bubble_pop", reps: 0, score: 0, elapsedSec: 42, durationMin: 0.7, stars: 1 });

    const some = kidsBubblePopEngine.summarize({ ...base, handPops: 9, footPops: 6, reps: 15, maxCombo: 7, score: 410 }, 42);
    expect(some).toMatchObject({ reps: 15, score: 410, elapsedSec: 42, durationMin: 0.7, stars: 2 });
    expect(some.headline).toMatch(/15/);
    expect(some.detail).toMatch(/9 with your hands/);
    expect(some.detail).toMatch(/6 with your feet/);
    expect(kidsBubblePopEngine.summarize({ ...base, reps: 32 }, 90).stars).toBe(3);
    expect(kidsBubblePopEngine.summarize({ ...base, reps: 1 }, 3).durationMin).toBe(0.1);
    for (const summary of [none, some]) {
      expect(`${summary.headline} ${summary.detail}`).not.toMatch(JARGON);
    }
  });
});

/* ------------------------------------------------------------------ Registry & copy hygiene */

describe("getGameEngine", () => {
  const ALL_IDS: GameId[] = [
    "adult_squats",
    "adult_high_knees",
    "adult_lantern_walk",
    "adult_overhead_tap",
    "adult_side_step",
    "adult_boxing_jabs",
    "adult_butterfly_press",
    "adult_posture_stretch",
    "adult_posture_squat_form",
    "adult_posture_wall_angel",
    "adult_posture_shoulder_press",
    "adult_posture_neck_alignment",
    "adult_posture_tree_balance",
    "adult_yoga_seated_sun",
    "adult_yoga_seated_crescent",
    "adult_yoga_chair_flow",
    "adult_yoga_warrior_two",
    "adult_yoga_goddess_star",
    "adult_yoga_basic_flow",
    "kids_dodge_balls",
    "kids_buddy_jump",
    "kids_buddy_says",
    "kids_family_mural",
    "kids_bubble_pop",
    "kids_star_catcher",
    "kids_balloon_boop",
    "kids_yoga_seated_buddies",
    "kids_yoga_nature_poses",
    "kids_castle_builder",
    "kids_croc_swim",
  ];

  it("resolves every game in the catalog, and nothing else is missing", () => {
    expect(PLAY_GAMES.map((game) => game.id).sort()).toEqual([...ALL_IDS].sort());
    for (const id of ALL_IDS) {
      const engine = getGameEngine(id);
      expect(engine.id).toBe(id);
      const initial = engine.createInitialState({ durationSec: 90, seed: 5 });
      expect(initial.kind).toBe(id);
      expect(initial.ended).toBe(false);
      const { state, events } = engine.step(initial, { dtSec: FRAME, pose: makePose(), calibration: DEFAULT_CALIBRATION, reducedMotion: false });
      expect(state.kind).toBe(id);
      expect(Array.isArray(events)).toBe(true);
      expect(engine.summarize(state, 30).gameId).toBe(id);
    }
  });

  it("returns the real engine for each game", () => {
    expect(getGameEngine("adult_squats")).toBe(adultSquatsEngine);
    expect(getGameEngine("adult_high_knees")).toBe(adultHighKneesEngine);
    expect(getGameEngine("adult_overhead_tap")).toBe(adultOverheadTapEngine);
    expect(getGameEngine("adult_side_step")).toBe(adultSideStepEngine);
    expect(getGameEngine("kids_dodge_balls")).toBe(kidsDodgeBallsEngine);
    expect(getGameEngine("kids_buddy_jump")).toBe(kidsBuddyJumpEngine);
    expect(getGameEngine("kids_bubble_pop")).toBe(kidsBubblePopEngine);
  });

  it("fails loudly for a game it does not know", () => {
    expect(() => getGameEngine("kids_unknown" as GameId)).toThrow(/Unknown/);
  });
});

describe("kids engine copy", () => {
  it("never shows jargon, clinical terms or borrowed character names in prompts or results", () => {
    const poses: (BodyPose | null)[] = [null, neutralPose, handsUpPose, hipLiftPose, bubblePose({ leftHand: lm(0.3, 0.3) }), duckingPose];
    for (const id of ["kids_dodge_balls", "kids_buddy_jump", "kids_bubble_pop"] as const) {
      const engine = getGameEngine(id);
      let state = engine.createInitialState({ durationSec: 90, seed: 13 });
      const texts = new Set<string>([state.prompt]);
      for (let round = 0; round < 6; round += 1) {
        for (const pose of poses) {
          const result = run(engine, state, pose, 1.5);
          state = result.state;
          texts.add(state.prompt);
        }
      }
      for (const summary of [engine.summarize(state, 0), engine.summarize(state, 45), engine.summarize({ ...state, reps: 40 }, 90)]) {
        texts.add(summary.headline);
        texts.add(summary.detail);
      }
      for (const text of texts) {
        expect(text.length).toBeGreaterThan(0);
        expect(text, `${id}: ${text}`).not.toMatch(JARGON);
        expect(text, `${id}: ${text}`).not.toMatch(BORROWED_NAMES);
      }
    }
  });
});
