'use client';

import { useEffect, useRef, useState } from 'react';
import { onHaunt, prefersReducedMotion, type HauntEvent } from '@/lib/haunt';
import { Bat, Ghost, RewindClock, SealedLetter, Tombstone, useSkin } from './Halloween';

/** How long each effect stays on screen, in milliseconds. */
const DURATION: Record<HauntEvent['kind'], number> = {
  merged: 2400,
  buried: 2800,
  risen: 2800,
  rewound: 1900,
  found: 2400,
  sent: 2600,
};

/** Bats of the merge swarm: where each sets off for, how big it is, when it starts. */
const SWARM = Array.from({ length: 14 }, (_, i) => {
  const angle = (-160 + (i / 13) * 140) * (Math.PI / 180);
  const distance = 55 + ((i * 37) % 25);
  return {
    x: Math.cos(angle) * distance,
    y: Math.sin(angle) * distance,
    size: 26 + ((i * 13) % 22),
    delay: (i % 5) * 70,
  };
});

/** The spirit's words for each effect. Decorative: what happened is announced by the app itself. */
function words(event: HauntEvent): string {
  switch (event.kind) {
    case 'merged':
      return 'The spirits are joined.';
    case 'buried':
      return `R.I.P. ${event.name}`;
    case 'risen':
      return `${event.name} rises again…`;
    case 'rewound':
      return 'Turning back time…';
    case 'found':
      return 'Found you…';
    case 'sent':
      return 'Sent by bat to the original.';
  }
}

/**
 * Plays the haunting effects (see lib/haunt.ts and docs/HAUNTING.md). Mounted once for the whole
 * app. Nothing plays in Daylight or with reduced motion. One effect at a time; a new one replaces
 * the one playing.
 */
export function HauntOverlay() {
  const skin = useSkin();
  const [current, setCurrent] = useState<{ id: number; event: HauntEvent } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const counter = useRef(0);

  useEffect(
    () =>
      onHaunt((event) => {
        if (prefersReducedMotion()) return;
        if (document.documentElement.dataset.theme !== 'night') return;
        clearTimeout(timer.current);
        const id = ++counter.current;
        setCurrent({ id, event });
        timer.current = setTimeout(
          () => setCurrent((c) => (c?.id === id ? null : c)),
          DURATION[event.kind],
        );
      }),
    [],
  );
  useEffect(() => () => clearTimeout(timer.current), []);

  if (skin !== 'halloween' || !current) return null;
  const { event, id } = current;

  return (
    <div
      key={id}
      className={`haunt haunt-${event.kind}`}
      aria-hidden="true"
      data-testid={`haunt-${event.kind}`}
    >
      {event.kind === 'merged' && (
        <div className="haunt-swarm">
          {SWARM.map((bat, i) => (
            <Bat
              key={i}
              className="haunt-swarm-bat"
              style={{
                ['--to-x' as string]: `${bat.x}vw`,
                ['--to-y' as string]: `${bat.y}vh`,
                width: bat.size,
                animationDelay: `${bat.delay}ms`,
              }}
            />
          ))}
        </div>
      )}
      {event.kind === 'buried' && (
        <div className="haunt-grave">
          <div className="haunt-dust" />
          <Tombstone className="haunt-tombstone" text={event.name} />
        </div>
      )}
      {event.kind === 'risen' && (
        <div className="haunt-grave">
          <Tombstone className="haunt-tombstone haunt-tombstone-cracked" />
          <Ghost className="haunt-risen-ghost" mood="calm" />
        </div>
      )}
      {event.kind === 'rewound' && (
        <div className="haunt-rewind">
          <RewindClock className="haunt-clock" />
        </div>
      )}
      {event.kind === 'found' && <div className="haunt-lantern" />}
      {event.kind === 'sent' && (
        <div className="haunt-courier">
          <Bat className="haunt-courier-bat" />
          <SealedLetter className="haunt-courier-letter" />
        </div>
      )}
      <p className="haunt-words">{words(event)}</p>
    </div>
  );
}

/**
 * The ghost of a merge (or undo) with conflicts. While any conflict is undecided it haunts the
 * screen, shivering: "Boo! N cells are possessed." Once all are decided it calms down, says so,
 * and drifts away. Decorative: the screen states the same thing in words.
 */
export function ConflictGhost({ total, unresolved }: { total: number; unresolved: number }) {
  const skin = useSkin();
  const [gone, setGone] = useState(false);
  const calm = total > 0 && unresolved === 0;

  // Once at peace, the ghost lingers a moment and then floats away; it returns if a new
  // conflict appears (a decision taken back).
  useEffect(() => {
    if (!calm) {
      setGone(false);
      return;
    }
    const t = setTimeout(() => setGone(true), 2600);
    return () => clearTimeout(t);
  }, [calm]);

  if (skin !== 'halloween' || total === 0 || gone) return null;
  return (
    <div
      className="conflict-ghost"
      data-mood={calm ? 'calm' : 'haunting'}
      data-testid="conflict-ghost"
      aria-hidden="true"
    >
      <p className="conflict-ghost-bubble">
        {calm
          ? 'Peace at last. Merge when you are ready.'
          : `Boo! ${unresolved} ${unresolved === 1 ? 'cell is' : 'cells are'} possessed. Decide each to set ${unresolved === 1 ? 'it' : 'them'} free.`}
      </p>
      <Ghost className="conflict-ghost-body" mood={calm ? 'calm' : 'possessed'} />
    </div>
  );
}
