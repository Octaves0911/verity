'use client';

import { useEffect, useState } from 'react';
import { explain, type Explanation } from '@/ai/explain';
import type { CompareView } from '@/engine/api';
import { aiSettings, onAiSettings, type AiSettings } from '@/lib/settings';
import { plural } from '@/lib/describe';

/**
 * Keeps the AI preferences in step with the Settings dialog. Null until they are read, so nothing
 * is sent before a saved "hide values" choice is known.
 */
export function useAiSettings(): AiSettings | null {
  const [settings, setSettings] = useState<AiSettings | null>(null);
  useEffect(() => {
    setSettings(aiSettings());
    return onAiSettings(() => setSettings(aiSettings()));
  }, []);
  return settings;
}

/** Says where a text came from. AI text is always labelled (ai-guardrails). */
export function SourceBadge({ explanation }: { explanation: Explanation }) {
  const ai = explanation.source === 'ai';
  return (
    <span
      className="inline-flex items-center gap-1 rounded-full border px-2 text-xs font-medium"
      style={{
        borderColor: ai ? 'var(--accent)' : 'var(--line-strong)',
        color: ai ? 'var(--accent)' : 'var(--muted)',
      }}
      data-testid="narration-source"
    >
      <span aria-hidden="true">{ai ? '✦' : '≡'}</span>
      {ai ? 'AI-generated' : 'Automatic summary'}
    </span>
  );
}

/** Notes under a text: numbers taken out, or why AI was not used. */
export function ExplanationNotes({ explanation }: { explanation: Explanation }) {
  return (
    <>
      {explanation.removed.length > 0 && (
        <p className="text-xs" style={{ color: 'var(--muted)' }} data-testid="narration-removed">
          Removed {plural(explanation.removed.length, 'number')} the AI wrote that the change does
          not contain.
        </p>
      )}
      {explanation.note && (
        <p className="text-xs" style={{ color: 'var(--muted)' }}>
          {explanation.note}
        </p>
      )}
    </>
  );
}

/** How long the view must stay the same before a summary is asked for. */
const NARRATION_DELAY_MS = 400;

/** A plain-English summary of a comparison: AI when it is set up and allowed, templated otherwise. */
export function Narration({ view, title = 'Summary' }: { view: CompareView; title?: string }) {
  const settings = useAiSettings();
  const [result, setResult] = useState<Explanation | null>(null);

  useEffect(() => {
    if (!settings) return;
    let cancelled = false;
    setResult(null);
    // Edits arrive one after another; only ask once they pause.
    const timer = setTimeout(() => {
      void explain(view, 'narrate', settings).then((r) => !cancelled && setResult(r));
    }, NARRATION_DELAY_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [view, settings]);

  return (
    <section
      aria-label={title}
      aria-busy={result === null}
      className="space-y-1 rounded border p-3 text-sm"
      style={{ borderColor: 'var(--line)', background: 'var(--paper)' }}
      data-testid="narration"
    >
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-medium">{title}</h3>
        {result && <SourceBadge explanation={result} />}
      </div>
      {result === null ? (
        <p style={{ color: 'var(--muted)' }}>Writing a summary…</p>
      ) : (
        <>
          <p data-testid="narration-text">{result.text}</p>
          <ExplanationNotes explanation={result} />
        </>
      )}
    </section>
  );
}
