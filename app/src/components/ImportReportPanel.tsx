'use client';

import { useState } from 'react';
import type { ImportReportView } from '@/engine/api';

/** Shown after an import: what came through, and anything that could not come through exactly. */
export function ImportReportPanel({
  report,
  onDismiss,
}: {
  report: ImportReportView;
  onDismiss(): void;
}) {
  const [open, setOpen] = useState(false);
  const warnings = report.issues.filter((i) => i.severity === 'warning').length;
  const total = Object.values(report.issueCounts).reduce((a, b) => a + (b ?? 0), 0);
  const summary =
    total === 0
      ? `Imported ${report.sheetCount} sheet(s), ${report.cellCount.toLocaleString('en-US')} cells and ${report.formulaCount.toLocaleString('en-US')} formulas. Nothing was dropped or changed.`
      : `Imported ${report.sheetCount} sheet(s) and ${report.formulaCount.toLocaleString('en-US')} formulas, with ${total} note(s)${warnings ? `, ${warnings} needing a look` : ''}.`;

  return (
    <section
      aria-label="Import report"
      className="flex flex-col gap-2 border-b px-3 py-2 text-sm"
      style={{
        borderColor: 'var(--line)',
        background: total ? 'var(--accent-soft)' : 'var(--paper)',
      }}
      data-testid="import-report"
    >
      <div className="flex flex-wrap items-center gap-3">
        <span>{summary}</span>
        {total > 0 && (
          <button type="button" className="btn" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? 'Hide details' : 'Show details'}
          </button>
        )}
        <button type="button" className="btn ml-auto" onClick={onDismiss}>
          Dismiss
        </button>
      </div>
      {open && (
        <ul className="max-h-48 space-y-1 overflow-auto">
          {report.issues.map((issue, i) => (
            <li key={i}>
              <strong>{issue.severity === 'warning' ? 'Check: ' : 'Note: '}</strong>
              {issue.sheet && (
                <span className="font-figures">
                  {issue.sheet}
                  {issue.cell ? `!${issue.cell}` : ''}{' '}
                </span>
              )}
              {issue.message}
              {issue.detail && <span className="font-figures"> ({issue.detail})</span>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
