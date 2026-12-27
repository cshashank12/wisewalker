import type { BaseGameState, GameEngine, MuralProgress } from "../types";
import { buildSummary, clampDt, usablePoint } from "./engineUtils";

type Dot = readonly [number, number];
interface Stroke { name: string; color: string; dots: readonly Dot[] }
export const MURAL_STROKES: readonly Stroke[] = [
  { name: "roof", color: "#b64736", dots: [[0.25, 0.48], [0.375, 0.34], [0.5, 0.2], [0.625, 0.34], [0.75, 0.48], [0.5, 0.48], [0.25, 0.48]] },
  { name: "walls", color: "#236e72", dots: [[0.3, 0.48], [0.3, 0.64], [0.3, 0.77], [0.5, 0.77], [0.7, 0.77], [0.7, 0.64], [0.7, 0.48]] },
  { name: "door", color: "#8e57a5", dots: [[0.43, 0.77], [0.43, 0.62], [0.57, 0.62], [0.57, 0.77]] },
];

export interface FamilyMuralState extends BaseGameState<"kids_family_mural"> {
  pointsInStroke: number;
  handoffSec: number;
}

/** Reconstruct only the authored picture; no hand positions or player identities are retained. */
export function paintedDots(progress: MuralProgress, index: number): readonly Dot[] {
  const dots = MURAL_STROKES[index]!.dots;
  return index < progress.completedStrokes ? dots : index === progress.completedStrokes ? dots.slice(0, progress.pointsInStroke) : [];
}
const cue = (stroke: number, dot: number) =>
  `Turn ${stroke + 1} · ${MURAL_STROKES[stroke]!.name}: touch dot ${dot + 1} of ${MURAL_STROKES[stroke]!.dots.length}.`;

export const kidsFamilyMuralEngine: GameEngine<FamilyMuralState> = {
  id: "kids_family_mural",
  createInitialState: () => ({
    kind: "kids_family_mural", ended: false, score: 0, reps: 0, combo: 0, maxCombo: 0, particles: [],
    pointsInStroke: 0, handoffSec: 0, prompt: cue(0, 0),
  }),
  step(state, { pose, dtSec }) {
    if (state.ended) return { state, events: [] };
    if (state.handoffSec > 0) {
      const handoffSec = Math.max(0, state.handoffSec - clampDt(dtSec));
      return { state: { ...state, handoffSec, prompt: handoffSec ? state.prompt : cue(state.reps, 0) }, events: [] };
    }
    const stroke = MURAL_STROKES[state.reps]!;
    const [x, y] = stroke.dots[state.pointsInStroke]!;
    const hit = [pose?.leftHand, pose?.rightHand].some(hand => {
      const p = usablePoint(hand);
      return p !== null && Math.hypot(p.x - x, p.y - y) <= 0.045;
    });
    if (!hit) {
      const brush = pose?.source === "practice" ? usablePoint(pose.rightHand) : null;
      if (!brush) return { state, events: [] };
      const dx = x - brush.x, dy = y - brush.y;
      const direction = Math.abs(dx) >= Math.abs(dy) ? (dx < 0 ? "left" : "right") : (dy < 0 ? "up" : "down");
      const prompt = `${cue(state.reps, state.pointsInStroke)} Brush ${direction}.`;
      return { state: prompt === state.prompt ? state : { ...state, prompt }, events: [] };
    }
    const pointsInStroke = state.pointsInStroke + 1;
    if (pointsInStroke < stroke.dots.length) {
      return { state: { ...state, pointsInStroke, prompt: cue(state.reps, pointsInStroke) }, events: ["pop"] };
    }
    const reps = state.reps + 1, ended = reps === MURAL_STROKES.length;
    return { state: { ...state, reps, ended, pointsInStroke: 0, handoffSec: ended ? 0 : 2.4,
      prompt: ended ? "Our cottage is complete!" : `${stroke.name} painted! Pass the brush to the next artist, one person at a time.` }, events: ["star"] };
  },
  summarize(state, elapsedSec) {
    const summary = buildSummary({ state, elapsedSec, gameId: state.kind, twoStarsAt: 2, threeStarsAt: 3,
      unit: { singular: "stroke", plural: "strokes" }, emptyDetail: "" });
    return { ...summary, mural: { completedStrokes: state.reps, pointsInStroke: state.pointsInStroke },
      headline: state.ended ? "Our cottage is complete!" : "Our cottage so far",
      detail: state.ended ? "A roof, walls and a welcome at the door. You painted this together."
        : "Here is every mark your artists made. Each turn adds to the same picture." };
  },
};
