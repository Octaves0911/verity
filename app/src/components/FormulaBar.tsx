'use client';

import { useEffect, useState, type KeyboardEvent } from 'react';
import { parseAddress, type Pos } from '@/lib/grid/geometry';

export interface FormulaBarProps {
  /** The address box text, e.g. "B4" or "A1:C3". */
  address: string;
  /** What the active cell holds (formula text or value as typed). */
  input: string;
  /** Text being typed into the active cell, from either the cell or this bar. */
  editingText: string | null;
  readOnly: boolean;
  error: string | null;
  onGoTo(pos: Pos): void;
  onStartEdit(text: string): void;
  onEditTextChange(text: string): void;
  onCommit(): void;
  onCancel(): void;
}

/** The address box and the formula bar above the grid. */
export function FormulaBar(props: FormulaBarProps) {
  const { address, input, editingText, readOnly, error } = props;
  const [goTo, setGoTo] = useState(address);
  useEffect(() => setGoTo(address), [address]);

  const onAddressKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    const pos = parseAddress(goTo);
    if (pos) props.onGoTo(pos);
    else setGoTo(address);
  };

  const onBarKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      props.onCommit();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      props.onCancel();
    }
  };

  return (
    <div
      className="flex flex-col gap-1 border-b px-3 py-2"
      style={{ borderColor: 'var(--line)', background: 'var(--paper)' }}
    >
      <div className="flex items-center gap-2">
        <label className="sr-only" htmlFor="address-box">
          Cell address
        </label>
        <input
          id="address-box"
          className="field font-figures w-24 text-center"
          value={goTo}
          onChange={(e) => setGoTo(e.target.value)}
          onKeyDown={onAddressKey}
          onFocus={(e) => e.target.select()}
          aria-describedby="address-help"
        />
        <span id="address-help" className="sr-only">
          Type a cell address such as B4 and press Enter to go there.
        </span>
        <span aria-hidden className="font-figures text-sm" style={{ color: 'var(--muted)' }}>
          fx
        </span>
        <label className="sr-only" htmlFor="formula-bar">
          Contents of {address}
        </label>
        <input
          id="formula-bar"
          data-testid="formula-bar"
          className="field font-figures flex-1"
          value={editingText ?? input}
          readOnly={readOnly}
          aria-invalid={error ? true : undefined}
          aria-errormessage={error ? 'formula-error' : undefined}
          onFocus={() => {
            if (!readOnly && editingText === null) props.onStartEdit(input);
          }}
          onChange={(e) => props.onEditTextChange(e.target.value)}
          onKeyDown={onBarKey}
        />
      </div>
      {error && (
        <p id="formula-error" role="alert" className="text-sm" style={{ color: 'var(--danger)' }}>
          {error}
        </p>
      )}
    </div>
  );
}
