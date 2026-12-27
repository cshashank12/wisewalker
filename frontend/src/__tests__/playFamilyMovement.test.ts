import { describe, expect, it } from "vitest";
import { getGameEngine } from "../play/engines/registry";
import type { LanternWalkState } from "../play/engines/adultLanternWalk";
import type { BuddyGesture, BuddySaysState } from "../play/engines/kidsBuddySays";
import type { FamilyMuralState } from "../play/engines/kidsFamilyMural";
import { KeyboardPoseController } from "../play/pose/keyboardPose";
import { DEFAULT_CALIBRATION, type BodyPose, type GameEngine } from "../play/types";

const config = { durationSec: 90, seed: 7 };
const neutral = new KeyboardPoseController().detect(null, 0);
const point = (x: number, y: number) => ({ x, y, visibility: 1 });
// Pace comparisons fork the same state: give each continuation its own uninterrupted source clock.
const clockMs = new WeakMap<object, number>();
function sample<S extends object>(engine: GameEngine<S>, state: S, pose: BodyPose | null, dtSec: number): S {
  const timestampMs = (clockMs.get(state) ?? 0) + dtSec * 1000;
  const next = engine.step(state, { pose: pose && { ...pose, timestampMs }, dtSec, calibration: DEFAULT_CALIBRATION, reducedMotion: true }).state;
  clockMs.set(next, timestampMs);
  return next;
}
function hold<S extends object>(engine: GameEngine<S>, state: S, pose: BodyPose | null, seconds: number): S {
  for (let frame = 0; frame < Math.round(seconds * 20); frame++) {
    state = sample(engine, state, pose, 0.05);
  }
  return state;
}

