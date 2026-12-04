'use client';

import { useEffect, useState, type CSSProperties } from 'react';
import { currentSkin, onSkinChange, setSkin, type Skin } from '@/lib/skin';

/** The skin in use, kept in step with the toggle. Null until read (no decorations on the server). */
export function useSkin(): Skin | null {
  const [skin, setState] = useState<Skin | null>(null);
  useEffect(() => {
    setState(currentSkin());
    return onSkinChange(() => setState(currentSkin()));
  }, []);
  return skin;
}

/** The pumpkin button: shows or hides the Halloween clipart. Just the emoji, greyed when off. */
export function SkinToggle() {
  const skin = useSkin();
  if (skin === null) return null;
  const on = skin === 'halloween';
  return (
    <button
      type="button"
      className="btn"
      aria-pressed={on}
      aria-label="Halloween theme"
      onClick={() => setSkin(on ? 'plain' : 'halloween')}
      title={on ? 'Halloween clipart is on: click to hide it' : 'Show the Halloween clipart'}
    >
      <span aria-hidden="true" style={on ? undefined : { filter: 'grayscale(1)', opacity: 0.55 }}>
        🎃
      </span>
    </button>
  );
}

/* Drawings. All decorative: hidden from assistive technology, never in the way of a click. */

export function Bat({ className = '', style }: { className?: string; style?: CSSProperties }) {
  return (
    <svg
      viewBox="0 0 64 32"
      className={className}
      style={style}
      aria-hidden="true"
      focusable="false"
    >
      <g className="spook-wings">
        <path
          d="M32 12c-2-4-6-6-9-5 1 2 0 4-2 4-3 0-4-3-7-3-4 0-8 3-14 9 5-1 8 0 10 2 2-2 5-2 7 0 2-2 5-2 7 1 2-2 5-2 8-1z"
          fill="currentColor"
        />
        <path
          d="M32 12c2-4 6-6 9-5-1 2 0 4 2 4 3 0 4-3 7-3 4 0 8 3 14 9-5-1-8 0-10 2-2-2-5-2-7 0-2-2-5-2-7 1-2-2-5-2-8-1z"
          fill="currentColor"
        />
      </g>
      <ellipse cx="32" cy="14" rx="3.2" ry="5" fill="currentColor" />
      <path d="M29.5 9.5l1-3 1.5 2.5M34.5 9.5l-1-3-1.5 2.5" fill="currentColor" />
    </svg>
  );
}

export type GhostMood = 'boo' | 'possessed' | 'calm';

/** The ghost. `boo` (the default) looks startled; `possessed` glares; `calm` smiles, eyes closed. */
export function Ghost({ className = '', mood = 'boo' }: { className?: string; mood?: GhostMood }) {
  const eye = mood === 'possessed' ? '#ff3b3b' : '#2e1065';
  return (
    <svg viewBox="0 0 64 80" className={className} aria-hidden="true" focusable="false">
      <path
        d="M32 4C17 4 8 15 8 30v42l7-6 6 6 6-6 5 6 5-6 6 6 6-6 7 6V30C56 15 47 4 32 4z"
        fill="#ffffff"
        stroke="#4c1d95"
        strokeWidth="2.5"
        strokeLinejoin="round"
      />
      {mood === 'calm' ? (
        <g fill="none" stroke="#2e1065" strokeWidth="3" strokeLinecap="round">
          <path d="M19 31q5-5 10 0" />
          <path d="M35 31q5-5 10 0" />
          <path d="M25 43q7 7 14 0" />
        </g>
      ) : (
        <>
          <ellipse cx="24" cy="30" rx="4" ry={mood === 'possessed' ? 4 : 6} fill={eye} />
          <ellipse cx="40" cy="30" rx="4" ry={mood === 'possessed' ? 4 : 6} fill={eye} />
          {mood === 'possessed' && (
            <g stroke="#2e1065" strokeWidth="2.6" strokeLinecap="round">
              <path d="M18 22l10 4" />
              <path d="M46 22l-10 4" />
            </g>
          )}
          <ellipse cx="32" cy="46" rx="5" ry={mood === 'possessed' ? 7 : 6} fill="#2e1065" />
        </>
      )}
      <ellipse cx="18" cy="40" rx="3.5" ry="2" fill="#f9a8d4" opacity="0.7" />
      <ellipse cx="46" cy="40" rx="3.5" ry="2" fill="#f9a8d4" opacity="0.7" />
    </svg>
  );
}

