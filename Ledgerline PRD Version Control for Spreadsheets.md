# Verity PRD: Version Control for Spreadsheets

Nov 27, 2026 · @Aman Kumar Mallik

## 1. Executive summary

Verity is a spreadsheet with built-in version control: branches, commits, cell-level diffs, three-way merges, blame and bisect, plus AI that explains what changed and why the numbers moved. It is built for the Kiroween 2026 hackathon (Frankenstein category) using Kiro.

**One-line pitch:** Code has had version control for 20 years; the spreadsheets that run the world's money still ship as "Model\_v7\_FINAL\_final.xlsx".

**The stitch (Frankenstein angle):** a 1979-era spreadsheet engine, a distributed version-control data model, and an LLM explainer, joined by a deterministic seam so the AI can describe changes but never alter them.

| Item | Decision |
| --- | --- |
| Working name | Verity, tagline “Know what changed. Prove it.” (alternatives considered: Ledgerline, Forkcell, Sheetwright). Avoid "Git" in the product name; say "Git-style" in descriptions. |
| Category | Frankenstein |
| Primary audience | Finance teams, startup founders, analysts, auditors |
| Core promise | Every change to a model is attributable, reviewable, reversible and explainable |
| Bonus targets | Best Demo, Bonus Blog Prize, Social Blitz, Best Startup Project (if the founder criteria apply), Best Kiro Crew App (optional) |
| Submission deadline | Friday, December 4, 2026, 2:00 PM Pacific (Dec 5, 3:30 AM IST) |

## 2. Problem and opportunity

Spreadsheets carry real financial decisions but have no reliable history, review or rollback. Teams email files, rename them "final\_v3", and discover errors only after a decision was made.

**Pain points today**

- **No attribution.** When a total breaks, nobody can say who changed which cell, when, or why.
- **No safe experimentation.** Testing "what if we hire three more people" means duplicating the whole file, and merging the result back by hand.
- **No real review.** Reviewers eyeball whole sheets and miss a hardcoded number sitting where a formula used to be.
- **Silent errors.** Broken ranges, overwritten formulas, hidden rows and unit mistakes spread unnoticed through dependent cells.
- **Conflicting copies.** Two people edit two copies, and reconciling them is manual and error-prone.
- **Weak audit trail.** Auditors and investors ask for change history that the file format cannot provide.

**Why existing tools fall short**

- Built-in version history in office suites is a linear list of file snapshots, not branches, merges or semantic diffs.
- Text-based Git diffs of .xlsx files are meaningless, because the format is zipped XML.
- Row insertions shift every address below them, so address-based diffing reports false changes.

**Opportunity:** a purpose-built content-addressed history for tabular data, with stable row and column identities, gives spreadsheets the same safety net software teams take for granted.

## 3. Target users and personas

The primary user is a finance or operations person who owns a model that others depend on. Four personas drive the requirements.

| Persona | Context | Job to be done | Key features |
| --- | --- | --- | --- |
| Startup founder / FP&A analyst (primary) | Owns the runway and hiring model, tests scenarios weekly | Compare scenarios side by side and merge the winner without breaking the model | Branches, semantic diff, scenario compare, merge |
| Reviewer / finance lead | Approves changes before numbers go to the board | See exactly what changed and its downstream impact | Pull requests, comments, approvals, risk flags |
| Auditor / compliance officer | Needs a defensible change history | Prove who changed what, when and why | Blame, tamper-evident log, audit export |
| Collaborator / contractor | Edits a section of the model for a short time | Make changes safely without overwriting others | Branch isolation, conflict resolution, permissions |

**Secondary users:** researchers tracking datasets, grant managers, teachers distributing spreadsheet assignments, and small-business owners.

**Out-of-scope users for v1:** people needing real-time Google-Docs-style co-editing of a single live sheet (see non-goals).

## 4. Goals, non-goals and success metrics

Success means a judge can watch one model go from upload to a safe, explained merge in under three minutes, and trust the result.

**Goals**

1. Give any spreadsheet a full, tamper-evident history with branches and merges.
2. Make diffs semantic: show changed cells, changed formulas and the downstream numbers that moved.
3. Make merges safe: never silently drop or corrupt an edit, and surface every real conflict.
4. Use AI only to explain and suggest, keeping all diff and merge logic deterministic.
5. Demonstrate deep, varied use of Kiro (specs, steering, hooks, MCP, property-based testing).
6. Ship a polished, deployed, accessible product, not a proof of concept.

**Non-goals (v1)**

- Real-time multi-cursor co-editing of one live sheet.
- Full Excel feature parity (pivot tables, macros, charts, conditional formatting).
- Replacing Excel or Google Sheets as the primary authoring tool; Verity imports and exports them.
- Server-side multi-tenant billing and enterprise SSO.

**Success metrics**

| Metric | Target |
| --- | --- |
| Demo completes upload to merge in the video | Under 3:00, no cuts needed to hide failures |
| Semantic diff accuracy on a 10,000-cell test model | 100% of changed cells reported; 0 false positives after row insertions |
| Merge safety (property tests) | 0 silently dropped non-conflicting edits over 10,000 random cases per property |
| Diff + recalculation time, 10,000 cells | Under 1 second in the browser |
| Bisect on a 200-commit history | Under 2 seconds, at most 8 recalculations |
| Round-trip import/export fidelity (values and formulas) | 100% on the supported feature set |
| Accessibility | Keyboard-operable core flows; WCAG AA contrast |
| Kiro features demonstrably used | At least 6 of the 8 areas listed on the hackathon page |

