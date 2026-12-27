import type { GameEngine, GameId } from "../types";
import { adultLanternWalkEngine, type LanternWalkState } from "./adultLanternWalk";
import { kidsBuddySaysEngine, type BuddySaysState } from "./kidsBuddySays";
import { kidsFamilyMuralEngine, type FamilyMuralState } from "./kidsFamilyMural";
import { adultBoxingJabsEngine, type BoxingJabsState } from "./adultBoxingJabs";
import { adultButterflyPressEngine, type ButterflyPressState } from "./adultButterflyPress";
import { adultHighKneesEngine, type HighKneesState } from "./adultHighKnees";
import { adultOverheadTapEngine, type OverheadTapState } from "./adultOverheadTap";
import { adultPostureNeckAlignmentEngine, type PostureNeckAlignmentState } from "./adultPostureNeckAlignment";
import { adultPostureShoulderPressEngine, type PostureShoulderPressState } from "./adultPostureShoulderPress";
import { adultPostureSquatFormEngine, type PostureSquatFormState } from "./adultPostureSquatForm";
import { adultPostureStretchEngine, type PostureStretchState } from "./adultPostureStretch";
import { adultPostureTreeBalanceEngine, type PostureTreeBalanceState } from "./adultPostureTreeBalance";
import { adultPostureWallAngelEngine, type PostureWallAngelState } from "./adultPostureWallAngel";
import { adultSideStepEngine, type SideStepState } from "./adultSideStep";
import { adultSquatsEngine, type SquatsState } from "./adultSquats";
import { adultYogaBasicFlowEngine, type YogaBasicFlowState } from "./adultYogaBasicFlow";
import { adultYogaChairFlowEngine, type YogaChairFlowState } from "./adultYogaChairFlow";
import { adultYogaGoddessStarEngine, type YogaGoddessStarState } from "./adultYogaGoddessStar";
import { adultYogaSeatedCrescentEngine, type YogaSeatedCrescentState } from "./adultYogaSeatedCrescent";
import { adultYogaSeatedSunEngine, type YogaSeatedSunState } from "./adultYogaSeatedSun";
import { adultYogaWarriorTwoEngine, type YogaWarriorTwoState } from "./adultYogaWarriorTwo";
import { kidsBalloonBoopEngine, type BalloonBoopState } from "./kidsBalloonBoop";
import { kidsBubblePopEngine, type BubblePopState } from "./kidsBubblePop";
import { kidsBuddyJumpEngine, type BuddyJumpState } from "./kidsBuddyJump";
import { kidsCastleBuilderEngine, type CastleBuilderState } from "./kidsCastleBuilder";
import { kidsCrocSwimEngine, type CrocSwimState } from "./kidsCrocSwim";
import { kidsDodgeBallsEngine, type DodgeBallsState } from "./kidsDodgeBalls";
import { kidsStarCatcherEngine, type StarCatcherState } from "./kidsStarCatcher";
import { kidsYogaNaturePosesEngine, type KidsYogaNaturePosesState } from "./kidsYogaNaturePoses";
import { kidsYogaSeatedBuddiesEngine, type KidsYogaSeatedBuddiesState } from "./kidsYogaSeatedBuddies";
import type { PostureCoachFields } from "./postureMath";

/** Every game's state. The `kind` field tells them apart, and always equals the id of the engine that made it. */
export type AnyGameState =
  | LanternWalkState
  | BuddySaysState
  | FamilyMuralState
  | SquatsState
  | HighKneesState
  | OverheadTapState
  | SideStepState
  | BoxingJabsState
  | ButterflyPressState
  | PostureStretchState
  | PostureSquatFormState
  | PostureWallAngelState
  | PostureShoulderPressState
  | PostureNeckAlignmentState
  | PostureTreeBalanceState
  | YogaSeatedSunState
  | YogaSeatedCrescentState
  | YogaChairFlowState
  | YogaWarriorTwoState
  | YogaGoddessStarState
  | YogaBasicFlowState
  | DodgeBallsState
  | BuddyJumpState
  | BubblePopState
  | StarCatcherState
  | BalloonBoopState
  | KidsYogaSeatedBuddiesState
  | KidsYogaNaturePosesState
  | CastleBuilderState
  | CrocSwimState;

