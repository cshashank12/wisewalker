# WalkWise Camera Movement Coach & Kids Play Arcade Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add an interactive, 100% on-device **Play** module (`/play`) to WalkWise featuring 4 adult camera-tracked quick-exercise games, 3 kids movement games with 3 original animated cartoon buddies (*Sparky*, *Puddles*, *Pip*), Family Co-Play logging, privacy avatar mode, Web Audio sound effects, and zero-dead-end fallbacks.

**Architecture:** Clean client-side vision & game architecture under `frontend/src/play/` separated into four layers: (1) normalized `BodyPose` tracking adapters (`MediaPipe Pose Landmarker Lite` via browser CDN WASM/WebGL → automatic pure-Canvas optical motion-zone fallback → keyboard/pointer Practice Mode); (2) strictly pure TypeScript game engines (`engines/`) with zero DOM/React/camera imports; (3) Canvas 60 FPS renderer (`render/`) + synthesized Web Audio (`audio/`); and (4) Luminous Day Glass UI (`PlayPage.tsx` + `PlayStageModal.tsx` + `GlassNav` route) wired to existing `POST /api/v1/exercises/logs`.

**Tech Stack:** React 19, TypeScript, Vite, HTML5 Canvas 2D, WebRTC `getUserMedia`, Web Audio API, `@mediapipe/tasks-vision@0.10.18` (loaded dynamically at runtime from jsDelivr CDN, zero npm install required), Lucide React, Vitest, React Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-11-camera-play-design.md`

## Global Constraints

- **Offline npm environment:** Do NOT run `npm install` against the public npm registry (intercepted by corporate SSO proxy). Use only installed packages in `frontend/package.json` plus runtime dynamic ESM import for MediaPipe (`https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/vision_bundle.mjs`) with an automatic offline Canvas fallback.
- **100% on-device privacy:** Zero camera frames, screenshots, or pose landmarks ever leave the browser. Only completed workout metadata (`exercise_slug`, `exercise_name`, `category`, `duration_min`, `timing_tag`, `external_event_id`) is sent to `POST /api/v1/exercises/logs`.
- **Zero backend schema/catalog churn:** Reuse existing `POST /api/v1/exercises/logs` (`duration_min >= 0.1`, `category: "micro_burst"`, `cadence_spm: null`) and keep the 10-item `EXERCISE_CATALOG` intact.
- **Original cartoon characters only:** Only use original buddies (*Sparky*, *Puddles*, *Pip*); zero copyrighted character names anywhere in code, assets, or copy.
- **Luminous Day Glass & copy hygiene:** Match existing `frontend/src/theme/glass.css` frosted-glass tokens (`#DCFCE7 -> #E0F2FE -> #FEF3C7`, `rgba(255,255,255,0.62)`, `#0B1F1C`, `#059669 -> #0284C7`, `#EA580C`). Never display `MediaPipe`, `WASM`, `WebGL`, `Canvas`, `React`, `Framer`, `PITSS`, `FITT`, or `MET` in rendered UI copy. Respect `prefers-reduced-motion: reduce`.
- **Commits:** Commit each task cleanly with `Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>`.

## Review Focus

1. **Webcam hardware leak on exit, unmount, or switch to Practice Mode:** If `getUserMedia` resolves *after* the user closes the modal (or switches to Practice Mode mid-request), every `MediaStreamTrack` must still be stopped immediately so the camera LED never stays lit (pinned in Task 4 & Task 6).
2. **Stale / jittery pose double-counting and multi-hit heart drain:** Rapid noisy landmark oscillation around a squat or knee threshold must NOT inflate reps, and a single bouncy ball overlapping a child's head across consecutive 60 FPS frames must deduct at most 1 heart via the `1.4 s` shield (pinned in Task 2 & Task 3).
3. **Tab backgrounding & early-stop honest elapsed time:** Switching tabs mid-game must auto-pause both game physics and elapsed active seconds (`dtSec` clamped `<= 0.1 s` to prevent giant physics jumps on resume), and stopping early after 30s must log `0.5 min` (never full round duration and never `0`) (pinned in Task 2, Task 3, & Task 6).
4. **Kids solo isolation vs. Family Co-Play opt-in:** Solo Kids Play (toggle OFF by default) must save stars/high scores ONLY to `localStorage` and NEVER call `apiClient.logExercise`; toggling Family Co-Play ON must save to WalkWise with idempotent `external_event_id` retry on network failure (pinned in Task 6).
5. **Offline / blocked CDN & denied camera zero-dead-end fallback:** When MediaPipe CDN import rejects or times out (> 8 s), `createTracker` must seamlessly switch to `motionFallback` without crashing; when `getUserMedia` rejects (`NotAllowedError` / missing `mediaDevices`), `PlayStageModal` must present a friendly fallback straight into Keyboard/Mouse Practice Mode (pinned in Task 4 & Task 6).

