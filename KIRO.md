# How Kiro shaped Verity

Verity has one hard correctness rule: a merge must never silently drop an edit. We used Kiro's
steering, hooks and an MCP server to write that rule and its neighbours down, and tests to
hold the code to them. Everything below can be checked in this repository (`.kiro/`, tests,
`git log`).

## Surfaces used

Kiro IDE for the whole build: the PRD review, a 21-task plan, the code, the tests and every
commit. Kiro CLI, Web and Crew were not used.

## From PRD to plan

We reviewed the PRD (`Ledgerline PRD Version Control for Spreadsheets.md`) with Kiro first. Kiro
asked about audience, platform and the conflict model before planning, then wrote a 21-task P0
plan that we approved before any code existed. Each task ended with lint, type-check, unit and
property tests, a production build and browser tests, then one commit (see the "plan task N"
commits in `git log`).

The plan lived in the chat and was not saved as `.kiro/specs/` files, so this repository has no
specs folder.

## Steering (`.kiro/steering/`)

| File | What it changed in the output |
| --- | --- |
| `data-model.md` | Rows and columns get permanent ULIDs and formulas are stored as (column ID, row ID) trees, never A1 text. When a flat cell map per sheet ran out of memory, the rule moved cells into a bucket, row, cell tree and row and column order into separate `axis` objects (commit `cc2843b`). |
| `coding-standards.md` | Strict TypeScript, Prettier and ESLint as gates, and plain-English labels beside Git terms ("Scenario (branch)", "Save version (commit)"). |
| `testing.md` | Property tests named P1 to P15 after the PRD, and every shrunk counterexample kept as a regression test. |
| `ai-guardrails.md` | AI explains and suggests, never edits. Output is labelled AI-generated, prompts contain only the computed diff, numbers not in the diff are stripped, and a templated fallback replaces the AI when it is off. |
| `design-system.md` | Each diff state has its own colour and its own symbol. WCAG AA is checked with axe in the browser tests. Effects are off with reduced motion. |
| `app-architecture.md` | The engine runs in a Web Worker behind a typed RPC whose method list the worker enforces. Client AI code once imported `@verity/core`, which bundled HyperFormula into the page and broke server rendering of workbook links. An ESLint rule now blocks that import (commit `00392d7`). |

## Hooks (`.kiro/hooks/`)

`core-tests-on-save.json` runs the engine test suite whenever a file in `core/src` or
`core/test` is saved, so a broken merge or diff shows up while editing.

## MCP

`/mcp` is an MCP server with 11 tools: status, import, read cells, create scenario, set cells,
compare, merge, history, cell history, bisect and export. Agents can write only to scenarios
whose names start with `agent/`, so a human merges their work. It is tested through the MCP
SDK's in-memory client and over stdio.

## Property-based tests

Example tests miss odd merge cases, so we described properties instead (fast-check, named after
the PRD list): merging a branch with its own ancestor changes nothing and merging twice is
idempotent (P6), non-conflicting edits from both sides all survive a merge (P7), and revert
restores the previous values. The tests found these real bugs:

| Property | Bug |
| --- | --- |
| P3 to P5 (diff) | A named range stored as JSON `null` was treated the same as an absent one. |
| P6 to P8 (merge) | A spurious move conflict was reported where there was none. |
| Import/export round trip | Text containing double quotes, tiny numbers rounded on export, `_x..._` escape sequences in text, and a named range called `__proto__` (now stored with `Object.defineProperty`). |
| P15 (AI grounding) | For the text `1,0000` the filter read `1,000` and skipped the trailing `0`, so removing `1,000` exposed an unchecked number. Digits that follow a number now count as a new number. |

Current counts: core 266, app 131, MCP 5 unit and property tests, plus 72 Playwright browser
tests.

## Not used

Custom agents, Kiro powers and other MCP servers were not used in this build.

## What we would tell another builder

Write the rules as steering first and let Kiro hold you to them. The data-model rule (stable IDs,
never A1 positions) is the reason merges can tell an edited cell from a moved one.
