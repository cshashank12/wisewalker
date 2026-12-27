import { Clock, Flame, Footprints, Gamepad2, TrendingDown, type LucideIcon } from "lucide-react";
import { useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { Link } from "react-router-dom";

import { friendlyMessage } from "../api/errors";
import { GlassField } from "../components/GlassField";
import { GlassButton, GlassCard } from "../components/GlassPrimitives";
import { useAuth } from "../context/AuthContext";

type Mode = "signin" | "signup";

const MODES: { mode: Mode; label: string }[] = [
  { mode: "signin", label: "Sign In" },
  { mode: "signup", label: "Sign Up" },
];

const PROMISES: { Icon: LucideIcon; title: string; text: string }[] = [
  { Icon: Clock, title: "Timed around your meals.", text: "Short moves slotted into the gaps of your real day, not a rigid schedule." },
  { Icon: Flame, title: "Calories that fit you.", text: "Estimates use your own weight and pace, not a one-size-fits-all chart." },
  { Icon: TrendingDown, title: "A 12-week outlook.", text: "See where small, steady habits could take you, updated as you go." },
];

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

interface FieldErrors {
  email?: string;
  password?: string;
}

function validate(mode: Mode, email: string, password: string): FieldErrors {
  const errors: FieldErrors = {};
  if (!EMAIL_PATTERN.test(email.trim())) errors.email = "Enter a valid email address.";
  if (mode === "signup") {
    if (password.length < 8) errors.password = "Use at least 8 characters for your password.";
    else if (password.length > 128) errors.password = "Passwords can be up to 128 characters.";
  } else if (!password) {
    errors.password = "Enter your password.";
  }
  return errors;
}

/** A looping walker on a moving ground line, ringed by a pulsing cadence pulse. Motion is plain CSS so reduced-motion can switch it off. */
function PreviewWalker() {
  return (
    <svg className="preview-walker" viewBox="0 0 240 190" role="img" aria-label="Animated preview of a person out on a brisk walk">
      <circle className="preview-ring" cx="120" cy="92" r="64" />
      <circle className="preview-ring preview-ring--late" cx="120" cy="92" r="64" />
      <g className="preview-figure">
        <g className="preview-limb preview-limb--arm preview-limb--back">
          <path d="M120 68 L118 90 L123 108" />
        </g>
        <g className="preview-limb preview-limb--leg preview-limb--back">
          <path d="M120 106 L121 134 L117 160 L127 161" />
        </g>
        <path className="preview-torso" d="M120 62 L120 106" />
        <circle className="preview-head" cx="123" cy="45" r="12" />
        <g className="preview-limb preview-limb--leg preview-limb--front">
          <path d="M120 106 L121 134 L117 160 L127 161" />
        </g>
        <g className="preview-limb preview-limb--arm preview-limb--front">
          <path d="M120 68 L118 90 L123 108" />
        </g>
      </g>
      <line className="preview-ground" x1="16" y1="170" x2="224" y2="170" />
    </svg>
  );
}

export default function LandingAuthPage() {
  const { login, register } = useAuth();
  const idPrefix = useId();
  const [mode, setMode] = useState<Mode>("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const tabRefs = useRef<Record<Mode, HTMLButtonElement | null>>({ signin: null, signup: null });

  const signingUp = mode === "signup";
  const tabId = (value: Mode) => `${idPrefix}-tab-${value}`;
  const panelId = `${idPrefix}-panel`;

  function selectMode(next: Mode) {
    setMode(next);
    setErrors({});
    setFormError(null);
  }

  function onTabKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const index = MODES.findIndex((entry) => entry.mode === mode);
    const last = MODES.length - 1;
    let target: number | null = null;
    if (event.key === "ArrowRight") target = (index + 1) % MODES.length;
    else if (event.key === "ArrowLeft") target = (index + last) % MODES.length;
    else if (event.key === "Home") target = 0;
    else if (event.key === "End") target = last;
    if (target === null) return;

    event.preventDefault();
    const next = MODES[target]!.mode;
    selectMode(next);
    tabRefs.current[next]?.focus();
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    const found = validate(mode, email, password);
    setErrors(found);
    setFormError(null);
    if (found.email || found.password) {
      (found.email ? emailRef : passwordRef).current?.focus();
      return;
    }

    setSubmitting(true);
    try {
      if (signingUp) await register(email.trim(), password);
      else await login(email.trim(), password);
    } catch (error) {
      setFormError(friendlyMessage(error));
      setSubmitting(false);
    }
  }

  return (
    <main className="page-container">
      <div className="split landing">
        <section className="stack landing-hero" aria-labelledby={`${idPrefix}-promise`}>
          <p className="eyebrow landing-brand">
            <Footprints size={18} strokeWidth={2.4} aria-hidden="true" />
            WalkWise
          </p>
          <h1 id={`${idPrefix}-promise`}>Small daily moves, scientifically timed for your body</h1>
          <p className="lead">
            Tell us a little about you and get a gentle plan of short walks and mini-workouts, timed around your meals and sized for your body.
          </p>

          <GlassCard className="preview-badge" delay={0.1}>
            <PreviewWalker />
            <div className="preview-readout">
              <span className="preview-numeral">5.5</span>
              <span className="preview-caption">km/h · Brisk Walk</span>
              <span className="preview-sample">A sample of what your plan looks like</span>
            </div>
          </GlassCard>

          <ul className="promise-list">
            {PROMISES.map(({ Icon, title, text }) => (
              <li key={title} className="promise">
                <span className="promise-icon" aria-hidden="true">
                  <Icon size={20} strokeWidth={2.2} />
                </span>
                <span>
                  <strong>{title}</strong> <span className="text-muted">{text}</span>
                </span>
              </li>
            ))}
          </ul>
        </section>

        <GlassCard className="stack auth-card" delay={0.15}>
          <div className="stack-tight">
            <h2>{signingUp ? "Create your account" : "Welcome back"}</h2>
            <p className="text-muted">
              {signingUp ? "It takes about 30 seconds to get your first daily plan." : "Sign in to pick up where you left off."}
            </p>
          </div>

          <div className="auth-tabs" role="tablist" aria-label="Account options" onKeyDown={onTabKeyDown}>
            {MODES.map(({ mode: value, label }) => (
              <button
                key={value}
                ref={(node) => {
                  tabRefs.current[value] = node;
                }}
                id={tabId(value)}
                type="button"
                role="tab"
                className="auth-tab"
                aria-selected={mode === value}
                aria-controls={panelId}
                tabIndex={mode === value ? 0 : -1}
                onClick={() => selectMode(value)}
              >
                {label}
              </button>
            ))}
          </div>

          <div id={panelId} role="tabpanel" aria-labelledby={tabId(mode)}>
            <form className="stack" noValidate onSubmit={(event) => void onSubmit(event)}>
              <GlassField
                ref={emailRef}
                label="Email"
                name="email"
                type="email"
                autoComplete="email"
                inputMode="email"
                placeholder="you@example.com"
                value={email}
                error={errors.email}
                onChange={(event) => {
                  setEmail(event.target.value);
                  setErrors((current) => ({ ...current, email: undefined }));
                }}
              />
              <GlassField
                ref={passwordRef}
                label="Password"
                name="password"
                type="password"
                autoComplete={signingUp ? "new-password" : "current-password"}
                hint={signingUp ? "At least 8 characters." : undefined}
                value={password}
                error={errors.password}
                onChange={(event) => {
                  setPassword(event.target.value);
                  setErrors((current) => ({ ...current, password: undefined }));
                }}
              />

              {formError ? (
                <p className="form-alert" role="alert">
                  {formError}
                </p>
              ) : null}

              <GlassButton type="submit" disabled={submitting} aria-busy={submitting}>
                {submitting ? "One moment…" : signingUp ? "Create My Account" : "Sign In"}
              </GlassButton>
            </form>
          </div>

          <div className="stack-tight" style={{ paddingTop: "0.75rem", borderTop: "1px solid rgba(15, 23, 42, 0.08)" }}>
            <p className="text-muted">Just want to move and play? No account needed.</p>
            <Link to="/play" className="glass-btn glass-btn-secondary">
              <Gamepad2 size={18} strokeWidth={2.2} aria-hidden="true" />
              Try Play without signing in
            </Link>
          </div>
        </GlassCard>
      </div>
    </main>
  );
}