---

## File Map

| Task | Files | Responsibility |
|---|---|---|
| Task 1 | `frontend/src/play/{types,catalog}.ts`, `frontend/src/play/pose/poseSmoothing.ts`, `frontend/src/play/engines/calibration.ts`, `frontend/src/play/storage/kidsScores.ts` | Shared types, 7-game & 3-buddy catalog, mirrored landmark smoothing, standing calibration & framing check, local kids star store |
| Task 2 | `frontend/src/play/engines/{adultSquats,adultHighKnees,adultOverheadTap,adultSideStep}.ts` | All 4 pure TypeScript adult camera exercise engines + unit tests |
| Task 3 | `frontend/src/play/engines/{kidsDodgeBalls,kidsBuddyJump,kidsBubblePop,registry}.ts` | All 3 pure TypeScript kids movement game engines + unified engine registry + unit tests |
| Task 4 | `frontend/src/play/pose/{mediaPipeTracker,motionFallback,keyboardPose,createTracker}.ts`, `frontend/src/play/audio/soundEffects.ts` | Hybrid MediaPipe/Motion/Practice trackers with safe `MediaStream` cleanup + Web Audio synthesized sound effects |
| Task 5 | `frontend/src/play/render/{cartoonBuddies,stageRenderer}.ts` | Original vector Canvas sprites (*Sparky*, *Puddles*, *Pip*) + 60 FPS AR/Privacy stage renderer + particle bursts |
| Task 6 | `frontend/src/components/PlayStageModal.tsx`, `frontend/src/pages/PlayPage.tsx`, `frontend/src/components/GlassPrimitives.tsx`, `frontend/src/App.tsx`, `frontend/src/theme/glass.css`, `frontend/src/__tests__/playPage.test.tsx` | Full Play Hub (`/play`), interactive stage modal, navbar integration, Luminous Day Glass styles, and end-to-end verification |

---

### Task 1: Play Types, Game & Buddy Catalog, Pose Smoothing, Calibration & Kids Score Store

**Files:**
- Create: `frontend/src/play/types.ts`
- Create: `frontend/src/play/catalog.ts`
- Create: `frontend/src/play/pose/poseSmoothing.ts`
- Create: `frontend/src/play/engines/calibration.ts`
- Create: `frontend/src/play/storage/kidsScores.ts`
- Test: `frontend/src/__tests__/playCore.test.ts`

**Interfaces:**
- Consumes: `frontend/src/api/types.ts` (`ExerciseCategory`).
- Produces:
  - `types.ts`: `Landmark2D`, `BodyPose`, `PoseSource` (`"mediapipe" | "motion_fallback" | "practice"`), `PlayMode` (`"adult" | "kids"`), `AdultGameId`, `KidsGameId`, `GameId`, `BuddyId` (`"sparky" | "puddles" | "pip"`), `BodyZoneRequirement` (`"hands" | "torso" | "hips" | "knees" | "feet"`), `StandingCalibration`, `GameStartConfig`, `GameStepInput`, `GameSoundEvent`, `GameResultSummary`, `GameEngine<TState>`, `RenderableTarget`, `RenderableParticle`.
  - `catalog.ts`: `PLAY_GAMES: readonly PlayGameDefinition[]` (exact 4 adult + 3 kids games with WalkWise `exercise_slug`, `exercise_name`, `category`, `approxMet`, `requiredZones`, `defaultDurationSec`, `durationChoicesSec`), `CARTOON_BUDDIES: readonly CartoonBuddyDefinition[]` (`sparky`, `puddles`, `pip`), `getPlayGame(id: GameId)`, `getCartoonBuddy(id: BuddyId)`.
  - `poseSmoothing.ts`: `PoseSmoother` class with `update(raw: RawPoseLandmarks, timestampMs: number, source: PoseSource, mirror?: boolean): BodyPose` (mirrors `x -> 1 - x`, ignores landmarks with `visibility < 0.45`, applies exponential smoothing `alpha = 0.45`, derives `head`, `leftHand`, `rightHand`, `hipCenter`, `shoulderCenter`, `leftFoot`, `rightFoot`) and `reset(): void`.
  - `calibration.ts`: `evaluateFraming(pose: BodyPose | null, required: readonly BodyZoneRequirement[]): FramingStatus`, `CalibrationSampler` (`addSample(pose)`, `isReady()`, `buildCalibration(): StandingCalibration` with sensible defaults if skipped in Practice Mode).
  - `kidsScores.ts`: `KIDS_SCORES_STORAGE_KEY = "walkwise_kids_scores_v1"`, `readKidsScores(): KidsScoreBoard`, `recordKidsGameResult(gameId: KidsGameId, score: number, stars: number): KidsScoreBoard` (handles malformed JSON safely).

