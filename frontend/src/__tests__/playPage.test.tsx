import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { apiClient } from "../api/client";
import type { AuthUser, ExerciseLog, GuidanceToday } from "../api/types";
import App, { ROUTER_FUTURE_FLAGS, RouteErrorBoundary } from "../App";
import { PlayStageModal } from "../components/PlayStageModal";
import PlayPage from "../pages/PlayPage";
import { PLAY_MUTED_STORAGE_KEY } from "../play/audio/soundEffects";
import { getPlayGame } from "../play/catalog";
import { CalibrationSampler } from "../play/engines/calibration";
import { createCameraTracker } from "../play/pose/createTracker";
import { KeyboardPoseController } from "../play/pose/keyboardPose";
import { MediaPipeTracker } from "../play/pose/mediaPipeTracker";
import { renderPlayFrame } from "../play/render/stageRenderer";
import { KIDS_SCORES_STORAGE_KEY } from "../play/storage/kidsScores";
import type { BodyPose, GameId, PoseSource } from "../play/types";

vi.mock("../play/pose/createTracker", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../play/pose/createTracker")>();
  return { ...actual, createCameraTracker: vi.fn() };
});

vi.mock("../play/render/stageRenderer", () => ({ renderPlayFrame: vi.fn() }));

/** Thursday 10 December 2026, 13:40: five minutes before the After Lunch window opens. */
const NOW = new Date(2026, 11, 10, 13, 40, 0);

const GUIDANCE = {
  profile_summary: { display_name: "Aarav", age: 36, current_weight_kg: 70, target_weight_kg: 65, primary_goal: "weight_loss", age_target_brisk_kmh: 5.4 },
  daily_windows: [],
  pace_ladder: [],
  weekly_summary: {},
  science_breakdown: {},
} as unknown as GuidanceToday;

const SAVED_LOG = {
  id: "log-1",
  exercise_slug: "air_squats",
  exercise_name: "Air Squat Targets",
  category: "micro_burst",
  duration_min: 0.5,
  estimated_kcal: 3,
  timing_tag: "post_lunch",
  external_event_id: "web-play-saved",
} as unknown as ExerciseLog;

const FORBIDDEN_COPY: readonly RegExp[] = [
  /MediaPipe/i,
  /WASM|WebAssembly/i,
  /WebGL/i,
  /Canvas/i,
  /React/i,
  /Framer/i,
  /PITSS/,
  /FITT/,
  /\bMETs?\b/,
  /MET-min/,
  /Pok[eé]mon/i,
  /Peppa/i,
];

// --- fakes ------------------------------------------------------------------------------------------------------

function makeStream() {
  const tracks = [
    { kind: "video", stop: vi.fn() },
    { kind: "video", stop: vi.fn() },
  ];
  return { tracks, stream: { getTracks: () => tracks, getVideoTracks: () => tracks } as unknown as MediaStream };
}

const issuedStreams: ReturnType<typeof makeStream>[] = [];

function setMediaDevices(value: unknown) {
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value });
}

function installCamera(impl?: () => Promise<MediaStream>) {
  const getUserMedia = vi.fn(
    impl ??
      (() => {
        const made = makeStream();
        issuedStreams.push(made);
        return Promise.resolve(made.stream);
      }),
  );
  setMediaDevices({ getUserMedia });
  return getUserMedia;
}

function denyCamera() {
  return installCamera(() => Promise.reject(new DOMException("Permission denied", "NotAllowedError")));
}

const cameraTracker = { source: "mediapipe" as PoseSource, pose: null as BodyPose | null, dispose: vi.fn<() => void>() };

/** A person standing in view with every joint visible, borrowed from the Practice Mode body. */
function standingPose(): BodyPose {
  return { ...new KeyboardPoseController().detect(null, 0), source: "mediapipe" };
}

/** Drives the stage loop frame by frame with a clock the test owns. */
function installFrameClock() {
  let now = 1000;
  let nextId = 1;
  const pending = new Map<number, FrameRequestCallback>();
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    const id = nextId++;
    pending.set(id, callback);
    return id;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => {
    pending.delete(id);
  });
  return {
    advance(seconds: number, stepSec = 0.05, beforeRender?: (ms: number, index: number) => void) {
      const frames = Math.round(seconds / stepSec);
      act(() => {
        for (let index = 0; index < frames; index += 1) {
          now += stepSec * 1000;
          beforeRender?.(now, index);
          const due = [...pending.values()];
          pending.clear();
          for (const callback of due) callback(now);
        }
      });
    },
    pendingFrames: () => pending.size,
  };
}

let clock: ReturnType<typeof installFrameClock>;
let visibility: "visible" | "hidden" = "visible";

const canvasContext = { setTransform: vi.fn(), clearRect: vi.fn() };

beforeEach(() => {
  localStorage.clear();
  issuedStreams.length = 0;
  visibility = "visible";
  cameraTracker.source = "mediapipe";
  cameraTracker.pose = standingPose();
  cameraTracker.dispose = vi.fn<() => void>();

  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  clock = installFrameClock();
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });

  vi.mocked(createCameraTracker).mockImplementation(async () => ({
    source: cameraTracker.source,
    detect: () => cameraTracker.pose,
    dispose: cameraTracker.dispose,
  }));
  vi.mocked(renderPlayFrame).mockImplementation(() => undefined);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(canvasContext as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  vi.spyOn(apiClient, "getGuidanceToday").mockResolvedValue(GUIDANCE);
  vi.spyOn(apiClient, "logExercise").mockResolvedValue(SAVED_LOG);
  installCamera();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete (document as { visibilityState?: unknown }).visibilityState;
  setMediaDevices(undefined);
});

// --- helpers ----------------------------------------------------------------------------------------------------

function renderPlay() {
  return render(
    <MemoryRouter future={ROUTER_FUTURE_FLAGS}>
      <PlayPage />
    </MemoryRouter>,
  );
}

async function renderPlayReady() {
  const view = renderPlay();
  await waitFor(() => expect(apiClient.getGuidanceToday).toHaveBeenCalled());
  // Let the plan land so calories and timing are known before a round ends.
  await act(async () => {
    await Promise.resolve();
  });
  return view;
}

function modalProps(gameId: GameId, overrides: Partial<React.ComponentProps<typeof PlayStageModal>> = {}) {
  return {
    game: getPlayGame(gameId),
    durationSec: getPlayGame(gameId).defaultDurationSec,
    buddy: "sparky" as const,
    familyCoPlay: false,
    weightKg: 70,
    windows: [],
    seed: 7,
    onClose: vi.fn(),
    ...overrides,
  };
}

type User = ReturnType<typeof userEvent.setup>;

function setup(): User {
  return userEvent.setup({ advanceTimers: () => undefined });
}

async function openGame(user: User, title: string) {
  await user.click(screen.getByRole("button", { name: `Play ${title}` }));
}

/** The first frame of a round carries no time, so one frame is spent here and every later advance is exact. */
function settleFirstFrame() {
  clock.advance(0.05);
}

/** Plays a real camera round: the mocked camera stream feeds the mocked body tracker, so the round is saveable. */
async function startRound(user: User, title: string) {
  await openGame(user, title);
  await user.click(await screen.findByRole("button", { name: "Start Now" }));
  settleFirstFrame();
  expect(screen.getByText("Camera stays on your device")).toBeInTheDocument();
  expect(createCameraTracker).toHaveBeenCalled();
}

async function startPracticeRound(user: User, title: string) {
  await openGame(user, title);
  await user.click(await screen.findByRole("button", { name: "Play in Practice Mode" }));
  await user.click(await screen.findByRole("button", { name: "Start Now" }));
  settleFirstFrame();
}

