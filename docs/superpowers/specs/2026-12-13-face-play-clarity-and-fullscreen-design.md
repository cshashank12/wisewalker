# WalkWise Play: Crystal-Clear Face Play & Full-Screen Gameplay

## Outcome

1. **Make all four Face Play games immediately clear and intuitive** (*Silent Sound Studio*, *Firefly Garden*, *Eyebrow Elevator*, and *Mirror Mischief*) so both kids and adults know at a glance what phase they are in, what move to make next, what the camera currently sees, and why a retry occurred.
2. **Move every WalkWise Play game (all 27 Movement games and all 4 Face Play games) to true Full Screen while playing** — automatically requesting native browser Full Screen on play start with a one-tap toggle button, graceful fallback when blocked/unsupported, edge-to-edge full-viewport (`100vw × 100dvh`) stage sizing, and automatic fullscreen exit on close.

All existing Face Play privacy guarantees remain strict: on-device video only, no recording, no microphone, no emotion inference, no expression-strength scoring, no calorie display or workout logging (`logExercise` is never called), `30`- and `60`-second face rounds, and full camera-free Practice Mode accessibility.

## Part 1: True Full Screen for All Play Games

### 1. Shared Fullscreen Helper & Hook (`frontend/src/play/useFullscreenStage.ts`)
- Export `isFullscreenSupported(): boolean`, `requestStageFullscreen(): void`, `exitStageFullscreen(): void`, and `useFullscreenStage()`.
- `requestStageFullscreen()` invokes `document.documentElement.requestFullscreen()` when supported and not already fullscreen, catching any rejected promise silently so browsers or test environments without fullscreen support never fail or log unhandled errors.
- `exitStageFullscreen()` invokes `document.exitFullscreen()` only while `document.fullscreenElement` is active, catching rejections silently.
- `useFullscreenStage()` subscribes to `document`'s `fullscreenchange` event and returns `{ supported, isFullscreen, enter, exit, toggle }`.

### 2. Entry, Toggle & Exit Across All 31 Games
- **Automatic entry on user gesture:**
  - `PlayPage.tsx`: call `requestStageFullscreen()` inside the `Play <Game>` launch click handler so Movement games that auto-advance from framing to countdown to play still enter native browser Full Screen hands-free.
  - `PlayStageModal.tsx`: call `enter()` on `Start Now` and `Play in Practice Mode` if not already fullscreen, add a corner **Full screen / Exit full screen** (`Maximize2` / `Minimize2`) icon button in `.play-tools`, and call `exit()` when closing the modal (`requestClose` / unmount).
  - `FacePlayStage.tsx`: call `enter()` on `Use camera` and `Play with keys or touch`, add the same **Full screen / Exit full screen** icon button in `.face-actions`, and call `exit()` on close (`Close game`, `Back to games`, `Escape`, or unmount).
- **Escape key safety:** When the browser is in native fullscreen, the browser consumes the first `Escape` to leave OS fullscreen while the round keeps running seamlessly in full-viewport edge-to-edge layout; pressing `Escape` afterwards follows each modal's existing pause/close behavior.

### 3. Edge-to-Edge Full-Viewport Stage Layout (`frontend/src/theme/glass.css`)
- **Movement stage (`PlayStageModal`):** Add a `.play-overlay--fullscreen` modifier during active phases (`framing`, `countdown`, `playing`) that eliminates outer modal margins/padding (`padding: 0`), compacts `.play-header` into a sleek slim bar, and expands `.play-arena` to `width: min(100vw, calc((100dvh - 6.8rem) * var(--play-ratio)))` (up from `100dvh - 13.5rem`) so the game canvas fills almost the entire viewport height while preserving aspect ratio and pose coordinates.
- **Face Play stage (`FacePlayStage`):** Add `.face-overlay--playing` / `.face-dialog--playing` when `mode === "camera" || mode === "practice"` so the dialog fills `100vw × 100dvh` (`width: 100vw; max-width: none; min-height: 100dvh; border-radius: 0; padding: clamp(0.6rem, 1.8vw, 1.25rem)`) with zero cramped box framing.

## Part 2: Crystal-Clear Face Play Redesign

### 1. Privacy-Safe Categorical Live Camera Feedback (`expressions.ts` & `useFaceCamera.ts`)
- Keep `ExpressionDecoder.update(sample, nowMs)` returning the exact `{ framing, gesture }` shape (preserving all existing tests and neutral-calibration invariants).
- Add `export interface ExpressionLiveStatus { readonly livePose: FaceGesture | null; readonly needsRelax: boolean; }` and `decoder.liveStatus(): ExpressionLiveStatus`:
  - When `framing !== "ready"`: `{ livePose: null, needsRelax: false }`.
  - When `framing === "ready"`: `livePose` is the current categorical classification (`"rest"`, `"smile"`, `"brows"`, `"oo"`, `"ee"`, or `null` when transitioning/ambiguous) and `needsRelax` is `true` while any allowed action is currently latched awaiting release. Zero numeric scores or strength meters are ever exposed.
- Update `useFaceCamera`'s `read(nowMs)` to return `FaceCameraRead = ExpressionUpdate & ExpressionLiveStatus`.

