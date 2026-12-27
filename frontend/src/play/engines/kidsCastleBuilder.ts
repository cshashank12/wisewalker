import type { BaseGameState, BuddyId, GameEngine, GameSoundEvent, GameStartConfig, GameStepInput } from "../types";
import {
  DEFAULT_SEED,
  appendParticles,
  clamp,
  clampDt,
  countLabel,
  createRng,
  formatElapsed,
  honestElapsedSec,
  roundDurationMin,
  spawnBurst,
  stepParticles,
  usablePoint,
} from "./engineUtils";

function dist(a: { x: number; y: number }, b: { x: number; y: number }): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export interface CastleLevelConfig {
  level: 1 | 2 | 3 | 4 | 5;
  name: string;
  goalBlocks: number;
  speed: number;
  spawnIntervalSec: number;
  cloudChance: number;
  crownChance: number;
  squallChance: number;
  swayAmp: number;
  palette: readonly string[];
}

export const CASTLE_LEVELS: readonly CastleLevelConfig[] = [
  {
    level: 1,
    name: "Cottage Tower",
    goalBlocks: 4,
    speed: 0.19,
    spawnIntervalSec: 1.05,
    cloudChance: 0,
    crownChance: 0,
    squallChance: 0,
    swayAmp: 0,
    palette: ["#F59E0B", "#FB923C", "#FBBF24", "#34D399"],
  },
  {
    level: 2,
    name: "Garden Keep",
    goalBlocks: 5,
    speed: 0.24,
    spawnIntervalSec: 0.95,
    cloudChance: 0.24,
    crownChance: 0.1,
    squallChance: 0,
    swayAmp: 0,
    palette: ["#10B981", "#38BDF8", "#FBBF24", "#FB7185"],
  },
  {
    level: 3,
    name: "Windy Fortress",
    goalBlocks: 6,
    speed: 0.28,
    spawnIntervalSec: 0.86,
    cloudChance: 0.26,
    crownChance: 0.18,
    squallChance: 0,
    swayAmp: 0.045,
    palette: ["#38BDF8", "#6366F1", "#F59E0B", "#34D399"],
  },
  {
    level: 4,
    name: "Cloud Citadel",
    goalBlocks: 7,
    speed: 0.33,
    spawnIntervalSec: 0.78,
    cloudChance: 0.26,
    crownChance: 0.2,
    squallChance: 0.2,
    swayAmp: 0.055,
    palette: ["#8B5CF6", "#38BDF8", "#F472B6", "#FACC15"],
  },
  {
    level: 5,
    name: "Rainbow Royal Palace",
    goalBlocks: 8,
    speed: 0.37,
    spawnIntervalSec: 0.72,
    cloudChance: 0.28,
    crownChance: 0.24,
    squallChance: 0.22,
    swayAmp: 0.06,
    palette: ["#FB7185", "#FACC15", "#34D399", "#38BDF8", "#A78BFA"],
  },
];

export type CastleDropKind = "block" | "crown" | "cloud" | "squall";

export interface CastleDropItem {
  id: string;
  kind: CastleDropKind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  color: string;
  swayAmp: number;
  swayPhase: number;
  ageSec: number;
}

export interface CastleBuilderState extends BaseGameState<"kids_castle_builder"> {
  buddy: BuddyId;
  level: 1 | 2 | 3 | 4 | 5;
  levelName: string;
  maxLevelReached: 1 | 2 | 3 | 4 | 5;
  blocksInLevel: number;
  goalBlocks: number;
  palacesBuilt: number;
  hearts: number;
  maxHearts: number;
  invulnerableSec: number;
  celebrateSec: number;
  bonkSec: number;
  levelUpBannerSec: number;
  levelUpText: string;
  playerX: number;
  playerY: number;
  items: CastleDropItem[];
  spawnTimerSec: number;
  nextItemId: number;
  rngSeed: number;
}

