'use client';

import { useEffect, useState } from 'react';

/** One stop on the tour: what to say, and which control (by its data-tour name) to outline. */
interface Step {
  target?: string;
  title: string;
  text: string;
}

const SAMPLE_STEPS: Step[] = [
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

const DEMO_STEPS: Step[] = [
  {
    target: 'scenario',
    title: 'Scenarios (branches)',
    text: 'Open this menu. lean-q1 is already merged into main. hiring-push is waiting and clashes with main. growth-plan is ready to merge. A dropped scenario, office-sublease, is under Recently deleted.',
  },
  {
    title: 'History',
    text: 'Version → History shows the graph: the merge version has two parents, a version was undone with a Revert, and three people made these versions over two weeks.',
  },
  {
    title: 'Proposals (pull requests)',
    text: 'Version → Proposals: #1 is merged, #2 has a conflict on Inputs!B7 with comments pinned to cells, #3 is ready to merge, and #4 was raised from a clone.',
  },
  {
    title: 'Guard rules',
    text: 'Tools → Guard rules: two rules fail since the “New office” version. One click finds the version that broke each. Merging growth-plan fixes both.',
  },
  {
    title: 'Find what broke it (bisect)',
    text: 'Version → Find what broke it: check that Plan!F16 is at least 12, starting from the first version. It halves the search and lands on the culprit in a few checks.',
  },
  {
    title: 'Who changed this? (blame)',
    text: 'Select Inputs!B5, then Version → Cell history (blame): every version that changed it, by whom, and why. The merged-in change is credited to the version that made it.',
  },
  {
    title: 'Compare',
    text: 'Version → Compare scenarios puts main beside growth-plan. Version → Compare (diff) shows what is different on screen. Press Ctrl or ⌘ + K to search any command.',
  },
  {
    title: 'A clone and its pull request',
    text: 'Use the browser back button: “my clone” is a clone of this workbook, four versions behind, with a pull request open here as #4. Open it to pull upstream changes.',
  },
];

export type TourKind = 'sample' | 'demo';

const TOURS: Record<TourKind, { key: string; steps: Step[] }> = {
  sample: { key: 'verity:tour-done', steps: SAMPLE_STEPS },
  demo: { key: 'verity:tour-done:demo', steps: DEMO_STEPS },
};

function tourDone(key: string): boolean {
  try {
    return localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

/**
 * A short first-run tour of the sample model, or of the full demo (where each feature is). It sits in the page (not a modal) so it never blocks
 * the sheet, outlines the control each step is about, and does not come back once finished.
 */
export function GuidedTour({ kind }: { kind: TourKind | null }) {
  const tour = kind ? TOURS[kind] : null;
  const [step, setStep] = useState<number | null>(null);

  useEffect(() => {
    if (tour && !tourDone(tour.key)) setStep(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind]);

  const steps = tour?.steps ?? [];
  const current = step === null ? null : (steps[step] ?? null);

  useEffect(() => {
    if (!current) return;
    const el = current.target ? document.querySelector(`[data-tour="${current.target}"]`) : null;
    el?.setAttribute('data-tour-active', 'true');
    return () => el?.removeAttribute('data-tour-active');
  }, [current]);

  if (step === null || !current) return null;

  const finish = () => {
    try {
      if (tour) localStorage.setItem(tour.key, '1');
    } catch {
      // Without storage the tour may show again next time.
    }
    setStep(null);
  };
  const last = step === steps.length - 1;

  return (
    <section
      aria-label="Guided tour"
      aria-live="polite"
      className="flex flex-wrap items-center gap-3 border-b px-3 py-2 text-sm"
      style={{ borderColor: 'var(--accent)', background: 'var(--accent-soft)' }}
      data-testid="tour"
    >
      <span className="font-figures text-xs" style={{ color: 'var(--muted)' }}>
        Tour {step + 1} of {steps.length}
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
