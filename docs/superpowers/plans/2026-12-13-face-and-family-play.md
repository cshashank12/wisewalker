# Face and Family Play Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deliver all seven approved games in WalkWise Play with opt-in facial controls and camera-free alternatives.

**Architecture:** Keep movement games on the existing pose engine and canvas stage. Give face games a separate expression decoder and small round engine, reached from the same hub and modal entry, so face-only rounds cannot go through workout logging. Share one definition per game across audiences.

**Tech Stack:** React, TypeScript, MediaPipe Tasks Vision (existing pinned CDN/WASM), Canvas/SVG, Web Audio, Vitest/Testing Library, Vite.

**Spec:** [Seven-game design](../specs/2026-12-13-face-and-family-play-design.md).

## Global Constraints

- Seven new games, four Face Play titles, `30`- and `60`-second face rounds. Preserve existing movement length choices.
- No microphone, facial recordings, stored gesture sequences, emotion inference, expression-strength scoring, backend changes, or workout/calorie logging for face rounds.
- Practice must work with accessible controls and must not start a camera or load the face model. Camera loss is not neutral input.
- Original graphics, visible instructions and feedback, reduced motion and mute support, local-only kids' scores; preserve the 26 existing games.

## Review Focus

- A held gesture across successive frames must not repeatedly score (tasks 1-2).
- Loss of a face while smiling must not release a firefly (tasks 1-3).
- A camera/model that finishes opening after exit or practice selection must be released (task 3).
- A shared face game opened in the adult tab must not increment the kids' shelf; a co-play face game must not produce a workout (task 3).
- A stationary or held body pose, or a hand jumping straight to the end of a mural stroke, must not advance a turn (task 4).

Paths below are relative to `frontend/`; run npm commands there.

---

### Task 1: On-device expression input

**Files:** Create `src/play/face/faceTracker.ts`, `src/play/face/expressions.ts` and `src/__tests__/playFaceTracker.test.ts`. Reuse the versioned task-library/WASM addresses in `src/play/pose/mediaPipeTracker.ts`.

**Interfaces:** Export `FaceGesture = "oo" | "ee" | "smile" | "brows" | "rest"`, a timestamped sample of normalized blendshape strengths, `loadFaceTracker()` with `detect(video, nowMs)` and `dispose()`, and a stateful `ExpressionDecoder` taking the current game's allowed gestures. Its update returns framing status and an optional newly settled gesture, never synthetic input for a missing face.

- [ ] Red: use supplied frames and a stub landmarker; assert `events === ["smile", "rest"]` for repeated smiles then neutral, `events === []` on loss/reacquisition while smiling, and no "ee" event when the allowed action is smile. Verify video-only model output and disposal.
- [ ] Run `npm test -- src/__tests__/playFaceTracker.test.ts`; confirm missing tracker/behavior, not unrelated failures.
- [ ] Load a pinned face landmarker in VIDEO mode with blendshapes, one active face, GPU with CPU retry. Calibrate neutral on fresh frames, compare relative strengths with a dwell/deadband; after loss require neutral before actions resume. Never substitute the body motion fallback.
- [ ] Rerun the same selector; require PASS. Commit tracker, decoder and tests.

### Task 2: Four face-game rules

**Files:** Create `src/play/face/faceGames.ts` and `src/__tests__/playFaceGames.test.ts`.

**Interfaces:** `FaceGameId` has IDs `silent_sound_studio`, `firefly_garden`, `eyebrow_elevator`, `mirror_mischief`. `createFaceRound(id, seed)` and `stepFaceRound(state, dtSec, gesture)` produce deterministic round state with prompt, turns, phase and the visible scene. Consume Task 1's `FaceGesture`; `null` means no new action. Generated tune/replay events identify `oo` and `ee` notes.

- [ ] Red: assert a smile without subsequent rest releases `0` fireflies; smile/rest releases `1`. Repeat for brow lift/passenger reveal. Assert correct vs incorrect melody input, a player-composed phrase replayed in order, and a copied Mirror sequence followed by a player-authored sequence echoed by the buddy.
- [ ] Run `npm test -- src/__tests__/playFaceGames.test.ts`; confirm failures for the new behaviors.
- [ ] Implement the four rules; use timed visual demonstrations and separate listening/composing/replay phases. Retain the current round only in memory. Give a retry, not a penalty, after a mismatch.
- [ ] Rerun the same selector; require PASS. Commit rules and tests.

