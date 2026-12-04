# Two-minute demo script

A 2:00 video that shows every main feature and every haunting effect, in an order where each step
sets up the next. Every click below is also run by the rehearsal test
`app/e2e/demo-script.spec.ts`, so if that passes, the script works on a fresh browser.

## Before you record (5 minutes)

1. Start the app: `npm run build --workspace app`, then `cd app && npx next start -p 3000`
   (or use the deployed URL).
2. Use a **fresh Chrome profile**, or clear the site's data (DevTools → Application → Storage →
   Clear site data), so the home page has no old workbooks.
3. Window **1440 × 900** (or 1920 × 1080) at **100% zoom**, browser full screen, bookmarks bar
   hidden, notifications off (Do Not Disturb).
4. **Reduce motion must be off** (macOS: System Settings → Accessibility → Display → Reduce motion),
   or the effects will not play.
5. On the home page, type **Aman** in "Your name on saved versions" and click elsewhere. The 🎃
   button should be bright (Halloween Night).
6. Rehearse: `cd app && npx playwright test e2e/demo-script.spec.ts` (about 25 s).
7. Record at 60 fps (QuickTime or OBS). A larger mouse pointer helps viewers follow.

Effects last 2 to 3 seconds and never block anything, so keep talking and keep clicking while
they play. The only place to pause is the ghost saying "Peace at last" (about 1 second).

## The script

| Time | Do this | Say this | Viewers see |
| --- | --- | --- | --- |
| **0:00 – 0:10** Hook | Start on the home page. Move the mouse slowly from left to right across the page. | "This is Verity: version control for spreadsheets. Every number gets a history, and in Halloween Night, that history is haunted." | Moon, bats, floating ghost, spider, jack-o'-lantern, fog; glowing eyes in the dark follow the pointer; the Verity wordmark glows. |
| **0:10 – 0:18** The demo | Click **Try the full demo**. Click **Skip the tour**. Click **Scenario (branch): main** to open the menu. | "A startup's runway model: two weeks of work by three people. Scenarios are branches. One is merged, one is waiting, one was deleted." | The workbook materialises out of mist. Admin badge. The scenario list: lean-q1, hiring-push "2 ahead", growth-plan, and office-sublease under Recently deleted. |
| **0:18 – 0:34** Edit, compare, save | Press **Esc**. Click the **Inputs** tab, click **B6**, type **7**, press **Enter**. Open **Version → Compare (diff)**. Press **Ctrl/⌘ + S**, type **Hire two more engineers**, click **Save version**. | "I'll hire two more engineers. Verity shows exactly what I changed and what it moved: runway drops and cash goes negative. Save a version, that's a commit, and a spirit seals it." | The panel slides in; changed and impacted cells are marked on the grid; the automatic summary; risks. The save dialog pops up over a blurred backdrop; a ghost rises from the corner. |
| **0:34 – 0:44** History, rules | Open **Version → History**. Then **Tools → Guard rules**, then click **Done**. | "History shows every version, every merge, even an undo. Guard rules say cash must never go negative, and two of them are broken." | The history graph with lanes and a merge. The rules dialog: "Cash never negative" and "Runway at least 12 months" fail. |
| **0:44 – 1:04** Pull request and conflict | Open **Version → Proposals**, click **#2 Hire two senior engineers**, then **Merge…**. When the ghost speaks, choose **Take hiring-push's**. Tick **I have looked at these…**, click **Merge (creates a merge version)**. | "Sam's pull request wants seniors at twelve thousand, but main changed the same cell. That's a conflict, and the cell is possessed. Pick a side, the ghost finds peace, and the merge releases the bats." | Comments pinned to Inputs!B7. The ghost swoops in, red-eyed and shivering: "Boo! 1 cell is possessed." The card glows. After the choice it smiles: "Peace at last." Merge: a swarm of bats, "The spirits are joined." |
| **1:04 – 1:22** Find what broke it, blame, undo | Open **Version → Find what broke it (bisect)**. Cell **Plan!F16**, Value **12**, click **Find the version**. Click **Who changed it?**. On the "New office" row, click **Undo this version**, tick the box if shown, click **Undo this version**. | "Runway should be twelve months. Bisect searches the history and finds the culprit, the new office. Blame shows who changed it and why, and undo turns back time without erasing history." | A lantern sweeps the dark: "Found you…". "It broke in New office: base costs 63,000". The cell history slides in: Aman and Priya. Undo: colour drains while a clock spins backwards; base costs return to 49,000. |
| **1:22 – 1:32** Delete and restore | Open the **Scenario** menu, click **Delete** next to lean-q1, then **Delete scenario**. Open the menu again and click **Bring back** under office-sublease. | "Delete a scenario and it's buried. But nothing in Verity is ever truly gone. Bring it back from the dead." | A dialog with a tombstone and a red glow; a tombstone rises: "R.I.P. lean-q1". Then the grave cracks and a ghost rises: "office-sublease rises again…" |
| **1:32 – 1:46** Clone, pull upstream | Press the browser's **Back** button. Hover a workbook card, then open **Startup runway (full demo) (my clone)**. Click **Pull upstream changes…**, tick the box if shown, click **Merge (creates a merge version)**. | "Only admins can change main. Everyone else clones, raises pull requests, and pulls upstream changes whenever they like." | A ghost peeks over the hovered card; the cards show "Clone of…". The clone bar: "The original has new versions…", "Pull request #4 is open." The pull merges cleanly; bats again; "You have everything from the original." |
| **1:46 – 1:54** Speed | Press **Ctrl/⌘ + K**, type **history**, press **Esc**. Right-click the **Plan** sheet tab, press **Esc**. | "Every command is one search away, menus replace button clutter, and right-click handles the sheets." | The command palette with results; the tab's Rename and Delete menu. |
| **1:54 – 2:00** Close | Click the **🎃** button. | "And for the daylight hours… Verity. Know what changed. Prove it." | The app fades from Halloween Night to Daylight. |

