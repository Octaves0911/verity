# Devpost fill-ins

The pack (`Verity Hackathon Submission Pack.md`) has the full text. This file holds only the
bracketed parts, filled from the real build. Two placeholders stay until the owner publishes:
`[Live app URL]`; the repo is https://github.com/Octaves0911/verity and the video is https://youtu.be/9HFlkC75Bsg.

## How we built it (replace the bracket)

We built the app with Next.js 15, React 19 and TypeScript in strict mode, HyperFormula 3.2.0
for calculation, and Dexie over IndexedDB for local-first storage. The engine runs in a Web Worker
behind a typed RPC, so the main thread never blocks. Kiro drove the build through steering files
(data model, testing, AI guardrails, design system, architecture), a hook that runs the engine
tests on save, an MCP server we wrote so agents can propose changes, and property-based tests
with fast-check. The Kiro write-up (`KIRO.md`) has the detail.

## Challenges (replace the third bullet)

- A flat map of cells per sheet ran out of memory on large sheets, because every edit copied the
  whole map. We moved to a tree (sheet, bucket, row, cell) so an edit rewrites one path and shares
  the rest.

## Accomplishments (replace the brackets)

- Bisect finds the breaking edit in the demo model in five checks over fourteen versions
  (`docs/DEMO-SCRIPT.md`, pinned by `app/test/showcase.test.ts`).
- Property P7 checks that non-conflicting edits from both sides always survive a merge, and P6
  checks that merging twice changes nothing.

## Built with

Kiro, TypeScript, Next.js, React, Tailwind CSS, HyperFormula, SheetJS, Dexie (IndexedDB), Web
Workers, fast-check, Vitest, Playwright, Model Context Protocol, Claude (optional AI summaries).

## Kiro write-up

Paste `KIRO.md`. It is written to match the repository: it does not claim specs or custom agents,
because neither exists here.

## Blog and social posts

Use the pack's text with these replacements:

- Blog "How Kiro helped" moment: the `app-architecture` steering rule came from a real failure.
  Client AI code imported the engine, which pulled HyperFormula into the page and broke server
  rendering. We added the rule and an ESLint check so it cannot happen again.
- LinkedIn post: replace `[hooks, property tests]` with "steering files, a test-on-save hook,
  an MCP server and property tests".

## Still to do by hand

1. Decide the licence (see below), then create the public GitHub repo and push.
2. Deploy (Vercel, Root Directory `app`) and open it in a private window.
3. Record and upload the video (script: `docs/DEMO-SCRIPT.md`, voice-overs in the repo root).
4. Fill the URLs above, paste into Devpost, submit at least 60 minutes before the deadline.

## Licence risk

`LICENSE` says MIT, but HyperFormula 3.2.0 is GPL-3.0. A deployed build that includes it has to
meet GPL terms, so an MIT label on the whole repo may be wrong. Options: relicense the repo
GPL-3.0 (the pack says MIT or Apache-2.0 for the open-source requirement, so check the Devpost
rules text), or use a calculation library with a permissive licence.
