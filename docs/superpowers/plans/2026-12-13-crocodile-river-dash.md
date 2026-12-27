# Crocodile River Dash Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deliver **Crocodile River Dash** (`kids_croc_swim`) in the Kids section of WalkWise Play — a 3-lane Subway Surfers–style swimming runner steered by head movement, powered by proper Freestyle and Breaststroke form/cadence, with gem trails and a chaser crocodile.

**Architecture:** Isolate body-scale-normalized swim-stroke classification and head-lane tracking into `src/play/engines/swimStroke.ts`, build the deterministic 3-lane runner and crocodile chase engine in `src/play/engines/kidsCrocSwim.ts`, render the perspective tropical river, buddy hero, and cartoon crocodile in `src/play/render/crocSwimLayer.ts`, and wire `kids_croc_swim` into the existing WalkWise Play catalog, stage modal, card art, local star shelf, and tests.

**Tech Stack:** React, TypeScript, Canvas 2D, SVG, Vitest / Testing Library, Vite. All commands below run in `frontend/`.

**Spec:** [Crocodile River Dash Design](../specs/2026-12-13-crocodile-river-dash-design.md)

## Global Constraints

- Game ID `kids_croc_swim`, title `"Crocodile River Dash"`, `mode: "kids"`, `seatedFriendly: true`, `postureFocus: false`, `yogaFocus: false`, `bodyLabel: "Head & Swimming Arms"`, `requiredZones: ["hands", "torso"]`, `accentColor: "#14B8A6"`, `exercise_slug: "custom"`, `exercise_name: "Family Crocodile River Swim"`, `category: "micro_burst"`, `approxMet: 4.5`, `defaultDurationSec: 90`, `durationChoicesSec: [60, 120, 180]`.
- Zero backend changes, zero video/landmark recording, no trademarked names/copy (`FORBIDDEN_COPY` / `BORROWED_NAMES` rules), local-only solo kids scores, preserve existing Family Co-Play logging rules and all 26 existing Play games.
- Pure TypeScript engines (no React/DOM/Canvas imports); deterministic seeded RNG; clamped `dtSec`; works with `KeyboardPoseController` (arrows/A/D + alternating Q/E), `MotionFallbackTracker`, `reducedMotion`, and mute.

## Review Focus

- Rapid chest-level wrist wiggles, repeated single-arm waving, synchronized in-place arm bobbing, or holding a static T-pose must record `0` clean strokes, never boost swim speed, and show a friendly form cue (Task 1).
- Brief `pose.head` occlusion during a high arm stroke must fall back to `shoulderCenter.x` (or hold the current lane if both drop) without snapping to center or producing `NaN` (Task 1).
- Pressing `ArrowLeft`/`ArrowRight` on frame 1 in Practice Mode (`pose.source === "practice"`) must immediately steer to lane `0`/`2` using fixed `headCenterX = 0.5` instead of calibrating center to the pressed lane (Tasks 1–2).
- Every obstacle wave must keep at least 1 open lane; reaching `crocGap <= 0` must deduct at most 1 of 5 hearts and activate a `1.6s` splash-escape shield blocking back-to-back damage; out-of-frame `> 0.4s` must pause croc chase drain so tracking drops never steal hearts (Task 2).
- `crocSwimLayer` must emit only finite coordinates, non-negative radii, valid CSS colors, and balanced `save`/`restore` across Avatar View, Camera View, and Reduced Motion; adding `kids_croc_swim` must preserve existing `localStorage` stars and keep solo kids rounds off `logExercise` (Tasks 3–4).

---

### Task 1: Swim-Stroke Form Classifier & Head-Lane Tracker

**Files:**
- Create: `frontend/src/play/engines/swimStroke.ts`
- Test: `frontend/src/__tests__/playCrocSwim.test.ts`

