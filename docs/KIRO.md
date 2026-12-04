# How Verity was built with Kiro

This is the factual record for the Kiro write-up. Everything here can be checked in the
repository (`.kiro/`, tests, commit history). Sections marked **To write** need the builder's own
words.

## Surfaces

| Surface | Used for |
| --- | --- |
| Kiro IDE | All of the build: the PRD review, the 21-task plan, the code, tests and commits. |
| Kiro CLI, Web, Crew | Not used. |

## From PRD to plan

The PRD (`Ledgerline PRD Version Control for Spreadsheets.md`) was reviewed with Kiro first.
Kiro asked about audience, platform and conflict model before planning, then wrote a 21-task P0
plan that was approved before any code was written. Each task ended with lint, type-check, unit
and property tests, a production build and browser tests, then a commit (see `git log`).

The plan lived in the conversation and was not saved as `.kiro/specs/` files. **To decide:**
whether to add specs for the submission; they would be written after the fact and should say so.

## Steering (`.kiro/steering/`)

| File | What it changed in the output |
| --- | --- |
| `data-model.md` | Stable row/column ULIDs and formulas stored as (column ID, row ID) trees. Cells stored as bucket → row → cell trees after a flat map ran out of memory; row and column order moved into separate `axis` objects (commit `cc2843b`). |
| `coding-standards.md` | Strict TypeScript, Prettier and ESLint as gates, plain-English labels beside Git terms ("Scenario (branch)", "Save version (commit)"). |
| `testing.md` | Property tests named P1 to P15 after PRD §14; shrunk counterexamples kept as regression tests. |
| `ai-guardrails.md` | The AI layer's shape: AI only fills fields a human then saves; output labelled "AI-generated"; prompts built only from the computed diff; a grounding filter; a templated fallback; a redaction mode. |
| `design-system.md` | Diff states with a colour **and** a symbol each; WCAG AA (checked with axe in the browser tests); reduced motion; designed empty, loading and error states. |
| `app-architecture.md` | The engine in a Web Worker behind a typed RPC whose method list the worker enforces. Breaking this rule once (client AI code importing `@verity/core`) bundled HyperFormula into the page and broke server rendering of workbook links; an ESLint rule now enforces it (commit `00392d7`). |

## Hooks (`.kiro/hooks/`)

`core-tests-on-save.json` runs the engine test suite whenever a file in `core/src` or `core/test`
is saved. **To write:** a case where it caught something.

## Property-based testing: real bugs found

Each of these was found by the tests (mostly property tests) and is now covered by a regression
test. **To check:** the details of the merge and storage rows against your memory of the build.

| Property | Bug |
| --- | --- |
| P3 to P5 (diff) | A named range stored as JSON `null` was treated the same as an absent one. |
| P6 to P8 (merge) | A spurious move conflict reported where there was none. |
| Import/export round trip | Text containing double quotes, tiny numbers rounded on export, `_x…_` escape sequences in text, and a named range called `__proto__` (now stored with `Object.defineProperty`). |
| Storage | Building a flat cell map per sheet ran out of memory on large sheets, leading to the bucket tree. |
| P15 (AI grounding) | Text `1,0000`: the filter read `1,000` and skipped the trailing `0` as part of a word; removing `1,000` then exposed an unchecked number. Fixed by treating digits that follow a number as a new number (`app/test/ai.test.ts`). |

## MCP

The Verity MCP server (`/mcp`, PRD AI-06) was built with Kiro and tested through the MCP SDK's
in-memory client and over stdio. **To write:** whether you used it from Kiro, and what the agent
did with it.

## Not used

Custom agents and Kiro powers were not used in this build. Kiro did not use other MCP servers
while building.

## To write

- What Kiro did well, what it got wrong, and how steering fixed it (one example each).
- Which steering file changed the output most.
- The build log in your own words, by day: Dec 2 (engine, tasks 1 to 8), Dec 3 (import/export,
  storage, editor, scenarios), Dec 4 (history, diff, merge, undo, proposals, AI, quality pass).