- [ ] **Step 1: Write failing unit tests in `frontend/src/__tests__/playCore.test.ts`**

Assert:
- `PLAY_GAMES` contains all 4 adult games (`adult_squats`, `adult_high_knees`, `adult_overhead_tap`, `adult_side_step`) and all 3 kids games (`kids_dodge_balls`, `kids_buddy_jump`, `kids_bubble_pop`), and `CARTOON_BUDDIES` has `sparky`, `puddles`, `pip` with zero copyrighted character names.
- `PoseSmoother.update` horizontally mirrors `x = 0.2 -> 0.8`, discards landmarks with `visibility = 0.3` (`< 0.45`), and converges smoothly across consecutive frames with `alpha = 0.45`.
- `evaluateFraming` reports `hands`, `body`, `feet` readiness flags accurately; `CalibrationSampler` computes mean `standingHipY`, `standingShoulderY`, `standingAnkleY` across 10 valid frames.
- `recordKidsGameResult` keeps best score per game, accumulates `totalStars`, and `readKidsScores` recovers cleanly from corrupted `localStorage` JSON.

- [ ] **Step 2: Run tests to verify failure**

Run: `cd frontend && npm test -- --run src/__tests__/playCore.test.ts`
Expected: FAIL (`Cannot find module`).

- [ ] **Step 3: Implement `types.ts`, `catalog.ts`, `poseSmoothing.ts`, `calibration.ts`, and `kidsScores.ts`**

Keep all 5 modules pure TypeScript with zero React/Canvas dependencies.

- [ ] **Step 4: Run tests to verify pass**

Run: `cd frontend && npm test -- --run src/__tests__/playCore.test.ts && npx tsc --noEmit`
Expected: All tests PASS, `tsc` exits 0.

- [ ] **Step 5: Commit**

```bash
git add frontend/src/play frontend/src/__tests__/playCore.test.ts
git commit -m "feat(play): add pose types, game catalog, smoothing, calibration, and kids score store

Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```

---

### Task 2: Four Pure Adult Camera Exercise Game Engines

**Files:**
- Create: `frontend/src/play/engines/adultSquats.ts`
- Create: `frontend/src/play/engines/adultHighKnees.ts`
- Create: `frontend/src/play/engines/adultOverheadTap.ts`
- Create: `frontend/src/play/engines/adultSideStep.ts`
- Test: `frontend/src/__tests__/playAdultEngines.test.ts`

**Interfaces:**
- Consumes: `frontend/src/play/types.ts` (`GameEngine`, `BodyPose`, `StandingCalibration`, `GameStepInput`, `GameResultSummary`, `GameSoundEvent`).
- Produces:
  - `adultSquatsEngine: GameEngine<SquatsState>` (tracks `phase: "standing" | "down"`, calibrated `targetLineY`, `reps`, `combo`, `cooldownSec: 0.45`, `chargeProgress: 0..1`, `particles`)
  - `adultHighKneesEngine: GameEngine<HighKneesState>` (tracks `expectedSide: "left" | "right"`, `targetLineY`, `reps`, `streak`, `cooldownSec`, `rings`, `particles`)
  - `adultOverheadTapEngine: GameEngine<OverheadTapState>` (tracks active `orbs` above shoulder line, hand hit-test radius `0.11`, `reps`, `score`, `combo`, `particles`, deterministic seeded PRNG for tests)
  - `adultSideStepEngine: GameEngine<SideStepState>` (tracks `activeLane: 0 | 1 | 2` across X thresholds `[0..0.36, 0.36..0.64, 0.64..1.0]`, `reps`, `combo`, `cooldownSec`, `particles`)