**Interfaces:**
- Consumes: `BodyPose`, `StandingCalibration` (`src/play/types.ts`); `approach`, `clamp`, `clampDt`, `usablePoint` (`src/play/engines/engineUtils.ts`).
- Produces:
  - `export type SwimStyle = "none" | "freestyle" | "breaststroke";`
  - `export type SwimLane = 0 | 1 | 2;`
  - `export interface SwimTrackerState` (serializable immutable state: `headCenterX`, `headCalibSamples`, `headCalibElapsedSec`, `headCalibrated`, `lane: SwimLane`, `leftArmPhase`, `rightArmPhase`, `lastPullSide`, `lastPullAgeSec`, `breastPhase`, `breastAgeSec`, `strokeHistory: ReadonlyArray<{ ageSec: number; weight: number; style: Exclude<SwimStyle, "none"> }>`, `swimSpeed: number`, `activeStyle: SwimStyle`, `wiggleSec: number`, `lastLeftWrist`, `lastRightWrist`, `formCue: string | null`, `cleanStrokes: number`, `visible: boolean`).
  - `export interface SwimStepResult { state: SwimTrackerState; newStrokes: number; styleJustSwitched: boolean; }`
  - `export const SWIM_MIN_SPEED = 0.18;`, `export const SWIM_SAFE_SPEED = 0.45;`, `export const SWIM_TURBO_SPEED = 0.78;`
  - `export function createSwimTrackerState(): SwimTrackerState`
  - `export function stepSwimTracker(state: SwimTrackerState, pose: BodyPose | null, calibration: StandingCalibration, dtSec: number): SwimStepResult`

- [ ] **Step 1: Write failing kinematics and head-lane tests in `frontend/src/__tests__/playCrocSwim.test.ts`**

