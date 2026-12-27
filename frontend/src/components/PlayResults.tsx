import { PartyPopper, Star } from "lucide-react";
import { useEffect, useId, useRef, useState, type CSSProperties } from "react";
import { Link } from "react-router-dom";

import { apiClient } from "../api/client";
import { friendlyMessage } from "../api/errors";
import type { DailyWindow, ExerciseLog, TimingTag } from "../api/types";
import { formatKcal, formatMinutes, formatPlayClock, newPlayLogId } from "../lib/playFormat";
import { inferCurrentTimingTag, timingLabel } from "../lib/dayPlan";
import type { PlayGameDefinition } from "../play/catalog";
import type { GameId, GameResultSummary } from "../play/types";
import { GlassButton } from "./GlassPrimitives";
import { MuralPicture } from "./MuralPicture";

/** Everything the results card needs about the round that just ended. Fixed at the moment the round ends. */
export interface PlayRoundResult {
  summary: GameResultSummary;
  /** Seconds of real, unpaused play. */
  elapsedSec: number;
  /** Played minutes to the nearest 0.1, never below 0.1. This is what gets saved. */
  durationMin: number;
}

export interface PlayResultsProps {
  game: PlayGameDefinition;
  result: PlayRoundResult;
  /** Needed for the calorie estimate; without it the estimate is simply left out. */
  weightKg: number | null;
  windows: readonly DailyWindow[] | undefined;
  /** Kids games only: the grown-up switched on Family Co-Play before starting, so this play can be saved to their own WalkWise log. */
  familyCoPlay: boolean;
  /** False for guests playing without an account; hides workout logging and offers a sign-in link instead. */
  canSaveToLog?: boolean;
  /**
   * Some or all of the round was played with the keyboard, mouse or touch (Practice Mode), so it measured key presses,
   * not real movement. Such a round is never saved to the WalkWise log and shows no calorie estimate.
   */
  usedPractice: boolean;
  onPlayAgain: () => void;
  onDone: () => void;
  onLogged?: (log: ExerciseLog) => void;
  /** Told when a save starts and ends, so the stage can keep its Close button still while a save is on its way. */
  onSavingChange?: (saving: boolean) => void;
}

const TIMING_CHOICES: readonly TimingTag[] = ["post_breakfast", "post_lunch", "desk_break", "post_dinner", "fasted", "other"];
const CONFETTI_PIECES = 10;

export const REP_LABEL: Record<GameId, string> = {
  adult_lantern_walk: "Lanterns lit",
  kids_buddy_says: "Sequences copied",
  kids_family_mural: "Strokes painted",
  adult_squats: "Squats",
  adult_high_knees: "Knee lifts",
  adult_overhead_tap: "Orbs popped",
  adult_side_step: "Side steps",
  adult_boxing_jabs: "Jabs landed",
  adult_butterfly_press: "Chest openers",
  adult_posture_stretch: "Side stretches",
  adult_posture_squat_form: "Clean squats",
  adult_posture_wall_angel: "Wall angels",
  adult_posture_shoulder_press: "Clean presses",
  adult_posture_neck_alignment: "Posture holds",
  adult_posture_tree_balance: "Balance holds",
  adult_yoga_seated_sun: "Sun salutes",
  adult_yoga_seated_crescent: "Side arches",
  adult_yoga_chair_flow: "Yoga poses",
  adult_yoga_warrior_two: "Warrior holds",
  adult_yoga_goddess_star: "Goddess flows",
  adult_yoga_basic_flow: "Yoga poses",
  kids_dodge_balls: "Balls dodged",
  kids_buddy_jump: "Jumps",
  kids_bubble_pop: "Bubbles popped",
  kids_star_catcher: "Stars caught",
  kids_balloon_boop: "Balloon boops",
  kids_yoga_seated_buddies: "Animal poses",
  kids_yoga_nature_poses: "Nature poses",
  kids_castle_builder: "Blocks stacked",
  kids_croc_swim: "Gems caught",
};

type SaveStatus = "idle" | "saving" | "failed" | "saved";

/**
 * The celebration after a round. Camera rounds of adult games, and of kids games a grown-up is co-playing, can be saved
 * to the WalkWise log with the honest time played. A kid's solo round only ever lives on this device, and a Practice
 * Mode round (keyboard, mouse or touch) is never saved, so nothing here is sent for either.
 */
