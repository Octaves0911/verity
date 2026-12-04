# Verity: project context

A summary of everything built so far, for picking the work up in a new session. Last updated at
commit `cde6cc8` (Dec 4, 2026).

## 1. The project

- **Verity**: a browser-based, local-first spreadsheet with Git-style version control. Tagline:
  "Version control for spreadsheets. Know what changed. Prove it."
- Built for the **Kiroween 2026 hackathon** (Frankenstein category) with Kiro. Deadline per the PRD:
  **Fri Dec 4, 2026, 2:00 PM PT**. The demo video must be under 3 minutes.
- Product spec: `Ledgerline PRD Version Control for Spreadsheets.md` at the repository root.
- Repository: `/Users/octaves/Desktop/Tabrio`, an npm-workspace monorepo. **No git remote** yet.
- Owner: **Aman Kumar Mallik**, `amanmallik11091999@gmail.com`.

## 2. Working agreements

- **Commit after every task** as the owner:
  `git -c user.name="Aman Kumar Mallik" -c user.email="amanmallik11091999@gmail.com" commit`.
- **Never push** (or create a remote) without asking.
- Before calling work done, run: Prettier, ESLint, TypeScript, unit tests, the production build and
  the Playwright browser tests (see section 8).
- Follow the Kiro steering files in `.kiro/steering/` (data model, coding standards, testing, AI
  guardrails, design system, app architecture). Hook: `.kiro/hooks/core-tests-on-save.json`.
- UI labels pair plain English with Git terms: "Scenario (branch)", "Save version (commit)",
  "Compare (diff)", "Change proposals (pull requests)".
- The user's UI preferences, from feedback during the build:
  - Menus and right-click menus instead of rows of buttons.
  - No "Workbooks" button in the editor: the browser's Back button returns to the list.
  - A modern look, not "vintage"; Halloween themed.
  - The 🎃 button switches theme.
- The three `Voice*.mp3` files in the root are the user's voice-over recordings: not committed.

## 3. Stack and key decisions

| Area | Choice | Why |
| --- | --- | --- |
| Packages | npm workspaces: `core`, `app`, `mcp` | pnpm was not installed |
| App | Next.js 15, React 19, Tailwind 4, TypeScript strict | |
| Calculation | HyperFormula **3.2.0**, used only in `core/src/calc/evaluate.ts` | 4.x is proprietary; 3.2.0 is **GPL-3.0** |
| Excel I/O | SheetJS 0.20.3, vendored in `/vendor`, used only in `core/src/io/` | npm's 0.18.5 has unfixed advisories |
| Hashing | Custom synchronous SHA-256 (`core/src/sha256.ts`) | Web Crypto is async and would spread everywhere |
| Storage | IndexedDB via Dexie (`app/src/engine/persist.ts`); every edit saved before the call returns | The 1.5 s autosave once lost edits |
| Engine location | A Web Worker; the UI calls it only through the typed RPC (`getEngine()`) | The main thread never blocks |
| Grid, history graph, charts | Custom DOM grid, custom lane layout, CSS bars | Glide/React Flow/Recharts rejected (React 18 only, canvas, accessibility) |
| Fonts | Inter, Space Grotesk, JetBrains Mono via `@fontsource` (OFL), bundled | No runtime font requests |
| Browser tests | Playwright on the **installed Google Chrome** (no Chromium download) | User asked to use existing tools; `PW_CHANNEL`/`PW_EXECUTABLE` override |
| AI | Claude via a Next.js route (`/api/ai`), model `claude-haiku-5-5`, key in `ANTHROPIC_API_KEY` | Works without a key (template summaries) |

Data model essentials (see `.kiro/steering/data-model.md`):
- Rows and columns have permanent ULIDs.
- Formulas are token trees of (column ID, row ID).
- Objects are immutable and content-addressed (canonical JSON + SHA-256).
- Cells are stored bucket → row → cell; row and column order live in separate `axis` objects. Use
  `loadSheet`/`putSheet`.
- Diff, merge and revert are deterministic.

## 4. Architecture