## 5. Product principles

Five principles settle design arguments before they start.

1. **Deterministic core, AI at the edges.** Diff, merge, blame and bisect are pure functions of the data. AI explains, summarizes and suggests; a human approves every AI-proposed change.
2. **Identity over address.** Rows and columns have permanent IDs. A1-style addresses are a view, never the source of truth.
3. **Immutable history.** Commits are never modified; "undo" creates a new commit. History is hash-linked and verifiable.
4. **Show the impact, not just the edit.** A diff that says B4 changed is incomplete. Verity also says what B4's change did to the totals.
5. **Familiar on both sides.** Spreadsheet users should feel at home in the grid; developers should recognise the Git vocabulary. Plain-English labels sit beside every Git term.

## 6. Core concepts and data model

The data model is a small content-addressed object store: every object is identified by the hash of its contents, so identical data is stored once and history is tamper-evident.

| Object | Contents | Notes |
| --- | --- | --- |
| Row ID / Column ID | Permanent random identifiers (for example ULIDs) | Created when a row or column is added; never reused. A1 addresses are computed from current order. |
| Cell | Value or formula, value type, optional number format, optional note | Keyed by (sheet ID, row ID, column ID). Formulas store references as IDs, not addresses. |
| Sheet | Name, ordered list of row IDs, ordered list of column IDs, sparse cell map | Order lists are what make insert, delete and move cheap to diff. |
| Snapshot (tree) | Map of sheet IDs to sheet hashes, plus named ranges and workbook settings | One snapshot represents the whole workbook at a point in time. |
| Commit | Snapshot hash, parent hash(es), author, timestamp, message, optional AI summary, optional signature | A merge commit has two parents. |
| Ref (branch / tag) | Name pointing to a commit hash | Branches move; tags do not. |
| HEAD | Current branch or detached commit | Per user and per workbook. |
| Stash entry | Uncommitted working changes, saved as a private snapshot | Per user. |
| Review (pull request) | Source branch, target branch, status, comments, approvals | Stored beside the repo, not in the commit graph. |
| Audit event | Hash-chained record of repository actions | Supports the tamper-evident log and export. |

**Formula storage.** A formula such as `=B4*C2` is stored as a token tree that refers to (column ID, row ID) pairs. It is rendered back to A1 notation for display. This is what keeps formulas correct when rows are inserted, deleted or reordered on another branch.

**Working copy.** Edits accumulate in an uncommitted working tree on top of HEAD. Commit freezes the working tree into a snapshot. Autosave keeps the working tree safe without creating commits.

**Structural sharing.** A commit that edits three cells writes three new cell objects, a new sheet object and a new snapshot; everything else is reused by hash. This keeps storage small and diffs fast.

**Content hashing.** SHA-256 over a canonical serialization (sorted keys, normalized numbers). Canonical serialization is a tested invariant: the same logical state must always hash identically.

## 7. Functional requirements: Git-style version control

Priorities: **P0** = required for the demo, **P1** = strong differentiator, **P2** = stretch. Every feature gets a plain-English label next to its Git name (shown in brackets).

| ID | Feature | Requirement | Priority |
| --- | --- | --- | --- |
| VC-01 | Init ("Start tracking") | Import .xlsx or .csv, or start blank, and create the initial commit with row and column IDs assigned. | P0 |
| VC-02 | Commit ("Save version") | Freeze the working tree into a commit with message, author and timestamp. Block empty commits. Offer an AI-drafted message the user can edit. | P0 |
| VC-03 | Log / history graph | Visual commit graph with branches, merges and tags; filter by author, date range, branch or cell. | P0 |
| VC-04 | Branch ("Scenario") | Create, rename, delete and list branches. Show ahead/behind counts against the default branch. | P0 |
| VC-05 | Switch / checkout | Switch branches or open any commit read-only (detached view). Warn on uncommitted changes and offer commit, stash or discard. | P0 |
| VC-06 | Diff | Cell-level diff between any two commits, branches or the working tree: added, removed, changed values, changed formulas, moved rows/columns, renamed sheets. | P0 |
| VC-07 | Semantic diff | Recalculate both sides and list downstream cells whose computed values changed, with absolute and percentage deltas, sorted by impact. | P0 |
| VC-08 | Merge | Three-way merge against the nearest common ancestor. Auto-merge non-overlapping edits; stop on true conflicts. Fast-forward when possible. | P0 |
| VC-09 | Conflict resolution | Per-cell and per-structure conflict UI showing base, ours and theirs; accept either, edit manually, or apply an AI suggestion the user approves. Merge cannot complete until all conflicts are resolved. | P0 |
| VC-10 | Revert ("Undo a version") | Create a new commit that inverts a chosen commit. Detect and report when later edits make the inversion conflict. | P0 |
| VC-11 | Blame ("Who changed this?") | Click any cell to see its last author, commit, date and message, plus a full per-cell history timeline. Heat-map view shades cells by recency or author. | P1 |
| VC-12 | Bisect ("Find what broke it") | User marks a good commit and a bad commit and names a check (a cell, a rule or a formula test). Binary search recalculates midpoints until the first bad commit is found. | P1 |
| VC-13 | Cherry-pick | Apply a single commit's changes onto the current branch, with conflict handling. | P1 |
| VC-14 | Stash ("Set aside") | Park uncommitted changes and restore them later. Multiple named stashes. | P1 |
| VC-15 | Tags and releases | Name important commits ("Board-Q3-final"). Tags are immutable and can carry notes. | P1 |
| VC-16 | Reset / restore | Restore a single cell, range, sheet or the whole workbook to any earlier version, creating a new commit. | P1 |
| VC-17 | Reflog ("Recover lost work") | Record every movement of HEAD and branches so deleted branches and discarded work can be recovered for 30 days. | P1 |
| VC-18 | Rebase (linear history) | Replay a branch's commits on top of the latest target branch. | P2 |
| VC-19 | Remote push / pull | Sync a repository between two browser sessions or devices through a lightweight sync server. | P2 |
| VC-20 | Fork / clone | Duplicate a repository with its full history. | P2 |
| VC-21 | Submodule-style links | Reference another workbook's tagged version as a read-only input. | P2 |
| VC-22 | Hooks ("Rules on save") | User-defined checks that run before a commit or merge (for example, "balance must equal zero"). | P1 |

