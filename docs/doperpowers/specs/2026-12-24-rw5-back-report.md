# Coming back to a session: report

Delivery 4 of [the current view of an app session](2026-12-24-rw5-current-view-design.md). A session you go back to is drawn at once from what was last seen of it, in the place you left it, says plainly that it is last known until its machine has vouched for it, and then takes in what happened since. It came in two parts: the first screen is full in one go ([#1330](https://github.com/SSFSKIM/MAWS/pull/1330)), and coming back.

## What a person sees at each step

1. **They open a session for the first time.** The latest work is drawn as before. Where that is less than a pane of rows, the rest fills in a frame or two later, without another exchange.
2. **They close its last tab, or leave a terminal session's.** Nothing of it is asked for any more, so its host parks on its own time.
3. **They come back.** The rows they had are drawn at once, at the row they left, as far into it. Nothing on them is presented as live: a turn that ran is drawn at rest, no request can be answered, Stop is off, and the side card says what the tab says instead of what the session did then. Send is off for the moment too, unless the machine can't be reached; then a message waits for it, as from any view.
4. **The tab says so in RW4's words**, where it lasts: "Reconnecting to B…" while the machine is out of reach, "Catching up with B…" once catching up has taken a second. A return that is through sooner says nothing.
5. **It catches up.** What came since is added after what they see. A long gap arrives light. While its older part is read, the rows above it can be gone for a moment, as they were before; a reader who had scrolled up is brought back to their row when it returns, unless they moved meanwhile.
6. **It is current** at the machine's ready mark. The controls open, and what runs is drawn as running.
7. **Where it can't go on** (a relaunch, `/clear`, a cursor the machine no longer has, a session that runs no more), the kept view is replaced by a fresh one. The two are never mixed.

Pictures of steps 3 to 6, light and dark, for a terminal session, an app session at rest and one that was running: `~/.local/share/rw-fixes/back/shots/` on the MacBook.

## Who keeps what

This is where the saved copy will attach. All of it is in memory.

| Where | What | How much | Until |
| --- | --- | --- | --- |
| **The window** (`src/renderer/src/stores/transcript.ts`, `DETACHED_KEPT`) | The transcript of the sessions left last, of this Mac and others, drawn at once when one is opened | 16 | A newer one takes its place, the window closes, or access goes |
| **The window** (`src/renderer/src/transcript/view/scroll-carry.ts`) | The place the reader left: following the end, or a row and how far into it | Every session | The window closes |
| **Main** (`src/main/sessions/kept.ts`) | Other machines' sessions, app and terminal: the launch as main held it, with the content read, its cursor, its record and its side threads; for a session nobody runs, the newest part of its transcript; for a terminal session, its newest 400 rows | 30 sessions and 32 MB together; the one let go longest ago goes first; one over 8 MB is not kept | The app quits, or access goes |
| **Each machine's engine host** | The light form of every launch it runs (delivery 1) | About 1 MB for the largest here | The launch ends |

- **An app session of this Mac is not kept in main.** The window has the last sixteen, and the engine host opens the others in about 0.1 s, so a second copy would cost memory and show nothing sooner. Main (the design session) agreed, on the condition that the place is kept past the sixteen too. It is: where the row is older than what is drawn first, older content is read until it is there, for five seconds at most and not once the reader has moved.
- **A session is followed or kept, never both.** A lane puts it there as its last tab lets it go and takes it out as one opens it. An open tab's session is therefore never dropped.

**When it goes.** With the link it came over: signed out, another member signed in, the machine gone from the roster, this Mac's access to it ended. With access to the session. When the machines' lists give it another owner, or have it on another machine and not on this one (a session that moved keeps its id): that is asked anew at each look, not remembered. The window lets go of its own copy by the same words, and of one whose lane changed. RW6's `standing` is not read here: it says what a machine states now, and the lists say who may see the session, which is what decides this.

**Shared sessions are kept** as long as the person has access. The rule "yours alone" is for the copy on disk.

## Measured

Hosted Macs, 2026-12-28, this branch at `d5766604e0` ([run](RUNMINE)) and master at `a9d382416a` ([run](https://github.com/SSFSKIM/MAWS/actions/runs/52191627536)). Milliseconds from the press, median / 90th percentile. "Quick" is 100 Mbit/s and 40 ms there and back; "slow" is 10 Mbit/s and 200 ms. The runners differ by up to 1.6 times from one another, and the direct and relay scenes run both machines on one; differences under some 50 ms are not differences.

**After a short absence, past what the window keeps** (20 sessions of 0.3 MB opened in turn, twice):

| Route | Rows, master | Rows, here | Current, master | Current, here |
| --- | --- | --- | --- | --- |
| This Mac | 110 / 169 | 100 / 158 | 110 / 169 | 100 / 158 |
| Direct, quick | 162 / 279 | DQ | 162 / 279 | DQC |
| Direct, slow | 330 / 367 | DS | 345 / 380 | DSC |
| Relay, quick | 147 / 217 | 162 / 293 | 151 / 225 | 223 / 328 |
| Relay, slow | 309 / 366 | **86 / 104** | 311 / 366 | 275 / 324 |

**After a short absence, what the window still has** (11 sessions of 3 MB in turn), rows / current medians: this Mac 89 / 167 before and 118 / 207 here; direct quick 113 / 128 and D1; direct slow 106 / 107 and D2; relay quick 131 / 140 and 166 / 181; relay slow 88 / 88 and 97 / 98. The same within the runners' differences: the window drew these before, too.

**After a stretch of work** (eight turns while it was closed), until current: this Mac 358 before and 270 here; direct quick 433 and W1; direct slow 449 and W2; relay quick 385 and 698; relay slow 807 and 539. What was there is on screen after 77 to 162 ms on every route.

**The place.** The reader is at the row they left, as far into it:

| | Master | Here |
| --- | --- | --- |
| Scrolled up a little, or at the end; 11 in turn | 52 of 110 | PL1 |
| After a stretch of work | 22 of 40 | PL2 |
| 25 wheel turns up, then 20 other sessions | not kept | PL3 |

**After a cut link** of two seconds (direct, quick), until current: 398 / 518, and 375 / 495 on master in the same hour. Delivery 3 measured 334 on quieter runners.

**The first screen** of a session whose newest work is a few calls, until the pane is full: 602 ms on a slow direct route (1128 to 1192 before), 651 on a slow relay (1104 to 1260), 337 and 453 on quick ones (442 to 483, 436 to 714), 152 on this Mac (308).

**Memory**, private MB of the window and of main, and main's heap (direct, quick; sessions of 0.3 MB):

| Sessions seen | Window, master | here | Main, master | here | Main's heap here |
| --- | --- | --- | --- | --- | --- |
| None | 148 | 149 | 83 | 83 | 37 |
| Ten | 173 | 187 | 92 | 92 | 49 |
| Thirty | 183 | 197 | 92 | 112 | 68 |

Thirty sessions seen cost main 20 MB. The numbers come from what sessions weigh here (counts only, from the journals on this Mac): 10 KB to 1 MB each as they are kept, most under half a megabyte. So thirty bounds nearly every case, and 32 MB bounds a few large ones.

**Against the bars.** *Rows within 100 ms of the press here*: met at the median for what main or the engine host opens (100), and at the edge for a 3 MB transcript from the window (118, and 89 on master's runner). *Current within one round trip and 300 ms after a short absence*: met on every route at the median, 100 here, 223 of 345 on the quick relay and 275 of 507 on the slow one.

## How it works

- **`session.opened` has `lastKnown`** (wire 3.114). Main answers a window's `session.open` from what it kept at once and says so; what came since follows as a *missed* telling, by delivery 3's rule, and the cursor is the stream's own.
- **The view says `kept`** (RW4's record of a remote view) from the return until the ready mark. One reason closes everything that acts on the session, in main and in the window: `keptWords` in `src/shared/machine/view-words.ts`, read by both lanes.
- **Status, queue, requests and activity are not kept.** Only the machine can say them. The window draws a kept transcript at rest.
- **A terminal session** has no cursor that outlives a subscription: sminos gives a snapshot again. The kept rows are given as a snapshot that says `kept`, then the machine's own is merged into them by row. Nothing changed in sminos.
- **The first content read** is `session.recentContent` (wire 3.112). It goes out with the subscription, behind the opening on the same channel as `bulk`, and is taken two frames after the opening is on screen.
- **The place** is a row that keeps its id when a session is read again, and how far it stood from the top. The row is held there until the reader moves or five seconds pass, because rows above it go on being measured after a mount.

## What the saved copy will need

- **A place to attach:** `createKeptSessions` in main. It would be filled at start and told of each `put` and each end. What it holds is plain data already, but for the launch, which is made again from its own opening (`LightLaunch.opening()`), its other fields and the cursor.
- **The rule "yours alone".** A shared session may be kept in memory and not on disk. The lists' owners are at hand where a session is put (`KeptLists.ownerOf`); RW6's statement (`src/main/sessions/stated.ts`) has `yours`.
- **More reasons to go.** In memory a quit forgets everything. On disk, a sign-out, a change of member, an ended access or a move that happened while the app was closed has to be found out before anything is drawn: the first look at the lists after a start, and nothing drawn from disk before it.
- **This Mac's app sessions** would come from their engine host or their transcript, as now; there is no copy to save.
- **The place**, if it is to outlive the window: a few bytes a session, in `scroll-carry.ts`.

## Decided here

- Thirty sessions and 32 MB, from the weights above.
- The line for catching up still waits a second, as RW4 has it, though a kept view is on screen meanwhile. A review asked for it at once. A line that flashes says nothing, and nothing can be done on the view before it is current.
- The side card says nothing of a kept view from the listing, the record or the tasks: each can be as old as the transcript.
- What a machine says of itself before its ready mark (its status) is its word of now and is drawn; the controls wait for the mark.

## Reviews

`doperpowers:review-code` at `high`. The first part: three rounds, 12 findings, 10 fixed, two in the tech debt tracker. Coming back: LISTREV The spec's word diff against `ed72142b4e` shows Progress and Outcomes alone.

## Friction

- A whole-project typecheck was started on the MacBook once, against the brief, and stopped within seconds.
- ci-kit's Linux pool gave no runners for some hours on 2026-12-28; static and unit ran on GitHub's Linux (`--class1a linux`).
- The probe is on local branches `rw5-back-probe` and `rw5-master-probe` until the merge, and is not to be landed.
