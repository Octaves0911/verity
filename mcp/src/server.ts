import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  AGENT_PREFIX,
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
  ToolError,
  type ToolContext,
} from './tools';

type Result = { content: Array<{ type: 'text'; text: string }>; isError?: boolean };

/** Runs a tool and turns its answer (or its refusal) into an MCP result. */
function respond(work: () => unknown): Result {
  try {
    return { content: [{ type: 'text', text: JSON.stringify(work(), null, 2) }] };
  } catch (error) {
    const message =
      error instanceof ToolError || error instanceof Error ? error.message : String(error);
    return { content: [{ type: 'text', text: message }], isError: true };
  }
}

const READ = { readOnlyHint: true, destructiveHint: false, openWorldHint: false } as const;
const WRITE = { readOnlyHint: false, destructiveHint: false, openWorldHint: false } as const;

export function createServer(ctx: ToolContext): McpServer {
  const server = new McpServer({ name: 'verity', version: '0.1.0' });

  server.registerTool(
    'status',
    {
      title: 'Repository status',
      description:
        'The scenarios (branches) in the Verity repository, their latest versions, and the sheets.',
      inputSchema: {},
      annotations: READ,
    },
    () => respond(() => status(ctx)),
  );

  server.registerTool(
    'import_file',
    {
      title: 'Import a workbook',
      description:
        'Start tracking an .xlsx, .xlsm, .csv or .tsv file (a path inside the allowed folder). Only when the repository is empty.',
      inputSchema: { path: z.string().min(1) },
      annotations: WRITE,
    },
    (args) => respond(() => importWorkbook(ctx, args)),
  );

  server.registerTool(
    'read_cells',
    {
      title: 'Read cells',
      description:
        'What is typed in and shown by a cell or range, for example "Plan!F16" or "Inputs!A2:B9", in a scenario (default: main).',
      inputSchema: { range: z.string().min(1), scenario: z.string().optional() },
      annotations: READ,
    },
    (args) => respond(() => readCells(ctx, args)),
  );

  server.registerTool(
    'create_scenario',
    {
      title: 'Create a scratch scenario',
      description: `Create a scenario (branch) for trying an idea. Its name always starts with "${AGENT_PREFIX}"; only those scenarios can be changed by an agent.`,
      inputSchema: { name: z.string().min(1).max(80), from: z.string().optional() },
      annotations: WRITE,
    },
    (args) => respond(() => createScenario(ctx, args)),
  );

  server.registerTool(
    'set_cells',
    {
      title: 'Edit cells and save a version',
      description: `Type values or formulas (starting with "=") into cells of an "${AGENT_PREFIX}" scenario and save them as one version with a message. Returns what changed and which results moved.`,
      inputSchema: {
        scenario: z.string().min(1),
        edits: z
          .array(z.object({ cell: z.string().min(1), input: z.string().max(10_000) }))
          .min(1)
          .max(200),
        message: z.string().min(1).max(200),
      },
      annotations: WRITE,
    },
    (args) => respond(() => setCellsTool(ctx, args)),
  );

  server.registerTool(
    'compare',
    {
      title: 'Compare two scenarios',
      description:
        'What differs between two scenarios: edited cells, the calculated results that moved (final results first), and warnings, with a plain-English summary.',
      inputSchema: { from: z.string().min(1), to: z.string().min(1) },
      annotations: READ,
    },
    (args) => respond(() => compare(ctx, args)),
  );

  server.registerTool(
    'merge',
    {
      title: 'Merge into a scratch scenario',
      description: `Merge one scenario into an "${AGENT_PREFIX}" scenario. Merging into main is left to a person in the app. Conflicts are reported, not resolved.`,
      inputSchema: { from: z.string().min(1), into: z.string().min(1) },
      annotations: WRITE,
    },
    (args) => respond(() => mergeTool(ctx, args)),
  );

  server.registerTool(
    'history',
    {
      title: 'Version history',
      description: 'Saved versions of a scenario, newest first.',
      inputSchema: {
        scenario: z.string().optional(),
        limit: z.number().int().min(1).max(200).optional(),
      },
      annotations: READ,
    },
    (args) => respond(() => history(ctx, args)),
  );

  server.registerTool(
    'cell_history',
    {
      title: 'Who changed this cell (blame)',
      description:
        'Every saved version that changed a cell, newest first, with author, message, and what it was before and after.',
      inputSchema: { cell: z.string().min(1), scenario: z.string().optional() },
      annotations: READ,
    },
    (args) => respond(() => cellHistoryTool(ctx, args)),
  );

  server.registerTool(
    'bisect',
    {
      title: 'Find what broke it (bisect)',
      description:
        'Find the first version between a good one and a bad one (default: the latest) where a cell check fails, for example Plan!F16 >= 12.',
      inputSchema: {
        cell: z.string().min(1),
        op: z.enum(['>=', '>', '<=', '<', '=', '!=', 'no-error']),
        value: z.string().optional(),
        good: z.string().min(1).describe('A version hash where the check passes'),
        bad: z.string().optional(),
        scenario: z.string().optional(),
      },
      annotations: READ,
    },
    (args) => respond(() => bisectTool(ctx, args)),
  );

  server.registerTool(
    'export_file',
    {
      title: 'Export a scenario',
      description:
        'Write a scenario as .xlsx (or its first sheet as .csv) to a path inside the allowed folder, for example to open it in the Verity app.',
      inputSchema: { path: z.string().min(1), scenario: z.string().optional() },
      annotations: WRITE,
    },
    (args) => respond(() => exportWorkbook(ctx, args)),
  );

  return server;
}
