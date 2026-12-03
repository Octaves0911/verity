# Data model rules

- Rows and columns have permanent ULIDs. A1 addresses are a display view, never stored in cells or formulas.
- Formulas are stored as token trees referencing (column ID, row ID). Render to A1 only for display.
- All objects (cell, sheet, snapshot, commit) are immutable and content-addressed by SHA-256 over a canonical serialization (sorted keys, normalized numbers).
- Hashing is synchronous (`core/src/sha256.ts`, verified against Node crypto) so the engine stays pure and non-async. The object store interface is synchronous too; persistence loads into memory and flushes on commit.
- The same logical state must always hash identically. This is a tested invariant.
- Commits are never modified. Undo creates a new commit.
- Write all objects before moving a ref, so commits are atomic.
- `/core` is a pure TypeScript library. It must not import React, Next, DOM-only APIs (other than Web Crypto), or any AI SDK.
- Diff, merge and revert are deterministic. They never depend on timestamps or branch order.
- A sheet's row order and column order are separate `axis` objects. Always load and store sheets with `loadSheet` / `putSheet` (`core/src/sheets.ts`), never `getTyped(..., 'sheet')`. Loaded ID lists are frozen and shared: copy before changing.
- Cells are not stored as one flat map per sheet (that would copy the whole sheet on every edit). A sheet points at buckets (keyed by the last character of the row ID), buckets point at rows, rows point at cells. See `core/src/cells.ts`. Use its helpers instead of reading `sheet.buckets` directly.
- Calculation uses HyperFormula behind `core/src/calc/evaluate.ts`. Do not import `hyperformula` anywhere else. Dependencies (`calc/dependencies.ts`) are derived from our own formula trees, not from the engine.
- Persistence writes only objects reachable from commits. Intermediate working-tree edits stay in memory.
- File import and export live in `core/src/io/`. Only that folder imports `xlsx` (SheetJS). Never install `xlsx` from the npm registry: it is pinned to the vendored tarball in `/vendor`.
- Imported files are untrusted. Use `Object.defineProperty` (not assignment) for keys that come from a file, and keep the size limits in `io/report.ts`.
