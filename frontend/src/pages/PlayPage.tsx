import { Play, Star } from "lucide-react";
import { useCallback, useEffect, useId, useState, type KeyboardEvent } from "react";

import { apiClient, formatLocalClock } from "../api/client";
import type { GuidanceToday } from "../api/types";
import { BuddyPortrait, GamePreview } from "../components/PlayArt";
import { GlassButton, GlassCard } from "../components/GlassPrimitives";
import { PlayStageModal } from "../components/PlayStageModal";
import { formatMinutes } from "../lib/playFormat";
import { trackEvent } from "../lib/analytics";
import { CARTOON_BUDDIES, FACE_GAMES, PLAY_GAMES, getPlayGame, isFaceGame, type ArcadeGame } from "../play/catalog";
import { KIDS_GAME_IDS, readKidsScores, type KidsScoreBoard } from "../play/storage/kidsScores";
import { requestStageFullscreen } from "../play/useFullscreenStage";
import type { BuddyId, PlayMode } from "../play/types";

const ADULT_DURATIONS_SEC = [60, 120, 180] as const;
const KIDS_DURATIONS_SEC = [60, 90, 120, 180] as const;
const ADULT_DEFAULT_SEC = getPlayGame("adult_squats").defaultDurationSec;
const KIDS_DEFAULT_SEC = getPlayGame("kids_dodge_balls").defaultDurationSec;
const DURATION_LABEL: Readonly<Record<number, string>> = { 60: "1 min", 90: "1.5 min (90s)", 120: "2 min", 180: "3 min" };
const MAX_STARS = 3;

interface ActiveRound {
  game: ArcadeGame;
  launcher: HTMLButtonElement;
  audience: PlayMode;
  durationSec: number;
  buddy: BuddyId;
  familyCoPlay: boolean;
  /** Changes with every launch, so a new round always starts a fresh stage. */
  launch: number;
}

function StarRow({ count, label }: { count: number; label: string }) {
  return (
    <span className="star-row" role="img" aria-label={label}>
      {Array.from({ length: MAX_STARS }, (_, index) => (
        <Star key={index} size={16} strokeWidth={2} aria-hidden="true" className={index < count ? "play-star play-star--on" : "play-star"} />
      ))}
    </span>
  );
}

type PlayFilter = "all" | "seated" | "posture" | "yoga" | "face";

export interface PlayPageProps {
  /** Whether the visitor is signed in with a profile and can save rounds to their WalkWise log. */
  canSaveToLog?: boolean;
}