- [ ] **Step 1: Write failing unit tests in `frontend/src/__tests__/playAdultEngines.test.ts`**

Include synthetic `BodyPose` helper and test every engine:
- **Review Focus #2 (Squats hysteresis & jitter):** dipping `hipCenter.y` below `targetLineY` then returning upright counts exactly `1` rep and emits `"rep"`; noisy oscillation around the line within `450 ms` cooldown does NOT double-count.
- **High-Knee March:** lifting `leftKnee` above hip-target line scores 1 rep and flips `expectedSide` to `"right"`; lifting `leftKnee` again while `"right"` is expected does NOT increment; lifting `rightKnee` scores rep 2 and builds streak.
- **Overhead Reach & Tap:** moving `leftHand` or `rightHand` into an active orb pops it, increments `reps`/`score`, emits `"pop"`, and spawns a replacement orb.
- **Side-Step Agility:** moving `hipCenter.x` into the active lane scores 1 rep, emits `"rep"`, and shifts `activeLane` to a different lane.
- **Review Focus #3 (`dtSec` clamp & honest summary):** passing a huge `dtSec = 5.0` (e.g., tab resume) clamps physics cleanly without NaN or runaway spawns; `summarize(state, 42)` reports `elapsedSec = 42`, `durationMin = 0.7`, and accurate `reps`.

- [ ] **Step 2: Run tests to verify failure**

Run: `cd frontend && npm test -- --run src/__tests__/playAdultEngines.test.ts`
Expected: FAIL (`Cannot find module`).

- [ ] **Step 3: Implement all 4 adult engines**

Keep each file pure TypeScript (zero DOM/React imports), clamping `dt = Math.min(0.1, Math.max(0, input.dtSec))` at the start of every `step()`.

- [ ] **Step 4: Run tests to verify pass**

Run: `cd frontend && npm test -- --run src/__tests__/playAdultEngines.test.ts && npx tsc --noEmit`
Expected: All tests PASS, `tsc` exits 0.

- [ ] **Step 5: Commit**

```bash
git add frontend/src/play/engines frontend/src/__tests__/playAdultEngines.test.ts
git commit -m "feat(play): add four pure adult camera exercise game engines

Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```

---

### Task 3: Three Pure Kids Movement Game Engines & Engine Registry

**Files:**
- Create: `frontend/src/play/engines/kidsDodgeBalls.ts`
- Create: `frontend/src/play/engines/kidsBuddyJump.ts`
- Create: `frontend/src/play/engines/kidsBubblePop.ts`
- Create: `frontend/src/play/engines/registry.ts`
- Test: `frontend/src/__tests__/playKidsEngines.test.ts`

**Interfaces:**
- Consumes: `frontend/src/play/types.ts`, Task 2 adult engines.
- Produces:
  - `kidsDodgeBallsEngine: GameEngine<DodgeBallsState>` (incoming balls with warning arrows, head/torso bounding hit-test, `hearts` starting at `5`, `invulnerableSec` shield of `1.4 s` after bonk, `dodgedCount`, `score`, `stars: 1..3`, `gameOver` when hearts reach `0`)
  - `kidsBuddyJumpEngine: GameEngine<BuddyJumpState>` (running cartoon buddy with jump physics `buddyY`, `buddyVy`, triggered by either upward hip/ankle lift OR both hands raised above nose/head for quiet-floor play, scrolling `obstacles` (logs/puddles/fences) and collectible `goldStars`, `clearedCount`, `starsCollected`, `score`)
  - `kidsBubblePopEngine: GameEngine<BubblePopState>` (dual-zone bubbles: `zone: "hand"` in `y ∈ [0.14..0.54]` popped ONLY by `leftHand`/`rightHand`; `zone: "foot"` in `y ∈ [0.64..0.88]` popped ONLY by `leftFoot`/`rightFoot`; generous hit radii `0.115`, `handPops`, `footPops`, `score`, `combo`, `particles`)
  - `registry.ts`: `getGameEngine(id: GameId): GameEngine<AnyGameState>` + `AnyGameState` discriminated union.

