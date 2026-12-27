# Face Play Clarity & Full-Screen Gameplay Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Redesign all four Face Play games so every phase, expected move, camera detection state, and retry reason is unmistakable at a glance, and move all 31 WalkWise Play games (Movement + Face Play) to true Full Screen while playing.

**Architecture:** Extract native browser Fullscreen lifecycle into a small shared `src/play/useFullscreenStage.ts` hook used by both `PlayStageModal` and `FacePlayStage`, expand active-play CSS to an edge-to-edge `100vw × 100dvh` theater layout, expose privacy-safe categorical `liveStatus()` from `ExpressionDecoder` plus `lastMismatch` from `faceGames.ts`, and rebuild `FacePlayStage` / `FacePlayScene` around a unified full-screen stage with phase banners, visual step slots, live camera badges, and active-step controls.

**Tech Stack:** React, TypeScript, SVG, CSS (`glass.css`), Fullscreen API, Vitest / Testing Library, Vite. All `npm` commands run in `frontend/`.

**Spec:** [Face Play Clarity & Full-Screen Design](../specs/2026-12-13-face-play-clarity-and-fullscreen-design.md)

## Global Constraints

- Preserve all Face Play privacy guarantees: video-only camera, no recording, no microphone, no emotion inference, no expression-strength numbers or meters, no workout/calorie logging (`logExercise` never called), `30`- and `60`-second face rounds, and full camera-free Practice Mode.
- Preserve existing `ExpressionDecoder.update()` `{ framing, gesture }` return shape, `faceGames.ts` beat timings (`LEAD_IN_SEC = 0.5`, `BEAT_SEC = 1.0`, `SHOW_SEC = 0.75`), unique `role="status"` prompt per active Face Play dialog, existing prompt copy contracts (`"Give a small smile to light a firefly."`, `"Raise your brows to lift the elevator."`, `"Relax to open the doors."`, `"1: Oo."` / `"1: Smile."`, `"Your turn to lead"`, `"echoes your moves"`), and all 27 Movement games.
- Zero backend changes and zero unhandled promise rejections when the Fullscreen API is unavailable or denied.

## Review Focus

- Calling `requestFullscreen` / `exitFullscreen` in environments where the API is missing (`undefined`) or returns a rejected promise must never throw, stall game startup, or emit an unhandled rejection (Task 1 & Task 3).
- `ExpressionDecoder.liveStatus()` must return `{ livePose: null, needsRelax: false }` whenever `framing !== "ready"` (missing, stale, or calibrating) and must never expose numeric blendshape values or break existing `update()` strict `.toEqual` assertions (Task 2).
- In `FacePlayStage`, rendering the Phase Banner, Step-Slot Tracker, and Live Camera Pill must keep `role="status"` strictly unique to `.face-prompt` and must not duplicate exact prompt text like `"1: Oo."` that tests query uniquely (Task 3).
- Pressing `Escape` while in Practice Mode or Camera Mode must still exit/pause cleanly, and closing either `PlayStageModal` or `FacePlayStage` must exit native fullscreen if active without throwing when already non-fullscreen (Tasks 1 & 3).
- In `PlayStageModal`, full-screen `.play-overlay--fullscreen` sizing must keep canvas aspect ratio intact (`aspect-ratio: var(--play-ratio)`) so camera and avatar pose coordinates never distort across desktop and mobile viewports (Task 1).

---

### Task 1: Shared Fullscreen Hook & Movement Stage Full-Screen Layout

**Files:**
- Create: `frontend/src/play/useFullscreenStage.ts`
- Modify: `frontend/src/pages/PlayPage.tsx` (invoke `requestStageFullscreen()` when launching a Movement game)
- Modify: `frontend/src/components/PlayStageModal.tsx` (use `useFullscreenStage()`, add Full Screen toggle button in `.play-tools`, call `enter()` on `Start Now` / `Play in Practice Mode`, call `exit()` on close/unmount, add `.play-overlay--fullscreen` during active phases)
- Modify: `frontend/src/theme/glass.css` (add `.play-overlay--fullscreen` edge-to-edge full-viewport layout styles)
- Test: `frontend/src/__tests__/playPage.test.tsx`

**Interfaces:**
- Consumes: standard DOM Fullscreen API (`document.documentElement.requestFullscreen`, `document.exitFullscreen`, `document.fullscreenElement`, `fullscreenchange`).
- Produces:
  - `export function isFullscreenSupported(): boolean`
  - `export function requestStageFullscreen(): void`
  - `export function exitStageFullscreen(): void`
  - `export interface FullscreenStageControls { supported: boolean; isFullscreen: boolean; enter: () => void; exit: () => void; toggle: () => void; }`
  - `export function useFullscreenStage(): FullscreenStageControls`

