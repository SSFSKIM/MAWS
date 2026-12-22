# The hosted store, H8 — the MAWS app shows other Macs' tasks and questions (2026-12-22)

Child H8 of `docs/doperpowers/specs/2026-12-03-hosted-store-design.md` ("the composite"), MAWS #997, written against MAWS `be7ce5e12`. Its contracts: Z2 (a press), Z4 (a member's routes), Z7 (a store's host; H7's document, Interfaces). Design only; nothing here is built.

Four things changed since the composite described this child, and this document follows them:

- **Messages are out.** The owner declined a message inbox, channels and a full-window fleet mode in the app (2026-12-22; MAWS #1020 closed). H8 reads and presses the kinds `task` and `question` and no other.
- **The hosted site and the phone are deferred.** Nothing here may need them.
- **No private exception.** Every session's records sync (branch `store-sync-every-session`). There is no private count and no mark of privacy to wait for (doperpowers #826 closed).
- **The app is being redesigned** (pull request #1205, with branches `ux-attention` and `ux-session-tabs` on it). The surfaces named here are the redesign's.

## Purpose

The owner sits at one Mac while agents work on several. After this change:

- **Tasks** lists the tasks of every Mac of theirs, in one list. A Done, a Decline, a comment, a Defer or a Reopen on another Mac's task works like one on this Mac's, also while that Mac is asleep. It is applied when that Mac is next online.
- A question asked by an agent on another Mac puts its session under Needs attention and can be answered there, also while that Mac is asleep.
- There is no second sign-in: the app uses the organization sign-in and the device key it already has.

*To see it:* stop the other Mac. Open Tasks on this one, choose a blocking task of the other Mac, press Done. The row says "Sent · waiting for ‹Mac›". Start the other Mac: in seconds the task is under Closed, and the agent that asked has been told.

Terms: the **hub** is the owner's hosted service. A **copy** is what the hub holds of one Mac's tasks and questions, as that Mac last sent them. A **press** is one signed act of the owner's, kept at the hub until its Mac answers it. The **link** is the app's live, sealed connection to another Mac's daemon (RL2), which works only while that Mac is awake. A **kind** is `task` or `question`.

## Progress

- [x] (2026-12-22) Written.
- [ ] One architectural review of this document.
- [ ] The owner has seen the pictures (below) and answered the questions under "The owner's to decide".
- [ ] L1 — other Macs' tasks.
- [ ] The two-Mac rehearsal for tasks; the owner's yes; the first real switch.
- [ ] L2 — other Macs' questions, and one notice each.
- [ ] The rehearsal for questions; its switch.
- [ ] L3 — what the link carried for questions goes, and the smaller gaps close.

## Grounding: what exists, checked 2026-12-22

**The store works with no hosted site.**

- `storeConfig` (`apps/desk-hub/src/env.ts`) turns the store on from `STORE_ON` and the bucket alone. An empty `STORE_SITES` is a valid setting and means that only a native device presses.
- A member's route takes the app's way in from its proof header before it looks at a browser's origin or session (`memberRoute`, `apps/desk-hub/src/store-routes.ts`). The proof is checked against the device's own key (`checkStoreRequest`), and a press by `native-mac` likewise (`PRESS_SIGNERS`).
- The routes are on the hub's own address, behind the same Access application as the app's other calls. So the app needs no address, host or deployment it does not use today.

**The production hub already serves it.** It runs master `e2ba86bff` (deployed 2026-12-20) with `STORE_ON` on and no site. No hub or protocol source has changed on master since. The app's signed way in has not been tried against it; that is the first step of switching on. Production deploys have been open to agents since 2026-12-19 (`apps/desk-hub/deploy/README.md`, "Production runs"). **H8 needs no hub deployment.**

**Both Macs run builds with the machine's half of the store, off.** This Mac's installed app is `9939dfd50` and the other's is `314b72e46`. Both have the task and question kinds behind `MAWS_STORE_TASKS` and `MAWS_QUESTION_STORE`. Neither has `store-sync-every-session`; without it the tasks of cleared, ended and private sessions would still be held back. Both have sminos 1.130.5 (the tasks set at 11, the sheet's at 6), which take every press L1 and L2 send.

**What the app has already.**

- Main holds the signed-in session with the device's signing key and the hub's headers (`src/main/org/session.ts`: `identity.channelKey`, `hub.headers()`), and a hub socket with liveness, backoff and wake handling (`src/main/org/registry-feed.ts`, `hub-socket.ts`).
- H7's board draws several Macs' parts, this Mac's being one with a door's host and no copy (`BoardPartsProps`, S2). It has every word and state of a press. H7's sheet draws from a copy.
- Fleet Web has a tested client of the member's routes: the copy and its reconciling (`apps/fleet-web/src/store/copy.ts`), sending with its one-minute resend and the unknown arrival (`store/press.ts`), and the adapters from both to H7's hosts (`places/hosts/`, `places/parts.ts`).

**What another Mac shows today.** Awake: its sessions' requests, questions, and a mark for a session with a blocking task, over the link; the mark opens nothing, since the board reads this Mac alone (`localTaskOf`). Asleep: that attention greys after a minute, leaves the Dock's count, and nothing can be answered.

## Design

### 1. One client, in the app's main process [binding]

**Main holds the only client of the store, for every window and every other Mac.** The device key, the hub's headers, the notifier, the Dock's badge and the attention of other machines are all in main; a client in each window would need the key outside main and would notify once a window. The daemon (`mawsd`) is not the place either: it holds the machine's credential, not the person's device, and its role is to send this Mac's records up.

- **Its life is the session's.** It runs while `OrgSession.current()` has a hub. A sign-out, another member or device, or the feed's close `4403` stops it, empties it, and tells the windows. A new head of the org's state restarts nothing.
- **It is memory only.** Nothing of another Mac's records is written to this disk: a signed-out or removed device must keep nothing (Fleet Web's rule, for the same reason). After a start with the hub down, other Macs' tasks are therefore not shown, and Tasks says so. *Weighed:* a cache on disk. It buys only that one case, and brings the eviction and revocation rules the remote workstation design needed for transcripts.
- **It never reads this Mac's own records.** The machine whose ref is this Mac's (`localMachine()`) is left out before its index is asked for, so this Mac's part always comes from its own services.
- **It reads `task` and `question` alone.** The index lists every kind that is on; the other kinds' records are not fetched.
- **Every request is signed** by `signStoreRequest` with `identity.channelKey`, over its own method, path with query, and body hash, at the time it is sent; a press by `signPress` with the same key and no certificate. A proof is made anew for each try and never kept. The hub refuses one more than a minute off its clock; the client reads that refusal as its own cause ("this Mac's clock is off"), or it would look like an outage for ever.