```
core/   pure TypeScript engine (no UI, DOM or AI imports)
  canonical, sha256, ids, store (MemoryObjectStore, addRaw), types, workbook, cells, sheets
  formula/      tokenizer, parser, render, refs, translate (fill/copy)
  repo/         commits, branches, refs, reflog, integrity
  diff/         structural + cell diff by stable IDs, apply, invert
  calc/         evaluate (HyperFormula), dependencies, semantic diff, named ranges
  merge/        three-way merge, conflicts, revert
  risk/         risk detector (sign flips, typed-over formulas, large result moves)
  investigate/  blame (cellHistory), bisect
  guard/        guard rules: check, ruleOrigin
  io/           xlsx/csv import and export, reports, limits
app/    Next.js app
  src/engine/   worker, RPC, EngineService (service.ts), persistence, views:
                compare, merge-view, revert-view, proposals, scenario-compare, investigate,
                rules-view, access (roles), sharing (copy objects), preview (cards), showcase (demo)
  src/ai/       facts from the diff, redaction, grounding filter (P15), templates, server call
  src/components/  Editor, Grid, MenuBar, CommandPalette, editor-menus, ScenarioMenu, panels,
                screens (Merge, Revert, Proposals, Bisect, ScenarioCompare), dialogs, Home,
                WorkbookCard, ContextMenu, Halloween (clipart), Haunting (effects), GuidedTour
  src/lib/      grid geometry/selection/clipboard/layout, history graph, settings, skin, haunt
  e2e/          Playwright specs (+ axe.ts, menu.ts helpers)
mcp/    MCP server for agents (stdio), reusing core and the app's pure view code
```

Rules worth remembering:
- New engine calls go in `EngineApi` and `ENGINE_METHODS` (`app/src/engine/api.ts`), are
  implemented in `EngineService`, and are tested through the RPC boundary.
- UI code may only import types from `@verity/core` (an ESLint rule enforces it).
- Roles are enforced in `EngineService.write()`, not in components.
- Editor commands are defined once in `components/editor-menus.ts`; the menu bar and the command
  palette both read them.
- Colours only come from the tokens in `app/src/app/globals.css`.

## 5. Features

All built, tested and committed.

| Area | What it does |
| --- | --- |
| Editor | Cells and formulas, formats, copy/paste, fill, undo/redo, insert/delete rows and columns, freeze panes, several sheets, keyboard use |
| Menus | File, Edit, Insert, Format, Version, Tools menu bar plus undo/redo icons; **Ctrl/⌘ + K** command palette; right-click a sheet tab to rename or delete it (also Shift+F10, F2, double-click) |
| Import/export | .xlsx/.xlsm/.csv/.tsv import with a report; download .xlsx/.csv from File |
| Scenarios (branches) | Create, switch, rename, delete; unsaved changes never lost; recently deleted scenarios and discarded changes recoverable |
| Save version (commit) | Message suggested (or drafted by AI); immutable, content-addressed versions |
| History | Graph with lanes, merges, filters; open any version read-only |
| Compare (diff) | Edited vs impacted cells, colour and symbol per kind, results first, risk flags, plain-English summary |
| Merge | Three-way by stable IDs; conflict cards (original/yours/theirs or type a value); warnings need a tick |
| Undo a version (revert) | New version reversing an old one; conflicts handled like a merge |
| Compare scenarios | Key results of several scenarios side by side |
| Change proposals (pull requests) | Propose, review summary, comments pinned to cells, resolve, merge, close |
| Cell history (blame) | Every version that changed a cell; merged-in changes credited to their author |
| Find what broke it (bisect) | Check a cell ("Plan!F16 is at least 12"), binary search, shows what the culprit edited |
| Guard rules | "Every number in a range" or "the sum of a range" vs a value; checked on screen, on save, in proposals and merges; finds the version that broke a rule |
| Roles | Owner and admins can change a workbook; others are **View only** and can comment, clone and raise pull requests. Identity is the name typed on the home page: a working model, not real security |
| Clone, pull request, pull upstream | Clone to a workbook of your own; raise or update a pull request into the original (appears there as `pr/N` plus a proposal); pull the original's new versions via `upstream/main` and the merge editor |
| AI | Grounded summaries and message drafts; numbers not in the diff are removed (P15); redaction mode; templated fallback without a key |
| MCP server | `mcp/`: 11 tools (status, import, read cells, create scenario, set cells, compare, merge, history, cell history, bisect, export); agents write only to `agent/` scenarios |
| Home page | Gradient wordmark; four start tiles (Blank, sample model, **full demo**, Import); author-name field; workbook cards with sheet thumbnails, role, clone origin, ⋮ menu (Clone, Rename, Delete), search and sort |
| Full demo | **Try the full demo** builds a workbook with two weeks of history by Aman, Priya and Sam plus a clone (see section 7); clicking again offers **Start again** |
| Guided tours | Sample model tour (4 stops); full demo tour (8 stops, where each feature is) |

