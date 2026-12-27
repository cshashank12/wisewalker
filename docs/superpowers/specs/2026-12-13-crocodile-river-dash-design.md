# WalkWise Play: Crocodile River Dash (`kids_croc_swim`)

## Outcome

Add **Crocodile River Dash** (`kids_croc_swim`) to the Kids Arcade in WalkWise Play. The child plays a swimming hero (their chosen WalkWise buddy in swim goggles and a mini hero cape) racing down a 3-lane Subway Surfers–style jungle river. Shifting or leaning their head left, center, or right switches river lanes; performing full-range swimming strokes in proper style controls swim speed; collecting shimmering gems earns points and stars; and a playful cartoon crocodile chases behind whenever swimming slows down or the hero bumps river obstacles.

The game uses the existing on-device `GameEngine` pipeline, camera/avatar stage, Practice Mode, mute and reduced-motion preferences, local-only Kids Star Shelf, and optional Family Co-Play logging. No backend changes, no video recording, and no regressions to existing Play games.

## Core Design & Player Experience

| Element | Behavior |
| --- | --- |
| **Audience & Hub** | Kids mode (`mode: "kids"`), upper-body/seated friendly (`seatedFriendly: true`), `bodyLabel: "Head & Swimming Arms"`, `requiredZones: ["hands", "torso"]`, `accentColor: "#14B8A6"`, default `90s` round with existing Kids duration choices (`60 / 90 / 120 / 180s`). |
| **Hero Swimmer** | The player's selected buddy (`sparky`, `puddles`, or `pip`) swimming in the river wearing bright swim goggles, a mini hero cape, and animated swimming arms matched to the active stroke style. |
| **Head Lane Steering** | 3 river lanes (`0 = Left`, `1 = Center`, `2 = Right`). Moving or leaning the head left/center/right relative to the player's starting center steers smoothly across lanes with anti-jitter hysteresis. |
| **Swim-Style Speed** | Auto-detects both **Freestyle** (alternating high-reach-to-low-pull arm cycles) and **Breaststroke** (symmetrical hands-together to wide-sweep frog cycles). Faster clean strokes build higher swim speed up to a safe cap; tiny wrist wiggles or idle arms do not boost speed and show friendly form cues. |
| **Crocodile Chase** | A cartoon crocodile swims behind the hero (`crocGap ∈ [0..1]`). Clean swimming at or above cruise pace widens the gap; stopping, poor form, or bumping obstacles lets the crocodile surge closer. Reaching `crocGap <= 0` costs 1 of 5 hearts and triggers a splash-escape boost + temporary shield. |
| **River Obstacles & Gems** | Solvable waves leave at least one open lane with guiding gem lines (`sapphire`, `emerald`, `ruby`). Obstacles (`log`, `rock`, `baby_croc`) cause a splash stumble, reset combo, cut speed briefly, and pull the chaser croc closer. |
| **Round End & Stars** | Round ends when the WalkWise timer finishes or all 5 hearts are lost. `reps` tracks **Gems caught** (`2 stars` at `12` gems, `3 stars` at `25` gems). Summary reports gems caught, clean strokes, and meters swum. |

## Architecture & Module Boundaries

Keep each concern isolated in a small, pure-TypeScript unit following WalkWise Play's existing boundaries:

