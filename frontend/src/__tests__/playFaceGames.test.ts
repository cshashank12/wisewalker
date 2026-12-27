import { describe, expect, it } from "vitest";

import type { FaceGesture } from "../play/face/expressions";
import { createFaceRound, stepFaceRound, type FaceRound } from "../play/face/faceGames";

const studio = "silent_sound_studio";
const mirror = "mirror_mischief";
type Choice = Exclude<FaceGesture, "rest">;

function enter(state: FaceRound, ...gestures: Array<FaceGesture | null>) {
  return gestures.reduce<FaceRound>((round, gesture) => stepFaceRound(round, 0, gesture), state);
}

// Play as a person would: read the visible cues rather than the engine's answer key.
function watch(start: FaceRound, interruption: FaceGesture | null = null) {
  expect(["demo", "retry", "replay"]).toContain(start.phase);
  const cues: Choice[] = [];
  const notes: string[] = [];
  let state = start;
  let previous: Choice | null = null;
  for (let frame = 0; frame < 128 && state.phase === start.phase; frame++) {
    state = stepFaceRound(state, 1 / 16, interruption);
    if (state.id !== studio && state.id !== mirror) throw Error("Not a sequence game");
    const cue = state.scene.cue?.gesture ?? null;
    if (cue !== null && cue !== previous) cues.push(cue);
    previous = cue;
    notes.push(...state.events.map((event) => event.note));
  }
  expect(state.phase).not.toBe(start.phase);
  return { state, cues, notes };
}

describe("Firefly Garden", () => {
  it("lights one firefly on a smile, but releases it only on an explicit rest", () => {
    const start = createFaceRound("firefly_garden", 1);
    let garden = enter(start, "rest", "brows", "rest", "smile", "smile", null);
    garden = stepFaceRound(garden, 15, null); // Missing input, not a release.
    expect(garden).toMatchObject({ turns: 0, scene: { lit: true, released: 0 } });
    garden = enter(garden, "rest", "rest", null);
    expect(garden).toMatchObject({ turns: 1, scene: { lit: false, released: 1 } });
    expect(enter(garden, "smile", "rest")).toMatchObject({ turns: 2, scene: { released: 2 } });
    expect(start).toMatchObject({ turns: 0, scene: { lit: false, released: 0 } });
  });
});

describe("Eyebrow Elevator", () => {
  it("lifts one floor on brows, opening the doors and revealing one passenger on rest", () => {
    const start = createFaceRound("eyebrow_elevator", 1);
    const lifted = enter(start, "smile", "rest", "brows", null, "brows");
    expect(lifted).toMatchObject({ turns: 0, scene: { floor: 1, doorsOpen: false, passenger: null } });
    const opened = enter(lifted, "rest", "rest");
    expect(opened).toMatchObject({ turns: 1, scene: { floor: 1, doorsOpen: true, passenger: expect.any(String) } });
    expect(enter(opened, "brows")).toMatchObject({ turns: 1, scene: { floor: 2, doorsOpen: false, passenger: null } });
    expect(enter(opened, "brows", "rest")).toMatchObject({ turns: 2, scene: { floor: 2, doorsOpen: true } });
  });
});

