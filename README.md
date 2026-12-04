# Verity

Version control for spreadsheets. **Know what changed. Prove it.**

Verity is a browser-based, local-first spreadsheet with Git-style history. You try ideas in
scenarios (branches), save versions (commits), see exactly which cells changed and which results
moved because of them, merge scenarios with a conflict editor, undo any version, and review
changes through change proposals (pull requests). AI explains changes in plain English but never
alters data.

Built for the Kiroween 2026 hackathon (Frankenstein category): a spreadsheet engine, a
content-addressed version-control data model and an LLM explainer, joined by a deterministic
seam so the AI can describe changes but never make them.

## Features

| Area | What you can do |
| --- | --- |
| Spreadsheet | Edit cells and formulas (HyperFormula), number formats, copy/paste, fill, undo/redo, insert/delete/move rows and columns, freeze panes, several sheets, full keyboard use. |
| Import / export | `.xlsx`, `.xlsm`, `.csv`, `.tsv`. Files are parsed, never run: macros are removed, and anything that cannot be imported exactly is listed in an import report. |
| Scenario (branch) | Create, switch, rename and delete scenarios. Unsaved changes are never lost on a switch. Deleted scenarios and discarded changes can be brought back. |
| Save version (commit) | Freeze changes with a message (drafted by AI if you want). Versions are immutable and content-addressed (SHA-256). |
| History | A history graph with lanes for scenarios and merges; open any old version read-only. |
| Compare (diff) | Edited cells and the calculated cells they moved, with distinct colour **and** symbol for changed, added, removed and impacted; final results ranked first; risk flags (sign flips, formulas typed over, large moves in results). |
| Merge | Three-way merge by stable row/column IDs. Each conflict shows original, yours and theirs; pick one or type a value. Warnings must be acknowledged before merging. |
| Undo a version (revert) | Creates a new version that reverses an old one; conflicts with later work are resolved like a merge. |
| Compare scenarios | Key results of several scenarios side by side. |
| Change proposals (pull requests) | Propose merging a scenario, see what it changes, comment on cells, resolve comments, merge or close. |
| AI | A plain-English summary of every comparison and proposal, and version-message drafts. Grounded: numbers not in the diff are removed. Works without AI using fixed-wording summaries. |

## Quick start

Requirements: Node.js 22 and npm 10.

```bash
npm install
npm run dev --workspace app     # http://localhost:3000
```

Click **Try the sample model**: a synthetic startup runway model opens with a short guided tour.

### Turning on AI (optional)

AI runs through a Next.js route handler (`app/src/app/api/ai/route.ts`), so the API key stays on
the server. Copy `.env.example` to `app/.env.local` and set:

| Variable | Meaning |
| --- | --- |
| `ANTHROPIC_API_KEY` | Claude API key. Without it, the app uses its automatic summaries. |
| `VERITY_AI_MODEL` | Optional. Defaults to `claude-haiku-5-5` (small and fast, PRD §9 cost control). |
| `VERITY_AI_DISABLED` | Optional. `1` switches AI off server-wide. |

Users can also switch AI off, or hide cell values from it, under **AI settings** in the editor.

## Scripts

Run from the repository root.

| Command | What it does |
| --- | --- |
| `npm test` | Engine and app unit and property tests (Vitest + fast-check). |
| `npm run lint` / `npm run typecheck` | ESLint and TypeScript strict checks. |
| `npm run format` | Prettier. |
| `npm run build --workspace app` | Production build. |
| `npm run build --workspace app && npm run e2e --workspace app` | Browser tests (Playwright, installed Google Chrome) including axe accessibility scans. |
| `PW_CHANNEL=msedge` or `PW_EXECUTABLE=/path/to/browser` | Run the browser tests in another installed Chromium-based browser. No Playwright browser download is needed. |
| `npm run perf --workspace core` | Performance budgets including the 100,000-cell case. |
| `npm run demo:merge --workspace core` (also `demo`, `demo:semantic`, `demo:revert`, `demo:io`) | Engine demos in the terminal. |

## Architecture

