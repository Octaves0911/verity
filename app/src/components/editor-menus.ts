import { item, separator, heading, type MenuDef, type MenuEntry } from './MenuBar';
import { NUMBER_FORMATS } from './Toolbar';

export type Panel = 'history' | 'compare' | 'cell';
export type FreezeChoice = 'none' | 'row' | 'col' | 'cursor' | 'custom';

/** What the menus need to know about the editor, and what they can ask it to do. */
export interface MenuContext {
  /** The sheet can be changed (not an old version, and not someone else's workbook). */
  canEdit: boolean;
  dirty: boolean;
  canUndo: boolean;
  canRedo: boolean;
  /** Merge, undo-a-version or another full screen is open: panels cannot open then. */
  screenBusy: boolean;
  panel: Panel | null;
  proposalsOpen: boolean;
  comparingScenarios: boolean;
  bisecting: boolean;
  rowsLabel: string;
  colsLabel: string;
  freeze: FreezeChoice;
  /** This workbook is a clone of another. */
  isClone: boolean;
  /** Versions of the original that the clone does not have yet. */
  behind: number;
  /** The user is an admin of this workbook. */
  isAdmin: boolean;
  /** Roles apply to this workbook (its owner has set a name). */
  controlled: boolean;
  run: {
    undo(): void;
    redo(): void;
    discard(): void;
    save(): void;
    insert(kind: 'row-above' | 'row-below' | 'col-left' | 'col-right'): void;
    remove(kind: 'rows' | 'cols'): void;
    format(format: string | null): void;
    freeze(choice: Exclude<FreezeChoice, 'custom'>): void;
    togglePanel(panel: Panel): void;
    toggleProposals(): void;
    toggleCompareScenarios(): void;
    toggleBisect(): void;
    openRules(): void;
    openAi(): void;
    openPeople(): void;
    openClone(): void;
    openPullRequest(): void;
    pullUpstream(): void;
    download(format: 'xlsx' | 'csv'): void;
  };
}

const MAC = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform);
const MOD = MAC ? '⌘' : 'Ctrl+';

/** The editor's menus. The command palette lists the same commands. */
export function buildMenus(c: MenuContext): MenuDef[] {
  const edit = c.canEdit;
  const panel = (id: Panel, label: string, extra: Partial<Parameters<typeof item>[3]> = {}) =>
    item(`panel-${id}`, label, () => c.run.togglePanel(id), {
      role: 'checkbox',
      checked: c.panel === id,
      ...extra,
    });

  const file: MenuEntry[] = [
    item('clone', 'Clone this workbook…', c.run.openClone, {
      keywords: 'copy fork duplicate own',
    }),
    item('people', c.isAdmin ? 'People and access…' : 'Who can edit…', c.run.openPeople, {
      keywords: 'admin role share permission owner',
    }),
    separator,
    item('xlsx', 'Download as Excel (.xlsx)', () => c.run.download('xlsx'), {
      keywords: 'export save file',
    }),
    item('csv', 'Download as CSV (.csv)', () => c.run.download('csv'), {
      keywords: 'export save file text',
    }),
  ];

  const editMenu: MenuEntry[] = [
    item('undo', 'Undo', c.run.undo, { shortcut: `${MOD}Z`, disabled: !c.canUndo || !edit }),
    item('redo', 'Redo', c.run.redo, { shortcut: `${MOD}⇧Z`, disabled: !c.canRedo || !edit }),
    separator,
    item('discard', 'Discard changes', c.run.discard, {
      disabled: !c.dirty || !edit,
      keywords: 'revert throw away unsaved',
    }),
    separator,
    item('delete-rows', `Delete ${c.rowsLabel}`, () => c.run.remove('rows'), { disabled: !edit }),
    item('delete-cols', `Delete ${c.colsLabel}`, () => c.run.remove('cols'), { disabled: !edit }),
  ];

  const insert: MenuEntry[] = [
    item('row-above', 'Row above', () => c.run.insert('row-above'), { disabled: !edit }),
    item('row-below', 'Row below', () => c.run.insert('row-below'), { disabled: !edit }),
    separator,
    item('col-left', 'Column left', () => c.run.insert('col-left'), { disabled: !edit }),
    item('col-right', 'Column right', () => c.run.insert('col-right'), { disabled: !edit }),
  ];

  const format: MenuEntry[] = [
    heading('Number format'),
    ...NUMBER_FORMATS.map((f, i) =>
      item(`format-${i}`, f.label, () => c.run.format(f.format), {
        disabled: !edit,
        keywords: 'number currency percent date',
      }),
    ),
    separator,
    heading('Freeze'),
    ...(
      [
        ['none', 'Nothing frozen'],
        ['row', 'Freeze top row'],
        ['col', 'Freeze first column'],
        ['cursor', 'Freeze up to the selected cell'],
      ] as const
    ).map(([id, label]) =>
      item(`freeze-${id}`, label, () => c.run.freeze(id), {
        role: 'radio',
        checked: c.freeze === id,
        keywords: 'freeze panes lock header',
      }),
    ),
  ];

  const busy = c.screenBusy;
  const version: MenuEntry[] = [
    item('save', 'Save version (commit)…', c.run.save, {
      shortcut: `${MOD}S`,
      disabled: !c.dirty || !edit,
      keywords: 'commit',
    }),
    separator,
    panel('history', 'History', { disabled: busy, keywords: 'versions log timeline' }),
    panel('compare', 'Compare (diff)', { disabled: busy, keywords: 'changes difference' }),
    panel('cell', 'Cell history (blame)', { disabled: busy, keywords: 'who changed this' }),
    item('bisect', 'Find what broke it (bisect)', c.run.toggleBisect, {
      role: 'checkbox',
      checked: c.bisecting,
      disabled: busy,
      keywords: 'search culprit',
    }),
    separator,
    item('compare-scenarios', 'Compare scenarios', c.run.toggleCompareScenarios, {
      role: 'checkbox',
      checked: c.comparingScenarios,
      disabled: busy,
      keywords: 'branches side by side',
    }),
    item('proposals', 'Proposals', c.run.toggleProposals, {
      role: 'checkbox',
      checked: c.proposalsOpen,
      disabled: busy,
      keywords: 'pull requests review',
    }),
    ...(c.isClone
      ? [
          separator,
          item('pull-request', 'Raise pull request…', c.run.openPullRequest, {
            keywords: 'propose changes upstream original',
          }),
          item(
            'pull-upstream',
            c.behind > 0 ? `Pull upstream changes (${c.behind} new)…` : 'Pull upstream changes…',
            c.run.pullUpstream,
            { keywords: 'update sync fetch original' },
          ),
        ]
      : []),
  ];

  const tools: MenuEntry[] = [
    item('rules', 'Guard rules', c.run.openRules, { keywords: 'invariant check' }),
    item('ai', 'AI settings', c.run.openAi, { keywords: 'redaction privacy' }),
  ];

  return [
    { id: 'file', label: 'File', entries: file },
    { id: 'edit', label: 'Edit', entries: editMenu },
    { id: 'insert', label: 'Insert', entries: insert },
    { id: 'format', label: 'Format', entries: format },
    { id: 'version', label: 'Version', entries: version, tour: 'compare' },
    { id: 'tools', label: 'Tools', entries: tools },
  ];
}
