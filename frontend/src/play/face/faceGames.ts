import { clampDt, createRng } from "../engines/engineUtils";
import type { FaceGesture } from "./expressions";

type Choice = Exclude<FaceGesture, "rest">;
type SequenceId = "silent_sound_studio" | "mirror_mischief";
type PlaybackPhase = "demo" | "retry" | "replay";

export interface FaceNoteEvent {
  readonly type: "note";
  readonly note: Extract<FaceGesture, "oo" | "ee">;
}

interface RoundBase {
  readonly prompt: string;
  readonly turns: number;
  /** One-shot notes from this step only, not a history. */
  readonly events: readonly FaceNoteEvent[];
}

interface FireflyRound extends RoundBase {
  readonly id: "firefly_garden";
  readonly phase: "act" | "relax";
  readonly scene: { readonly lit: boolean; readonly released: number };
}

interface ElevatorRound extends RoundBase {
  readonly id: "eyebrow_elevator";
  readonly phase: "act" | "relax";
  readonly scene: { readonly floor: number; readonly doorsOpen: boolean; readonly passenger: string | null };
}

interface SequenceMismatch {
  readonly got: Choice;
  readonly expected: Choice;
}

interface SequenceRound extends RoundBase {
  readonly id: SequenceId;
  readonly phase: PlaybackPhase | "listen" | "compose";
  readonly scene: {
    readonly cue: { readonly gesture: Choice; readonly index: number } | null;
    readonly input: readonly Choice[];
    readonly creation: readonly Choice[];
    readonly lastMismatch: SequenceMismatch | null;
  };
  readonly target: readonly Choice[];
  readonly seed: number;
  readonly playheadSec: number;
}

export type FaceRound = FireflyRound | ElevatorRound | SequenceRound;
export type FaceGameId = FaceRound["id"];

export const FACE_GESTURES = {
  silent_sound_studio: ["oo", "ee"],
  firefly_garden: ["smile", "rest"],
  eyebrow_elevator: ["brows", "rest"],
  mirror_mischief: ["smile", "brows"],
} as const satisfies Record<FaceGameId, readonly FaceGesture[]>;

const SMILE = "Give a small smile to light a firefly.";
const LIFT = "Raise your brows to lift the elevator.";
const PASSENGERS = ["Fox", "Rabbit", "Robin", "Otter"] as const;
const CUE_LABEL = { oo: "Oo", ee: "Ee", smile: "Smile", brows: "Raise brows" } as const;
const LEAD_IN_SEC = 0.5;
const BEAT_SEC = 1;
const SHOW_SEC = 0.75;

function playbackPrompt(id: SequenceId, phase: PlaybackPhase, mismatch: SequenceMismatch | null = null) {
  const music = id === "silent_sound_studio";
  if (phase === "retry") {
    const base = music ? "watch the same tune again." : "watch the same two moves again.";
    return mismatch ? `That was ${CUE_LABEL[mismatch.got]} — ${base}` : `${base.charAt(0).toUpperCase()}${base.slice(1)}`;
  }
  if (phase === "replay") return music ? "Here's your tune." : "Your buddy echoes your moves.";
  return music ? "Watch the tune." : "Watch your buddy's moves.";
}

function inputPrompt(id: SequenceId, phase: "listen" | "compose", index: number, length: number) {
  if (id === "silent_sound_studio") {
    return phase === "listen"
      ? `Copy the tune: shape note ${index + 1} of ${length}.`
      : `Make your own tune: choose oo or ee for note ${index + 1} of ${length}.`;
  }
  return phase === "listen"
    ? `Copy your buddy: make move ${index + 1} of ${length}.`
    : `Your turn to lead: choose a smile or raised brows for move ${index + 1} of ${length}.`;
}

function newDemo(id: SequenceId, seed: number, turns: number, creation: readonly Choice[]): SequenceRound {
  const rng = createRng(seed);
  const choices = FACE_GESTURES[id];
  const target = Array.from({ length: id === "silent_sound_studio" ? 3 : 2 }, () => rng.pick<Choice>(choices));
  // Introduce both distinct shapes in each demonstration; authors can repeat any shape.
  if (target.every((gesture) => gesture === target[0])) {
    target[target.length - 1] = target[0] === choices[0] ? choices[1] : choices[0];
  }
  return {
    id, seed: rng.seed, phase: "demo", prompt: playbackPrompt(id, "demo"), turns, events: [],
    target, playheadSec: 0, scene: { cue: null, input: [], creation, lastMismatch: null },
  };
}

export function createFaceRound(id: FaceGameId, seed: number): FaceRound {
  switch (id) {
    case "firefly_garden":
      return { id, phase: "act", prompt: SMILE, turns: 0, events: [], scene: { lit: false, released: 0 } };
    case "eyebrow_elevator":
      return { id, phase: "act", prompt: LIFT, turns: 0, events: [], scene: { floor: 0, doorsOpen: false, passenger: null } };
    default:
      return newDemo(id, seed, 0, []);
  }
}