**Fleet Web's client is moved, not copied.** The copy, the pressing and the two host adapters move to `src/shared/store-client/`, and both surfaces import them there. What differs is given by the surface:

| | Fleet Web | the app |
|---|---|---|
| calls and feed | the browser's `fetch` and `WebSocket`, under its cookie | main's, each signed |
| signer | the sign-in's certified key | the device key, no certificate |
| machines and kinds | all | all but this Mac; `task`, `question` |
| a line's `by` | `desk` | `maws` (`pressBy`) |
| the re-read every two minutes | kept | off (section 2) |
| a file's address | the route's own | an object URL of bytes read through main |
| diagrams, opening a path | no | as the app's own cards; a path opens only while the link to that Mac is up |

*Why move it:* the reconcile, the resend rule and "unknown is never not sent" are where a second implementation would go wrong, and they have suites. The move must not change what Fleet Web's page runs beyond the seams above; its suites pass unedited except for import paths. A Fleet Web bundle change is reviewed as a security change (`apps/fleet-web/CLAUDE.md`), so the move is a commit of its own. The modules import no Node module, since the hosted page bundles them.

### 2. How a change reaches a window: no polling [binding]

- **Hub to main:** the member's feed (`/api/store/socket`), which names a machine and its kinds, or a press. Main reads that machine's index and fetches only the records whose digests moved.
- **What replaces the timer.** Fleet Web reads everything again every two minutes because a page cannot tell that its socket died. Main can: a protocol ping with a deadline, and the wake source, as `registry-feed.ts` uses them. So main reads everything again when the feed opens, and never on a clock.
- **Main to window:** a window asks once for what main holds, then is sent changes: the state of the connection, a Mac's part (name, `PartCopy`, presses with their lines), and the records added, replaced or removed. Changes carry a rising number; a window that misses one, reloads or reconnects asks for the whole again. Records cross only where they changed.
- **The window keeps them in a store** with the same reading surface the host adapters take (`machines`, `records`, `presses`), and hands the components new arrays exactly when something moved. H7's components read by identity.
- **Window to main:** press, send again, take back, read a file's bytes in pages, and (L2) upload a picture. Main refuses a press for this Mac, for a kind other than the two, or for a record not in its copy. The retries of a press of unknown arrival live in main, so they outlive a window's reload.

