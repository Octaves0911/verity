# Design system

- Light theme only: white surfaces on a cool grey page, dark ink, monospaced tabular numerals for figures, one accent color for "changed". No dark mode.
- Halloween clipart (Kiroween): bats, ghost, jack-o'-lantern, spider, web and fog only; colours stay the light theme. On by default, hidden with the pumpkin-only button. Inline SVG, `aria-hidden`, `pointer-events: none`, kept off the grid, and still under reduced motion.
- Diff states (changed, added, removed, impacted) each have a distinct color and a distinct icon or pattern. Never rely on color alone.
- WCAG AA contrast, visible focus states, reduced-motion support.
- Every screen needs designed empty, loading and error states.
- Every core action must be reachable by keyboard.
- Prefer a menu entry (and a command palette entry) over a new always-visible button. Keep visible buttons for the one primary action (Save version) and what is needed constantly (undo, redo).