async function startFamilyStage(gameId: GameId, input: "camera" | "practice") {
  if (input === "practice") denyCamera();
  render(<PlayStageModal {...modalProps(gameId)} />);
  const stage = within(screen.getByRole("dialog", { name: getPlayGame(gameId).title }));
  if (input === "practice") {
    await stage.findByRole("heading", { name: /couldn't open your camera/i });
    fireEvent.click(stage.getByRole("button", { name: "Play in Practice Mode" }));
  }
  fireEvent.click(await stage.findByRole("button", { name: "Start Now" }));
  settleFirstFrame();
  return stage;
}

function pageCopy(): string {
  const labels = Array.from(document.body.querySelectorAll("[aria-label],[title],[alt]")).flatMap((element) => [
    element.getAttribute("aria-label") ?? "",
    element.getAttribute("title") ?? "",
    element.getAttribute("alt") ?? "",
  ]);
  return [document.body.textContent ?? "", ...labels].join(" ");
}

function expectCleanCopy() {
  const copy = pageCopy();
  for (const term of FORBIDDEN_COPY) expect(copy).not.toMatch(term);
}

function allStopped(tracks: { stop: ReturnType<typeof vi.fn> }[]) {
  for (const track of tracks) expect(track.stop).toHaveBeenCalled();
}

// --- hub --------------------------------------------------------------------------------------------------------

function traceCameraDots(points: readonly (readonly [number, number])[]) {
  for (const [x, y] of points) {
    cameraTracker.pose = { ...standingPose(), source: cameraTracker.source, rightHand: { x, y, visibility: 1 }, leftHand: null };
    clock.advance(0.1);
  }
}

describe("Play hub", () => {
  it("lists Lantern Walk for standing adults and Buddy Says and Family Mural in the kids seated arcade", async () => {
    const { container } = await renderPlayReady();
    const hub = within(container);
    expect(hub.getByRole("button", { name: "Play Lantern Walk" })).toBeVisible();
    fireEvent.click(hub.getByRole("button", { name: /Seated \/ Desk/ }));
    expect(hub.queryByRole("button", { name: "Play Lantern Walk" })).not.toBeInTheDocument();
    fireEvent.click(hub.getByRole("button", { name: /Kids/ }));
    expect(hub.getByRole("button", { name: /Seated \/ Desk/ })).toHaveAttribute("aria-pressed", "true");
    expect(hub.getByRole("button", { name: "Play Buddy Says" })).toBeVisible();
    expect(hub.getByRole("button", { name: "Play Family Mural" })).toBeVisible();
  });

  it("finds the seated face games by audience without mixing them into yoga or form coaching", async () => {
    await renderPlayReady();
    const user = setup();
    const titles = () => screen.getAllByRole("heading", { level: 3 }).map((node) => node.textContent);
    await user.click(screen.getByRole("button", { name: /Face Play \(2\)/ }));
    expect(titles()).toEqual(["Silent Sound Studio", "Firefly Garden"]);
    await user.click(screen.getByRole("button", { name: /Kids/ }));
    expect(titles()).toEqual(["Silent Sound Studio", "Eyebrow Elevator", "Mirror Mischief"]);
    expect(screen.queryByRole("switch", { name: /Playing together/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Seated \/ Desk/ }));
    expect(screen.getByRole("switch", { name: /Playing together/ })).toBeVisible();
    expect(titles()).toEqual(expect.arrayContaining(["Silent Sound Studio", "Eyebrow Elevator", "Mirror Mischief", "Sky Star Catcher"]));
    await user.click(screen.getByRole("button", { name: /Yoga \(/ }));
    expect(titles()).not.toContain("Mirror Mischief");
    await user.click(screen.getByRole("button", { name: /Adults/ }));
    await user.click(screen.getByRole("button", { name: /Form Coach \(/ }));
    expect(titles()).not.toContain("Silent Sound Studio");
  });

  it("opens on the Adults games with an Adults / Kids switch and no kids-only controls", async () => {
    await renderPlayReady();

    expect(screen.getByRole("heading", { level: 1, name: "Play" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Adults/ })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: /Kids/ })).toHaveAttribute("aria-pressed", "false");
    for (const title of ["Air Squat Targets", "High-Knee March Rhythm", "Overhead Reach & Tap", "Side-Step Agility"]) {
      expect(screen.getByRole("heading", { name: title })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: `Play ${title}` })).toBeInTheDocument();
    }
    expect(screen.getByText("Hands & Shoulders")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Dodge the Bouncy Balls" })).not.toBeInTheDocument();
    expect(screen.queryByRole("switch", { name: /Playing together/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("radio", { name: /Sparky/ })).not.toBeInTheDocument();
  });

  it("offers 1, 2 and 3 minute adult rounds with 2 minutes preselected", async () => {
    await renderPlayReady();
    const group = screen.getByRole("group", { name: "Round length" });

    expect(within(group).getAllByRole("button").map((button) => button.textContent)).toEqual(["1 min", "2 min", "3 min"]);
    expect(within(group).getByRole("button", { name: "2 min" })).toHaveAttribute("aria-pressed", "true");

    await setup().click(within(group).getByRole("button", { name: "3 min" }));
    expect(within(group).getByRole("button", { name: "3 min" })).toHaveAttribute("aria-pressed", "true");
    expect(within(group).getByRole("button", { name: "2 min" })).toHaveAttribute("aria-pressed", "false");
  });

  it("shows the kids arcade: three games, three buddies, a star shelf and an OFF Family Co-Play switch", async () => {
    await renderPlayReady();
    await setup().click(screen.getByRole("button", { name: /Kids/ }));

    for (const title of ["Dodge the Bouncy Balls", "Buddy Jump Hurdles", "Bubble Pop (Hands & Feet)"]) {
      expect(screen.getByRole("heading", { name: title })).toBeInTheDocument();
    }
    expect(screen.queryByRole("heading", { name: "Air Squat Targets" })).not.toBeInTheDocument();

    const buddies = within(screen.getByRole("radiogroup", { name: "Choose your buddy" })).getAllByRole("radio");
    expect(buddies).toHaveLength(3);
    for (const name of ["Sparky", "Puddles", "Pip"]) expect(screen.getByRole("radio", { name: new RegExp(name) })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /Sparky/ })).toBeChecked();
    expect(screen.getByRole("radio", { name: /Sparky/ }).querySelector("svg")).not.toBeNull();

    expect(screen.getByRole("region", { name: "Your Star Shelf" })).toBeInTheDocument();
    const together = screen.getByRole("switch", { name: "Playing together? Save to my WalkWise log" });
    expect(together).not.toBeChecked();
  });

  it("offers kids 1, 1.5 (90s), 2 and 3 minute rounds with 90 seconds preselected", async () => {
    await renderPlayReady();
    await setup().click(screen.getByRole("button", { name: /Kids/ }));
    const group = screen.getByRole("group", { name: "Round length" });

    expect(within(group).getAllByRole("button").map((button) => button.textContent)).toEqual(["1 min", "1.5 min (90s)", "2 min", "3 min"]);
    expect(within(group).getByRole("button", { name: "1.5 min (90s)" })).toHaveAttribute("aria-pressed", "true");
  });

  it("lets a child choose a buddy and shows saved stars on the shelf", async () => {
    localStorage.setItem(
      KIDS_SCORES_STORAGE_KEY,
      JSON.stringify({ totalStars: 7, bestScores: { kids_bubble_pop: 120 }, bestStars: { kids_bubble_pop: 3 } }),
    );
    await renderPlayReady();
    const user = setup();
    await user.click(screen.getByRole("button", { name: /Kids/ }));

    await user.click(screen.getByRole("radio", { name: /Puddles/ }));
    expect(screen.getByRole("radio", { name: /Puddles/ })).toBeChecked();
    expect(screen.getByRole("radio", { name: /Sparky/ })).not.toBeChecked();
    expect(within(screen.getByRole("region", { name: "Your Star Shelf" })).getByTestId("star-total")).toHaveTextContent("7");
    expect(screen.getByText(/Best: 120/)).toBeInTheDocument();
  });

  it("keeps developer, clinical and borrowed-character words out of the hub copy", async () => {
    await renderPlayReady();
    expectCleanCopy();
    await setup().click(screen.getByRole("button", { name: /Kids/ }));
    expectCleanCopy();
  });
});

describe("family game stages", () => {
  it("lights lanterns with the low-step practice button and alternating keyboard steps, without a save", async () => {
    const stage = await startFamilyStage("adult_lantern_walk", "practice");
    clock.advance(1);
    const leftStep = stage.getByRole("button", { name: "Left step" });
    leftStep.focus();
    expect(leftStep).toHaveFocus();
    fireEvent.click(leftStep);
    clock.advance(.15);
    const stepping = vi.mocked(renderPlayFrame).mock.lastCall![1].pose!;
    expect(stepping.leftKnee!.y).toBeGreaterThan(stepping.hipCenter!.y + .06);
    expect(stepping.rightKnee!.y - stepping.leftKnee!.y).toBeGreaterThan(.02);
    clock.advance(1.45);
    for (let i = 1; i < 10; i++) {
      const key = i % 2 ? "2" : "1";
      fireEvent.keyDown(leftStep, { key });
      fireEvent.keyUp(leftStep, { key });
      clock.advance(1.6);
    }
    expect(stage.getByText("Score").nextElementSibling).toHaveTextContent(/^20$/);
    fireEvent.click(stage.getByRole("button", { name: "Finish" }));
    const results = within(stage.getByRole("region", { name: "Round results" }));
    expect(results.queryByRole("button", { name: /save to WalkWise/i })).not.toBeInTheDocument();
  });

  it("reveals the actual three painted strokes after shared turns, without a competitive score or a solo save", async () => {
    const stage = await startFamilyStage("kids_family_mural", "camera");
    expect(stage.getByText("Camera stays on your device")).toBeVisible();
    expect(stage.queryByText("Score")).not.toBeInTheDocument();
    traceCameraDots([[.25,.48],[.375,.34],[.5,.2],[.625,.34],[.75,.48],[.5,.48],[.25,.48]]);
    expect(stage.getByText(/roof painted! pass the brush/i)).toBeVisible();
    clock.advance(2.5);
    traceCameraDots([[.3,.48],[.3,.64],[.3,.77],[.5,.77],[.7,.77],[.7,.64],[.7,.48]]);
    expect(stage.getByText(/walls painted! pass the brush/i)).toBeVisible();
    clock.advance(2.5);
    traceCameraDots([[.43,.77],[.43,.62],[.57,.62],[.57,.77]]);
    const results = within(stage.getByRole("region", { name: "Round results" }));
    const picture = results.getByRole("img", { name: /shared cottage mural/i });
    expect(Array.from(picture.querySelectorAll("polyline"), line => line.getAttribute("points")?.split(" ").length)).toEqual([7, 7, 4]);
    expect(results.queryByText("Score")).not.toBeInTheDocument();
    expect(results.queryByRole("button", { name: /save to WalkWise/i })).not.toBeInTheDocument();
    expect(localStorage.getItem(KIDS_SCORES_STORAGE_KEY)).not.toMatch(/pointsInStroke|completedStrokes|sequence/);
  });
});

// --- camera, practice mode and hardware cleanup ------------------------------------------------------------------

describe("camera permission and Practice Mode", () => {
  it("turns a denied camera into a friendly card with a one-tap Practice Mode that plays without throwing", async () => {
    denyCamera();
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await renderPlayReady();
    const user = setup();

    await openGame(user, "Air Squat Targets");
    expect(await screen.findByText(/couldn't open your camera/i)).toBeInTheDocument();
    expect(screen.getByText(/choose Allow/i)).toBeInTheDocument();
    expectCleanCopy();

    await user.click(screen.getByRole("button", { name: "Play in Practice Mode" }));
    expect(await screen.findByTestId("play-countdown")).toHaveTextContent("3");
    expect(screen.getByText(/Practice Mode/, { selector: ".play-pill" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Start Now" }));
    expect(screen.getByRole("timer", { name: "Time left" })).toHaveTextContent("02:00");
    settleFirstFrame();
    clock.advance(2);
    expect(screen.getByRole("timer", { name: "Time left" })).toHaveTextContent("01:58");
    expect(consoleError).not.toHaveBeenCalled();
  });

  it("explains a missing camera the same way and still lets people play", async () => {
    setMediaDevices(undefined);
    await renderPlayReady();
    const user = setup();

    await openGame(user, "Air Squat Targets");

    expect(await screen.findByText(/couldn't open your camera/i)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Play in Practice Mode" }));
    expect(await screen.findByTestId("play-countdown")).toBeInTheDocument();
  });

  it("offers another try when the camera was blocked, and uses it", async () => {
    const getUserMedia = installCamera(() => Promise.reject(new DOMException("Blocked", "NotReadableError")));
    await renderPlayReady();
    const user = setup();
    await openGame(user, "Air Squat Targets");
    await screen.findByText(/couldn't open your camera/i);

    getUserMedia.mockImplementationOnce(() => Promise.resolve(makeStream().stream));
    await user.click(screen.getByRole("button", { name: "Try Camera Again" }));

    expect(await screen.findByRole("button", { name: "Start Now" })).toBeInTheDocument();
    expect(getUserMedia).toHaveBeenCalledTimes(2);
  });

  it("stops every camera track when the stage unmounts", async () => {
    const made = makeStream();
    installCamera(() => Promise.resolve(made.stream));
    const view = render(<PlayStageModal {...modalProps("adult_squats")} />);
    await screen.findByRole("button", { name: "Start Now" });
    expect(made.tracks[0]?.stop).not.toHaveBeenCalled();

    view.unmount();

    allStopped(made.tracks);
    expect(cameraTracker.dispose).toHaveBeenCalledTimes(1);
  });

  it("stops the camera the moment the person closes the stage", async () => {
    const made = makeStream();
    installCamera(() => Promise.resolve(made.stream));
    const props = modalProps("adult_squats");
    render(<PlayStageModal {...props} />);
    await screen.findByRole("button", { name: "Start Now" });

    await setup().click(screen.getByRole("button", { name: "Close" }));

    allStopped(made.tracks);
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it("stops a camera that finishes starting after the stage was already closed", async () => {
    const made = makeStream();
    let grant!: (stream: MediaStream) => void;
    const getUserMedia = installCamera(() => new Promise<MediaStream>((resolve) => (grant = resolve)));
    const view = render(<PlayStageModal {...modalProps("adult_squats")} />);
    await waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(1));

    view.unmount();
    expect(made.tracks[0]?.stop).not.toHaveBeenCalled();
    await act(async () => {
      grant(made.stream);
    });

    allStopped(made.tracks);
    expect(createCameraTracker).not.toHaveBeenCalled();
  });

  it("stops a camera that finishes starting after the person switched to Practice Mode", async () => {
    const made = makeStream();
    let grant!: (stream: MediaStream) => void;
    const getUserMedia = installCamera(() => new Promise<MediaStream>((resolve) => (grant = resolve)));
    render(<PlayStageModal {...modalProps("adult_squats")} />);
    await waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(1));

    await setup().click(screen.getByRole("button", { name: "Play in Practice Mode" }));
    expect(await screen.findByTestId("play-countdown")).toBeInTheDocument();
    await act(async () => {
      grant(made.stream);
    });

    allStopped(made.tracks);
    expect(createCameraTracker).not.toHaveBeenCalled();
    expect(screen.getByTestId("play-countdown")).toBeInTheDocument();
  });

  it("releases the camera as soon as the round is over", async () => {
    const made = makeStream();
    installCamera(() => Promise.resolve(made.stream));
    await renderPlayReady();
    const user = setup();
    await startRound(user, "Air Squat Targets");
    expect(made.tracks[0]?.stop).not.toHaveBeenCalled();

    clock.advance(2);
    await user.click(screen.getByRole("button", { name: "Finish" }));

    expect(screen.getByRole("region", { name: "Round results" })).toBeInTheDocument();
    allStopped(made.tracks);
  });

  it("holds the stage to the live camera's shape so rings line up with the player", async () => {
    await renderPlayReady();
    const user = setup();
    await startRound(user, "Air Squat Targets");
    const stage = screen.getByTestId("play-stage");
    expect(stage).toHaveAttribute("data-aspect", "4 / 3");

    const video = document.querySelector("video") as HTMLVideoElement;
    Object.defineProperty(video, "videoWidth", { configurable: true, value: 1280 });
    Object.defineProperty(video, "videoHeight", { configurable: true, value: 720 });
    fireEvent.loadedMetadata(video);

    expect(stage).toHaveAttribute("data-aspect", "1280 / 720");
    expect(Number(stage.style.getPropertyValue("--play-ratio"))).toBeCloseTo(16 / 9, 3);
  });

  it("switches between camera view and avatar-only view without touching the game", async () => {
    await renderPlayReady();
    const user = setup();
    await startRound(user, "Air Squat Targets");
    clock.advance(0.2);
    expect(screen.getByText("Camera stays on your device")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Camera + Glow" })).toHaveAttribute("aria-pressed", "true");
    expect(vi.mocked(renderPlayFrame).mock.lastCall?.[1]).toMatchObject({ viewMode: "camera", buddy: "sparky" });

    await user.click(screen.getByRole("button", { name: "Cartoon Avatar Only" }));
    clock.advance(0.2);

    expect(screen.getByRole("button", { name: "Cartoon Avatar Only" })).toHaveAttribute("aria-pressed", "true");
    expect(vi.mocked(renderPlayFrame).mock.lastCall?.[1]).toMatchObject({ viewMode: "avatar" });
  });

  it("starts kids games in Cartoon Avatar Only by default so the animated buddy appears without human video, while still allowing Camera + Glow", async () => {
    await renderPlayReady();
    const user = setup();
    await user.click(screen.getByRole("button", { name: /Kids/ }));
    await startRound(user, "Bubble Pop (Hands & Feet)");
    clock.advance(0.2);

    expect(screen.getByRole("button", { name: "Cartoon Avatar Only" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Camera + Glow" })).toHaveAttribute("aria-pressed", "false");
    expect(vi.mocked(renderPlayFrame).mock.lastCall?.[1]).toMatchObject({ viewMode: "avatar", buddy: "sparky" });

    await user.click(screen.getByRole("button", { name: "Camera + Glow" }));
    clock.advance(0.2);
    expect(screen.getByRole("button", { name: "Camera + Glow" })).toHaveAttribute("aria-pressed", "true");
    expect(vi.mocked(renderPlayFrame).mock.lastCall?.[1]).toMatchObject({ viewMode: "camera", buddy: "sparky" });
  });

  it("filters to Seated / Desk games in both Adult and Kids tabs", async () => {
    await renderPlayReady();
    const user = setup();

    // Adult tab shows 7 total; Seated filter narrows to the 4 desk-friendly games.
    expect(screen.getByText("Seated Boxing Jabs")).toBeInTheDocument();
    expect(screen.getByText("Desk Chest Openers")).toBeInTheDocument();
    expect(screen.getByText("Seated Side-Reach Stretch")).toBeInTheDocument();
    expect(screen.getByText("Air Squat Targets")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Seated \/ Desk/ }));
    expect(screen.getByText("Seated Boxing Jabs")).toBeInTheDocument();
    expect(screen.getByText("Overhead Reach & Tap")).toBeInTheDocument();
    expect(screen.queryByText("Air Squat Targets")).not.toBeInTheDocument();

    // Switching to Kids keeps Seated filter and shows the 3 seated kids games (hiding standing Bubble Pop / Buddy Jump).
    await user.click(screen.getByRole("button", { name: /Kids/ }));
    expect(screen.getByText("Sky Star Catcher")).toBeInTheDocument();
    expect(screen.getByText("Head-Boop Balloons")).toBeInTheDocument();
    expect(screen.getByText("Dodge the Bouncy Balls")).toBeInTheDocument();
    expect(screen.queryByText("Bubble Pop (Hands & Feet)")).not.toBeInTheDocument();
  });

  it("filters to Form Coach posture exercises and displays live Form % and posture checks during play", async () => {
    await renderPlayReady();
    const user = setup();

    await user.click(screen.getByRole("button", { name: /Form Coach \(11\)/ }));
    expect(screen.getByText("Precision Squat Form")).toBeInTheDocument();
    expect(screen.getByText("Posture Wall Angels (W-to-Y)")).toBeInTheDocument();
    expect(screen.getByText("Strict Overhead Press")).toBeInTheDocument();
    expect(screen.getByText("Desk Spine & Shoulder Reset")).toBeInTheDocument();
    expect(screen.getByText("Single-Leg Balance Hold")).toBeInTheDocument();
    expect(screen.getByText("Warrior II Pose")).toBeInTheDocument();
    expect(screen.queryByText("Seated Boxing Jabs")).not.toBeInTheDocument();

    await startRound(user, "Desk Spine & Shoulder Reset");
    clock.advance(0.2);
    expect(screen.getByText("Form")).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Live posture checks" })).toBeInTheDocument();
  });

  it("filters to Yoga games in both Adult (seated + basic) and Kids tabs and shows live posture coaching", async () => {
    await renderPlayReady();
    const user = setup();

    await user.click(screen.getByRole("button", { name: /Yoga \(6\)/ }));
    expect(screen.getByText("Seated Sun Salutation")).toBeInTheDocument();
    expect(screen.getByText("Seated Crescent Side Bend")).toBeInTheDocument();
    expect(screen.getByText("Guided Chair Yoga Flow")).toBeInTheDocument();
    expect(screen.getByText("Warrior II Pose")).toBeInTheDocument();
    expect(screen.getByText("Star to Goddess Pose")).toBeInTheDocument();
    expect(screen.getByText("Guided Basic Yoga Flow")).toBeInTheDocument();
    expect(screen.queryByText("Air Squat Targets")).not.toBeInTheDocument();

    // Switching to Kids keeps the Yoga filter and shows both Kids Yoga games
    await user.click(screen.getByRole("button", { name: /Kids/ }));
    expect(screen.getByRole("button", { name: /Yoga \(2\)/ })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("Chair Yoga Animal Poses")).toBeInTheDocument();
    expect(screen.getByText("Magical Nature Yoga")).toBeInTheDocument();
    expect(screen.queryByText("Bubble Pop (Hands & Feet)")).not.toBeInTheDocument();

    // Launching a Kids Yoga game starts in Cartoon Avatar Only mode by default
    await startRound(user, "Chair Yoga Animal Poses");
    clock.advance(0.2);
    expect(screen.getByRole("button", { name: "Cartoon Avatar Only" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("list", { name: "Live posture checks" })).toBeInTheDocument();
    expectCleanCopy();
  });

  it("plays Sky Castle Builder with Level & Hearts HUD and warns/auto-pauses when stepping too close or near surroundings", async () => {
    await renderPlayReady();
    const user = setup();
    await user.click(screen.getByRole("button", { name: /Kids/ }));

    expect(screen.getByText("Sky Castle Builder")).toBeInTheDocument();
    await startRound(user, "Sky Castle Builder");
    clock.advance(0.2);

    expect(screen.getByText("Level")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "5 of 5 hearts left" })).toBeInTheDocument();

    // 1. Drifting near left edge shows surroundings warning banner without pausing the clock
    const base = standingPose();
    cameraTracker.pose = {
      ...base,
      nose: { x: 0.08, y: 0.18, visibility: 1 },
      head: { x: 0.08, y: 0.18, visibility: 1 },
      leftShoulder: { x: 0.02, y: 0.3, visibility: 1 },
      rightShoulder: { x: 0.2, y: 0.3, visibility: 1 },
      shoulderCenter: { x: 0.11, y: 0.3, visibility: 1 },
    };
    clock.advance(0.4);
    expect(screen.getByTestId("play-safety-banner")).toHaveTextContent(/watch your left/i);

    // 2. Stepping very close to the screen shows Too Close banner, then auto-pauses after ~1.2s
    cameraTracker.pose = {
      ...base,
      leftShoulder: { x: 0.16, y: 0.32, visibility: 1 },
      rightShoulder: { x: 0.84, y: 0.32, visibility: 1 },
      shoulderCenter: { x: 0.5, y: 0.32, visibility: 1 },
    };
    clock.advance(0.4);
    expect(screen.getByTestId("play-safety-banner")).toHaveTextContent(/step back from the screen/i);

    clock.advance(1.2);
    expect(screen.getByRole("heading", { name: "Step back from the screen" })).toBeInTheDocument();
    const frozenTime = screen.getByRole("timer", { name: "Time left" }).textContent;
    clock.advance(2.0);
    expect(screen.getByRole("timer", { name: "Time left" })).toHaveTextContent(frozenTime ?? "");

    // 3. Stepping back into safe space resumes automatically!
    cameraTracker.pose = standingPose();
    clock.advance(0.7);
    expect(screen.queryByRole("heading", { name: "Step back from the screen" })).not.toBeInTheDocument();
    expect(screen.queryByTestId("play-safety-banner")).not.toBeInTheDocument();
    expectCleanCopy();
  });

  it("discovers Crocodile River Dash in Kids + Seated filter, plays in Practice Mode with 5 hearts, and keeps solo stars local", async () => {
    denyCamera();
    await renderPlayReady();
    const user = setup();
    await user.click(screen.getByRole("button", { name: /Kids/ }));
    expect(screen.getByText("Crocodile River Dash")).toBeInTheDocument();

    // Still visible under Seated / Desk filter
    await user.click(screen.getByRole("button", { name: /Seated \/ Desk/ }));
    expect(screen.getByText("Crocodile River Dash")).toBeInTheDocument();

    // Countdown card shows clear kid-friendly swim instructions before starting
    await openGame(user, "Crocodile River Dash");
    await user.click(await screen.findByRole("button", { name: "Play in Practice Mode" }));
    expect(screen.getByText(/tap Q and E.*swim/i)).toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: "Start Now" }));
    settleFirstFrame();
    clock.advance(0.2);
    expect(screen.getByRole("img", { name: "5 of 5 hearts left" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Finish" }));
    expect(screen.getByRole("region", { name: "Round results" })).toBeInTheDocument();
    expect(apiClient.logExercise).not.toHaveBeenCalled();

    const stored = JSON.parse(localStorage.getItem(KIDS_SCORES_STORAGE_KEY) ?? "{}") as {
      totalStars: number;
      bestStars?: Record<string, number>;
    };
    expect(stored.totalStars).toBeGreaterThanOrEqual(1);
    expect(stored.bestStars?.kids_croc_swim).toBeGreaterThanOrEqual(1);
    expectCleanCopy();
  });

  it("requests browser full screen on launch, expands the stage full-viewport, toggles full screen, and exits on close", async () => {
    denyCamera();
    let activeEl: Element | null = null;
    const reqFs = vi.fn(() => {
      activeEl = document.documentElement;
      document.dispatchEvent(new Event("fullscreenchange"));
      return Promise.resolve();
    });
    const exitFs = vi.fn(() => {
      activeEl = null;
      document.dispatchEvent(new Event("fullscreenchange"));
      return Promise.resolve();
    });
    Object.defineProperty(document.documentElement, "requestFullscreen", { configurable: true, value: reqFs });
    Object.defineProperty(document, "exitFullscreen", { configurable: true, value: exitFs });
    Object.defineProperty(document, "fullscreenElement", { configurable: true, get: () => activeEl });

    try {
      await renderPlayReady();
      const user = setup();
      await startPracticeRound(user, "Air Squat Targets");
      expect(reqFs).toHaveBeenCalled();

      const dialog = screen.getByRole("dialog");
      const overlay = dialog.closest(".play-overlay");
      expect(overlay).toHaveClass("play-overlay--fullscreen", "play-overlay--practice");

      const exitBtn = screen.getByRole("button", { name: "Exit full screen" });
      await user.click(exitBtn);
      expect(exitFs).toHaveBeenCalledTimes(1);

      const enterBtn = screen.getByRole("button", { name: "Enter full screen" });
      await user.click(enterBtn);
      expect(activeEl).toBe(document.documentElement);

      await user.click(screen.getByRole("button", { name: "Finish" }));
      await user.click(screen.getByRole("button", { name: "Back to Play" }));
      expect(exitFs).toHaveBeenCalledTimes(2);
    } finally {
      delete (document.documentElement as { requestFullscreen?: unknown }).requestFullscreen;
      delete (document as { exitFullscreen?: unknown }).exitFullscreen;
      delete (document as { fullscreenElement?: unknown }).fullscreenElement;
    }
  });

  it("handles rejected or unsupported Fullscreen API gracefully without breaking play", async () => {
    denyCamera();
    const reqFs = vi.fn(() => Promise.reject(new DOMException("Fullscreen blocked", "NotAllowedError")));
    Object.defineProperty(document.documentElement, "requestFullscreen", { configurable: true, value: reqFs });

    try {
      await renderPlayReady();
      const user = setup();
      await startPracticeRound(user, "Air Squat Targets");
      expect(reqFs).toHaveBeenCalled();
      expect(screen.getByRole("timer", { name: "Time left" })).toBeInTheDocument();
      expect(screen.getByRole("dialog").closest(".play-overlay")).toHaveClass("play-overlay--fullscreen");
    } finally {
      delete (document.documentElement as { requestFullscreen?: unknown }).requestFullscreen;
    }
  });

  it("toggles sound with one tap", async () => {
    await renderPlayReady();
    const user = setup();
    await startRound(user, "Air Squat Targets");

    await user.click(screen.getByRole("button", { name: "Mute sound" }));

    expect(screen.getByRole("button", { name: "Turn sound on" })).toBeInTheDocument();
  });

  it("remembers muted sound on this device, so the next round starts quiet too", async () => {
    await renderPlayReady();
    const user = setup();
    await startRound(user, "Air Squat Targets");
    await user.click(screen.getByRole("button", { name: "Mute sound" }));
    expect(localStorage.getItem(PLAY_MUTED_STORAGE_KEY)).toBe("true");

    await user.click(screen.getByRole("button", { name: "Close" }));
    await user.click(screen.getByRole("button", { name: "Leave" }));
    await openGame(user, "High-Knee March Rhythm");

    expect(await screen.findByRole("button", { name: "Turn sound on" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Turn sound on" }));
    expect(localStorage.getItem(PLAY_MUTED_STORAGE_KEY)).toBe("false");
    expect(screen.getByRole("button", { name: "Mute sound" })).toBeInTheDocument();
  });
});

describe("Lantern Walk camera evidence", () => {
  async function cameraRound(fps: number, signal: "callback" | "counter") {
    // Only the model and camera are fixtures: inference caching, smoothing, the stage loop and scoring are real.
    const rest = Array.from({ length: 33 }, () => ({ x: .5, y: .5, visibility: 1 }));
    rest[11] = { x: .6, y: .3, visibility: 1 };
    rest[12] = { x: .4, y: .3, visibility: 1 };
    rest[23] = { x: .56, y: .56, visibility: 1 };
    rest[24] = { x: .44, y: .56, visibility: 1 };
    const restKneeY = .72;
    rest[25] = { x: .57, y: restKneeY, visibility: 1 };
    rest[26] = { x: .43, y: restKneeY, visibility: 1 };
    let points = rest;
    vi.mocked(createCameraTracker).mockResolvedValue(new MediaPipeTracker({
      detectForVideo: () => ({ landmarks: [points] }), close() {},
    }));
    const stage = await startFamilyStage("adult_lantern_walk", "camera");
    const video = stage.getByTestId("play-stage").querySelector("video")!;
    Object.defineProperty(video, "readyState", { value: 2 });
    let presented = 0;
    let callback: VideoFrameRequestCallback | undefined;
    if (signal === "callback") {
      video.requestVideoFrameCallback = cb => { callback = cb; return 1; };
      video.cancelVideoFrameCallback = () => { callback = undefined; };
    } else {
      video.getVideoPlaybackQuality = () => ({ totalVideoFrames: presented, droppedVideoFrames: 0 } as VideoPlaybackQuality);
    }
    function frame({ leftKnee = restKneeY, rightKnee = restKneeY, shoulderDip = 0, scale = 1 } = {}) {
      points = rest.map(({ x, y, visibility }, index) => {
        if (index === 25) y = leftKnee;
        if (index === 26) y = rightKnee;
        if (index === 11 || index === 12) y += shoulderDip;
        return { x: .5 + scale * (x - .5), y: .5 + scale * (y - .5), visibility };
      });
      clock.advance(.1, 1 / fps, (ms, renderIndex) => {
        video.currentTime = ms / 1000; // Live playback time advances even between delivered frames.
        if (renderIndex !== 0) return;
        presented++;
        const cb = callback;
        callback = undefined;
        cb?.(ms, { presentationTime: ms, presentedFrames: presented } as VideoFrameCallbackMetadata);
      });
    }
    function march(intervalFrames: number, liftFrames: number, height: number, scale = 1) {
      for (let i = 0; i < 160; i++) {
        const left = Math.floor(i / intervalFrames) % 2 === 0;
        const lifted = i % intervalFrames >= 3 && i % intervalFrames < 3 + liftFrames;
        const kneeY = lifted ? restKneeY - height : restKneeY;
        frame(left ? { leftKnee: kneeY, scale } : { rightKnee: kneeY, scale });
      }
    }
    const score = () => Number(stage.getByText("Score").nextElementSibling!.textContent);
    return { march, frame, score };
  }
  it.each([
    [10, "callback"], [60, "callback"], [10, "counter"], [60, "counter"],
  ] as const)("distinguishes single-frame glitches from sustained steps at %i render fps with 10 fps %s delivery", async (fps, signal) => {
    const { march, score } = await cameraRound(fps, signal);
    march(10, 1, .07);
    expect.soft(score(), "isolated lift every second").toBe(0);
    march(10, 1, .16);
    expect.soft(score(), "a large glitch leaves a smoothing tail, not a second observation").toBe(0);
    const before = score();
    march(16, 2, .037);
    expect(score() - before, "ten corroborated steps 1.6 seconds apart").toBe(20);
  });
  it("does not count a planted left knee when the shoulders dip with each right lift", async () => {
    const { frame, score } = await cameraRound(60, "callback");
    for (let i = 0; i < 10; i++) frame({ leftKnee: .74 });
    for (let step = 0; step < 10; step++) {
      for (let i = 0; i < 8; i++) frame({ leftKnee: .74, rightKnee: .64, shoulderDip: .032 });
      for (let i = 0; i < 8; i++) frame({ leftKnee: .74 });
    }
    expect(score()).toBe(0);
  });
  it("still counts genuine alternating steps after a single 300 ms shoulder dip at rest", async () => {
    const { frame, march, score } = await cameraRound(60, "callback");
    for (let i = 0; i < 10; i++) frame();
    for (let i = 0; i < 3; i++) frame({ shoulderDip: .032 });
    march(16, 2, .037);
    expect(score()).toBe(20);
  });
  it("lights two more lanterns after stepping back to 0.80 scale and resting for five seconds", async () => {
    const { march, frame, score } = await cameraRound(60, "callback");
    march(16, 2, .037);
    expect(score()).toBe(20);
    for (let i = 0; i < 50; i++) frame({ scale: .8 });
    expect(score()).toBe(20);
    march(16, 2, .037, .8);
    expect(score() - 20).toBe(20);
  });
});

describe("basic motion mode", () => {
  it("explains the Mural's reach limit and lets co-players finish the same picture in brush practice without logging", async () => {
    cameraTracker.source = "motion_fallback";
    render(<PlayStageModal {...modalProps("kids_family_mural", { familyCoPlay: true })} />);
    const user = setup();
    await user.click(await screen.findByRole("button", { name: "Start Now" }));
    traceCameraDots([[.25,.48],[.375,.34],[.5,.2],[.625,.34],[.75,.48],[.5,.48],[.25,.48]]);
    clock.advance(2.5);
    traceCameraDots([[.3,.48]]);
    expect(screen.getByText(/walls: touch dot 2/i)).toBeVisible();
    expect(screen.queryByText(/basic motion.*(lower|wall|door)/i)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /switch to brush practice/i }));
    allStopped(issuedStreams[0]!.tracks);
    await user.keyboard("{ArrowLeft>5/}{ArrowDown>4/}");
    clock.advance(.1);
    expect(screen.getByText(/walls: touch dot 3/i)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Finish" }));
    const picture = screen.getByRole("img", { name: /shared cottage mural/i });
    expect(Array.from(picture.querySelectorAll("polyline"), line => line.getAttribute("points")?.split(" ").length)).toEqual([7, 2]);
    expect(screen.queryByRole("button", { name: /save to WalkWise/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/kcal/i)).not.toBeInTheDocument();
    expect(apiClient.logExercise).not.toHaveBeenCalled();
  });
  it("shows a quiet pill and a keyboard shortcut for squats and buddy jumps only", async () => {
    cameraTracker.source = "motion_fallback";
    await renderPlayReady();
    const user = setup();

    await openGame(user, "Air Squat Targets");
    expect(await screen.findByText("Basic motion mode")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Switch to Keyboard Controls" })).toBeInTheDocument();
  });

  it("offers no shortcut for games the motion zones already suit", async () => {
    cameraTracker.source = "motion_fallback";
    await renderPlayReady();
    const user = setup();
    await user.click(screen.getByRole("button", { name: /Kids/ }));

    await openGame(user, "Bubble Pop (Hands & Feet)");

    expect(await screen.findByText("Basic motion mode")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Switch to Keyboard Controls" })).not.toBeInTheDocument();
  });

  it("moves to keyboard controls in one tap and lets go of the camera", async () => {
    cameraTracker.source = "motion_fallback";
    await renderPlayReady();
    const user = setup();
    await user.click(screen.getByRole("button", { name: /Kids/ }));
    await openGame(user, "Buddy Jump Hurdles");
    await screen.findByText("Basic motion mode");

    await user.click(screen.getByRole("button", { name: "Switch to Keyboard Controls" }));

    expect(await screen.findByTestId("play-countdown")).toBeInTheDocument();
    expect(screen.queryByText("Basic motion mode")).not.toBeInTheDocument();
    allStopped(issuedStreams[0]?.tracks ?? []);
    expect(cameraTracker.dispose).toHaveBeenCalled();
  });
});

describe("keyboard safety in Practice Mode", () => {
  it.each(["keys", "buttons"])("copies Buddy Says with hand %s while a pointer stays above a shoulder", async (controls) => {
    const dialog = await startFamilyStage("kids_buddy_says", "practice");
    const bothHands = dialog.getByRole("button", { name: "Both hands" });
    expect(bothHands).toBeVisible();
    bothHands.focus();
    expect(bothHands).toHaveFocus();
    expect(dialog.getByText(/^Watch 1 of 2/)).toBeVisible();
    const stage = dialog.getByRole("img", { name: "Buddy Says play area" }).parentElement!;
    vi.spyOn(stage, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 100, 100));
    fireEvent.pointerMove(stage, { clientX: 70, clientY: 14 });
    clock.advance(3.2);
    expect(dialog.getByText(/Your turn: move 1 of 2/)).toBeVisible();
    for (const [key, name] of [["q", "Left hand"], ["e", "Right hand"]] as const) {
      if (controls === "keys") {
        fireEvent.keyDown(bothHands, { key }); fireEvent.keyUp(bothHands, { key });
      } else {
        fireEvent.click(dialog.getByRole("button", { name }));
      }
      clock.advance(.55);
    }
    expect(dialog.getByText(/Watch 1 of 3/)).toBeVisible();
  });

  async function playInPracticeMode() {
    denyCamera();
    await renderPlayReady();
    const user = setup();
    await startPracticeRound(user, "Air Squat Targets");
    return user;
  }

  it("never hijacks shortcuts, and only swallows keys the game uses", async () => {
    const onKeyDown = vi.spyOn(KeyboardPoseController.prototype, "onKeyDown");
    await playInPracticeMode();

    expect(fireEvent.keyDown(window, { key: "c", ctrlKey: true })).toBe(true);
    expect(fireEvent.keyDown(window, { key: "s", metaKey: true })).toBe(true);
    expect(fireEvent.keyDown(window, { key: "ArrowLeft", altKey: true })).toBe(true);
    expect(onKeyDown).not.toHaveBeenCalled();

    expect(fireEvent.keyDown(window, { key: "x" })).toBe(true);
    expect(onKeyDown).toHaveBeenCalledWith("x");

    expect(fireEvent.keyDown(window, { key: "ArrowLeft" })).toBe(false);
    expect(fireEvent.keyDown(window, { key: " " })).toBe(false);
    expect(onKeyDown).toHaveBeenCalledWith("ArrowLeft");
    fireEvent.keyUp(window, { key: "ArrowLeft" });
  });

  it("lets go of every key when the window loses focus", async () => {
    const reset = vi.spyOn(KeyboardPoseController.prototype, "reset");
    await playInPracticeMode();
    const before = reset.mock.calls.length;

    fireEvent.keyDown(window, { key: "ArrowRight" });
    fireEvent.blur(window);

    expect(reset.mock.calls.length).toBeGreaterThan(before);
  });

  it("only listens for keys while Practice Mode is the way to play", async () => {
    const onKeyDown = vi.spyOn(KeyboardPoseController.prototype, "onKeyDown");
    await renderPlayReady();
    const user = setup();
    await startRound(user, "Air Squat Targets");

    expect(fireEvent.keyDown(window, { key: "ArrowLeft" })).toBe(true);
    expect(onKeyDown).not.toHaveBeenCalled();
  });
});

// --- framing and calibration ------------------------------------------------------------------------------------

describe("framing and countdown", () => {
  it("shows only the readiness pills the game needs, with a gentle space reminder", async () => {
    cameraTracker.pose = null;
    await renderPlayReady();
    const user = setup();

    await openGame(user, "Air Squat Targets");
    await screen.findByRole("button", { name: "Start Now" });
    expect(screen.getByText("Body")).toBeInTheDocument();
    expect(screen.queryByText("Hands")).not.toBeInTheDocument();
    expect(screen.queryByText("Feet")).not.toBeInTheDocument();
    expect(screen.getByText("Clear a small space around you before moving")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Play with Keyboard" })).toBeInTheDocument();
    // The framing card sits low on the stage instead of covering the player's silhouette.
    expect(screen.getByRole("heading", { name: "Let's get you in the picture" }).closest(".play-card")).toHaveClass("play-card--framing");
  });

  it("turns each pill green as the body comes into view, then counts 3-2-1 on its own", async () => {
    cameraTracker.pose = null;
    await renderPlayReady();
    const user = setup();
    await openGame(user, "Air Squat Targets");
    await screen.findByRole("button", { name: "Start Now" });
    clock.advance(2);
    expect(screen.getByText("Body").closest("li")).toHaveAttribute("data-ready", "false");
    expect(screen.queryByTestId("play-countdown")).not.toBeInTheDocument();

    cameraTracker.pose = standingPose();
    clock.advance(0.3);
    expect(screen.getByText("Body").closest("li")).toHaveAttribute("data-ready", "true");
    clock.advance(1.5);

    expect(screen.getByTestId("play-countdown")).toHaveTextContent("3");
    clock.advance(1);
    expect(screen.getByTestId("play-countdown")).toHaveTextContent("2");
    clock.advance(2.2);
    expect(screen.getByRole("timer", { name: "Time left" })).toBeInTheDocument();
  });

  it("asks for hands and feet in Bubble Pop and nothing else", async () => {
    await renderPlayReady();
    const user = setup();
    await user.click(screen.getByRole("button", { name: /Kids/ }));

    await openGame(user, "Bubble Pop (Hands & Feet)");
    await screen.findByRole("button", { name: "Start Now" });

    expect(screen.getByText("Hands")).toBeInTheDocument();
    expect(screen.getByText("Feet")).toBeInTheDocument();
    expect(screen.queryByText("Body")).not.toBeInTheDocument();
  });

  it("tells quiet-floor players they can reach up instead of jumping", async () => {
    await renderPlayReady();
    const user = setup();
    await user.click(screen.getByRole("button", { name: /Kids/ }));

    await openGame(user, "Buddy Jump Hurdles");

    expect(await screen.findByText(/raise both hands high/i)).toBeInTheDocument();
  });

  it("stops measuring the standing baseline the moment the countdown begins", async () => {
    const addSample = vi.spyOn(CalibrationSampler.prototype, "addSample");
    await renderPlayReady();
    const user = setup();
    await openGame(user, "Air Squat Targets");
    await screen.findByRole("button", { name: "Start Now" });
    clock.advance(0.5);
    expect(addSample.mock.calls.length).toBeGreaterThan(0);

    clock.advance(1.5);
    expect(screen.getByTestId("play-countdown")).toBeInTheDocument();
    const duringCountdown = addSample.mock.calls.length;
    clock.advance(1);
    expect(addSample.mock.calls.length).toBe(duringCountdown);

    clock.advance(3);
    expect(screen.getByRole("timer", { name: "Time left" })).toBeInTheDocument();
    clock.advance(2);
    expect(addSample.mock.calls.length).toBe(duringCountdown);
  });

  it("starts straight away on Start Now, even when nobody is in view yet", async () => {
    cameraTracker.pose = null;
    await renderPlayReady();
    const user = setup();

    await startRound(user, "Air Squat Targets");

    expect(screen.getByRole("timer", { name: "Time left" })).toHaveTextContent("02:00");
  });

  it("starts with the keyboard from the framing step", async () => {
    await renderPlayReady();
    const user = setup();
    await openGame(user, "Air Squat Targets");
    await screen.findByRole("button", { name: "Play with Keyboard" });

    await user.click(screen.getByRole("button", { name: "Play with Keyboard" }));

    expect(await screen.findByTestId("play-countdown")).toBeInTheDocument();
    expect(screen.getByText(/Space/)).toBeInTheDocument();
    allStopped(issuedStreams[0]?.tracks ?? []);
  });
});

// --- play, pause and honest time --------------------------------------------------------------------------------

describe("pause, early finish and honest time", () => {
  it("pauses by itself when the tab is hidden so no time or hearts are lost, and resumes only on request", async () => {
    await renderPlayReady();
    const user = setup();
    await startRound(user, "Air Squat Targets");
    clock.advance(12);
    expect(screen.getByRole("timer", { name: "Time left" })).toHaveTextContent("01:48");

    visibility = "hidden";
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(screen.getByRole("button", { name: "Resume" })).toBeInTheDocument();
    clock.advance(20);
    visibility = "visible";
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(screen.getByRole("timer", { name: "Time left" })).toHaveTextContent("01:48");

    await user.click(screen.getByRole("button", { name: "Resume" }));
    clock.advance(18);
    expect(screen.getByRole("timer", { name: "Time left" })).toHaveTextContent("01:30");
    await user.click(screen.getByRole("button", { name: "Finish" }));

    expect(within(screen.getByRole("region", { name: "Round results" })).getByText("00:30")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Save to WalkWise" }));
    expect(apiClient.logExercise).toHaveBeenCalledWith(expect.objectContaining({ duration_min: 0.5 }));
  });

  it("pauses and resumes on request", async () => {
    await renderPlayReady();
    const user = setup();
    await startRound(user, "Air Squat Targets");
    clock.advance(5);

    await user.click(screen.getByRole("button", { name: "Pause" }));
    clock.advance(10);
    expect(screen.getByRole("timer", { name: "Time left" })).toHaveTextContent("01:55");
    await user.click(screen.getByRole("button", { name: "Resume" }));
    clock.advance(5);

    expect(screen.getByRole("timer", { name: "Time left" })).toHaveTextContent("01:50");
  });

  it("pauses on Escape during play and never closes a result that is still unsaved", async () => {
    await renderPlayReady();
    const user = setup();
    await startRound(user, "Air Squat Targets");
    clock.advance(5);

    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.getByRole("button", { name: "Resume" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Resume" }));
    await user.click(screen.getByRole("button", { name: "Finish" }));
    fireEvent.keyDown(window, { key: "Escape" });

    expect(screen.getByRole("region", { name: "Round results" })).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("saves exactly the time played when an adult round is stopped early at 30 seconds", async () => {
    await renderPlayReady();
    const user = setup();
    await startRound(user, "Air Squat Targets");
    clock.advance(30);

    await user.click(screen.getByRole("button", { name: "Finish" }));
    const results = screen.getByRole("region", { name: "Round results" });
    expect(within(results).getByText("00:30")).toBeInTheDocument();
    expect(within(results).getByText("0.5 min")).toBeInTheDocument();
    expect(within(results).getByText(/About 2\.9 kcal/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Save to WalkWise" }));

    expect(apiClient.logExercise).toHaveBeenCalledTimes(1);
    expect(apiClient.logExercise).toHaveBeenCalledWith({
      exercise_slug: "air_squats",
      exercise_name: "Air Squat Targets",
      category: "micro_burst",
      duration_min: 0.5,
      speed_kmh: null,
      cadence_spm: null,
      timing_tag: "post_lunch",
      external_event_id: expect.stringMatching(/^web-play-/),
    });
    expect(await screen.findByText(/Saved to your WalkWise day/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save to WalkWise" })).not.toBeInTheDocument();
  });

  it("never logs less than a tenth of a minute", async () => {
    await renderPlayReady();
    const user = setup();
    await startRound(user, "Air Squat Targets");
    clock.advance(1);

    await user.click(screen.getByRole("button", { name: "Finish" }));
    await user.click(screen.getByRole("button", { name: "Save to WalkWise" }));

    expect(apiClient.logExercise).toHaveBeenCalledWith(expect.objectContaining({ duration_min: 0.1 }));
  });

  it("ends by itself when the round timer runs out and saves the full round", async () => {
    await renderPlayReady();
    const user = setup();
    await user.click(screen.getByRole("button", { name: "1 min" }));
    await startRound(user, "Air Squat Targets");

    clock.advance(65);

    const results = await screen.findByRole("region", { name: "Round results" });
    expect(within(results).getByText("01:00")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Save to WalkWise" }));
    expect(apiClient.logExercise).toHaveBeenCalledWith(expect.objectContaining({ duration_min: 1 }));
  });

  it("uses the timing window picked from the clock and lets the person change it", async () => {
    await renderPlayReady();
    const user = setup();
    await startRound(user, "Air Squat Targets");
    clock.advance(30);
    await user.click(screen.getByRole("button", { name: "Finish" }));

    const timing = screen.getByRole("group", { name: "When did you play?" });
    expect(within(timing).getByRole("button", { name: "After Lunch" })).toHaveAttribute("aria-pressed", "true");
    await user.click(within(timing).getByRole("button", { name: "Desk Break" }));
    expect(within(timing).getByRole("button", { name: "Desk Break" })).toHaveAttribute("aria-pressed", "true");
    await user.click(screen.getByRole("button", { name: "Save to WalkWise" }));

    expect(apiClient.logExercise).toHaveBeenCalledWith(expect.objectContaining({ timing_tag: "desk_break" }));
  });

  it("keeps Close, Play Again and Back to Play still while a save is on its way", async () => {
    let finishSave!: (log: ExerciseLog) => void;
    vi.mocked(apiClient.logExercise).mockImplementationOnce(() => new Promise<ExerciseLog>((resolve) => (finishSave = resolve)));
    const onLogged = vi.fn();
    const props = modalProps("adult_squats", { onLogged });
    render(<PlayStageModal {...props} />);
    const user = setup();
    await user.click(await screen.findByRole("button", { name: "Start Now" }));
    settleFirstFrame();
    clock.advance(6);
    await user.click(screen.getByRole("button", { name: "Finish" }));
    expect(screen.getByRole("button", { name: "Close" })).toBeEnabled();

    await user.click(screen.getByRole("button", { name: "Save to WalkWise" }));

    expect(screen.getByRole("button", { name: "Saving…" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Close" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Play Again" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Back to Play" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(props.onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("region", { name: "Round results" })).toBeInTheDocument();

    await act(async () => {
      finishSave(SAVED_LOG);
    });
    expect(await screen.findByText(/Saved to your WalkWise day/)).toBeInTheDocument();
    expect(onLogged).toHaveBeenCalledWith(SAVED_LOG);
    expect(screen.getByRole("button", { name: "Close" })).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it("asks before throwing a round away", async () => {
    await renderPlayReady();
    const user = setup();
    await startRound(user, "Air Squat Targets");
    clock.advance(5);

    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.getByText("Leave this round?")).toBeInTheDocument();
    clock.advance(5);
    expect(screen.getByRole("timer", { name: "Time left" })).toHaveTextContent("01:55");
    await user.click(screen.getByRole("button", { name: "Keep Playing" }));
    expect(screen.queryByText("Leave this round?")).not.toBeInTheDocument();
    clock.advance(1);
    expect(screen.getByRole("timer", { name: "Time left" })).toHaveTextContent("01:54");

    await user.click(screen.getByRole("button", { name: "Close" }));
    await user.click(screen.getByRole("button", { name: "Leave" }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(apiClient.logExercise).not.toHaveBeenCalled();
  });

  it("plays again from the results with a fresh camera and a fresh save id", async () => {
    await renderPlayReady();
    const user = setup();
    await startRound(user, "Air Squat Targets");
    clock.advance(6);
    await user.click(screen.getByRole("button", { name: "Finish" }));
    await user.click(screen.getByRole("button", { name: "Save to WalkWise" }));
    const firstId = vi.mocked(apiClient.logExercise).mock.calls[0]?.[0].external_event_id;

    await user.click(screen.getByRole("button", { name: "Play Again" }));
    await user.click(await screen.findByRole("button", { name: "Start Now" }));
    clock.advance(6);
    await user.click(screen.getByRole("button", { name: "Finish" }));
    await user.click(screen.getByRole("button", { name: "Save to WalkWise" }));

    expect(issuedStreams).toHaveLength(2);
    expect(vi.mocked(apiClient.logExercise).mock.calls[1]?.[0].external_event_id).not.toBe(firstId);
  });
});

// --- kids: solo versus family co-play ---------------------------------------------------------------------------

describe("kids solo play and Family Co-Play", () => {
  it("keeps a kid's solo stars on the device and never calls the log", async () => {
    denyCamera();
    await renderPlayReady();
    const user = setup();
    await user.click(screen.getByRole("button", { name: /Kids/ }));
    await startPracticeRound(user, "Bubble Pop (Hands & Feet)");
    clock.advance(20);

    await user.click(screen.getByRole("button", { name: "Finish" }));

    const results = screen.getByRole("region", { name: "Round results" });
    expect(within(results).getByRole("img", { name: /of 3 stars/ })).toBeInTheDocument();
    expect(within(results).getByText(/saved on this device/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save to WalkWise" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save this round to my WalkWise log" })).not.toBeInTheDocument();
    expect(apiClient.logExercise).toHaveBeenCalledTimes(0);
    const stored = JSON.parse(localStorage.getItem(KIDS_SCORES_STORAGE_KEY) ?? "{}") as { totalStars: number };
    expect(stored.totalStars).toBeGreaterThanOrEqual(1);

    await user.click(screen.getByRole("button", { name: "Back to Play" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Your Star Shelf" })).getByTestId("star-total")).toHaveTextContent(String(stored.totalStars));
    expect(apiClient.logExercise).toHaveBeenCalledTimes(0);
  });

  it("offers no save or opt-in on a solo round's results, only a note about Family Co-Play", async () => {
    denyCamera();
    await renderPlayReady();
    const user = setup();
    await user.click(screen.getByRole("button", { name: /Kids/ }));
    await startPracticeRound(user, "Bubble Pop (Hands & Feet)");
    clock.advance(12);
    await user.click(screen.getByRole("button", { name: "Finish" }));

    const results = screen.getByRole("region", { name: "Round results" });
    expect(within(results).queryByRole("button", { name: /walkwise/i })).not.toBeInTheDocument();
    expect(within(results).queryByRole("button", { name: /save/i })).not.toBeInTheDocument();
    expect(within(results).queryByText("When did you play?")).not.toBeInTheDocument();
    expect(within(results).getByText(/turn on Family Co-Play on the Play screen before starting/i)).toBeInTheDocument();
    expect(within(results).getByRole("button", { name: "Play Again" })).toBeInTheDocument();
    expect(within(results).getByRole("button", { name: "Back to Play" })).toBeInTheDocument();
    expect(apiClient.logExercise).not.toHaveBeenCalled();
  });

  it("saves a co-played camera round to the parent's log, retrying with the very same id after a network failure", async () => {
    vi.mocked(apiClient.logExercise).mockRejectedValueOnce(new Error("Network down")).mockResolvedValue(SAVED_LOG);
    await renderPlayReady();
    const user = setup();
    await user.click(screen.getByRole("button", { name: /Kids/ }));
    await user.click(screen.getByRole("switch", { name: "Playing together? Save to my WalkWise log" }));
    await startRound(user, "Buddy Jump Hurdles");
    clock.advance(42);

    await user.click(screen.getByRole("button", { name: "Finish" }));
    const results = screen.getByRole("region", { name: "Round results" });
    expect(within(results).getByText("00:42")).toBeInTheDocument();
    expect(within(results).getByText(/About 3\.7 kcal/)).toBeInTheDocument();
    expect(apiClient.logExercise).not.toHaveBeenCalled();
    const starsAtResults = (JSON.parse(localStorage.getItem(KIDS_SCORES_STORAGE_KEY) ?? "{}") as { totalStars: number }).totalStars;
    expect(starsAtResults).toBeGreaterThanOrEqual(1);

    await user.click(screen.getByRole("button", { name: "Save to WalkWise" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/couldn't save/i);
    await user.click(screen.getByRole("button", { name: "Try Saving Again" }));

    expect(apiClient.logExercise).toHaveBeenCalledTimes(2);
    const [first, second] = vi.mocked(apiClient.logExercise).mock.calls.map((call) => call[0]);
    expect(second?.external_event_id).toBe(first?.external_event_id);
    expect(first).toEqual({
      exercise_slug: "custom",
      exercise_name: "Family Buddy Jump Play",
      category: "micro_burst",
      duration_min: 0.7,
      speed_kmh: null,
      cadence_spm: null,
      timing_tag: "post_lunch",
      external_event_id: expect.stringMatching(/^web-play-/),
    });
    expect(second).toEqual(first);
    expect(await screen.findByText(/Saved to your WalkWise day/)).toBeInTheDocument();
    expect((JSON.parse(localStorage.getItem(KIDS_SCORES_STORAGE_KEY) ?? "{}") as { totalStars: number }).totalStars).toBe(starsAtResults);
  });

  it("goes to the results by itself when every heart is gone", async () => {
    denyCamera();
    await renderPlayReady();
    const user = setup();
    await user.click(screen.getByRole("button", { name: /Kids/ }));
    await startPracticeRound(user, "Dodge the Bouncy Balls");
    expect(screen.getByRole("img", { name: "5 of 5 hearts left" })).toBeInTheDocument();

    for (let second = 0; second < 85 && !screen.queryByRole("region", { name: "Round results" }); second += 1) clock.advance(1);

    expect(screen.getByRole("region", { name: "Round results" })).toBeInTheDocument();
    expect(apiClient.logExercise).not.toHaveBeenCalled();
    const stored = JSON.parse(localStorage.getItem(KIDS_SCORES_STORAGE_KEY) ?? "{}") as { totalStars: number };
    expect(stored.totalStars).toBeGreaterThanOrEqual(1);
  });
});

// --- practice mode is never logged ------------------------------------------------------------------------------

describe("Practice Mode rounds never reach the WalkWise log", () => {
  const PRACTICE_NOTE =
    "Practice round — keyboard & mouse play doesn't count toward your WalkWise log. Turn on your camera next time to track and save your real movement!";

  function expectPracticeResults() {
    const results = screen.getByRole("region", { name: "Round results" });
    expect(within(results).getByText(PRACTICE_NOTE)).toBeInTheDocument();
    expect(within(results).queryByRole("button", { name: "Save to WalkWise" })).not.toBeInTheDocument();
    expect(within(results).queryByRole("button", { name: /save/i })).not.toBeInTheDocument();
    expect(within(results).queryByText("When did you play?")).not.toBeInTheDocument();
    expect(within(results).queryByText("Energy")).not.toBeInTheDocument();
    expect(within(results).queryByText(/kcal/)).not.toBeInTheDocument();
    expect(within(results).getByRole("button", { name: "Play Again" })).toBeEnabled();
    return results;
  }

  function squatWithKeys(times: number) {
    for (let rep = 0; rep < times; rep += 1) {
      fireEvent.keyDown(window, { key: "ArrowDown" });
      clock.advance(0.8);
      fireEvent.keyUp(window, { key: "ArrowDown" });
      clock.advance(0.8);
    }
  }

  it("counts keyboard squats for fun but never offers to save them, even after Play Again", async () => {
    denyCamera();
    await renderPlayReady();
    const user = setup();
    await startPracticeRound(user, "Air Squat Targets");
    squatWithKeys(12);

    await user.click(screen.getByRole("button", { name: "Finish" }));
    const results = expectPracticeResults();
    const squats = Number(within(results).getByText("Squats").nextElementSibling?.textContent);
    expect(squats).toBeGreaterThan(0);

    await user.click(within(results).getByRole("button", { name: "Play Again" }));
    await user.click(await screen.findByRole("button", { name: "Start Now" }));
    settleFirstFrame();
    squatWithKeys(3);
    await user.click(screen.getByRole("button", { name: "Finish" }));
    expectPracticeResults();

    await user.click(screen.getByRole("button", { name: "Back to Play" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(apiClient.logExercise).not.toHaveBeenCalled();
  });

  it("never saves a co-played kids round that was played with keys, though the kid's stars still land on the shelf", async () => {
    denyCamera();
    await renderPlayReady();
    const user = setup();
    await user.click(screen.getByRole("button", { name: /Kids/ }));
    await user.click(screen.getByRole("switch", { name: "Playing together? Save to my WalkWise log" }));
    await startPracticeRound(user, "Buddy Jump Hurdles");
    for (let hop = 0; hop < 6; hop += 1) {
      fireEvent.keyDown(window, { key: " " });
      clock.advance(0.3);
      fireEvent.keyUp(window, { key: " " });
      clock.advance(1.5);
    }

    await user.click(screen.getByRole("button", { name: "Finish" }));

    expectPracticeResults();
    expect((JSON.parse(localStorage.getItem(KIDS_SCORES_STORAGE_KEY) ?? "{}") as { totalStars: number }).totalStars).toBeGreaterThanOrEqual(1);
    await user.click(screen.getByRole("button", { name: "Back to Play" }));
    expect(apiClient.logExercise).not.toHaveBeenCalled();
  });

  it("treats a camera round switched to keyboard controls part-way through as practice", async () => {
    cameraTracker.source = "motion_fallback";
    await renderPlayReady();
    const user = setup();
    await startRound(user, "Air Squat Targets");
    clock.advance(5);

    await user.click(screen.getByRole("button", { name: "Switch to Keyboard Controls" }));
    expect(screen.getByText(/Practice Mode/, { selector: ".play-pill" })).toBeInTheDocument();
    squatWithKeys(4);
    await user.click(screen.getByRole("button", { name: "Finish" }));

    expectPracticeResults();
    expect(apiClient.logExercise).not.toHaveBeenCalled();
  });

  it("still saves a fresh camera round after an earlier practice round", async () => {
    const view = render(<PlayStageModal {...modalProps("adult_squats")} />);
    const user = setup();
    await user.click(await screen.findByRole("button", { name: "Play with Keyboard" }));
    await user.click(await screen.findByRole("button", { name: "Start Now" }));
    settleFirstFrame();
    clock.advance(6);
    await user.click(screen.getByRole("button", { name: "Finish" }));
    expectPracticeResults();
    view.unmount();

    render(<PlayStageModal {...modalProps("adult_squats")} />);
    await user.click(await screen.findByRole("button", { name: "Start Now" }));
    settleFirstFrame();
    clock.advance(6);
    await user.click(screen.getByRole("button", { name: "Finish" }));

    expect(screen.queryByText(PRACTICE_NOTE)).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Save to WalkWise" }));
    expect(apiClient.logExercise).toHaveBeenCalledTimes(1);
  });
});

// --- copy hygiene -----------------------------------------------------------------------------------------------

describe("stage copy hygiene", () => {
  it("keeps jargon, clinical words and borrowed characters out of every stage screen", async () => {
    await renderPlayReady();
    const user = setup();

    await openGame(user, "Air Squat Targets");
    await screen.findByRole("button", { name: "Start Now" });
    expectCleanCopy();
    await user.click(screen.getByRole("button", { name: "Start Now" }));
    clock.advance(3);
    expectCleanCopy();
    await user.click(screen.getByRole("button", { name: "Finish" }));
    expectCleanCopy();
    await user.click(screen.getByRole("button", { name: "Back to Play" }));

    await user.click(screen.getByRole("button", { name: /Kids/ }));
    await user.click(screen.getByRole("switch", { name: /Playing together/ }));
    await startRound(user, "Buddy Jump Hurdles");
    clock.advance(3);
    expectCleanCopy();
    await user.click(screen.getByRole("button", { name: "Finish" }));
    expectCleanCopy();
  });

  it("keeps the camera-denied card clean too", async () => {
    denyCamera();
    await renderPlayReady();
    await openGame(setup(), "Air Squat Targets");
    await screen.findByText(/couldn't open your camera/i);

    expectCleanCopy();
  });
});

// --- navigation and routing -------------------------------------------------------------------------------------

describe("Play in the signed-in app", () => {
  it("serves /play for a member with a profile and marks Play as the open page", async () => {
    const member: AuthUser = { id: "u1", email: "aarav@example.com", has_profile: true };
    vi.spyOn(apiClient, "hasSession").mockReturnValue(true);
    vi.spyOn(apiClient, "me").mockResolvedValue(member);

    render(
      <MemoryRouter initialEntries={["/play"]} future={ROUTER_FUTURE_FLAGS}>
        <App />
      </MemoryRouter>,
    );

    expect(await screen.findByRole("heading", { level: 1, name: "Play" })).toBeInTheDocument();
    const nav = screen.getByRole("navigation", { name: /main/i });
    expect(within(nav).getByRole("link", { name: "Play" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("button", { name: "Play Air Squat Targets" })).toBeInTheDocument();
  });

  it("catches a page that fails to show, offers a friendly Try again, and recovers cleanly", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    let broken = true;
    function FlakyPage() {
      if (broken) throw new Error("Failed to fetch dynamically imported module");
      return <h1>Play</h1>;
    }
    const onRetry = vi.fn(() => {
      broken = false;
    });
    render(
      <RouteErrorBoundary label="Play" onRetry={onRetry}>
        <FlakyPage />
      </RouteErrorBoundary>,
    );

    const card = screen.getByRole("alert");
    expect(within(card).getByRole("heading", { name: "We couldn't load Play right now." })).toBeInTheDocument();
    expectCleanCopy();

    await setup().click(within(card).getByRole("button", { name: "Try again" }));

    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("heading", { level: 1, name: "Play" })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    consoleError.mockRestore();
  });

  it("keeps the nav up when the Play page cannot be downloaded, then loads it on Try again", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.resetModules();
    vi.doMock("../pages/PlayPage", () => {
      throw new Error("Failed to fetch dynamically imported module");
    });
    try {
      const fresh = await import("../App");
      const { apiClient: freshClient } = await import("../api/client");
      vi.spyOn(freshClient, "hasSession").mockReturnValue(true);
      vi.spyOn(freshClient, "me").mockResolvedValue({ id: "u1", email: "aarav@example.com", has_profile: true });
      vi.spyOn(freshClient, "getGuidanceToday").mockResolvedValue(GUIDANCE);

      render(
        <MemoryRouter initialEntries={["/play"]} future={fresh.ROUTER_FUTURE_FLAGS}>
          <fresh.default />
        </MemoryRouter>,
      );

      expect(await screen.findByRole("heading", { name: "We couldn't load Play right now." })).toBeInTheDocument();
      expect(within(screen.getByRole("navigation", { name: /main/i })).getByRole("link", { name: "Play" })).toBeInTheDocument();

      vi.doUnmock("../pages/PlayPage");
      await setup().click(screen.getByRole("button", { name: "Try again" }));

      expect(await screen.findByRole("heading", { level: 1, name: "Play" })).toBeInTheDocument();
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(screen.getByRole("navigation", { name: /main/i })).toBeInTheDocument();
    } finally {
      vi.doUnmock("../pages/PlayPage");
      vi.resetModules();
    }
  });

  it("serves /play to guests without signing in, skips guidance fetches, and hides log saving", async () => {
    vi.spyOn(apiClient, "hasSession").mockReturnValue(false);
    const guidanceSpy = vi.spyOn(apiClient, "getGuidanceToday").mockResolvedValue(GUIDANCE);

    render(
      <MemoryRouter initialEntries={["/play"]} future={ROUTER_FUTURE_FLAGS}>
        <App />
      </MemoryRouter>,
    );

    expect(await screen.findByRole("heading", { level: 1, name: "Play" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Sign In" })).toHaveAttribute("href", "/auth");
    expect(guidanceSpy).not.toHaveBeenCalled();

    await setup().click(screen.getByRole("button", { name: /Kids/i }));
    expect(screen.queryByRole("switch", { name: /Save to my WalkWise log/i })).not.toBeInTheDocument();
  });
});
