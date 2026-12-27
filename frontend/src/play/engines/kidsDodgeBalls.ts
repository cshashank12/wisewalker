import type { BaseGameState, BodyPose, GameEngine, GameSoundEvent } from "../types";
import {
  DEFAULT_SEED,
  appendParticles,
  buildSummary,
  clamp,
  clampDt,
  createRng,
  spawnBurst,
  stepParticles,
  usablePoint,
  type SeededRng,
} from "./engineUtils";

export type DodgeBallStyle = "beach" | "soccer" | "star";

export interface DodgeBall {
  id: string;
  /** Ball center. A ball that is still warning waits just off the screen edge it will fly in from. */
  x: number;
  y: number;
  /** Normalized units per second. Gravity bends the flight into a gentle arc. */
  vx: number;
  vy: number;
  radius: number;
  color: string;
  style: DodgeBallStyle;
  /** Seconds of "here it comes" warning arrow left. The ball holds still until this reaches 0. */
  warningSec: number;
  /** A ball that already scored (or was constructed as scored) is never counted again as it leaves the playfield. */
  dodged: boolean;
  /** The ball touched the player and is bouncing away. It can never score or hurt again. */
  hit: boolean;
}

export interface DodgeBallsState extends BaseGameState<"kids_dodge_balls"> {
  hearts: number;
  maxHearts: number;
  /** Seconds of shield left after a bonk. While it is above 0 no ball can take another heart. */
  invulnerableSec: number;
  dodgedCount: number;
  /** Starts at 1 and climbs every few dodges, so balls come a little faster and a little more at once. */
  wave: number;
  balls: DodgeBall[];
  /** Center and size of the circle that covers the player's head and shoulders. */
  playerX: number;
  playerY: number;
  playerRadius: number;
  /** Whether the head or torso was in view on the latest frame. */
  playerVisible: boolean;
  unseenSec: number;
  spawnTimerSec: number;
  nextBallId: number;
  celebrateSec: number;
  rngSeed: number;
}

export const DODGE_START_HEARTS = 5;
export const DODGE_SHIELD_SEC = 1.4;
export const DODGE_WARNING_SEC = 0.55;
const BALL_GRAVITY = 0.5;
/** Only this share of a ball's radius counts toward touching the player, so a near miss is a miss. */
const HIT_FORGIVENESS = 0.6;
const LEFT_EDGE_X = -0.06;
const RIGHT_EDGE_X = 1.06;
const TOP_EDGE_Y = -0.06;
const GONE_MARGIN = 0.15;
const DODGES_PER_WAVE = 6;
const MAX_WAVE = 8;
const FIRST_BALL_DELAY_SEC = 0.9;
/** A ball that flies past a player who just stepped out of view still counts, so one lost frame never costs points. */
const UNSEEN_GRACE_SEC = 1;
const CELEBRATE_SEC = 0.8;
/** The share of balls aimed at the player; the others are friendly fly-bys. */
const AIMED_SHARE = 0.6;
const BOUNCE_SPEED = 0.5;
const BOUNCE_LIFT = 0.35;
const DEFAULT_PLAYER = { x: 0.5, y: 0.26, radius: 0.16 };

const SIDES = ["left", "right", "top"] as const;
const STYLES: readonly DodgeBallStyle[] = ["beach", "soccer", "star"];
const STYLE_RADIUS: Record<DodgeBallStyle, number> = { beach: 0.06, soccer: 0.055, star: 0.05 };
const STYLE_COLORS: Record<DodgeBallStyle, readonly string[]> = {
  beach: ["#38BDF8", "#F472B6", "#FACC15"],
  soccer: ["#F8FAFC", "#E2E8F0"],
  star: ["#FDE047", "#FBBF24"],
};
const POOF_COLORS = ["#FDE68A", "#FFFFFF", "#FDBA74", "#F9A8D4"];

const PROMPT_READY = "Duck, lean, or sidestep to dodge the balls!";
const PROMPT_WARNING = "A ball is coming — get ready to dodge!";
const PROMPT_NICE = "Nice dodge!";
const PROMPT_SHIELD = "Shield on — keep dodging!";
const PROMPT_FRAME = "Step back so we can see your head and shoulders!";
const PROMPT_DONE = "Great dodging! You earned your stars.";

interface PlayerCircle {
  x: number;
  y: number;
  radius: number;
  visible: boolean;
}