**Acceptance criteria for the P0 core**

- Committing, switching branches and diffing never alter the values or formulas of any cell that was not edited.
- Inserting, deleting or moving rows and columns on one branch produces no false diffs for untouched cells.
- A merge of a branch with its own ancestor is a no-op; merging the same branch twice is idempotent.
- Every destructive action (delete branch, discard changes, hard restore) asks for confirmation and is recoverable through reflog or revert.

## 8. Functional requirements: spreadsheet-native features beyond Git

Git was built for text. These features exist because spreadsheets are grids of formulas, and they are where Verity pulls ahead of a plain port of Git.

| ID | Feature | Requirement | Priority |
| --- | --- | --- | --- |
| SX-01 | Spreadsheet grid editor | Editable grid with formulas, number formats, copy/paste, fill-down, undo/redo, freeze panes, keyboard navigation. Virtualized rendering for 100,000+ cells. | P0 |
| SX-02 | Formula engine | Recalculation through HyperFormula (or equivalent) supporting the common function set (SUM, IF, VLOOKUP/XLOOKUP, INDEX/MATCH, date and financial functions). | P0 |
| SX-03 | Import / export | Import .xlsx and .csv with formulas preserved; export current state or any commit as .xlsx or .csv. Report unsupported features instead of dropping them silently. | P0 |
| SX-04 | Impact analysis | Click any cell to see its precedents and dependents as a graph, and highlight everything affected by a pending change. | P0 |
| SX-05 | Scenario compare | Place 2 to 4 branches side by side on chosen output cells (runway, revenue, margin) with a chart of the differences. | P0 |
| SX-06 | Structural diff | Detect inserted, deleted, moved and renamed rows, columns and sheets, and report them as structure changes rather than mass cell edits. | P0 |
| SX-07 | Formula-aware diff | Show formula changes as expressions (old vs new), and flag when a formula was replaced by a hardcoded value or the reverse. | P0 |
| SX-08 | Risk detector | Rule-based scan of each diff for hardcoded overwrites, broken or shrunk ranges, new hidden rows, circular references, unit or sign flips, and large unexplained deltas. | P0 |
| SX-09 | Invariants ("Guard rules") | Declarative rules such as "cash >= 0 in every month" or "allocations sum to 100%". Checked on every commit, merge and PR. Failures list the offending cells and the commit that introduced them. | P1 |
| SX-10 | Invariant proof mode | Use a solver (Z3) to prove an invariant holds for all inputs in stated ranges, or return a counterexample set of inputs. | P2 |
| SX-11 | Sensitivity view | Vary an input over a range on a branch and chart the effect on an output, without committing. | P1 |
| SX-12 | What-if sandbox | Temporary edits that recalculate live and are discarded unless committed. | P1 |
| SX-13 | Cell comments and notes | Threaded comments anchored to a cell ID that survive row moves and appear in diffs and PRs. | P1 |
| SX-14 | Named ranges and data validation | Preserved through commits, diffs and merges; changes to them appear as diff entries. | P1 |
| SX-15 | Time-travel slider | Scrub through history and watch the grid and key outputs change commit by commit. | P1 |
| SX-16 | Visual diff overlay | Color-coded grid view (added, removed, changed, impacted) with a toggle between side-by-side and inline. | P0 |
| SX-17 | Data lineage tags | Mark input cells as sourced from a document or system (for example, "from bank export 2026-10-31") and flag stale sources. | P2 |
| SX-18 | Templates | Start from sample models: startup runway, grant budget, household budget, project cost tracker. | P1 |
| SX-19 | Large-file mode | Chunked diffing and lazy loading for sheets above 250,000 cells. | P2 |
| SX-20 | Audit report export | One-click PDF or HTML report: change history, approvals, guard-rule results and risk flags for a date range. | P1 |