```
/core     Pure TypeScript engine. No UI, DOM or AI imports.
  canonical.ts, sha256.ts   canonical JSON and synchronous SHA-256: same state, same hash
  workbook.ts, cells.ts, sheets.ts   immutable objects; cells in bucket → row → cell trees
  formula/                  formulas stored as token trees of (column ID, row ID), A1 only for display
  repo/                     commits, branches, refs, integrity checks
  diff/                     structural and cell diff by stable IDs
  calc/                     HyperFormula behind evaluate.ts; dependency graph; semantic diff
  merge/                    three-way merge, conflicts, revert
  risk/                     risk detector
  io/                       xlsx/csv import and export (vendored SheetJS)
/app      Next.js 15 + React 19
  src/engine/               Web Worker running the engine; typed RPC; IndexedDB (Dexie) storage
  src/components/           grid, history, compare, merge, proposals, dialogs
  src/ai/                   facts from the diff, redaction, grounding filter, templates, server call
  e2e/                      Playwright tests
/samples  synthetic sample workbook        /vendor  SheetJS 0.20.3 tarball
/.kiro    steering files and hooks used to build this with Kiro
```

Key decisions:

- **Stable IDs.** Rows and columns have permanent ULIDs, so inserting a row is one change, not a
  thousand, and merges line up cells by identity, not position.
- **Deterministic core, AI at the edges.** Diff, merge and revert are pure functions of the data.
  The AI receives only the computed diff (`DiffFacts`), and every number in its reply is checked
  against that diff (property P15).
- **Off the main thread.** All heavy engine work runs in a Web Worker; the UI only imports types
  from `@verity/core` (enforced by ESLint).
- **Local-first.** Workbooks live in IndexedDB. Nothing leaves the browser unless AI is on.

## Testing

- 250 engine tests and 104 app tests, including fast-check properties named after PRD §14 (P1 to
  P15). Shrunk counterexamples from real bugs are kept as regression tests.
- 38 Playwright tests cover the user flows and run axe WCAG 2.1 AA scans on the main screens.
- Performance (Node, Apple Silicon): 10,000 cells open in about 150 ms and diff + recalculation
  take about 500 ms (budget 1 s); 100,000 cells: about 1 s to open, about 2 s to diff and
  recalculate.

## Deploying (Vercel)

1. Push the repository to GitHub and import it in Vercel.
2. Set **Root Directory** to `app`. Vercel detects Next.js and installs the npm workspaces from the
   repository root (the build needs `/core`, `/samples` and `/vendor`).
3. Optionally add `ANTHROPIC_API_KEY` under Environment Variables. Without it the app is fully
   usable with automatic summaries.

## Three-minute demo

| Time | Beat | On screen |
| --- | --- | --- |
| 0:00-0:20 | Problem | A `Model_v7_FINAL_final.xlsx` email chain; nobody knows which change moved the board number. |
| 0:20-1:00 | Scenario | Try the sample model. Create the scenario "More hiring", set Engineers (Inputs!B6) from 4 to 7. Compare (diff): runway falls from 14 to 10 months, cash turns negative, with an AI summary. Save version with an AI-drafted message. |
| 1:00-1:40 | Merge | A second scenario sets Engineers to 2 and main sets it to 9. Merge: the conflict shows original, yours and theirs; choose one, tick the warnings, merge. |
| 1:40-2:20 | Review and undo | Open a change proposal, read the reviewer summary, comment on Inputs!B6, merge it. In History, undo a version and show the new reverting version. |
| 2:20-2:50 | Kiro | Steering files, the on-save hook, and the P15 counterexample that found a real grounding bug (see `docs/KIRO.md`). |
| 2:50-3:00 | Close | "Version control for the spreadsheets that run the world's money." |

## Limitations

- Blame, bisect, guard rules, MCP server and sync between devices are not built yet (PRD P1).
- The grounding filter matches figures, not meaning: an AI sentence that reuses a number from the
  diff in the wrong place (for example "month 10" when 10 is the new runway) is not caught.
- Hidden rows, charts and pivot tables are not modelled; imports list them in the report.

## Licenses

Verity's own code is under the [MIT License](LICENSE). The app depends on
[HyperFormula](https://hyperformula.handsontable.com/) 3.2.0, which is licensed under
**GPL-3.0**; a built and deployed app that bundles it must meet GPL-3.0 terms. SheetJS
Community Edition 0.20.3 (vendored in `/vendor`) is Apache-2.0.