describe("Lantern Walk", () => {
  const left = { ...neutral, leftKnee: point(0.43, 0.683) };
  const right = { ...neutral, rightKnee: point(0.57, 0.683) };
  function walk(engine: GameEngine<LanternWalkState>, state: LanternWalkState, steps: number, interval: number) {
    for (let i = 0; i < steps; i++) {
      state = hold(engine, state, i % 2 ? right : left, 0.15);
      state = hold(engine, state, neutral, interval - 0.15);
    }
    return state;
  }
  it("lights lanterns for small alternating steps 1.6 seconds apart, not for standing, a tilted stance or one held knee", () => {
    const engine = getGameEngine("adult_lantern_walk") as GameEngine<LanternWalkState>;
    const start = engine.createInitialState(config);
    expect(walk(engine, start, 10, 1.6).reps).toBeGreaterThan(0);
    for (const pose of [neutral, left, { ...neutral, leftKnee: point(0.43, 0.61) }, null]) {
      expect(hold(engine, start, pose, 16)).toMatchObject({ reps: 0, score: 0 });
    }
  });
  it("recognizes short alternating lifts from each leg's own resting height", () => {
    const engine = getGameEngine("adult_lantern_walk") as GameEngine<LanternWalkState>;
    const rest = { ...neutral, leftKnee: point(.43, .685), rightKnee: point(.57, .72) };
    let s = hold(engine, engine.createInitialState(config), rest, 1);
    for (let i = 0; i < 10; i++) {
      s = hold(engine, s, i % 2 ? { ...rest, rightKnee: point(.57, .683) } : { ...rest, leftKnee: point(.43, .648) }, .15);
      s = hold(engine, s, rest, 1.45);
    }
    expect(s.score).toBeGreaterThan(0);
  });
  it("does not mistake the planted left leg for a step as the right passes it", () => {
    const engine = getGameEngine("adult_lantern_walk") as GameEngine<LanternWalkState>;
    const rest = { ...neutral, leftKnee: point(.43, .68), rightKnee: point(.57, .72) };
    let s = hold(engine, engine.createInitialState(config), rest, 1);
    for (let i = 0; i < 16; i++) {
      s = hold(engine, s, { ...rest, rightKnee: point(.57, .64) }, .8);
      s = hold(engine, s, rest, .8);
    }
    expect(s.score).toBe(0);
  });
  it.each(["with uninterrupted tracking", "after tracking loss"])("requires a leg to lower near its own rest %s", condition => {
    const engine = getGameEngine("adult_lantern_walk") as GameEngine<LanternWalkState>;
    let s = hold(engine, engine.createInitialState(config), neutral, 1);
    if (condition === "after tracking loss") {
      s = hold(engine, s, { ...neutral, leftKnee: point(.43, .665), rightKnee: point(.57, .665) }, .4);
      s = hold(engine, s, null, .7);
    }
    for (let i = 0; i < 16; i++) {
      s = hold(engine, s, { ...neutral, leftKnee: point(.43, i % 2 ? .70 : .665), rightKnee: point(.57, i % 2 ? .665 : .70) }, 1);
    }
    expect(s.score).toBe(0);
  });
  it("does not pay for racing after learning a pace, and allows a new rhythm after a pause", () => {
    const engine = getGameEngine("adult_lantern_walk") as GameEngine<LanternWalkState>;
    const learned = walk(engine, engine.createInitialState(config), 8, 1);
    expect(learned.reps).toBeGreaterThan(0);
    expect(walk(engine, learned, 32, 0.25).score).toBe(learned.score);
    expect(walk(engine, learned, 10, 0.8).score).toBeLessThanOrEqual(walk(engine, learned, 8, 1).score);
    const rest = hold(engine, learned, neutral, 5);
    expect(walk(engine, rest, 10, 1.8).reps).toBeGreaterThan(learned.reps);
  });
  it("rewards the time spent in rhythm rather than the number of steps a faster walker can squeeze in", () => {
    const engine = getGameEngine("adult_lantern_walk") as GameEngine<LanternWalkState>;
    const start = engine.createInitialState(config);
    const slow = walk(engine, start, 8, 1.6), quick = walk(engine, start, 8, 0.8);
    const slowGain = walk(engine, slow, 10, 1.6).score - slow.score;
    const quickGain = walk(engine, quick, 20, 0.8).score - quick.score;
    expect(slowGain).toBeGreaterThan(0);
    expect(quickGain).toBeLessThanOrEqual(slowGain);
  });
  it("does not turn isolated knee-tracking spikes in an otherwise still stance into a march", () => {
    const engine = getGameEngine("adult_lantern_walk") as GameEngine<LanternWalkState>;
    for (const dtSec of [0.05, 0.1]) {
      let s = engine.createInitialState(config);
      for (let i = 0; i < 16; i++) {
        s = sample(engine, s, i % 2 ? left : right, dtSec);
        s = hold(engine, s, neutral, 1 - dtSec);
      }
      expect(s.score).toBe(0);
    }
  });
  it("rejects planted-leg tilt, cropped knees, unmeasurable torsos and basic-motion guesses", () => {
    const engine = getGameEngine("adult_lantern_walk") as GameEngine<LanternWalkState>;
    const collapsed = { leftShoulder: point(.4, .559), rightShoulder: point(.6, .559) };
    const narrow = { leftShoulder: point(.49, .30), rightShoulder: point(.51, .30), leftHip: point(.49, .56), rightHip: point(.51, .56) };
    const invalid = { ...point(.4, .30), visibility: Infinity };
    const pairs: [BodyPose, BodyPose][] = [
      [{ ...left, leftHip: point(0.44, 0.523) }, { ...right, rightHip: point(0.56, 0.523) }],
      [{ ...neutral, leftKnee: point(0.43, 1.1) }, { ...neutral, rightKnee: point(0.57, 1.1) }],
      [{ ...left, leftShoulder: null }, { ...right, leftShoulder: null }],
      [{ ...left, ...collapsed }, { ...right, ...collapsed }],
      [{ ...left, ...narrow }, { ...right, ...narrow }],
      [{ ...left, leftShoulder: invalid }, { ...right, leftShoulder: invalid }],
      [{ ...left, source: "motion_fallback" }, { ...right, source: "motion_fallback" }],
    ];
    for (const [a, b] of pairs) {
      let s = engine.createInitialState(config);
      for (let i = 0; i < 14; i++) s = hold(engine, s, i % 2 ? a : b, 1);
      expect(s.score).toBe(0);
    }
  });
});