## 9. AI features and guardrails

AI explains and suggests; it never changes a repository on its own. Every AI output is labeled as AI-generated, and every change it proposes needs a human click.

| ID | Feature | What it does | Priority |
| --- | --- | --- | --- |
| AI-01 | Commit message drafting | Reads the diff and proposes a one-line message and a short body. | P0 |
| AI-02 | Diff narration | Turns a semantic diff into plain English: "Hiring plan raised by 3 people; monthly burn +$31k; runway falls from 14 to 11 months." | P0 |
| AI-03 | Conflict suggestions | For each conflict, proposes a resolution with reasoning; the user accepts, edits or rejects. | P1 |
| AI-04 | Risk explanations | Explains each risk-detector flag and how to fix it. | P1 |
| AI-05 | Ask the history | Natural-language questions answered from commit data: "Who changed rent assumptions in October and why?" Answers cite commit IDs and cells. | P1 |
| AI-06 | Agent control via MCP | An MCP server exposes branch, edit, diff, merge and revert as tools so an agent can run "create a scenario with rent +8% and compare runway". | P1 |
| AI-07 | Natural-language guard rules | Translate "cash can never go negative" into a declarative invariant the user reviews before saving. | P1 |
| AI-08 | PR summaries | Generate a reviewer-friendly summary of a pull request with the top impacted outputs. | P1 |
| AI-09 | Voice commands | Speak a what-if ("what happens if rent goes up 8 percent?") and see the result on a temporary branch. | P2 |
| AI-10 | Photo-to-sheet import | Convert a photo of a paper ledger into a first commit, with low-confidence cells flagged. | P2 |

**Guardrails**

- **Grounded.** Prompts contain only the computed diff and cited cells. Numbers in AI text are checked against the diff; any number that does not match is removed or flagged.
- **No silent writes.** AI cannot commit, merge or revert without user approval, including through the MCP server (writes run on a scratch branch by default).
- **Privacy controls.** A setting disables AI entirely, and a redaction option masks cell values before they leave the device. Demo data is synthetic.
- **Graceful degradation.** If the AI service is unavailable, every non-AI feature still works and templated summaries replace narration.
- **Cost control.** Cache narrations by diff hash; use a small, fast model for messages and a stronger model only for conflict suggestions.

## 10. Collaboration, review and governance

Collaboration happens through branches and reviews rather than shared live editing, which keeps every change attributable.

| ID | Feature | Requirement | Priority |
| --- | --- | --- | --- |
| CO-01 | Pull requests ("Change proposals") | Propose merging a branch. Reviewers see the semantic diff, risk flags, guard-rule results and an AI summary. | P0 |
| CO-02 | Review comments | Comment on a cell, a row, a formula change or the whole proposal. Threads can be resolved. | P0 |
| CO-03 | Approvals | Required approvals before merge; a reviewer's approval is invalidated when new commits change the diff. | P1 |
| CO-04 | Protected branches | Mark a branch (for example, "main") so changes land only by approved merge; guard rules must pass. | P1 |
| CO-05 | Roles and permissions | Owner, Editor, Reviewer, Viewer. Reviewers can comment and approve but not commit. | P1 |
| CO-06 | Share links | Read-only share link for a commit, tag or PR, safe to send to a board member or auditor. | P1 |
| CO-07 | Activity feed | Chronological feed of commits, merges, comments and approvals. | P1 |
| CO-08 | Notifications | In-app notifications and optional email digests for review requests and mentions. | P2 |
| CO-09 | Presence | Show who is viewing the workbook or a branch. | P2 |
| CO-10 | Audit log | Hash-chained log of every repository action; export as CSV or PDF; verify-integrity button. | P1 |
| CO-11 | Signed commits | Optional signing so authorship of important commits is provable. | P2 |
| CO-12 | Two-tab remote demo | Push and pull between two browser sessions to show distributed workflow in the video. | P2 |

**Review flow:** author creates a branch, edits, opens a change proposal; reviewers comment and approve; guard rules and risk detector run automatically; the author merges; the merge commit records the approvers.

## 11. UX and design

The interface should feel like a spreadsheet that grew a history panel, not like a developer tool with a grid bolted on. Judges score Design on whether it is a complete, coherent product, so empty states, errors and onboarding are in scope.

**Main screens**

| Screen | Purpose | Key elements |
| --- | --- | --- |
| Home / workbooks | Start or reopen a workbook | Import drop zone, templates, recent workbooks, sample data button |
| Workbook editor | Edit the working copy | Grid, formula bar, branch switcher, commit button, status bar (uncommitted changes), impact side panel |
| History | Understand the past | Commit graph, filters, commit detail, time-travel slider, tags |
| Diff view | See what changed | Inline and side-by-side modes, color-coded cells, impacted-cells list, AI narration, risk flags |
| Merge / conflict | Resolve conflicts | Three-pane base / ours / theirs, per-conflict resolver, AI suggestion, progress counter |
| Blame / cell history | Trace a cell | Heat-map toggle, cell timeline, jump to commit |
| Bisect | Find a breaking commit | Good/bad pickers, check selector, step-by-step narrowing, result card |
| Change proposals | Review work | Proposal list, diff, comments, approvals, guard-rule results |
| Scenarios | Compare outcomes | Branch picker, output-cell selector, comparison chart and table |
| Settings | Control behavior | AI toggle and redaction, guard rules, roles, export, theme |

