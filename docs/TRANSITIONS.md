# Effects and transitions

Every animation in Verity, what triggers it, what you see and how long it lasts. Durations come
from `app/src/app/globals.css` and `app/src/components/Haunting.tsx`.

Verity has two themes, switched with the 🎃 button on the home page and in the editor:

- **Halloween Night** (the default): the dark theme. Everything in this document plays.
- **Daylight**: the light theme. Only the plain interface transitions in
  [section 3](#3-interface-transitions-both-themes) play; there is no clipart and no haunting.

If the computer is set to reduce motion, nothing in this document moves (see
[section 6](#6-when-effects-are-off)).

---

## 1. The haunting: effects for version-control moments

Halloween Night only. Each effect plays **after** the action has succeeded, sits on top of the
screen without blocking clicks or typing, and goes away by itself. Only one plays at a time: a new
one replaces the one playing. The words shown are decoration; the app also states what happened in
the status line at the bottom.

| When you… | What happens | Words shown | Length | Try it in the full demo |
| --- | --- | --- | --- | --- |
| Complete a merge (a merge version or "Move main forward") | 14 bats burst up from the bottom of the screen and fly out to the edges, flapping. | "The spirits are joined." | 2.4 s | Scenario menu → Merge `growth-plan` → Move main forward |
| Delete a sheet, a scenario or a workbook | A tombstone engraved "R.I.P." and the name rises from the bottom of the screen in a puff of dust, stays a moment, and sinks back. | "R.I.P. ‹name›" | 2.8 s | Scenario menu → Delete `lean-q1` |
| Bring back a deleted scenario or discarded changes | The tombstone rises and shakes, cracked; a smiling ghost floats up out of it and fades. | "‹name› rises again…" | 2.8 s | Scenario menu → Recently deleted → Bring back `office-sublease` |
| Undo a version (Undo this version → confirm) | The whole screen drains to grey and sepia while a clock in the middle spins its hands backwards; then the colour returns. | "Turning back time…" | 1.9 s | Version → Find what broke it → Undo this version… |
| Find the culprit: bisect finds the version, or a guard rule's "Find the version that broke it" finds one | The screen darkens and a lantern's pool of light sweeps from the left to the result. | "Found you…" | 2.4 s | Version → Find what broke it: Plan!F16 is at least 12 |
| Raise or update a pull request from a clone | A bat carrying a wax-sealed letter flies from the bottom left up and off the top right. | "Sent by bat to the original." | 2.6 s | Open "…(my clone)", Version → Raise pull request… (after a saved change) |
| Save a version | A small ghost rises from the bottom right of the editor and fades out. | none | 2.6 s | Edit a cell, press Ctrl/⌘ + S, Save version |

## 2. The conflict ghost

Halloween Night only. It appears on the **merge** screen and the **undo a version** screen
whenever there is at least one conflict, and it follows the decisions you make.

| State | What you see | Timing |
| --- | --- | --- |
| The screen opens with undecided conflicts | The ghost swoops in from the top right, spinning slightly, and settles in the bottom-right corner. | 0.7 s |
| While any conflict is undecided | The ghost glares (red eyes, angry brows, open mouth), floats up and down and shivers. A speech bubble pops in: "Boo! 1 cell is possessed. Decide each to set it free." (the number follows the conflicts left). Each undecided conflict card has a slow, pulsing green-violet "possessed" glow. | Bubble after 0.5 s; float every 3 s; shiver every 0.9 s; glow every 2.8 s |
| A conflict gets a decision | That card's glow stops. The bubble's count goes down. | Immediately |
| Every conflict decided | The ghost smiles with its eyes closed; the bubble says "Peace at last. Merge when you are ready." It holds still, then rises and fades away. | Visible about 1.4 s, gone after 2.6 s |
| A decision is taken back | The ghost returns, glaring again. | Immediately |
| Cancel the merge, or merge | The ghost leaves with the screen. (Merging also sets off the bat swarm.) | |

On narrow windows (under 1180 px wide) the speech bubble is hidden and the ghost is smaller, so it
does not cover the conflict cards.

Try it: full demo → scenario menu → Merge `hiring-push` into main.

## 3. Interface transitions (both themes)

These play in Halloween Night and Daylight alike. They are short, so the app feels responsive
without making anyone wait.

| Where | What happens | Length |
| --- | --- | --- |
| Opening a page (home, a workbook) | The page fades in. *(In Halloween Night it materialises instead; see section 4.)* | 0.32 s |
| Opening a full screen (Merge, Undo a version, Proposals, Find what broke it, Compare scenarios) | The screen fades in while rising slightly. *(Halloween Night: materialises.)* | 0.28 s |
| Opening a side panel (History, Compare (diff), Cell history) | The panel slides in from the right with a soft shadow. | 0.28 s |
| Opening any dialog (Save version, Delete…, Clone, Guard rules, AI settings, People and access, Raise pull request) | The dialog fades in, rising and growing slightly; the page behind blurs and darkens. | 0.22 s |
| Opening a menu (File, Edit, Insert, Format, Version, Tools), a sheet tab's right-click menu, or a workbook card's ⋮ menu | The menu pops in: fades in, drops slightly into place, grows from 97% to full size. | 0.16 s |
| Command search (Ctrl/⌘ + K) | Opens like a dialog; moving through the results highlights each with a coloured bar on its left. | 0.22 s, highlight 0.1 s |
| Workbook cards on the home page | Cards rise into place one after another (each about 40 ms after the one before). | 0.42 s each |
| Loading workbook cards | Placeholder cards shimmer with a moving light band until the cards arrive. | 1.4 s, repeating |
| Hovering a button | It lifts 1 px and its border takes the accent colour. | 0.16 s |
| Pressing a button | It presses in slightly (98%). Icon buttons (undo, redo) press to 92%. | 0.16 s |
| Hovering a start tile (Blank workbook, sample, full demo, Import) | The tile lifts 3 px and its picture gets a glowing outline. | 0.22 s |
| Hovering a workbook card | The card lifts 3 px with a glowing outline. | 0.22 s |
| Focusing a text field | A soft ring in the accent colour appears around it. | 0.16 s |
| Guided tour | The tour bar slides down into place; the control it describes is outlined and pulses gently. | Bar 0.32 s; pulse every 1.8 s |
| Deciding conflicts | The progress bar beside "N of M conflicts decided" fills smoothly. | 0.3 s |
| Switching theme with 🎃 | Background and text colours fade to the other theme. | 0.3 s |
| The "Verity" wordmark on the home page | Its glow slowly breathes between pumpkin and violet. | 6 s, repeating |

## 4. Halloween Night transitions and touches

Halloween Night only.

### Moving around

| Where | What happens | Length |
| --- | --- | --- |
| Opening a page | The page materialises out of mist: it starts blurred and colourless and comes into focus. | 0.52 s |
| Opening a full screen (Merge, Undo, Proposals, Find what broke it, Compare scenarios) | The screen materialises out of mist the same way. | 0.42 s |

### Ambient life on the home page

| What | Behaviour |
| --- | --- |
| Moon | Top left; its glow slowly brightens and dims (every 8 s). |
| Bats | Three bats of different sizes fly across the top of the page, flapping, at different speeds (every 14 s, 19 s and 23 s). |
| Spider | Hangs from the web in the top right and dangles, swinging and stretching on its thread (every 5 s). |
| Ghost | Floats up and down on the right, glowing softly (every 4.5 s). |
| Jack-o'-lantern | Bottom left; its carved face flickers like a candle (every 2.8 s, gently, never a flash). |
| Fog | Drifts slowly along the bottom of the page (every 40 s). |
| Watching eyes | Three pairs of glowing eyes in the dark (left, right, bottom). They blink now and then (every 6 s, at different moments) and look toward the mouse pointer as it moves. |
| Vignette | The edges of the page are darker, as if lit by the moon only. |
| Peeking ghost | Hovering a workbook card makes a small ghost rise up and peek over its top edge. It drops back when the pointer leaves. (0.3 s) |
| Empty list | With no workbooks, "Your workbooks" shows a tombstone engraved "R.I.P. Nothing yet". |

### Ambient life in the editor

| What | Behaviour |
| --- | --- |
| Spider web | A faint web in the top-right corner. |
| A passing bat | A single bat crosses the top of the editor about once every 45 s. |
| Candle buttons | Primary buttons (Save version, Merge…, Find the version, and so on) glow like a candle in the dark, slowly brightening and dimming (every 3.2 s). Disabled ones do not glow. |

### Warnings and danger

| What | Behaviour |
| --- | --- |
| Things to check (risks such as cash turning negative, formulas typed over, large changes in results) | Blood drips along the top edge of the box, slowly lengthening and shortening (every 3.5 s). Shown where a change is about to be applied: the merge and undo screens and proposal reviews. |
| Dangerous dialogs: Delete this sheet?, Delete this scenario?, This scenario has work nowhere else, Delete this workbook?, Discard unsaved changes? | A tombstone appears beside the title and the dialog has a red glow. |
| "This workbook could not be opened" | A ghost fades in and out above the message, as if vanishing (every 3.5 s). |

## 5. Which events trigger which effect

For developers: features call `haunt()` once the action has succeeded; the overlay plays the
effect.

| Event | Fired by | File |
| --- | --- | --- |
| `merged` | Merge screen's `onMerged` (merge version or move forward) | `components/Editor.tsx` |
| `buried` | Sheet deleted (Delete this sheet? → Delete sheet) | `components/Editor.tsx` |
| `buried` | Scenario deleted | `components/Editor.tsx` |
| `buried` | Workbook deleted from the home page | `components/Home.tsx` |
| `risen` | Scenario brought back; discarded changes brought back | `components/Editor.tsx` |
| `rewound` | Undo a version completed | `components/Editor.tsx` |
| `found` | Bisect finished with a result | `components/BisectScreen.tsx` |
| `found` | Guard rule: "Find the version that broke it" found one | `components/GuardRulesDialog.tsx` |
| `sent` | Pull request raised or updated | `components/Editor.tsx` |
| (component) | The conflict ghost is a component in the merge and undo screens, driven by the number of undecided conflicts | `components/Haunting.tsx`, `MergeScreen.tsx`, `RevertScreen.tsx` |

To add an effect: add a kind to `HauntEvent` in `lib/haunt.ts`, its length to `DURATION` and its
drawing to `HauntOverlay` in `components/Haunting.tsx`, its styles under "The haunting" in
`globals.css`, and call `haunt({ kind: … })` where the action succeeds. Add a browser test in
`e2e/haunting.spec.ts`.

## 6. When effects are off

| Setting | What still happens |
| --- | --- |
| **Daylight** (🎃 switched off) | Only the interface transitions in section 3 (fades, slides, pops, hover lifts). No clipart, no haunting, no conflict ghost, no blood drips, no tombstones. |
| **Reduced motion** (the computer's accessibility setting), either theme | Nothing moves: every animation and transition finishes instantly. The haunting effects, the conflict ghost, the watching eyes, the flying bats, the fog and the save ghost are not shown at all. The moon, web, spider, ghost and jack-o'-lantern stay, standing still. Pages and screens appear without materialising. |

## 7. Safety and accessibility

- **No strobing.** Nothing flashes more than three times a second (WCAG 2.3.1). The lantern and the
  rewind darken or drain the screen once, smoothly; the jack-o'-lantern's flicker is small and
  gentle.
- **Never in the way.** Effects are on top of the page but ignore the pointer
  (`pointer-events: none`), so clicks and typing go straight through. None of them is a step you
  have to wait for. A browser test types into the sheet while the bats are flying.
- **Hidden from screen readers.** All effects are `aria-hidden`; the app already says what
  happened in words.
- **Readable.** The conflict ghost's speech bubble and the effects' words meet WCAG AA contrast.
  The accessibility scans (axe) run with the conflict ghost on screen.
- **No sound.**

Tests: `app/e2e/haunting.spec.ts` (effects, Daylight, reduced motion), `app/e2e/halloween.spec.ts`
(theme switch, clipart), and the accessibility scans in every browser test file.
