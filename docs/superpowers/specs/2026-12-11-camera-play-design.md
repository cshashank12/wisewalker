# WalkWise — Camera Movement Coach & Kids Play Arcade Design Specification

**Date:** 2026-12-11  
**Status:** Draft for User Review  
**Scope:** New Interactive `/play` Module for WalkWise Phase 1 Web Application (On-Device Camera Pose Tracking + Full Arcade Pack)

---

## 1. Purpose, Audience & Scope

### 1.1 Intended Outcome
Add a joyful, game-like **Play** module (`/play`) to WalkWise that turns the user's webcam into a private, on-device movement coach and family arcade:
- **Adults (Quick Exercise Games):** Tracks real body joints (hands, shoulders, hips, knees, feet) to make 2–5 minute micro-exercises engaging, reactive, and accurate — counting real reps and actual active time, then saving directly into WalkWise's daily plan, weekly ring, and weight forecast.
- **Kids Play Arcade (Family Play Mode):** Lets children move and exercise through playful cartoon games featuring **original** animated cartoon buddies (*Sparky the Bouncy Fox*, *Puddles the Cheerful Piggy*, and *Pip the Happy Dino*). Kids' solo stars and high scores stay strictly local on the device; an optional **"Playing together? Save to my WalkWise log"** switch lets parents co-playing with their kids save actual active minutes to their own WalkWise log.

### 1.2 Explicit Boundaries & Guarantees
- **100% On-Device Privacy:** All webcam frames and pose tracking run locally inside the browser. Zero video, images, or body landmarks are ever uploaded to the backend.
- **Original Artwork Only:** Uses custom-drawn original cartoon buddy sprites on HTML5 Canvas — no third-party or copyrighted characters.
- **Zero Dead Ends:** Every game works in three tiers:
  1. **Full Skeleton Camera Tracking** (on-device 33-point MediaPipe Pose Landmarker Lite via WebGL/WASM)
  2. **Automatic Pure-Canvas Motion-Zone Fallback** (frame-differencing when offline or when WASM/CDN is unavailable)
  3. **Keyboard & Mouse Practice Mode** (when no webcam is attached, camera permission is denied, or a user wants to preview)
- **Seamless WalkWise Integration:** Integrates with the existing `POST /api/v1/exercises/logs` endpoint (zero new database tables or breaking backend schema changes; preserves existing 10-item `EXERCISE_CATALOG`).
- **Luminous Day Glass UX & Copy Hygiene:** Matches WalkWise's sunlit frosted-glass aesthetic (`#DCFCE7 -> #E0F2FE -> #FEF3C7`, frosted white glass panes, high-contrast ink `#0B1F1C`). Never displays technical/library jargon (`MediaPipe`, `WASM`, `WebGL`, `Canvas`, `React`, `Framer`) or clinical acronyms (`PITSS`, `FITT`, `MET`) on `/play`.

---

## 2. User Experience & Full Arcade Game Pack

### 2.1 Navigation & Play Hub (`/play`)
- Add **`Play`** to the floating `GlassNav` pill bar (`Today` · `Pace Studio` · `Quick Moves` · **`Play`** · `Weight Forecast`).
- Top frosted-glass segmented switch toggles between:
  - **Quick Exercise Games** (Adult Mode — 4 games)
  - **Kids Play Arcade** (Kids Mode — 3 games + 3 selectable cartoon buddies + local star shelf + optional *"Playing together? Save to my WalkWise log"* toggle, OFF by default).
- Every game card shows its custom illustrated preview, body parts used (*"Hands & Shoulders"*, *"Legs & Hips"*, *"Hands & Feet"*), default round length (default `2 min` for adult quick games, `90 sec` for kids games; user can pick `1 min`, `2 min`, or `3 min` before starting), and best local score/streak.