Create `frontend/src/__tests__/playCrocSwim.test.ts` with a synthetic mirrored `BodyPose` helper and tests asserting:
1. Alternating Freestyle cycles (`leftWrist` high `y <= shoulderY + 0.12 * torso` then low `y >= shoulderY + 0.62 * torso`, followed by `rightWrist` high then low) increment `cleanStrokes`, set `activeStyle === "freestyle"`, and raise `swimSpeed >= SWIM_TURBO_SPEED` at brisk cadence while capping cleanly `<= 1.0`.
2. Repeating only the left arm, synchronized in-place up-down bobbing of both arms within `0.20s`, and rapid small chest-height wrist wiggles (`y` oscillating between `0.40` and `0.46`) all leave `cleanStrokes === 0`, keep `swimSpeed <= SWIM_MIN_SPEED + 0.05`, and populate `formCue`.
3. Symmetrical Breaststroke cycles (`wristSpan <= 1.25 * sw` gathered → `wristSpan >= 1.90 * sw` with `leftWrist.x <= leftShoulder.x - 0.45 * sw` and `rightWrist.x >= rightShoulder.x + 0.45 * sw` and `|leftWrist.y - rightWrist.y| <= 0.45 * torso` → back to gathered within `2.2s`) increment `cleanStrokes`, set `activeStyle === "breaststroke"`, and raise `swimSpeed`; holding a static wide T-pose or narrow chest wiggles yields `0` strokes.
4. Idle frames smoothly decay `swimSpeed` down toward `SWIM_MIN_SPEED`.
5. Head steering calibrates `headCenterX` over `0.4s` (clamped `[0.35, 0.65]`), switches to lane `0` / `2` at `|dx| >= laneStep` (`clamp(sw * 0.55, 0.085, 0.13)`), stays in lane `0` when returning only to `-0.80 * laneStep` (hysteresis), returns to lane `1` at `|dx| <= 0.62 * laneStep`, falls back to `shoulderCenter.x` when `head` is `null`, holds current lane when both drop, and uses fixed `headCenterX = 0.5` immediately on frame 1 when `pose.source === "practice"`.

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- src/__tests__/playCrocSwim.test.ts`
Expected: FAIL because `src/play/engines/swimStroke.ts` does not exist yet.

- [ ] **Step 3: Implement `frontend/src/play/engines/swimStroke.ts`**

Implement `createSwimTrackerState` and `stepSwimTracker` matching the exact normalized thresholds in the spec:
- Derive `shoulderWidth` from usable shoulders (fallback `calibration.standingShoulderWidth ?? 0.2`, clamped `[0.12, 0.36]`) and `torsoHeight` from usable shoulders/hips or `calibration.torsoHeight` (clamped `[0.16, 0.45]`). Derive `headY` from usable `pose.head?.y ?? shoulderY - 0.55 * torsoHeight`.
- Run Freestyle (`idle | high | low`, `1.8s` pull window, `0.20s` anti-simultaneous guard, alternating side check or opposite wrist higher by `>= 0.25 * torsoHeight`) and Breaststroke (`idle | gathered | wide_sweep`, `2.2s` cycle window, weight `2` freestyle-equivalent pulls per completed sweep).
- Age `strokeHistory` by `dt` and retain entries `< 3.5s`; compute capped cadence (`min(2.2, totalWeight / 3.5)`), map to `targetSpeed ∈ [0.18, 1.0]`, ease `swimSpeed` with faster rise (`rate = 5.5`) and gentle water-glide decay (`rate = 1.6`).
- Track wrist speed when no strokes complete; after `> 1.2s` of motion (`> 0.35 / sec`) with no clean strokes, set a clear coaching cue (`"Big full strokes — reach high & pull low, or sweep wide!"`).
- Implement head-lane calibration (`0.4s` camera average clamped `[0.35, 0.65]`, immediate `0.5` for `pose.source === "practice"`), occlusion fallback (`head → shoulderCenter → hold`), and `38%` return-to-center hysteresis.

- [ ] **Step 4: Run tests and typecheck**

Run: `npm test -- src/__tests__/playCrocSwim.test.ts && npm run typecheck`
Expected: PASS with zero type errors.

- [ ] **Step 5: Commit**

```bash
git add frontend/src/play/engines/swimStroke.ts frontend/src/__tests__/playCrocSwim.test.ts
git commit -m "feat(play): add swim-stroke form classifier and head-lane tracker

Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```

---

### Task 2: Crocodile River Dash Game Engine

**Files:**
- Create: `frontend/src/play/engines/kidsCrocSwim.ts`
- Modify: `frontend/src/__tests__/playCrocSwim.test.ts`

**Interfaces:**
- Consumes: `SwimLane`, `SwimStyle`, `SwimTrackerState`, `SWIM_MIN_SPEED`, `SWIM_SAFE_SPEED`, `SWIM_TURBO_SPEED`, `createSwimTrackerState`, `stepSwimTracker` (`src/play/engines/swimStroke.ts`); `BuddyId`, `GameSoundEvent`, `GameStartConfig`, `GameStepInput`, `RenderableParticle` (`src/play/types.ts`); `DEFAULT_SEED`, `appendParticles`, `approach`, `clamp`, `clampDt`, `countLabel`, `createRng`, `formatElapsed`, `honestElapsedSec`, `roundDurationMin`, `spawnBurst`, `starsForReps`, `stepParticles` (`src/play/engines/engineUtils.ts`).
- Produces:
  - `export type CrocObstacleKind = "log" | "rock" | "baby_croc";`
  - `export type SwimGemKind = "sapphire" | "emerald" | "ruby";`
  - `export interface CrocObstacle { id: string; lane: SwimLane; z: number; kind: CrocObstacleKind; hit: boolean; }`
  - `export interface SwimGem { id: string; lane: SwimLane; z: number; kind: SwimGemKind; collected: boolean; }`
  - `export interface CrocSwimState` (exact shape compatible with `BaseGameState<"kids_croc_swim">`: `kind: "kids_croc_swim"`, `ended`, `score`, `reps`, `combo`, `maxCombo`, `particles`, `prompt`, plus `buddy: BuddyId`, `hearts`, `maxHearts`, `invulnerableSec`, `stumbleSec`, `celebrateSec`, `chompSec`, `crocGap`, `crocLanePos`, `lanePos`, `targetLane: SwimLane`, `swimSpeed`, `activeStyle: SwimStyle`, `cleanStrokes`, `distanceMeters`, `scrollOffset`, `unseenSec`, `playerVisible`, `warningCooldownSec`, `obstacles: CrocObstacle[]`, `gems: SwimGem[]`, `nextWaveIn`, `nextEntityId`, `tracker: SwimTrackerState`, `rngSeed`).
  - `export const CROC_START_HEARTS = 5;`, `export const CROC_SHIELD_SEC = 1.6;`, `export const HERO_Z = 0.8;`
  - `export const kidsCrocSwimEngine` (`id: "kids_croc_swim"`, `createInitialState`, `step`, `summarize`).

- [ ] **Step 1: Write failing engine & Practice Mode tests in `frontend/src/__tests__/playCrocSwim.test.ts`**

Extend `frontend/src/__tests__/playCrocSwim.test.ts` with tests asserting:
1. Initial state has `hearts === 5`, `crocGap === 0.72`, `targetLane === 1`, `lanePos === 1`, `ended === false`.
2. Over 30 simulated waves across multiple seeds, every wave group leaves **at least 1 open lane** (never all 3 lanes blocked at similar `z`) and spawns a guiding gem line in an open lane.
3. Moving into a gem's lane as it crosses `HERO_Z` (`0.74..0.86`) increments `reps` and `combo`, emits `"star"`, and awards `1.5×` rounded bonus points when `swimSpeed >= SWIM_TURBO_SPEED` vs cruise speed; clean strokes add `+5` points each.
4. Hitting a `log`/`rock` (`-0.34`) or `baby_croc` (`-0.42`) triggers `stumbleSec > 0`, resets `combo` to `0`, drops `swimSpeed`, emits `"bonk"`, and reduces `crocGap`.
5. Idle/slow frames (`swimSpeed < SWIM_SAFE_SPEED`) drain `crocGap`, emit `"warning"` once `crocGap < 0.35`, and when `crocGap <= 0` deduct `1` heart, reset `crocGap` to `0.68`, activate `invulnerableSec === 1.6`, and prevent a second heart loss while shielded; losing the 5th heart sets `ended = true` and emits `"complete"`.
6. Clean swimming (`swimSpeed >= SWIM_SAFE_SPEED`) widens `crocGap` back toward `1.0`.
7. Prolonged `pose = null` (`> 0.4s`) pauses `crocGap` drain and obstacle spawning and sets a framing prompt.
8. End-to-end Practice Mode test driving `kidsCrocSwimEngine` with `KeyboardPoseController` (`ArrowLeft`/`ArrowRight` + alternating `Q`/`E`) verifies lane changes, swim speed climb, and gem pickup.
9. `summarize(state, 90)` awards `1` star (`< 12` gems), `2` stars (`12..24`), `3` stars (`>= 25`), and includes gems caught, clean strokes, and meters swum in `detail`.

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- src/__tests__/playCrocSwim.test.ts`
Expected: FAIL because `src/play/engines/kidsCrocSwim.ts` does not exist yet.