1. **`frontend/src/play/engines/swimStroke.ts`** — Pure kinematics module (zero DOM/Canvas/React imports) responsible for:
   - **Body-scale normalization:** Measures `shoulderWidth` (from `leftShoulder` / `rightShoulder`, falling back to `calibration.standingShoulderWidth ?? 0.2`) and `torsoHeight` (`calibration.torsoHeight` or shoulder-to-hip span, clamped to `[0.16, 0.45]`) so kids and adults share identical feel.
   - **Freestyle detector:** Each arm independently tracks `idle → high → low`.
     - Enters `high` when `wrist.y <= shoulderY + 0.12 * torsoHeight`.
     - Completes a pull (`high → low`) when `wrist.y >= shoulderY + 0.62 * torsoHeight` within `1.8s` of entering `high`.
     - Counts as a **clean Freestyle stroke** when it alternates from the previous pulling side (or the opposite wrist is simultaneously higher by `>= 0.25 * torsoHeight`) AND the opposite arm did not also complete a pull within the last `0.20s`. Same-arm repetition or synchronized in-place arm bobbing yields no speed gain and sets form cue `"Alternate left & right arms!"`.
   - **Breaststroke detector:** Tracks `idle → gathered → wide_sweep → gathered`.
     - `gathered`: both wrists usable, `wristSpan <= 1.25 * shoulderWidth`, and average wrist height inside the swim band (`headY - 0.1 * torsoHeight <= avgWristY <= shoulderY + 0.90 * torsoHeight`, falling back to `headY = shoulderY - 0.55 * torsoHeight` if `head` is occluded).
     - `wide_sweep`: both wrists sweep symmetrically past the shoulders (`leftWrist.x <= leftShoulder.x - 0.45 * shoulderWidth` AND `rightWrist.x >= rightShoulder.x + 0.45 * shoulderWidth`, total `wristSpan >= 1.90 * shoulderWidth`), level within `|leftWrist.y - rightWrist.y| <= 0.45 * torsoHeight`, and inside the swim band (`avgWristY <= shoulderY + 0.90 * torsoHeight`).
     - Returning to `gathered` within `2.2s` completes a **clean Breaststroke** (equivalent in propulsion to `2` alternating freestyle pulls). Static holds or narrow chest wiggles count `0` strokes and prompt `"Sweep both arms wide!"`.
   - **Cadence & speed mapping:** Clean stroke events record weighted credit into a `3.5s` rolling window (capped at `2.2` freestyle-equivalent pulls/sec so frantic flailing earns no extra speed). Normalized `targetSpeed` maps smoothly into `swimSpeed ∈ [0.18, 1.0]` with responsive rise and gentle water-glide decay when idle. Noticeable wrist motion (`speed > 0.35 / sec` for `> 1.2s`) with zero clean strokes triggers a form coaching cue instead of speed.
   - **Head-lane tracker:** Calibrates `headCenterX` over the first `0.4s` of framed camera frames (clamped to `[0.35, 0.65]`; fixed at `0.5` when `pose.source === "practice"` so pressing Left/Right on frame 1 works immediately without shifting the neutral center). Computes `dx = activeX - headCenterX` using `head.x`, falling back to `shoulderCenter.x` if an arm momentarily occludes the face, and holding the current lane if neither is visible. Switches from center (`1`) to left (`0`) or right (`2`) at `|dx| >= laneStep`, where `laneStep = clamp(shoulderWidth * 0.55, 0.085, 0.13)`, and returns to center only when `|dx| <= 0.62 * laneStep` (`38%` hysteresis band).