const MAX_HEARTS = 5;
const MAX_ITEMS = 6;
const HAND_REACH = 0.06;
const HEAD_RADIUS = 0.075;
const LEVEL_UP_BANNER_SEC = 2.2;
const SHIELD_SEC = 1.2;
const CELEBRATE_PALETTE = ["#FACC15", "#FB7185", "#38BDF8", "#34D399", "#A78BFA", "#FFFFFF"] as const;
const BONK_PALETTE = ["#A78BFA", "#7C3AED", "#FFFFFF"] as const;

function levelConfig(level: number): CastleLevelConfig {
  const index = clamp(Math.floor(level) - 1, 0, CASTLE_LEVELS.length - 1);
  return CASTLE_LEVELS[index]!;
}

export const kidsCastleBuilderEngine: GameEngine<CastleBuilderState> = {
  id: "kids_castle_builder",

  createInitialState(config: GameStartConfig): CastleBuilderState {
    const rng = createRng(config.seed ?? DEFAULT_SEED);
    const first = CASTLE_LEVELS[0]!;
    return {
      kind: "kids_castle_builder",
      ended: false,
      score: 0,
      reps: 0,
      combo: 0,
      maxCombo: 0,
      particles: [],
      prompt: `Level 1 · ${first.name}! Catch falling blocks with your hands to build your castle!`,
      buddy: config.buddy ?? "sparky",
      level: 1,
      levelName: first.name,
      maxLevelReached: 1,
      blocksInLevel: 0,
      goalBlocks: first.goalBlocks,
      palacesBuilt: 0,
      hearts: MAX_HEARTS,
      maxHearts: MAX_HEARTS,
      invulnerableSec: 0,
      celebrateSec: 0,
      bonkSec: 0,
      levelUpBannerSec: 0,
      levelUpText: "",
      playerX: 0.5,
      playerY: 0.28,
      items: [],
      spawnTimerSec: 0.25,
      nextItemId: 1,
      rngSeed: rng.seed,
    };
  },

  step(state: CastleBuilderState, input: GameStepInput): { state: CastleBuilderState; events: GameSoundEvent[] } {
    if (state.ended) return { state, events: [] };

    const dt = clampDt(input.dtSec);
    const events: GameSoundEvent[] = [];
    const rng = createRng(state.rngSeed);

    let particles = stepParticles(state.particles, dt, input.reducedMotion);
    let level = state.level;
    let maxLevelReached = state.maxLevelReached;
    let blocksInLevel = state.blocksInLevel;
    let palacesBuilt = state.palacesBuilt;
    let hearts = state.hearts;
    let invulnerableSec = Math.max(0, state.invulnerableSec - dt);
    let celebrateSec = Math.max(0, state.celebrateSec - dt);
    let bonkSec = Math.max(0, state.bonkSec - dt);
    let levelUpBannerSec = Math.max(0, state.levelUpBannerSec - dt);
    let levelUpText = levelUpBannerSec > 0 ? state.levelUpText : "";
    let reps = state.reps;
    let score = state.score;
    let combo = state.combo;
    let maxCombo = state.maxCombo;
    let prompt = state.prompt;
    let spawnTimerSec = state.spawnTimerSec - dt;
    let nextItemId = state.nextItemId;
    let ended = false;

    const pose = input.pose;
    const head = usablePoint(pose?.head ?? pose?.nose);
    const sc = usablePoint(pose?.shoulderCenter);
    const leftHand = usablePoint(pose?.leftHand ?? pose?.leftWrist);
    const rightHand = usablePoint(pose?.rightHand ?? pose?.rightWrist);
    const hands = [leftHand, rightHand].filter((p): p is NonNullable<typeof p> => p !== null);

    const playerX = head ? clamp(head.x, 0.14, 0.86) : sc ? clamp(sc.x, 0.14, 0.86) : state.playerX;
    const playerY = head ? clamp(head.y, 0.12, 0.72) : state.playerY;

    const surviving: CastleDropItem[] = [];

    for (const item of state.items) {
      const nextAge = item.ageSec + dt;
      const swayDx = item.swayAmp > 0 ? Math.cos(nextAge * 3 + item.swayPhase) * item.swayAmp * dt * 2.4 : 0;
      const nx = item.x + item.vx * dt + swayDx;
      const ny = item.y + item.vy * dt;

      if (ny > 1.08 || nx < -0.15 || nx > 1.15) continue;

      if (item.kind === "block" || item.kind === "crown") {
        const hitHand = hands.find((h) => dist(h, { x: nx, y: ny }) <= item.radius + HAND_REACH);
        if (hitHand) {
          reps += 1;
          blocksInLevel += 1;
          combo += 1;
          maxCombo = Math.max(maxCombo, combo);
          const mult = Math.min(4, combo);
          score += item.kind === "crown" ? 35 * mult : (15 + level * 5) * mult;
          celebrateSec = 0.75;
          events.push(item.kind === "crown" ? "star" : "pop");
          particles = appendParticles(
            particles,
            spawnBurst(rng, nx, ny, [item.color, "#FEF08A", "#FFFFFF"], input.reducedMotion),
          );

          const activeCfg = levelConfig(level);
          if (blocksInLevel >= activeCfg.goalBlocks) {
            blocksInLevel = 0;
            hearts = Math.min(state.maxHearts, hearts + 1);
            celebrateSec = 1.4;
            levelUpBannerSec = LEVEL_UP_BANNER_SEC;
            events.push("combo", "star");
            particles = appendParticles(particles, spawnBurst(rng, 0.5, 0.32, CELEBRATE_PALETTE, input.reducedMotion));

            if (level < 5) {
              level = (level + 1) as 1 | 2 | 3 | 4 | 5;
              maxLevelReached = Math.max(maxLevelReached, level) as 1 | 2 | 3 | 4 | 5;
              const nextCfg = levelConfig(level);
              score += 50 * level;
              levelUpText = `Level ${level} · ${nextCfg.name}!`;
              prompt = `Level Up! Welcome to Level ${level} · ${nextCfg.name}!`;
            } else {
              palacesBuilt += 1;
              score += 250;
              levelUpText = `Royal Palace #${palacesBuilt} Complete!`;
              prompt = `Incredible! Royal Palace #${palacesBuilt} built — keep stacking for more crowns!`;
            }
          } else {
            const leftToGo = activeCfg.goalBlocks - blocksInLevel;
            prompt =
              item.kind === "crown"
                ? `Golden Crown bonus! ${leftToGo} more ${leftToGo === 1 ? "block" : "blocks"} to level up!`
                : `Great catch! ${leftToGo} more ${leftToGo === 1 ? "block" : "blocks"} for the next level!`;
          }
          continue;
        }
      } else {
        // Hazard: storm cloud (hands or head) or horizontal rain squall (head)
        const hitByHand =
          item.kind === "cloud" && hands.some((h) => dist(h, { x: nx, y: ny }) <= item.radius + HAND_REACH * 0.7);
        const hitByHead =
          head !== null && dist(head, { x: nx, y: ny }) <= item.radius + HEAD_RADIUS;

        if (hitByHand || hitByHead) {
          if (invulnerableSec <= 0) {
            hearts = Math.max(0, hearts - 1);
            combo = 0;
            bonkSec = 0.85;
            invulnerableSec = SHIELD_SEC;
            events.push("bonk");
            particles = appendParticles(particles, spawnBurst(rng, nx, ny, BONK_PALETTE, input.reducedMotion));
            if (hearts <= 0) {
              ended = true;
              prompt = `Great building! You reached Level ${maxLevelReached} · ${levelConfig(maxLevelReached).name}!`;
            } else {
              prompt =
                item.kind === "squall"
                  ? "Whoosh! Duck or lean past the rain squalls!"
                  : "Oops, stormy cloud! Catch bright blocks and dodge purple clouds!";
            }
          }
          continue;
        }
      }

      surviving.push({ ...item, x: nx, y: ny, ageSec: nextAge });
    }

    // Spawn next item according to current level's pacing
    const currentCfg = levelConfig(level);
    if (!ended && spawnTimerSec <= 0 && surviving.length < MAX_ITEMS) {
      spawnTimerSec = currentCfg.spawnIntervalSec * (0.85 + rng.next() * 0.3);
      const roll = rng.next();
      let kind: CastleDropKind = "block";
      if (roll < currentCfg.squallChance) kind = "squall";
      else if (roll < currentCfg.squallChance + currentCfg.cloudChance) kind = "cloud";
      else if (roll < currentCfg.squallChance + currentCfg.cloudChance + currentCfg.crownChance) kind = "crown";

      if (kind === "squall") {
        const fromLeft = rng.next() < 0.5;
        surviving.push({
          id: `castle-${nextItemId}`,
          kind: "squall",
          x: fromLeft ? -0.05 : 1.05,
          y: 0.16 + rng.next() * 0.14,
          vx: (fromLeft ? 1 : -1) * (0.28 + level * 0.03),
          vy: 0,
          radius: 0.06,
          color: "#6366F1",
          swayAmp: 0,
          swayPhase: 0,
          ageSec: 0,
        });
      } else {
        const color =
          kind === "crown"
            ? "#FACC15"
            : kind === "cloud"
              ? "#7C3AED"
              : currentCfg.palette[Math.floor(rng.next() * currentCfg.palette.length)] ?? "#F59E0B";
        surviving.push({
          id: `castle-${nextItemId}`,
          kind,
          x: 0.16 + rng.next() * 0.68,
          y: -0.06,
          vx: 0,
          vy: currentCfg.speed * (kind === "crown" ? 1.12 : 0.92 + rng.next() * 0.2),
          radius: kind === "crown" ? 0.058 : 0.066,
          color,
          swayAmp: kind === "cloud" ? currentCfg.swayAmp * 0.6 : currentCfg.swayAmp,
          swayPhase: rng.next() * Math.PI * 2,
          ageSec: 0,
        });
      }
      nextItemId += 1;
    }

    return {
      state: {
        ...state,
        ended,
        level,
        levelName: currentCfg.name,
        maxLevelReached,
        blocksInLevel,
        goalBlocks: currentCfg.goalBlocks,
        palacesBuilt,
        hearts,
        invulnerableSec,
        celebrateSec,
        bonkSec,
        levelUpBannerSec,
        levelUpText,
        playerX,
        playerY,
        items: surviving,
        spawnTimerSec,
        nextItemId,
        reps,
        score,
        combo,
        maxCombo,
        particles,
        prompt,
        rngSeed: rng.seed,
      },
      events,
    };
  },

  summarize(state: CastleBuilderState, elapsedSec: number) {
    const cleanElapsed = honestElapsedSec(elapsedSec);
    const stars: 1 | 2 | 3 =
      state.maxLevelReached >= 3 || state.reps >= 15
        ? 3
        : state.maxLevelReached >= 2 || state.reps >= 6
          ? 2
          : 1;
    const reachedName = levelConfig(state.maxLevelReached).name;
    return {
      gameId: "kids_castle_builder",
      score: state.score,
      reps: state.reps,
      maxCombo: state.maxCombo,
      stars,
      elapsedSec: cleanElapsed,
      durationMin: roundDurationMin(cleanElapsed),
      headline:
        state.reps === 0
          ? "Ready to stack your Sky Castle!"
          : `Level ${state.maxLevelReached} · ${reachedName}! ${countLabel(state.reps, "block", "blocks")} stacked`,
      detail:
        state.reps === 0
          ? "Wave both hands to catch falling castle blocks and climb through all 5 magical levels!"
          : `You built for ${formatElapsed(cleanElapsed)}, reached Level ${state.maxLevelReached} (${reachedName}), and scored ${state.score} points!`,
    };
  },
};
