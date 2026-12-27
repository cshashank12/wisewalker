import type { BaseGameState, BodyPose, GameEngine } from "../types";
import { buildSummary, clampDt, createRng, DEFAULT_SEED, usablePoint } from "./engineUtils";

export type BuddyGesture = "left" | "right" | "both";
const MOVES: readonly BuddyGesture[] = ["left", "right", "both"];
export const GESTURE_LABEL = { left: "Left hand", right: "Right hand", both: "Both hands" } as const;
const SHOW_SEC = 1.05, REST_SEC = 0.32;

export interface BuddySaysState extends BaseGameState<"kids_buddy_says"> {
  phase: "show" | "copy" | "retry";
  sequence: readonly BuddyGesture[];
  shown: BuddyGesture | null;
  showTime: number;
  copyIndex: number;
  armed: boolean;
  candidate: BuddyGesture | "rest" | null;
  stableSec: number;
  rngSeed: number;
}

function hands(pose: BodyPose | null): BuddySaysState["candidate"] {
  const l = usablePoint(pose?.leftHand), r = usablePoint(pose?.rightHand);
  const ls = usablePoint(pose?.leftShoulder), rs = usablePoint(pose?.rightShoulder);
  if (!l || !r || !ls || !rs) return null;
  const left = l.y < ls.y - 0.035, right = r.y < rs.y - 0.035;
  return left && right ? "both" : left ? "left" : right ? "right" : "rest";
}

function demonstrate(s: BuddySaysState): BuddySaysState {
  const first = s.sequence[0]!;
  return { ...s, phase: "show", shown: first, showTime: 0, copyIndex: 0, armed: false,
    candidate: null, stableSec: 0, prompt: `Watch 1 of ${s.sequence.length}: ${GESTURE_LABEL[first]}.` };
}
const copyPrompt = (index: number, length: number) => `Your turn: move ${index + 1} of ${length}. Lower your hands between moves.`;

export const kidsBuddySaysEngine: GameEngine<BuddySaysState> = {
  id: "kids_buddy_says",
  createInitialState({ seed }) {
    const rng = createRng(seed ?? DEFAULT_SEED);
    const first = rng.pick(MOVES);
    const sequence = [first, rng.pick(MOVES.filter(move => move !== first))];
    return demonstrate({ kind: "kids_buddy_says", ended: false, score: 0, reps: 0, combo: 0, maxCombo: 0, particles: [],
      sequence, phase: "show", shown: null, showTime: 0, copyIndex: 0, armed: false, candidate: null, stableSec: 0, prompt: "", rngSeed: rng.seed });
  },
  step(s, input) {
    const dt = clampDt(input.dtSec);
    if (s.phase === "retry") {
      const next = { ...s, showTime: s.showTime + dt };
      return { state: next.showTime >= 1 ? demonstrate(next) : next, events: [] };
    }
    if (s.phase === "show") {
      const showTime = s.showTime + dt, slot = SHOW_SEC + REST_SEC;
      const index = Math.floor(showTime / slot);
      if (index >= s.sequence.length) {
        return { state: { ...s, phase: "copy", shown: null, prompt: copyPrompt(0, s.sequence.length) }, events: [] };
      }
      const shown = showTime % slot < SHOW_SEC ? s.sequence[index]! : null;
      const prompt = shown ? `Watch ${index + 1} of ${s.sequence.length}: ${GESTURE_LABEL[shown]}.` : "Watch: hands down.";
      return { state: { ...s, showTime, shown, prompt }, events: [] };
    }
    const candidate = hands(input.pose);
    const stableSec = candidate === s.candidate ? s.stableSec + dt : dt;
    const next = { ...s, candidate, stableSec };
    if (candidate === null) return { state: { ...next, armed: false }, events: [] };
    if (stableSec < 0.12) return { state: next, events: [] };
    if (candidate === "rest") return { state: { ...next, armed: true }, events: [] };
    if (!s.armed) return { state: next, events: [] };
    next.armed = false;
    if (candidate !== s.sequence[s.copyIndex]) {
      return { state: { ...next, phase: "retry", copyIndex: 0, showTime: 0, prompt: "Let’s watch that same sequence again." }, events: [] };
    }
    if (++next.copyIndex < s.sequence.length) {
      next.prompt = copyPrompt(next.copyIndex, s.sequence.length);
      return { state: next, events: ["pop"] };
    }
    const rng = createRng(s.rngSeed);
    const sequence = [...s.sequence, rng.pick(MOVES.filter(move => move !== candidate))];
    return { state: demonstrate({ ...next, sequence, rngSeed: rng.seed, reps: s.reps + 1,
      score: s.score + s.sequence.length * 10, combo: s.sequence.length, maxCombo: s.sequence.length }), events: ["star"] };
  },
  summarize(state, elapsedSec) {
    const summary = buildSummary({ state, elapsedSec, gameId: state.kind, twoStarsAt: 2, threeStarsAt: 4,
      unit: { singular: "sequence copied", plural: "sequences copied" }, emptyDetail: "Watch the hands, then copy from memory. You can always try again!" });
    return state.reps ? { ...summary, detail: `Your longest remembered sequence had ${state.maxCombo} moves.` } : summary;
  },
};
