import { useId, type InputHTMLAttributes, type Ref } from "react";

export interface GlassFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "id"> {
  label: string;
  /** Quiet guidance shown under the input until there is something to correct. */
  hint?: string;
  /** Friendly correction; marks the input invalid and is announced to assistive technology. */
  error?: string | null;
  ref?: Ref<HTMLInputElement>;
}

/** Label, frosted input, optional hint and inline error wired together for screen readers. */
export function GlassField({ label, hint, error, className, ref, ...inputProps }: GlassFieldProps) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const describedBy = [error ? errorId : null, hint ? hintId : null].filter(Boolean).join(" ") || undefined;

  return (
    <div className="glass-field">
      <label htmlFor={id}>{label}</label>
      <input
        {...inputProps}
        ref={ref}
        id={id}
        className={className ? `glass-input ${className}` : "glass-input"}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
      />
      {error ? (
        <p id={errorId} className="field-error" role="alert">
          {error}
        </p>
      ) : null}
      {hint ? (
        <p id={hintId} className="field-hint">
          {hint}
        </p>
      ) : null}
    </div>
  );
}