These commands and events belong to the app's main process alone. They add nothing to the wire between app, daemon and engine host.

### 3. Tasks: one list [binding where it says so]

**The Tasks page gives H7's board its parts:** this Mac's as today (its services, its door's host, `copy: null`), then one for each other Mac.

- **A Mac is named on a row only where more than one Mac has a part.** That is H7's S10. The app decides which Macs have one: a Mac whose index at the hub names the task kind, whether it is on, off now, behind or gone. A Mac that never sent tasks has no part, so an owner with one Mac, or one signed out, sees today's page exactly. The same rule brings the Mac filter.
- **The address of a task gains an optional machine.** The Tasks destination is stored in a layout that the installed build also reads, and that build rejects a destination with a member it does not know (it then shows the tabs). So the member is written only for another Mac's task, never as null. An address whose Mac has no part opens the list.
- **A press goes through one way in, `press` on that Mac's store host.** This Mac's acts keep their own path untouched.
- **The row in the sidebar counts every Mac.** Blocking tasks of all parts, less those with a Done, Decline or Dismiss under way (H7's `awaited`, the one rule for this); a stub with a notice counts. With none blocking, the open tasks. A Mac's tasks count from its copy while it is asleep and while the hub is down. The row shows wherever any part is on, so also where this Mac's own board is off.
- **Everywhere a waiting task opens the board, it now opens it at that Mac's task:** the hover card, the "Waiting for you" card, a project's list, Overview. Today another Mac's opens nothing.

**How a press reads.** The words are H7's, which the owner approved on 2026-12-07, and nothing here adds to them:

| the press | the row and the card | in the counts |
|---|---|---|
| waiting at the hub | "Sent · waiting for ‹Mac›", with Take back | out, for a Done or Decline |
| handed to its Mac | "Sent · ‹Mac› has it" | out |
| applied, copy not yet updated | "Applied on ‹Mac› · updating" | out |
| refused | "Not applied: …" with the reason; the note that was sent is kept | back in, where the task is still open |
| arrival not known | "The connection dropped, so it is not known whether this was sent. Sending again is safe." | in |

Two rules are the app's own:

- **While the hub cannot be reached, a press is not started.** It is answered at once as not sent, with "Not connected to the hub: nothing was sent.", and the note stays in its field. Starting one would only end as "not known" a minute later.
- **A refusal is told once, as a toast with Open,** when a press this app made comes back not applied and its card is not on screen. A press can wait for hours, and the owner has moved on: the session it was for would otherwise return to Needs attention, or not, with no reason given.

Dismiss and attaching a file are not offered on another Mac's task until L3 (H7's S14).

### 4. Questions: the store replaces the link [binding]

**Where a Mac's copy says questions are on, its questions come from the store alone, whether that Mac is awake or asleep.** Its sheet items on the link are ignored, and a Send goes to the hub. Where questions are off there, the link carries them exactly as today. The composite's section 13 says "replaces"; this keeps it. A Mac's blocking-task marks move by the same rule with the task kind.

**While that Mac is awake, its own word is asked too.** A copy that says "on" can be left behind: a Mac put back to a build that sends nothing makes no call, so its last copy stands at the hub for thirty days, still "on", and the app would show old questions and ignore the live ones. The owner does go back and forth between builds. So the daemon lists on the link which kinds it is sending now, as it lists its other abilities, and while the link is up a kind it does not list is off for the app: its questions come over the link, and its tasks read as switched off there. While the link is down the copy's word is all there is, and stands.

*Why not the store standing behind the link while the Mac is awake.* It would answer an awake Mac a little faster and survive a hub outage. But every question would then have two roads, two ways to be sent (one answered at once, one that waits), and a hand-over at each sleep, wake and network loss. An answer sent on one road as it closes would leave its question open on the other. The cost of replacing is small: an awake Mac answers in seconds rather than at once, and in a hub outage a question on another Mac can be read but not answered from its sheet. Where the link is a direct one, its conversation can still be opened and written in. The Mac itself is never affected.

**One question is one item, whichever road it came by.** Main makes the store's items with the functions the Mac's own spine uses (`sheetItemsOf`, `boardItemsOf`), from the copied records, so an item has the same id and times as the link's did. That is what lets the roads change over without a second notice and without waking a snoozed session: the notifier's memory and what a snooze covers are both held by those.

- **They enter in one place:** where main already merges a Mac's attention (`src/main/lane-b/remote-attention.ts`). The sidebar's placing rule, the Dock's badge, the notifier and the cards then need no second source.
- **A store's item is not greyed when the link drops.** Greying means "cannot be acted on", and these can. The session's other requests, which only the link can answer, grey as today.
- **An act under way takes its item out**, an answer's and a Done's or Decline's alike: the session leaves Needs attention for the place the triage rule gives it. A refusal puts the item back only where the question or the task is still open.
- **The sheet itself is unchanged for the reader.** `useSessionSheet`, which the side sheet, Overview, the project list and the channel card share, gives H7's store host, copy, presses and `shown` for such a Mac. Drafts are kept by the same key on both roads, so a draft survives the change-over. A picture can now be pasted into an answer for another Mac, which the link never allowed.
- **What stays on the link:** the outcome of a question already closed, drawn in an open transcript (`sheet.lookup`). A copy holds open questions only, and a transcript needs the link anyway.

**A question must have a row to stand on [binding].** The sidebar lists sessions, and an item whose session it cannot find is shown nowhere. For a terminal session the record's keeper is the row's id. For a session MAWS runs, the row goes by MAWS's own session id, which no record carries today; the link used to say which was which. So:

- The Mac adds it: a question's body and a task's body each gain an optional member naming the MAWS session its keeper, or the task's target, runs as. The endpoint already holds that join, and it moves the kind's stamp. It lands with L1's machine half, before any Mac sends its first record. No page or app that reads a copy has shipped, so the strict body schemas can take a member now with no reader to break.
- Where no row exists still (the listing is gone, or this app started while that Mac was asleep), the app draws one from the copy: the question or the task's title, its Mac, under Needs attention. It opens the sheet, or the task.

**A session whose Mac is offline.** Its row opens its space as any does. The chat cannot be read, so the main area says that ‹Mac› is offline and draws under it what waits: the sheet in place, and a line for each blocking task. This is the one new arrangement H8 needs in the redesign.

### 5. Notices: one each [binding]

- **A question** is told once by the rule it has (`remote-questions.ts`, "Notify once per question"): its key and its memory across restarts stay, and only its source changes.
- **A blocking task on another Mac** is told once for each time it comes to wait: once for each notice id of its record, which H3 derives from the task's id and opening. On this Mac the asking agent's own notification says it; for another Mac nothing does, and this is the Task Board's R30.
- **What was already waiting is not told.** The first time a kind of a Mac is met, and at the app's start, its items are taken as known. "First met" is kept for each kind of each Mac: a Mac already known for questions must not announce its whole backlog of tasks. The memory is the existing file, which the older build also reads and writes, so a task is a string among the ones it holds.
- A click opens the task or the sheet. Whether a system notification is posted while MAWS is not in front is the owner's (below).

The hub's pushes to the phone do not change: they go by the browser's subscription, and none reads the store.

### 6. Asleep, hub down, old [binding]

| | what shows | acting |
|---|---|---|
| **The Mac is offline** (the app's link is down) | its tasks and questions, with "‹Mac› is offline · copy from 2 h ago" at the head of its part and on its cards | works; the press waits |
| **The Mac is awake, nothing changed for hours** | nothing about age | works |
| **The hub is down** | what was last received stays; one line, "The hub can't be reached · other Macs' tasks as of 14:02" | other Macs': not started (section 3). This Mac's: as ever |
| **The hub is down at the app's start** | this Mac's tasks, and "The hub can't be reached, so tasks on your other Macs aren't shown." | this Mac's |
| **Not heard from for 30 days** | H7's line that ‹Mac› is not shown | none |
| **Tasks or questions switched off there** | H7's line for tasks; the link for questions | none; the link's |
| **Signed out** | this Mac alone, as today | this Mac's |

**"Offline" is the app's own knowledge.** H7 can judge only by the Mac's last call to the hub, so it calls a Mac with nothing to say old after ten minutes. The app has a better witness, its link, and already has the word and the rule for it (`phaseOf`, one minute). So `PartCopy` gains one optional member saying whether the Mac is reachable, `copyBehind` reads it first, and the app fills it. A page that cannot fill it draws as before, and MAWS #1088 can fill the same member from the hub later. "Asleep" is never said, since a closed lid and a lost network look alike.

**This Mac's own tasks and questions never pass through the hub to be shown here.** Sending them up, so that another Mac can show them, is that switch's matter (below) and changes nothing on this Mac.

### 7. Landing

**L1 — other Macs' tasks.** The smallest thing the owner can use: tasks are what does not show at all today, and the board's door needs nothing new.

1. The machine half, on master once `store-sync-every-session` has merged: the session's name in the two bodies, and the kinds being sent listed on the link (both in section 4). No switch moves.
2. The shared client's move, then main's client and its commands, on master. Nothing visible.
3. The Tasks page, the row's count, the address with a machine, opening another Mac's task from its session, and section 6's lines for tasks. Built on the redesign's branch, which has changed the row, the board's store and what surrounds them. If #1205 has not merged when 1 and 2 are done, it is made on that branch; if the redesign is set aside, the same change on master is small.

After it, a question on another Mac is as today: while that Mac is awake.

**L2 — questions, attention and notices.** Sections 4 and 5 whole, on the redesign: the attention sidebar is where a waiting question is found, and today's sidebar is not worth fitting.

**L3 — the rest.** In any order, each its own change:

- The link's road for questions goes, on both sides, once no Mac of the owner's needs it: the `sheet` feed, `sheet.view`, `sheet.body` and `sheet.put` over the link, and their part of `remote-attention.ts`. `sheet.lookup` stays. C6.2 retires with it.
- Dismiss on another Mac's task: one row in `TASK_PRESS_ACTS` and the composite's counting rule for it, which H7 wrote for Done and Decline.
- Files on an act, after doperpowers #723's tasks gate and H3's M7.
- H3's stamp takes the delivery receipts, so "told the agent" is current on another Mac's card (the composite's section 9 binds it).
- A session's own cards and `t12` mentions for another Mac's tasks. A question's video (#1143).

### Architectural notes (provisional)

- `src/shared/store-host` and the two component directories may import the protocol package as types only (`test/support/protocol-guard.test.ts`); the moved client is a host's module and may import its values.
- A feed admitted by a proof holds after the proof's minute; the hub judges the device again at each frame and closes `4403` when it no longer stands.
- `LiveCopy` holds a press's lines after the hub erased them, which is what gives a refused note back. Keep that memory across a feed reconnect and drop it only with the session.
- A board can hold several hundred tasks. The first hand-over to a window is a few megabytes; after it, only changes cross.

## Switching on

**What truly blocks, and what does not:**

| | blocks | why |
|---|---|---|
| `store-sync-every-session` merged and installed on the sending Mac | **yes** | without it, tasks of cleared, ended or private sessions are held back and only counted |
| L1 (L2) installed on the reading Mac | **yes** | there is no reader without it |
| the rehearsal below | **yes** | the owner was told nothing is switched on before it, and a real door has never taken a press |
| the hub's deployment | no | production already serves the store (Grounding). An agent deploys the hub half of `store-sync-every-session` in its own time: the two halves are compatible in either order |
| the hosted site, `STORE_SITES`, the phone | no | the app uses neither |
| doperpowers #826, the mark of privacy | no | closed; the rule it served is gone |
| doperpowers #723, the tasks gate | no | it adds files on an act, and the time of the press in what the agent is told |
| MAWS #1006's rest | no | M6 (defer) is a proof the rehearsal gives; M7 is files; the receipts' stamp leaves one line on a card late. Clause 16, a live run on staging, is replaced by the rehearsal |
| MAWS #1098, `linked()` | not for tasks; for questions, no while the org has one member | it guarded a private session's records. What is left is a sheet briefly sent or judged under an old owner or keeper; with one owner the first cannot differ, and the door judges the second itself. Fix it before a second member joins |
| MAWS #1088 | no | the app knows from its link |

**The rehearsal: both Macs, none of the owner's records.** The hub's local runtime (`apps/desk-hub/local/run.ts`, its store on) runs on one Mac, and the other reaches it through a forwarded loopback port, since a development session accepts no other hub (`src/main/org/dev-session.ts`). Each Mac runs a development build with a profile and a sminos home made for the run, and the kinds on by their variables there alone. It needs no deployment, no sign-in of the owner's and no staging organization, and it runs the real door on a real second Mac. *Weighed:* the staging hub, as the composite says. That needs both Macs enrolled in the staging organization and the owner's sign-in to it, and adds only the hosted runtime, which the next step meets first with no records.

It passes when each of these is seen, the sending Mac's daemon being stopped for "offline":

1. Its tasks appear in the reading Mac's list with its name, and this Mac's are untouched.
2. Done with a note, offline: "waiting", out of the count; the daemon starts; applied once, and the asking session is told.
3. The same task closed at its own Mac first: "Not applied: already answered at ‹Mac›".
4. A Defer to a day that has passed when it arrives says so; Take back works while waiting.
5. The daemon killed between applying and answering: still applied once.
6. The hub stopped: last copy, the line, this Mac's tasks usable; started again: caught up with nothing doubled.
7. The sending Mac's switch turned off: its records are gone from the reading Mac and from the hub. That Mac started again with a build that sends nothing, its copy still at the hub: the reading Mac shows no old task or question once the link is up.
8. For L2: the same with a question of a terminal session and of one MAWS runs; one notice each across a restart of either side and across the change from link to store.

**Then the owner's yes, then this order:**

1. Install the build with L1 on both Macs (a swap window, kept by the landing architect). Nothing is on. The app's client now asks the production hub for its machines and opens the feed; its log shows both answered. That is the first proof of the signed way in against the real hub, and it carries no record.
2. The other Mac: `MAWS_STORE_TASKS=1` in its daemon's environment. Its tasks appear here. Compare them with that Mac's own list, and press one Done.
3. After a day with nothing wrong, `STORE_TASKS_DEFAULT_ON` turns on in a change of its own, and with the next install every Mac sends its tasks. From then this Mac's tasks show on the other too.
4. The same for questions after L2, with `MAWS_QUESTION_STORE`.

*Going back:* set the variable to `0`, never unset it. At `0` the Mac sends an empty list, the hub drops that Mac's records at once, and its questions return to the link. Unset, tasks read as off where they were ever on, but questions send nothing at all and leave their last copy at the hub; L2 gives questions the same marker tasks have (`STORE_TASKS_MARKER`) before their switch moves. A Mac put back to an older build is covered by section 4's rule while it is awake. An app without H8 ignores the store.

## The owner's to decide

1. **A notification when MAWS is not in front.** "When an agent on your other Mac asks a question or gives you a blocking task, should macOS show a notification even if you're in another app?" Recommended: **yes, one for each**. Today a question from the other Mac is announced only inside MAWS, because a terminal on the same Mac would show it too. For another Mac no terminal is in front of you.
2. **The pictures**, before the screens are built: below.
3. **Switching on**, after the rehearsal: "Your other Mac will start sending its tasks (later, its questions) to your hub, where this Mac reads them. May I turn it on?" It is asked once for tasks and once for questions.

**Pictures needed**, on the redesign, both themes, from invented records:

- *L1:* Tasks with two Macs: names on rows, the Mac filter, one waiting row; the head line for an offline Mac; the two hub-down lines; a card of an offline Mac's task with a press waiting, and one not applied; the not-applied toast. H7's states were approved on the old look, so these confirm them on the new one.
- *L2:* the attention sidebar with a question from an offline Mac, and the same session after its answer was sent; a session of an offline Mac opened, with its question under the offline line; a row made from a copy alone; the notification for a task and for a question.

## Acceptance & Verification

Hosted gates, on the hub's local runtime with a built daemon as the other Mac, on H3's and H4's scenes (`test/endpoint/task-store.local.test.ts`, `question-store.local.test.ts`) with the app's client as the member:

1. With a signed-in native device and a hub whose site list is empty, the client reads another machine's tasks and its press is applied once by the door. No call for this machine's index or records is made.
2. A change on the other machine reaches a window with no request made on a timer: over five idle minutes, the client's captured requests are pings alone. After a dropped socket and after a wake, everything is read again once.
3. Sign-out, and a device removed from the org, empty every window and main, and nothing of a record is on disk.
4. Every row of section 3's table is reached from a real fate, with the count as it says. With the hub unreachable a press makes no request and the note stays.
5. The same question by the link and then by the store, across a switch turned on, a sleep and an app restart, is told once, does not wake a session snoozed over it, and keeps its draft.
6. A copy that says questions are on, from a Mac whose live link does not list them, leaves its questions to the link. A question of a MAWS-run session whose Mac has been offline since before the app started has a row and can be answered.
7. A new blocking task is told once, and a Mac's first copy tells none, also where that Mac was known for questions.
8. With no other Mac, signed out, or with every kind off, the Tasks page, its row and the sheet draw as before, and their suites pass unedited. The build before H8 opens a layout left on another Mac's task and shows the tabs.
9. Fleet Web's suites pass with import paths alone edited, and its page bundles no Node module.

Then the two-Mac rehearsal, and the owner's own use after each switch. Gates: `scripts/ci-gate.sh "$PWD" --gates static,unit,probes`, with the e2e groups the change touches; the app's runs on macOS follow the load rule.

**Reviews.** One architectural review of this document. `doperpowers:review-code` at `high` for main's client (it signs with the device key) and for L2 (two sources of one attention, once each); `medium` for the Tasks page and each part of L3.

## For the composite's writer

- **H8, purpose, acceptance and edges:** messages and the read mark are out; "after Fleet Web" and "no task before the mark of privacy" are void; the Tasks page stays (Fleet View's R30 is withdrawn). Of ux-wave's six conditions, the store "a machine in the renderer" is held as one window store fed by main's one client, and the default is this Mac's part; the other five hold as written.
- **Section 13:** "replaces the link" holds for questions and for blocking-task marks, a Mac at a time, where its copy says the kind is on; `sheet.lookup` stays on the link. "It comes after Fleet Web" goes.
- **H4:** the question kind gains the tasks kind's marker, so a variable unset after it was on sends an empty list.
- **Sections 9 and 10:** a task's and a question's body may name the MAWS session its target or keeper runs as.
- **Section 16 and Z7:** `PartCopy` gains whether the Mac is reachable, where a surface knows it.
- **H3, "The switch":** the staging run is replaced by the two-Mac rehearsal here.

## Outcomes & Retrospective

Pending.
