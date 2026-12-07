# C9 MAWS side, Track H: executor's report

This covers Track H's M1 to M4 in `2026-12-06-question-sheet-c9.md`. Track V (M5 to M8) is another executor's work.

## Landings

- **Landing 1, M1:** the pin to the set's version 5 (sminos 1.93.0). It merged as #1094, master `a9f480efc`.
- **Landing 2, M2 to M4:** branch `question-sheet-c9-frame`, which this report rides on. It contains:
  - M2: the card draws a marked preview in B7's sealed frame, through the app's host and the page's;
  - M3: desk-web's cards draw it as text, and another Mac's preview runs in this Mac's frame;
  - M4: the pictures, the owner's look, and the live run.

## Evidence

- **The owner's look (E15):** pictures 1 to 9 of §I7, with the switch times. On 2026-12-06 the owner said yes to all three questions, each the recommended option. Nothing built changed.
- **Live run (E16):** all four cells of Acceptance 21, on engine 2.1.337 and `claude-haiku-5-5`.
  - The terminal scene passed on 2026-12-06 (US$0.00402).
  - The MAWS-run scene passed on 2026-12-07 (US$0.00404). The Columns frame was wholly on screen in both of its pictures, by frameDrawn's `whole` reading: ink 614 in the app and 183 on the page, every height 81.
  - Track H's live spend, the sminos side included, was about US$0.021 of the owner's US$0.50.
- **Gates:** the final run on the landing's head is named in the pull request. Earlier heads went green on runs 47705208763, 47720714992 and 47733538682.

## Reviews

- **Task reviews:**
  - M2: four Important findings, all fixed: the focus hold, the page server's ingress, L8's bodies, and all three mockups.
  - M3: clean.
  - M4: five Important findings, then two, all fixed. These were the guard's reservations and its bound, and its halt failing a scene.
- **Branch review (high), round 1, on `4e70c09..511cf58`:** one P1 and seven P2. The preview path held: every marked preview is either the sealed frame or a text node.
  - The P1 was a spend bound the code did not enforce. US$0.02 in flight is now enforced, and E16 states the worst case under the owner's US$0.50: about US$0.23 for Track H, and about US$0.33 for C9.
  - The P2s: a frame hidden behind a destination page or a minimized window now stops; the same question in two records makes a fresh frame; and five fixes to the guard.
- **Round 2, on `511cf58..e16f3d0`:**
  - The settlement barrier now runs from admission.
  - Both rigs apply the whole verdict.
  - The unselected scene is no longer declared.
  - A null preflight body is handled.
  - The minimized-window check reads `useShown`.
- **Round 3, on `e16f3d0..b319d71`:**
  - E16 counts a reroute once, and the scenes run one at a time, each one's charge read before the next is paid for.
  - The live pictures are taken with the frame wholly in view.
  - Ink is read inside the text's own box.
  - A cut admission fails the verdict.
  - The controller read this diff, and the review stopped there.

## Incidents

- **A clipped frame in the live terminal picture.** It did not reproduce in about 100 scripted re-picks on both hosted macOS lanes, including under CPU throttling and load. It was a stale paint caught by an immediate screenshot, not a defect. frameDrawn now turns a persistent one into a named failure.
- **The relay's 429.** The guard's bare preflight carried no Claude Code identity, which the relay requires for the 5.5 models. The preflight now goes out as the engine sends it.
- **The MAWS scene's first paid run (rig fault, US$0.004).** It ran on engine 2.1.312, which lacks the hooks API that sminos 1.93.0's session start calls, so the sheet tool never registered. The live engine is now the owner's, and a `requireTool` guard refuses, before anything is paid, a session that does not offer the tool. The engine pin itself is MAWS #1114's, not C9's.
- **A go that reached the run too late.** One line was lost because the worker was mid-gate when the go arrived. Since then, the worker is kept idle before "ready".

## Recorded, not fixed

- The transcript's in-place sheet row has no visibility signal, so its frame runs while hidden.
- B7's refocus guard.
- L8's 3xx exemption, and the hold when a live update detaches the whole preview box.
- The sealed-frame token helper is duplicated (E14's intent).
- `sheet-live.ts` keeps growing.
- C5's scenes 12 and 13 have not been rerun under the sheet-tool guard.
- The page loop's bound (P3).
