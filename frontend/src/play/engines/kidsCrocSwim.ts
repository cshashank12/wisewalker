import type { BaseGameState, BuddyId, GameEngine, GameSoundEvent, GameStartConfig, GameStepInput } from "../types";
import {
  DEFAULT_SEED,
  appendParticles,
  approach,
  clamp,
  clampDt,
  countLabel,
  createRng,
  formatElapsed,
  honestElapsedSec,
  roundDurationMin,
  spawnBurst,
  starsForReps,
  stepParticles,
  type SeededRng,
} from "./engineUtils";
import {
  SWIM_MIN_SPEED,
  SWIM_TURBO_SPEED,
  createSwimTrackerState,
  stepSwimTracker,
  type SwimLane,
  type SwimStyle,
  type SwimTrackerState,
} from "./swimStroke";

export type CrocObstacleKind = "log" | "rock" | "baby_croc";
export type SwimGemKind = "sapphire" | "emerald" | "ruby";

export interface CrocObstacle {
  id: string;
  lane: SwimLane;
  z: number;
  kind: CrocObstacleKind;
  hit: boolean;
}

export interface SwimGem {
  id: string;
  lane: SwimLane;
  z: number;
  kind: SwimGemKind;
  collected: boolean;
}

export interface CrocSwimState extends BaseGameState<"kids_croc_swim"> {
  buddy: BuddyId;
  hearts: number;
  maxHearts: number;
  invulnerableSec: number;
  stumbleSec: number;
  celebrateSec: number;
  chompSec: number;
  introSec: number;
  crocGap: number;
  crocLanePos: number;
  lanePos: number;
  targetLane: SwimLane;
  swimSpeed: number;
  activeStyle: SwimStyle;
  cleanStrokes: number;
  distanceMeters: number;
  scrollOffset: number;
  unseenSec: number;
  playerVisible: boolean;
  warningCooldownSec: number;
  obstacles: CrocObstacle[];
  gems: SwimGem[];
  nextWaveIn: number;
  nextEntityId: number;
  tracker: SwimTrackerState;
  rngSeed: number;
}

export const CROC_START_HEARTS = 5;
export const CROC_SHIELD_SEC = 1.6;
export const CROC_INTRO_SEC = 4.5;
export const CROC_VISIBLE_GAP = 0.72;
export const CROC_SLOW_THRESHOLD = 0.3;
export const HERO_Z = 0.68;

const START_CROC_GAP = 1.0;
const ESCAPE_CROC_GAP = 0.92;
const ESCAPE_MIN_SPEED = 0.55;
const CROC_RECOVER_THRESHOLD = 0.34;
const CROC_DANGER_GAP = 0.35;
const WARNING_COOLDOWN_SEC = 2.0;
const CHOMP_ANIM_SEC = 0.7;
const STUMBLE_SEC = 0.55;
const CELEBRATE_SEC = 0.8;
const UNSEEN_GRACE_SEC = 0.4;

const HIT_Z_MIN = 0.62;
const HIT_Z_MAX = 0.74;
const OBSTACLE_LANE_TOL = 0.42;
const GEM_LANE_TOL = 0.5;
const GONE_Z = 1.15;

const LOG_ROCK_LUNGE = 0.38;
const BABY_CROC_LUNGE = 0.45;
const STUMBLE_SPEED = 0.22;
const CROC_WIDEN_RATE = 0.55;
const CROC_DRAIN_RATE = 1.15;

const STROKE_STYLE_POINTS = 5;
const GEM_BASE_POINTS: Record<SwimGemKind, number> = {
  sapphire: 10,
  emerald: 20,
  ruby: 35,
};
const GEM_COLORS: Record<SwimGemKind, readonly string[]> = {
  sapphire: ["#38BDF8", "#7DD3FC", "#FFFFFF"],
  emerald: ["#34D399", "#6EE7B7", "#FEF08A"],
  ruby: ["#FB7185", "#FACC15", "#FFFFFF"],
};
const SPLASH_COLORS = ["#E0F2FE", "#7DD3FC", "#FFFFFF", "#34D399"] as const;
const LANES: readonly SwimLane[] = [0, 1, 2];

const PROMPT_INTRO = "Move your arms to SWIM! Tilt your head left or right!";
const PROMPT_NEED_SWIM = "Move your arms to swim!";
const PROMPT_READY = "Swim and tilt your head to catch gems!";
const PROMPT_FRAME = "Step back so we can see your head and arms!";
const PROMPT_DANGER = "Uh-oh! Swim fast — Croc is coming!";
const PROMPT_CHOMP = "Chomp splash! Swim fast while your shield glows!";
const PROMPT_STUMBLE = "Oops, splash bump! Keep swimming!";
const PROMPT_TURBO = "Super swim! Grab those gems!";
const PROMPT_NICE = "Yay! Gem catch!";
const PROMPT_DONE = "Awesome swim! Check out your stars!";