### 2.2 Four Adult Camera Exercise Games
| Game ID | Display Title | Body Parts Tracked | Mechanics & Scoring | WalkWise Log Mapping |
|---|---|---|---|---|
| `adult_squats` | **Air Squat Targets** | Hips + Knees | Calibrates standing hip height during framing check. Glowing horizontal target bar sits below hip baseline; dip hips below bar (`down`), rise above standing threshold (`up`) with `450 ms` cooldown → pops bar, +1 rep, combo multiplier & sparkle burst. | `exercise_slug: "air_squats"`, `category: "micro_burst"` (5.0 MET) |
| `adult_high_knees` | **High-Knee March Rhythm** | Left & Right Knees + Hips | Alternating left/right glowing beat rings pulse at hip height. Lifting the active knee into/above the ring scores a beat hit, flips active side, and builds rhythm streak. | `exercise_slug: "standing_march"`, `category: "micro_burst"` (3.8 MET) |
| `adult_overhead_tap` | **Overhead Reach & Tap** | Left & Right Wrists/Hands + Shoulders | Luminous glass energy orbs spawn in upper-left, upper-center, and upper-right zones above shoulder height. Reaching with either hand into an orb's hit radius pops it for points + combo before its timer ring expires. | `exercise_slug: "custom"`, `exercise_name: "Overhead Reach & Tap"`, `category: "micro_burst"` (4.5 MET server default) |
| `adult_side_step` | **Side-Step Agility** | Shoulders + Hip Center | Three glowing vertical floor lanes (Left, Center, Right); one lane lights up at a time. Stepping your torso center cleanly into the active lane scores a rep and advances to a new lane. | `exercise_slug: "standing_march"`, `category: "micro_burst"` (3.8 MET) |

### 2.3 Three Kids Play Arcade Games & Original Cartoon Buddies
#### Three Original Cartoon Buddies (Canvas Vector Sprites)
Each buddy renders with smooth idle bounce, blinking eyes, squash-and-stretch jump arcs, dodge tilt, and starry celebration expressions:
1. **`sparky` — Sparky the Bouncy Fox:** Electric-gold furry cub with lightning-shaped ear tufts, teal scarf, and energetic bounce.
2. **`puddles` — Puddles the Cheerful Piggy:** Rosy pink round piggy with rosy cheeks, bright blue rain boots, and happy snout wiggle.
3. **`pip` — Pip the Happy Dino:** Sunny mint-green baby dino with coral back spikes and cheerful tail wag.

#### Three Kids Games
| Game ID | Display Title | Body Parts Tracked | Mechanics & Scoring | Co-Play WalkWise Log Mapping (when toggle ON) |
|---|---|---|---|---|
| `kids_dodge_balls` | **Dodge the Bouncy Balls** | Head + Shoulders + Torso | Colorful soft beach/soccer balls launch in visible arcs from left, right, and top with a brief warning arrow. Ducking, leaning, or sidestepping keeps your buddy safe (+10 pts + streak per dodged ball). Player has 5 friendly hearts with a `1.4 s` invulnerability shield after a bonk; reaching 0 hearts ends the round gently with stars earned! | `exercise_slug: "custom"`, `exercise_name: "Family Dodge Ball Play"`, `category: "micro_burst"` |
| `kids_buddy_jump` | **Buddy Jump Hurdles** | Hips + Ankles/Feet **OR** Both Hands High (Quiet-Floor Assist) | Sunny side-scrolling meadow track where the chosen buddy runs along the ground. Jumping in place (detected by upward hip/foot lift above calibrated baseline) OR raising both hands high above head launches the buddy cleanly over rolling logs, puddles & bouncy hurdles while grabbing floating gold stars! | `exercise_slug: "custom"`, `exercise_name: "Family Buddy Jump Play"`, `category: "micro_burst"` |
| `kids_bubble_pop` | **Bubble Pop (Hands & Feet)** | Left/Right Hands **AND** Left/Right Feet | Iridescent **Sky Bubbles** (blue/gold, top 60% of frame, hand icon) pop when touched by `leftHand` or `rightHand`; **Floor Bubbles** (coral/emerald, bottom 40% of frame, shoe icon) pop when kicked/stepped by `leftFoot` or `rightFoot`! Generous kid-friendly hit radii with rainbow burst particles and star combos. | `exercise_slug: "custom"`, `exercise_name: "Family Bubble Pop Play"`, `category: "micro_burst"` |