**Key user flows**

1. **First run:** open the app, click "Try the sample model", see a populated workbook with a short guided tour.
2. **Scenario flow:** create a branch, edit hiring assumptions, see live impact, commit with an AI-drafted message.
3. **Merge flow:** merge two branches, hit a conflict, resolve it with the three-pane view, finish with a merge commit.
4. **Investigation flow:** a total looks wrong, run bisect, land on the offending commit, open blame, revert.
5. **Review flow:** open a change proposal, read the AI summary, comment on a cell, approve and merge.

**Visual identity**

- A calm, precise ledger aesthetic: warm paper tones, a monospaced figure font for numbers, and one accent color for "changed".
- Diff colors are semantic and color-blind safe (changed, added, removed, impacted each have a distinct color and a distinct icon or pattern, never color alone).
- Light and dark themes. An optional "haunted" Halloween skin (ghosted deleted cells, cobweb empty states) can add seasonal charm, but it is a skin, not the product's identity.
- Plain-language labels beside Git terms, for example "Scenario (branch)" and "Save version (commit)".

**Accessibility and usability**

- Every core action is reachable by keyboard; the grid supports screen-reader row and column announcements.
- Visible focus states, WCAG AA contrast, reduced-motion support.
- Empty, loading and error states are designed for every screen. Destructive actions have confirmation and undo.
- Responsive layout: full features on desktop; read-only history, diff and review views on tablet and phone.

## 12. Technical architecture and stack

The whole version-control engine is a pure TypeScript library that runs in the browser, so the core product works offline and the demo cannot be broken by a network failure.

&#91;embedded content: system architecture · 1 local engine, 4 optional services\]

The engine knows nothing about the UI or the AI. The UI, the MCP server and any sync layer call the same engine API, which keeps behavior identical everywhere and makes the engine easy to property-test.

**Recommended stack** (swap any layer for the one you know best)

| Layer | Choice | Why |
| --- | --- | --- |
| Web app | Next.js (React), TypeScript, Tailwind | Fast to build and deploy; strong typing for the engine boundary |
| Grid | Glide Data Grid or AG Grid Community | Virtualized rendering for large sheets |
| Formula engine | HyperFormula | Dependency graph and a large function library; runs in the browser |
| Import / export | SheetJS | Reads and writes .xlsx and .csv |
| Hashing | Web Crypto SHA-256 | No dependency; canonical serialization tested by properties |
| Local storage | IndexedDB via Dexie | Large, structured, offline storage |
| History graph | React Flow or D3 | Branch and merge visualization |
| Charts | Recharts | Scenario comparison and sensitivity views |
| Background work | Web Workers | Keeps diff, merge and recalculation off the UI thread |
| Optional server | Node (Fastify) or Next.js route handlers; SQLite or Postgres | Sync, roles, share links, AI proxy |
| AI | Claude API (small model for messages and narration, stronger model for conflicts) or Amazon Bedrock | Structured output keeps summaries grounded |
| Agent interface | TypeScript MCP SDK | Exposes engine operations as tools |
| Proof mode (P2) | Z3 compiled to WebAssembly | Proves guard rules or returns counterexamples |
| Testing | Vitest, fast-check, Playwright, axe | Unit, property, end-to-end and accessibility coverage |
| CI and hosting | GitHub Actions; Vercel for the app; Fly.io or Render for the server | Visible passing tests and a live demo URL |

**Repository layout**

```text
/core         pure engine: objects, diff, merge, blame, bisect (no UI imports)
/app          Next.js web app
/mcp-server   MCP tools over the engine
/server       optional sync and AI proxy
/samples      synthetic workbooks (runway, grant budget, household)
/.kiro        specs, steering, hooks (never gitignored)
LICENSE       MIT
README.md     setup, architecture, demo script
```

**Engine API (illustrative):** `init`, `commit`, `branch`, `switch`, `diff`, `merge`, `revert`, `blame`, `bisect`, `cherryPick`, `stash`, `tag`, `restore`, `evaluateGuardRules`. Each is a pure function over immutable objects plus a ref update, which is what makes the property tests simple to write.

## 13. Diff and three-way merge design

The merge works on stable IDs in three layers, structure first and cells second, so row and column changes never masquerade as thousands of cell edits.

**Diff algorithm**

1. **Sheet level.** Compare sheet IDs: added, removed, renamed, reordered.
2. **Axis level.** For each sheet, compare the ordered row ID list and column ID list using a longest-common-subsequence pass. Inserted, deleted and moved IDs become structure changes.
3. **Cell level.** For every (row ID, column ID) present on either side, compare cell objects by hash. Report value changes, formula changes (as token trees), format changes and notes.
4. **Semantic layer.** Recalculate both snapshots with the formula engine; compare computed values of all cells, then rank changed outputs by absolute and relative delta and by dependency depth from the edited cells.

**Three-way merge**

