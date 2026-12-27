import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { apiClient } from "../api/client";
import PlayPage from "../pages/PlayPage";
import { PLAY_MUTED_STORAGE_KEY } from "../play/audio/soundEffects";
import { loadFaceTracker, type FaceTracker } from "../play/face/faceTracker";
import { KIDS_SCORES_STORAGE_KEY, readKidsScores } from "../play/storage/kidsScores";

vi.mock("../play/face/faceTracker", () => ({ loadFaceTracker: vi.fn() }));

const camera = vi.fn<MediaDevices["getUserMedia"]>();
let track: EventTarget & { stop: ReturnType<typeof vi.fn> };
let stream: MediaStream;
let tracker: FaceTracker;
let sample: { smile: number; brows: number; oo: number; ee: number } | null;
const rest = { smile: 0.1, brows: 0.1, oo: 0.1, ee: 0.1 };
let nextFrame = 0;
let nowMs = 100;
const frames = new Map<number, FrameRequestCallback>();

function tick(seconds: number, frameMs = 50) {
  act(() => {
    for (let i = 0; i < Math.round(seconds * 1000 / frameMs); i++) {
      nowMs += frameMs;
      const callbacks = [...frames.values()];
      frames.clear();
      callbacks.forEach((cb) => cb(nowMs));
    }
  });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => { resolve = res; });
  return { promise, resolve };
}

beforeEach(() => {
  frames.clear();
  nextFrame = 0;
  nowMs = 100;
  vi.spyOn(performance, "now").mockImplementation(() => nowMs + 4);
  localStorage.clear();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => { frames.set(++nextFrame, cb); return nextFrame; });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
  vi.spyOn(apiClient, "getGuidanceToday").mockRejectedValue(new Error("offline"));
  vi.spyOn(apiClient, "logExercise").mockRejectedValue(new Error("not a workout"));
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  track = Object.assign(new EventTarget(), { stop: vi.fn() });
  stream = { getTracks: () => [track], getVideoTracks: () => [track] } as unknown as MediaStream;
  camera.mockReset().mockResolvedValue(stream);
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia: camera } });
  sample = { ...rest };
  tracker = { detect: (_video, t) => sample && ({ timestampMs: t, strengths: sample }), dispose: vi.fn() };
  vi.mocked(loadFaceTracker).mockReset().mockResolvedValue(tracker);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete (navigator as { mediaDevices?: unknown }).mediaDevices;
});

function button(name: string | RegExp) { return screen.getByRole("button", { name }); }
function choose(name: string | RegExp) { fireEvent.click(button(name)); }
function open(title: string, kids = false) {
  render(<PlayPage />);
  if (kids) {
    choose(/Kids.*Play Arcade/);
    fireEvent.click(screen.getByRole("switch", { name: /Playing together/ }));
  }
  const launcher = button(`Play ${title}`);
  launcher.focus();
  fireEvent.click(launcher);
  return launcher;
}
async function useCamera() { await act(async () => choose("Use camera")); }
function key(k: string, repeat = false) { fireEvent.keyDown(screen.getByRole("dialog"), { key: k, repeat }); }
const practice = "Play with keys or touch";
function expectRecreationalResult() {
  const dialog = within(screen.getByRole("dialog"));
  expect(dialog.getByRole("heading", { name: /round complete/i })).toBeVisible();
  expect(dialog.queryByText(/calorie|kcal|energy/i)).not.toBeInTheDocument();
  expect(dialog.queryByRole("button", { name: /save|log/i })).not.toBeInTheDocument();
  expect(apiClient.logExercise).not.toHaveBeenCalled();
}