### 2.4 Live Stage UX, Privacy & Audio
- **Framing & Calibration Overlay (Pre-Game):**
  - Displays a gentle dotted body-guide silhouette (*"Clear a little space and step back until we can see you"*), live green readiness pills (`Hands`, `Body`, `Feet` — scoped to what the chosen game needs), and a 3-2-1 start countdown (plus a **"Start Now"** button and **"Play with Keyboard Instead"** fallback).
  - Captures standing baseline (`standingHipY`, `standingShoulderY`, `standingAnkleY`) at calibration completion so squat depth, high-knee height, and jump lift adapt accurately to both tall adults and small children!
- **View Mode Toggle (Live Inside Stage):**
  - **Camera + Glow (Default):** Mirrored webcam feed with glowing soft-emerald/sky AR skeleton nodes (hands/feet/hips) and crisp game graphics on top.
  - **Cartoon Avatar Only (Privacy Mode):** Hides the raw camera feed behind a bright sunlit Luminous Day Glass meadow/studio backdrop while mirroring your real-time pose onto an expressive animated stick/buddy avatar — ideal for privacy or recording screens.
- **Privacy Pill:** Subtle green pill in the stage header: *"Camera stays on your device"*.
- **Synthesized Web Audio Sound Effects (`soundEffects.ts`):** Pure Web Audio oscillator chimes (pop, boing, combo arpeggio, soft bonk, victory fanfare) — zero external MP3 downloads, unlocked cleanly on user click, with a persistent 1-tap **Mute / Sound** toggle (remembered on the device in `localStorage` under `walkwise_play_muted_v1`, falling back to sound on when storage is blocked).
- **Results & Honest Time Logging:**
  - Stopping early or completing the timer displays a celebratory results card showing **actual active time played** (in `mm:ss` and rounded to `0.1 min`, minimum `0.1 min` = 6 seconds), **reps / score / stars**, and (for Adult games or Kids Co-Play) **estimated calories** with a **"Save to WalkWise"** button (idempotent `external_event_id`, auto-inferred `timing_tag` via `inferCurrentTimingTag` with user override pills, and safe retry on network failure) plus **"Play Again"**.
  - Kids solo sessions (Family Co-Play toggle OFF) save stars and best score locally in `localStorage` (`walkwise_kids_scores_v1`) and NEVER call `apiClient.logExercise`.
  - Practice Mode rounds (started with Keyboard & Mouse, or switched to **"Switch to Keyboard Controls"** mid-round) measure key presses, not movement, so they NEVER call `apiClient.logExercise`: the results card hides **"Save to WalkWise"**, the timing pills and the calorie estimate, and shows an honest note — *"Practice round — keyboard & mouse play doesn't count toward your WalkWise log. Turn on your camera next time to track and save your real movement!"*
  - While a save is in flight, **Close (X)**, **"Play Again"** and **"Back to Play"** are all disabled.

---

## 3. Technical Architecture (`frontend/src/play/`)

