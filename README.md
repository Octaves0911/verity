# Verity

Version control for spreadsheets. **Know what changed. Prove it.**

Verity is a browser-based, local-first spreadsheet with Git-style history: scenarios (branches),
saved versions (commits), cell-level and formula-aware diffs, three-way merges with a conflict
editor, and change proposals (pull requests). AI explains changes but never alters data.

## Repository layout

| Path       | Purpose                                                                  |
| ---------- | ------------------------------------------------------------------------ |
| `/core`    | Pure TypeScript engine: objects, diff, merge, revert. No UI or AI imports. |
| `/app`     | Next.js web app (grid, history, diff, merge, proposals).                  |
| `/samples` | Synthetic sample workbooks (`npm run samples --workspace core` rebuilds them). |
| `/vendor`  | SheetJS 0.20.3 tarball. The npm registry copy (0.18.5) has unfixed advisories, so the fixed build is vendored as SheetJS recommends. |
| `/.kiro`   | Kiro specs, steering and hooks. Must stay tracked.                        |

## Getting started

```bash
npm install
npm test          # runs engine and app tests
npm run dev       # starts the web app at http://localhost:3000
```

## Import and export

`.xlsx`, `.xlsm`, `.csv` and `.tsv` files can be imported. Nothing in a file is run: macros are
removed and CSV text starting with `=` stays text. Anything that cannot be imported exactly
(charts, pivot tables, external links, table references, ...) is listed in the import report
instead of being dropped silently. Limits: 50 MB per file, 5 million cells, 200,000 rows per sheet.

## Status

Building the P0 vertical slice. See the PRD in the repository root for scope and priorities.

## License

MIT