- [ ] **Step 3: Implement `frontend/src/play/engines/kidsCrocSwim.ts`**

Implement `kidsCrocSwimEngine` using `stepSwimTracker` from Task 1 and the exact spec physics:
- `worldSpeed = (0.22 + swimSpeed * 0.44) * (stumbleSec > 0 ? 0.5 : 1)`; advance `scrollOffset += worldSpeed * dt`, `distanceMeters += worldSpeed * 18 * dt`, and all entities' `z += worldSpeed * dt` (pruning `z > 1.15`).
- Ease `lanePos` toward `targetLane` (`rate = 14`) and `crocLanePos` toward `lanePos` (`rate = 4.5`).
- Spawn solvable waves when framed and `nextWaveIn <= 0`: choose 1–2 obstacle lanes (leaving ≥1 open lane; increase 2-obstacle probability and `baby_croc` chance gently with `distanceMeters`), spawn `2–4` guiding gems along an open lane (`sapphire` `+10`, `emerald` `+20`, rare `ruby` `+35`).
- Resolve gem pickups (`|lanePos - lane| < 0.50`, `z ∈ [0.74, 0.86]`) and obstacle collisions (`|lanePos - lane| < 0.42`, `z ∈ [0.74, 0.86]`, skipped while `invulnerableSec > 0`).
- Apply `crocGap` chase physics, throttled `"warning"` when crossing `< 0.35`, and chomp → splash-escape recovery (`hearts -= 1`, `crocGap = 0.68`, `invulnerableSec = 1.6`, `chompSec = 0.7`, `swimSpeed = max(swimSpeed, 0.55)`).
- Produce clear, kid-friendly prompts prioritized: ended → out-of-frame → chomp/shield → croc danger → stumble → form cue → turbo/nice → ready.
- Note: leave `summarize`'s return type structurally compatible with `GameResultSummary` (widened cleanly to `GameEngine<CrocSwimState>` in Task 4 when `"kids_croc_swim"` joins `KidsGameId`).

