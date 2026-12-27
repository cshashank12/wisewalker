import { motion } from "framer-motion";
import { Activity, Armchair, ArrowLeft, ArrowRight, CalendarCheck, Footprints, HeartPulse, TrendingDown, Utensils, type LucideIcon } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";

import { apiClient } from "../api/client";
import { friendlyMessage } from "../api/errors";
import type { LifestyleLevel, PrimaryGoal, Profile, ProfileInput, Sex } from "../api/types";
import { GlassField } from "../components/GlassField";
import { GlassButton, GlassCard } from "../components/GlassPrimitives";
import { useAuth } from "../context/AuthContext";

type Step = 1 | 2;

interface FormState {
  displayName: string;
  age: string;
  sex: Sex | "";
  height: string;
  weight: string;
  target: string;
  goal: PrimaryGoal | "";
  lifestyle: LifestyleLevel;
  breakfast: string;
  lunch: string;
  dinner: string;
}

type FieldKey = keyof FormState;
type Errors = Partial<Record<FieldKey, string>>;

const DEFAULT_MEALS = { breakfast: "08:30", lunch: "13:30", dinner: "20:00" } as const;

const EMPTY_FORM: FormState = {
  displayName: "",
  age: "",
  sex: "",
  height: "",
  weight: "",
  target: "",
  goal: "",
  lifestyle: "lightly_active",
  ...DEFAULT_MEALS,
};

const STEP_ONE_FIELDS: FieldKey[] = ["displayName", "age", "sex", "height", "weight", "target"];
const STEP_TWO_FIELDS: FieldKey[] = ["goal"];

const SEX_OPTIONS: { value: Sex; label: string }[] = [
  { value: "male", label: "Male" },
  { value: "female", label: "Female" },
  { value: "other", label: "Other" },
];

const GOAL_OPTIONS: { value: PrimaryGoal; title: string; text: string; Icon: LucideIcon }[] = [
  { value: "weight_loss", title: "Steady Weight Loss", text: "Gentle, sustainable moves that add up to a healthier weight.", Icon: TrendingDown },
  { value: "post_meal_balance", title: "Balance After Meals", text: "Short walks right after eating to feel lighter and steadier.", Icon: Utensils },
  { value: "daily_habit", title: "Build a Daily Habit", text: "Tiny, repeatable moves that make staying active feel easy.", Icon: CalendarCheck },
  { value: "cardio_stamina", title: "Boost Stamina", text: "Gradually build the energy to walk faster and for longer.", Icon: HeartPulse },
];

const LIFESTYLE_OPTIONS: { value: LifestyleLevel; title: string; text: string; Icon: LucideIcon }[] = [
  { value: "sedentary", title: "Mostly Seated", text: "A desk job or long stretches of sitting.", Icon: Armchair },
  { value: "lightly_active", title: "Lightly Active", text: "Some walking and moving through the day.", Icon: Footprints },
  { value: "moderately_active", title: "Moderately Active", text: "On your feet or exercising most days.", Icon: Activity },
];

function inRange(value: string, min: number, max: number): boolean {
  if (value.trim() === "") return false;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= min && parsed <= max;
}

function validateStepOne(form: FormState): Errors {
  const errors: Errors = {};
  const name = form.displayName.trim();
  if (!name) errors.displayName = "Tell us what to call you.";
  else if (name.length > 80) errors.displayName = "Please keep your name to 80 characters or fewer.";
  if (!inRange(form.age, 13, 110) || !Number.isInteger(Number(form.age))) {
    errors.age = "Please enter a whole-number age between 13 and 110.";
  }
  if (!form.sex) errors.sex = "Choose the option that fits you best.";
  if (!inRange(form.height, 90, 250)) errors.height = "Height should be between 90 and 250 cm.";
  if (!inRange(form.weight, 25, 300)) errors.weight = "Current weight should be between 25 and 300 kg.";
  if (!inRange(form.target, 25, 300)) errors.target = "Target weight should be between 25 and 300 kg.";
  return errors;
}

