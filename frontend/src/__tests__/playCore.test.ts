import { beforeEach, describe, expect, it } from "vitest";

import { CARTOON_BUDDIES, PLAY_GAMES, getCartoonBuddy, getPlayGame } from "../play/catalog";
import { CalibrationSampler, evaluateFraming } from "../play/engines/calibration";
import { PoseSmoother } from "../play/pose/poseSmoothing";
import { KIDS_SCORES_STORAGE_KEY, readKidsScores, recordKidsGameResult } from "../play/storage/kidsScores";
import {
  DEFAULT_CALIBRATION,
  LANDMARK_KEYS,
  type BodyPose,
  type GameId,
  type Landmark2D,
  type LandmarkKey,
  type RawPoseLandmarks,
} from "../play/types";

function lm(x: number, y: number, visibility = 0.9): Landmark2D {
  return { x, y, visibility };
}

/** A front-facing standing body in raw (un-mirrored) camera space. `left*` is the subject's own left, which sits at larger x. */
function standingRaw(overrides: RawPoseLandmarks = {}): RawPoseLandmarks {
  return {
    nose: lm(0.5, 0.15),
    leftShoulder: lm(0.6, 0.3),
    rightShoulder: lm(0.4, 0.3),
    leftElbow: lm(0.65, 0.42),
    rightElbow: lm(0.35, 0.42),
    leftWrist: lm(0.68, 0.54),
    rightWrist: lm(0.32, 0.54),
    leftHip: lm(0.56, 0.56),
    rightHip: lm(0.44, 0.56),
    leftKnee: lm(0.57, 0.72),
    rightKnee: lm(0.43, 0.72),
    leftAnkle: lm(0.57, 0.88),
    rightAnkle: lm(0.43, 0.88),
    ...overrides,
  };
}

function standingPose(raw: RawPoseLandmarks = {}, timestampMs = 0): BodyPose {
  return new PoseSmoother().update(standingRaw(raw), timestampMs, "mediapipe");
}

