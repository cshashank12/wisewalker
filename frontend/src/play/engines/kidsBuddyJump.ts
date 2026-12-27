import type { BaseGameState, BodyPose, BuddyId, GameEngine, GameSoundEvent, RenderableParticle, StandingCalibration } from "../types";
import {
  DEFAULT_SEED,
  appendParticles,
  buildSummary,
  clampDt,
  createRng,
  spawnBurst,
  stepParticles,
  usablePoint,
  type SeededRng,
} from "./engineUtils";

export type JumpObstacleKind = "log" | "puddle" | "fence";

export interface JumpObstacle {
  id: string;
  /** Horizontal center. It scrolls left toward the buddy. */
  x: number;
  width: number;
  /** How tall it stands above the ground. The buddy must be higher than this to hop over it. */
  height: number;
  kind: JumpObstacleKind;
  /** The buddy hopped it cleanly and left it behind. */
  cleared: boolean;
  /** The buddy bumped it (a gentle stumble), so it can no longer count as cleared. */
  hit: boolean;
}

export interface JumpStar {
  id: string;
  x: number;
  /** Screen height of the star (larger is lower). Always high enough that the buddy has to jump to reach it. */
  y: number;
  collected: boolean;
}

export interface BuddyJumpState extends BaseGameState<"kids_buddy_jump"> {
  buddy: BuddyId;
  buddyX: number;
  groundY: number;
  /** Where the buddy's feet are on screen. Equals `groundY` while running, and gets smaller as the buddy rises. */
  buddyY: number;
  /** Negative while rising, positive while falling, 0 on the ground. */
  buddyVy: number;
  /** How far above the ground the buddy is: 0 on the ground, larger the higher the buddy jumps. */
  jumpHeight: number;
  /** Short pause after landing before the next jump can start. */
  jumpCooldownSec: number;
  /**
   * Each jump source has its own latch: once a hip lift, a feet lift or a hands raise launches a jump, that source has to
   * drop back below its own threshold before it can launch another. A source stuck "on" (say, ankles that drift up when a
   * child steps back) only blocks itself, never the other two.
   */
  hipTriggerSpent: boolean;
  feetTriggerSpent: boolean;
  handsTriggerSpent: boolean;
  /** Seconds of stumble shield left after a bump. No further bump can happen while it is above 0. */
  stumbleSec: number;
  celebrateSec: number;
  obstacles: JumpObstacle[];
  goldStars: JumpStar[];
  clearedCount: number;
  starsCollected: number;
  /** Total meadow distance scrolled, in screen widths. The backdrop uses it for its parallax layers. */
  scrollOffset: number;
  /** Screen widths scrolled per second. */
  scrollSpeed: number;
  /** Scroll distance left before the next hurdle appears at the right edge. */
  nextSpawnIn: number;
  nextObstacleId: number;
  nextStarId: number;
  rngSeed: number;
}

export const BUDDY_X = 0.24;
export const GROUND_Y = 0.78;
export const JUMP_VELOCITY = -1.3;
export const JUMP_GRAVITY = 2.4;
export const JUMP_COOLDOWN_SEC = 0.25;
export const STUMBLE_SEC = 1.2;
/** Within this much of the ground the buddy counts as standing and can start a jump. */
const GROUNDED_EPS = 0.005;
const BUDDY_HALF_WIDTH = 0.03;
/** The buddy's middle sits this far above its feet. */
const BUDDY_BODY_OFFSET = 0.06;
/** A hurdle only bumps the buddy when its feet are clearly lower than the hurdle top, so a close shave is a clear. */
const HIT_FORGIVENESS = 0.012;
const STAR_REACH = 0.085;
const BASE_SCROLL_SPEED = 0.3;
const MAX_SCROLL_SPEED = 0.4;
const SPAWN_X = 1.12;
const GONE_X = -0.15;
const FIRST_SPAWN_IN = 0.1;
const CELEBRATE_SEC = 0.9;
const HURDLE_POINTS = 15;
const STAR_POINTS = 25;