function validateStepTwo(form: FormState): Errors {
  return form.goal ? {} : { goal: "Pick the goal that matters most to you." };
}

/** `PUT /profile` replaces the whole profile, so every field is always sent. */
function toPayload(form: FormState): ProfileInput {
  return {
    display_name: form.displayName.trim(),
    age: Number(form.age),
    sex: form.sex as Sex,
    height_cm: Number(form.height),
    starting_weight_kg: Number(form.weight),
    target_weight_kg: Number(form.target),
    primary_goal: form.goal as PrimaryGoal,
    lifestyle_level: form.lifestyle,
    breakfast_time: form.breakfast || DEFAULT_MEALS.breakfast,
    lunch_time: form.lunch || DEFAULT_MEALS.lunch,
    dinner_time: form.dinner || DEFAULT_MEALS.dinner,
    unit_system: "metric",
  };
}

function fromProfile(profile: Profile): FormState {
  return {
    displayName: profile.display_name,
    age: String(profile.age),
    sex: profile.sex,
    height: String(profile.height_cm),
    weight: String(profile.starting_weight_kg),
    target: String(profile.target_weight_kg),
    goal: profile.primary_goal,
    lifestyle: profile.lifestyle_level,
    breakfast: profile.breakfast_time,
    lunch: profile.lunch_time,
    dinner: profile.dinner_time,
  };
}

function focusField(form: HTMLFormElement, key: FieldKey) {
  const target = form.elements.namedItem(key);
  const element = target instanceof RadioNodeList ? target[0] : target;
  if (element instanceof HTMLElement) element.focus();
}

interface ChoiceCardsProps<T extends string> {
  name: string;
  legend: string;
  options: { value: T; title: string; text: string; Icon: LucideIcon }[];
  value: T | "";
  error?: string;
  /** Three across suits a short list; two across keeps longer cards readable. */
  columns?: 2 | 3;
  onChange: (value: T) => void;
}

function ChoiceCards<T extends string>({ name, legend, options, value, error, columns = 2, onChange }: ChoiceCardsProps<T>) {
  const errorId = `${name}-error`;
  return (
    <fieldset className="glass-fieldset" aria-describedby={error ? errorId : undefined}>
      <legend>{legend}</legend>
      <div className={columns === 3 ? "choice-grid choice-grid--three" : "choice-grid"}>
        {options.map(({ value: option, title, text, Icon }) => (
          <label key={option} className="choice-card">
            <input
              className="choice-input"
              type="radio"
              name={name}
              value={option}
              checked={value === option}
              aria-labelledby={`${name}-${option}-title`}
              aria-describedby={`${name}-${option}-text`}
              onChange={() => onChange(option)}
            />
            <span className="choice-body">
              <span className="choice-icon" aria-hidden="true">
                <Icon size={22} strokeWidth={2.2} />
              </span>
              <span id={`${name}-${option}-title`} className="choice-title">
                {title}
              </span>
              <span id={`${name}-${option}-text`} className="choice-text">
                {text}
              </span>
            </span>
          </label>
        ))}
      </div>
      {error ? (
        <p id={errorId} className="field-error" role="alert">
          {error}
        </p>
      ) : null}
    </fieldset>
  );
}

