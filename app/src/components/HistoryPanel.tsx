'use client';

import { useEffect, useMemo, useState, type KeyboardEvent } from 'react';
import type { CommitDetail, LogItem, WorkbookState } from '@/engine/api';
import { engine } from '@/engine/client';
import { describeSheetChange, relativeTime } from '@/lib/describe';
import { edgePath, layoutGraph, reachable } from '@/lib/history/graph';

const ROW = 56;
const LANE = 16;
const PAD = 14;
/** Lane colours. Decorative only: every fact they hint at is also written out in text. */
/** Lane colours come from the theme (see --lane-0 to --lane-5 in globals.css). */
const COLORS = [0, 1, 2, 3, 4, 5].map((i) => `var(--lane-${i})`);
const color = (lane: number) => COLORS[lane % COLORS.length]!;

export interface HistoryPanelProps {
  state: WorkbookState;
  onOpenVersion(hash: string): void;
  /** Compare that version with what is on screen. */
  onCompare(hash: string): void;
  /** Undo that version in the current scenario (adds a new version). */
  onUndo(hash: string): void;
  onBack(): void;
  onClose(): void;
}

const short = (hash: string) => hash.slice(0, 8);

export function HistoryPanel({
  state,
  onOpenVersion,
  onCompare,
  onUndo,
  onBack,
  onClose,
}: HistoryPanelProps) {
  const [items, setItems] = useState<LogItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [scenario, setScenario] = useState('');
  const [author, setAuthor] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<CommitDetail | null>(null);

  // Reload when versions are added or scenarios move.
  const refreshKey = `${state.headCommit}|${state.branches.map((b) => `${b.name}=${b.tip}`).join(',')}`;
  useEffect(() => {
    let cancelled = false;
    engine
      .log()
      .then((log) => !cancelled && setItems(log))
      .catch((e: Error) => !cancelled && setError(e.message));
    return () => {
      cancelled = true;
    };
  }, [refreshKey]);

  useEffect(() => {
    if (!selected) {
      setDetail(null);
      return;
    }
    let cancelled = false;
    engine
      .commitDetail(selected)
      .then((d) => !cancelled && setDetail(d))
      .catch((e: Error) => !cancelled && setError(e.message));
    return () => {
      cancelled = true;
    };
  }, [selected, refreshKey]);

  const tipsAt = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const b of state.branches) map.set(b.tip, [...(map.get(b.tip) ?? []), b.name]);
    return map;
  }, [state.branches]);

  const shown = useMemo(() => {
    if (!items) return [];
    if (!scenario) return items;
    const tip = state.branches.find((b) => b.name === scenario)?.tip;
    if (!tip) return items;
    const keep = reachable(items, tip);
    return items.filter((i) => keep.has(i.hash));
  }, [items, scenario, state.branches]);

  const mainTip = state.branches.find((b) => b.isDefault)?.tip;
  const layout = useMemo(() => layoutGraph(shown, mainTip), [shown, mainTip]);
  const authors = useMemo(
    () => [...new Set((items ?? []).map((i) => i.author.name))].sort(),
    [items],
  );
  const fromTime = from ? new Date(`${from}T00:00:00`).getTime() : -Infinity;
  const toTime = to ? new Date(`${to}T23:59:59.999`).getTime() : Infinity;
  const matches = (item: LogItem) =>
    (!author || item.author.name === author) &&
    item.timestamp >= fromTime &&
    item.timestamp <= toTime;
  const matchCount = shown.filter(matches).length;
  const filtering = Boolean(author || from || to);

  const graphWidth = PAD * 2 + Math.max(0, layout.width - 1) * LANE;
  const x = (lane: number) => PAD + lane * LANE;
  const y = (row: number) => row * ROW + ROW / 2;
  const headHash = state.headCommit;

  const onListKey = (event: KeyboardEvent, index: number) => {
    const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const next = shown[index + step];
    if (next) document.getElementById(`version-${next.hash}`)?.focus();
  };

  return (
    <aside
      id="history-panel"
      aria-label="History"
      className="flex h-full min-h-0 w-[400px] flex-none flex-col overflow-hidden border-l"
      style={{ borderColor: 'var(--line)', background: 'var(--paper)' }}
    >
      <div
        className="flex items-center gap-2 border-b px-3 py-2"
        style={{ borderColor: 'var(--line)' }}
      >
        <h2 className="font-semibold">History</h2>
        <span className="text-sm" style={{ color: 'var(--muted)' }} data-testid="history-count">
          {items === null
            ? ''
            : filtering
              ? `${matchCount} of ${shown.length} versions match`
              : `${shown.length} version${shown.length === 1 ? '' : 's'}`}
        </span>
        <button type="button" className="btn ml-auto" onClick={onClose} aria-label="Close history">
          Close
        </button>
      </div>

      <div
        className="grid grid-cols-2 gap-2 border-b px-3 py-2 text-sm"
        style={{ borderColor: 'var(--line)' }}
      >
        <label className="flex flex-col gap-1">
          Scenario
          <select className="field" value={scenario} onChange={(e) => setScenario(e.target.value)}>
            <option value="">All scenarios</option>
            {state.branches.map((b) => (
              <option key={b.name} value={b.name}>
                {b.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          Author
          <select className="field" value={author} onChange={(e) => setAuthor(e.target.value)}>
            <option value="">Everyone</option>
            {authors.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          From date
          <input
            type="date"
            className="field"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
          />
        </label>
        <label className="flex flex-col gap-1">
          To date
          <input type="date" className="field" value={to} onChange={(e) => setTo(e.target.value)} />
        </label>
      </div>

      {error && (
        <p role="alert" className="px-3 py-2 text-sm" style={{ color: 'var(--danger)' }}>
          {error}
        </p>
      )}

      <div className="relative min-h-[112px] flex-1 overflow-auto">
        {items === null ? (
          <p className="p-3" aria-busy="true">
            Loading history…
          </p>
        ) : (
          <>
            <svg
              aria-hidden
              width={graphWidth}
              height={shown.length * ROW}
              className="pointer-events-none absolute left-0 top-0"
              data-testid="history-graph"
            >
              {layout.edges.map((edge) => (
                <path
                  key={`${edge.from}-${edge.to}`}
                  d={edgePath(edge, x, y)}
                  fill="none"
                  stroke={color(edge.merge ? edge.lanes[edge.lanes.length - 1]! : edge.lanes[0]!)}
                  strokeWidth={2}
                />
              ))}
              {layout.nodes.map((node) => (
                <g key={node.hash} opacity={matches(shown[node.row]!) ? 1 : 0.35}>
                  {node.hash === headHash && (
                    <circle
                      cx={x(node.lane)}
                      cy={y(node.row)}
                      r={8}
                      fill="none"
                      stroke="var(--ink)"
                      strokeWidth={2}
                    />
                  )}
                  <circle
                    cx={x(node.lane)}
                    cy={y(node.row)}
                    r={5}
                    fill={shown[node.row]!.parents.length > 1 ? 'var(--surface)' : color(node.lane)}
                    stroke={color(node.lane)}
                    strokeWidth={2}
                    data-lane={node.lane}
                  />
                </g>
              ))}
            </svg>
            <ol aria-label="Versions, newest first" data-testid="history-list">
              {shown.map((item, index) => {
                const tips = tipsAt.get(item.hash) ?? [];
                const isHead = item.hash === headHash;
                const merge = item.parents.length > 1;
                const dim = !matches(item);
                return (
                  <li key={item.hash} style={{ height: ROW }}>
                    <button
                      id={`version-${item.hash}`}
                      type="button"
                      aria-pressed={selected === item.hash}
                      className="flex h-full w-full flex-col justify-center gap-0.5 pr-3 text-left"
                      style={{
                        paddingLeft: graphWidth + 4,
                        background: selected === item.hash ? 'var(--selection)' : undefined,
                        opacity: dim ? 0.55 : 1,
                      }}
                      data-lane={layout.nodes[index]?.lane}
                      onClick={() => setSelected(selected === item.hash ? null : item.hash)}
                      onKeyDown={(e) => onListKey(e, index)}
                    >
                      <span className="flex items-center gap-1.5 text-sm">
                        <span className="truncate font-medium">{item.message}</span>
                        {merge && (
                          <span
                            className="rounded border px-1 text-xs"
                            style={{ borderColor: 'var(--line-strong)' }}
                          >
                            merge
                          </span>
                        )}
                      </span>
                      <span
                        className="flex flex-wrap items-center gap-1.5 text-xs"
                        style={{ color: 'var(--muted)' }}
                      >
                        <span title={new Date(item.timestamp).toLocaleString()}>
                          <span className="sr-only">, by </span>
                          {item.author.name}
                          <span aria-hidden="true"> · </span>
                          <span className="sr-only">, </span>
                          {relativeTime(item.timestamp)}
                        </span>
                        {tips.length > 0 && <span className="sr-only">, latest on</span>}
                        {tips.map((name) => (
                          <span
                            key={name}
                            className="rounded-full px-1.5 font-medium"
                            style={{ background: 'var(--accent-soft)', color: 'var(--ink)' }}
                          >
                            {name}
                          </span>
                        ))}
                        {isHead && (
                          <span
                            className="rounded-full border px-1.5"
                            style={{ borderColor: 'var(--ink)', color: 'var(--ink)' }}
                          >
                            open now
                          </span>
                        )}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ol>
          </>
        )}
      </div>

      {detail && (
        <section
          aria-label="Version details"
          className="max-h-[42%] flex-none space-y-2 overflow-auto border-t px-3 py-3 text-sm"
          style={{ borderColor: 'var(--line-strong)', background: 'var(--surface)' }}
          data-testid="version-detail"
        >
          <h3 className="text-base font-semibold">{detail.item.message}</h3>
          {detail.item.body && <p className="whitespace-pre-wrap">{detail.item.body}</p>}
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
            <dt style={{ color: 'var(--muted)' }}>By</dt>
            <dd>{detail.item.author.name}</dd>
            <dt style={{ color: 'var(--muted)' }}>When</dt>
            <dd>{new Date(detail.item.timestamp).toLocaleString()}</dd>
            <dt style={{ color: 'var(--muted)' }}>Version</dt>
            <dd className="font-figures">{short(detail.item.hash)}</dd>
            <dt style={{ color: 'var(--muted)' }}>{detail.isMerge ? 'Combines' : 'After'}</dt>
            <dd className="flex flex-wrap gap-1">
              {detail.item.parents.length === 0
                ? 'Nothing: this is the first version'
                : detail.item.parents.map((p) => (
                    <button
                      key={p}
                      type="button"
                      className="btn font-figures"
                      onClick={() => setSelected(p)}
                      aria-label={`Show version ${short(p)}`}
                    >
                      {short(p)}
                    </button>
                  ))}
            </dd>
            <dt style={{ color: 'var(--muted)' }}>In</dt>
            <dd>
              {detail.containedIn.length
                ? detail.containedIn.join(', ')
                : 'no scenario (kept for recovery)'}
            </dd>
          </dl>
          <div>
            <h4 className="font-medium">
              {detail.isMerge ? 'What the merge brought in' : 'What changed'}
            </h4>
            {detail.changes.empty ? (
              <p style={{ color: 'var(--muted)' }}>No changes to cells.</p>
            ) : (
              <ul className="list-disc pl-5">
                {detail.changes.sheets.map((s) => (
                  <li key={s.sheetId}>
                    <strong>{s.name}</strong>: {describeSheetChange(s)}
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="flex flex-wrap gap-2 pt-1">
            {detail.isHead ? (
              state.head.kind === 'detached' ? (
                <button type="button" className="btn" onClick={onBack}>
                  Back to the latest version
                </button>
              ) : (
                <span style={{ color: 'var(--muted)' }}>
                  This is the version you are working on.
                </span>
              )
            ) : (
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => onOpenVersion(detail.item.hash)}
              >
                Open this version (read-only)
              </button>
            )}
            {state.head.kind === 'branch' &&
              detail.item.parents.length > 0 &&
              detail.containedIn.includes(state.head.name) && (
                <button type="button" className="btn" onClick={() => onUndo(detail.item.hash)}>
                  Undo this version (revert)
                </button>
              )}
            {!detail.isHead && (
              <button type="button" className="btn" onClick={() => onCompare(detail.item.hash)}>
                Compare with what&apos;s on screen
              </button>
            )}
          </div>
        </section>
      )}
    </aside>
  );
}