export type PostureCoachState =
  | PostureSquatFormState
  | PostureWallAngelState
  | PostureShoulderPressState
  | PostureNeckAlignmentState
  | PostureTreeBalanceState
  | YogaSeatedSunState
  | YogaSeatedCrescentState
  | YogaChairFlowState
  | YogaWarriorTwoState
  | YogaGoddessStarState
  | YogaBasicFlowState
  | KidsYogaSeatedBuddiesState
  | KidsYogaNaturePosesState;

export function isPostureCoachState(state: AnyGameState): state is PostureCoachState & PostureCoachFields {
  return (
    state.kind === "adult_posture_squat_form" ||
    state.kind === "adult_posture_wall_angel" ||
    state.kind === "adult_posture_shoulder_press" ||
    state.kind === "adult_posture_neck_alignment" ||
    state.kind === "adult_posture_tree_balance" ||
    state.kind === "adult_yoga_seated_sun" ||
    state.kind === "adult_yoga_seated_crescent" ||
    state.kind === "adult_yoga_chair_flow" ||
    state.kind === "adult_yoga_warrior_two" ||
    state.kind === "adult_yoga_goddess_star" ||
    state.kind === "adult_yoga_basic_flow" ||
    state.kind === "kids_yoga_seated_buddies" ||
    state.kind === "kids_yoga_nature_poses"
  );
}

/** A `Record` over every `GameId`, so adding a game id without adding its engine fails to compile. */
const ENGINES: Record<GameId, GameEngine<AnyGameState>> = {
  adult_lantern_walk: adultLanternWalkEngine,
  kids_buddy_says: kidsBuddySaysEngine,
  kids_family_mural: kidsFamilyMuralEngine,
  adult_squats: adultSquatsEngine,
  adult_high_knees: adultHighKneesEngine,
  adult_overhead_tap: adultOverheadTapEngine,
  adult_side_step: adultSideStepEngine,
  adult_boxing_jabs: adultBoxingJabsEngine,
  adult_butterfly_press: adultButterflyPressEngine,
  adult_posture_stretch: adultPostureStretchEngine,
  adult_posture_squat_form: adultPostureSquatFormEngine,
  adult_posture_wall_angel: adultPostureWallAngelEngine,
  adult_posture_shoulder_press: adultPostureShoulderPressEngine,
  adult_posture_neck_alignment: adultPostureNeckAlignmentEngine,
  adult_posture_tree_balance: adultPostureTreeBalanceEngine,
  adult_yoga_seated_sun: adultYogaSeatedSunEngine,
  adult_yoga_seated_crescent: adultYogaSeatedCrescentEngine,
  adult_yoga_chair_flow: adultYogaChairFlowEngine,
  adult_yoga_warrior_two: adultYogaWarriorTwoEngine,
  adult_yoga_goddess_star: adultYogaGoddessStarEngine,
  adult_yoga_basic_flow: adultYogaBasicFlowEngine,
  kids_dodge_balls: kidsDodgeBallsEngine,
  kids_buddy_jump: kidsBuddyJumpEngine,
  kids_bubble_pop: kidsBubblePopEngine,
  kids_star_catcher: kidsStarCatcherEngine,
  kids_balloon_boop: kidsBalloonBoopEngine,
  kids_yoga_seated_buddies: kidsYogaSeatedBuddiesEngine,
  kids_yoga_nature_poses: kidsYogaNaturePosesEngine,
  kids_castle_builder: kidsCastleBuilderEngine,
  kids_croc_swim: kidsCrocSwimEngine,
};

export function getGameEngine(id: GameId): GameEngine<AnyGameState> {
  const engine = ENGINES[id];
  if (!engine) throw new Error(`Unknown play game: ${String(id)}`);
  return engine;
}