## 6. Design and the haunting

- **Two themes**, one design:
  - **Halloween Night** (default): deep violet-black, pumpkin orange, ghost violet, with clipart.
  - **Daylight**: clean light, no clipart.
  - The 🎃 button switches, and the theme is set before the page paints. `html[data-theme]` is
    `night` or `day`. Both are WCAG AA, checked by script and axe.
- **Motion**:
  - Pages fade (they materialise from mist in Night) and full screens rise in.
  - Side panels slide in; menus, dialogs and cards pop in over a blurred backdrop.
  - Hover lifts, candle-glow primary buttons.
- **Clipart** (Night): moon, bats, spider and web, floating ghost, jack-o'-lantern, fog, watching
  eyes that follow the pointer, a ghost peeking over hovered cards, a tombstone for an empty list.
- **The haunting**: `haunt()` in `lib/haunt.ts`, played by `HauntOverlay` in
  `components/Haunting.tsx`.

  | Event | Effect |
  | --- | --- |
  | Merge conflict | `ConflictGhost`: red-eyed and shivering, "Boo! N cells are possessed", with a "possessed" glow on undecided cards; calms ("Peace at last") and drifts away when all are decided |
  | Merge done | Bat swarm |
  | Delete | Tombstone "R.I.P. name" |
  | Restore | Ghost rises from the grave |
  | Undo a version | Colour drains and a clock spins backwards |
  | Culprit found | Lantern sweep, "Found you…" |
  | Pull request | Bat carries a sealed letter |
  | Risks | Blood drips on "Things to check" |
  | Danger dialogs | Tombstone and red glow |

- **Safety**: effects are Night only, `aria-hidden`, never catch clicks, last at most about 3 s,
  never flash more than three times a second, have no sound, and are off with reduced motion.
- Full reference: `docs/TRANSITIONS.md`. Plan: `docs/HAUNTING.md`.

## 7. The demo

- **Script**: `docs/DEMO-SCRIPT.md`. A 2:00 timeline with clicks, words and what viewers see, plus a
  preparation checklist, recovery tips and a 3-minute extension.
- **Rehearsal test**: `app/e2e/demo-script.spec.ts` performs every click of the script in order.
- **Full demo contents** (`app/src/engine/showcase.ts`):
  - Inputs and Plan sheets; runway 11 months; cash already negative in month 12.
  - Scenarios:
    - `lean-q1`: merged into main.
    - `hiring-push`: Sam's; 7 engineers at 12,000; conflicts with main on Inputs!B7 (original
      11,000, main 11,500, Sam 12,000).
    - `growth-plan`: ready to merge; fixes the broken rules.
    - `office-sublease`: deleted, recoverable.
  - An undone version ("Other hires to 9").
  - Rules: "Cash never negative" and "Runway at least 12 months" fail; "Revenue growth stays under
    10%" passes. The culprit is "New office: base costs 63,000", which took runway from 13 to 11.
  - Proposals:
    - #1 merged.
    - #2 the conflict, with comments pinned to B7.
    - #3 ready.
    - #4 from the clone.
  - The clone "Startup runway (full demo) (my clone)": its own version, pull request #4, behind the
    original, pulls cleanly.
  - People: Aman owns it; Priya and Sam are admins. Use **Guest** for a view-only demo.
- **Numbers during the script** (pinned by a unit test in `app/test/showcase.test.ts`):

  | After | Runway |
  | --- | --- |
  | Opening the demo | 11 |
  | Engineers 5 → 7 | 9 (cash negative from month 10) |
  | Merge Sam's pull request | 9 |
  | Undo "New office" | 10 (base costs back to 49,000) |

- **Before recording**:
  - Set the name to **Aman** on the home page.
  - macOS "Reduce motion" off.
  - Clear old workbooks, or use **Try the full demo → Start again**.
  - Hard-reload (⌘⇧R) any tab that was open during a rebuild.
- A deleted workbook cannot be restored (it lives only in the browser); **Start again** rebuilds
  the demo and its clone.

## 8. Running and testing