2. **`frontend/src/play/engines/kidsCrocSwim.ts`** — Deterministic `GameEngine<CrocSwimState>`:
   - **World & entities:** 3 lanes (`0 | 1 | 2`), depth `z ∈ [0..1.15]`, hero plane at `z = 0.68` (leaving clear water behind the swimmer). Entities advance by `worldSpeed * dt`, where `worldSpeed = 0.22 + swimSpeed * 0.44` (halved briefly during a `0.55s` splash stumble). `distanceMeters` increases by `worldSpeed * 18 * dt`.
   - **Kid-friendly opening grace (`introSec = 4.5s`):** Shows an illustrated `"MOVE YOUR ARMS TO SWIM!"` starting banner for the first `4.5s` (dismissing immediately on the child's first clean stroke) while keeping the crocodile safely back and pausing obstacle spawns.
   - **Solvable wave generator:** Seeded PRNG spawns waves spaced by scroll distance (gradually tightening with distance up to a kid-friendly ceiling). Every wave places 1 or 2 obstacles (`log`, `rock`, `baby_croc`) leaving **at least 1 guaranteed open lane**, and places a guiding trail of `2–4` gems (`sapphire` `+10`, `emerald` `+20`, `ruby` `+35`) in an open lane.
   - **Collision & pickup:** Active depth band `z ∈ [0.62, 0.74]`.
     - Gem pickup (`|lanePos - gem.lane| < 0.50`): increments `reps`, `combo`, `maxCombo`; awards `basePoints * min(3, 1 + floor(combo / 4)) * (isTurbo ? 1.5 : 1)` rounded to integer; emits `"star"` (and `"combo"` every 5 streak) plus sparkle particles.
     - Clean stroke bonus: awards `+5` points per clean stroke event and emits `"rep"` gently on milestone strokes or turbo entry.
     - Obstacle hit (`|lanePos - obstacle.lane| < 0.42`, not shielded): triggers `stumbleSec = 0.55`, cuts `swimSpeed` to `0.22`, resets `combo = 0`, plays `"bonk"`, spawns splash particles, and pulls the chaser croc closer (`crocGap -= 0.38` for `log`/`rock`, `-0.45` for `baby_croc`).
   - **Chaser crocodile & hearts:**
     - `hearts = 5` (`maxHearts = 5`), `crocGap` starts at `1.0` (safely out of view behind the hero).
     - After intro while framed (`playerVisible` or within `0.4s` grace): `swimSpeed >= 0.34` widens `crocGap` (`+(swimSpeed - 0.34) * 0.55 * dt`); crocodile only drains `crocGap` when the player really slows down (`swimSpeed < 0.30`, `-(0.30 - swimSpeed) * 1.15 * dt`). Crocodile visually enters from the bottom edge only once `crocGap < 0.72`; crossing below `0.35` triggers danger warning and a throttled `"warning"` audio cue.
     - When `crocGap <= 0` and `invulnerableSec <= 0`: decrements `hearts`, resets `combo = 0`, bursts splash particles, emits `"bonk"`, pushes `crocGap` back to `0.92`, sets `invulnerableSec = 1.6s` (splash-escape shield), and gently nudges `swimSpeed` to `0.55` so recovery feels fair. If `hearts === 0`, sets `ended = true` and emits `"complete"`.
     - Out-of-frame grace (`unseenSec > 0.4s`): pauses crocodile gap drain, timers, collisions, and obstacle spawning, showing `"Step back so we can see your head and arms!"`.

3. **`frontend/src/play/render/crocSwimLayer.ts`** — Pure canvas renderer invoked from `src/play/render/gameLayers.ts`:
   - **Perspective river projection:** Maps `(lanePos, z)` from a narrow horizon bend (`y = 0.24h`, width `0.24w`) to foreground water (`y = 0.98h`, width `0.88w`) via `t = z^1.45`.
   - **Avatar View vs. Camera View:**
     - Avatar View (`!stage.cameraShown`): paints sunlit tropical sky, distant mountains/palms, leafy riverbanks, and sparkling turquoise river with scrolling lane ripples.
     - Camera View (`stage.cameraShown`): renders semi-transparent river lane lines, shimmer ripples, gems, obstacles, swimmer, and crocodile directly over the live mirrored video.
   - **Swimmer Hero & Chaser Crocodile:**
     - Swimmer drawn at `z = 0.80` using the child's chosen buddy (`drawBuddyAvatar`) seated in a foam wake ring, wearing bright swim goggles, mini fluttering hero cape, shield halo when `invulnerableSec > 0`, and animated arms matching `activeStyle` (`freestyle` alternating vs. `breaststroke` symmetrical sweep).
     - Cartoon emerald chaser crocodile rendered behind the hero (`z = 0.88 + crocGap * 0.16`, softly tracking `lanePos`) with swishing tail, wake foam, expressive eyes, and snapping jaw animated wider when `crocGap < 0.35`.
   - **On-stage visual gauges:** Compact swim-speed & style pill (`Freestyle` / `Breaststroke` / `Swim!`, speed bar, Turbo shimmer) and subtle 3-lane head-steering chevron indicator. Honors `stage.reduced` by freezing decorative ripples, foliage sway, and jitter while preserving game motion and danger indicators.

## Hub, Stage & Storage Integration

- **`src/play/types.ts`**: Add `"kids_croc_swim"` to `KidsGameId`.
- **`src/play/catalog.ts`**: Add `kids_croc_swim` entry under Kids games (`seatedFriendly: true`, `postureFocus: false`, `yogaFocus: false`, `exercise_slug: "custom"`, `exercise_name: "Family Crocodile River Swim"`, `category: "micro_burst"`, `approxMet: 4.5`, `requiredZones: ["hands", "torso"]`).
- **`src/play/engines/registry.ts`**: Add `CrocSwimState` to `AnyGameState` and map `kids_croc_swim: kidsCrocSwimEngine`.
- **`src/play/render/stageRenderer.ts`**: Skip generic meadow backdrop and `drawPrivacyAvatar` for `kids_croc_swim` (since `crocSwimLayer.ts` renders the river world and swimming buddy directly), and return `cameraShown ? HAND_RINGS : []` in `activeRingsFor` so Avatar View stays clutter-free while Camera View highlights swimming hands.
- **`src/play/render/gameLayers.ts`**: Route `case "kids_croc_swim"` to `drawCrocSwim(stage, state)`.
- **`src/components/PlayStageModal.tsx`**: Include `kids_croc_swim` in `heartGame` HUD readout so the 5 hearts appear in the modal header alongside score, reps, combo, and timer.
- **`src/components/PlayArt.tsx`**: Add original inline SVG `CrocSwimPreview` card preview depicting the turquoise river bend, smiling crocodile, sparkling gems, and swimming hero splashes.
- **`src/components/PlayResults.tsx`**: Add `kids_croc_swim: "Gems caught"` to `REP_LABEL`.
- **`src/play/storage/kidsScores.ts`**: Add `"kids_croc_swim"` to `KIDS_GAME_IDS` and `emptyBoard()`, preserving all previously saved scores in `localStorage`.

## Practice Mode & Camera Fallback

- **Practice Mode (`KeyboardPoseController`):** Works with zero controller changes — `ArrowLeft` / `ArrowRight` (or `A` / `D`) shift `head.x` cleanly across the 3 lanes, and alternating `Q` / `E` taps lift and lower left/right wrists through the exact Freestyle thresholds to build Turbo swim speed.
- **Motion Fallback (`MotionFallbackTracker`):** Upper-left/right hand motion zones and middle torso shift remain compatible when MediaPipe is unavailable.

## Verification & Testing Plan

- **Unit tests (`frontend/src/__tests__/playCrocSwim.test.ts`):**
  - Freestyle alternating high→low arm cycles register clean strokes and build speed; same-arm repetition and tiny chest wiggles do not build speed and emit coaching prompts.
  - Breaststroke gather→wide-sweep→gather cycles register clean strokes; static T-poses and narrow wiggles produce zero strokes.
  - Speed caps safely under rapid synthetic strokes and decays smoothly when idle.
  - Head steering calibrates center, transitions Left/Center/Right, resists jitter inside the hysteresis band, and falls back to `shoulderCenter` when `head` is null.
  - Every generated obstacle wave leaves at least one open lane; gem pickups update `reps`, `score`, `combo`, and apply Turbo bonus; obstacle bumps stumble the hero and pull the crocodile closer; `crocGap <= 0` deducts 1 heart and activates splash-escape shield preventing back-to-back heart loss; `hearts === 0` ends the round; prolonged loss of pose pauses crocodile drain.
  - End-to-end Practice Mode test using `KeyboardPoseController` (arrows + alternating Q/E) verifies swimming speed, lane switches, and gem collection.
  - `summarize` returns expected 1/2/3 stars and detail metrics.
- **Hub, Storage & Renderer tests:** Extend `playCore.test.ts`, `playPage.test.tsx`, and `playRenderer.test.ts` to verify catalog discovery (Kids tab + Seated filter), backward-compatible `kidsScores` storage, `PlayArt` SVG preview, and crash-free rendering in Avatar View, Camera View, and Reduced Motion.
- **Build & smoke verification:** Run `npm test -- src/__tests__/play`, `npm run typecheck`, `npm run build`, and smoke-test **Crocodile River Dash** live in a browser using Practice Mode (verifying lane switching, swimming speed buildup, gem catching, croc chase, and results screen; note separately whether a real webcam was available).