- [ ] **Step 1: Write failing fullscreen & full-viewport tests in `frontend/src/__tests__/playPage.test.tsx`**

Add tests asserting:
1. Launching a Movement game calls `document.documentElement.requestFullscreen`, applies `play-overlay--fullscreen` during active play, renders an accessible `"Enter full screen"` / `"Exit full screen"` toggle button in the stage header, and calls `document.exitFullscreen` when closing the modal while fullscreen is active.
2. When `requestFullscreen` rejects with a `DOMException` (or is undefined), launching and playing a Movement game proceeds smoothly with zero uncaught errors.

- [ ] **Step 2: Run targeted test to verify it fails**

Run: `npm test -- src/__tests__/playPage.test.tsx`
Expected: FAIL because `useFullscreenStage`, fullscreen toggle button, and `play-overlay--fullscreen` do not exist yet.

- [ ] **Step 3: Implement `useFullscreenStage.ts` and wire Movement full-screen play**

1. Create `frontend/src/play/useFullscreenStage.ts` implementing `isFullscreenSupported`, `requestStageFullscreen`, `exitStageFullscreen`, and `useFullscreenStage`. Guard every browser call with `try/catch` and `Promise.resolve(...).catch(() => undefined)`.
2. In `frontend/src/pages/PlayPage.tsx`: call `requestStageFullscreen()` inside `launch()` when `!isFaceGame(game)` (Face Play enters fullscreen on `Use camera` / `Play with keys or touch` so the user reads the setup steps comfortably first, OR enters on launch — wait: entering on launch for Movement games guarantees camera auto-framing starts in fullscreen!).
3. In `frontend/src/components/PlayStageModal.tsx`: call `useFullscreenStage()`, add `Maximize2` / `Minimize2` toggle button (`aria-label={fullscreen.isFullscreen ? "Exit full screen" : "Enter full screen"}`) when `fullscreen.supported` in `.play-tools`, call `fullscreen.enter()` in `startNow` and `startPractice`, call `fullscreen.exit()` in `releaseEverything` (called on close and unmount), and add `play-overlay--fullscreen` on `.play-overlay` when `ACTIVE_PHASES.has(phase)`.
4. In `frontend/src/theme/glass.css`: style `.play-overlay--fullscreen` with `padding: 0.35rem 0.65rem 0.5rem`, slim `.play-header`, and expanded `.play-arena { width: min(100vw - 1.3rem, calc((100dvh - 6.8rem) * var(--play-ratio))); }` while preserving `aspect-ratio: var(--play-ratio)` and mobile responsiveness.

- [ ] **Step 4: Run tests and typecheck**

Run: `npm test -- src/__tests__/playPage.test.tsx && npm run typecheck`
Expected: PASS with zero type errors.

- [ ] **Step 5: Commit**

```bash
git add frontend/src/play/useFullscreenStage.ts frontend/src/pages/PlayPage.tsx frontend/src/components/PlayStageModal.tsx frontend/src/theme/glass.css frontend/src/__tests__/playPage.test.tsx
git commit -m "feat(play): add full-screen stage hook and edge-to-edge movement play

Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```

---

### Task 2: Categorical Live Camera Status & Sequence Mismatch Context

**Files:**
- Modify: `frontend/src/play/face/expressions.ts`
- Modify: `frontend/src/play/face/useFaceCamera.ts`
- Modify: `frontend/src/play/face/faceGames.ts`
- Test: `frontend/src/__tests__/playFaceTracker.test.ts`, `frontend/src/__tests__/playFaceGames.test.ts`

**Interfaces:**
- Consumes: existing `ExpressionDecoder`, `ExpressionUpdate`, `FaceGesture`, `FaceRound` contracts.
- Produces:
  - `export interface ExpressionLiveStatus { readonly livePose: FaceGesture | null; readonly needsRelax: boolean; }` (`expressions.ts`)
  - `ExpressionDecoder.prototype.liveStatus(): ExpressionLiveStatus` (`expressions.ts`)
  - `export type FaceCameraRead = ExpressionUpdate & ExpressionLiveStatus;` returned by `useFaceCamera().read(nowMs)` (`useFaceCamera.ts`)
  - `SequenceRound.scene.lastMismatch: { readonly got: Exclude<FaceGesture, "rest">; readonly expected: Exclude<FaceGesture, "rest"> } | null` (`faceGames.ts`)

- [ ] **Step 1: Write failing unit tests in `playFaceTracker.test.ts` and `playFaceGames.test.ts`**