| Task | Command |
| --- | --- |
| Install | `npm install` (Node 22+; the machine has Node 26) |
| Dev server | `npm run dev --workspace app` (port 3000) |
| Production | `npm run build --workspace app`, then `cd app && npx next start -p 3000` |
| Lint / types / format | `npm run lint`, `npm run typecheck`, `npx prettier --check .` |
| Unit tests | `npm test` (core 266 + 1 skipped, app 131, mcp 5) |
| Browser tests | `cd app && npx playwright test` (72 tests; a server is started on port 3100) |
| Demo rehearsal | `cd app && npx playwright test e2e/demo-script.spec.ts` |
| Performance (100k cells) | `npm run perf --workspace core` |
| MCP server | `npm run build --workspace mcp`, then `node mcp/dist/verity-mcp.mjs --root ./models` |
| AI (optional) | `ANTHROPIC_API_KEY` in `app/.env.local` (see `.env.example`); `VERITY_AI_MODEL`, `VERITY_AI_DISABLED` |

Last full run: everything green with no retries.

## 9. Documents

| File | What it is |
| --- | --- |
| `README.md` | Features, setup, architecture, deploy notes, demo outline, limitations, licences |
| `docs/DEMO-SCRIPT.md` | The two-minute demo |
| `docs/TRANSITIONS.md` | Every effect and transition: trigger, look, length |
| `docs/HAUNTING.md` | The scary-effects plan and rules |
| `docs/KIRO.md` | Kiro write-up facts, with "To write" sections for the owner |
| `docs/CONTEXT.md` | This summary |
| `.kiro/steering/*.md` | The rules Kiro follows in this repo |

## 10. Open decisions and next steps

1. **Licence**: the LICENSE file says MIT, but HyperFormula 3.2.0 is GPL-3.0, so a deployed build
   must meet GPL terms. Undecided whether to switch the repo to GPL-3.0.
2. **Publish**: create a public GitHub repository, add it as the remote and push (only when asked),
   then deploy on Vercel (Root Directory `app`; optional `ANTHROPIC_API_KEY`).
3. **Submission**:
   - Record the video (script ready).
   - Fill the "To write" parts of `docs/KIRO.md`.
   - Devpost form, category Frankenstein.
   - Optionally add `.kiro/specs`, which would be written after the fact and must say so.
4. **Optional upgrades**: dev tools flagged by `npm audit` (Vitest 2 → newer, Next 15 → 16).
5. **Not built (PRD P1)**:
   - AI conflict suggestions; "ask the history"; natural-language guard rules.
   - Blame heat map; audit report export; protected branches.
   - Stash, cherry-pick, tags.
   - Sync between devices; real sign-in.
   - Sound effects.

## 11. Gotchas

- Prettier reformats code, so text-based patches often miss: re-read the file before editing.
- Rebuilding while a browser tab is open breaks that tab (old build files are gone):
  hard-reload it.
- Effects need Halloween Night and reduced motion off; tests run in Night by default.
- `filter` or `transform` on a page wrapper breaks `position: fixed` children; the page
  animations end on `filter: none` for that reason.
- The axe helper waits for one-off animations to finish before measuring contrast.
- Keep the `next start` process running while recording; the shell tool occasionally needs a
  retry after a long command.

## 12. Commit history

| Commit | What |
| --- | --- |
| `dd0c24d`–`03e7274` | Plan tasks 1–21: engine, merge, revert, import/export, storage and worker, editor, scenarios, history, diff and risks, merge screen, undo and recovery, scenario compare, proposals, AI layer, quality pass, submission docs |
| `fa5b3d7` | Playwright on the installed Chrome |
| `b876a72` | Cell history (blame) and bisect |
| `ffcb1ba` | MCP server |
| `0c4cc7e` | Guard rules |
| `6a38f3e`–`b1f4c64` | Light theme, first Halloween skin, landing page redesign, Workbooks button removed, clipart only |
| `b2048dd`, `6dcb6e2` | Roles, clone, pull requests, pull upstream; menu bar and command palette |
| `1f93752` | Sheet tab right-click menu |
| `6d52494` | Full demo workbook |
| `a19338a` | Redesign: Halloween Night and Daylight, new type and motion |
| `68b4602` | The haunting |
| `4b593cb` | `docs/TRANSITIONS.md` |
| `f3e0437`, `d46a0bd` | Demo script, rehearsal test, demo fitted to the script, Start again |
| `cde6cc8` | App icon |