- [ ] **Step 4: Run tests and typecheck**

Run: `npm test -- src/__tests__/playCrocSwim.test.ts && npm run typecheck`
Expected: PASS with zero type errors.

- [ ] **Step 5: Commit**

```bash
git add frontend/src/play/engines/kidsCrocSwim.ts frontend/src/__tests__/playCrocSwim.test.ts
git commit -m "feat(play): implement Crocodile River Dash game engine

Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```

---

### Task 3: Perspective Jungle River Canvas Renderer

**Files:**
- Create: `frontend/src/play/render/crocSwimLayer.ts`
- Modify: `frontend/src/__tests__/playCrocSwim.test.ts`

**Interfaces:**
- Consumes: `CrocSwimState`, `CrocObstacle`, `SwimGem`, `HERO_Z` (`src/play/engines/kidsCrocSwim.ts`); `Stage`, `TAU`, `clamp`, `clamp01`, `finiteOr`, `rgba`, `roundedRectPath`, `starPath`, `wrap` (`src/play/render/drawHelpers.ts`); `drawBuddyAvatar` (`src/play/render/avatars.ts`).
- Produces:
  - `export function projectRiverPoint(stage: Stage, lanePos: number, z: number): { x: number; y: number; scale: number; laneWidth: number }`
  - `export function drawCrocSwim(stage: Stage, state: CrocSwimState): void`

- [ ] **Step 1: Write failing canvas safety & rendering tests in `frontend/src/__tests__/playCrocSwim.test.ts`**

