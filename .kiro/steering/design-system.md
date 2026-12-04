# Design system

- Light theme only: white surfaces on a cool grey page, dark ink, monospaced tabular numerals for figures, one accent color for "changed". No dark mode.
- Halloween skin (Kiroween), on by default and switchable: parchment, pumpkin orange and deep purple, still light and AA. Decorations (bats, ghost, jack-o'-lantern, spider, fog) are inline SVG, `aria-hidden`, `pointer-events: none`, kept off the grid, and stop moving under reduced motion.
- Diff states (changed, added, removed, impacted) each have a distinct color and a distinct icon or pattern. Never rely on color alone.
- WCAG AA contrast, visible focus states, reduced-motion support.
- Every screen needs designed empty, loading and error states.
- Every core action must be reachable by keyboard.