export default function PlayPage({ canSaveToLog = true }: PlayPageProps = {}) {
  const [mode, setMode] = useState<PlayMode>("adult");
  const [filter, setFilter] = useState<PlayFilter>("all");
  const [adultDurationSec, setAdultDurationSec] = useState<number>(ADULT_DEFAULT_SEC);
  const [kidsDurationSec, setKidsDurationSec] = useState<number>(KIDS_DEFAULT_SEC);
  const [buddy, setBuddy] = useState<BuddyId>("sparky");
  const [familyCoPlay, setFamilyCoPlay] = useState(false);
  const [scores, setScores] = useState<KidsScoreBoard>(() => readKidsScores());
  const [guidance, setGuidance] = useState<GuidanceToday | null>(null);
  const [active, setActive] = useState<ActiveRound | null>(null);
  const [launches, setLaunches] = useState(0);

  const durationQuestionId = useId();
  const switchHintId = useId();
  const shelfId = useId();

  // Today's plan is only needed to estimate energy and to tag a save with the right part of the day, so skip for guests.
  useEffect(() => {
    if (!canSaveToLog) {
      setGuidance(null);
      return;
    }
    let cancelled = false;
    apiClient
      .getGuidanceToday(formatLocalClock())
      .then((today) => {
        if (!cancelled) setGuidance(today);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [canSaveToLog]);

  const kids = mode === "kids";
  const durationSec = kids ? kidsDurationSec : adultDurationSec;
  const durationChoices = kids ? KIDS_DURATIONS_SEC : ADULT_DURATIONS_SEC;
  const bodyGames = PLAY_GAMES.filter((game) => game.mode === mode);
  const faceGames = Object.values(FACE_GAMES).filter((game) => game.audiences.includes(mode));
  const seatedGames = [...bodyGames.filter((game) => game.seatedFriendly), ...faceGames];
  const postureGames = bodyGames.filter((game) => game.postureFocus);
  const yogaGames = bodyGames.filter((game) => game.yogaFocus);
  const allGames = [...bodyGames, ...faceGames];
  const effectiveFilter: PlayFilter = kids && filter === "posture" ? "all" : filter;
  const games = { all: allGames, face: faceGames, seated: seatedGames, posture: postureGames, yoga: yogaGames }[effectiveFilter];

  const refreshScores = useCallback(() => setScores(readKidsScores()), []);

  function launch(game: ArcadeGame, launcher: HTMLButtonElement) {
    if (!isFaceGame(game)) requestStageFullscreen();
    trackEvent("play_game_start", { game_id: game.id, audience: mode, game_kind: isFaceGame(game) ? "face" : "movement" });
    const next = launches + 1;
    setLaunches(next);
    setActive({ game, launcher, audience: mode, durationSec, buddy, familyCoPlay: kids && canSaveToLog && familyCoPlay, launch: next });
  }

  function closeStage() {
    setActive(null);
    refreshScores();
  }

  function chooseBuddyByKey(event: KeyboardEvent<HTMLDivElement>) {
    const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0;
    if (step === 0) return;
    event.preventDefault();
    const index = CARTOON_BUDDIES.findIndex((entry) => entry.id === buddy);
    const next = CARTOON_BUDDIES[(index + step + CARTOON_BUDDIES.length) % CARTOON_BUDDIES.length];
    if (!next) return;
    setBuddy(next.id);
    event.currentTarget.querySelector<HTMLElement>(`[data-buddy="${next.id}"]`)?.focus();
  }

  return (
    <main className="page-container play-page">
      <header className="stack-tight play-header">
        <p className="eyebrow">Move, play, repeat</p>
        <h1>Play</h1>
        <p className="lead">
          Move with a private coach or take a seated Face Play break. Your camera view stays on your device, and every game also plays with a keyboard.
        </p>
      </header>

      <div role="group" aria-label="Choose who is playing" className="play-mode-switch">
        <button type="button" aria-pressed={!kids} onClick={() => setMode("adult")}>
          <span className="play-mode-title">Adults</span>
          <span className="play-mode-sub">Movement &amp; desk breaks</span>
        </button>
        <button type="button" aria-pressed={kids} onClick={() => setMode("kids")}>
          <span className="play-mode-title">Kids</span>
          <span className="play-mode-sub">Play Arcade</span>
        </button>
      </div>

      <GlassCard className="play-setup stack">
        {effectiveFilter === "face" ? (
          <div className="stack-tight">
            <p className="moves-question">Face Play · 30 or 60 seconds</p>
            <p className="text-muted">Choose a game, then use your camera or play with keys or touch. No microphone or workout log.</p>
          </div>
        ) : (
          <div className="stack-tight">
            <p id={durationQuestionId} className="moves-question">
              How long should a movement round be?
            </p>
            <div role="group" aria-label="Round length" aria-describedby={durationQuestionId} className="pace-pills">
              {durationChoices.map((choice) => (
                <button
                  key={choice}
                  type="button"
                  className="pace-pill"
                  aria-pressed={durationSec === choice}
                  onClick={() => (kids ? setKidsDurationSec(choice) : setAdultDurationSec(choice))}
                >
                  {DURATION_LABEL[choice]}
                </button>
              ))}
            </div>
          </div>
        )}

        {kids ? (
          <>
            <div className="stack-tight">
              <p className="moves-question">Pick your buddy</p>
              <div role="radiogroup" aria-label="Choose your buddy" className="buddy-picker" onKeyDown={chooseBuddyByKey}>
                {CARTOON_BUDDIES.map((entry) => (
                  <button
                    key={entry.id}
                    type="button"
                    role="radio"
                    aria-checked={buddy === entry.id}
                    tabIndex={buddy === entry.id ? 0 : -1}
                    data-buddy={entry.id}
                    className="buddy-option"
                    onClick={() => setBuddy(entry.id)}
                  >
                    <BuddyPortrait buddy={entry.id} size={88} />
                    <span className="buddy-name">{entry.name}</span>
                    <span className="buddy-species">{entry.species}</span>
                  </button>
                ))}
              </div>
            </div>

            {canSaveToLog && effectiveFilter !== "face" && <div className="stack-tight">
              <label className="moves-switch">
                <input
                  type="checkbox"
                  role="switch"
                  checked={familyCoPlay}
                  aria-describedby={switchHintId}
                  onChange={(event) => setFamilyCoPlay(event.target.checked)}
                />
                <span className="moves-switch-track" aria-hidden="true">
                  <span className="moves-switch-thumb" />
                </span>
                <span>Playing together? Save to my WalkWise log</span>
              </label>
              <p id={switchHintId} className="text-muted play-switch-hint">
                Off by default. Only movement games can be saved. Face Play never goes in your log. Kids' stars and high scores stay on this device.
              </p>
            </div>}
          </>
        ) : null}
      </GlassCard>

      {kids ? (
        <GlassCard className="star-shelf stack-tight" role="region" aria-labelledby={shelfId} delay={0.05}>
          <h2 id={shelfId}>Your Star Shelf</h2>
          <p className="star-shelf-total">
            <Star size={22} strokeWidth={2} aria-hidden="true" className="play-star play-star--on" />
            <strong data-testid="star-total">{scores.totalStars}</strong>
            <span>stars collected on this device</span>
          </p>
        </GlassCard>
      ) : null}

      <section className="stack" aria-labelledby={`${shelfId}-games`}>
        <div className="play-games-head">
          <h2 id={`${shelfId}-games`}>{effectiveFilter === "face" ? "Face Play" : kids ? "Kids Play Arcade" : "Adult Play"}</h2>
          <div role="group" aria-label="Filter games" className="pace-pills">
            <button type="button" className="pace-pill" aria-pressed={effectiveFilter === "all"} onClick={() => setFilter("all")}>
              {`All (${allGames.length})`}
            </button>
            <button type="button" className="pace-pill" aria-pressed={effectiveFilter === "face"} onClick={() => setFilter("face")}>
              {`Face Play (${faceGames.length})`}
            </button>
            <button type="button" className="pace-pill" aria-pressed={effectiveFilter === "seated"} onClick={() => setFilter("seated")}>
              {`Seated / Desk (${seatedGames.length})`}
            </button>
            {!kids && postureGames.length > 0 ? (
              <button type="button" className="pace-pill" aria-pressed={effectiveFilter === "posture"} onClick={() => setFilter("posture")}>
                {`Form Coach (${postureGames.length})`}
              </button>
            ) : null}
            {yogaGames.length > 0 ? (
              <button type="button" className="pace-pill" aria-pressed={effectiveFilter === "yoga"} onClick={() => setFilter("yoga")}>
                {`Yoga (${yogaGames.length})`}
              </button>
            ) : null}
          </div>
        </div>
        <ul className="arcade-grid">
          {games.map((game, index) => (
            <GameCard
              key={game.id}
              game={game}
              durationSec={durationSec}
              board={kids ? scores : null}
              delay={index * 0.06}
              onPlay={(launcher) => launch(game, launcher)}
            />
          ))}
        </ul>
      </section>

      {active && isFaceGame(active.game) ? (
        <PlayStageModal key={active.launch} faceGame={active.game} audience={active.audience}
          buddy={active.buddy} launcher={active.launcher} onClose={closeStage} onKidsResult={refreshScores} />
      ) : active && !isFaceGame(active.game) ? (
        <PlayStageModal
          key={active.launch}
          game={active.game}
          durationSec={active.durationSec}
          buddy={active.buddy}
          familyCoPlay={active.familyCoPlay}
          canSaveToLog={canSaveToLog}
          weightKg={guidance?.profile_summary.current_weight_kg ?? null}
          windows={guidance?.daily_windows}
          onClose={closeStage}
          onKidsResult={refreshScores}
        />
      ) : null}
    </main>
  );
}

interface GameCardProps {
  game: ArcadeGame;
  durationSec: number;
  /** The local star shelf, for kids games only. */
  board: KidsScoreBoard | null;
  delay: number;
  onPlay: (launcher: HTMLButtonElement) => void;
}

function GameCard({ game, durationSec, board, delay, onPlay }: GameCardProps) {
  const titleId = useId();
  const face = isFaceGame(game);
  const kidsId = KIDS_GAME_IDS.find((id) => id === game.id) ?? null;
  const bestScore = board && kidsId ? board.bestScores[kidsId] : 0;
  const bestStars = board && kidsId ? board.bestStars[kidsId] : 0;

  return (
    <li>
      <GlassCard className="arcade-card" delay={delay}>
        <div className="arcade-art">
          <GamePreview gameId={game.id} accent={game.accentColor} />
        </div>
        <div className="arcade-body stack-tight">
          <h3 id={titleId}>{game.title}</h3>
          <p className="text-muted">{game.tagline}</p>
          <div className="rec-chips">
            {!face && game.yogaFocus ? <span className="rec-chip rec-chip--yoga">Yoga</span> : null}
            {!face && game.postureFocus && game.mode === "adult" ? <span className="rec-chip rec-chip--posture">Form Coach</span> : null}
            {face || game.seatedFriendly ? <span className="rec-chip rec-chip--seated">Seated</span> : null}
            <span className="rec-chip">{face ? "Face Play" : game.bodyLabel}</span>
            <span className="rec-chip">{face ? "30 or 60 sec" : `${formatMinutes(durationSec / 60)} min round`}</span>
          </div>
          {board && game.id === "kids_family_mural" ? (
            <p className="arcade-best">One shared picture · no competing scores</p>
          ) : board ? (
            <p className="arcade-best">
              {bestScore > 0 || bestStars > 0 ? (
                <>
                  <span>{bestScore > 0 ? `Best: ${bestScore} ${face ? (bestScore === 1 ? "turn" : "turns") : "pts"}` : "Best round"}</span>
                  <StarRow count={bestStars} label={`${bestStars} of ${MAX_STARS} stars`} />
                </>
              ) : (
                <span>No stars yet. Be the first!</span>
              )}
            </p>
          ) : null}
          <div>
            <GlassButton onClick={(event) => onPlay(event.currentTarget)} aria-label={`Play ${game.title}`}>
              <Play size={18} aria-hidden="true" />
              Play
            </GlassButton>
          </div>
        </div>
      </GlassCard>
    </li>
  );
}
