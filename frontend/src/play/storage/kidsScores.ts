import type { KidsGameId } from "../types";
import type { FaceGameId } from "../face/faceGames";

export const KIDS_SCORES_STORAGE_KEY = "walkwise_kids_scores_v1";

type KidsScoreId = KidsGameId | Exclude<FaceGameId, "firefly_garden">;
const EMPTY_SCORES: Record<KidsScoreId, number> = {
  kids_buddy_says: 0, kids_family_mural: 0,
  kids_dodge_balls: 0, kids_buddy_jump: 0, kids_bubble_pop: 0, kids_star_catcher: 0, kids_balloon_boop: 0,
  kids_yoga_seated_buddies: 0, kids_yoga_nature_poses: 0, kids_castle_builder: 0, kids_croc_swim: 0,
  silent_sound_studio: 0, eyebrow_elevator: 0, mirror_mischief: 0,
};
export const KIDS_GAME_IDS = Object.keys(EMPTY_SCORES) as readonly KidsScoreId[];

const MAX_STARS_PER_ROUND = 3;

/** Kids' solo stars and high scores. They live only in this browser and are never sent to the server. */
export interface KidsScoreBoard {
  totalStars: number;
  bestScores: Record<KidsScoreId, number>;
  bestStars: Record<KidsScoreId, number>;
}

function emptyBoard(): KidsScoreBoard {
  return {
    totalStars: 0,
    bestScores: { ...EMPTY_SCORES },
    bestStars: { ...EMPTY_SCORES },
  };
}

function wholeNumber(value: unknown, max = Number.MAX_SAFE_INTEGER): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return 0;
  return Math.min(Math.floor(value), max);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function storage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/** Reads the saved shelf. Missing, corrupted or hand-edited data falls back to zeros instead of throwing. */
export function readKidsScores(): KidsScoreBoard {
  const board = emptyBoard();
  let parsed: unknown;
  try {
    parsed = JSON.parse(storage()?.getItem(KIDS_SCORES_STORAGE_KEY) ?? "null");
  } catch {
    return board;
  }
  if (!isRecord(parsed)) return board;

  board.totalStars = wholeNumber(parsed.totalStars);
  const scores = isRecord(parsed.bestScores) ? parsed.bestScores : {};
  const stars = isRecord(parsed.bestStars) ? parsed.bestStars : {};
  for (const id of KIDS_GAME_IDS) {
    board.bestScores[id] = wholeNumber(scores[id]);
    board.bestStars[id] = wholeNumber(stars[id], MAX_STARS_PER_ROUND);
  }
  return board;
}

/** Adds a finished round: keeps the best score and best stars for the game and adds the round's stars to the total. */
export function recordKidsGameResult(gameId: KidsScoreId, score: number, stars: number): KidsScoreBoard {
  const board = readKidsScores();
  const earned = wholeNumber(stars, MAX_STARS_PER_ROUND);

  board.totalStars += earned;
  board.bestScores[gameId] = Math.max(board.bestScores[gameId], wholeNumber(score));
  board.bestStars[gameId] = Math.max(board.bestStars[gameId], earned);

  try {
    storage()?.setItem(KIDS_SCORES_STORAGE_KEY, JSON.stringify(board));
  } catch {
    // Private browsing or a full disk: the round still counts for this visit.
  }
  return board;
}