```
frontend/src/
├── play/
│   ├── types.ts                  # Normalized BodyPose, Landmark2D, GameId, BuddyId, GameConfig, GameFrameState, GameResult
│   ├── catalog.ts                # Metadata for all 4 adult games + 3 kids games + 3 original buddies
│   ├── pose/
│   │   ├── poseSmoothing.ts      # Horizontal mirroring, visibility filtering (<0.45 ignored), exponential smoothing (alpha=0.45)
│   │   ├── mediaPipeTracker.ts   # Lazy dynamic loader for @mediapipe/tasks-vision PoseLandmarker Lite (GPU -> CPU fallback, 8s timeout)
│   │   ├── motionFallback.ts     # Pure Canvas frame-differencing tracker (6 body zones -> synthetic BodyPose when offline/no WebGL)
│   │   ├── keyboardPose.ts       # Deterministic keyboard/pointer BodyPose generator for Practice Mode
│   │   └── createTracker.ts      # Unified PoseTracker facade + MediaStream lifecycle manager
│   ├── audio/
│   │   └── soundEffects.ts       # Web Audio API synthesized sound effects + mute state
│   ├── render/
│   │   ├── cartoonBuddies.ts     # Original vector Canvas drawings for Sparky, Puddles, and Pip
│   │   └── stageRenderer.ts      # 60 FPS Canvas renderer: mirrored video or privacy backdrop + AR skeleton + game visuals + particles
│   ├── engines/                  # Pure TypeScript (ZERO React/DOM/WebRTC imports)
│   │   ├── calibration.ts        # Standing baseline capture (hips/shoulders/ankles) + framing check helper
│   │   ├── adultSquats.ts        # Hysteresis squat rep detector + target bar state
│   │   ├── adultHighKnees.ts     # Alternating L/R knee rhythm ring engine
│   │   ├── adultOverheadTap.ts   # Multi-orb hand reach & tap engine
│   │   ├── adultSideStep.ts      # 3-lane lateral agility gate engine
│   │   ├── kidsDodgeBalls.ts     # Ball spawner, parabolic physics, head/torso dodge collision & hearts
│   │   ├── kidsBuddyJump.ts      # Jump/hands-up detector, gravity physics, scrolling hurdles & stars
│   │   └── kidsBubblePop.ts      # Dual-zone sky (hands) + floor (feet) bubble spawner & pop particles
│   └── storage/
│       └── kidsScores.ts         # Per-game local high scores & total stars in localStorage
├── components/
│   ├── PlayStageModal.tsx        # Full-screen glass game arena: framing check, Canvas loop, HUD, pause/visibility guard, results & save
│   └── GlassPrimitives.tsx       # Add "Play" link to GlassNav
├── pages/
│   └── PlayPage.tsx              # Play Hub (/play): Adults/Kids switch, buddy picker, Family Co-Play toggle, game cards
└── __tests__/
    ├── playEngines.test.ts       # Unit tests for smoothing, calibration & all 7 pure game engines
    └── playPage.test.tsx         # Component tests for PlayPage, PlayStageModal, Practice fallback, stream cleanup & Family Co-Play logging
```

### 3.1 Normalized `BodyPose` Contract (`play/types.ts`)
Every tracker (MediaPipe, Motion Fallback, Keyboard Practice) produces the exact same normalized structure (mirrored coordinates in `[0..1, 0..1]`, origin top-left):
- `timestampMs: number`
- `source: "mediapipe" | "motion_fallback" | "practice"`
- `nose`, `leftShoulder`, `rightShoulder`, `leftElbow`, `rightElbow`, `leftWrist`, `rightWrist`, `leftHip`, `rightHip`, `leftKnee`, `rightKnee`, `leftAnkle`, `rightAnkle`: each `Landmark2D | null` (`{ x: number; y: number; visibility: number }`)
- Derived convenience points: `head`, `leftHand`, `rightHand`, `hipCenter`, `shoulderCenter`, `leftFoot`, `rightFoot`

### 3.2 Pure Game Engine Interface (`play/engines/`)
Every game implements one uniform pure interface so `PlayStageModal` and `stageRenderer` handle all 7 games cleanly:
```ts
export interface GameEngine<TState> {
  id: GameId;
  createInitialState(config: GameStartConfig): TState;
  step(state: TState, input: GameStepInput): { state: TState; events: GameSoundEvent[] };
  summarize(state: TState, elapsedSec: number): GameResultSummary;
}
```
- `step()` takes pure `(state, { dtSec, pose, calibration, reducedMotion })` — deterministic, zero hidden clocks, zero DOM reads, trivially unit-testable with synthetic poses!
- `GameSoundEvent` values (`"rep" | "pop" | "jump" | "star" | "combo" | "bonk" | "complete"`) decouple game physics from Web Audio.

### 3.3 MediaPipe Loader & Fallback (`play/pose/`)
- Loads MediaPipe `@mediapipe/tasks-vision` dynamically via ESM CDN URL (`https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/vision_bundle.mjs`) with WASM root `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/wasm` and `pose_landmarker_lite.task` model from Google Storage (both verified `HTTP/2 200` on this machine), wrapped in an 8-second timeout.
- Uses `runningMode: "VIDEO"` and calls `detectForVideo(videoEl, timestampMs)` throttled to live video frames (`video.currentTime` changed) so inference runs at ~25–30 FPS while the Canvas game animation renders smoothly at 60 FPS!
- On any load/WebGL failure, seamlessly initializes `MotionFallbackTracker` (64×48 offscreen canvas frame differencing across 6 anatomical zones: upper-left/right hands, head/center torso, lower-left/right feet) and reports `source: "motion_fallback"`.
- On camera permission denial / missing camera / user choosing Practice Mode, uses `KeyboardPoseTracker` (Arrow keys / WASD move torso/lanes, Space jumps, Down ducks, Q/E raise left/right hands, Z/C kick left/right feet, mouse pointer moves nearest hand/foot in Bubble Pop / Overhead Tap!).

