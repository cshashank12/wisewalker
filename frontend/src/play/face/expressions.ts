export type FaceGesture = "oo" | "ee" | "smile" | "brows" | "rest";

type Action = Exclude<FaceGesture, "rest">;
type Strengths = Record<Action, number>;
const ACTIONS: readonly Action[] = ["oo", "ee", "smile", "brows"];

export interface FaceSample {
  readonly timestampMs: number;
  readonly strengths: Readonly<Strengths>;
}

export interface ExpressionUpdate {
  framing: "missing" | "stale" | "calibrating" | "ready";
  gesture: FaceGesture | null;
}

export interface ExpressionLiveStatus {
  readonly livePose: FaceGesture | null;
  readonly needsRelax: boolean;
}

const MAX_FRAME_AGE_MS = 300;
const CALIBRATION_MS = 400;
const DWELL_MS = 160;
const RELEASE_DELTA = 0.1;
const ACTIVATE_DELTA = 0.22;
const LEAD_DELTA = 0.06;

function isRelaxed(strengths: Strengths, neutral: Strengths) {
  return ACTIONS.every((action) => strengths[action] - neutral[action] <= RELEASE_DELTA);
}

/** One instance per camera round. Timers advance on distinct source frames, not render ticks. */
export class ExpressionDecoder {
  private readonly allowed: ReadonlySet<FaceGesture>;
  private framing: ExpressionUpdate["framing"] = "missing";
  private lastFrameMs = -Infinity;
  private neutral: Strengths | null = null;
  private calibration: { sinceMs: number; mean: Strengths; count: number } | null = null;
  // A latched action's value is the start of its own continuous release, if any.
  private readonly latched = new Map<Action, number | null>();
  private restArmed = false;
  private pending: { gesture: FaceGesture; sinceMs: number } | null = null;
  private currentPose: FaceGesture | null = null;

  constructor(allowed: Iterable<FaceGesture>) {
    this.allowed = new Set(allowed);
  }

  /** Privacy-safe categorical pose currently observed when framing is ready (never exposes numeric scores). */
  liveStatus(): ExpressionLiveStatus {
    if (this.framing !== "ready") return { livePose: null, needsRelax: false };
    return { livePose: this.currentPose, needsRelax: this.latched.size > 0 };
  }

  update(sample: FaceSample | null, nowMs: number): ExpressionUpdate {
    if (!sample) return this.lose("missing");
    const { timestampMs, strengths } = sample;
    const age = nowMs - timestampMs;
    if (!Number.isFinite(age) || age < 0 || age > MAX_FRAME_AGE_MS || timestampMs < this.lastFrameMs) {
      return this.lose("stale");
    }

    if (timestampMs === this.lastFrameMs) return this.output();
    if (timestampMs - this.lastFrameMs > MAX_FRAME_AGE_MS) this.lose("stale");
    this.lastFrameMs = timestampMs;
    if (!this.neutral || this.framing !== "ready") {
      this.calibrate(sample);
      return this.output();
    }

    for (const [action, sinceMs] of this.latched) {
      if (strengths[action] - this.neutral[action] > RELEASE_DELTA) this.latched.set(action, null);
      else if (sinceMs === null) this.latched.set(action, timestampMs);
      else if (timestampMs - sinceMs >= DWELL_MS) this.latched.delete(action);
    }

    const candidate = this.classify(strengths, this.neutral);
    this.currentPose = candidate;
    if (!candidate || (candidate === "rest" ? !this.restArmed : this.latched.has(candidate))) {
      this.pending = null;
    } else if (candidate !== this.pending?.gesture) {
      this.pending = { gesture: candidate, sinceMs: timestampMs };
    } else if (timestampMs - this.pending.sinceMs >= DWELL_MS) {
      this.pending = null;
      this.restArmed = candidate !== "rest";
      if (candidate !== "rest") this.latched.set(candidate, null);
      return this.output(this.allowed.has(candidate) ? candidate : null);
    }
    return this.output();
  }

  private calibrate({ strengths, timestampMs }: FaceSample) {
    this.framing = "calibrating";
    // Keep the previous neutral across loss: a smile on re-entry is not a new neutral.
    if (this.neutral && !isRelaxed(strengths, this.neutral)) {
      this.calibration = null;
      return;
    }
    const window = this.calibration;
    if (!window || ACTIONS.some((action) => Math.abs(strengths[action] - window.mean[action]) > RELEASE_DELTA)) {
      this.calibration = { sinceMs: timestampMs, mean: { ...strengths }, count: 1 };
      return;
    }
    window.count++;
    for (const action of ACTIONS) window.mean[action] += (strengths[action] - window.mean[action]) / window.count;
    if (timestampMs - window.sinceMs >= CALIBRATION_MS) {
      this.neutral = window.mean;
      this.calibration = null;
      this.framing = "ready";
      this.currentPose = "rest";
    }
  }

  private classify(strengths: Strengths, neutral: Strengths): FaceGesture | null {
    let best: Action | null = null;
    let first = 0;
    let second = 0;
    for (const action of ACTIONS) {
      if (!this.allowed.has(action)) continue;
      const delta = strengths[action] - neutral[action];
      if (delta > first) {
        second = first;
        first = delta;
        best = action;
      } else {
        second = Math.max(second, delta);
      }
    }
    if (first <= RELEASE_DELTA) return "rest";
    return first >= ACTIVATE_DELTA && first - second >= LEAD_DELTA ? best : null;
  }

  private lose(framing: "missing" | "stale"): ExpressionUpdate {
    this.calibration = null;
    this.pending = null;
    this.latched.clear();
    this.restArmed = false;
    this.currentPose = null;
    this.framing = framing;
    return this.output();
  }

  private output(gesture: FaceGesture | null = null): ExpressionUpdate {
    return { framing: this.framing, gesture };
  }
}
