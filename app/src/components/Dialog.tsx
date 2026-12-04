'use client';

import { useEffect, useId, useRef, type ReactNode } from 'react';
import { Tombstone } from './Halloween';

export interface DialogProps {
  open: boolean;
  title: string;
  children: ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  danger?: boolean;
  busy?: boolean;
  /** A third choice, shown between Cancel and the main action. */
  secondary?: { label: string; onClick(): void; danger?: boolean };
  onConfirm(): void;
  onCancel(): void;
}

/** A modal built on the native <dialog>, which traps focus and closes on Escape. */
export function Dialog({
  open,
  title,
  children,
  confirmLabel,
  cancelLabel = 'Cancel',
  danger,
  busy,
  secondary,
  onConfirm,
  onCancel,
}: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  // Several dialogs can be on a page at once; each title needs its own id.
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      className={`m-auto max-w-md rounded-lg border p-0 backdrop:bg-black/40${danger ? ' dialog-danger' : ''}`}
      style={{
        background: 'var(--surface)',
        color: 'var(--ink)',
        borderColor: 'var(--line-strong)',
      }}
      onCancel={(e) => {
        e.preventDefault();
        onCancel();
      }}
    >
      <form
        method="dialog"
        className="space-y-4 p-5"
        onSubmit={(e) => {
          e.preventDefault();
          onConfirm();
        }}
      >
        <h2 id={titleId} className="flex items-center gap-2 text-lg font-semibold">
          {danger && (
            <span className="dialog-tomb" aria-hidden="true">
              <Tombstone />
            </span>
          )}
          {title}
        </h2>
        <div className="text-sm" style={{ color: 'var(--muted)' }}>
          {children}
        </div>
        <div className="flex justify-end gap-2">
          <button type="button" className="btn" onClick={onCancel}>
            {cancelLabel}
          </button>
          {secondary && (
            <button
              type="button"
              className={`btn${secondary.danger ? ' btn-danger' : ''}`}
              disabled={busy}
              onClick={secondary.onClick}
            >
              {secondary.label}
            </button>
          )}
          <button
            type="submit"
            className={`btn ${danger ? 'btn-danger' : 'btn-primary'}`}
            disabled={busy}
            autoFocus
          >
            {confirmLabel}
          </button>
        </div>
      </form>
    </dialog>
  );
}
