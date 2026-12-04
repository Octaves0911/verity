# The haunting: scary effects plan

The full reference of every effect and transition, with triggers and timings, is in
[TRANSITIONS.md](TRANSITIONS.md).

Verity's Halloween Night theme treats the spreadsheet as a crypt of versions. Every
version-control moment gets its own short scare, so the theme carries meaning instead of being
decoration only.

## Events and effects

| Moment | Effect | Where |
| --- | --- | --- |
| A merge has conflicts | A ghost swoops in beside the conflicts, shivers, eyes glowing red: "Boo! N cells are possessed." Undecided conflict cards glow with an ectoplasm aura. | `ConflictGhost` in the merge and undo screens |
| Every conflict decided | The ghost calms, smiles ("Peace at last"), floats up and fades. | `ConflictGhost` |
| A merge completes | A swarm of bats bursts across the screen. | `haunt({ kind: 'merged' })` |
| Sheet, scenario or workbook deleted | A tombstone rises with "R.I.P. name" in a puff of dust, then sinks. Delete dialogs show a tombstone and a red glow. | `haunt({ kind: 'buried' })`, `Dialog danger` |
| A deleted scenario or discarded changes come back | The grave cracks and a ghost rises: "name rises again". | `haunt({ kind: 'risen' })` |
| A version is undone | Time turns back: the screen drains of colour while a clock spins backwards. | `haunt({ kind: 'rewound' })` |
| Bisect or a guard rule finds the culprit | A lantern spotlight sweeps the dark: "Found you…". | `haunt({ kind: 'found' })` |
| A pull request is raised | A bat flies off carrying a sealed letter. | `haunt({ kind: 'sent' })` |
| Risks (cash turning negative, formulas typed over) | The "Things to check" box drips blood along its top edge. | CSS `.risk-drip` |
| Moving between pages and screens | Pages and screens materialise out of mist. | CSS `.app-in`, `.screen-in` |
| Home page | Glowing eyes blink in the dark and follow the cursor; a vignette darkens the edges; a ghost peeks over the hovered card; an empty list shows a tombstone. | `HomeScene`, CSS |

## Rules

- **Never in the way.** Effects play after the action has finished, last at most about three
  seconds, are `aria-hidden` and use `pointer-events: none`. One plays at a time.
- **Safe.** No strobing: nothing flashes more than three times a second (WCAG 2.3.1). No sound.
- **Optional.** Only in Halloween Night. Daylight (the pumpkin button) and the system's reduced
  motion setting turn every effect off.
- **No behaviour changes.** Features fire one event (`haunt()` in `lib/haunt.ts`); the overlay
  (`components/Haunting.tsx`) decides how to play it.