About 230 spoken words, roughly 100 seconds of speech, which leaves time for the clicks.

## Features covered

| Feature | Where in the video |
| --- | --- |
| Landing page, themes, Halloween clipart | 0:00, 1:54 |
| Full demo, roles (Admin badge) | 0:10 |
| Scenarios (branches), recently deleted | 0:10, 1:22 |
| Editing, live recalculation | 0:18 |
| Compare (diff), impact, risks, automatic summary | 0:18 |
| Save version (commit) | 0:18 |
| History graph | 0:34 |
| Guard rules | 0:34 |
| Change proposals (pull requests), comments on cells | 0:44 |
| Three-way merge, conflict editor | 0:44 |
| Find what broke it (bisect) | 1:04 |
| Cell history (blame) | 1:04 |
| Undo a version (revert) | 1:04 |
| Delete and restore | 1:22 |
| Clone, pull request status, pull upstream | 1:32 |
| Command search (Ctrl/⌘ + K), menus, right-click sheet tabs | 1:46 |

Effects covered: page and screen materialise, panel slide-in, dialog pop and blurred backdrop,
menu pop, save ghost, conflict ghost (haunting → calm), possessed card, blood-drip risks, bat swarm
(twice), lantern, rewind clock, tombstone, rising ghost, danger dialog, peeking ghost, watching
eyes, candle buttons, theme fade.

Not shown, mention if asked: AI summaries with a real key (the video shows the automatic summary),
the MCP server for agents, import and export of Excel and CSV, view-only access for non-admins,
the Daylight and reduced-motion off switches.

## If something goes wrong

- **Running long:** cut 1:46 (command search) first, then the guard rules half of 0:34.
- **The tour is not shown** (seen before in this browser): skip "Skip the tour".
- **A tick box is not shown** on a merge or undo screen: there were no warnings to confirm; click
  the merge or undo button directly.
- **Want a clean take:** go back to the home page, delete both demo workbooks from their ⋮ menus,
  and click **Try the full demo** again. Each click builds a fresh copy.

## Extending to three minutes

The hackathon allows up to three minutes. To use the extra minute, add after 1:46:

- **0:20** Open **File → People and access** to show admins, then sign in as another name on the
  home page and open the demo: "View only", with Clone to edit.
- **0:25** Kiro: show the `.kiro/steering` files, the hook, and a property-test counterexample
  (`docs/KIRO.md`), and an agent using the MCP server.
- **0:15** Turn on Reduce motion to show that every effect stops.