---

## 4. Error Handling, Lifecycle & Safety

1. **Camera Cleanup Guarantee:** `MediaStream` tracks are stored in a ref and stopped (`track.stop()`) inside a `finally` / cleanup effect on unmount, modal close, or switch to Practice Mode.
2. **Visibility Auto-Pause:** Listening to `document.visibilitychange` automatically pauses active gameplay and stops accumulating `elapsedSec` whenever the tab is hidden.
3. **Honest Elapsed Duration & Early Stop:** `elapsedSec` counts only active (unpaused) gameplay seconds. Finishing early logs `Math.max(0.1, roundToTenth(elapsedSec / 60))` via `apiClient.logExercise` — matching our existing partial-walk contract (`ge=0.1`) so a 40-second camera workout logs `0.7 min`, never the full round length.
4. **Save Failure Recovery:** If `POST /api/v1/exercises/logs` fails on the results screen, displays a friendly retry banner and reuses the exact same `external_event_id` on retry so the workout can never double-count.
5. **Reduced Motion:** Honors `window.matchMedia("(prefers-reduced-motion: reduce)")` by dampening burst particles and screen-shake effects.
6. **Copy Hygiene:** Zero `MediaPipe`, `WASM`, `WebGL`, `Canvas`, `React`, `Framer`, `PITSS`, `FITT`, `MET`, or copyrighted character names anywhere in rendered UI strings.

---

## 5. Testing Strategy (`Vitest` + React Testing Library)

1. **`frontend/src/__tests__/playEngines.test.ts`:**
   - `poseSmoothing`: horizontal mirroring (`x -> 1 - x`), exponential smoothing convergence, low-visibility rejection (`visibility < 0.45`).
   - `calibration`: computes standing baselines accurately across multiple frames; reports framing readiness per game's required body zones.
   - All **4 Adult Engines**:
     - `adultSquats`: down→up hysteresis counts 1 rep, resists noisy jitter & cooldown double-counts.
     - `adultHighKnees`: alternating left/right knee raises advance reps & rhythm streak.
     - `adultOverheadTap`: left/right hand reaching target orb pops it and increments score.
     - `adultSideStep`: shifting hip center into active left/center/right lane scores and advances gate.
   - All **3 Kids Engines**:
     - `kidsDodgeBalls`: ducking/sidestepping avoids balls (+score); direct head/torso hit deducts 1 heart and grants `1.4 s` shield immunity.
     - `kidsBuddyJump`: both jump vertical impulse AND hands-up quiet-floor assist launch buddy over hurdles & collect stars.
     - `kidsBubblePop`: hands pop sky bubbles, feet pop floor bubbles, and hands do NOT pop floor-only bubbles.
   - `kidsScores`: persists high scores & star totals to `localStorage` cleanly and recovers from malformed JSON.
2. **`frontend/src/__tests__/playPage.test.tsx`:**
   - Renders `/play` with Adults/Kids mode toggle, all 4 adult games, all 3 kids games, and all 3 original cartoon buddies (*Sparky*, *Puddles*, *Pip*).
   - Verifies camera denial transitions smoothly to Practice Mode without throwing.
   - Verifies `MediaStream` tracks (`track.stop()`) are stopped on exit/unmount.
   - Verifies Kids solo mode saves local stars WITHOUT calling `apiClient.logExercise`.
   - Verifies Practice Mode rounds (adult, co-play, or switched to keyboard mid-round) never show **"Save to WalkWise"** or call `apiClient.logExercise`.
   - Verifies Family Co-Play toggle ON and Adult camera games call `apiClient.logExercise` with actual elapsed minutes (`>= 0.1`), inferred `timing_tag`, and idempotent `external_event_id` (retried safely on network failure).
   - Verifies copy hygiene (no dev/ML terms, no clinical acronyms, no copyrighted character names).