Add a `drawCrocSwim` test block (using a strict Canvas 2D call recorder checking finite arguments, non-negative radii, non-zero `scale`, valid CSS colors, positive `fillText` maxWidth, and balanced `save`/`restore` depth `=== 0`) asserting:
1. `projectRiverPoint` maps `z = 0` near horizon (`y ≈ 0.24h`, narrow) and `z = 1` near foreground (`y ≈ 0.98h`, wide) monotonically with positive `scale` across all lanes `0..2`.
2. `drawCrocSwim` renders cleanly with `problems === []` and `depth() === 0` across:
   - Avatar View (`cameraShown: false`) and Camera View (`cameraShown: true`)
   - Active states containing all 3 obstacle kinds (`log`, `rock`, `baby_croc`), all 3 gem kinds (`sapphire`, `emerald`, `ruby`), Freestyle & Breaststroke animations, Turbo speed, croc danger (`crocGap = 0.2`), splash shield (`invulnerableSec = 1.2`), stumble (`stumbleSec = 0.3`), and chomp (`chompSec = 0.5`)
   - `reduced: true` (identical output at `clock = 0` vs `clock = 5`) and tiny viewport (`160 × 120`) / NaN state edges.

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- src/__tests__/playCrocSwim.test.ts`
Expected: FAIL because `src/play/render/crocSwimLayer.ts` does not exist yet.

- [ ] **Step 3: Implement `frontend/src/play/render/crocSwimLayer.ts`**

Implement `projectRiverPoint` and `drawCrocSwim` (pure, deterministic from `stage` + `state`):
- **Projection:** `t = clamp01(z) ** 1.45`; `y = h * (0.24 + 0.74 * t)`; `riverW = w * (0.24 + 0.64 * t)`; `laneWidth = riverW / 3`; `x = w * 0.5 + (lanePos - 1) * laneWidth`; `scale = 0.34 + 0.78 * t`.
- **Avatar View backdrop (`!stage.cameraShown`):** Sunlit tropical sky gradient, glowing sun, lush jungle banks with palm silhouettes, and sparkling turquoise perspective river with 3 scrolling lane dividers and water ripples.
- **Camera View overlay (`stage.cameraShown`):** Translucent river wash, glowing lane guide rails, and water shimmer over the mirrored camera feed.
- **Depth-sorted entities (back-to-front by `z`):**
  - `log` (warm ribbed timber with water foam), `rock` (mossy river stone with whitewater), `baby_croc` (cute emerald mini-croc snout/eyes/scales).
  - `sapphire`, `emerald`, `ruby` faceted glowing diamond gems bobbing gently above the water (frozen when `stage.reduced`).
- **Swimmer Hero (`z = HERO_Z`):** Draws chosen buddy via `drawBuddyAvatar`, water splash wake & foam ring, bright swim goggles + fluttering hero cape, animated Freestyle alternating or Breaststroke wide-sweep arms driven by `scrollOffset`/`swimSpeed`, Turbo sparkle aura, and shield bubble when `invulnerableSec > 0`.
- **Cartoon Chaser Crocodile (`z = HERO_Z + 0.08 + crocGap * 0.16`):** Friendly original emerald crocodile with yellow belly ridges, googly eyes, swishing tail, white wake, and animated snapping jaw opening wider when `crocGap < 0.35` or `chompSec > 0`.
- **Compact HUD Overlay:** On-canvas swim speed/style pill (`Freestyle` / `Breaststroke` / `Swim!`, speed bar, Turbo badge) and subtle 3-lane head-steering chevron bar.

- [ ] **Step 4: Run tests and typecheck**

Run: `npm test -- src/__tests__/playCrocSwim.test.ts && npm run typecheck`
Expected: PASS with zero canvas problems and zero type errors.

- [ ] **Step 5: Commit**

```bash
git add frontend/src/play/render/crocSwimLayer.ts frontend/src/__tests__/playCrocSwim.test.ts
git commit -m "feat(play): add perspective jungle river renderer for Crocodile River Dash

Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```

---

### Task 4: Play Hub, Stage Modal, Card Art, Scores & Full Verification

**Files:**
- Modify: `frontend/src/play/types.ts` (add `"kids_croc_swim"` to `KidsGameId`)
- Modify: `frontend/src/play/engines/kidsCrocSwim.ts` (implement `GameEngine<CrocSwimState>` & `BaseGameState<"kids_croc_swim">`)
- Modify: `frontend/src/play/catalog.ts` (add `kids_croc_swim` entry)
- Modify: `frontend/src/play/engines/registry.ts` (register `kidsCrocSwimEngine` & `CrocSwimState`)
- Modify: `frontend/src/play/render/gameLayers.ts` (route `kids_croc_swim` → `drawCrocSwim`)
- Modify: `frontend/src/play/render/stageRenderer.ts` (skip meadow backdrop & `drawPrivacyAvatar`, return `cameraShown ? HAND_RINGS : []` in `activeRingsFor`)
- Modify: `frontend/src/play/storage/kidsScores.ts` (add `kids_croc_swim` to `KIDS_GAME_IDS` & `emptyBoard()`)
- Modify: `frontend/src/components/PlayArt.tsx` (add original inline SVG `kids_croc_swim` card preview)
- Modify: `frontend/src/components/PlayResults.tsx` (add `kids_croc_swim: "Gems caught"` to `REP_LABEL`)
- Modify: `frontend/src/components/PlayStageModal.tsx` (include `kids_croc_swim` in `heartGame` HUD)
- Test: `frontend/src/__tests__/playCore.test.ts`, `frontend/src/__tests__/playKidsEngines.test.ts`, `frontend/src/__tests__/playCastleAndSafety.test.ts`, `frontend/src/__tests__/playPostureEngines.test.ts`, `frontend/src/__tests__/playYogaEngines.test.ts`, `frontend/src/__tests__/playRenderer.test.ts`, `frontend/src/__tests__/playPage.test.tsx`

**Interfaces:**
- Consumes: `kidsCrocSwimEngine`, `CrocSwimState` (Task 2); `drawCrocSwim` (Task 3).
- Produces: Fully discoverable, playable, and persisted `"kids_croc_swim"` (`Crocodile River Dash`) across the Kids Arcade and Seated filter.

- [ ] **Step 1: Add failing hub, storage, and renderer integration tests**

1. Update catalog count & ID expectations from `26` to `27` (adding `"kids_croc_swim"`) in `playCore.test.ts`, `playKidsEngines.test.ts`, `playCastleAndSafety.test.ts`, `playPostureEngines.test.ts`, and `playYogaEngines.test.ts`.
2. In `playCore.test.ts`, add a migration check verifying an older `localStorage` payload missing `kids_croc_swim` loads existing stars intact and defaults `kids_croc_swim` to `0`.
3. In `playRenderer.test.ts`, add `kids_croc_swim` rendering coverage through `renderPlayFrame` in Avatar View, Camera View, and Reduced Motion.
4. In `playPage.test.tsx`, add an integration test asserting `"Crocodile River Dash"` appears in the Kids tab and under the Seated / Desk filter, launches with the 5-heart HUD in Practice Mode (without calling `logExercise` on solo finish), and persists earned stars locally to `kidsScores`.

- [ ] **Step 2: Run targeted tests to verify they fail**

Run: `npm test -- src/__tests__/playCore.test.ts src/__tests__/playRenderer.test.ts src/__tests__/playPage.test.tsx`
Expected: FAIL for missing `kids_croc_swim` catalog entry, registry entry, preview art, and scores key.

- [ ] **Step 3: Wire `kids_croc_swim` across Play types, catalog, registry, renderer, modal, art, results, and scores**

Make the exact surgical edits in the 10 modified files listed above:
- `types.ts`: append `| "kids_croc_swim"` to `KidsGameId`.
- `kidsCrocSwim.ts`: declare `CrocSwimState extends BaseGameState<"kids_croc_swim">` and type `kidsCrocSwimEngine: GameEngine<CrocSwimState>`.
- `catalog.ts`: add `kids_croc_swim` entry matching Global Constraints verbatim.
- `registry.ts`: import and add `CrocSwimState` to `AnyGameState` and `kids_croc_swim: kidsCrocSwimEngine` to `ENGINES`.
- `gameLayers.ts`: delegate `case "kids_croc_swim": drawCrocSwim(stage, state); break;`.
- `stageRenderer.ts`: in `drawBackdrop`, skip `drawMeadowBackdrop` for `kids_croc_swim`; in `drawPrivacyAvatar`, fall through with the buddy-drawn kids games; in `activeRingsFor`, return `cameraShown ? HAND_RINGS : []` for `kids_croc_swim`.
- `PlayStageModal.tsx`: add `|| state.kind === "kids_croc_swim"` to `heartGame` in `readHud`.
- `PlayArt.tsx`: add `case "kids_croc_swim"` SVG illustration (turquoise river bend, smiling cartoon crocodile, sparkling gems, and swimming goggles/splashes).
- `PlayResults.tsx`: add `kids_croc_swim: "Gems caught"` to `REP_LABEL`.
- `kidsScores.ts`: add `"kids_croc_swim"` to `KIDS_GAME_IDS`, `bestScores`, and `bestStars`.

- [ ] **Step 4: Run full Play test suite, typecheck, and production build**

Run: `npm test -- src/__tests__/play && npm run typecheck && npm run build`
Expected: ALL Play tests PASS, zero TypeScript errors, clean Vite production build.

- [ ] **Step 5: Browser Practice Mode smoke test & commit**

Start the frontend dev server briefly, open the Play hub Kids tab in a browser, confirm **Crocodile River Dash** renders its card art and Seated filter badge, launch in Practice Mode, test lane switching (`ArrowLeft`/`ArrowRight`), Freestyle swimming (`Q`/`E`), gem pickup, crocodile chase, and results screen, and report separately whether a real webcam was available. Then stop the temporary server and commit:

```bash
git add frontend/src/play/types.ts frontend/src/play/catalog.ts frontend/src/play/engines/kidsCrocSwim.ts frontend/src/play/engines/registry.ts frontend/src/play/render/gameLayers.ts frontend/src/play/render/stageRenderer.ts frontend/src/play/storage/kidsScores.ts frontend/src/components/PlayArt.tsx frontend/src/components/PlayResults.tsx frontend/src/components/PlayStageModal.tsx frontend/src/__tests__/playCore.test.ts frontend/src/__tests__/playKidsEngines.test.ts frontend/src/__tests__/playCastleAndSafety.test.ts frontend/src/__tests__/playPostureEngines.test.ts frontend/src/__tests__/playYogaEngines.test.ts frontend/src/__tests__/playRenderer.test.ts frontend/src/__tests__/playPage.test.tsx
git commit -m "feat(play): integrate Crocodile River Dash into Kids Arcade

Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```