function laneToScreenX(lanePos: number): number {
  return clamp(0.28 + (lanePos / 2) * 0.44, 0.12, 0.88);
}

function pushUnique(events: GameSoundEvent[], event: GameSoundEvent): void {
  if (!events.includes(event)) events.push(event);
}

function spawnWave(
  rng: SeededRng,
  nextId: number,
  distanceMeters: number,
  currentLane: SwimLane,
): { obstacles: CrocObstacle[]; gems: SwimGem[]; nextId: number; nextWaveIn: number } {
  let id = nextId;
  const twoObstacleChance = clamp(0.3 + distanceMeters / 450, 0.3, 0.62);
  const obstacleCount = rng.next() < twoObstacleChance ? 2 : 1;

  // Shuffle lanes deterministically so at least 1 lane is ALWAYS open.
  const pool: SwimLane[] = [...LANES];
  for (let i = pool.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng.next() * (i + 1));
    const tmp = pool[i]!;
    pool[i] = pool[j]!;
    pool[j] = tmp;
  }

  const obstacleLanes = pool.slice(0, obstacleCount);
  const openLanes = pool.slice(obstacleCount);

  const babyCrocChance = clamp(0.2 + distanceMeters / 800, 0.2, 0.36);
  const obstacles: CrocObstacle[] = obstacleLanes.map((lane) => {
    const roll = rng.next();
    const kind: CrocObstacleKind = roll < babyCrocChance ? "baby_croc" : roll < babyCrocChance + 0.42 ? "log" : "rock";
    const entry: CrocObstacle = { id: `obs-${id}`, lane, z: 0, kind, hit: false };
    id += 1;
    return entry;
  });

  // Spawn a guiding trail of 2-4 gems in an open lane.
  const gemLane = rng.pick(openLanes);
  const gemCount = 2 + Math.floor(rng.next() * 3); // 2, 3 or 4 gems
  const gems: SwimGem[] = [];
  for (let i = 0; i < gemCount; i += 1) {
    const isLastOfLong = gemCount === 4 && i === gemCount - 1;
    const roll = rng.next();
    const kind: SwimGemKind =
      isLastOfLong || roll < 0.12 ? "ruby" : gemLane !== currentLane && roll < 0.45 ? "emerald" : "sapphire";
    gems.push({
      id: `gem-${id}`,
      lane: gemLane,
      z: -i * 0.065,
      kind,
      collected: false,
    });
    id += 1;
  }

  const baseSpacing = clamp(0.68 - Math.min(0.18, distanceMeters / 1200), 0.48, 0.68);
  const nextWaveIn = baseSpacing + rng.range(0, 0.14);
  return { obstacles, gems, nextId: id, nextWaveIn };
}

