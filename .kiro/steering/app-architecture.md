# App architecture

- The engine runs in a Web Worker (`app/src/engine/engine.worker.ts`). UI code talks to it only through `getEngine()` (`app/src/engine/client.ts`), which returns the typed `AsyncEngine` from `app/src/engine/api.ts`.
- Do not call heavy `@verity/core` functions (evaluate, diff, merge, import, export) from components. They belong in `EngineService` (`app/src/engine/service.ts`) so the main thread never blocks. Small pure helpers (address formatting) are fine in the UI.
- Adding an engine call: add it to `EngineApi` and `ENGINE_METHODS` in `api.ts`, implement it in `EngineService`, and test it through the RPC boundary (`app/test/service.test.ts`). The worker refuses methods that are not listed.
- Everything crossing the worker boundary must be plain data (structured clone). No class instances, functions or Maps in API results.
- Storage is IndexedDB through Dexie (`app/src/engine/persist.ts`). Objects and refs are saved in one transaction. History changes are saved before the call returns; cell edits autosave after a short delay. Saves check a version number so another tab's changes are never overwritten.
- End-to-end tests (`app/e2e`, Playwright) run against the production build in the installed Chrome: `npm run build && npm run e2e --workspace app`.
- Roles are enforced in `EngineService`, not in components: calls that change a workbook go through `write()` (admin only; see `engine/access.ts`), and the UI only mirrors that (`state.access`). Clones, pull requests and pull-upstream copy objects between workbooks with `engine/sharing.ts` (hash-checked).
- The editor's commands are defined once in `components/editor-menus.ts`; the menu bar and the command palette (Ctrl or ⌘ + K) both read from it. Add new commands there, not as new header buttons.