1. In `frontend/src/__tests__/playFaceTracker.test.ts`: assert `decoder.liveStatus()` returns `{ livePose: null, needsRelax: false }` during calibration/missing/stale, `{ livePose: "rest", needsRelax: false }` when relaxed, `{ livePose: "smile", needsRelax: true }` once a smile settles and stays held, and clears `needsRelax` back to `false` once released to neutral — while all existing `update()` strict `.toEqual` tests stay untouched.
2. In `frontend/src/__tests__/playFaceGames.test.ts`: assert a wrong gesture in `listen` sets `scene.lastMismatch = { got, expected }`, includes `"That was <Label>"` AND `"watch the same"` in `prompt`, and clears `lastMismatch` to `null` once `retry` finishes and `listen` resumes.

- [ ] **Step 2: Run targeted tests to verify they fail**

Run: `npm test -- src/__tests__/playFaceTracker.test.ts src/__tests__/playFaceGames.test.ts`
Expected: FAIL because `decoder.liveStatus` and `scene.lastMismatch` do not exist yet.

- [ ] **Step 3: Implement `liveStatus()` in `expressions.ts`, expose in `useFaceCamera.ts`, and add `lastMismatch` in `faceGames.ts`**

1. In `expressions.ts`: track `private currentPose: FaceGesture | null = null` updated from `classify(strengths, this.neutral)` on ready frames and cleared to `null` in `lose()` / `calibrate()`; implement `liveStatus(): ExpressionLiveStatus` returning `{ livePose: this.framing === "ready" ? this.currentPose : null, needsRelax: this.framing === "ready" && this.latched.size > 0 }`. Keep `update()` return value strictly `{ framing, gesture }`.
2. In `useFaceCamera.ts`: export `FaceCameraRead = ExpressionUpdate & ExpressionLiveStatus` and return `{ ...result, ...attempt.decoder.liveStatus() }` from `read(nowMs)` (and `{ framing: "missing", gesture: null, livePose: null, needsRelax: false }` when inactive).
3. In `faceGames.ts`: add `lastMismatch: { readonly got: Choice; readonly expected: Choice } | null` to `SequenceRound["scene"]`, populate it on mismatch in `acceptInput`, format the `retry` intro as `` `That was ${CUE_LABEL[mismatch.got]} — ${base}` `` when `lastMismatch` is set (preserving case-insensitive `"watch the same tune again."` / `"watch the same two moves again."`), and clear `lastMismatch: null` when returning to `listen` or starting `newDemo`.

- [ ] **Step 4: Run tests and typecheck**

Run: `npm test -- src/__tests__/playFaceTracker.test.ts src/__tests__/playFaceGames.test.ts && npm run typecheck`
Expected: PASS with zero type errors.

- [ ] **Step 5: Commit**

```bash
git add frontend/src/play/face/expressions.ts frontend/src/play/face/useFaceCamera.ts frontend/src/play/face/faceGames.ts frontend/src/__tests__/playFaceTracker.test.ts frontend/src/__tests__/playFaceGames.test.ts
git commit -m "feat(play): add categorical live face status and clear mismatch feedback

Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```

---

### Task 3: Full-Screen Crystal-Clear Face Play Stage, Scene & Full Verification

**Files:**
- Modify: `frontend/src/components/FacePlayScene.tsx`
- Modify: `frontend/src/components/FacePlayStage.tsx`
- Modify: `frontend/src/theme/glass.css`
- Test: `frontend/src/__tests__/playFaceStage.test.tsx`

**Interfaces:**
- Consumes: `useFullscreenStage` (Task 1); `FaceCameraRead` (`useFaceCamera.ts`, Task 2); `SequenceRound["scene"]["lastMismatch"]` (`faceGames.ts`, Task 2).
- Produces: Full-screen single-focus Face Play theater UI with numbered visual setup steps, prominent Phase Banner, visual Step-Slot & 2-Step Trackers, bold Mirror/Studio/Garden/Elevator on-scene cues, live camera status pill beside corner PiP preview, active-step Practice button highlight, and native Full Screen enter/toggle/exit.

- [ ] **Step 1: Write failing UI & fullscreen tests in `frontend/src/__tests__/playFaceStage.test.tsx`**

Add tests asserting:
1. Setup view renders numbered step-by-step instructions (`role="list"`, `aria-label="Steps to play"`) for each game.
2. Active play expands the dialog with `face-dialog--playing`, enters native fullscreen on `Use camera` / `Play with keys or touch`, provides an accessible `"Enter full screen"` / `"Exit full screen"` toggle button, and exits native fullscreen on `Close game` / `Escape`.
3. *Eyebrow Elevator* and *Firefly Garden* render the explicit 2-step tracker (`aria-label="Two-step guide"`) highlighting Step 1 (`data-active="true"`) during `act` and Step 2 during `relax`, and highlight the active Practice control (`data-next="true"`) accordingly.
4. *Silent Sound Studio* and *Mirror Mischief* render the prominent Phase Banner (`WATCH`, `YOUR TURN — COPY`, `YOUR TURN — CREATE`, `PLAYING YOUR CREATION`), numbered step slots (`aria-label="Sequence progress"`), and mismatch feedback (`That was ...`) after a wrong move while keeping `role="status"` unique.
5. Camera mode renders the live categorical camera status pill (`"Camera sees: Relaxed"` → `"Camera sees: Smile"` / `"Relax your face first"`) with zero strength numbers or percentages.