/** The head-and-shoulders circle: both points when we have them, otherwise whichever one is visible, otherwise the hips. */
function trackPlayer(pose: BodyPose | null, previous: DodgeBallsState): PlayerCircle {
  const head = usablePoint(pose?.head);
  const shoulders = usablePoint(pose?.shoulderCenter);
  if (head && shoulders) {
    const span = Math.hypot(head.x - shoulders.x, head.y - shoulders.y);
    return { x: (head.x + shoulders.x) / 2, y: (head.y + shoulders.y) / 2, radius: clamp(span / 2 + 0.085, 0.1, 0.2), visible: true };
  }
  if (head) return { x: head.x, y: head.y + 0.07, radius: 0.12, visible: true };
  if (shoulders) return { x: shoulders.x, y: shoulders.y - 0.06, radius: 0.13, visible: true };
  const hips = usablePoint(pose?.hipCenter);
  if (hips) return { x: hips.x, y: hips.y - 0.2, radius: 0.15, visible: true };
  return { x: previous.playerX, y: previous.playerY, radius: previous.playerRadius, visible: false };
}

function waveFor(dodgedCount: number): number {
  return Math.min(MAX_WAVE, 1 + Math.floor(dodgedCount / DODGES_PER_WAVE));
}

function maxActiveBalls(wave: number): number {
  return Math.min(3, 1 + Math.ceil(wave / 2));
}

function spawnIntervalSec(rng: SeededRng, wave: number): number {
  return Math.max(0.9, 1.8 - 0.12 * (wave - 1)) + rng.range(0, 0.5);
}

/**
 * A ball waiting at a screen edge. Most are aimed to arc through where the player stands right now, so they have to move.
 * The rest are aimed well to one side and launched from that same side, so they sail past without ever crossing the player.
 */
function spawnBall(rng: SeededRng, id: number, player: PlayerCircle, wave: number): DodgeBall {
  const aimsAtPlayer = rng.next() < AIMED_SHARE;
  const missDirection = Math.abs(player.x - 0.5) < 0.12 ? (rng.next() < 0.5 ? -1 : 1) : player.x < 0.5 ? 1 : -1;
  const side = aimsAtPlayer ? rng.pick(SIDES) : rng.pick([missDirection > 0 ? "right" : "left", "top"] as const);
  const style = rng.pick(STYLES);
  const aimX = aimsAtPlayer
    ? player.x + rng.range(-0.05, 0.05)
    : clamp(player.x + missDirection * rng.range(0.4, 0.5), 0.06, 0.94);
  const aimY = clamp(player.y + rng.range(-0.05, 0.05), 0.1, 0.85);

  let x: number;
  let y: number;
  let vx: number;
  let vy: number;
  if (side === "top") {
    x = clamp(aimX + rng.range(-0.1, 0.1), 0.08, 0.92);
    y = TOP_EDGE_Y;
    const fallSec = Math.sqrt((2 * (aimY - y)) / BALL_GRAVITY);
    vx = (aimX - x) / fallSec;
    vy = 0;
  } else {
    x = side === "left" ? LEFT_EDGE_X : RIGHT_EDGE_X;
    y = rng.range(0.2, 0.6);
    const flightSec = clamp(1.9 - 0.1 * (wave - 1), 1.15, 1.9) + rng.range(0, 0.2);
    vx = (aimX - x) / flightSec;
    vy = (aimY - y - 0.5 * BALL_GRAVITY * flightSec * flightSec) / flightSec;
  }

  return {
    id: `ball-${id}`,
    x,
    y,
    vx,
    vy,
    radius: STYLE_RADIUS[style],
    color: rng.pick(STYLE_COLORS[style]),
    style,
    warningSec: DODGE_WARNING_SEC,
    dodged: false,
    hit: false,
  };
}

/** Sends a ball that touched the player sideways and a little up, so it never drops back through them. */
function bounceAway(ball: DodgeBall, player: PlayerCircle): Pick<DodgeBall, "vx" | "vy"> {
  const side = Math.abs(ball.x - player.x) > 0.02 ? Math.sign(ball.x - player.x) : ball.x < 0.5 ? -1 : 1;
  return { vx: side * BOUNCE_SPEED, vy: -BOUNCE_LIFT };
}

function isGone(ball: DodgeBall): boolean {
  return ball.x < -GONE_MARGIN || ball.x > 1 + GONE_MARGIN || ball.y > 1 + GONE_MARGIN;
}

