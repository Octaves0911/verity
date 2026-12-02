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
| `/samples` | Synthetic sample workbooks.                                               |
| `/.kiro`   | Kiro specs, steering and hooks. Must stay tracked.                        |

## Getting started

```bash
npm install
npm test          # runs engine and app tests
npm run dev       # starts the web app at http://localhost:3000
```

## Status

Building the P0 vertical slice. See the PRD in the repository root for scope and priorities.

## License

MIT