1. Find the nearest common ancestor commit (lowest common ancestor in the commit graph; if several exist, merge them recursively).
2. Compute diff(base, ours) and diff(base, theirs).
3. Merge axis orderings: apply both sets of insertions, deletions and moves; ties at the same position are ordered deterministically by ID.
4. For each cell, apply the rule table below.
5. Recalculate and run guard rules on the merged result; failures become warnings on the merge commit and blockers on protected branches.

| Ours vs base | Theirs vs base | Result |
| --- | --- | --- |
| Unchanged | Unchanged | Keep base |
| Changed | Unchanged | Take ours |
| Unchanged | Changed | Take theirs |
| Changed to X | Changed to X | Take X (no conflict) |
| Changed to X | Changed to Y | **Conflict** |
| Edited | Deleted (row, column or cell) | **Conflict** (edit vs delete) |
| Deleted | Deleted | Delete |
| Formula edited | Referenced row or column deleted | **Conflict** (dangling reference) |

**Special conflict types:** same-cell conflict, edit-versus-delete, formula-reference conflict, structural conflict (both branches move the same row to different places), and semantic conflict (clean textual merge but a guard rule fails). Semantic conflicts are warnings the user must acknowledge.

**Determinism requirements:** merge output must not depend on branch order or on timestamps; merging A into B and B into A yields identical cell content (only the parent order differs).

**Bisect:** given good commit G and bad commit B with a check function, binary-search the first-parent path between them, recalculating the midpoint and evaluating the check, until the first bad commit is isolated. The check can be a cell comparison, a guard rule or a formula.

## 14. Testing strategy

Property-based testing (PBT) is the backbone of correctness for the engine, because version control is defined by algebraic laws that random inputs can attack far better than hand-written cases. Use fast-check with generators for workbooks, edit sequences and branch histories.

**Core properties**

| ID | Property | Area |
| --- | --- | --- |
| P1 | Serialize then deserialize returns an identical snapshot with an identical hash | Object store |
| P2 | Equal logical states always produce equal hashes (canonical form) | Object store |
| P3 | Applying diff(a, b) to a yields b | Diff |
| P4 | diff(a, a) is empty; diff(a, b) and diff(b, a) are inverses | Diff |
| P5 | Inserting or deleting rows never creates diff entries for untouched cells | Structural diff |
| P6 | Merging a branch with its own ancestor changes nothing; merging twice is idempotent | Merge |
| P7 | Non-conflicting edits from both branches are all present after merge (none silently dropped) | Merge |
| P8 | Merge result is independent of which branch is "ours" (cell content identical) | Merge |
| P9 | Revert then re-apply restores the original state | Revert |
| P10 | Formulas keep pointing at the same logical cells after any sequence of inserts, deletes and moves | Formula IDs |
| P11 | Bisect always returns the first bad commit on a monotone history | Bisect |
| P12 | Stash then pop restores the working tree exactly | Stash |
| P13 | Every commit's parent chain verifies; changing any historical object breaks verification | Audit chain |
| P14 | Export then import preserves values and supported formulas | Import / export |
| P15 | Numbers in AI narration that do not appear in the diff are always stripped | AI guardrail |

**Other test layers**

- **Unit tests** for the hashing, tokenizer, LCS and rule table, using Vitest.
- **Golden-file tests** for import/export against a corpus of real-world-style workbooks (synthetic).
- **Integration tests** for the API and MCP server, covering branch-edit-merge sequences.
- **End-to-end tests** with Playwright for the five key user flows, including keyboard-only runs.
- **Accessibility checks** with axe in CI.
- **Performance benchmarks** on 10,000-, 100,000- and 250,000-cell workbooks, run in CI with budgets from the success metrics.
- **AI evaluation set:** 30 diffs with human-written reference summaries to check grounding and hallucinated numbers.

**Write-up angle:** record each bug that PBT found and a unit test would have missed (for example, a shrunk counterexample from a row-move merge). These stories feed the Technological Implementation score.

## 15. Kiro usage plan

The Technological Implementation criterion asks how thoroughly and skillfully Kiro was used, so every Kiro feature below is planned in advance and documented with a concrete story. Keep a running build log ("Day 2: the hook caught...") and commit the `.kiro` folder; never add it to `.gitignore`.