const OBSTACLE_KINDS: readonly JumpObstacleKind[] = ["log", "puddle", "fence"];
const OBSTACLE_SHAPES: Record<JumpObstacleKind, { width: number; height: number }> = {
  log: { width: 0.09, height: 0.075 },
  puddle: { width: 0.14, height: 0.03 },
  fence: { width: 0.06, height: 0.11 },
};
const PUFF_COLORS = ["#FFFFFF", "#FEF3C7", "#DCFCE7"];
const STAR_COLORS = ["#FACC15", "#FDE68A", "#FFFFFF"];

const PROMPT_JUMP = "Jump — or reach both hands up high — to hop the hurdles!";
const PROMPT_STUMBLE = "Oops, a bump! Keep going — you can do it!";
const PROMPT_NICE = "Nice hop — keep going!";
const PROMPT_FRAME = "Step back so we can see you!";

export interface JumpTriggerSources {
  /** The hips rise clearly above the standing baseline. */
  hips: boolean;
  /** Both feet leave the floor. */
  feet: boolean;
  /** Both hands go above the head (the quiet-floor assist, for small rooms or neighbors downstairs). */
  hands: boolean;
}

/** Which of the three jump sources are active in this pose, each judged against its own threshold. */
export function detectJumpSources(pose: BodyPose | null, calibration: StandingCalibration): JumpTriggerSources {
  const sources: JumpTriggerSources = { hips: false, feet: false, hands: false };
  if (!pose) return sources;

  const hip = usablePoint(pose.hipCenter);
  sources.hips = Boolean(hip && hip.y < calibration.standingHipY - Math.max(0.045, calibration.torsoHeight * 0.16));

  const leftFoot = usablePoint(pose.leftFoot);
  const rightFoot = usablePoint(pose.rightFoot);
  sources.feet = Boolean(
    leftFoot && rightFoot && leftFoot.y < calibration.standingAnkleY - 0.04 && rightFoot.y < calibration.standingAnkleY - 0.04,
  );

  const leftHand = usablePoint(pose.leftHand);
  const rightHand = usablePoint(pose.rightHand);
  if (leftHand && rightHand) {
    const headY = usablePoint(pose.head)?.y ?? calibration.standingShoulderY - 0.08;
    sources.hands = leftHand.y < headY && rightHand.y < headY;
  }
  return sources;
}

/** A jump is any one of: a clear hip lift, both feet off the floor, or both hands above the head. */
export function detectJumpTrigger(pose: BodyPose | null, calibration: StandingCalibration): boolean {
  const { hips, feet, hands } = detectJumpSources(pose, calibration);
  return hips || feet || hands;
}

function scrollSpeedFor(clearedCount: number): number {
  return Math.min(MAX_SCROLL_SPEED, BASE_SCROLL_SPEED + 0.006 * clearedCount);
}

/** A little cloud of dust kicked up around `(x, y)`. Reduced motion gets a few slower, shorter-lived puffs. */
function spawnPuff(rng: SeededRng, x: number, y: number, reducedMotion: boolean): RenderableParticle[] {
  const count = reducedMotion ? 3 : 7;
  const spread = reducedMotion ? 0.08 : 0.2;
  const particles: RenderableParticle[] = [];
  for (let index = 0; index < count; index += 1) {
    const life = reducedMotion ? rng.range(0.2, 0.3) : rng.range(0.35, 0.55);
    particles.push({
      x: x + rng.range(-0.02, 0.02),
      y,
      vx: rng.range(-spread, spread),
      vy: reducedMotion ? 0 : rng.range(-0.14, -0.03),
      color: PUFF_COLORS[index % PUFF_COLORS.length] ?? "#FFFFFF",
      radius: rng.range(0.012, 0.022),
      life,
      maxLife: life,
      shape: "circle",
    });
  }
  return particles;
}

function spawnHurdle(rng: SeededRng, id: number): JumpObstacle {
  const kind = rng.pick(OBSTACLE_KINDS);
  const { width, height } = OBSTACLE_SHAPES[kind];
  return { id: `${kind}-${id}`, x: SPAWN_X, width, height, kind, cleared: false, hit: false };
}