- [ ] **Step 2: Run targeted tests to verify they fail**

Run: `npm test -- src/__tests__/playFaceStage.test.tsx`
Expected: FAIL for missing step guides, phase banner, live camera pill, and fullscreen behavior.

- [ ] **Step 3: Upgrade `FacePlayScene.tsx`, `FacePlayStage.tsx`, and `glass.css`**

1. **`FacePlayScene.tsx`:**
   - Add bold callout pill on `Mirror` showing `"Smile!"` / `"Raise brows!"` when `pose` is active, plus clearer arched brows and bright cheek/smile accent.
   - Enlarge `Studio` `"Oo"` / `"Ee"` callout pill with clear music note accent.
   - Enhance `Garden` leaf glow ring (`!lit`) & golden release sparkles (`lit`), and `Elevator` passenger nameplate pill (`Fox`, `Rabbit`, `Robin`, `Otter`) + glowing upward lift indicator (`!doorsOpen`).
2. **`FacePlayStage.tsx`:**
   - Wire `useFullscreenStage()`: call `enter()` in `useCamera()` and `practice()`, call `exit()` on close (`Close game`, `Back to games`, `Escape`, and unmount), and render the `Maximize2` / `Minimize2` toggle button in `.face-actions` when `supported`.
   - Track `livePose` and `needsRelax` from `read(now)` in camera mode (updating React state only when values change to avoid extra renders).
   - Render numbered setup steps (`aria-label="Steps to play"`) in `setup` mode.
   - In active play (`camera` / `practice`), render the unified full-screen single-focus theater layout:
     - Compact top bar with title, timer (`role="timer"`), turns (`aria-label="Completed turns"`), Full Screen toggle, Mute, Close.
     - Prominent color-coded **Phase Banner** (`WATCH` / `YOUR TURN — COPY` / `YOUR TURN — CREATE` / `PLAYING YOUR CREATION` / `STEP 1 OF 2` / `STEP 2 OF 2 — NOW RELAX`) + single unique `<p className="face-prompt" role="status">`.
     - Large centered `<figure className="face-figure">` containing `<FacePlayScene>` + corner mirrored PiP `<video>` and **Live Camera Status Pill** (`Camera sees: ...` / `Relax your face first to repeat`) during Camera Mode, while keeping `<figcaption>{sceneCaption}</figcaption>` intact.
     - **Step Tracker Strip** below the figure: 2-step guide (`aria-label="Two-step guide"`) for Firefly/Elevator, or numbered sequence slots (`aria-label="Sequence progress"`) for Studio/Mirror (using separate `<span>` elements for index and label so `getByText(/1: Oo\./)` stays uniquely matched to the prompt!).
     - Accessible **Practice controls** (`aria-label="Practice controls"`) with `data-next="true"` + `.face-key--next` highlighting the expected next step on 2-step games.
3. **`glass.css`:**
   - Style `.face-overlay--playing` (`padding: 0`) and `.face-dialog--playing` (`width: 100vw; max-width: none; height: 100dvh; border-radius: 0; display: grid; grid-template-rows: auto 1fr;`), centered full-screen `.face-theater` layout, color-coded `.face-phase-pill`, `.face-steps` / `.face-slots` step cards, corner `.face-pip` camera bubble + `.face-live-pill`, `.face-key--next` active button highlight, and crisp mobile media queries.

- [ ] **Step 4: Run full frontend test suite, typecheck, and production build**

Run: `npm test && npm run typecheck && npm run build`
Expected: ALL frontend test files PASS (0 failures), zero TypeScript errors, clean Vite production build.

- [ ] **Step 5: Browser visual verification & commit**

Start a temporary Vite dev server, visually inspect screenshots of **Mirror Mischief**, **Eyebrow Elevator**, and **Crocodile River Dash** in full-screen active play to confirm zero overlaps and unmistakable clarity, stop the dev server, and commit:

```bash
git add frontend/src/components/FacePlayScene.tsx frontend/src/components/FacePlayStage.tsx frontend/src/theme/glass.css frontend/src/__tests__/playFaceStage.test.tsx
git commit -m "feat(play): redesign Face Play for clarity and full-screen theater play

Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```