| Kiro feature | Plan for Verity | Evidence to capture |
| --- | --- | --- |
| Spec-driven development | One spec per subsystem: object store, formula-ID model, diff engine, merge engine, history/blame/bisect, AI layer, UI shell, review workflow. Each has requirements, design and task files. | A case where the spec exposed a gap (for example, formula storage) before any code existed; a comparison with a vibe-coded module. |
| Steering docs | `data-model.md` (immutability, stable IDs, canonical hashing), `coding-standards.md`, `testing.md` (PBT required for engine code), `design-system.md` (tokens, diff colors, accessibility), `ai-guardrails.md` (AI never writes). | Which steering file changed Kiro's output most; before/after examples. |
| Agent hooks | On save in `/core`: run affected tests and PBT smoke runs. On data-model change: regenerate docs and the schema reference. Pre-commit: lint, type-check, secret scan. On UI file save: run an accessibility check. | Count of regressions caught by hooks; a hook that saved time. |
| MCP | A custom Verity MCP server exposing repo, diff, merge, blame and bisect tools to agents; also use a GitHub or filesystem MCP server during development. | Demo of an agent running "create scenario, raise rent 8%, compare runway". |
| Property-based testing | Enabled for requirements P1 to P15 above. | Shrunk counterexamples that found real bugs. |
| Custom agents | A "Merge Reviewer" (adversarially reviews merge-engine changes against the rule table), an "Accessibility Auditor" for UI, and a "Spec Critic" that reads specs for ambiguity. | How each changed the build; which Kiro app hosted them. |
| Kiro powers | Use relevant powers for testing, deployment or design best practices; record what each contributed. | Named powers and the concrete guidance they supplied. |
| Kiro IDE, CLI, Web, Crew | Use the IDE for specs and steering, the CLI for scripted refactors and CI-style runs, Web or Crew for parallel side tasks (for example, import/export fixtures, docs). Compare honestly. | A short comparison table in the write-up. |
| Kiro Crew (optional) | Run parallel agents on independent modules (importer, charts, docs). Submit a Crew sub-app only if it is real and separable. | Public repo URL if entering Best Kiro Crew App. |

**Process rules**

1. Write or update the spec before generating code for any subsystem.
2. Every engine task has a PBT counterpart in the task list.
3. After each milestone, log what Kiro did well, what it got wrong and how steering or hooks fixed it.
4. Keep the build log as the raw material for the write-up, the blog post and the social post.

## 16. Non-functional requirements, security and privacy

Correctness and trust matter more than raw speed, but the app must still feel instant on realistic models.

| Area | Requirement |
| --- | --- |
| Performance | Open a 10,000-cell workbook in under 2 s; diff and recalculation under 1 s; grid scrolls at 60 fps with virtualization; 100,000-cell workbooks remain usable. |
| Scalability | Structural sharing keeps a 500-commit history of a 50,000-cell workbook under 50 MB. Heavy diff and recalculation runs in Web Workers so the UI never blocks. |
| Reliability | Autosave of the working tree every few seconds; crash recovery on reload; commits are atomic (all objects written before the ref moves). |
| Integrity | Hash-linked commits; an integrity check re-verifies every object; corrupted objects are detected and reported. |
| Compatibility | Latest two versions of Chrome, Edge, Safari and Firefox; installable as a PWA; works offline for all non-AI features. |
| Accessibility | WCAG 2.2 AA; keyboard-only operation of all core flows; diff states never rely on color alone. |
| Internationalization | UTF-8 throughout; locale-aware number and date formatting; English UI in v1 with externalized strings. |
| Observability | Structured client and server logs; performance marks for diff, merge and recalculation; opt-in anonymous telemetry only. |

**Security and privacy**

- **Local-first by default.** Repository data lives in the browser (IndexedDB) unless the user chooses to sync. Nothing leaves the device unless AI or sync is switched on.
- **AI data handling.** Only the minimal diff context is sent to the model, with an optional redaction mode that masks values. No training on user data; no AI calls from the demo's synthetic data beyond the model API itself.
- **Secrets.** API keys live in server-side environment variables, never in the repo or client bundle; a pre-commit hook scans for secrets.
- **Formula safety.** Imported workbooks are parsed, not executed. Macros and external links are stripped and reported. External data connections are disabled.
- **Access control.** Roles enforced on the server for any synced workspace; share links are scoped, expiring and revocable.
- **Input validation.** All imports validated against size and structure limits (for example, maximum 5 million cells, maximum 50 MB file) to prevent resource exhaustion.
- **Data protection.** Encryption in transit; encryption at rest for any server-side storage; documented data deletion for synced workspaces.
- **Demo data.** All sample workbooks are synthetic; no real financial or personal data is used.

## 17. Roadmap and milestones

P0 must be complete at Gate 3, P1 is built as capacity allows inside phase 3, and P2 waits until after submission.

&#91;embedded content: roadmap · 4 phases, 4 gates\]

A team of up to three can run phases in parallel: one person on the engine and tests, one on the grid and diff UI, one on AI, MCP and the submission materials. A solo builder should follow the cut order below.

**Cut order if time runs short** (cut from the top first)

1. Voice commands and photo-to-sheet import (AI-09, AI-10)
2. Rebase, remote push/pull, fork and submodule links (VC-18 to VC-21)
3. Proof mode and data lineage tags (SX-10, SX-17)
4. Time-travel slider and large-file mode (SX-15, SX-19)
5. Notifications, presence, signed commits (CO-08, CO-09, CO-11)
6. The optional Halloween skin

**Never cut:** structural diff, formula-aware diff, three-way merge with conflict UI, revert, the history graph, the semantic diff with downstream impact, the property tests for P3 to P10, and the Kiro artifacts (`.kiro` folder, specs, steering, hooks).

## 18. Hackathon submission plan

The submission is judged on five criteria, and each maps to a concrete deliverable. The official deadline is Friday, December 4, 2026, 2:00 PM Pacific; confirm details on the Rules tab.

**Judging criteria mapping**