- [ ] **Step 1: Write failing unit tests in `frontend/src/__tests__/playKidsEngines.test.ts`**

Assert:
- **Review Focus #2 (Dodge Balls shield & dodge score):** letting a ball pass safely increments `dodgedCount` and `score`; overlapping head/torso deducts `1` heart, emits `"bonk"`, and activates `1.4 s` shield so consecutive overlapping frames do NOT deduct additional hearts. Reaching `0` hearts marks `ended = true`.
- **Buddy Jump Hurdles:** both a real upward hip/ankle lift AND raising both hands above the head (`leftHand.y < nose.y && rightHand.y < nose.y`) trigger `"jump"` so the buddy clears an approaching hurdle (`clearedCount += 1`) and collects overhead gold stars (`starsCollected += 1`, emits `"star"`).
- **Bubble Pop (Hands & Feet):** `leftHand` pops a `"hand"` sky bubble (`handPops += 1`, emits `"pop"`) and does NOT pop a `"foot"` floor bubble; `rightFoot` pops a `"foot"` floor bubble (`footPops += 1`, emits `"pop"`).
- `getGameEngine(id)` resolves every one of the 7 `GameId`s cleanly.

- [ ] **Step 2: Run tests to verify failure**

Run: `cd frontend && npm test -- --run src/__tests__/playKidsEngines.test.ts`
Expected: FAIL (`Cannot find module`).

- [ ] **Step 3: Implement `kidsDodgeBalls.ts`, `kidsBuddyJump.ts`, `kidsBubblePop.ts`, and `registry.ts`**

Pure TypeScript, deterministic PRNG seed support, clamped `dt <= 0.1`.

- [ ] **Step 4: Run tests to verify pass**

Run: `cd frontend && npm test -- --run src/__tests__/playKidsEngines.test.ts && npx tsc --noEmit`
Expected: All tests PASS, `tsc` exits 0.

- [ ] **Step 5: Commit**

```bash
git add frontend/src/play/engines frontend/src/__tests__/playKidsEngines.test.ts
git commit -m "feat(play): add three kids movement game engines and engine registry

Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```

---

### Task 4: Hybrid Pose Trackers (MediaPipe + Motion Fallback + Practice Mode) & Web Audio Sound Effects

**Files:**
- Create: `frontend/src/play/pose/mediaPipeTracker.ts`
- Create: `frontend/src/play/pose/motionFallback.ts`
- Create: `frontend/src/play/pose/keyboardPose.ts`
- Create: `frontend/src/play/pose/createTracker.ts`
- Create: `frontend/src/play/audio/soundEffects.ts`
- Test: `frontend/src/__tests__/playTrackersAndAudio.test.ts`

**Interfaces:**
- Consumes: `frontend/src/play/types.ts`, `frontend/src/play/pose/poseSmoothing.ts`.
- Produces:
  - `PoseTracker` interface: `{ source: PoseSource; detect(video: HTMLVideoElement | null, nowMs: number): BodyPose | null; dispose(): void }`
  - `KeyboardPoseController` (`keyboardPose.ts`): maps Arrow/WASD (body lean/lanes/duck), Space/Up (jump), Q/E (left/right hand raise), Z/C (left/right foot kick), and normalized Canvas pointer position `(x, y)` (moves nearest hand in upper 60% or nearest foot in lower 40%!) into a live `BodyPose` (`source: "practice"`).
  - `MotionFallbackTracker` (`motionFallback.ts`): pure Canvas 64×48 frame-differencing across 6 mirrored body zones producing a responsive `BodyPose` (`source: "motion_fallback"`) with zero external downloads.
  - `createCameraTracker(options?: { timeoutMs?: number; loader?: MediaPipeLoader }): Promise<PoseTracker>` (`createTracker.ts`): tries `loadMediaPipeTracker` with `8000 ms` timeout (GPU → CPU delegate fallback), automatically falling back to `MotionFallbackTracker` on any error/timeout without throwing!
  - `stopMediaStream(stream: MediaStream | null): void`: stops every track safely.
  - `SoundEngine` (`soundEffects.ts`): `createSoundEngine()` returning `{ play(event: GameSoundEvent): void; isMuted(): boolean; setMuted(muted: boolean): void; dispose(): void }` using synthesized Web Audio oscillators (no external audio files; silently no-ops when `AudioContext` is unavailable).