export const kidsBuddyJumpEngine: GameEngine<BuddyJumpState> = {
  id: "kids_buddy_jump",

  createInitialState(config) {
    return {
      kind: "kids_buddy_jump",
      ended: false,
      score: 0,
      reps: 0,
      combo: 0,
      maxCombo: 0,
      particles: [],
      prompt: PROMPT_JUMP,
      buddy: config.buddy ?? "sparky",
      buddyX: BUDDY_X,
      groundY: GROUND_Y,
      buddyY: GROUND_Y,
      buddyVy: 0,
      jumpHeight: 0,
      jumpCooldownSec: 0,
      hipTriggerSpent: false,
      feetTriggerSpent: false,
      handsTriggerSpent: false,
      stumbleSec: 0,
      celebrateSec: 0,
      obstacles: [],
      goldStars: [],
      clearedCount: 0,
      starsCollected: 0,
      scrollOffset: 0,
      scrollSpeed: BASE_SCROLL_SPEED,
      nextSpawnIn: FIRST_SPAWN_IN,
      nextObstacleId: 1,
      nextStarId: 1,
      rngSeed: config.seed ?? DEFAULT_SEED,
    };
  },

  step(state, input) {
    const dt = clampDt(input.dtSec);
    const events: GameSoundEvent[] = [];
    const rng = createRng(state.rngSeed);
    const { buddyX, groundY } = state;

    let { reps, combo, maxCombo, score, clearedCount, starsCollected, nextObstacleId, nextStarId } = state;
    let jumpCooldownSec = Math.max(0, state.jumpCooldownSec - dt);
    let stumbleSec = Math.max(0, state.stumbleSec - dt);
    let celebrateSec = Math.max(0, state.celebrateSec - dt);
    let particles = stepParticles(state.particles, dt, input.reducedMotion);

    // A jump starts once per raise of each source: a source has to drop back (hands down, feet back, hips settled)
    // before it can start another. Each source clears on its own, so one stuck source never freezes the others.
    const sources = detectJumpSources(input.pose, input.calibration);
    let hipTriggerSpent = sources.hips && state.hipTriggerSpent;
    let feetTriggerSpent = sources.feet && state.feetTriggerSpent;
    let handsTriggerSpent = sources.hands && state.handsTriggerSpent;
    const freshEdge = (sources.hips && !hipTriggerSpent) || (sources.feet && !feetTriggerSpent) || (sources.hands && !handsTriggerSpent);
    const grounded = state.buddyY >= groundY - GROUNDED_EPS;
    let launched = false;
    // A zero-length frame cannot lift the buddy, so it must not spend a trigger either.
    if (freshEdge && grounded && jumpCooldownSec <= 0 && dt > 0) {
      launched = true;
      hipTriggerSpent = sources.hips;
      feetTriggerSpent = sources.feet;
      handsTriggerSpent = sources.hands;
      events.push("jump");
      particles = appendParticles(particles, spawnPuff(rng, buddyX, groundY, input.reducedMotion));
    }

    let buddyY = state.buddyY;
    let buddyVy = launched ? JUMP_VELOCITY : state.buddyVy;
    if (launched || buddyY < groundY) {
      buddyVy += JUMP_GRAVITY * dt;
      buddyY += buddyVy * dt;
      if (buddyY >= groundY) {
        buddyY = groundY;
        buddyVy = 0;
        jumpCooldownSec = JUMP_COOLDOWN_SEC;
      }
    }
    const jumpHeight = groundY - buddyY;

    const distance = scrollSpeedFor(state.clearedCount) * dt;
    let nextSpawnIn = state.nextSpawnIn - distance;
    let obstacles = state.obstacles.map((obstacle) => ({ ...obstacle, x: obstacle.x - distance }));
    let goldStars = state.goldStars.map((star) => ({ ...star, x: star.x - distance }));

    for (const obstacle of obstacles) {
      if (obstacle.hit || obstacle.cleared) continue;
      const touching = Math.abs(obstacle.x - buddyX) < obstacle.width / 2 + BUDDY_HALF_WIDTH && jumpHeight + HIT_FORGIVENESS < obstacle.height;
      if (touching) {
        // Every bump marks the hurdle as hit, but only an unshielded one stumbles the buddy, so a bump never repeats while it lasts.
        obstacle.hit = true;
        if (stumbleSec <= 0) {
          stumbleSec = STUMBLE_SEC;
          combo = 0;
          events.push("bonk");
          particles = appendParticles(particles, spawnPuff(rng, buddyX, groundY, input.reducedMotion));
        }
      } else if (obstacle.x + obstacle.width / 2 < buddyX - BUDDY_HALF_WIDTH) {
        obstacle.cleared = true;
        clearedCount += 1;
        reps += 1;
        combo += 1;
        maxCombo = Math.max(maxCombo, combo);
        score += HURDLE_POINTS;
        celebrateSec = CELEBRATE_SEC;
        events.push("rep");
        if (combo % 5 === 0) events.push("combo");
      }
    }

    const bodyY = buddyY - BUDDY_BODY_OFFSET;
    for (const star of goldStars) {
      if (star.collected || Math.hypot(star.x - buddyX, star.y - bodyY) > STAR_REACH) continue;
      star.collected = true;
      starsCollected += 1;
      score += STAR_POINTS;
      celebrateSec = CELEBRATE_SEC;
      events.push("star");
      particles = appendParticles(particles, spawnBurst(rng, star.x, star.y, STAR_COLORS, input.reducedMotion));
    }

    obstacles = obstacles.filter((obstacle) => obstacle.x + obstacle.width / 2 > GONE_X);
    goldStars = goldStars.filter((star) => star.x > GONE_X);

    if (nextSpawnIn <= 0) {
      const hurdle = spawnHurdle(rng, nextObstacleId);
      nextObstacleId += 1;
      obstacles.push(hurdle);
      const gap = rng.range(0.65, 0.9);
      // Stars hover above the hurdle, and sometimes in the gap after it, so they always sit on a jump's path.
      if (rng.next() < 0.7) {
        goldStars.push({ id: `star-${nextStarId}`, x: hurdle.x, y: groundY - rng.range(0.16, 0.26), collected: false });
        nextStarId += 1;
      }
      if (rng.next() < 0.4) {
        goldStars.push({ id: `star-${nextStarId}`, x: hurdle.x + gap / 2, y: groundY - rng.range(0.15, 0.25), collected: false });
        nextStarId += 1;
      }
      nextSpawnIn = gap;
    }

    let prompt = PROMPT_JUMP;
    if (!input.pose) prompt = PROMPT_FRAME;
    else if (stumbleSec > 0) prompt = PROMPT_STUMBLE;
    else if (celebrateSec > 0) prompt = PROMPT_NICE;

    return {
      state: {
        ...state,
        score,
        reps,
        combo,
        maxCombo,
        particles,
        prompt,
        buddyY,
        buddyVy,
        jumpHeight,
        jumpCooldownSec,
        hipTriggerSpent,
        feetTriggerSpent,
        handsTriggerSpent,
        stumbleSec,
        celebrateSec,
        obstacles,
        goldStars,
        clearedCount,
        starsCollected,
        scrollOffset: state.scrollOffset + distance,
        scrollSpeed: scrollSpeedFor(clearedCount),
        nextSpawnIn,
        nextObstacleId,
        nextStarId,
        rngSeed: rng.seed,
      },
      events,
    };
  },

  summarize(state, elapsedSec) {
    const summary = buildSummary({
      gameId: "kids_buddy_jump",
      state,
      elapsedSec,
      twoStarsAt: 10,
      threeStarsAt: 22,
      unit: { singular: "hurdle hopped", plural: "hurdles hopped" },
      emptyDetail: "We did not catch any jumps this time. Step back so your whole body is in view, then jump or reach both hands up high.",
    });
    if (state.reps === 0 || state.starsCollected === 0) return summary;
    const stars = state.starsCollected === 1 ? "1 gold star" : `${state.starsCollected} gold stars`;
    return { ...summary, detail: `${summary.detail} You also grabbed ${stars}.` };
  },
};