describe("Silent Sound Studio", () => {
  it("demonstrates a seeded visual melody with matching note events before listening", () => {
    const melodies = new Set<string>();
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const start = createFaceRound(studio, seed);
      const demo = watch(start, "oo");
      expect(demo.cues).toHaveLength(3);
      expect(new Set(demo.cues)).toEqual(new Set(["oo", "ee"]));
      expect(demo.notes).toEqual(demo.cues);
      expect(demo.state).toMatchObject({ phase: "listen", turns: 0, scene: { input: [], cue: null } });
      expect(watch(createFaceRound(studio, seed))).toEqual(demo);
      melodies.add(demo.cues.join(" "));
    }
    expect(melodies.size).toBeGreaterThan(1);
  });

  it("does not skip the visual demonstration or emit a burst of notes after a suspended frame", () => {
    const start = createFaceRound(studio, 7);
    const resumed = stepFaceRound(start, 30, null);
    expect(resumed).toMatchObject({ phase: "demo", events: [] });
    expect(watch(resumed).cues).toEqual(watch(start).cues);
  });

  it("re-demonstrates the same melody after a wrong note, then accepts the full copy", () => {
    const { state, cues } = watch(createFaceRound(studio, 12));
    const first = cues[0]!;
    const partial = enter(state, first, null, "rest", "brows");
    expect(partial).toMatchObject({ phase: "listen", turns: 0, scene: { input: [first] } });
    const retry = enter(partial, cues[1] === "oo" ? "ee" : "oo");
    expect(retry).toMatchObject({ phase: "retry", turns: 0, scene: { input: [] } });
    const again = watch(retry);
    expect(again.cues).toEqual(cues);
    expect(enter(again.state, ...cues)).toMatchObject({ phase: "compose", turns: 1, scene: { input: [] } });
  });

  it("plays the player's own notes, then visibly and audibly replays them in order", () => {
    const { state, cues } = watch(createFaceRound(studio, 20));
    const compose = enter(state, ...cues);
    // Choose a phrase that differs from the demo and would change if replayed backwards.
    const phrase = cues[0] === "oo" ? (["ee", "ee", "oo"] as const) : (["oo", "oo", "ee"] as const);
    const partial = enter(compose, phrase[0], "rest", "smile", phrase[1]);
    expect(partial).toMatchObject({ phase: "compose", scene: { input: phrase.slice(0, 2) }, events: [{ note: phrase[1] }] });
    expect(enter(partial, null).events).toEqual([]);
    const replay = enter(partial, phrase[2]);
    expect(replay).toMatchObject({ phase: "replay", turns: 2, scene: { creation: phrase } });
    const echoed = watch(replay, "oo");
    expect(echoed.cues).toEqual(phrase);
    expect(echoed.notes).toEqual(phrase);
    expect(echoed.state).toMatchObject({ phase: "demo", turns: 2, scene: { creation: phrase } });
    const next = watch(echoed.state);
    const retry = enter(next.state, next.cues[0] === "oo" ? "ee" : "oo");
    expect(retry).toMatchObject({ phase: "retry", turns: 2, scene: { creation: phrase } });
  });
});

describe("Mirror Mischief", () => {
  it("repeats the buddy's two moves on a mismatch and waits for a correct ordered copy", () => {
    const { state, cues, notes } = watch(createFaceRound(mirror, 19), "smile");
    expect(cues).toHaveLength(2);
    expect(new Set(cues)).toEqual(new Set(["smile", "brows"]));
    expect(notes).toEqual([]);
    const retry = enter(state, cues[1]!);
    expect(retry).toMatchObject({ phase: "retry", turns: 0 });
    const again = watch(retry);
    expect(again.cues).toEqual(cues);
    expect(enter(again.state, cues[0]!, "rest", "oo", null, cues[1]!)).toMatchObject({ phase: "compose", turns: 1 });
  });

  it("swaps roles and echoes the player's sequence, ignoring gestures during its own turn", () => {
    const { state, cues } = watch(createFaceRound(mirror, 3));
    const authored = [...cues].reverse();
    const partial = enter(state, ...cues, authored[0]!, "ee", null);
    expect(partial).toMatchObject({ phase: "compose", scene: { input: [authored[0]] } });
    const echoed = watch(enter(partial, authored[1]!), "smile");
    expect(echoed.cues).toEqual(authored);
    expect(echoed.state).toMatchObject({ phase: "demo", turns: 2, scene: { creation: authored } });
    expect(watch(echoed.state).state).toMatchObject({ phase: "listen", turns: 2, scene: { input: [] } });
  });

  it("records lastMismatch with clear feedback on retry and clears it when listening resumes", () => {
    const { state, cues } = watch(createFaceRound(mirror, 19));
    const expected = cues[0]!;
    const got = expected === "smile" ? "brows" : "smile";
    const retry = enter(state, got);
    expect(retry).toMatchObject({
      phase: "retry",
      scene: { lastMismatch: { got, expected } },
    });
    const gotLabel = got === "smile" ? "Smile" : "Raise brows";
    expect(retry.prompt).toContain(`That was ${gotLabel}`);
    expect(retry.prompt.toLowerCase()).toContain("watch the same two moves again");

    const resumed = watch(retry);
    expect(resumed.state).toMatchObject({
      phase: "listen",
      scene: { lastMismatch: null },
    });
  });
});