export function Pumpkin({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 80 72" className={className} aria-hidden="true" focusable="false">
      <path d="M38 14c0-6 2-10 8-12l2 3c-4 2-5 5-5 9z" fill="#3f6212" />
      <ellipse cx="40" cy="42" rx="36" ry="27" fill="#ea580c" />
      <ellipse cx="40" cy="42" rx="22" ry="27" fill="#f97316" />
      <ellipse cx="40" cy="42" rx="9" ry="27" fill="#fb923c" />
      <g className="spook-glow" fill="#fde047">
        <path d="M22 34l8-7 6 9z" />
        <path d="M58 34l-8-7-6 9z" />
        <path d="M36 44l4-6 4 6z" />
        <path d="M18 50c8 9 36 9 44 0l-6 2-4-4-5 5-3-4-3 4-5-5-4 4z" />
      </g>
    </svg>
  );
}

export function Spider({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 40 120" className={className} aria-hidden="true" focusable="false">
      <line x1="20" y1="0" x2="20" y2="88" stroke="var(--spider-thread)" strokeWidth="1" />
      <g fill="var(--spider)">
        <ellipse cx="20" cy="100" rx="8" ry="9" />
        <circle cx="20" cy="89" r="5" />
        <path
          d="M12 96l-9-6M12 100l-10 0M12 104l-9 6M28 96l9-6M28 100l10 0M28 104l9 6"
          stroke="var(--spider)"
          strokeWidth="2"
          strokeLinecap="round"
        />
      </g>
      <circle cx="18" cy="88" r="1.3" fill="#fde047" />
      <circle cx="22" cy="88" r="1.3" fill="#fde047" />
    </svg>
  );
}

export function Web({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 100 100" className={className} aria-hidden="true" focusable="false">
      <g fill="none" stroke="currentColor" strokeWidth="1">
        <path d="M100 0L0 100M100 0L30 100M100 0L0 30M100 0L60 100M100 0L0 62" />
        <path d="M100 18q-10 6-18-0q-4 8-0 18q-9 4-14 0" />
        <path d="M100 40q-20 10-36-2q-8 16-0 34q-18 8-30 0" />
        <path d="M100 64q-30 14-54-4q-12 24-0 40" />
      </g>
    </svg>
  );
}

