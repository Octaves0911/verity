# Design system

- Two themes, one design: **Halloween Night** (default; deep violet-black, pumpkin orange, ghost violet, with the clipart) and **Daylight** (clean light, no clipart). The pumpkin-only button switches; `html[data-theme]` is set before paint. All colours come from the tokens in `app/src/app/globals.css`; never hard-code a colour in a component.
- Type: Inter for text, Space Grotesk for the wordmark and headings, JetBrains Mono for figures (bundled via @fontsource, OFL). Soft corners, layered shadows, a frosted header.
- Motion: short and purposeful (fade-up pages, slide-in panels, pop-in menus and dialogs, 160–360 ms, one easing curve `--ease`). Everything stops under reduced motion.
- Halloween clipart (Halloween Night only): moon, bats, ghost, jack-o'-lantern, spider, web and fog. Inline SVG, `aria-hidden`, `pointer-events: none`, kept off the grid.
- Diff states (changed, added, removed, impacted) each have a distinct color and a distinct icon or pattern. Never rely on color alone.
- WCAG AA contrast, visible focus states, reduced-motion support.
- Every screen needs designed empty, loading and error states.
- Every core action must be reachable by keyboard.
- Prefer a menu entry (and a command palette entry) over a new always-visible button. Keep visible buttons for the one primary action (Save version) and what is needed constantly (undo, redo).
- The haunting (`docs/HAUNTING.md`): features fire `haunt()` from `lib/haunt.ts` after an action succeeds; `components/Haunting.tsx` plays it. Effects are Halloween Night only, `aria-hidden`, `pointer-events: none`, at most about three seconds, never more than three flashes a second, and off with reduced motion. Never make an effect a step the user has to wait for.