export function PlayResults({
  game,
  result,
  weightKg,
  windows,
  familyCoPlay,
  canSaveToLog = true,
  usedPractice,
  onPlayAgain,
  onDone,
  onLogged,
  onSavingChange,
}: PlayResultsProps) {
  const titleId = useId();
  const timingQuestionId = useId();
  const isKids = game.mode === "kids";
  const forGrownUpLog = !isKids || familyCoPlay;
  const saveable = !usedPractice && forGrownUpLog;

  const [timing, setTiming] = useState<TimingTag>(() => inferCurrentTimingTag(windows));
  // One id for the whole round, so a retry after a lost reply can never count the workout twice.
  const [externalEventId] = useState(newPlayLogId);
  const [status, setStatus] = useState<SaveStatus>("idle");
  const [saveError, setSaveError] = useState<string | null>(null);
  const savingRef = useRef(false);
  const mountedRef = useRef(true);
  const onLoggedRef = useRef(onLogged);
  onLoggedRef.current = onLogged;
  const onSavingChangeRef = useRef(onSavingChange);
  onSavingChangeRef.current = onSavingChange;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      onSavingChangeRef.current?.(false);
    };
  }, []);

  useEffect(() => {
    onSavingChangeRef.current?.(status === "saving");
  }, [status]);

  const { summary, elapsedSec, durationMin } = result;
  const kcal = saveable && weightKg !== null && weightKg > 0 ? game.approxMet * weightKg * (durationMin / 60) : null;
  // Once a save has been sent, the choices stay as sent: a retry must carry exactly the same workout.
  const locked = status !== "idle";

  async function save() {
    if (savingRef.current || status === "saved") return;
    savingRef.current = true;
    setStatus("saving");
    setSaveError(null);
    try {
      const log = await apiClient.logExercise({
        exercise_slug: game.exercise_slug,
        exercise_name: game.exercise_name,
        category: game.category,
        duration_min: durationMin,
        speed_kmh: null,
        cadence_spm: null,
        timing_tag: timing,
        external_event_id: externalEventId,
      });
      if (mountedRef.current) setStatus("saved");
      onLoggedRef.current?.(log);
    } catch (error) {
      if (mountedRef.current) {
        setSaveError(friendlyMessage(error));
        setStatus("failed");
      }
    } finally {
      savingRef.current = false;
    }
  }

  return (
    <section className="play-results" aria-label="Round results">
      <div className="timer-celebration-badge play-results-badge" aria-hidden="true">
        {Array.from({ length: CONFETTI_PIECES }, (_, index) => (
          <i key={index} className="timer-confetti" style={{ "--angle": `${(360 / CONFETTI_PIECES) * index}deg` } as CSSProperties} />
        ))}
        <PartyPopper size={34} />
      </div>

      <div className="stack-tight play-results-head">
        <p className="eyebrow">Round complete</p>
        <h3 id={titleId}>{summary.headline}</h3>
        <p className="text-muted">{summary.detail}</p>
        {summary.mural && <MuralPicture progress={summary.mural} />}
        <div className="play-stars" role="img" aria-label={`${summary.stars} of 3 stars`}>
          {[1, 2, 3].map((index) => (
            <Star key={index} size={34} strokeWidth={2} aria-hidden="true" className={index <= summary.stars ? "play-star play-star--on" : "play-star"} />
          ))}
        </div>
      </div>

      <dl className="play-stats">
        <div className="play-stat">
          <dt>Active time</dt>
          <dd>{formatPlayClock(elapsedSec)}</dd>
          <small>{`${formatMinutes(durationMin)} min`}</small>
        </div>
        {!summary.mural && <div className="play-stat">
          <dt>Score</dt>
          <dd>{summary.score}</dd>
        </div>}
        <div className="play-stat">
          <dt>{REP_LABEL[game.id]}</dt>
          <dd>{summary.reps}</dd>
        </div>
        {kcal !== null ? (
          <div className="play-stat play-stat--wide">
            <dt>Energy</dt>
            <dd>{`About ${formatKcal(kcal)} kcal`}</dd>
          </div>
        ) : null}
      </dl>

      {saveable && canSaveToLog ? (
        <div className="play-save stack-tight">
          <p id={timingQuestionId} className="moves-question">
            When did you play?
          </p>
          <div role="group" aria-labelledby={timingQuestionId} className="pace-pills">
            {TIMING_CHOICES.map((choice) => (
              <button key={choice} type="button" className="pace-pill" aria-pressed={timing === choice} disabled={locked} onClick={() => setTiming(choice)}>
                {timingLabel(choice)}
              </button>
            ))}
          </div>

          {status === "failed" ? (
            <p className="form-alert" role="alert">
              {`We couldn't save just yet. ${saveError ?? ""} Your round is safe, so try again whenever you're ready.`}
            </p>
          ) : null}
          {status === "saved" ? (
            <p className="notice-bar" role="status">
              Saved to your WalkWise day — nice work!
            </p>
          ) : (
            <div>
              <GlassButton onClick={() => void save()} disabled={status === "saving"}>
                {status === "saving" ? "Saving…" : status === "failed" ? "Try Saving Again" : "Save to WalkWise"}
              </GlassButton>
            </div>
          )}
        </div>
      ) : saveable ? (
        <div className="play-save stack-tight">
          <p className="text-muted">
            Playing without an account — your round stays fun and private on this device. Sign in to save moves to your WalkWise log.
          </p>
          <div>
            <Link to="/auth" className="glass-btn glass-btn-secondary">
              Sign In to Save
            </Link>
          </div>
        </div>
      ) : forGrownUpLog ? (
        <div className="play-save stack-tight">
          <p className="text-muted">
            Practice round — keyboard & mouse play doesn't count toward your WalkWise log. Turn on your camera next time to track and save your real
            movement!
          </p>
        </div>
      ) : (
        <div className="play-save stack-tight">
          <p className="text-muted">
            Your stars are saved on this device only. Grown-ups can turn on Family Co-Play on the Play screen before starting a round to save it to their WalkWise log.
          </p>
        </div>
      )}

      <div className="cluster play-results-actions">
        <GlassButton variant="secondary" onClick={onPlayAgain} disabled={status === "saving"}>
          Play Again
        </GlassButton>
        <GlassButton onClick={onDone} disabled={status === "saving"}>
          Back to Play
        </GlassButton>
      </div>
    </section>
  );
}
