'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { aiAvailable, resetExplainCache } from '@/ai/explain';
import { aiSettings, setAiSettings, type AiSettings } from '@/lib/settings';

/** AI on or off, and whether cell values are hidden from it (PRD §9, privacy controls). */
export function AiSettingsDialog({ open, onClose }: { open: boolean; onClose(): void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [settings, setSettings] = useState<AiSettings>({ enabled: true, redact: false });
  const [available, setAvailable] = useState<boolean | null>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      setSettings(aiSettings());
      dialog.showModal();
      void aiAvailable().then(setAvailable);
    }
    if (!open && dialog.open) dialog.close();
  }, [open]);

  const update = (next: AiSettings) => {
    setSettings(next);
    setAiSettings(next);
    resetExplainCache();
  };

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      className="m-auto max-w-md rounded-lg border p-0 backdrop:bg-black/40"
      style={{
        background: 'var(--surface)',
        color: 'var(--ink)',
        borderColor: 'var(--line-strong)',
      }}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <div className="space-y-4 p-5 text-sm">
        <h2 id={titleId} className="text-lg font-semibold">
          AI settings
        </h2>
        <p style={{ color: 'var(--muted)' }}>
          AI only explains and drafts text; it never saves, merges or undoes anything. It is sent
          the computed change and the cells it cites, nothing else. Text it writes is labelled
          “AI-generated”, and any number the change does not contain is removed.
        </p>
        <p data-testid="ai-status">
          {available === null
            ? 'Checking whether AI is set up…'
            : available
              ? 'AI is set up on this server.'
              : 'AI is not set up on this server, so automatic summaries are used.'}
        </p>
        <label className="flex items-start gap-2">
          <input
            type="checkbox"
            className="mt-1"
            checked={settings.enabled}
            onChange={(e) => update({ ...settings, enabled: e.target.checked })}
          />
          <span>
            <span className="font-medium">Use AI for summaries and message drafts</span>
            <br />
            <span style={{ color: 'var(--muted)' }}>Off: fixed-wording summaries only.</span>
          </span>
        </label>
        <label className="flex items-start gap-2">
          <input
            type="checkbox"
            className="mt-1"
            checked={settings.redact}
            disabled={!settings.enabled}
            onChange={(e) => update({ ...settings, redact: e.target.checked })}
          />
          <span>
            <span className="font-medium">Hide cell values from AI</span>
            <br />
            <span style={{ color: 'var(--muted)' }}>
              Values are replaced with placeholders before they leave this device and put back in
              the reply. Labels, sheet names and cell addresses are still sent.
            </span>
          </span>
        </label>
        <div className="flex justify-end">
          <button type="button" className="btn btn-primary" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </dialog>
  );
}