- [ ] **Step 1: Write failing tests in `frontend/src/__tests__/playTrackersAndAudio.test.ts`**

Assert:
- **Review Focus #5 (CDN error/timeout fallback):** `createCameraTracker({ loader: () => Promise.reject(new Error("offline")) })` resolves cleanly to a `PoseTracker` with `source === "motion_fallback"` instead of rejecting; a never-resolving loader times out after `timeoutMs` and falls back to `"motion_fallback"`.
- `KeyboardPoseController`: pressing `Space` elevates hip/ankles (jump), pressing `ArrowDown` lowers head/hips (duck), pressing `ArrowLeft`/`ArrowRight` shifts torso X across lanes, moving pointer to `(0.2, 0.25)` places `leftHand` there, moving pointer to `(0.8, 0.78)` places `rightFoot` there.
- `MotionFallbackTracker`: feeding two differing synthetic `Uint8ClampedArray` 64×48 RGBA frames detects high-motion pixels in the upper-left zone and raises the corresponding hand landmark.
- `stopMediaStream` invokes `.stop()` on every track of a mock `MediaStream`.
- `SoundEngine`: plays safely when `AudioContext` is absent (jsdom) and suppresses audio when `setMuted(true)`.

- [ ] **Step 2: Run tests to verify failure**

Run: `cd frontend && npm test -- --run src/__tests__/playTrackersAndAudio.test.ts`
Expected: FAIL (`Cannot find module`).

- [ ] **Step 3: Implement `mediaPipeTracker.ts`, `motionFallback.ts`, `keyboardPose.ts`, `createTracker.ts`, and `soundEffects.ts`**

In `mediaPipeTracker.ts`, use `/* @vite-ignore */` on the runtime CDN `import(MEDIAPIPE_CDN_URL)` so Vite builds cleanly offline without trying to bundle the remote URL!

- [ ] **Step 4: Run tests to verify pass**

Run: `cd frontend && npm test -- --run src/__tests__/playTrackersAndAudio.test.ts && npx tsc --noEmit`
Expected: All tests PASS, `tsc` exits 0.

- [ ] **Step 5: Commit**

```bash
git add frontend/src/play/pose frontend/src/play/audio frontend/src/__tests__/playTrackersAndAudio.test.ts
git commit -m "feat(play): add hybrid MediaPipe/motion/practice pose trackers and Web Audio SFX

Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```

---

### Task 5: Original Cartoon Buddies & 60 FPS Canvas Stage Renderer

**Files:**
- Create: `frontend/src/play/render/cartoonBuddies.ts`
- Create: `frontend/src/play/render/stageRenderer.ts`
- Test: `frontend/src/__tests__/playRenderer.test.ts`

**Interfaces:**
- Consumes: `frontend/src/play/types.ts`, `frontend/src/play/engines/registry.ts` (`AnyGameState`).
- Produces:
  - `drawCartoonBuddy(ctx: CanvasRenderingContext2D, buddy: BuddyId, opts: { x: number; y: number; size: number; timeSec: number; mood: "idle" | "jump" | "happy" | "bonk"; tilt?: number }): void` — crisp vector Canvas illustrations for **Sparky** (electric-gold fox cub), **Puddles** (rosy piggy in blue boots), and **Pip** (mint-green baby dino with coral spikes), plus `BuddyPreviewSvg` helper/data if useful for Play Hub cards.
  - `renderPlayFrame(ctx: CanvasRenderingContext2D, args: { width: number; height: number; video: HTMLVideoElement | null; viewMode: "camera" | "avatar"; pose: BodyPose | null; gameState: AnyGameState; buddy: BuddyId; timeSec: number; reducedMotion: boolean }): void` — renders:
    - Mirrored webcam video (scaled cover) in `"camera"` mode, OR sunlit Luminous Day Glass meadow/studio backdrop + mirrored expressive avatar in `"avatar"` (Privacy) mode.
    - Glowing AR hand/foot/hip rings + gentle skeleton lines when pose is present.
    - Rich game-specific visuals for all 7 games (squat target bar & charge meter, pulsing knee rings, glass overhead orbs with countdown rings, 3 glowing floor agility lanes, warning arrows & bouncy balls with hearts/shield glow, scrolling sunny meadow with chosen cartoon buddy jumping hurdles & grabbing gold stars, iridescent sky hand-bubbles & floor foot-bubbles with icons + rainbow pop particles).

