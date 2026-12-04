'use client';

import { useEffect, useState } from 'react';

/** One stop on the tour: what to say, and which control (by its data-tour name) to outline. */
interface Step {
  target: string;
  title: string;
  text: string;
}

const STEPS: Step[] = [
  {
    target: 'sheets',
    title: 'A real spreadsheet',
    text: 'Open the Inputs sheet and change Engineers (B6), say from 4 to 7. The Plan sheet recalculates: watch Runway (months).',
  },
  {
    target: 'scenario',
    title: 'Scenario (branch)',
    text: 'Try an idea in its own scenario, so main stays as it was. Scenarios can be compared and merged back later.',
  },
  {
    target: 'compare',
    title: 'Compare (diff)',
    text: 'Open Version, then Compare (diff): see exactly which cells you edited, which results moved because of them, and anything worth checking, like cash turning negative. Press Ctrl or ⌘ + K to search every command.',
  },
  {
    target: 'save',
    title: 'Save version (commit)',
    text: 'Freeze your changes as a version with a message. History lists every version; any of them can be opened or undone.',
  },
];

const DONE_KEY = 'verity:tour-done';

function tourDone(): boolean {
  try {
    return localStorage.getItem(DONE_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * A short first-run tour of the sample model. It sits in the page (not a modal) so it never blocks
 * the sheet, outlines the control each step is about, and does not come back once finished.
 */
export function GuidedTour({ enabled }: { enabled: boolean }) {
  const [step, setStep] = useState<number | null>(null);

  useEffect(() => {
    if (enabled && !tourDone()) setStep(0);
  }, [enabled]);

  const current = step === null ? null : STEPS[step]!;

  useEffect(() => {
    if (!current) return;
    const el = document.querySelector(`[data-tour="${current.target}"]`);
    el?.setAttribute('data-tour-active', 'true');
    return () => el?.removeAttribute('data-tour-active');
  }, [current]);

  if (step === null || !current) return null;

  const finish = () => {
    try {
      localStorage.setItem(DONE_KEY, '1');
    } catch {
      // Without storage the tour may show again next time.
    }
    setStep(null);
  };
  const last = step === STEPS.length - 1;

  return (
    <section
      aria-label="Guided tour"
      aria-live="polite"
      className="flex flex-wrap items-center gap-3 border-b px-3 py-2 text-sm"
      style={{ borderColor: 'var(--accent)', background: 'var(--accent-soft)' }}
      data-testid="tour"
    >
      <span className="font-figures text-xs" style={{ color: 'var(--muted)' }}>
        Tour {step + 1} of {STEPS.length}
      </span>
      <p className="min-w-0 flex-1">
        <strong>{current.title}.</strong> {current.text}
      </p>
      <div className="flex gap-2">
        {step > 0 && (
          <button type="button" className="btn" onClick={() => setStep(step - 1)}>
            Back
          </button>
        )}
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => (last ? finish() : setStep(step + 1))}
        >
          {last ? 'Finish the tour' : 'Next tip'}
        </button>
        {!last && (
          <button type="button" className="btn" onClick={finish}>
            Skip the tour
          </button>
        )}
      </div>
    </section>
  );
}