describe("Face Play dialog", () => {
  it("counts 600 ms practice frames without skipping the demonstration", () => {
    open("Silent Sound Studio");
    choose(practice);
    tick(6, 600);
    expect(screen.getByRole("timer")).toHaveTextContent("00:24");
    expect(screen.getByRole("status")).toHaveTextContent(/1: (Oo|Ee)\./);
    tick(23.4, 600);
    expect(screen.getByRole("timer")).toHaveTextContent("00:01");
    tick(0.6, 600);
    expectRecreationalResult();
  });

  it("counts visible practice time on both sides of a hidden tab without charging the hidden gap", () => {
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    open("Firefly Garden");
    choose(practice);
    nowMs += 600;
    visibility.mockReturnValue("hidden");
    fireEvent(document, new Event("visibilitychange"));
    nowMs += 60_000; // Browsers can suspend RAF entirely in the background.
    visibility.mockReturnValue("visible");
    fireEvent(document, new Event("visibilitychange"));
    tick(0.6, 600);
    expect(screen.getByRole("timer")).toHaveTextContent("00:29");
  });

  it("restores focus to a pointer launcher only after its background is interactive again", () => {
    const { container } = render(<PlayPage />);
    choose(/^Face Play \(/);
    const launcher = button("Play Firefly Garden");
    expect(document.body).toHaveFocus();
    fireEvent.click(launcher); // As on Safari, a pointer click need not focus the button.
    expect(screen.getByRole("dialog")).toHaveFocus();
    expect(container.inert).toBe(true);
    let inertAtFocus: boolean | undefined;
    launcher.addEventListener("focus", () => { inertAtFocus = container.inert; }, { once: true });
    choose("Close game");
    expect(launcher).toHaveFocus();
    expect(inertAtFocus).toBe(false);
  });

  it("plays a 60-second elevator round with a key and touch, keeps old stars, and replays without hardware", () => {
    localStorage.setItem(KIDS_SCORES_STORAGE_KEY, JSON.stringify({
      totalStars: 7, bestScores: { kids_bubble_pop: 44 }, bestStars: { kids_bubble_pop: 2 },
    }));
    const launcher = open("Eyebrow Elevator", true);
    expect(screen.getByRole("dialog")).toContainElement(document.activeElement as HTMLElement);
    expect(button("30 seconds")).toHaveAttribute("aria-pressed", "true");
    choose("60 seconds");
    choose(practice);
    key("1", true);
    choose(/Relax.*2/i);
    expect(screen.queryByText(/Fox is here/)).toBeNull();
    key("1");
    expect(screen.getByText("Relax to open the doors.")).toBeVisible();
    choose(/Relax.*2/i);
    expect(screen.getByText(/Fox is here!/)).toBeVisible();
    tick(31);
    expect(screen.queryByRole("heading", { name: /round complete/i })).toBeNull();
    tick(30);
    expectRecreationalResult();
    expect(screen.getByText(/60 seconds of play/i)).toBeVisible();
    expect(readKidsScores()).toMatchObject({ totalStars: 8, bestScores: { kids_bubble_pop: 44, eyebrow_elevator: 1 } });
    choose("Play again");
    choose(practice);
    expect(screen.getByText("Raise your brows to lift the elevator.")).toBeVisible();
    key("Escape");
    expect(launcher).toHaveFocus();
    expect(camera).not.toHaveBeenCalled();
    expect(loadFaceTracker).not.toHaveBeenCalled();
  });

  it.each([
    ["Silent Sound Studio", false, ["Oo", "Ee"], 3],
    ["Mirror Mischief", true, ["Smile", "Raise brows"], 2],
  ] as const)("copies the visible muted cues in %s, authors a phrase, and can replay it at results", (title, kids, labels, size) => {
    open(title, kids);
    choose("Mute sound");
    expect(localStorage.getItem(PLAY_MUTED_STORAGE_KEY)).toBe("true");
    choose(practice);
    tick(0.65);
    const seen: string[] = [];
    for (let i = 0; i < size; i++) {
      const cue = screen.getByText(new RegExp(`${i + 1}: (${labels.join("|")})\\.`));
      seen.push(cue.textContent!.includes(`: ${labels[0]}.`) ? "1" : "2");
      tick(1);
    }
    key(seen[0] === "1" ? "2" : "1");
    expect(screen.getByText(/watch the same/i)).toBeVisible();
    tick(size + 0.6);
    seen.forEach((k) => key(k));
    for (let i = 0; i < size; i++) choose(new RegExp(`${labels[1]}.*2`, "i"));
    tick(31);
    expectRecreationalResult();
    expect(screen.getByText(/30 seconds of play/i)).toBeVisible();
    choose(/replay (my tune|my moves)/i);
    tick(0.7);
    expect(screen.getByText(new RegExp(`1: ${labels[1]}\\.`))).toBeVisible();
    if (!kids) expect(localStorage.getItem(KIDS_SCORES_STORAGE_KEY)).toBeNull();
    else expect(readKidsScores().totalStars).toBe(2);
    expect(camera).not.toHaveBeenCalled();
    expect(loadFaceTracker).not.toHaveBeenCalled();
  });

  it("keeps keyboard play inside the dialog after a tapped mismatch and accepts only one action per held Enter", async () => {
    vi.useRealTimers();
    open("Mirror Mischief", true);
    choose(practice);
    tick(0.75);
    const first = screen.getByRole("status").textContent!.includes("Smile.") ? "1" : "2";
    tick(1);
    const second = screen.getByRole("status").textContent!.includes("Smile.") ? "1" : "2";
    tick(1);
    const wrong = button(first === "1" ? /Raise brows.*2/ : /Smile.*1/);
    wrong.focus();
    fireEvent.click(wrong);
    expect(screen.getByRole("dialog")).toContainElement(document.activeElement as HTMLElement);
    expect(document.activeElement).not.toBeDisabled();
    tick(2.6);
    const user = userEvent.setup({ delay: null });
    await user.keyboard(first + second);
    expect(screen.getByRole("status")).toHaveTextContent("Your turn to lead");
    button(/Smile.*1/).focus();
    await user.keyboard("{Enter>4/}");
    expect(screen.getByRole("status")).toHaveTextContent("move 2 of 2");
    await user.keyboard("{Enter}");
    expect(screen.getByRole("status")).toHaveTextContent("echoes your moves");
  });

  it("does not display an unfinished floor or a pending release as the final creation", () => {
    open("Eyebrow Elevator", true);
    choose(practice);
    key("1"); key("2");
    key("1");
    tick(31);
    expectRecreationalResult();
    expect(screen.getByRole("figure")).toHaveTextContent(/Floor 1.*Fox/);
  });

  it.each([["Firefly Garden", false, "smile"], ["Eyebrow Elevator", true, "brows"]] as const)(
    "pauses %s on loss; a held re-entry earns nothing and a new pair still works", async (title, kids, gesture) => {
      open(title, kids);
      expect(camera).not.toHaveBeenCalled();
      expect(loadFaceTracker).not.toHaveBeenCalled();
      await useCamera();
      expect(camera).toHaveBeenCalledWith({ video: expect.anything(), audio: false });
      tick(1.6);
      sample = { ...rest, [gesture]: 0.8 };
      tick(0.5);
      expect(screen.getByText(/^Relax to /)).toBeVisible();
      sample = null;
      tick(0.5);
      const clock = screen.getByRole("timer").textContent;
      tick(5);
      sample = { ...rest, [gesture]: 0.8 };
      tick(2);
      expect(screen.getByRole("timer")).toHaveTextContent(clock!);
      sample = rest;
      tick(0.7);
      expect(screen.getByText(kids ? "Raise your brows to lift the elevator." : "Give a small smile to light a firefly.")).toBeVisible();
      expect(screen.getByLabelText("Completed turns")).toHaveTextContent("0");
      sample = { ...rest, [gesture]: 0.8 };
      tick(1);
      sample = rest;
      tick(1);
      expect(screen.getByLabelText("Completed turns")).toHaveTextContent("1");
      tick(30);
      expectRecreationalResult();
      expect(track.stop).toHaveBeenCalledTimes(1);
      expect(tracker.dispose).toHaveBeenCalledTimes(1);
      if (kids) expect(readKidsScores().totalStars).toBe(1);
      else expect(localStorage.getItem(KIDS_SCORES_STORAGE_KEY)).toBeNull();
    },
  );

  it("explains permission denial, retries, and releases a disconnected camera before practice", async () => {
    camera.mockRejectedValueOnce(new DOMException("denied", "NotAllowedError"));
    open("Firefly Garden");
    await useCamera();
    expect(screen.getByRole("alert")).toHaveTextContent(/permission/i);
    expect(loadFaceTracker).not.toHaveBeenCalled();
    await act(async () => choose("Retry camera"));
    act(() => track.dispatchEvent(new Event("ended")));
    expect(screen.getByRole("alert")).toHaveTextContent(/camera.*(stopped|disconnected)/i);
    expect(track.stop).toHaveBeenCalled();
    expect(tracker.dispose).toHaveBeenCalled();
    choose(practice);
    key("1"); key("2");
    expect(screen.getByLabelText("Completed turns")).toHaveTextContent("1");
  });

  it("uses observation time for a video frame delivered just after the animation timestamp", async () => {
    tracker.detect = () => ({ timestampMs: nowMs + 2, strengths: sample ?? rest });
    open("Firefly Garden");
    await useCamera();
    tick(1);
    sample = { ...rest, smile: 0.8 };
    tick(0.5);
    sample = rest;
    tick(0.5);
    expect(screen.getByLabelText("Completed turns")).toHaveTextContent("1");
  });

  it("explains unavailable tracking instead of falling back to body motion", async () => {
    vi.mocked(loadFaceTracker).mockRejectedValueOnce(new Error("model offline"));
    open("Firefly Garden");
    await useCamera();
    expect(screen.getByRole("alert")).toHaveTextContent(/face tracking/i);
    expect(button("Retry camera")).toBeVisible();
    expect(button(practice)).toBeVisible();
    expect(track.stop).toHaveBeenCalled();
  });

  it("stops a late stream after leaving the dialog during permission", async () => {
    const late = deferred<MediaStream>();
    camera.mockReturnValue(late.promise);
    open("Firefly Garden");
    await useCamera();
    key("Escape");
    await act(async () => late.resolve(stream));
    expect(track.stop).toHaveBeenCalledTimes(1);
    expect(loadFaceTracker).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it.each(["timeout", "practice"])("releases a model that arrives after %s", async (why) => {
    const late = deferred<FaceTracker>();
    vi.mocked(loadFaceTracker).mockReturnValue(late.promise);
    open("Firefly Garden");
    await useCamera();
    if (why === "timeout") {
      act(() => vi.advanceTimersByTime(20000));
      expect(screen.getByRole("alert")).toHaveTextContent(/too long|timed out/i);
      expect(button("Retry camera")).toBeVisible();
    }
    choose(practice);
    await act(async () => late.resolve(tracker));
    expect(track.stop).toHaveBeenCalledTimes(1);
    expect(tracker.dispose).toHaveBeenCalledTimes(1);
    key("1"); key("2");
    expect(screen.getByLabelText("Completed turns")).toHaveTextContent("1");
  });

  it("renders numbered setup steps, full-screen play layout, fullscreen toggle, and exits fullscreen on close", () => {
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
      open("Mirror Mischief", true);
      const stepsList = screen.getByRole("list", { name: "Steps to play" });
      expect(within(stepsList).getAllByRole("listitem").length).toBeGreaterThanOrEqual(2);

      choose(practice);
      expect(reqFs).toHaveBeenCalledTimes(1);
      expect(screen.getByRole("dialog")).toHaveClass("face-dialog--playing");

      choose("Exit full screen");
      expect(exitFs).toHaveBeenCalledTimes(1);
      choose("Enter full screen");
      expect(activeEl).toBe(document.documentElement);

      choose("Close game");
      expect(exitFs).toHaveBeenCalledTimes(2);
    } finally {
      delete (document.documentElement as { requestFullscreen?: unknown }).requestFullscreen;
      delete (document as { exitFullscreen?: unknown }).exitFullscreen;
      delete (document as { fullscreenElement?: unknown }).fullscreenElement;
    }
  });

  it("shows explicit two-step visual guide and highlights the expected next Practice button in Eyebrow Elevator", () => {
    open("Eyebrow Elevator", true);
    choose(practice);

    const guide = screen.getByRole("list", { name: "Two-step guide" });
    const steps = within(guide).getAllByRole("listitem");
    expect(steps).toHaveLength(2);
    expect(steps[0]).toHaveAttribute("data-active", "true");
    expect(steps[1]).toHaveAttribute("data-active", "false");
    expect(button(/Raise brows.*1/i)).toHaveAttribute("data-next", "true");
    expect(button(/Relax.*2/i)).toHaveAttribute("data-next", "false");

    key("1");
    expect(steps[0]).toHaveAttribute("data-active", "false");
    expect(steps[1]).toHaveAttribute("data-active", "true");
    expect(button(/Raise brows.*1/i)).toHaveAttribute("data-next", "false");
    expect(button(/Relax.*2/i)).toHaveAttribute("data-next", "true");
  });

  it("shows Phase Banner, numbered sequence slots, and clear mismatch feedback in Mirror Mischief while keeping role=status unique", () => {
    open("Mirror Mischief", true);
    choose(practice);

    expect(screen.getByTestId("face-phase-banner")).toHaveTextContent(/watch/i);
    const slots = screen.getByRole("list", { name: "Sequence progress" });
    expect(within(slots).getAllByRole("listitem")).toHaveLength(2);

    tick(0.75);
    const first = screen.getByRole("status").textContent!.includes("Smile.") ? "1" : "2";
    tick(1);
    const second = screen.getByRole("status").textContent!.includes("Smile.") ? "1" : "2";
    tick(1);

    expect(screen.getByTestId("face-phase-banner")).toHaveTextContent(/your turn.*copy/i);
    // Enter wrong move -> clear "That was ..." mismatch prompt + WATCH banner
    key(first === "1" ? "2" : "1");
    expect(screen.getByRole("status")).toHaveTextContent(/That was (Smile|Raise brows)/);
    expect(screen.getByTestId("face-phase-banner")).toHaveTextContent(/watch/i);

    tick(2.6);
    key(first);
    key(second);
    expect(screen.getByTestId("face-phase-banner")).toHaveTextContent(/your turn.*create/i);

    key("1");
    key("2");
    expect(screen.getByTestId("face-phase-banner")).toHaveTextContent(/playing your creation/i);
  });

  it("displays categorical live camera status pill without strength numbers or percentages", async () => {
    open("Firefly Garden");
    await useCamera();
    tick(1.6);

    const livePill = screen.getByTestId("face-live-status");
    expect(livePill).toHaveTextContent(/camera sees.*relaxed/i);
    expect(livePill.textContent).not.toMatch(/\d+%|\b0\.\d+\b/);

    sample = { ...rest, smile: 0.8 };
    tick(0.5);
    expect(livePill).toHaveTextContent(/smile|relax/i);
    expect(livePill.textContent).not.toMatch(/\d+%|\b0\.\d+\b/);
    // Live camera badge sits cleanly in figcaption (outside the SVG artwork so it never covers Mirror/Elevator cues)
    expect(livePill.closest("figcaption")).not.toBeNull();
  });

  it("shows the Eyebrow Elevator upward lift cue during act turns (including after Fox arrives) and hides it during relax", () => {
    open("Eyebrow Elevator", true);
    choose(practice);
    const dialog = screen.getByRole("dialog");

    // Turn 0 act: arrow visible
    expect(dialog.querySelector('[data-cue="elevator-lift"]')).not.toBeNull();
    // After brows raised (relax): arrow hidden so it doesn't contradict "NOW RELAX"
    key("1");
    expect(dialog.querySelector('[data-cue="elevator-lift"]')).toBeNull();
    // After relax (Fox arrives, back to act): arrow visible again!
    key("2");
    expect(screen.getByText(/Fox is here!/)).toBeVisible();
    expect(dialog.querySelector('[data-cue="elevator-lift"]')).not.toBeNull();
  });

  it("keeps the camera video hidden while opening and anchors it non-blocking only during active camera play", async () => {
    const pending = deferred<MediaStream>();
    camera.mockReturnValueOnce(pending.promise);
    open("Firefly Garden");
    await useCamera();

    const videoEl = screen.getByRole("dialog").querySelector("video");
    expect(videoEl).not.toBeNull();
    // While opening (centered setup card), video stays hidden instead of floating detached in a corner
    expect(videoEl).toHaveClass("play-video");
    expect(videoEl).not.toHaveClass("face-preview");

    await act(async () => pending.resolve(stream));
    expect(videoEl).toHaveClass("face-preview", "face-preview--corner");
  });
});
