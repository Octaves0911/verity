/**
 * The haunting: short, decorative scares for version-control events. Features call `haunt()`
 * after an action has succeeded; one overlay (components/Haunting.tsx) plays the effect. Effects
 * run only in Halloween Night and never with reduced motion, and they never change what the app
 * does: they are hidden from assistive technology and never catch clicks.
 */
export type HauntEvent =
  /** A merge finished (a merge version, or main moved forward). */
  | { kind: 'merged' }
  /** Something was deleted: a sheet, a scenario or a workbook. */
  | { kind: 'buried'; name: string }
  /** Something deleted (or discarded) was brought back. */
  | { kind: 'risen'; name: string }
  /** A version was undone. */
  | { kind: 'rewound' }
  /** Bisect or a guard rule found the version that broke something. */
  | { kind: 'found' }
  /** A pull request was raised (or updated) in the original workbook. */
  | { kind: 'sent' };

const EVENT = 'verity:haunt';

export function haunt(event: HauntEvent): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<HauntEvent>(EVENT, { detail: event }));
}

export function onHaunt(listener: (event: HauntEvent) => void): () => void {
  const handler = (e: Event) => listener((e as CustomEvent<HauntEvent>).detail);
  window.addEventListener(EVENT, handler);
  return () => window.removeEventListener(EVENT, handler);
}

/** Whether the person has asked for less motion. Effects are skipped entirely then. */
export function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}