export const kidsDodgeBallsEngine: GameEngine<DodgeBallsState> = {
  id: "kids_dodge_balls",

  createInitialState(config) {
    return {
      kind: "kids_dodge_balls",
      ended: false,
      score: 0,
      reps: 0,
      combo: 0,
      maxCombo: 0,
      particles: [],
      prompt: PROMPT_READY,
      hearts: DODGE_START_HEARTS,
      maxHearts: DODGE_START_HEARTS,
      invulnerableSec: 0,
      dodgedCount: 0,
      wave: 1,
      balls: [],
      playerX: DEFAULT_PLAYER.x,
      playerY: DEFAULT_PLAYER.y,
      playerRadius: DEFAULT_PLAYER.radius,
      playerVisible: false,
      unseenSec: 0,
      spawnTimerSec: FIRST_BALL_DELAY_SEC,
      nextBallId: 1,
      celebrateSec: 0,
      rngSeed: config.seed ?? DEFAULT_SEED,
    };
  },

  step(state, input) {
    if (state.ended) return { state, events: [] };

    const dt = clampDt(input.dtSec);
    const events: GameSoundEvent[] = [];
    const rng = createRng(state.rngSeed);
    const player = trackPlayer(input.pose, state);

    let { hearts, dodgedCount, reps, combo, maxCombo, score, nextBallId } = state;
    let ended = false;
    let invulnerableSec = Math.max(0, state.invulnerableSec - dt);
    let celebrateSec = Math.max(0, state.celebrateSec - dt);
    const unseenSec = player.visible ? 0 : state.unseenSec + dt;
    const countsDodges = player.visible || unseenSec <= UNSEEN_GRACE_SEC;
    let particles = stepParticles(state.particles, dt, input.reducedMotion);

    const balls: DodgeBall[] = [];
    for (const ball of state.balls) {
      if (ball.warningSec > 0) {
        balls.push({ ...ball, warningSec: Math.max(0, ball.warningSec - dt) });
        continue;
      }

      const vy = ball.vy + BALL_GRAVITY * dt;
      let moved: DodgeBall = { ...ball, x: ball.x + ball.vx * dt, y: ball.y + vy * dt, vy };

      const touching =
        !moved.hit && player.visible && Math.hypot(moved.x - player.x, moved.y - player.y) <= player.radius + moved.radius * HIT_FORGIVENESS;
      if (touching) {
        moved = { ...moved, ...bounceAway(moved, player), hit: true };
        if (invulnerableSec <= 0) {
          hearts = Math.max(0, hearts - 1);
          invulnerableSec = DODGE_SHIELD_SEC;
          combo = 0;
          events.push("bonk");
          particles = appendParticles(
            particles,
            spawnBurst(rng, clamp(moved.x, 0.05, 0.95), clamp(moved.y, 0.05, 0.95), POOF_COLORS, input.reducedMotion),
          );
          if (hearts === 0) {
            ended = true;
            events.push("complete");
          }
        }
      }

      if (isGone(moved)) {
        if (!moved.hit && !moved.dodged && countsDodges) {
          dodgedCount += 1;
          reps += 1;
          combo += 1;
          maxCombo = Math.max(maxCombo, combo);
          score += 10 * Math.min(4, combo);
          celebrateSec = CELEBRATE_SEC;
          events.push("rep");
          if (combo % 5 === 0) events.push("combo");
        }
        continue;
      }
      balls.push(moved);
    }

    const wave = waveFor(dodgedCount);
    let spawnTimerSec = state.spawnTimerSec;
    if (!ended && player.visible) {
      spawnTimerSec = Math.max(0, spawnTimerSec - dt);
      if (spawnTimerSec === 0 && balls.filter((ball) => !ball.hit).length < maxActiveBalls(wave)) {
        balls.push(spawnBall(rng, nextBallId, player, wave));
        nextBallId += 1;
        spawnTimerSec = spawnIntervalSec(rng, wave);
      }
    }

    let prompt = PROMPT_READY;
    if (ended) prompt = PROMPT_DONE;
    else if (!player.visible && unseenSec > 0) prompt = PROMPT_FRAME;
    else if (invulnerableSec > 0) prompt = PROMPT_SHIELD;
    else if (celebrateSec > 0) prompt = PROMPT_NICE;
    else if (balls.some((ball) => ball.warningSec > 0)) prompt = PROMPT_WARNING;

    return {
      state: {
        ...state,
        ended,
        score,
        reps,
        combo,
        maxCombo,
        particles,
        prompt,
        hearts,
        invulnerableSec,
        dodgedCount,
        wave,
        balls,
        playerX: player.x,
        playerY: player.y,
        playerRadius: player.radius,
        playerVisible: player.visible,
        unseenSec,
        spawnTimerSec,
        nextBallId,
        celebrateSec,
        rngSeed: rng.seed,
      },
      events,
    };
  },

  summarize(state, elapsedSec) {
    return buildSummary({
      gameId: "kids_dodge_balls",
      state,
      elapsedSec,
      twoStarsAt: 12,
      threeStarsAt: 28,
      unit: { singular: "ball dodged", plural: "balls dodged" },
      emptyDetail: "We did not catch any dodges this time. Step back so your head and shoulders are in view, then duck, lean, and sidestep.",
    });
  },
};