### 2. Clear Mismatch Feedback (`faceGames.ts`)
- Keep `createFaceRound`, `stepFaceRound`, `FACE_GESTURES`, and beat timings (`LEAD_IN_SEC = 0.5`, `BEAT_SEC = 1.0`, `SHOW_SEC = 0.75`) intact.
- Add `readonly lastMismatch: { readonly got: Choice; readonly expected: Choice } | null` to `SequenceRound`:
  - Populated when a wrong gesture enters during `listen` (triggering `retry`), and cleared when `listen` resumes or a new demo starts.
  - `retry` prompt names what was detected so the player immediately understands why the demo is replaying, e.g. `"That was Ee — watch the same tune again."` / `"That was Smile — watch the same two moves again."` (preserving `"watch the same tune again"` / `"watch the same two moves again"` copy).

### 3. Bolder On-Scene Visual Cues (`FacePlayScene.tsx`)
- **Mirror Mischief:** Add a bright, high-contrast callout pill inside the mirror whenever a move is shown (`"Smile!"` / `"Raise brows!"`) plus stronger eyebrow arch and smile curve so young kids never miss a subtle movement.
- **Silent Sound Studio:** Enlarge the puppet's `"Oo"` / `"Ee"` visual speech badge and add clear note accents.
- **Firefly Garden:** Add a gentle glowing target ring on the leaf while waiting for a smile (`!lit`) and golden rising trail sparkles when lit and ready to relax (`lit`).
- **Eyebrow Elevator:** Add a cheerful passenger nameplate pill (`Fox`, `Rabbit`, `Robin`, `Otter`) beneath the open doors and a clear upward lift arrow glow when waiting for raised brows.

### 4. Full-Screen Single-Focus Theater UI (`FacePlayStage.tsx` & `glass.css`)
- **Setup screen:** Display a clear numbered **2- or 3-step visual "How to play" strip** tailored to each game alongside the `30 seconds` / `60 seconds` pills, `Use camera`, and `Play with keys or touch`.
- **Full-screen active theater layout (single unified visual stack — no bouncing eyes across two columns):**
  - **Compact top bar:** Game title, bold timer (`role="timer"`), turns counter (`aria-label="Completed turns"`), Full Screen toggle, Mute, Close.
  - **Prominent color-coded Phase Banner + single live prompt (`role="status"` — kept unique so assistive tech and tests have one live announcement region):**
    - `demo` / `retry`: **`WATCH`**
    - `listen`: **`YOUR TURN — COPY`**
    - `compose`: **`YOUR TURN — CREATE`**
    - `replay`: **`PLAYING YOUR CREATION`**
    - `act` (*Firefly* / *Elevator*): **`STEP 1 OF 2`**
    - `relax` (*Firefly* / *Elevator*): **`STEP 2 OF 2 — NOW RELAX`**
  - **Large centered scene (`FacePlayScene`)** with a crisp **picture-in-picture mirrored camera preview** overlaid neatly in the corner during Camera Mode, directly paired with the **Live Camera Feedback Pill** (`"Camera sees: Relaxed"`, `"Camera sees: Smile"`, `"Relax your face first to repeat"`, or calibration hint while waiting).
  - **Visual Step-Slot Tracker directly below the scene:**
    - *Silent Sound Studio* & *Mirror Mischief*: Numbered step boxes (`1`, `2`, `3` or `1`, `2`) that illuminate on each beat during `demo`/`replay`, fill with checkmarks (`✓ Oo`) as the player enters shapes during `listen`/`compose`, and show a brief mismatch note during `retry`.
    - *Firefly Garden* & *Eyebrow Elevator*: Explicit 2-step tracker (`1. Smile → 2. Relax to release` / `1. Raise brows → 2. Relax to open doors`) highlighting the active step and checking off Step 1 during `relax`.
  - **Practice Mode controls (`aria-label="Practice controls"`):** Preserve keyboard shortcuts `1` / `2` and click/touch accessibility, and visually emphasize (`face-key--next` active style) whichever button is the expected next step during *Firefly Garden* and *Eyebrow Elevator* (and disable controls cleanly during `demo` / `retry` / `replay`).

## Verification

- **Unit tests:**
  - `playFaceTracker.test.ts`: Verify `decoder.liveStatus()` reports categorical `livePose` (`"rest"`, `"smile"`, `"brows"`, `"oo"`, `"ee"`, `null`) and `needsRelax: true` while latched without altering `update()`'s return shape.
  - `playFaceGames.test.ts`: Verify `lastMismatch` populates on wrong note/move during `listen`, surfaces `"That was <Move>"` in the `retry` prompt, and clears when `listen` resumes.
  - `playFaceStage.test.tsx`: Verify visual setup steps, Phase Banner (`WATCH` / `YOUR TURN — COPY` / `YOUR TURN — CREATE` / `STEP 1` / `STEP 2`), numbered step-slot tracker, 2-step active button highlighting, live camera status pill (`Camera sees: ...` & `Relax your face first`), fullscreen request on camera/practice start, fullscreen toggle button, and fullscreen exit on close — while keeping all existing privacy/no-workout assertions green.
  - `playPage.test.tsx`: Verify Movement games request fullscreen on launch, render the Full Screen toggle button, apply full-screen stage styling during active play, and exit fullscreen on close.
- **Full validation:** Run `npm test`, `npm run typecheck`, `npm run build`, and live browser visual screenshot verification of both a Face Play game (*Mirror Mischief* & *Eyebrow Elevator*) and a Movement game (*Crocodile River Dash*) in full-viewport play.