export const kidsCrocSwimEngine: GameEngine<CrocSwimState> = {
  id: "kids_croc_swim",

  createInitialState(config: GameStartConfig): CrocSwimState {
    return {
      kind: "kids_croc_swim",
      ended: false,
      score: 0,
      reps: 0,
      combo: 0,
      maxCombo: 0,
      particles: [],
      prompt: PROMPT_INTRO,
      buddy: config.buddy ?? "sparky",
      hearts: CROC_START_HEARTS,
      maxHearts: CROC_START_HEARTS,
      invulnerableSec: 0,
      stumbleSec: 0,
      celebrateSec: 0,
      chompSec: 0,
      introSec: CROC_INTRO_SEC,
      crocGap: START_CROC_GAP,
      crocLanePos: 1,
      lanePos: 1,
      targetLane: 1,
      swimSpeed: SWIM_MIN_SPEED,
      activeStyle: "none",
      cleanStrokes: 0,
      distanceMeters: 0,
      scrollOffset: 0,
      unseenSec: 0,
      playerVisible: false,
      warningCooldownSec: 0,
      obstacles: [],
      gems: [],
      nextWaveIn: 0.18,
      nextEntityId: 1,
      tracker: createSwimTrackerState(),
      rngSeed: config.seed ?? DEFAULT_SEED,
    };
  },

  step(state: CrocSwimState, input: GameStepInput): { state: CrocSwimState; events: GameSoundEvent[] } {
    if (state.ended) return { state, events: [] };

    const dt = clampDt(input.dtSec);
    const events: GameSoundEvent[] = [];
    const rng = createRng(state.rngSeed);

    const tracked = stepSwimTracker(state.tracker, input.pose, input.calibration, dt);
    let tracker = tracked.state;
    let swimSpeed = tracker.swimSpeed;
    const playerVisible = tracker.visible;
    const unseenSec = playerVisible ? 0 : state.unseenSec + dt;
    const chaseActive = playerVisible || unseenSec <= UNSEEN_GRACE_SEC;

    let {
      hearts,
      score,
      reps,
      combo,
      maxCombo,
      crocGap,
      nextWaveIn,
      nextEntityId,
      distanceMeters,
      scrollOffset,
    } = state;
    let ended = false;
    const activeDt = chaseActive ? dt : 0;
    let invulnerableSec = Math.max(0, state.invulnerableSec - activeDt);
    let stumbleSec = Math.max(0, state.stumbleSec - activeDt);
    let introSec = tracked.newStrokes > 0 ? 0 : Math.max(0, state.introSec - activeDt);
    let celebrateSec = Math.max(0, state.celebrateSec - dt);
    let chompSec = Math.max(0, state.chompSec - dt);
    let warningCooldownSec = Math.max(0, state.warningCooldownSec - activeDt);
    let particles = stepParticles(state.particles, dt, input.reducedMotion);

    const targetLane = tracker.lane;
    const lanePos = approach(state.lanePos, targetLane, 14, dt);
    const crocLanePos = approach(state.crocLanePos, lanePos, 4.5, dt);

    // Style points for clean strokes
    if (tracked.newStrokes > 0) {
      score += tracked.newStrokes * STROKE_STYLE_POINTS;
      const enteredTurbo = state.swimSpeed < SWIM_TURBO_SPEED && swimSpeed >= SWIM_TURBO_SPEED;
      if (enteredTurbo || tracker.cleanStrokes % 5 === 0) {
        pushUnique(events, "rep");
      }
    }

    const worldSpeed = (0.22 + swimSpeed * 0.44) * (stumbleSec > 0 ? 0.5 : 1);
    if (chaseActive) {
      scrollOffset += worldSpeed * dt;
      distanceMeters += worldSpeed * 18 * dt;
    }

    const dz = chaseActive ? worldSpeed * dt : 0;

    // Advance gems & resolve pickups (frozen while paused out of frame)
    const gems: SwimGem[] = [];
    for (const gem of state.gems) {
      const z = gem.z + dz;
      if (z > GONE_Z) continue;
      if (
        chaseActive &&
        !gem.collected &&
        z >= HIT_Z_MIN &&
        z <= HIT_Z_MAX &&
        Math.abs(lanePos - gem.lane) < GEM_LANE_TOL
      ) {
        reps += 1;
        combo += 1;
        maxCombo = Math.max(maxCombo, combo);
        const comboMult = Math.min(3, 1 + Math.floor(combo / 4));
        const turboMult = swimSpeed >= SWIM_TURBO_SPEED ? 1.5 : 1;
        score += Math.round(GEM_BASE_POINTS[gem.kind] * comboMult * turboMult);
        celebrateSec = CELEBRATE_SEC;
        pushUnique(events, "star");
        if (combo % 5 === 0) pushUnique(events, "combo");
        particles = appendParticles(
          particles,
          spawnBurst(rng, laneToScreenX(gem.lane), 0.78, GEM_COLORS[gem.kind], input.reducedMotion),
        );
        continue;
      }
      gems.push({ ...gem, z });
    }

    // Advance obstacles & resolve collisions (frozen while paused out of frame)
    const obstacles: CrocObstacle[] = [];
    for (const obs of state.obstacles) {
      const z = obs.z + dz;
      if (z > GONE_Z) continue;
      let hit = obs.hit;
      if (
        chaseActive &&
        !hit &&
        invulnerableSec <= 0 &&
        z >= HIT_Z_MIN &&
        z <= HIT_Z_MAX &&
        Math.abs(lanePos - obs.lane) < OBSTACLE_LANE_TOL
      ) {
        hit = true;
        stumbleSec = STUMBLE_SEC;
        combo = 0;
        swimSpeed = Math.min(swimSpeed, STUMBLE_SPEED);
        tracker = { ...tracker, swimSpeed };
        const lunge = obs.kind === "baby_croc" ? BABY_CROC_LUNGE : LOG_ROCK_LUNGE;
        crocGap = Math.max(0, crocGap - lunge);
        pushUnique(events, "bonk");
        particles = appendParticles(
          particles,
          spawnBurst(rng, laneToScreenX(obs.lane), 0.78, SPLASH_COLORS, input.reducedMotion),
        );
      }
      obstacles.push({ ...obs, z, hit });
    }

    // Chaser crocodile gap physics: stays far back during intro and normal cruise; only closes in when really slowing down (< 0.30)
    if (chaseActive && introSec <= 0) {
      if (swimSpeed >= CROC_RECOVER_THRESHOLD) {
        crocGap = Math.min(1, crocGap + (swimSpeed - CROC_RECOVER_THRESHOLD) * CROC_WIDEN_RATE * dt);
      } else if (swimSpeed < CROC_SLOW_THRESHOLD) {
        crocGap = Math.max(0, crocGap - (CROC_SLOW_THRESHOLD - swimSpeed) * CROC_DRAIN_RATE * dt);
      }

      if (crocGap > 0 && crocGap < CROC_DANGER_GAP && invulnerableSec <= 0 && warningCooldownSec <= 0) {
        pushUnique(events, "warning");
        warningCooldownSec = WARNING_COOLDOWN_SEC;
      }

      if (crocGap <= 0 && invulnerableSec <= 0) {
        hearts = Math.max(0, hearts - 1);
        combo = 0;
        chompSec = CHOMP_ANIM_SEC;
        invulnerableSec = CROC_SHIELD_SEC;
        crocGap = ESCAPE_CROC_GAP;
        swimSpeed = Math.max(swimSpeed, ESCAPE_MIN_SPEED);
        tracker = { ...tracker, swimSpeed };
        pushUnique(events, "bonk");
        particles = appendParticles(
          particles,
          spawnBurst(rng, laneToScreenX(lanePos), 0.72, SPLASH_COLORS, input.reducedMotion),
        );
        if (hearts === 0) {
          ended = true;
          pushUnique(events, "complete");
        }
      }
    }

    // Spawn solvable obstacle & gem waves after the opening intro finishes
    if (!ended && chaseActive && introSec <= 0) {
      nextWaveIn -= dz;
      if (nextWaveIn <= 0) {
        const wave = spawnWave(rng, nextEntityId, distanceMeters, targetLane);
        obstacles.push(...wave.obstacles);
        gems.push(...wave.gems);
        nextEntityId = wave.nextId;
        nextWaveIn = wave.nextWaveIn;
      }
    }

    // Choose clearest kid-friendly prompt (<10 yrs)
    let prompt = PROMPT_READY;
    if (ended) prompt = PROMPT_DONE;
    else if (!chaseActive) prompt = PROMPT_FRAME;
    else if (introSec > 0) prompt = PROMPT_INTRO;
    else if (chompSec > 0 || invulnerableSec > 0) prompt = PROMPT_CHOMP;
    else if (crocGap < CROC_DANGER_GAP) prompt = PROMPT_DANGER;
    else if (stumbleSec > 0) prompt = PROMPT_STUMBLE;
    else if (tracker.formCue) prompt = tracker.formCue;
    else if (swimSpeed < CROC_SLOW_THRESHOLD) prompt = PROMPT_NEED_SWIM;
    else if (swimSpeed >= SWIM_TURBO_SPEED) prompt = PROMPT_TURBO;
    else if (celebrateSec > 0) prompt = PROMPT_NICE;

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
        stumbleSec,
        celebrateSec,
        chompSec,
        introSec,
        crocGap,
        crocLanePos,
        lanePos,
        targetLane,
        swimSpeed,
        activeStyle: tracker.activeStyle,
        cleanStrokes: tracker.cleanStrokes,
        distanceMeters,
        scrollOffset,
        unseenSec,
        playerVisible,
        warningCooldownSec,
        obstacles,
        gems,
        nextWaveIn,
        nextEntityId,
        tracker,
        rngSeed: rng.seed,
      },
      events,
    };
  },

  summarize(state: CrocSwimState, elapsedSec: number) {
    const stars = starsForReps(state.reps, 12, 25);
    const honest = honestElapsedSec(elapsedSec);
    const meters = Math.round(state.distanceMeters);
    const base = {
      gameId: "kids_croc_swim" as const,
      score: state.score,
      reps: state.reps,
      maxCombo: state.maxCombo,
      stars,
      elapsedSec: honest,
      durationMin: roundDurationMin(honest),
    };
    if (state.reps === 0 && state.cleanStrokes === 0) {
      return {
        ...base,
        headline: "Warm-up splash complete",
        detail: "Step back so we can see your head and arms, then swim big Freestyle or Breaststroke strokes to catch gems!",
      };
    }
    const praise = stars === 3 ? "river champion!" : stars === 2 ? "awesome swim!" : "great splash!";
    return {
      ...base,
      headline: `${countLabel(state.reps, "gem", "gems")} caught — ${praise}`,
      detail: `${countLabel(state.reps, "gem", "gems")} caught, ${countLabel(state.cleanStrokes, "clean stroke", "clean strokes")}, and ${meters}m swum in ${formatElapsed(honest)}!`,
    };
  },
};
