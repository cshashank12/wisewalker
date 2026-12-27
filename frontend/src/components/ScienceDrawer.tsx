import { X } from "lucide-react";
import { useEffect, useId, useRef, type CSSProperties, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";

import type { ScienceBreakdown } from "../api/types";

const FOCUSABLE = 'button:not(:disabled), [href], input:not(:disabled), [tabindex]:not([tabindex="-1"])';
const SCALE_HEADROOM = 1.1;

export interface ScienceDrawerProps {
  open: boolean;
  onClose: () => void;
  science: ScienceBreakdown;
}

/** Everything technical lives here and nowhere else, so nothing is even in the page until it is opened. */
export function ScienceDrawer({ open, onClose, science }: ScienceDrawerProps) {
  if (!open) return null;
  return createPortal(<DrawerPanel onClose={onClose} science={science} />, document.body);
}

function formatNumber(value: number): string {
  return String(Number(value.toFixed(1)));
}

function percentOf(value: number, scale: number): number {
  if (scale <= 0) return 0;
  return Math.max(0, Math.min(100, (value / scale) * 100));
}

interface DrawerPanelProps {
  onClose: () => void;
  science: ScienceBreakdown;
}

function DrawerPanel({ onClose, science }: DrawerPanelProps) {
  const titleId = useId();
  const meterTitleId = useId();
  const tableTitleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    dialogRef.current?.focus();

    function closeOnEscape(event: globalThis.KeyboardEvent) {
      if (event.key === "Escape") onCloseRef.current();
    }
    document.addEventListener("keydown", closeOnEscape);

    return () => {
      document.removeEventListener("keydown", closeOnEscape);
      document.body.style.overflow = previousOverflow;
      previouslyFocused?.focus();
    };
  }, []);

  function keepFocusInside(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "Tab") return;
    const focusable = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []);
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (!first || !last) return;
    const active = document.activeElement;
    if (event.shiftKey && (active === first || active === dialogRef.current)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  }

  const { weekly_met_minutes: weekly, who_target_met_minutes: target, who_optimal_min: zoneLow, who_optimal_max: zoneHigh } = science;
  const scale = Math.max(zoneHigh * SCALE_HEADROOM, weekly * 1.05, target * 1.05);
  const remaining = Math.max(0, target - weekly);
  const zoneStyle = { left: `${percentOf(zoneLow, scale)}%`, width: `${percentOf(zoneHigh - zoneLow, scale)}%` } satisfies CSSProperties;

  return (
    <div className="science-overlay">
      <div className="science-backdrop" aria-hidden="true" onClick={() => onClose()} />
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} className="science-drawer glass-panel" onKeyDown={keepFocusInside}>
        <header className="science-head">
          <div className="stack-tight">
            <p className="eyebrow">Behind your numbers</p>
            <h2 id={titleId}>How we calculate this</h2>
          </div>
          <button type="button" className="science-close" aria-label="Close" onClick={() => onClose()}>
            <X size={20} aria-hidden="true" />
          </button>
        </header>

        <p className="text-muted">Your weekly ring and habit bars come from the moves you logged in the last 7 days. Here are the exact numbers.</p>

        <section className="stack-tight" aria-labelledby={meterTitleId}>
          <h3 id={meterTitleId}>Your weekly effort</h3>
          <p className="text-muted">
            {`The WHO suggests ${zoneLow}–${zoneHigh} MET-min of activity a week for good health. We set your own target inside that range from how often you have moved lately.`}
          </p>

          <dl className="science-stats">
            <div className="science-stat">
              <dt>This week</dt>
              <dd>{`${formatNumber(weekly)} MET-min`}</dd>
            </div>
            <div className="science-stat">
              <dt>Your target</dt>
              <dd>{`${formatNumber(target)} MET-min`}</dd>
            </div>
          </dl>

          <div className="science-meter">
            <div
              className="science-track"
              role="progressbar"
              aria-label="Your MET-min this week"
              aria-valuemin={0}
              aria-valuemax={Math.round(scale)}
              aria-valuenow={weekly}
              aria-valuetext={`${formatNumber(weekly)} MET-min this week, against a target of ${formatNumber(target)} and a recommended zone of ${zoneLow} to ${zoneHigh}`}
            >
              <span className="science-zone" style={zoneStyle} />
              <span className="science-fill" style={{ width: `${percentOf(weekly, scale)}%` }} />
              <span className="science-target" style={{ left: `${percentOf(target, scale)}%` }} />
            </div>
            <div className="science-ticks" aria-hidden="true">
              <span style={{ left: "0%" }}>0</span>
              <span style={{ left: `${percentOf(zoneLow, scale)}%` }}>{zoneLow}</span>
              <span style={{ left: `${percentOf(zoneHigh, scale)}%` }}>{zoneHigh}</span>
            </div>
            <ul className="science-legend">
              <li>
                <span className="science-swatch science-swatch--fill" aria-hidden="true" />
                Your week
              </li>
              <li>
                <span className="science-swatch science-swatch--zone" aria-hidden="true" />
                WHO zone
              </li>
              <li>
                <span className="science-swatch science-swatch--target" aria-hidden="true" />
                Your target
              </li>
            </ul>
          </div>

          <p className="science-verdict">
            {remaining > 0 ? `${formatNumber(remaining)} MET-min to go to reach your target this week.` : "You have reached your target for this week. Great work!"}
          </p>
        </section>

        <section className="stack-tight" aria-labelledby={tableTitleId}>
          <h3 id={tableTitleId}>How your five habits map to the science</h3>
          <div className="science-table-wrap">
            <table className="science-table" aria-labelledby={tableTitleId}>
              <thead>
                <tr>
                  <th scope="col">What you see</th>
                  <th scope="col">PITSS</th>
                  <th scope="col">FITT-VP</th>
                  <th scope="col">Score</th>
                  <th scope="col">Status</th>
                </tr>
              </thead>
              <tbody>
                {science.pillars.map((pillar) => (
                  <tr key={pillar.key}>
                    <th scope="row">{pillar.plain_label}</th>
                    <td>{pillar.pitss_label}</td>
                    <td>{pillar.fitt_label}</td>
                    <td>{`${pillar.score}/100`}</td>
                    <td>{pillar.status_tag}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <dl className="science-glossary">
          <div>
            <dt>PITSS</dt>
            <dd>Purpose, Intensity, Timing, Speed and Sustainability: the five habits we score you on.</dd>
          </div>
          <div>
            <dt>FITT-VP</dt>
            <dd>Frequency, Intensity, Time, Type, Volume and Progression: the classic checklist for planning exercise.</dd>
          </div>
          <div>
            <dt>MET-min</dt>
            <dd>How hard a move is (its MET value) multiplied by the minutes you do it.</dd>
          </div>
        </dl>
      </div>
    </div>
  );
}

export default ScienceDrawer;
