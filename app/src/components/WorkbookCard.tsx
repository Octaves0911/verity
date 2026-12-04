'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { WorkbookSummary } from '@/engine/api';
import { plural, relativeTime } from '@/lib/describe';

/** The Verity sheet icon: a small grid with a branch, in the accent colour. */
export function SheetIcon({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <rect x="2" y="2" width="20" height="20" rx="4" fill="var(--brand)" />
      <path d="M6 8h12M6 12h12M6 16h12M10 6v12" stroke="#fff" strokeWidth="1.4" opacity="0.9" />
      <circle cx="16" cy="16" r="2.2" fill="#fff" />
    </svg>
  );
}

/** A miniature of the first sheet: the first rows and columns as they look in the grid. */
function Thumbnail({ workbook }: { workbook: WorkbookSummary }) {
  const rows = workbook.preview?.rows ?? [];
  const empty = rows.every((r) => r.every((c) => c === ''));
  return (
    <div className="wb-thumb" aria-hidden="true">
      {rows.length === 0 || empty ? (
        <div className="wb-thumb-empty">
          <SheetIcon size={36} />
          <span>{rows.length === 0 ? 'No preview yet' : 'Empty sheet'}</span>
        </div>
      ) : (
        <table>
          <colgroup>
            {/* Labels usually sit in the first column: give it room. */}
            <col style={{ width: '36%' }} />
            <col style={{ width: '24%' }} />
          </colgroup>
          <tbody>
            {rows.map((row, r) => (
              <tr key={r}>
                {row.map((text, c) => (
                  <td
                    key={c}
                    data-num={/^[-+(]?[$£€]?[\d.,]+%?\)?$/.test(text) ? 'true' : undefined}
                  >
                    {text}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

export interface WorkbookCardProps {
  workbook: WorkbookSummary;
  onRename(workbook: WorkbookSummary): void;
  onDelete(workbook: WorkbookSummary): void;
  onClone(workbook: WorkbookSummary): void;
}

/** A workbook on the home screen, in the style of a Google Sheets file card. */
export function WorkbookCard({ workbook, onRename, onDelete, onClone }: WorkbookCardProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menu = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const preview = workbook.preview;

  // Focus the first item when the menu opens; close it on a click elsewhere.
  useEffect(() => {
    if (!menuOpen) return;
    menu.current
      ?.querySelector<HTMLButtonElement>('[role="menuitem"]')
      ?.focus({ preventScroll: true });
    const close = (e: MouseEvent) => {
      if (!menu.current?.contains(e.target as Node) && e.target !== trigger.current)
        setMenuOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [menuOpen]);

  const onMenuKey = (e: KeyboardEvent) => {
    const items = [
      ...(menu.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []),
    ];
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'Escape') {
      e.preventDefault();
      setMenuOpen(false);
      trigger.current?.focus({ preventScroll: true });
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const next = (at + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
      items[next]?.focus({ preventScroll: true });
    } else if (e.key === 'Tab') {
      setMenuOpen(false);
    }
  };

  const choose = (action: (w: WorkbookSummary) => void) => {
    setMenuOpen(false);
    action(workbook);
  };

  return (
    <li className="wb-card" data-testid="workbook-card">
      <Thumbnail workbook={workbook} />
      <div className="flex items-start gap-2 px-3 pb-3 pt-2.5">
        <span className="mt-0.5 flex-none">
          <SheetIcon />
        </span>
        <div className="min-w-0 flex-1">
          <Link
            href={`/w/${workbook.id}`}
            className="wb-card-link block truncate font-medium"
            title={workbook.name}
          >
            {workbook.name}
          </Link>
          <p className="truncate text-xs" style={{ color: 'var(--muted)' }}>
            Changed {relativeTime(workbook.updatedAt)}
            {preview ? ` · ${plural(preview.versions, 'version')}` : ''}
          </p>
          {preview && (
            <p className="truncate text-xs" style={{ color: 'var(--muted)' }}>
              {plural(preview.sheetCount, 'sheet')} · {plural(preview.scenarios, 'scenario')}
              {workbook.owner && workbook.owner !== 'You' ? ` · by ${workbook.owner}` : ''}
            </p>
          )}
          {(workbook.role === 'member' || workbook.upstreamName) && (
            <p className="flex flex-wrap gap-1 pt-1 text-xs">
              {workbook.role === 'member' && (
                <span className="role-badge" data-role="member">
                  <span aria-hidden="true">👁</span> View only
                </span>
              )}
              {workbook.upstreamName && (
                <span className="role-badge" title={`Cloned from ${workbook.upstreamName}`}>
                  Clone of {workbook.upstreamName}
                </span>
              )}
            </p>
          )}
        </div>
        <div className="relative z-10 flex-none">
          <button
            ref={trigger}
            type="button"
            className="wb-card-menu"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            aria-label={`More actions for ${workbook.name}`}
            onClick={() => setMenuOpen(!menuOpen)}
          >
            <span aria-hidden="true">⋮</span>
          </button>
          {menuOpen && (
            <div
              ref={menu}
              role="menu"
              aria-label={`Actions for ${workbook.name}`}
              className="wb-menu"
              onKeyDown={onMenuKey}
            >
              <button type="button" role="menuitem" onClick={() => choose(onClone)}>
                Clone
              </button>
              {workbook.role === 'admin' && (
                <>
                  <button type="button" role="menuitem" onClick={() => choose(onRename)}>
                    Rename
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="wb-menu-danger"
                    onClick={() => choose(onDelete)}
                  >
                    Delete
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </li>
  );
}
