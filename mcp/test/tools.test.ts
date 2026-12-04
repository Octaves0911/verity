import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createServer } from '../src/server';
import {
  bisectTool,
  cellHistoryTool,
  compare,
  createScenario,
  exportWorkbook,
  history,
  importWorkbook,
  mergeTool,
  readCells,
  setCellsTool,
  status,
  type ToolContext,
} from '../src/tools';

const SAMPLE = join(__dirname, '..', '..', 'samples', 'startup-runway.xlsx');
let ctx: ToolContext;

beforeEach(() => {
  const root = mkdtempSync(join(tmpdir(), 'verity-mcp-'));
  copyFileSync(SAMPLE, join(root, 'model.xlsx'));
  let time = 1_700_000_000_000;
  ctx = { root, repoDir: join(root, '.verity'), now: () => (time += 1000) };
});
afterEach(() => rmSync(ctx.root, { recursive: true, force: true }));

describe('MCP tools', () => {
  it('imports, branches, edits a scratch scenario and compares it with main', () => {
    expect(status(ctx)).toEqual({ initialized: false, scenarios: [] });
    expect(importWorkbook(ctx, { path: 'model.xlsx' }).sheets).toEqual(['Inputs', 'Plan']);
    expect(readCells(ctx, { range: 'Inputs!A6:B6' }).cells).toEqual([
      { cell: 'Inputs!A6', input: 'Engineers', value: 'Engineers' },
      { cell: 'Inputs!B6', input: '4', value: '4' },
    ]);

    expect(createScenario(ctx, { name: 'more hiring' }).scenario).toBe('agent/more hiring');
    const edited = setCellsTool(ctx, {
      scenario: 'agent/more hiring',
      edits: [{ cell: 'Inputs!B6', input: '7' }],
      message: 'Hire three more engineers',
    });
    expect(edited.summary).toContain('Engineers (Inputs!B6) went from 4 to 7');
    expect(edited.results[0]).toMatchObject({ ref: 'Plan!F16', before: '14', after: '10' });

    const diff = compare(ctx, { from: 'main', to: 'agent/more hiring' });
    expect(diff.summary).toContain('Runway (months) (Plan!F16) moves from 14 to 10');
    expect(diff.warnings.length).toBeGreaterThan(0);
    // Main is untouched, and the repository was saved to disk.
    expect(readCells(ctx, { range: 'Inputs!B6' }).cells[0]!.value).toBe('4');
    expect(readCells(ctx, { range: 'B6', scenario: 'agent/more hiring' }).cells[0]!.value).toBe(
      '7',
    );
    expect(existsSync(join(ctx.repoDir, 'repository.json'))).toBe(true);
    expect(history(ctx, { scenario: 'agent/more hiring' }).versions[0]).toMatchObject({
      message: 'Hire three more engineers',
      author: 'Agent (MCP)',
    });
  });

  it('never writes to main or other people’s scenarios, nor outside the folder', () => {
    importWorkbook(ctx, { path: 'model.xlsx' });
    expect(() =>
      setCellsTool(ctx, { scenario: 'main', edits: [{ cell: 'B6', input: '1' }], message: 'x' }),
    ).toThrow(/only change scenarios starting with "agent\/"/);
    createScenario(ctx, { name: 'idea' });
    expect(() => mergeTool(ctx, { from: 'agent/idea', into: 'main' })).toThrow(/agent\//);
    expect(() => importWorkbook(ctx, { path: '../outside.xlsx' })).toThrow(/inside/);
    expect(() => exportWorkbook(ctx, { path: '/etc/verity.xlsx' })).toThrow(/inside/);
    expect(() => importWorkbook(ctx, { path: 'model.xlsx' })).toThrow(/already has a workbook/);
  });

  it('a bad edit leaves nothing behind', () => {
    importWorkbook(ctx, { path: 'model.xlsx' });
    createScenario(ctx, { name: 'try' });
    expect(() =>
      setCellsTool(ctx, {
        scenario: 'agent/try',
        edits: [
          { cell: 'Inputs!B6', input: '9' },
          { cell: 'Inputs!B7', input: '=SUM(' },
        ],
        message: 'Broken',
      }),
    ).toThrow(/Inputs!B7/);
    expect(readCells(ctx, { range: 'Inputs!B6', scenario: 'agent/try' }).cells[0]!.value).toBe('4');
    expect(history(ctx, { scenario: 'agent/try' }).versions).toHaveLength(1);
  });

  it('merges scratch scenarios, finds what broke a result, and shows who changed a cell', () => {
    importWorkbook(ctx, { path: 'model.xlsx' });
    createScenario(ctx, { name: 'a' });
    createScenario(ctx, { name: 'b' });
    const good = history(ctx, {}).versions[0]!.version;
    for (const v of ['5', '6', '7'])
      setCellsTool(ctx, {
        scenario: 'agent/a',
        edits: [{ cell: 'Inputs!B6', input: v }],
        message: `Engineers to ${v}`,
      });
    const merged = mergeTool(ctx, { from: 'agent/a', into: 'agent/b' });
    expect(merged.status).toBe('fast-forward');

    const found = bisectTool(ctx, {
      scenario: 'agent/b',
      cell: 'Plan!F16',
      op: '>=',
      value: '12',
      good,
    });
    expect(found.status).toBe('found');
    expect(found.firstBad?.message).toBe('Engineers to 6');
    expect(found.edited).toEqual([
      { cell: 'Inputs!B6', label: 'Engineers', before: '5', after: '6' },
    ]);

    const blame = cellHistoryTool(ctx, { cell: 'Inputs!B6', scenario: 'agent/b' });
    expect(blame.changes.map((c) => [c.message, c.before, c.after])).toEqual([
      ['Engineers to 7', '6', '7'],
      ['Engineers to 6', '5', '6'],
      ['Engineers to 5', '4', '5'],
      ['Start tracking model.xlsx', '', '4'],
    ]);

    const out = exportWorkbook(ctx, { path: 'out.xlsx', scenario: 'agent/b' });
    expect(readFileSync(out.path).subarray(0, 2).toString()).toBe('PK');
  });
});

describe('the MCP server', () => {
  it('lists the tools and answers calls over the protocol, with refusals as errors', async () => {
    const server = createServer(ctx);
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await server.connect(serverSide);
    const client = new Client({ name: 'test', version: '1.0.0' });
    await client.connect(clientSide);

    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(
      [
        'bisect',
        'cell_history',
        'compare',
        'create_scenario',
        'export_file',
        'history',
        'import_file',
        'merge',
        'read_cells',
        'set_cells',
        'status',
      ].sort(),
    );
    expect(tools.find((t) => t.name === 'compare')!.annotations?.readOnlyHint).toBe(true);

    const imported = await client.callTool({
      name: 'import_file',
      arguments: { path: 'model.xlsx' },
    });
    expect(imported.isError).toBeFalsy();
    const refused = await client.callTool({
      name: 'set_cells',
      arguments: { scenario: 'main', edits: [{ cell: 'B6', input: '1' }], message: 'x' },
    });
    expect(refused.isError).toBe(true);
    const read = await client.callTool({ name: 'read_cells', arguments: { range: 'Plan!F16' } });
    const text = (read.content as Array<{ text: string }>)[0]!.text;
    expect(JSON.parse(text).cells[0].value).toBe('14');
    await client.close();
  });
});