- [ ] **Step 1: Write failing tests in `frontend/src/__tests__/playRenderer.test.ts`**

Create a lightweight Canvas 2D mock context verifying:
- `drawCartoonBuddy` draws cleanly without throwing for all 3 buddies (`sparky`, `puddles`, `pip`) across all 4 moods (`idle`, `jump`, `happy`, `bonk`).
- `renderPlayFrame` renders every one of the 7 `AnyGameState` games in BOTH `"camera"` and `"avatar"` (Privacy) modes (with and without `pose`, with `reducedMotion: true` and `false`) without throwing or passing `NaN` to Canvas draw calls (`arc`, `fillRect`, `moveTo`, `lineTo`).

- [ ] **Step 2: Run tests to verify failure**

Run: `cd frontend && npm test -- --run src/__tests__/playRenderer.test.ts`
Expected: FAIL (`Cannot find module`).

- [ ] **Step 3: Implement `cartoonBuddies.ts` and `stageRenderer.ts`**

Make the cartoon buddies bright, charming, expressive, and instantly legible for kids, and make adult game overlays crisp and high-contrast against both bright daylight rooms and dark backgrounds.

- [ ] **Step 4: Run tests to verify pass**

Run: `cd frontend && npm test -- --run src/__tests__/playRenderer.test.ts && npx tsc --noEmit`
Expected: All tests PASS, `tsc` exits 0.

- [ ] **Step 5: Commit**

```bash
git add frontend/src/play/render frontend/src/__tests__/playRenderer.test.ts
git commit -m "feat(play): add original cartoon buddies and 60 FPS Canvas stage renderer

Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```

---

### Task 6: Play Hub (`/play`), Interactive Stage Modal, Navbar Integration & Full Verification

**Files:**
- Create: `frontend/src/components/PlayStageModal.tsx`
- Create: `frontend/src/pages/PlayPage.tsx`
- Modify: `frontend/src/components/GlassPrimitives.tsx` (add `"Play"` link to `GlassNav`)
- Modify: `frontend/src/App.tsx` (wire `/play` under `OnboardedRoute`)
- Modify: `frontend/src/theme/glass.css` (Luminous Day Glass styles for Play Hub, buddy picker, arcade cards, full-screen glass stage modal, framing overlay, and reduced-motion rules)
- Modify: `frontend/src/__tests__/glassPrimitives.test.tsx` (update nav link check for the new `"Play"` link if needed)
- Test: `frontend/src/__tests__/playPage.test.tsx`

