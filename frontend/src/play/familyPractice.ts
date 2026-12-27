import type { GameId } from "./types";
import type { PracticePoseMode } from "./pose/keyboardPose";

interface PracticeGuide {
  poseMode?: PracticePoseMode;
  help: string;
  actions: readonly (readonly [label: string, ...keys: string[]])[];
}
export const FAMILY_PRACTICE: Partial<Record<GameId, PracticeGuide>> = {
  adult_lantern_walk: {
    poseMode: "march",
    help: "Tap 1 and 2 (or J and K) in turn, or use the step buttons. Start with a few easy beats. No need to hurry.",
    actions: [["Left step", "1"], ["Right step", "2"]],
  },
  kids_buddy_says: {
    poseMode: "hand-keys",
    help: "Watch first. When it’s your turn, tap Q for left, E for right, or both together. Let your hands lower between moves, or tap the hand buttons.",
    actions: [["Left hand", "q"], ["Right hand", "e"], ["Both hands", "q", "e"]],
  },
  kids_family_mural: {
    poseMode: "brush",
    help: "Move your brush with the arrow keys or direction buttons, or touch or point at the numbered dots. Follow them in order, then pass the brush.",
    actions: [["Brush left", "ArrowLeft"], ["Brush up", "ArrowUp"], ["Brush down", "ArrowDown"], ["Brush right", "ArrowRight"]],
  },
};