| Criterion | How Verity answers it |
| --- | --- |
| Potential Impact | Named audience (finance teams, founders, auditors); a believable story of a broken total traced to its cause and fixed. |
| Technological Implementation | Specs, steering, hooks, MCP server, custom agents, PBT with real bugs found; honest comparison of Kiro surfaces. |
| Design | Complete product: onboarding, empty and error states, accessible diff colors, history graph, polished conflict UI. |
| Innovation / Idea | Stable-ID spreadsheet versioning, formula-aware semantic diff, bisect for numbers, optional proof of guard rules. |
| Presentation | Three-minute end-to-end demo, clear problem statement, memorable "find what broke the total" moment. |

**Three-minute demo script**

| Time | Beat | On screen |
| --- | --- | --- |
| 0:00-0:20 | Problem | "Model\_v7\_FINAL\_final.xlsx" email chain; a board number is wrong and nobody knows why. |
| 0:20-1:00 | Scenario branch | Import model, create a scenario, raise hiring; semantic diff shows runway moving from 14 to 11 months with an AI summary. |
| 1:00-1:40 | Merge | Two scenarios edit the same cell; resolve in the three-pane conflict view; merge commit created. |
| 1:40-2:20 | Investigation | Total looks wrong; bisect finds the breaking commit in a few steps; blame shows author and reason; revert fixes it. |
| 2:20-2:50 | Kiro | Flash the specs, steering files, hooks, MCP agent run and a PBT counterexample that caught a merge bug. |
| 2:50-3:00 | Close | "Version control for the spreadsheets that run the world's money." |

**Submission checklist**

- [ ] Public GitHub repository (GitHub only) with all source, assets and setup instructions
- [ ] Open-source license file (for example MIT) visible in the repository's About section
- [ ] `/.kiro` directory at the repo root with specs, hooks and steering; not listed in `.gitignore`
- [ ] Project started on or after October 30, 2026, with commit history that shows it
- [ ] Deployed, working app URL; test credentials (if any) in the private Devpost form only
- [ ] Text description of features and functionality
- [ ] Public YouTube demo video under 3 minutes, shown on the device it was built for, with no copyrighted music or third-party trademarks
- [ ] Kiro write-up covering surfaces, custom agents, hooks, specs, steering, MCP, PBT and powers
- [ ] Category selected (Frankenstein) and bonus prizes chosen
- [ ] Draft saved early; final submission done well before the deadline

**Bonus prize plan**

| Bonus | Action |
| --- | --- |
| Bonus Blog Prize | Publish a post on a third-party blog during the submission period; state it was written for Kiroween 2026. Reuse the build log. |
| Social Blitz Prize | Post starting with #KiroweenHackathon26 sharing a real insight about how Kiro changed your workflow; add the URL to the submission. |
| Best Demo | Considered automatically; invest in the video. |
| Best Startup Project | Only if you are a founder: add LinkedIn and startup website. |
| Best Student Project | Only if every team member is a student. |
| Best Kiro Crew App | Only if a Crew-built sub-app is real, public and separable. |

## 19. Risks, mitigations and open questions

The largest risks are scope and merge correctness; both are controlled by cutting features early and testing the engine with properties.

| Risk | Likelihood | Impact | Mitigation |
| --- | --- | --- | --- |
| Scope creep across 40+ features | High | High | Build P0 first; freeze P1 additions at the end of the core build; P2 only if everything else is polished. |
| Formula-ID model proves harder than expected | Medium | High | Prototype formula tokenization and ID mapping first; limit v1 to a supported function set and report unsupported formulas clearly. |
| .xlsx import fidelity gaps | Medium | Medium | Support values, formulas, formats and named ranges; strip and report macros, pivots and charts instead of failing. |
| Merge bugs on structural edge cases | Medium | High | PBT on P5 to P10; custom Merge Reviewer agent; seeded counterexample corpus. |
| Performance on large sheets | Medium | Medium | Web Workers, structural sharing, virtualization; benchmark early; large-file mode as P2. |
| AI hallucinated numbers | Medium | Medium | Ground prompts in the computed diff; strip numbers not present in the diff; templated fallback. |
| Demo fails live or on camera | Low | High | Pre-seeded sample workbook, scripted flow, a recorded fallback, offline-capable core. |
| Disqualification on repo requirements | Low | Very high | Checklist in section 18; verify the license, `.kiro` folder and public status in a clean clone. |
| Trademark issues in the video | Low | Medium | Original product name; no third-party logos; royalty-free music only. |
| Time pressure | High | High | Fixed milestone gates (section 17); a working vertical slice by the first gate; polish time protected. |

**Open questions**

- [ ] Team size and roles: solo or up to three members?
- [ ] Confirmed tech stack (default: Next.js, TypeScript, HyperFormula, fast-check, Claude API)?
- [ ] Domain, GitHub organization and trademark availability for Verity (name chosen; alternatives were Ledgerline, Forkcell and Sheetwright)?
- [ ] Is the Best Startup Project bonus applicable (founder, LinkedIn, startup site)?
- [ ] Should the optional Halloween skin ship, or stay out of v1?
- [ ] Deployment target for the backend (sync server, AI proxy, MCP server)?
- [ ] Rules tab check: judging weights, country eligibility, exact wording of the repository requirements?