**Interfaces:**
- Consumes: Tasks 1–5 (`frontend/src/play/*`), `GlassPrimitives.tsx`, `apiClient.{getGuidanceToday,logExercise}`, `inferCurrentTimingTag` (`dayPlan.ts`), `AuthContext`.
- Produces:
  - `PlayStageModal`: full-screen Luminous Day Glass game arena with:
    - Safe async camera startup (Review Focus #1: if unmounted or switched to Practice Mode while `getUserMedia` is pending, immediately calls `stopMediaStream(stream)` when it resolves!)
    - Friendly permission-denied / no-camera card offering 1-tap **"Play in Practice Mode (Keyboard & Mouse)"** (Review Focus #5)
    - Framing & auto-calibration step with live readiness badges (`Hands`, `Body`, `Feet`), `"Clear a small space around you"` tip, 3-2-1 auto-start, and `"Start Now"` / `"Practice Mode"` buttons
    - Live gameplay HUD: score, reps/hearts, remaining time (`mm:ss`), **Camera + Glow / Cartoon Avatar Only** view toggle, *"Camera stays on your device"* privacy pill, Sound/Mute toggle, Pause/Resume, and `"Finish"` button
    - `document.visibilitychange` auto-pause so backgrounded tabs never drain hearts or inflate active time (Review Focus #3)
    - Celebratory results screen showing exact actual active time (`>= 0.1 min`), score/reps/stars:
      - **Adult games OR Kids games with Family Co-Play ON:** shows estimated calories + timing pills + **"Save to WalkWise"** calling `apiClient.logExercise` with idempotent `external_event_id` and retry on failure (Review Focus #4)
      - **Kids solo (Family Co-Play OFF):** saves stars/high score ONLY to `localStorage` via `recordKidsGameResult`, never calling `apiClient.logExercise` (Review Focus #4)
  - `PlayPage` (`/play`):
    - Adults / Kids segmented switch
    - Adult view: 4 vibrant Luminous Day Glass game cards (Air Squat Targets, High-Knee March Rhythm, Overhead Reach & Tap, Side-Step Agility) + round length selector (`1m / 2m / 3m`)
    - Kids view: Cartoon Buddy picker (*Sparky*, *Puddles*, *Pip*) with cute inline SVG portraits, star shelf, Family Co-Play switch (*"Playing together? Save to my WalkWise log"*, OFF by default), and 3 playful game cards (Dodge the Bouncy Balls, Buddy Jump Hurdles, Bubble Pop Hands & Feet)

- [ ] **Step 1: Write failing tests in `frontend/src/__tests__/playPage.test.tsx`**

Cover every Review Focus item:
- Renders `/play` with Adults/Kids mode toggle, all 4 adult games, all 3 kids games, and all 3 original buddies (*Sparky*, *Puddles*, *Pip*).
- **Review Focus #5:** Launching a game when `getUserMedia` rejects with `NotAllowedError` shows a friendly message and lets the user click **"Play in Practice Mode"** to enter gameplay without throwing.
- **Review Focus #1:** Closing or unmounting `PlayStageModal` stops every `MediaStreamTrack` (`track.stop()` called), including when `getUserMedia` resolves *after* unmount!
- **Review Focus #4:** Completing a Kids game with Family Co-Play OFF saves stars to `walkwise_kids_scores_v1` and calls `apiClient.logExercise` `0` times; turning Family Co-Play ON and clicking **"Save to WalkWise"** calls `apiClient.logExercise` with exact elapsed duration (`>= 0.1`), `category: "micro_burst"`, `cadence_spm: null`, and retries with identical `external_event_id` after a simulated network failure.
- **Review Focus #3:** Triggering `visibilitychange` (`hidden`) pauses the active game cleanly; stopping an adult game early after 30s saves `duration_min: 0.5`.
- Strict copy hygiene test: zero `MediaPipe`, `WASM`, `WebGL`, `Canvas`, `React`, `Framer`, `PITSS`, `FITT`, `MET`, `Pokémon`, or `Peppa` anywhere in rendered copy.

- [ ] **Step 2: Run tests to verify failure**

Run: `cd frontend && npm test -- --run src/__tests__/playPage.test.tsx`
Expected: FAIL (`Cannot find module`).

- [ ] **Step 3: Implement `PlayStageModal.tsx`, `PlayPage.tsx`, update `GlassPrimitives.tsx`, `App.tsx`, `glass.css`, and `glassPrimitives.test.tsx`**

Ensure `Play` nav link works smoothly on both desktop and mobile viewports (no horizontal overflow at 360px).

- [ ] **Step 4: Run complete verification suite (backend + frontend + typecheck + production build + live browser check)**

Run:
```bash
backend/.venv/bin/pytest backend/tests -v -W error
(cd frontend && npm test -- --run && npx tsc --noEmit && npm run build)
```
Then verify `/play` live on the running app (`http://localhost:5174/`) with zero console errors.
Expected: 100% backend & frontend tests passing, zero TypeScript errors, clean Vite production build, live `/play` screen verified.

- [ ] **Step 5: Commit**

```bash
git add frontend/src
git commit -m "feat(play): add Camera Movement Coach and Kids Play Arcade UI and routing

Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```
