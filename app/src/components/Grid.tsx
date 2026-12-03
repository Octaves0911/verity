'use client';

import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
  type MouseEvent,
} from 'react';
import type { CellView } from '@/engine/api';
import { addressOf, areaContains, colLetters, type Area, type Pos } from '@/lib/grid/geometry';
import {
  COL_WIDTH,
  HEADER_HEIGHT,
  HEADER_WIDTH,
  pageRows,
  ROW_HEIGHT,
  scrollToShow,
  visibleArea,
  type Frozen,
  type Viewport,
} from '@/lib/grid/layout';
import { navigate, selectedArea, type Selection } from '@/lib/grid/selection';

export type GridCommand =
  | { type: 'clear' }
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'fill'; direction: 'down' | 'right' }
  | { type: 'copy'; event: ClipboardEvent }
  | { type: 'cut'; event: ClipboardEvent }
  | { type: 'paste'; event: ClipboardEvent };

export interface GridEditing {
  pos: Pos;
  text: string;
  /** Where the edit is typed: in the cell, or in the formula bar. */
  source: 'cell' | 'bar';
}

/** A change to show on a cell when comparing versions. */
export interface GridDiffMark {
  kind: 'added' | 'removed' | 'changed' | 'impacted';
  /** Spoken and shown as a tooltip, e.g. "changed, was 4". */
  description: string;
}

export interface GridProps {
  label: string;
  rowCount: number;
  colCount: number;
  cells: ReadonlyMap<string, CellView>;
  selection: Selection;
  editing: GridEditing | null;
  frozen: Frozen;
  readOnly: boolean;
  /** Change highlights, keyed "row:col". */
  diff?: ReadonlyMap<string, GridDiffMark>;
  onSelectionChange(selection: Selection): void;
  onStartEdit(text: string | null): void;
  onEditTextChange(text: string): void;
  /** `move` is the key that ended the edit (Enter, Tab...), or null for a click elsewhere. */
  onCommitEdit(move: { key: string; shift: boolean } | null): void;
  onCancelEdit(): void;
  onCommand(command: GridCommand): void;
  /** The area that is (about to be) on screen, so its cells can be loaded. */
  onViewportChange(area: Area): void;
}

export interface GridHandle {
  focus(): void;
}

const keyOf = (row: number, col: number) => `${row}:${col}`;
const isMac = () => typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

function kindOf(cell: CellView | undefined): string {
  if (!cell) return 'empty';
  const v = cell.value;
  if (typeof v === 'number') return 'number';
  if (typeof v === 'boolean') return 'boolean';
  if (v !== null && typeof v === 'object') return 'error';
  return 'text';
}

const range = (from: number, to: number) =>
  to < from ? [] : Array.from({ length: to - from + 1 }, (_, i) => from + i);