/** A tombstone. `text` is engraved on it (kept short). */
export function Tombstone({
  className = '',
  text = 'R.I.P.',
}: {
  className?: string;
  text?: string;
}) {
  return (
    <svg viewBox="0 0 120 140" className={className} aria-hidden="true" focusable="false">
      <path d="M6 136h108" stroke="#3a2f5c" strokeWidth="6" strokeLinecap="round" />
      <path
        d="M20 136V52C20 26 38 10 60 10s40 16 40 42v84z"
        fill="#5b5478"
        stroke="#2c2645"
        strokeWidth="3"
      />
      <path d="M26 132V54c0-22 15-37 34-37s34 15 34 37v78z" fill="#6f6890" />
      <path d="M78 30l-6 14 7 6-5 12" fill="none" stroke="#2c2645" strokeWidth="2" opacity="0.7" />
      <text
        x="60"
        y="62"
        textAnchor="middle"
        fontFamily="var(--font-display)"
        fontWeight="700"
        fontSize="18"
        fill="#e8e3ff"
      >
        R.I.P.
      </text>
      {text !== 'R.I.P.' && (
        <text
          x="60"
          y="88"
          textAnchor="middle"
          fontFamily="var(--font-sans)"
          fontSize="10"
          fill="#e8e3ff"
        >
          {text.length > 16 ? `${text.slice(0, 15)}…` : text}
        </text>
      )}
      <path d="M40 104h40M44 114h32" stroke="#4a4368" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

/** A clock face whose hands are spun backwards by CSS. */
export function RewindClock({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 100 100" className={className} aria-hidden="true" focusable="false">
      <circle cx="50" cy="50" r="44" fill="rgba(20,16,40,0.85)" stroke="#e8dcc0" strokeWidth="4" />
      {Array.from({ length: 12 }, (_, i) => (
        <line
          key={i}
          x1="50"
          y1="10"
          x2="50"
          y2={i % 3 === 0 ? 18 : 15}
          stroke="#e8dcc0"
          strokeWidth={i % 3 === 0 ? 3 : 1.5}
          transform={`rotate(${i * 30} 50 50)`}
        />
      ))}
      <g className="haunt-clock-hour">
        <line
          x1="50"
          y1="50"
          x2="50"
          y2="28"
          stroke="#ff9d5c"
          strokeWidth="4"
          strokeLinecap="round"
        />
      </g>
      <g className="haunt-clock-minute">
        <line
          x1="50"
          y1="50"
          x2="50"
          y2="16"
          stroke="#f4f1ff"
          strokeWidth="2.5"
          strokeLinecap="round"
        />
      </g>
      <circle cx="50" cy="50" r="4" fill="#ff9d5c" />
    </svg>
  );
}

/** A letter sealed with wax, for a bat to carry. */
export function SealedLetter({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 60 42" className={className} aria-hidden="true" focusable="false">
      <rect
        x="2"
        y="2"
        width="56"
        height="38"
        rx="4"
        fill="#f1e7cf"
        stroke="#8a7a5a"
        strokeWidth="2"
      />
      <path d="M3 4l27 20 27-20" fill="none" stroke="#8a7a5a" strokeWidth="2" />
      <circle cx="30" cy="24" r="7" fill="#b91c1c" />
      <path d="M27 24h6M30 21v6" stroke="#fca5a5" strokeWidth="1.5" />
    </svg>
  );
}

/** Pairs of eyes in the dark. They blink, and look toward the pointer. */
function WatchingEyes() {
  useEffect(() => {
    let frame = 0;
    const move = (e: PointerEvent) => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const x = (e.clientX / window.innerWidth - 0.5) * 2;
        const y = (e.clientY / window.innerHeight - 0.5) * 2;
        document.documentElement.style.setProperty('--look-x', x.toFixed(3));
        document.documentElement.style.setProperty('--look-y', y.toFixed(3));
      });
    };
    window.addEventListener('pointermove', move);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('pointermove', move);
    };
  }, []);
  return (
    <>
      {[1, 2, 3].map((n) => (
        <div key={n} className={`spook-eyes spook-eyes-${n}`}>
          <span />
          <span />
        </div>
      ))}
    </>
  );
}

/** The welcome scene on the home screen: bats, a ghost, a jack-o'-lantern, a spider, fog. */
export function HomeScene() {
  const skin = useSkin();
  if (skin !== 'halloween') return null;
  return (
    <div className="spook-layer" aria-hidden="true" data-testid="halloween-scene">
      <div className="spook-vignette" />
      <div className="spook-moon" />
      <WatchingEyes />
      <Web className="spook-web" />
      <Spider className="spook-spider" />
      <Bat className="spook-bat spook-bat-1" />
      <Bat className="spook-bat spook-bat-2" />
      <Bat className="spook-bat spook-bat-3" />
      <Ghost className="spook-ghost" />
      <Pumpkin className="spook-pumpkin" />
      <div className="spook-fog" />
    </div>
  );
}

/**
 * Small touches in the editor, kept away from the sheet: a web in the corner, a bat now and
 * then, and a ghost that floats up when a version is saved.
 */
export function EditorSpooks({ saved }: { saved: number }) {
  const skin = useSkin();
  const [ghosts, setGhosts] = useState<number[]>([]);
  useEffect(() => {
    if (saved === 0) return;
    setGhosts((g) => [...g, saved]);
    const timer = setTimeout(() => setGhosts((g) => g.filter((x) => x !== saved)), 2600);
    return () => clearTimeout(timer);
  }, [saved]);
  if (skin !== 'halloween') return null;
  return (
    <div
      className="spook-layer spook-layer-editor"
      aria-hidden="true"
      data-testid="halloween-editor"
    >
      <Web className="spook-web spook-web-small" />
      <Bat className="spook-bat spook-bat-editor" />
      {ghosts.map((id) => (
        <Ghost key={id} className="spook-ghost-rise" />
      ))}
    </div>
  );
}
