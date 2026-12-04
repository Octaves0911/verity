import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { freshDatabaseName, openTab, type Tab } from './helpers';

const tabs: Tab[] = [];
afterEach(() => tabs.splice(0).forEach((t) => t.close()));

describe('workbook cards', () => {
  it('list a preview of the first sheet, refresh it after changes, and rename without opening', async () => {
    const db = freshDatabaseName();
    const t = openTab(db);
    tabs.push(t);
    const bytes = new Uint8Array(
      readFileSync(join(__dirname, '..', '..', 'samples', 'startup-runway.xlsx')),
    );
    const { state } = await t.engine.createWorkbook({
      name: 'Runway',
      source: { fileName: 'startup-runway.xlsx', bytes },
    });
    const [card] = await t.engine.listWorkbooks();
    expect(card!.preview).toMatchObject({
      sheetName: 'Inputs',
      sheetCount: 2,
      scenarios: 1,
      versions: 1,
      scenario: 'main',
    });
    expect(card!.preview!.rows[1]).toEqual(['Starting cash', '1,200,000', '', '', '']);

    const inputs = state.sheets.find((s) => s.name === 'Inputs')!.id;
    await t.engine.setCells(inputs, [{ row: 1, col: 1, input: '900000' }]);
    await t.engine.createBranch('Lean');
    const [after] = await t.engine.listWorkbooks();
    expect(after!.preview!.rows[1]![1]).toBe('900,000');
    expect(after!.preview!.scenarios).toBe(2);

    // Another tab renames it from the home screen; nothing else changes.
    const home = openTab(db);
    tabs.push(home);
    await home.engine.renameStoredWorkbook(state.workbookId, '  Runway 2027  ');
    const [renamed] = await home.engine.listWorkbooks();
    expect(renamed).toMatchObject({ name: 'Runway 2027', updatedAt: after!.updatedAt });
    await expect(home.engine.renameStoredWorkbook(state.workbookId, ' ')).rejects.toThrow(/name/);
    await expect(home.engine.renameStoredWorkbook('missing', 'x')).rejects.toThrow(/no longer/);
  });
});