export const Grid = forwardRef<GridHandle, GridProps>(function Grid(props, ref) {
  const {
    label,
    rowCount,
    colCount,
    cells,
    selection,
    editing,
    frozen,
    readOnly,
    diff,
    onSelectionChange,
    onStartEdit,
    onEditTextChange,
    onCommitEdit,
    onCancelEdit,
    onCommand,
    onViewportChange,
  } = props;
  const scroller = useRef<HTMLDivElement>(null);
  const editorRef = useRef<HTMLInputElement>(null);
  const finishing = useRef(false);
  const dragging = useRef(false);
  const [viewport, setViewport] = useState<Viewport>({
    scrollTop: 0,
    scrollLeft: 0,
    width: 1200,
    height: 700,
  });

  useImperativeHandle(
    ref,
    () => ({ focus: () => scroller.current?.focus({ preventScroll: true }) }),
    [],
  );

  const measure = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    setViewport({
      scrollTop: el.scrollTop,
      scrollLeft: el.scrollLeft,
      width: el.clientWidth,
      height: el.clientHeight,
    });
  }, []);

  useLayoutEffect(() => {
    measure();
    const el = scroller.current;
    if (!el) return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [measure]);

  const area = visibleArea(viewport, rowCount, colCount, frozen);
  const areaKey = `${area.row0}:${area.row1}:${area.col0}:${area.col1}:${frozen.rows}:${frozen.cols}`;
  useEffect(() => {
    onViewportChange(area);
    // `area` is fully described by areaKey.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [areaKey, onViewportChange]);

  // Keep the active cell on screen when it moves by keyboard.
  const activeRow = selection.active.row;
  const activeCol = selection.active.col;
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const vp = {
      scrollTop: el.scrollTop,
      scrollLeft: el.scrollLeft,
      width: el.clientWidth,
      height: el.clientHeight,
    };
    const next = scrollToShow(vp, activeRow, activeCol, frozen);
    if (next.scrollTop !== vp.scrollTop) el.scrollTop = next.scrollTop;
    if (next.scrollLeft !== vp.scrollLeft) el.scrollLeft = next.scrollLeft;
  }, [activeRow, activeCol, frozen]);

  useEffect(() => {
    if (editing?.source === 'cell') {
      finishing.current = false;
      const input = editorRef.current;
      if (input && document.activeElement !== input) {
        input.focus();
        input.setSelectionRange(input.value.length, input.value.length);
      }
    }
  }, [editing?.source, editing?.pos.row, editing?.pos.col]);

  const sel = selectedArea(selection);

  const setSelection = (next: Selection) => onSelectionChange(next);

  const posFromEvent = (
    event: MouseEvent,
  ): { kind: 'cell' | 'col' | 'row' | 'corner'; row: number; col: number } | null => {
    const target = (event.target as HTMLElement).closest<HTMLElement>(
      '[data-row],[data-colhead],[data-rowhead],[data-corner]',
    );
    if (!target) return null;
    if (target.dataset.corner !== undefined) return { kind: 'corner', row: 0, col: 0 };
    if (target.dataset.colhead !== undefined)
      return { kind: 'col', row: 0, col: Number(target.dataset.colhead) };
    if (target.dataset.rowhead !== undefined)
      return { kind: 'row', row: Number(target.dataset.rowhead), col: 0 };
    return { kind: 'cell', row: Number(target.dataset.row), col: Number(target.dataset.col) };
  };

  const selectFromPointer = (
    hit: NonNullable<ReturnType<typeof posFromEvent>>,
    extend: boolean,
  ) => {
    if (hit.kind === 'corner') {
      setSelection({
        active: { row: 0, col: 0 },
        anchor: { row: 0, col: 0 },
        head: { row: rowCount - 1, col: colCount - 1 },
      });
      return;
    }
    if (hit.kind === 'col') {
      const anchorCol = extend ? selection.anchor.col : hit.col;
      setSelection({
        active: { row: 0, col: extend ? selection.active.col : hit.col },
        anchor: { row: 0, col: anchorCol },
        head: { row: rowCount - 1, col: hit.col },
      });
      return;
    }
    if (hit.kind === 'row') {
      const anchorRow = extend ? selection.anchor.row : hit.row;
      setSelection({
        active: { row: extend ? selection.active.row : hit.row, col: 0 },
        anchor: { row: anchorRow, col: 0 },
        head: { row: hit.row, col: colCount - 1 },
      });
      return;
    }
    const pos = { row: hit.row, col: hit.col };
    setSelection(
      extend
        ? { active: selection.active, anchor: selection.anchor, head: pos }
        : { active: pos, anchor: pos, head: pos },
    );
  };

  const onMouseDown = (event: MouseEvent) => {
    if (event.button !== 0) return;
    const hit = posFromEvent(event);
    if (!hit) return;
    if (
      editing &&
      hit.kind === 'cell' &&
      hit.row === editing.pos.row &&
      hit.col === editing.pos.col
    )
      return;
    if (editing) {
      finishing.current = true;
      onCommitEdit(null);
    }
    event.preventDefault();
    scroller.current?.focus({ preventScroll: true });
    selectFromPointer(hit, event.shiftKey);
    dragging.current = hit.kind === 'cell';
  };

  const onMouseMove = (event: MouseEvent) => {
    if (!dragging.current || (event.buttons & 1) === 0) {
      dragging.current = false;
      return;
    }
    const hit = posFromEvent(event);
    if (!hit || hit.kind !== 'cell') return;
    if (hit.row === selection.head.row && hit.col === selection.head.col) return;
    setSelection({
      active: selection.active,
      anchor: selection.anchor,
      head: { row: hit.row, col: hit.col },
    });
  };

  const onDoubleClick = (event: MouseEvent) => {
    const hit = posFromEvent(event);
    if (hit?.kind === 'cell' && !readOnly) onStartEdit(null);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (editing) return; // the editor input handles its own keys
    const mod = isMac() ? event.metaKey : event.ctrlKey;
    const key = event.key;

    if (mod && !event.altKey) {
      const lower = key.toLowerCase();
      if (lower === 'z') {
        event.preventDefault();
        onCommand({ type: event.shiftKey ? 'redo' : 'undo' });
        return;
      }
      if (lower === 'y') {
        event.preventDefault();
        onCommand({ type: 'redo' });
        return;
      }
      if (lower === 'd' && !readOnly) {
        event.preventDefault();
        onCommand({ type: 'fill', direction: 'down' });
        return;
      }
      if (lower === 'r' && !readOnly) {
        event.preventDefault();
        onCommand({ type: 'fill', direction: 'right' });
        return;
      }
      if (lower === 'a') {
        event.preventDefault();
        setSelection({
          active: selection.active,
          anchor: { row: 0, col: 0 },
          head: { row: rowCount - 1, col: colCount - 1 },
        });
        return;
      }
    }

    const next = navigate(
      selection,
      { key, shift: event.shiftKey, mod },
      { rows: rowCount, cols: colCount },
      pageRows(viewport.height),
    );
    if (next) {
      event.preventDefault();
      setSelection(next);
      return;
    }
    if (readOnly) return;
    if (key === 'F2') {
      event.preventDefault();
      onStartEdit(null);
    } else if (key === 'Delete' || key === 'Backspace') {
      event.preventDefault();
      onCommand({ type: 'clear' });
    } else if (key.length === 1 && !mod && !event.altKey) {
      // Typing a character starts an edit that replaces the cell.
      event.preventDefault();
      onStartEdit(key);
    }
  };

  const onEditorKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter' || event.key === 'Tab') {
      event.preventDefault();
      // The editor decides where focus goes: a rejected formula keeps the cell editor open.
      onCommitEdit({ key: event.key, shift: event.shiftKey });
    } else if (event.key === 'Escape') {
      event.preventDefault();
      finishing.current = true;
      onCancelEdit();
      scroller.current?.focus({ preventScroll: true });
    }
  };

  const renderCell = (row: number, col: number, frozenCol: boolean) => {
    const cell = cells.get(keyOf(row, col));
    const mark = diff?.get(keyOf(row, col));
    const isActive = row === selection.active.row && col === selection.active.col;
    const isEditing = editing?.pos.row === row && editing.pos.col === col;
    const inRange = areaContains(sel, { row, col });
    const style: React.CSSProperties = { width: COL_WIDTH };
    if (frozenCol) {
      style.position = 'sticky';
      style.left = HEADER_WIDTH + col * COL_WIDTH;
      style.zIndex = 1;
    }
    const edgeCol = frozen.cols > 0 && col === frozen.cols - 1;
    const kind = kindOf(cell);
    // Figures get the tabular font so columns line up; text keeps the normal font.
    const figures = kind === 'number' || kind === 'error' || kind === 'boolean' || isEditing;
    return (
      <div
        key={col}
        role="gridcell"
        id={`cell-${row}-${col}`}
        aria-colindex={col + 2}
        aria-selected={inRange}
        aria-label={`${addressOf({ row, col })}${cell ? `, ${cell.display}` : ', empty'}${mark ? `, ${mark.description}` : ''}`}
        data-row={row}
        data-col={col}
        data-kind={kind}
        data-active={isActive}
        data-note={cell?.note && !mark ? true : undefined}
        data-diff={mark?.kind}
        title={[mark?.description, cell?.note].filter(Boolean).join('\n') || undefined}
        className={`grid-cell${figures ? ' font-figures' : ''}${edgeCol ? ' grid-frozen-edge-col' : ''}`}
        style={style}
      >
        {isEditing && editing.source === 'cell' ? (
          <input
            ref={editorRef}
            aria-label={`Edit ${addressOf({ row, col })}`}
            className="grid-editor font-figures"
            value={editing.text}
            onChange={(e) => onEditTextChange(e.target.value)}
            onKeyDown={onEditorKeyDown}
            onBlur={() => {
              if (!finishing.current) onCommitEdit(null);
            }}
          />
        ) : isEditing ? (
          editing.text
        ) : (
          cell?.display
        )}
      </div>
    );
  };

  const frozenRows = range(0, Math.min(frozen.rows, rowCount) - 1);
  const frozenCols = range(0, Math.min(frozen.cols, colCount) - 1);
  const bodyRows = range(area.row0, area.row1);
  const bodyCols = range(area.col0, area.col1);
  const totalWidth = HEADER_WIDTH + colCount * COL_WIDTH;
  const totalHeight = HEADER_HEIGHT + rowCount * ROW_HEIGHT;
  const colSpacer = (area.col0 - frozen.cols) * COL_WIDTH;

  const renderRow = (row: number, sticky: boolean) => {
    const rowSelected = row >= sel.row0 && row <= sel.row1;
    const style: React.CSSProperties = { width: totalWidth };
    if (sticky) {
      style.position = 'sticky';
      style.top = HEADER_HEIGHT + row * ROW_HEIGHT;
      style.zIndex = 2;
    }
    const edgeRow = frozen.rows > 0 && row === frozen.rows - 1;
    return (
      <div
        key={row}
        role="row"
        aria-rowindex={row + 2}
        className={`grid-row${edgeRow ? ' grid-frozen-edge-row' : ''}`}
        style={style}
      >
        <div
          role="rowheader"
          data-rowhead={row}
          data-selected={rowSelected}
          className="grid-rowhead font-figures"
          style={{ width: HEADER_WIDTH, position: 'sticky', left: 0, zIndex: 1 }}
        >
          {row + 1}
        </div>
        {frozenCols.map((col) => renderCell(row, col, true))}
        {colSpacer > 0 && <div aria-hidden style={{ width: colSpacer, flex: 'none' }} />}
        {bodyCols.map((col) => renderCell(row, col, false))}
      </div>
    );
  };

  const activeId = `cell-${selection.active.row}-${selection.active.col}`;
  const activeRendered =
    selection.active.row < frozen.rows ||
    (selection.active.row >= area.row0 && selection.active.row <= area.row1);

  return (
    <div
      ref={scroller}
      role="grid"
      aria-label={label}
      aria-rowcount={rowCount + 1}
      aria-colcount={colCount + 1}
      aria-multiselectable
      aria-readonly={readOnly}
      aria-activedescendant={activeRendered ? activeId : undefined}
      tabIndex={0}
      className="grid-scroller h-full w-full"
      onScroll={measure}
      onKeyDown={onKeyDown}
      onMouseDown={onMouseDown}
      onMouseMove={onMouseMove}
      onMouseUp={() => (dragging.current = false)}
      onDoubleClick={onDoubleClick}
      onCopy={(event) => !editing && onCommand({ type: 'copy', event })}
      onCut={(event) => !editing && !readOnly && onCommand({ type: 'cut', event })}
      onPaste={(event) => !editing && !readOnly && onCommand({ type: 'paste', event })}
    >
      <div style={{ width: totalWidth, height: totalHeight, position: 'relative' }}>
        <div
          role="row"
          aria-rowindex={1}
          className="grid-row"
          style={{ width: totalWidth, position: 'sticky', top: 0, zIndex: 3 }}
        >
          <div
            role="columnheader"
            data-corner
            aria-label="Select all"
            className="grid-corner"
            style={{ width: HEADER_WIDTH, position: 'sticky', left: 0, zIndex: 1 }}
          />
          {frozenCols.map((col) => (
            <div
              key={col}
              role="columnheader"
              aria-colindex={col + 2}
              data-colhead={col}
              data-selected={col >= sel.col0 && col <= sel.col1}
              className={`grid-colhead${frozen.cols > 0 && col === frozen.cols - 1 ? ' grid-frozen-edge-col' : ''}`}
              style={{
                width: COL_WIDTH,
                position: 'sticky',
                left: HEADER_WIDTH + col * COL_WIDTH,
                zIndex: 1,
              }}
            >
              {colLetters(col)}
            </div>
          ))}
          {colSpacer > 0 && <div aria-hidden style={{ width: colSpacer, flex: 'none' }} />}
          {bodyCols.map((col) => (
            <div
              key={col}
              role="columnheader"
              aria-colindex={col + 2}
              data-colhead={col}
              data-selected={col >= sel.col0 && col <= sel.col1}
              className="grid-colhead"
              style={{ width: COL_WIDTH }}
            >
              {colLetters(col)}
            </div>
          ))}
        </div>
        {frozenRows.map((row) => renderRow(row, true))}
        {area.row0 > frozen.rows && (
          <div aria-hidden style={{ height: (area.row0 - frozen.rows) * ROW_HEIGHT }} />
        )}
        {bodyRows.map((row) => renderRow(row, false))}
      </div>
    </div>
  );
});