describe("play catalog", () => {
  const adultIds: GameId[] = [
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
  ];
  const kidsIds: GameId[] = [
    "kids_balloon_boop",
    "kids_dodge_balls",
    "kids_buddy_jump",
    "kids_buddy_says",
    "kids_family_mural",
    "kids_bubble_pop",
    "kids_star_catcher",
    "kids_yoga_seated_buddies",
    "kids_yoga_nature_poses",
    "kids_castle_builder",
    "kids_croc_swim",
  ];

  it("lists all movement games in audience order with unique IDs", () => {
    expect(PLAY_GAMES.filter((game) => game.mode === "adult").map((game) => game.id)).toEqual(adultIds);
    expect(PLAY_GAMES.filter((game) => game.mode === "kids").map((game) => game.id)).toEqual(kidsIds);
    expect(new Set(PLAY_GAMES.map((game) => game.id)).size).toBe(PLAY_GAMES.length);
  });

  it("maps every game onto a valid WalkWise log without adding new backend catalog entries", () => {
    expect(
      PLAY_GAMES.map((game) => [game.id, game.exercise_slug, game.category, game.approxMet, game.defaultDurationSec]),
    ).toEqual([
      ["adult_squats", "air_squats", "micro_burst", 5.0, 120],
      ["adult_high_knees", "standing_march", "micro_burst", 3.8, 120],
      ["adult_lantern_walk", "standing_march", "micro_burst", 3.8, 120],
      ["adult_overhead_tap", "custom", "micro_burst", 4.5, 120],
      ["adult_side_step", "standing_march", "micro_burst", 3.8, 120],
      ["adult_boxing_jabs", "custom", "micro_burst", 4.5, 120],
      ["adult_butterfly_press", "desk_mobility", "mobility", 2.3, 120],
      ["adult_posture_stretch", "desk_mobility", "mobility", 2.3, 120],
      ["adult_posture_squat_form", "air_squats", "micro_burst", 5.0, 120],
      ["adult_posture_wall_angel", "desk_mobility", "mobility", 2.3, 120],
      ["adult_posture_shoulder_press", "custom", "micro_burst", 4.5, 120],
      ["adult_posture_neck_alignment", "desk_mobility", "mobility", 2.3, 120],
      ["adult_posture_tree_balance", "desk_mobility", "mobility", 2.3, 120],
      ["adult_yoga_seated_sun", "desk_mobility", "mobility", 2.3, 120],
      ["adult_yoga_seated_crescent", "desk_mobility", "mobility", 2.3, 120],
      ["adult_yoga_chair_flow", "desk_mobility", "mobility", 2.3, 120],
      ["adult_yoga_warrior_two", "desk_mobility", "mobility", 2.3, 120],
      ["adult_yoga_goddess_star", "desk_mobility", "mobility", 2.3, 120],
      ["adult_yoga_basic_flow", "desk_mobility", "mobility", 2.3, 120],
      ["kids_balloon_boop", "custom", "micro_burst", 4.5, 90],
      ["kids_dodge_balls", "custom", "micro_burst", 4.5, 90],
      ["kids_buddy_jump", "custom", "micro_burst", 4.5, 90],
      ["kids_buddy_says", "custom", "mobility", 2.3, 90],
      ["kids_family_mural", "custom", "mobility", 2.3, 90],
      ["kids_bubble_pop", "custom", "micro_burst", 4.5, 90],
      ["kids_star_catcher", "custom", "micro_burst", 4.5, 90],
      ["kids_yoga_seated_buddies", "custom", "mobility", 2.3, 90],
      ["kids_yoga_nature_poses", "custom", "mobility", 2.3, 90],
      ["kids_castle_builder", "custom", "micro_burst", 4.5, 90],
      ["kids_croc_swim", "custom", "micro_burst", 4.5, 90],
    ]);
    expect(getPlayGame("adult_overhead_tap").exercise_name).toBe("Overhead Reach & Tap");
    expect(getPlayGame("kids_dodge_balls").exercise_name).toBe("Family Dodge Ball Play");
    expect(getPlayGame("kids_buddy_jump").exercise_name).toBe("Family Buddy Jump Play");
    expect(getPlayGame("kids_bubble_pop").exercise_name).toBe("Family Bubble Pop Play");
    for (const game of PLAY_GAMES) {
      expect(game.durationChoicesSec).toEqual([60, 120, 180]);
      expect(game.exercise_name.length).toBeGreaterThan(0);
      expect(game.title.length).toBeGreaterThan(0);
      expect(game.tagline.length).toBeGreaterThan(0);
      expect(game.bodyLabel.length).toBeGreaterThan(0);
      expect(game.accentColor).toMatch(/^#[0-9a-fA-F]{6}$/);
      expect(game.requiredZones.length).toBeGreaterThan(0);
    }
  });

  it("scopes the required body zones to what each game reads", () => {
    expect(getPlayGame("adult_squats").requiredZones).toEqual(["hips", "knees"]);
    expect(getPlayGame("adult_overhead_tap").requiredZones).toEqual(["hands", "torso"]);
    expect(getPlayGame("kids_bubble_pop").requiredZones).toEqual(["hands", "feet"]);
  });

  it("ships exactly three original cartoon buddies and no borrowed character names", () => {
    expect(CARTOON_BUDDIES.map((buddy) => [buddy.id, buddy.name, buddy.species])).toEqual([
      ["sparky", "Sparky", "Bouncy Fox"],
      ["puddles", "Puddles", "Cheerful Piggy"],
      ["pip", "Pip", "Happy Dino"],
    ]);
    expect(getCartoonBuddy("pip").species).toBe("Happy Dino");

    const everything = JSON.stringify({ PLAY_GAMES, CARTOON_BUDDIES }).toLowerCase();
    for (const borrowed of ["pikachu", "pokemon", "mario", "sonic", "peppa", "bluey", "mickey", "disney", "nintendo", "snoopy", "hello kitty", "barney"]) {
      expect(everything).not.toContain(borrowed);
    }
  });
});

describe("PoseSmoother", () => {
  it("mirrors x horizontally and keeps y", () => {
    const pose = new PoseSmoother().update({ nose: lm(0.2, 0.3) }, 100, "mediapipe");
    expect(pose.nose?.x).toBeCloseTo(0.8, 10);
    expect(pose.nose?.y).toBeCloseTo(0.3, 10);
    expect(pose.timestampMs).toBe(100);
    expect(pose.source).toBe("mediapipe");
  });

  it("leaves x untouched when mirroring is switched off", () => {
    const pose = new PoseSmoother().update({ nose: lm(0.2, 0.3) }, 0, "practice", false);
    expect(pose.nose?.x).toBeCloseTo(0.2, 10);
  });

  it("keeps left/right in mirror space: the user's left side stays on the left of the mirrored screen", () => {
    const pose = standingPose();
    expect(pose.leftWrist?.x).toBeCloseTo(1 - 0.68, 10);
    expect(pose.rightWrist?.x).toBeCloseTo(1 - 0.32, 10);
    expect(pose.leftHand!.x).toBeLessThan(pose.rightHand!.x);
    expect(pose.leftFoot!.x).toBeLessThan(pose.rightFoot!.x);
  });

  it("drops landmarks below the visibility threshold and keeps ones at it", () => {
    const pose = new PoseSmoother().update(
      { nose: lm(0.5, 0.2, 0.3), leftWrist: lm(0.5, 0.5, 0.449), rightWrist: lm(0.5, 0.5, 0.45) },
      0,
      "mediapipe",
    );
    expect(pose.nose).toBeNull();
    expect(pose.head).toBeNull();
    expect(pose.leftWrist).toBeNull();
    expect(pose.leftHand).toBeNull();
    expect(pose.rightWrist).not.toBeNull();
    expect(pose.leftKnee).toBeNull();
  });

  it("treats missing, null and non-finite landmarks as not seen", () => {
    const pose = new PoseSmoother().update({ nose: null, leftWrist: lm(Number.NaN, 0.5) }, 0, "mediapipe");
    expect(pose.nose).toBeNull();
    expect(pose.leftWrist).toBeNull();
    expect(pose.rightWrist).toBeNull();
  });

  it("converges toward the target with alpha 0.45", () => {
    const smoother = new PoseSmoother();
    // Mirrored x: 0.2 -> 0.8 first, then a step to raw 0.6 -> 0.4.
    const first = smoother.update({ nose: lm(0.2, 0.5) }, 0, "mediapipe");
    expect(first.nose?.x).toBeCloseTo(0.8, 10);
    const second = smoother.update({ nose: lm(0.6, 0.5) }, 33, "mediapipe");
    expect(second.nose?.x).toBeCloseTo(0.8 + 0.45 * (0.4 - 0.8), 10);
    const third = smoother.update({ nose: lm(0.6, 0.5) }, 66, "mediapipe");
    expect(third.nose?.x).toBeCloseTo(0.62 + 0.45 * (0.4 - 0.62), 10);
    expect(Math.abs(third.nose!.x - 0.4)).toBeLessThan(Math.abs(second.nose!.x - 0.4));
  });

  it("restarts from the raw point after a landmark was lost, and on reset", () => {
    const smoother = new PoseSmoother();
    smoother.update({ nose: lm(0.2, 0.5) }, 0, "mediapipe");
    smoother.update({ nose: lm(0.2, 0.5, 0.1) }, 33, "mediapipe");
    const back = smoother.update({ nose: lm(0.6, 0.5) }, 66, "mediapipe");
    expect(back.nose?.x).toBeCloseTo(0.4, 10);

    smoother.reset();
    const afterReset = smoother.update({ nose: lm(0.9, 0.5) }, 99, "mediapipe");
    expect(afterReset.nose?.x).toBeCloseTo(0.1, 10);
  });

  it("derives head, hands, feet and the hip/shoulder centers", () => {
    const pose = standingPose();
    expect(pose.head).toEqual(pose.nose);
    expect(pose.leftHand).toEqual(pose.leftWrist);
    expect(pose.rightHand).toEqual(pose.rightWrist);
    expect(pose.leftFoot).toEqual(pose.leftAnkle);
    expect(pose.rightFoot).toEqual(pose.rightAnkle);
    expect(pose.hipCenter?.x).toBeCloseTo(0.5, 10);
    expect(pose.hipCenter?.y).toBeCloseTo(0.56, 10);
    expect(pose.shoulderCenter?.x).toBeCloseTo(0.5, 10);
    expect(pose.shoulderCenter?.y).toBeCloseTo(0.3, 10);
  });

  it("falls back to the visible side for the centers, and to null when neither side is seen", () => {
    const oneSide = standingPose({ rightHip: lm(0.44, 0.56, 0.1), leftShoulder: null });
    expect(oneSide.hipCenter?.x).toBeCloseTo(1 - 0.56, 10);
    expect(oneSide.hipCenter?.y).toBeCloseTo(0.56, 10);
    expect(oneSide.shoulderCenter?.x).toBeCloseTo(1 - 0.4, 10);

    const none = standingPose({ leftHip: null, rightHip: null });
    expect(none.hipCenter).toBeNull();
  });

  it("exposes every landmark key on the pose", () => {
    const pose = standingPose();
    for (const key of LANDMARK_KEYS) expect(pose[key as LandmarkKey]).not.toBeUndefined();
  });
});

describe("evaluateFraming", () => {
  it("is not ready without a pose", () => {
    const status = evaluateFraming(null, ["hands", "feet"]);
    expect(status).toMatchObject({ hands: false, body: false, feet: false, ready: false });
    expect(status.hint.length).toBeGreaterThan(0);
  });

  it("reports hands, body and feet flags accurately", () => {
    const full = evaluateFraming(standingPose(), ["hands", "hips", "knees", "feet"]);
    expect(full).toMatchObject({ hands: true, body: true, feet: true, ready: true });

    const noFeet = evaluateFraming(standingPose({ leftAnkle: lm(0.57, 1.05), rightAnkle: null }), ["hips", "feet"]);
    expect(noFeet).toMatchObject({ hands: true, body: true, feet: false, ready: false });

    const noHands = evaluateFraming(standingPose({ leftWrist: null, rightWrist: lm(0.3, 0.5, 0.2) }), ["hands", "torso"]);
    expect(noHands).toMatchObject({ hands: false, body: true, feet: true, ready: false });

    const noBody = evaluateFraming(standingPose({ leftHip: null, rightHip: null }), ["hips"]);
    expect(noBody).toMatchObject({ body: false, ready: false });
  });

  it("only asks for what the game needs", () => {
    const pose = standingPose({ leftAnkle: null, rightAnkle: null, leftWrist: null, rightWrist: null });
    const status = evaluateFraming(pose, ["torso", "hips"]);
    expect(status.needs).toEqual({ hands: false, body: true, feet: false });
    expect(status.ready).toBe(true);
  });

  it("needs both knees in view when the game reads the knees", () => {
    const status = evaluateFraming(standingPose({ leftKnee: null }), ["hips", "knees"]);
    expect(status.body).toBe(false);
    expect(status.ready).toBe(false);
  });

  it("uses plain, friendly hints", () => {
    expect(evaluateFraming(null, ["feet"]).hint).toMatch(/step back/i);
    expect(evaluateFraming(standingPose({ leftAnkle: null, rightAnkle: null }), ["feet"]).hint).toMatch(/feet/i);
    expect(evaluateFraming(standingPose(), ["hands", "feet"]).hint).toMatch(/ready|go/i);
  });

  it("allows seated upper-body games to auto-ready from shoulders when hips are below the phone frame", () => {
    const upperBodyOnly = standingPose({ leftHip: null, rightHip: null, leftKnee: null, rightKnee: null, hipCenter: null });
    expect(evaluateFraming(upperBodyOnly, ["torso"]).ready).toBe(false);
    expect(evaluateFraming(upperBodyOnly, ["torso"], { seatedFriendly: true }).ready).toBe(true);
    // Games that still require hips/knees/feet keep enforcing full body framing.
    expect(evaluateFraming(upperBodyOnly, ["hips", "knees"], { seatedFriendly: true }).ready).toBe(false);
  });
});

describe("CalibrationSampler", () => {
  function frame(hipY: number, shoulderY: number, ankleY: number): BodyPose {
    return standingPose({
      leftShoulder: lm(0.6, shoulderY),
      rightShoulder: lm(0.4, shoulderY),
      leftHip: lm(0.56, hipY),
      rightHip: lm(0.44, hipY),
      leftAnkle: lm(0.57, ankleY),
      rightAnkle: lm(0.43, ankleY),
    });
  }

  it("is ready after 10 valid frames and averages the standing baseline", () => {
    const sampler = new CalibrationSampler();
    for (let i = 0; i < 9; i++) sampler.addSample(frame(0.5 + i * 0.01, 0.25 + i * 0.01, 0.9));
    expect(sampler.isReady()).toBe(false);
    sampler.addSample(frame(0.59, 0.34, 0.9));
    expect(sampler.isReady()).toBe(true);

    const calibration = sampler.buildCalibration();
    // hips 0.50..0.59 -> mean 0.545 (frames 0..8 then 0.59), shoulders offset by 0.25
    expect(calibration.standingHipY).toBeCloseTo(0.545, 10);
    expect(calibration.standingShoulderY).toBeCloseTo(0.295, 10);
    expect(calibration.standingAnkleY).toBeCloseTo(0.9, 10);
    expect(calibration.torsoHeight).toBeCloseTo(0.25, 10);
    expect(calibration.calibrated).toBe(true);
  });

  it("ignores frames that cannot be measured", () => {
    const sampler = new CalibrationSampler();
    sampler.addSample(null);
    sampler.addSample(standingPose({ leftHip: null, rightHip: null }));
    sampler.addSample(standingPose({ leftShoulder: null, rightShoulder: null }));
    for (let i = 0; i < 10; i++) sampler.addSample(frame(0.55, 0.3, 0.88));
    expect(sampler.isReady()).toBe(true);
    expect(sampler.buildCalibration().standingHipY).toBeCloseTo(0.55, 10);
  });

  it("keeps the standing baseline from the latest 10 frames", () => {
    const sampler = new CalibrationSampler();
    for (let i = 0; i < 10; i++) sampler.addSample(frame(0.4, 0.2, 0.8));
    for (let i = 0; i < 10; i++) sampler.addSample(frame(0.6, 0.3, 0.9));
    expect(sampler.buildCalibration().standingHipY).toBeCloseTo(0.6, 10);
  });

  it("falls back to the default ankle height when the feet were never in view", () => {
    const sampler = new CalibrationSampler();
    for (let i = 0; i < 10; i++) sampler.addSample(standingPose({ leftAnkle: null, rightAnkle: null }));
    const calibration = sampler.buildCalibration();
    expect(calibration.calibrated).toBe(true);
    expect(calibration.standingAnkleY).toBe(DEFAULT_CALIBRATION.standingAnkleY);
  });

  it("returns the standard baseline when skipped, as in Practice Mode", () => {
    const calibration = new CalibrationSampler().buildCalibration();
    expect(calibration).toEqual(DEFAULT_CALIBRATION);
    expect(calibration).not.toBe(DEFAULT_CALIBRATION);
    expect(calibration.calibrated).toBe(false);
  });

  it("uses a partial baseline but stays uncalibrated if started early", () => {
    const sampler = new CalibrationSampler();
    for (let i = 0; i < 4; i++) sampler.addSample(frame(0.6, 0.3, 0.9));
    const calibration = sampler.buildCalibration();
    expect(calibration.standingHipY).toBeCloseTo(0.6, 10);
    expect(calibration.calibrated).toBe(false);
  });

  it("can be reset", () => {
    const sampler = new CalibrationSampler();
    for (let i = 0; i < 10; i++) sampler.addSample(frame(0.6, 0.3, 0.9));
    sampler.reset();
    expect(sampler.isReady()).toBe(false);
    expect(sampler.buildCalibration()).toEqual(DEFAULT_CALIBRATION);
  });
});

describe("kids score store", () => {
  beforeEach(() => localStorage.clear());

  it("starts empty", () => {
    expect(readKidsScores()).toEqual({
      totalStars: 0,
      bestScores: {
        kids_dodge_balls: 0,
        kids_buddy_says: 0, kids_family_mural: 0,
        kids_buddy_jump: 0,
        kids_bubble_pop: 0,
        kids_star_catcher: 0,
        kids_balloon_boop: 0,
        kids_yoga_seated_buddies: 0,
        kids_yoga_nature_poses: 0,
        kids_castle_builder: 0,
        kids_croc_swim: 0,
        silent_sound_studio: 0, eyebrow_elevator: 0, mirror_mischief: 0,
      },
      bestStars: {
        kids_dodge_balls: 0,
        kids_buddy_says: 0, kids_family_mural: 0,
        kids_buddy_jump: 0,
        kids_bubble_pop: 0,
        kids_star_catcher: 0,
        kids_balloon_boop: 0,
        kids_yoga_seated_buddies: 0,
        kids_yoga_nature_poses: 0,
        kids_castle_builder: 0,
        kids_croc_swim: 0,
        silent_sound_studio: 0, eyebrow_elevator: 0, mirror_mischief: 0,
      },
    });
  });

  it("keeps the best score per game and adds up stars", () => {
    recordKidsGameResult("kids_dodge_balls", 120, 2);
    recordKidsGameResult("kids_dodge_balls", 80, 1);
    const board = recordKidsGameResult("kids_bubble_pop", 45, 3);

    expect(board.bestScores).toEqual({
      kids_dodge_balls: 120,
      kids_buddy_says: 0, kids_family_mural: 0,
      kids_buddy_jump: 0,
      kids_bubble_pop: 45,
      kids_star_catcher: 0,
      kids_balloon_boop: 0,
      kids_yoga_seated_buddies: 0,
      kids_yoga_nature_poses: 0,
      kids_castle_builder: 0,
      kids_croc_swim: 0,
      silent_sound_studio: 0, eyebrow_elevator: 0, mirror_mischief: 0,
    });
    expect(board.bestStars).toEqual({
      kids_dodge_balls: 2,
      kids_buddy_says: 0, kids_family_mural: 0,
      kids_buddy_jump: 0,
      kids_bubble_pop: 3,
      kids_star_catcher: 0,
      kids_balloon_boop: 0,
      kids_yoga_seated_buddies: 0,
      kids_yoga_nature_poses: 0,
      kids_castle_builder: 0,
      kids_croc_swim: 0,
      silent_sound_studio: 0, eyebrow_elevator: 0, mirror_mischief: 0,
    });
    expect(board.totalStars).toBe(6);
    expect(readKidsScores()).toEqual(board);

    expect(recordKidsGameResult("kids_dodge_balls", 150, 3).bestScores.kids_dodge_balls).toBe(150);
  });

  it("stores everything under the versioned key", () => {
    recordKidsGameResult("kids_buddy_jump", 30, 1);
    expect(KIDS_SCORES_STORAGE_KEY).toBe("walkwise_kids_scores_v1");
    expect(JSON.parse(localStorage.getItem(KIDS_SCORES_STORAGE_KEY) ?? "null")).toMatchObject({ totalStars: 1 });
  });

  it("clamps odd values so a result can never corrupt the shelf", () => {
    const board = recordKidsGameResult("kids_buddy_jump", Number.NaN, 99);
    expect(board.bestScores.kids_buddy_jump).toBe(0);
    expect(board.totalStars).toBe(3);
    expect(recordKidsGameResult("kids_buddy_jump", -5, -2).totalStars).toBe(3);
  });

  it("recovers cleanly from corrupted storage", () => {
    localStorage.setItem(KIDS_SCORES_STORAGE_KEY, "{not json");
    expect(readKidsScores().totalStars).toBe(0);
    const board = recordKidsGameResult("kids_dodge_balls", 10, 1);
    expect(board).toMatchObject({ totalStars: 1, bestScores: { kids_dodge_balls: 10 } });
    expect(readKidsScores()).toEqual(board);
  });

  it("ignores wrong-shaped or hostile stored values", () => {
    for (const bad of ['"text"', "null", "[1,2]", '{"totalStars":"lots","bestScores":[]}']) {
      localStorage.setItem(KIDS_SCORES_STORAGE_KEY, bad);
      expect(readKidsScores().totalStars).toBe(0);
    }
    localStorage.setItem(
      KIDS_SCORES_STORAGE_KEY,
      JSON.stringify({ totalStars: 7.9, bestScores: { kids_dodge_balls: 12, kids_bubble_pop: -4, other_game: 99 }, bestStars: { kids_dodge_balls: 9 } }),
    );
    expect(readKidsScores()).toEqual({
      totalStars: 7,
      bestScores: {
        kids_dodge_balls: 12,
        kids_buddy_says: 0, kids_family_mural: 0,
        kids_buddy_jump: 0,
        kids_bubble_pop: 0,
        kids_star_catcher: 0,
        kids_balloon_boop: 0,
        kids_yoga_seated_buddies: 0,
        kids_yoga_nature_poses: 0,
        kids_castle_builder: 0,
        kids_croc_swim: 0,
        silent_sound_studio: 0, eyebrow_elevator: 0, mirror_mischief: 0,
      },
      bestStars: {
        kids_dodge_balls: 3,
        kids_buddy_says: 0, kids_family_mural: 0,
        kids_buddy_jump: 0,
        kids_bubble_pop: 0,
        kids_star_catcher: 0,
        kids_balloon_boop: 0,
        kids_yoga_seated_buddies: 0,
        kids_yoga_nature_poses: 0,
        kids_castle_builder: 0,
        kids_croc_swim: 0,
        silent_sound_studio: 0, eyebrow_elevator: 0, mirror_mischief: 0,
      },
    });
  });

  it("preserves previously saved kids stars when migrating a shelf missing kids_croc_swim", () => {
    localStorage.setItem(
      KIDS_SCORES_STORAGE_KEY,
      JSON.stringify({
        totalStars: 5,
        bestScores: { kids_castle_builder: 310, kids_dodge_balls: 90 },
        bestStars: { kids_castle_builder: 3, kids_dodge_balls: 2 },
      }),
    );
    const migrated = readKidsScores();
    expect(migrated.totalStars).toBe(5);
    expect(migrated.bestScores.kids_castle_builder).toBe(310);
    expect(migrated.bestStars.kids_castle_builder).toBe(3);
    expect(migrated.bestScores.kids_croc_swim).toBe(0);
    expect(migrated.bestStars.kids_croc_swim).toBe(0);
  });

  it("still works when storage is unavailable", () => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = () => {
      throw new Error("quota");
    };
    try {
      expect(recordKidsGameResult("kids_dodge_balls", 10, 2).totalStars).toBe(2);
    } finally {
      Storage.prototype.setItem = original;
    }
  });
});
