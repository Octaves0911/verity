'use client';

import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';

export interface ContextMenuItem {
  id: string;
  label: string;
  run(): void;
  disabled?: boolean;
  danger?: boolean;
}

/**
 * A small right-click menu at a point on screen. Keyboard: Up and Down move, Home and End jump,
 * Enter or Space chooses, Escape closes. It closes on a click elsewhere, on scrolling, and when
 * the window loses focus. The caller decides how to open it (right-click, the Menu key, Shift+F10).
 */
export function ContextMenu({
  x,
  y,
  label,
  items,
  onClose,
}: {
  x: number;
  y: number;
  /** What the menu is for, announced by screen readers (for example "Actions for sheet Plan"). */
  label: string;
  items: ContextMenuItem[];
  /** `restoreFocus` is true when the user is still working with the keyboard (Escape or a choice). */
  onClose(restoreFocus: boolean): void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  // The caller's callback may change on every render; the listeners below must not.
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const [at, setAt] = useState({ left: x, top: y });

  // Keep the menu on screen: slide left or flip above when it would run off an edge.
  useLayoutEffect(() => {
    const box = ref.current?.getBoundingClientRect();
    if (!box) return;
    const margin = 8;
    const left = Math.max(margin, Math.min(x, window.innerWidth - box.width - margin));
    const top = y + box.height > window.innerHeight - margin ? Math.max(margin, y - box.height) : y;
    setAt({ left, top });
  }, [x, y]);

  useEffect(() => {
    ref.current
      ?.querySelector<HTMLElement>('[data-enabled="true"]')
      ?.focus({ preventScroll: true });
    const away = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) closeRef.current(false);
    };
    const leave = () => closeRef.current(false);
    document.addEventListener('mousedown', away);
    window.addEventListener('scroll', leave, true);
    window.addEventListener('resize', leave);
    window.addEventListener('blur', leave);
    return () => {
      document.removeEventListener('mousedown', away);
      window.removeEventListener('scroll', leave, true);
      window.removeEventListener('resize', leave);
      window.removeEventListener('blur', leave);
    };
  }, []);

  const onKeyDown = (e: KeyboardEvent) => {
    const enabled = [
      ...(ref.current?.querySelectorAll<HTMLElement>('[data-enabled="true"]') ?? []),
    ];
    const index = enabled.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const step = e.key === 'ArrowDown' ? 1 : -1;
      enabled[(index + step + enabled.length) % enabled.length]?.focus({ preventScroll: true });
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      (e.key === 'Home' ? enabled[0] : enabled[enabled.length - 1])?.focus({ preventScroll: true });
    } else if (e.key === 'Escape') {
      e.preventDefault();
      closeRef.current(true);
    } else if (e.key === 'Tab') {
      e.preventDefault();
      closeRef.current(true);
    }
  };

  return (
    <div
      ref={ref}
      role="menu"
      aria-label={label}
      className="menu-popup"
      style={{ position: 'fixed', left: at.left, top: at.top, minWidth: 180 }}
      onKeyDown={onKeyDown}
      onContextMenu={(e) => e.preventDefault()}
    >
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          role="menuitem"
          className="menu-item"
          tabIndex={-1}
          data-enabled={!item.disabled}
          aria-disabled={item.disabled || undefined}
          style={item.danger && !item.disabled ? { color: 'var(--danger)' } : undefined}
          onClick={() => {
            if (item.disabled) return;
            closeRef.current(true);
            item.run();
          }}
        >
          <span className="menu-label">{item.label}</span>
        </button>
      ))}
    </div>
  );
}