### Task 3: Face Play in the hub and on stage

**Files:** Modify `src/play/catalog.ts`, `src/pages/PlayPage.tsx`, `src/components/PlayStageModal.tsx`, `src/components/PlayArt.tsx`, `src/play/storage/kidsScores.ts`, and `src/play/audio/soundEffects.ts`. Create `src/components/FacePlayStage.tsx`, `src/components/FacePlayScene.tsx` and `src/__tests__/playFaceStage.test.tsx`; extend `src/__tests__/playPage.test.tsx`. Keep face metadata separate from body-only workout fields.

**Interfaces:** `FACE_GAMES` provides title, audiences, gesture choices, color and instructions keyed by `FaceGameId`. Dispatch at the modal entry to a face-specific dialog that consumes tasks 1-2. Share existing camera-track cleanup and sound preferences. Face results have no workout-save dependency; only kids-tab sessions update the kids' shelf.

- [ ] Red: test tab/filter memberships, both durations, camera-free completion via keyboard/click controls, practice without model/camera access, video-only opt-in, denial/timeout/lost-face pause, stale streams/model disposal, and face results even with co-play on. Assert `logExercise` is never called, no energy is shown and an old shelf retains its scores.
- [ ] Run `npm test -- src/__tests__/playFaceStage.test.tsx src/__tests__/playPage.test.tsx`; confirm the new cases fail for missing behavior.
- [ ] Add discoverable cards, dialog focus management, per-game scenes, readable demonstrations, elapsed active-time clock, audio notes with visual equivalents, results and replay. On close/permission loss/practice switch, release resources; ignore late async completions and dispose anything they return. Provide an explicit tracking-error explanation and retry/practice routes.
- [ ] Rerun both selectors and `npm run typecheck`; require PASS. Commit the playable face pack.

### Task 4: Three body games, playable end to end

**Files:** Add `src/play/engines/adultLanternWalk.ts`, `kidsBuddySays.ts` and `kidsFamilyMural.ts` in that directory. Wire `src/play/types.ts`, `catalog.ts`, `engines/registry.ts`, `render/gameLayers.ts`, `render/stageRenderer.ts`, `pose/keyboardPose.ts`, `storage/kidsScores.ts`, `src/components/PlayArt.tsx`, `PlayResults.tsx` and `PlayStageModal.tsx` as needed. Add `src/__tests__/playFamilyMovement.test.ts`; extend existing hub/render tests for new game IDs.

**Interfaces:** Each engine implements existing `GameEngine<State>`; IDs `adult_lantern_walk`, `kids_buddy_says`, `kids_family_mural`. Use existing timing/pose helpers. `GameCard` and the hub keep their audience and practice behavior. Lantern uses the standing march log mapping and rhythm rather than speed scoring.

- [ ] Red: assert a comfortable alternating sequence lights a lantern, identical input held still does not, and rushing doesn't earn more. Assert Buddy Says demonstrates before accepting gestures and replays on a mismatch. Assert out-of-order mural points do not finish a stroke, successive correct points do, and a finished turn remains painted during the next person's turn.
- [ ] Run `npm test -- src/__tests__/playFamilyMovement.test.ts`; confirm missing behavior.
- [ ] Implement each engine and draw its actual progress, sequence, or mural. Use a one-person handoff cue. Provide mapped keys for steps/hand poses and a keyboard-accessible equivalent to the mural pointer. Integrate previews, mode filters, result labels and existing family logging rules.
- [ ] Rerun the selector plus `playCore`, `playPage` and `playRenderer` tests, then `npm run build`; require PASS. Commit the integrated movement pack.

### Release check

Run `npm test -- src/__tests__/play` and `npm run build`. Smoke-test the seven titles from their hub cards in a browser, including practice and permission refusal. Report separately whether a real webcam was available; mocked frames validate logic, not real-world tracking quality.