function stepFirefly(state: FireflyRound, gesture: FaceGesture | null): FireflyRound {
  if (state.phase === "act" && gesture === "smile") {
    return { ...state, phase: "relax", prompt: "Relax to release your firefly.", scene: { ...state.scene, lit: true } };
  }
  if (state.phase === "relax" && gesture === "rest") {
    const released = state.turns + 1;
    return { ...state, phase: "act", turns: released, prompt: SMILE, scene: { lit: false, released } };
  }
  return state;
}

function stepElevator(state: ElevatorRound, gesture: FaceGesture | null): ElevatorRound {
  if (state.phase === "act" && gesture === "brows") {
    return {
      ...state, phase: "relax", prompt: "Relax to open the doors.",
      scene: { floor: state.scene.floor + 1, doorsOpen: false, passenger: null },
    };
  }
  if (state.phase === "relax" && gesture === "rest") {
    const passenger = PASSENGERS[state.turns % PASSENGERS.length]!;
    return {
      ...state, phase: "act", turns: state.turns + 1, prompt: `${passenger} is here! ${LIFT}`,
      scene: { ...state.scene, doorsOpen: true, passenger },
    };
  }
  return state;
}

function isNote(gesture: Choice): gesture is FaceNoteEvent["note"] {
  return gesture === "oo" || gesture === "ee";
}

function advancePlayback(state: SequenceRound, phase: PlaybackPhase, dt: number): SequenceRound {
  const phrase = phase === "replay" ? state.scene.creation : state.target;
  const time = state.playheadSec + clampDt(dt);
  const index = Math.floor((time - LEAD_IN_SEC) / BEAT_SEC);
  if (index >= phrase.length) {
    if (phase === "replay") return newDemo(state.id, state.seed, state.turns, state.scene.creation);
    return {
      ...state, phase: "listen", prompt: inputPrompt(state.id, "listen", 0, phrase.length),
      playheadSec: 0, events: [], scene: { ...state.scene, cue: null, lastMismatch: null },
    };
  }
  const gesture = phrase[index];
  const onset = LEAD_IN_SEC + index * BEAT_SEC;
  const cue = gesture && time < onset + SHOW_SEC ? { gesture, index } : null;
  const events: FaceNoteEvent[] = gesture && state.playheadSec < onset && isNote(gesture) ? [{ type: "note", note: gesture }] : [];
  const intro = playbackPrompt(state.id, phase, state.scene.lastMismatch);
  const prompt = cue ? `${intro} ${cue.index + 1}: ${CUE_LABEL[cue.gesture]}.` : intro;
  return { ...state, playheadSec: time, events, prompt, scene: { ...state.scene, cue } };
}

function acceptInput(state: SequenceRound, phase: "listen" | "compose", gesture: FaceGesture | null): SequenceRound {
  if (!gesture || gesture === "rest" || !FACE_GESTURES[state.id].some((choice) => choice === gesture)) {
    return state.events.length ? { ...state, events: [] } : state;
  }
  const events: FaceNoteEvent[] = isNote(gesture) ? [{ type: "note", note: gesture }] : [];
  const scene = state.scene;
  if (phase === "listen" && gesture !== state.target[scene.input.length]) {
    const expected = state.target[scene.input.length]!;
    const lastMismatch: SequenceMismatch = { got: gesture, expected };
    return {
      ...state, phase: "retry", prompt: playbackPrompt(state.id, "retry", lastMismatch), playheadSec: 0,
      events, scene: { ...scene, input: [], lastMismatch },
    };
  }
  const input = [...scene.input, gesture];
  const length = state.target.length;
  if (input.length < length) {
    return { ...state, prompt: inputPrompt(state.id, phase, input.length, length), events, scene: { ...scene, input } };
  }
  if (phase === "listen") {
    return {
      ...state, phase: "compose", prompt: inputPrompt(state.id, "compose", 0, length),
      turns: state.turns + 1, events, scene: { ...scene, input: [] },
    };
  }
  return {
    ...state, phase: "replay", prompt: playbackPrompt(state.id, "replay"), playheadSec: 0,
    turns: state.turns + 1, events, scene: { ...scene, input: [], creation: input },
  };
}

/** `gesture` is an action edge (or null), not a sampled pose. Step only during active play. */
export function stepFaceRound(state: FaceRound, dtSec: number, gesture: FaceGesture | null): FaceRound {
  if (state.id === "firefly_garden") return stepFirefly(state, gesture);
  if (state.id === "eyebrow_elevator") return stepElevator(state, gesture);
  if (state.phase === "demo" || state.phase === "retry" || state.phase === "replay") {
    return advancePlayback(state, state.phase, dtSec);
  }
  return acceptInput(state, state.phase, gesture);
}