export default function OnboardingPage() {
  const { user, refreshMe } = useAuth();
  const navigate = useNavigate();
  // Fixed on arrival: finishing first-time setup flips has_profile, which must not turn this visit into an edit.
  const [editing] = useState(() => Boolean(user?.has_profile));
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [step, setStep] = useState<Step>(1);
  const [errors, setErrors] = useState<Errors>({});
  const [loadState, setLoadState] = useState<"loading" | "ready" | "failed">(editing ? "loading" : "ready");
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const shownStep = useRef<Step>(step);

  useEffect(() => {
    if (!editing) return;
    let cancelled = false;
    void (async () => {
      // Yield once so a discarded double-mount (StrictMode) never sends a duplicate request.
      await Promise.resolve();
      if (cancelled) return;
      try {
        const profile = await apiClient.getProfile();
        if (cancelled) return;
        setForm(fromProfile(profile));
        setLoadState("ready");
      } catch {
        if (!cancelled) setLoadState("failed");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [editing]);

  useEffect(() => {
    if (shownStep.current === step) return;
    shownStep.current = step;
    headingRef.current?.focus();
  }, [step]);

  function update<K extends FieldKey>(key: K, value: FormState[K]) {
    setForm((current) => ({ ...current, [key]: value }));
    setErrors((current) => {
      if (!current[key]) return current;
      const next = { ...current };
      delete next[key];
      return next;
    });
  }

  function onContinue(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const found = validateStepOne(form);
    setErrors(found);
    const firstInvalid = STEP_ONE_FIELDS.find((key) => found[key]);
    if (firstInvalid) {
      focusField(event.currentTarget, firstInvalid);
      return;
    }
    setStep(2);
  }

  async function onSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const found = validateStepTwo(form);
    setErrors(found);
    const firstInvalid = STEP_TWO_FIELDS.find((key) => found[key]);
    if (firstInvalid) {
      focusField(event.currentTarget, firstInvalid);
      return;
    }

    setSaving(true);
    setSaveError(null);
    try {
      await apiClient.putProfile(toPayload(form));
    } catch (error) {
      setSaveError(friendlyMessage(error));
      setSaving(false);
      return;
    }
    try {
      await refreshMe();
    } catch {
      setSaveError("Your details were saved, but we couldn't finish loading your plan. Please try once more.");
      setSaving(false);
      return;
    }
    navigate("/today", { replace: true });
  }

  function goBack() {
    setErrors({});
    setSaveError(null);
    setStep(1);
  }

  const heading = editing ? "Update your details" : "Let's build your daily plan";
  const lead = editing
    ? "Change anything below and your plan will adjust to match."
    : "Answer a few quick questions and we'll shape a plan around your body and your day.";

  return (
    <main className="page-container">
      <div className="wizard stack">
        <header className="stack-tight wizard-intro">
          <p className="eyebrow">{editing ? "Your profile" : "30-second setup"}</p>
          <h1>{heading}</h1>
          <p className="lead">{lead}</p>
        </header>

        <GlassCard className="stack wizard-card" aria-busy={loadState === "loading"}>
          <div
            className="wizard-progress"
            role="progressbar"
            aria-label="Setup progress"
            aria-valuemin={1}
            aria-valuemax={2}
            aria-valuenow={step}
            aria-valuetext={`Step ${step} of 2`}
          >
            <span className="wizard-progress-fill" style={{ width: `${step * 50}%` }} />
          </div>

          {loadState === "loading" ? (
            <p className="text-muted" role="status">
              Loading your saved details…
            </p>
          ) : (
            <motion.div
              key={step}
              className="stack"
              initial={{ opacity: 0, x: step === 1 ? -24 : 24 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ type: "spring", stiffness: 150, damping: 17 }}
            >
              {loadState === "failed" ? (
                <p className="form-alert" role="alert">
                  We couldn't load your saved details, so please enter them again. Nothing has changed yet.
                </p>
              ) : null}

              <div className="stack-tight">
                <p className="eyebrow">{`Step ${step} of 2`}</p>
                <h2 ref={headingRef} tabIndex={-1} className="wizard-step-title">
                  {step === 1 ? "A little about you" : "What would you like from your moves?"}
                </h2>
              </div>

              {step === 1 ? (
                <form className="stack" noValidate onSubmit={onContinue}>
                  <div className="form-grid">
                    <div className="form-grid-wide">
                      <GlassField
                        label="Name"
                        name="displayName"
                        autoComplete="given-name"
                        placeholder="What should we call you?"
                        value={form.displayName}
                        error={errors.displayName}
                        onChange={(event) => update("displayName", event.target.value)}
                      />
                    </div>
                    <GlassField
                      label="Age"
                      name="age"
                      type="number"
                      inputMode="numeric"
                      min={13}
                      max={110}
                      step={1}
                      placeholder="36"
                      value={form.age}
                      error={errors.age}
                      onChange={(event) => update("age", event.target.value)}
                    />
                    <fieldset className="glass-fieldset" aria-describedby={errors.sex ? "sex-error" : undefined}>
                      <legend>Sex</legend>
                      <div className="segmented">
                        {SEX_OPTIONS.map(({ value, label }) => (
                          <label key={value} className="segment">
                            <input
                              className="choice-input"
                              type="radio"
                              name="sex"
                              value={value}
                              checked={form.sex === value}
                              onChange={() => update("sex", value)}
                            />
                            <span className="segment-body">{label}</span>
                          </label>
                        ))}
                      </div>
                      {errors.sex ? (
                        <p id="sex-error" className="field-error" role="alert">
                          {errors.sex}
                        </p>
                      ) : null}
                    </fieldset>
                    <GlassField
                      label="Height (cm)"
                      name="height"
                      type="number"
                      inputMode="decimal"
                      min={90}
                      max={250}
                      step="any"
                      placeholder="172"
                      value={form.height}
                      error={errors.height}
                      onChange={(event) => update("height", event.target.value)}
                    />
                    <GlassField
                      label="Current Weight (kg)"
                      name="weight"
                      type="number"
                      inputMode="decimal"
                      min={25}
                      max={300}
                      step="any"
                      placeholder="78"
                      value={form.weight}
                      error={errors.weight}
                      onChange={(event) => update("weight", event.target.value)}
                    />
                    <GlassField
                      label="Target Weight (kg)"
                      name="target"
                      type="number"
                      inputMode="decimal"
                      min={25}
                      max={300}
                      step="any"
                      placeholder="72"
                      hint="Where you'd like to be. You can change this any time."
                      value={form.target}
                      error={errors.target}
                      onChange={(event) => update("target", event.target.value)}
                    />
                  </div>

                  <div className="wizard-actions">
                    <GlassButton type="submit">
                      Continue
                      <ArrowRight size={20} strokeWidth={2.4} aria-hidden="true" />
                    </GlassButton>
                  </div>
                </form>
              ) : (
                <form className="stack" noValidate onSubmit={(event) => void onSave(event)}>
                  <ChoiceCards
                    name="goal"
                    legend="Your main goal"
                    options={GOAL_OPTIONS}
                    value={form.goal}
                    error={errors.goal}
                    onChange={(value) => update("goal", value)}
                  />
                  <ChoiceCards
                    name="lifestyle"
                    legend="A typical day for you"
                    options={LIFESTYLE_OPTIONS}
                    columns={3}
                    value={form.lifestyle}
                    onChange={(value) => update("lifestyle", value)}
                  />

                  <fieldset className="glass-fieldset">
                    <legend>Meal times (optional)</legend>
                    <p className="field-hint">We time your after-meal moves around these. Adjust them to match your routine.</p>
                    <div className="meal-grid">
                      <GlassField label="Breakfast" name="breakfast" type="time" value={form.breakfast} onChange={(event) => update("breakfast", event.target.value)} />
                      <GlassField label="Lunch" name="lunch" type="time" value={form.lunch} onChange={(event) => update("lunch", event.target.value)} />
                      <GlassField label="Dinner" name="dinner" type="time" value={form.dinner} onChange={(event) => update("dinner", event.target.value)} />
                    </div>
                  </fieldset>

                  {saveError ? (
                    <p className="form-alert" role="alert">
                      {saveError}
                    </p>
                  ) : null}

                  <div className="wizard-actions wizard-actions--split">
                    <GlassButton variant="secondary" onClick={goBack} disabled={saving}>
                      <ArrowLeft size={20} strokeWidth={2.4} aria-hidden="true" />
                      Back
                    </GlassButton>
                    <GlassButton type="submit" disabled={saving} aria-busy={saving}>
                      {saving ? "Saving…" : editing ? "Save Changes" : "Build My Daily Plan"}
                    </GlassButton>
                  </div>
                </form>
              )}
            </motion.div>
          )}
        </GlassCard>
      </div>
    </main>
  );
}