function gesture(move: BuddyGesture): BodyPose {
  return { ...neutral, leftHand: point(0.32, move === "right" ? 0.54 : 0.1), rightHand: point(0.68, move === "left" ? 0.54 : 0.1) };
}
describe("Buddy Says", () => {
  it("shows each move before copy; a mismatch replays that sequence, correct recall appends one move", () => {
    const engine = getGameEngine("kids_buddy_says") as GameEngine<BuddySaysState>;
    let s = engine.createInitialState(config);
    const first = [...s.sequence];
    expect(first.length).toBeGreaterThanOrEqual(2);
    function watch() {
      const seen: BuddyGesture[] = [];
      for (let frame = 0; frame < 300 && s.phase !== "copy"; frame++) {
        if (s.shown && s.shown !== seen.at(-1)) seen.push(s.shown);
        s = hold(engine, s, gesture(first[0]!), 0.05);
        expect(s.copyIndex).toBe(0);
      }
      expect(s.phase).toBe("copy");
      return seen;
    }
    expect(watch()).toEqual(first);
    s = hold(engine, s, gesture(first[0]!), 1);
    expect(s.copyIndex).toBe(0); // A pose already held during demonstration is not a new guess.
    function play(move: BuddyGesture) {
      s = hold(engine, s, neutral, 0.35);
      s = hold(engine, s, gesture(move), 0.4);
    }
    play(first[0] === "left" ? "right" : "left");
    expect(s.phase).not.toBe("copy");
    expect(s.reps).toBe(0);
    expect(watch()).toEqual(first);
    play(first[0]!);
    s = hold(engine, s, gesture(first[0]!), 1);
    expect(s.copyIndex).toBe(1);
    expect(s.shown).toBeNull();
    first.slice(1).forEach(play);
    expect(s.reps).toBe(1);
    expect(s.sequence.slice(0, -1)).toEqual(first);
    expect(s.sequence.length).toBe(first.length + 1);
    expect(watch()).toEqual(s.sequence);
  });
});

describe("Family Mural", () => {
  it("paints only the ordered roof dots, preserves them through the handoff and carries partial walls into results", () => {
    const engine = getGameEngine("kids_family_mural") as GameEngine<FamilyMuralState>;
    let s = engine.createInitialState(config);
    const paint = (x: number, y: number) => {
      s = hold(engine, s, { ...neutral, leftHand: null, rightHand: point(x, y) }, 0.15);
    };
    paint(0.5, 0.2);
    expect(s.pointsInStroke).toBe(0);
    paint(0.25, 0.48);
    paint(0.75, 0.48);
    expect(s.pointsInStroke).toBe(1);
    paint(0.375, 0.34); paint(0.5, 0.2); paint(0.625, 0.34); paint(0.75, 0.48); paint(0.5, 0.48); paint(0.25, 0.48);
    expect(s.reps).toBe(1);
    expect(s.prompt).toMatch(/pass|handoff|next artist/i);
    paint(0.3, 0.48);
    expect(s.pointsInStroke).toBe(0);
    s = hold(engine, s, null, 3);
    paint(0.3, 0.48); paint(0.3, 0.64);
    expect(engine.summarize(s, 10).mural).toEqual({ completedStrokes: 1, pointsInStroke: 2 });
  });
  it("moves a single brush hand in both axes with arrows, and follows a pointer even below the usual foot zone", () => {
    const keys = new KeyboardPoseController("brush");
    const initial = keys.detect(null, 0).rightHand!;
    keys.onKeyDown("ArrowLeft"); keys.onKeyUp("ArrowLeft");
    keys.onKeyDown("ArrowDown"); keys.onKeyUp("ArrowDown");
    const moved = keys.detect(null, 50).rightHand!;
    expect(moved.x).toBeLessThan(initial.x);
    expect(moved.y).toBeGreaterThan(initial.y);
    keys.setPointer(0.24, 0.77);
    expect(keys.detect(null, 100).rightHand).toMatchObject({ x: 0.24, y: 0.77 });
    keys.onKeyDown("ArrowRight"); keys.onKeyUp("ArrowRight");
    keys.onKeyDown("ArrowUp"); keys.onKeyUp("ArrowUp");
    const next = keys.detect(null, 150);
    expect(next.rightHand!.x).toBeGreaterThan(0.24);
    expect(next.rightHand!.y).toBeLessThan(0.77);
    expect(next.leftHand).toBeNull();
  });
  it("gives nonvisual direction cues that follow the brush instead of requiring a sighted helper", () => {
    const engine = getGameEngine("kids_family_mural") as GameEngine<FamilyMuralState>;
    const s = engine.createInitialState(config);
    const brush = new KeyboardPoseController("brush");
    brush.setPointer(0.4, 0.48);
    expect(hold(engine, s, brush.detect(null, 0), 0.1).prompt).toMatch(/brush left/i);
    brush.setPointer(0.25, 0.6);
    expect(hold(engine, s, brush.detect(null, 50), 0.1).prompt).toMatch(/brush up/i);
  });
});
