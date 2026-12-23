# The hosted store, H8 — the MAWS app shows other Macs' tasks and questions (2026-12-22)

Child H8 of `docs/doperpowers/specs/2026-12-03-hosted-store-design.md` ("the composite"), MAWS #997, written against MAWS `be7ce5e12`. Its contracts: Z2 (a press), Z4 (a member's routes), Z7 (a store's host; H7's document, Interfaces). Design only; nothing here is built.

Four things changed since the composite described this child, and this document follows them:

- **Messages are out.** The owner declined a message inbox, channels and a full-window fleet mode in the app (2026-12-22; MAWS #1020 closed). H8 reads and presses the kinds `task` and `question` and no other.
- **The hosted site and the phone are deferred.** Nothing here may need them.
- **No private exception.** Every session's records sync (branch `store-sync-every-session`). There is no private count and no mark of privacy to wait for (doperpowers #826 closed).
- **The app is being redesigned** (pull request #1205, with branches `ux-attention` and `ux-session-tabs` on it). The surfaces named here are the redesign's.

## Purpose

The owner sits at one Mac while agents work on several. After this change:

- **Tasks** lists the tasks of every Mac of theirs, in one list. A Done, a Decline, a comment or a Reopen on another Mac's task works like one on this Mac's, also while that Mac is asleep. It is applied when that Mac is next online.
- A question asked by an agent on another Mac can be answered here while that Mac is asleep. While it is awake, everything about its questions is as today.
- There is no second sign-in: the app uses the organization sign-in and the device key it already has.

*To see it:* stop the other Mac. Open Tasks on this one, choose a blocking task of the other Mac, press Done. The row says "Sent · waiting for ‹Mac›". Start the other Mac: in seconds the task is under Closed, and the agent that asked has been told.

Terms: the **hub** is the owner's hosted service. A **copy** is what the hub holds of one Mac's tasks and questions, as that Mac last sent them. A **press** is one signed act of the owner's, kept at the hub until its Mac answers it. The **link** is the app's live, sealed connection to another Mac's daemon (RL2), which works only while that Mac is awake. A **kind** is `task` or `question`. The **door** is sminos's own command on a Mac, the one writer of its tasks and question sheets.

## Progress

- [x] (2026-12-22) Written; one architectural review, its findings settled in the text.
- [x] (2026-12-22) Section 6 reviewed again on its own against the merged attention sidebar; its rule for which road is later, what counts as settled, the sheet's return to the link and Take back rewritten from the findings.
- [ ] The owner has seen L1's pictures.
- [ ] **L1, other Macs' tasks:** T1 to T6 (section 8), T7 when its sminos change exists.
  - [x] (2026-12-22) T1: the link lists the kinds a daemon sends (RL2 minor 21), and the receipts are in the task kind's stamp. On branch `hosted-store-h8-t1`, not merged.
  - [x] (2026-12-22) T2: the store's client is `src/shared/store-client/`, and a failed read is made again. On branch `hosted-store-h8-l1`, not merged.
  - [x] (2026-12-22) T3: the app's one client is `src/main/store/`, with its file, its commands and its events (`org.store.*`). Acceptance 1 to 4 run against the hub's local runtime in `test/endpoint/store-app.local.test.ts`, 5 with a stand-in link in `src/main/store/store.test.ts`. On the same branch, not merged. T4 draws from `WindowCopy` (`src/shared/store-client/window.ts`).
  - [x] (2026-12-22) T4: the Tasks page and its row over the other Macs' tasks, `src/renderer/src/task-board-app/other-macs.ts` and the hosts beside it. On branch `hosted-store-h8-t4` (over `ux-renewal`), not merged. Acceptance 6 runs against the hub's local runtime in `test/endpoint/store-app.local.test.ts`, but for a press whose arrival is not known; that one, 7 and 8 are held at the window, by what main tells it, in `other-macs.test.tsx`.
- [ ] The owner has seen L2's pictures.
- [ ] **L2, questions while a Mac is offline:** Q1 to Q5.
  - [x] (2026-12-22) Q1: the mark, the open ids, the MAWS session and the archived word, and the questions kind's marker. On branch `hosted-store-h8-q1`, not merged. `waitingQuestions` (`src/shared/sheet/model.ts`) is the one rule for what is open; Q2 judges the copy's word from the raw body with it, not from `sheetOfRecord`, which strikes lines by the presses.
  - [x] (2026-12-23) Q2: `src/shared/attention/offline.ts` is the rule and its table of cases; `src/main/store/waits.ts` is main's one judge of what waits, joined in `remote-attention.ts`. `remote.attention` names the items that can be answered and the records the store draws. On branch `hosted-store-h8-l2`, not merged.
  - [x] (2026-12-23) Q3: `src/renderer/src/tools/sheet/stored.ts` says what a window draws a sheet from, `src/renderer/src/sheet/memory.ts` folds one memory over the two roads. Acceptance 12 and 15 run against the hub's local runtime in `test/endpoint/question-app.local.test.ts`, with the link and the minute stood in for; the road's change under a Send at the component, in `src/renderer/src/sheet/roads.test.tsx`. On the same branch, not merged.
  - [x] (2026-12-23) Q4: a session whose Mac is offline, `src/renderer/src/session/offline/`: `what-waits.ts` says what the main area draws, `offline-session.test.tsx` holds acceptance 15's window. An open of a question whose sheet the main area draws goes there (`tools/sheet/in-main.ts`). On branch `hosted-store-h8-q4`, not merged. Not yet seen between two Macs.
- [x] (2026-12-23) The rehearsal between two Macs ran, and what it found is fixed on branch `hosted-store-h8-fixes`, not merged; what was accepted is in the tech-debt tracker. Not yet run again between two Macs.
- [ ] **N, macOS notifications:** last, and it may be dropped.

## Grounding: what exists, checked 2026-12-22

**The store works with no hosted site.**

- `storeConfig` (`apps/desk-hub/src/env.ts`) turns the store on from `STORE_ON` and the bucket alone. An empty `STORE_SITES` is a valid setting and means that only a native device presses.
- A member's route takes the app's way in from its proof header before it looks at a browser's origin or session (`memberRoute`, `apps/desk-hub/src/store-routes.ts`). The proof is checked against the device's own key (`checkStoreRequest`), and a press by `native-mac` likewise (`PRESS_SIGNERS`).
- The routes are on the hub's own address, behind the same Access application as the app's other calls. So the app needs no address, host or deployment it does not use today.

**The production hub already serves it.** It runs master `e2ba86bff` (deployed 2026-12-20) with `STORE_ON` on and no site. No hub or protocol source has changed on master since. The app's signed way in has not been tried against it; that is the first step of switching on. **No part of H8 needs a hub deployment**: not L1, not L2, not N.

**Both Macs run builds with the machine's half of the store, off.** This Mac's installed app is `9939dfd50` and the other's is `314b72e46`. Both have the task and question kinds behind `MAWS_STORE_TASKS` and `MAWS_QUESTION_STORE`. Neither has `store-sync-every-session`; without it the tasks of cleared, ended and private sessions would still be held back. Both have sminos 1.130.5 (the tasks set at 11, the sheet's at 6).

**What the app has already.**

- Main holds the signed-in session with the device's signing key and the hub's headers (`src/main/org/session.ts`: `identity.channelKey`, `hub.headers()`), and a hub socket with liveness, backoff and wake handling (`src/main/org/registry-feed.ts`, `hub-socket.ts`).
- H7's board draws several Macs' parts, this Mac's being one with a door's host and no copy (`BoardPartsProps`, S2). It has every word and state of a press. H7's sheet draws from a copy.
- Fleet Web has a tested client of the member's routes: the copy and its reconciling (`apps/fleet-web/src/store/copy.ts`), sending with its one-minute resend and the unknown arrival (`store/press.ts`), and the adapters from both to H7's hosts (`places/hosts/`, `places/parts.ts`).

**What does not hold today, and shapes the design:**

- **A change hint can be lost for good.** The hub's `tell()` (`apps/desk-hub/src/objects/store.ts`) says a change once and logs a failure; the Registry never retries a frame. A healthy socket proves nothing about hints. `LiveCopy` in turn logs a failed read and waits for the next hint or its two-minute re-read.
- **The door cannot tell which deferral an act was meant for.** An `undefer` line names the task alone and clears whatever deferral stands. A `defer` names the revision, which a deferral does not advance, and replaces the one that stands (`_defer`, `_undefer` in sminos's `sminos_tasks.py`). A press that waited a night would undo a decision made since.
- **The index cannot say that a copy is whole.** It names the records the hub holds whole. It has no count of what the Mac listed, no baseline, and no sign that some are still on their way.
- **A delivery does not move a task's stamp.** `boardStamp` reads the tasks' store alone, not the delivery receipts beside it, so a copy can say "owed" for ever.

**What another Mac shows today.** Awake: its sessions' requests, questions, and a mark for a session with a blocking task, over the link; the mark opens nothing, since the board reads this Mac alone. A new question is announced once inside MAWS while MAWS is in front. Asleep: all of that greys after a minute, leaves the Dock's count, and nothing can be answered.

## Design

### 1. One client, in the app's main process [binding]

**Main holds the only client of the store, for every window and every other Mac.** The device key, the hub's headers, the Dock's badge and the attention of other machines are all in main; a client in each window would need the key outside main. The daemon (`mawsd`) is not the place either: it holds the machine's credential, not the person's device, and its role is to send this Mac's records up.

- **Its life is the session's.** It runs while `OrgSession.current()` has a hub. A sign-out, another member or device, or the feed's close `4403` stops it, empties it, and tells the windows. Where only the hub's sign-in has ended, the acts' file stays: the device is still in the org, and its acts are settled once the sign-in is made again. A new head of the org's state restarts nothing.
- **No record of another Mac is written to this disk:** a signed-out or removed device must keep nothing. After a start with the hub down, other Macs' tasks are therefore not shown, and Tasks says so. *Weighed:* a cache on disk. It buys only that one case, and brings eviction and revocation rules.
- **Two small things are kept, in one file of the app's own data,** erased at sign-out and at the device's removal, and at a start that finds another member or another device: the acts of this device not yet settled (section 4), and each Mac's last word on which kinds it sends (section 5).
- **It never reads this Mac's own records.** The machine whose ref is this Mac's (`localMachine()`) is left out before its index is asked for, so this Mac's part always comes from its own services.
- **It reads `task`, and from L2 `question`, alone.** The other kinds' records are not fetched.
- **Every request is signed** by `signStoreRequest` with `identity.channelKey`, over its own method, path with query, and body hash, at the time it is sent; a press by `signPress` with the same key and no certificate. A proof is made anew for each try and never kept. The hub refuses one more than a minute off its clock; the client reads that refusal as its own cause ("this Mac's clock is off"), or it would look like an outage for ever.

**Fleet Web's client is moved, not copied.** The copy, the pressing and the two host adapters move to `src/shared/store-client/`, and both surfaces import them there. What differs is given by the surface:

| | Fleet Web | the app |
|---|---|---|
| calls and feed | the browser's `fetch` and `WebSocket`, under its cookie | main's, each signed |
| signer | the sign-in's certified key | the device key, no certificate |
| machines and kinds | all | all but this Mac; `task`, later `question` |
| a line's `by` | `desk` | `maws` (`pressBy`) |
| the re-read every two minutes, the retry of a failed read | both | both |
| a file's address | the route's own | an object URL of bytes read through main |
| diagrams, opening a path | no | as the app's own cards; a path opens only while the link to that Mac is up |

*Why move it:* the reconcile, the resend rule and "unknown is never not sent" are where a second implementation would go wrong, and they have suites. The move is a commit that changes nothing Fleet Web's page does; the retry (section 2) is the next one, with its own cases. A Fleet Web bundle change is reviewed as a security change (`apps/fleet-web/CLAUDE.md`). The modules import no Node module, since the hosted page bundles them.

### 2. The app catches up whatever is lost [binding]

- **A hint makes it quick.** The member's feed (`/api/store/socket`) names a machine and its kinds, or a press. Main reads that machine's index and fetches only the records whose digests moved.
- **A re-read makes it certain.** Every two minutes, and whenever the feed opens or this Mac wakes, main reads the machine list and each Mac's index, and again only the records that moved. An idle app spends one small request a Mac every two minutes. That is Fleet Web's own re-read, kept, since no hint is ever sure.
- **A read that fails is tried again** after two seconds, then doubling to a minute, until it succeeds or the session ends, for that Mac alone.
- **The bound:** with the hub reachable, what the app shows is no older than two minutes and the time of one read, whichever hints were lost.
- **Main to window:** a window asks once for what main holds, then is sent changes: the state of the connection, a Mac's part (name, `PartCopy`, presses with their lines), and the records added, replaced or removed. Changes carry a rising number; a window that misses one, reloads or reconnects asks for the whole again. The re-read sends a window nothing where nothing moved.
- **The window keeps them in a store** with the same reading surface the host adapters take (`machines`, `records`, `presses`), and hands the components new arrays exactly when something moved. H7's components read by identity.
- **Window to main:** press, send again, take back, read a file's bytes in pages, and (L2) upload a picture. Main refuses a press for this Mac, for a kind it does not read, or for a record not in its copy. The retries of a press of unknown arrival live in main, so they outlive a window's reload.

These commands and events belong to the app's main process alone. They add nothing to the wire between app, daemon and engine host.

### 3. Tasks: one list [binding where it says so]

**The Tasks page gives H7's board its parts:** this Mac's as today (its services, its door's host, `copy: null`), then one for each other Mac.

- **A Mac is named on a row only where more than one Mac has a part.** That is H7's S10. The app decides which Macs have one: a Mac whose index at the hub names the task kind, whether it is on, off now, behind or gone. A Mac that never sent tasks has no part, so an owner with one Mac, or one signed out, sees today's page exactly. The same rule brings the Mac filter.
- **A part still being read says so.** Until the app holds every record a Mac's index names, that part's head says it is loading, and its tasks add nothing to the count. What the app cannot see is a record that has not reached the hub. That matters once, while a Mac sends its tasks for the first time: the list then grows for a while, and nothing is announced by it. The step that switches a Mac on compares the two lists before the owner is told it works.
- **The address of a task gains an optional machine.** The Tasks destination is stored in a layout that the installed build also reads, and that build rejects a destination with a member it does not know (it then shows the tabs). So the member is written only for another Mac's task, never as null. An address whose Mac has no part opens the list.
- **A press goes through one way in, `press` on that Mac's store host.** This Mac's acts keep their own path untouched.
- **The row in the sidebar counts every Mac.** Blocking tasks of all parts, less those with a Done, Decline or Dismiss under way (H7's `awaited`, the one rule for this); a stub with a notice counts. With none blocking, the open tasks. A Mac's tasks count from its copy while it is asleep and while the hub is down. The row shows wherever any part is on, so also where this Mac's own board is off.
- **L1 announces nothing.** A new task on another Mac is seen in the list and in the count.

### 4. An act on another Mac's task [binding]

**What is offered.** An act may be applied hours after it was pressed, so it must carry what the owner was looking at.

| act | what it names | offered |
|---|---|---|
| Done, Decline | the task's revision; the door refuses another | from the start |
| Reopen | the task and its revision, closed | from the start |
| Comment | the task alone, on purpose: it is words to the agent, not a decision about one version | from the start |
| Defer, Move to Open | the task, and **the deferral that was shown, or that none was** | once that Mac's set has the version below |
| Dismiss, a file on an act | | later (section 8, "After L1") |

**The sminos change** goes with doperpowers #723's version of the tasks set. A `defer` and an `undefer` line may name the deferral shown: its outcome's key, or null for none. The door judges it under its lock, in the step that applies the line: where the deferral that stands is not the one named, it answers `stale` and changes nothing. A deferral whose day has only passed is no decision, so it counts both as itself and as none. A line that names nothing is judged as today, which keeps every local surface working. In MAWS, the two rows of `TASK_PRESS_ACTS` rise to that version and the store's host offers the two acts by the set the Mac's index states (S14's own gate). Until then the card of such a Mac's task has neither. H7 has the words for a stale Defer; a stale Move to Open needs one sentence of the same form.

**How a press reads.** The words are H7's, which the owner approved on 2026-12-07:

| the press | the row and the card | in the counts |
|---|---|---|
| waiting at the hub | card: "Sent · waiting for ‹Mac›", with Take back; row: "Sent · waiting", or the full words where one Mac is chosen in the filter | out, for a Done or Decline |
| handed to its Mac | "Sent · ‹Mac› has it" | out |
| applied, copy not yet updated | "Applied on ‹Mac› · updating" | out |
| refused | "Not applied: …" with the reason; the note that was sent is kept | back in, where the task is still open |
| arrival not known | "The connection dropped, so it is not known whether this was sent. Sending again is safe." | in |

**While the hub cannot be reached, a press is not started.** It is answered at once as not sent, with "Not connected to the hub: nothing was sent.", and the note stays in its field.

**The acts on other Macs' tasks are disabled meanwhile,** with a line on the card that nothing can be sent until the hub is back.

**On the card** the waiting Done stands above the comment field, and Defer and Move to Open are absent until T7, though the shared board host would offer them by the set's version.

**A refusal is told once, also across a restart.** A press can wait for hours, and the owner has moved on.

- Main writes each act to the file of section 1 before it sends it: the press's key, the Mac, the task's id and title, the act, the note, the time. That is the owner's own act, not a record of the other Mac.
- Main's file is the one keeper of an act's words. An entry goes when the press is applied, or when a window says it gave the owner what the press left: it showed the refusal, or an answer this build cannot read, as a toast with Open or on the task's card if that is on screen; or it put the note of a press taken back into its field, which raises no toast. Until then every window is given the act with its words, after a reload too; from then on none is, and the window that shows a refusal keeps it until the owner closes it. The toast stays until the owner dismisses it. Its task opens with the note back in its field.
- A press taken back returns its words to the device where Take back was pressed, and to no other. The card offers Take back on any waiting press of the owner's, also one made on another Mac or before a sign-out, and the hub erases the words with the cancel. So main writes the act to this device's file, marked, before the cancel leaves, and sends none where it cannot. Where the cancel came too late the mark goes, and so does an entry written for it alone; where it is not known whether the hub had it, main asks. A press of this device's that was taken back elsewhere goes silently.
- An act the hub refuses as it comes in stays in the file too. Its answer names the press, and the window that shows the refusal says so (`org.store.told`); where none has within five seconds, since the window may have closed, it is told as one not applied.
- At a start, main asks the hub for the fate of each entry's key. A refusal that came while the app was closed is told then.
- The hub forgets an ended press after seven days, and never knew one the app failed to send before it quit. Where it knows no such key, the entry goes silently if the task is closed, and otherwise is told as not applied, with its note.

**The delivery stamp.** The task kind's stamp takes a `stat` of each of sminos's files of delivery receipts (one a session, `projects/<project>/delivered/<session>.notices.json`), so "told the agent" reaches the copy without another change of its task (the composite's section 9 binds it). Nothing watches those files, so it is the endpoint's own re-read that finds one: up to about a minute. The stamp loads no spine and opens no file, as its rule is.

### 5. Asleep, hub down, old [binding]

| | what shows | acting |
|---|---|---|
| **The Mac is offline** (the app's link is down) | its tasks, with "‹Mac› is offline · its tasks as of 2h ago" at the head of its part and on its cards; the time is when the link dropped | works; the press waits |
| **The Mac is awake, nothing changed for hours** | nothing about age | works |
| **The hub is down** | what was last received stays; one line, "The hub can't be reached · other Macs' tasks as of 14:02" | other Macs': not started. This Mac's: as ever |
| **The hub is down at the app's start** | this Mac's tasks, and "The hub can't be reached, so tasks on your other Macs aren't shown." | this Mac's |
| **Not heard from for 30 days** | H7's line that ‹Mac› is not shown | none |
| **Tasks switched off there** | H7's line | none |
| **Signed out** | this Mac alone, as today | this Mac's |

**"Offline" is the app's own knowledge.** H7 can judge only by the Mac's last call to the hub, so it calls a Mac with nothing to say old after ten minutes. The app has a better witness, its link, and already has the word and the rule for it (`phaseOf`, one minute). So `PartCopy` gains one optional member saying whether the Mac is reachable, `copyBehind` reads it first, and the app fills it. A page that cannot fill it draws as before. "Asleep" is never said, since a closed lid and a lost network look alike.

**A copy left behind is not shown.** A Mac put back to a build that sends nothing makes no call, so its last copy stands at the hub for thirty days, still "on". The owner does go back and forth between builds. So the daemon lists on the link which kinds its settings have it send, as it lists its other abilities. The name is `rl2.store-<kind>` (`rl2.store-task`, `rl2.store-question`), listed exactly while its settings have it send the kind. A kind it does not list reads as switched off there. The app keeps each Mac's last such word on disk and holds to it while the link is down, so an old copy does not come back when that Mac sleeps or the app restarts. A Mac never yet heard over the link is taken at its copy's word.

**A Mac that is awake and cannot read its own tasks is said so** (2026-12-23, from the rehearsal between two Macs). A Mac's tasks are its sminos's. While that is down the daemon goes on calling the hub and the link stands, so neither tells that the copy no longer moves. The app asks each linked Mac that sends its tasks, over the link and every 20 s, a call its daemon answers itself and refuses as `unavailable` exactly while no sminos is connected (`record.policy`, of a session that does not exist). After half a minute of that, the list and the card say "‹Mac›’s tasks can’t be read just now · as of 5m ago", and nothing there says that a session is running; the first other answer takes it away. An update's restart of sminos is shorter, and is not said. The Mac takes no act from the hub meanwhile, so an act waits, with Take back.

**A row says less where it would repeat or guess.** With one Mac chosen in the filter the rows drop the Mac's name. A row has no word for whether its session runs while its Mac is offline, while the hub is down, or where it already says Sent or Not applied.

**This Mac's own tasks and questions never pass through the hub to be shown here.** Sending them up, so that another Mac can show them, is that switch's matter and changes nothing on this Mac.

### 6. Questions: the link while a Mac is awake, the store while it is offline [binding]

**While the link to a Mac stands, its questions are the link's alone, exactly as today:** the items, the sheet, Send, the once-only announcement inside MAWS. **While the app shows that Mac offline, the store adds one thing: what waits there can be answered.** Nothing is switched for good, no kind is moved from one road to the other, and the link's question path, with the phone page that reads it, is not touched by H8.

**Three shapes were compared**, by how many ways each has to hide, repeat or lose a question:

| shape | what can go wrong | |
|---|---|---|
| **(a)** The store replaces the link, a Mac at a time | A live question is hidden until its copy is proven whole, which the index cannot say. An awake Mac's question then depends on the hub being up. The announcement, the drafts and a Send in flight all have to be carried across a cutover, and back at every rollback. | rejected: it takes away a road that works, to gain one shape in the code |
| **(b)** One item a question, both sources always merged | Correct, but the merge has nothing to decide while the link stands: the copy is made from the same record, later. So its rules run all the time, and earn something only while the Mac is offline. | its two ideas are kept: a question's identity, and an act that keeps its key |
| **(c)** The store only while the Mac is offline | The two changes of road, at the drop of the link and at its return. Each is settled below. | **chosen** |

(c) is chosen because its worst case is today: with the store off, the hub down, or the copy wrong, a question behaves as it does now. What the others risk is a question from an awake Mac.

**One question is one item.** The store's items are made by the functions the Mac's own spine uses (`sheetItemsOf`, `boardItemsOf`), so an item has one id and one time by either road, and a snoozed session is not woken by a change of road. They enter in one place, where main already merges a Mac's attention (`src/main/lane-b/remote-attention.ts`).

**When the Mac goes offline** (the app's own phase, a minute after the link drops; a shorter loss changes nothing):

- **Each road says, for a session's record, one word: its mark and the ids of its open questions, together.** On the link that is a new optional member of the sheet feed's summary (`SheetSummary`, which reads members it does not know). In the copy it is a new member of the body beside the questions it already holds. The attention items are not used as a word: they come on another feed, which can lag the summary, and they leave out questions for reasons of their own (an archived session, a session no index row joins).
- **The mark** is the record's nonce (sminos's `.incarnation`), its `seq`, and the bytes of its inbox and press file together. `seq` alone will not do: an answer or a take back is a line in one of those files, and `seq` moves only when a step of the session reads it, which for a stopped session is when it next runs. Until then one `seq` covers open, answered and open again. The two files only grow, so within one nonce the later mark is the one with the higher `seq`, then the more bytes. Marks of two nonces have no order, and a record whose nonce was not minted yet, or cannot be read, has no mark. *Limit:* a put that failed on a full disk, or lines lost in a power cut, can leave the newer word with the lower mark until the record's next line or step.
- **The later word decides which of the session's questions are open.** At equal marks the two say the same. Where there is no order, or one road has no word, a question that either lists is open. Showing a settled question costs one refusal, because the door judges the question and its revision; hiding an open one costs the owner's answer.
- **Only a word settles a question.** A copy's body that is a stub (over the size limit) or unreadable, a record missing from the copy, and a kind switched off are no word. What was known before stays, greyed. A session that the link's snapshot no longer lists is a word from the link: nothing is open there, at its last mark. *What this costs:* a record with nothing left to say leaves the copy, so a question the link listed and its Mac then settled stays greyed until that Mac is back, as today.
- **An open question can be answered where the copy holds it at the revision shown.** One that only the link listed stays greyed, as today: it was asked too late to reach the hub, and only its Mac can take an answer.
- **An archived session's questions stay out,** as they do over the link. The copy's body says that the session is archived. The link's summary does not, and its open ids include them, so the open ids decide what is open and never make an item by themselves.
- A blocking task's mark on its session follows the copy that Tasks draws, so the two never disagree; a mark the copy never held stays greyed.

**When the Mac comes back,** the link's items take over at the first attention snapshot received since the app showed the Mac offline, which is what clears the greying today, and not when the socket opens. `fed` does not say this: it stays true through a drop. A feed that has ended for good, or whose snapshot is too large to carry, counts as back as well, so an awake Mac never stays on the store.

**Whether a wait can be answered now is a fact about that wait, not its Mac.** A question the copy holds is not greyed and counts in the Dock's badge while the hub can be reached. A permission request on the same sleeping Mac stays greyed and uncounted. If the hub has been out of reach for a minute, the questions grey too. Today's greying is one flag a Mac, or a set of sessions, and it becomes one an item, since one session can have a question that can be answered beside a permission request that cannot. Its readers today: main's notifier (the Dock's badge), the window's attention store and `derive.ts`, the channel's projection, the tab strip, and the strict `remote.attention` event.

**A Send keeps its lines and their keys until it is settled.** That is what makes the two changes of road safe, since the door sets aside a key it has already met, whichever way it came (`sminos_sheet_step.py`: one sequence, the inbox and the presses).

- *Begun by the link, not confirmed when the Mac goes offline:* it is held as today, with Send again. Pressed while offline, the same lines with the same keys go as a press. If the first try did arrive, the door applies nothing twice. If the copy does not hold the question at the revision answered, Send again waits for the link. **Take back of such a Send also withdraws the first try:** beside taking the press back it sends a `retract` for each key first tried over the link. The door keeps a retract for a key it has not met and cancels the line when it arrives, so an answer the owner withdrew is not acted on when the Mac wakes. That a press's lines went over the link as well, before it was made or since, is kept with it in section 4's file, so any window, and a later run of the app, takes it back whole.
- *Begun by the store:* the session's sheet goes on drawing from the store's host after the link returns, until each of its presses has the Mac's receipt that the line is in the record (`appended`) or has ended. From then the link shows the queued line itself, so the question is not offered again as open. It does not wait for the verdict: a stopped session gives none until it next runs, and meanwhile an awake Mac's other questions would depend on the hub.
- *While it is under way its item is out* of Needs attention and of the counts, whichever road lists it. A refusal puts it back where the question is still open.
- *A press that does not arrive is not left standing.* One minute after the Mac is back, a press that still has no receipt gives its sheet back to the link and its item back to Needs attention, whether it is waiting at the hub or already handed to the Mac, which can hold one without end (`not-carried`, `sheet-unavailable`, `door-unknown`). A waiting one is taken back and its words return to their field, in whatever window or run of the app the owner next looks: main keeps them until a window has them. A press with a take back in it, an edit's among them, is not taken back: cancelling it would let through an answer the owner withdrew. It stands on the link's card with its words and Send again, as a handed one does. A handed one can no longer be taken back at the hub; the sheet says "Sent · ‹Mac› has it", and Send again over the link uses the same keys, which the door makes safe. Once the link says what became of its lines, the press stands over the question no more on either road, whatever the hub still says of it, and main keeps that with it. Where the Mac's daemon does not list questions among what it sends, this happens at once. The minute counts from the link's last return with its first snapshot: a short drop begins it anew, and while the app starts, before the link has spoken, nothing is taken back.
- Section 4's file holds a Send too: its question and the owner's words. A refusal is told after a restart in the same way. The rule is section 4's: a refusal, an answer this build cannot read, and the words of an answer taken back wait in main until a window says it gave them to the owner. An answer that cannot be read leaves its question open here, with the words in their field. Where the field holds another answer by then, that one stays, and a note on the sheet shows the one that was sent. A verdict told already, by any window or run, makes no note on a sheet opened later.
- *A picture* pasted while the Mac is offline goes up to the hub, which alone has it: the Send that names it goes as a press whichever road draws the sheet by then.

**After an answer to an offline Mac,** the session's row moves to Working, which the placing rule gives by itself once nothing waits. Where the question was, the sheet says "Sent · waiting for ‹Mac›" with Take back. The words are the approved ones: "when ‹Mac› wakes" would claim to know that it sleeps.

**After it, by the placing rule:** a session that still has a greyed permission request stays in Needs attention, and one quiet for three days goes under Snoozed.

**A question must have a row to stand on.** For a terminal session the record's keeper is the row's id. For a session MAWS runs, the row goes by MAWS's own session id, which no record carries; over the link the daemon joins the two. So a question's body and a task's body each gain an optional member naming the MAWS session its keeper, or the task's target, runs as. The endpoint holds that join, and it moves the kind's stamp. The question's body gains the mark and the archived word in the same change. All of it must land before anything reads the question kind, since that body's schema is strict. The desktop app does not read it yet; Fleet Web's code does, so a Fleet Web that is served must have this change before a Mac turns questions on. Where no row exists still, the app draws one from the copy, under Needs attention.

**Rows are title only,** the owner's rule: a Mac's name is in the row's tooltip and the session's header.

**A session whose Mac is offline.** Its chat cannot be read, so the main area says that ‹Mac› is offline and draws under it what waits: the sheet in place, and a line for each blocking task, which opens it in Tasks. This is the one new arrangement H8 needs in the redesign.

- *With no chat on screen,* that is the whole main area, under the session's title and "‹Mac› is offline · last seen …". What only its Mac can take is a line that says what it waits for.
- *With the chat already read,* the chat and today's line stay, and what waits stands between them, its questions folded.
- *When the Mac is back,* the chat takes the main area. The page's sheet stays over it until it is answered or the session is left; one that stood over a chat, only while the owner is at it. An answer half written keeps its field and the keyboard.
- *One place owns each sheet of a session at any moment* (`ownerOf` in `tools/sheet/owner.ts`, read by all that draw or open one). A session can hold two records, so it is asked of one record: a question on another than the page holds opens beside it.
  - With no chat to show it is the page, from when the session is shown in the main area. A side sheet that comes into view after that gives way to it and takes the keyboard to the question there, and an open of the question brings the main area on screen where something covers it.
  - Over a chat it is the side sheet that draws it, else the strip.
  - The app never switches the main area by itself, and never moves a field that is typed in. A side sheet open as its Mac goes, over a chat never read, keeps the sheet until the owner next shows the session in the main area, or it is closed or answered. Where the session's tab was in front there already, it keeps it while it has the keyboard or an answer begun, and the page says in one line that the question is beside it.
  - What covers a place for a moment (Tasks, the Overview, the sidebar maximised or over a narrow window) moves no field in use: a side sheet counts while it is in its place, seen or not, and a session is shown anew only when its tab comes to the front again.

### 7. macOS notifications: last, and only because they are cheap

The owner, asked whether macOS should notify them of another Mac's question or blocking task: "not needed. but sure if we can build it, notify" (2026-12-22). So this is the last step, nothing earlier waits for it or is shaped by it, and it may be dropped.

**The costly way is not needed.** To prove "everything here now is old" one would need the hub to expose its baseline: a new member in the index, which the readers' exact guards refuse until they opt in, and a hub deployment. The record's own times do it instead:

- **Told: a question asked, or a blocking task opened or reopened, after this app was last started,** and not told before in this run. A first contact with a hundred old tasks tells none, however late they arrive. A task made while the other Mac was offline is told when it arrives, since it is new to the owner.
- What waited while the app was closed is not told; it is in the list and the count.
- For a question, today's memory (`remote-questions.ts`) stays the once-only rule. The link's questions then post to macOS where they now post only inside MAWS.
- *What it gives up:* an ask in the seconds around a restart, or by a Mac whose clock is wrong, can go untold. The count still has it.

No memory on disk, no hub change, no deployment. If it grows past one small change, drop it.

### 8. Landing

**L1 — other Macs' tasks.** It needs nothing of L2, and nothing of `ux-attention` or `ux-session-tabs`: neither touches the Tasks page.

| | what | where, after what | done when |
|---|---|---|---|
| **T1** | The Mac's half: the kinds it sends listed on the link; the receipts in the task stamp | master, after `store-sync-every-session` merges | a delivery with no other change of its task reaches the hub; a daemon with the kind off lists none |
| **T2** | The shared client: the move, then the retry of a failed read | master, now | Fleet Web's suites pass with import paths alone edited; a failed index read is tried again without a hint |
| **T3** | Main's client, its file, its commands and events | master, after T2 | acceptance 1 to 5, with nothing visible |
| **T4** | The Tasks page, the row's count, the address with a machine, section 5's lines, the not-applied toast | the redesign's branch, after T3 and the pictures | acceptance 6 to 8 |
| **T5** | The rehearsal | after T1 and T4 | its list, seen |
| **T6** | The switch, a Mac at a time | after T5 and the owner's yes | the owner uses it |
| **T7** | Defer and Move to Open on another Mac's task; the pressed time, given to the door and drawn | the sminos change (doperpowers #723, merged 2026-12-22: tasks set 12), then one change here. T6 does not wait for it | acceptance 9 |

T1 and T2 can be dispatched side by side. If the redesign has merged by T4, T4 is on master; if it is set aside, the same change on master is small.

*After L1, each its own change, none awaited:* Dismiss on another Mac's task (a row in `TASK_PRESS_ACTS` and the composite's counting rule for it); files on an act (doperpowers #723, H3's M7); a session's own cards and `t12` mentions for another Mac's tasks.

**L2 — questions while a Mac is offline.** It starts when `ux-attention` is in `ux-renewal`.

| | what | after what |
|---|---|---|
| **Q1** | The Mac's half: the MAWS session named in both bodies; the mark and the archived word in the question's body; the mark and the open ids in the link's summary; the marker the tasks kind has (`STORE_TASKS_MARKER`) for questions | T1 |
| **Q2** | Attention: the offline rule in `remote-attention.ts`, an item's own greying, acts under way | `ux-attention`; T3 |
| **Q3** | The sheet: which host draws a session, Send again across the roads, a picture in an answer | Q2 |
| **Q4** | Opening an offline Mac's session on what waits; opening another Mac's task from its session | `ux-session-tabs` in `ux-renewal`; Q3 |
| **Q5** | The rehearsal for questions; the owner's yes; the switch | Q1, Q4 |

**N — macOS notifications.** Section 7, after L1 and L2 are in use.

### Architectural notes (provisional)

- `src/shared/store-host` and the two component directories may import the protocol package as types only (`test/support/protocol-guard.test.ts`); the moved client is a host's module and may import its values.
- A feed admitted by a proof holds after the proof's minute; the hub judges the device again at each frame and closes `4403` when it no longer stands.
- `LiveCopy` holds a press's lines after the hub erased them, which is what gives a refused note back within a run. The file gives it back after one.
- A board can hold several hundred tasks. The first hand-over to a window is a few megabytes; after it, only changes cross.
- `SessionSheet` takes a door's host or a store's, told apart by `'press' in host`, and folds what is held by the lines' keys. A Send held by the link's memory meets `reconcileStore` for the first time in Q3; prove that fold first.

## Switching on

**What truly blocks, and what does not:**

| | blocks | why |
|---|---|---|
| `store-sync-every-session` merged and installed on the sending Mac | **yes** | without it, tasks of cleared, ended or private sessions are held back and only counted |
| T1 installed on the sending Mac | **yes** | without it the app reads the Mac's kinds as not sent |
| T4 (L2: Q4) installed on the reading Mac | **yes** | there is no reader without it |
| the rehearsal below | **yes** | the owner was told nothing is switched on before it, and a real door has never taken a press |
| a hub deployment | no | production already serves the store (Grounding). An agent deploys the hub half of `store-sync-every-session` in its own time: the two halves are compatible in either order |
| the hosted site, `STORE_SITES`, the phone | no | the app uses neither |
| doperpowers #826, the mark of privacy | no | closed; the rule it served is gone |
| doperpowers #723, the tasks gate | only T7 | the other acts name what they need already |
| MAWS #1006's rest | no | the receipts' stamp is T1. M6 (defer) is T7's, and M7 is files. Clause 16, a live run on staging, is replaced by the rehearsal |
| MAWS #1098, `linked()` | not for tasks; for questions, no while the org has one member | what is left of it is a sheet briefly sent or judged under an old owner or keeper; with one owner the first cannot differ, and the door judges the second itself. Fix it before a second member joins |
| MAWS #1088 | no | the app knows from its link |

**The rehearsal: both Macs, none of the owner's records.** The hub's local runtime (`apps/desk-hub/local/run.ts`, its store on) runs on one Mac, and the other reaches it through a forwarded loopback port, since a development session accepts no other hub (`src/main/org/dev-session.ts`). Each Mac runs a development build with a profile and a sminos home made for the run, and the kinds on by their variables there alone. It needs no deployment, no sign-in of the owner's and no staging organization, and it runs the real door on a real second Mac. *Weighed:* the staging hub, as the composite says. That needs both Macs enrolled in the staging organization and the owner's sign-in to it, and adds only the hosted runtime, which the next step meets first with no records.

For tasks (T5) it passes when each of these is seen, the sending Mac's daemon being stopped for "offline":

1. Its tasks appear in the reading Mac's list with its name, and this Mac's are untouched.
2. Done with a note, offline: "waiting", out of the count; the daemon starts; applied once, and the asking session is told. Take back works while waiting.
3. The same task closed at its own Mac first, with the reading app closed meanwhile: at its next start it says "Not applied: already answered at ‹Mac›", and the note is there.
4. The daemon killed between applying and answering: still applied once.
5. The hub stopped: last copy, the line, this Mac's tasks usable; started again: caught up with nothing doubled.
6. The sending Mac's switch turned off: its records are gone from the reading Mac and from the hub. That Mac started again with a build that sends nothing, its copy still at the hub: no old task is shown, also after it goes offline and after the reading app restarts.

For questions (Q5), with one of a terminal session and one of a session MAWS runs:

7. Asked awake: announced once inside MAWS, answered over the link, as today. The Mac goes offline with one open: its row stays, not greyed, and is answered; the Mac returns; the agent gets the answer once, and the question is at no moment offered again.
8. A Send cut off by the Mac going offline, then sent again: applied once.
9. A question answered at its Mac just before it goes offline does not come back.

**Then the owner's yes, then this order:**

1. Install the build with T1 and T4 on both Macs (a swap window, kept by the landing architect). Nothing is on. The app's client now asks the production hub for its machines and opens the feed; its log shows both answered. That is the first proof of the signed way in against the real hub, and it carries no record.
2. The other Mac: `MAWS_STORE_TASKS=1` in its daemon's environment. Its tasks appear here. Compare them with that Mac's own list, and press one Done.
3. After a day with nothing wrong, `STORE_TASKS_DEFAULT_ON` turns on in a change of its own, and with the next install every Mac sends its tasks. From then this Mac's tasks show on the other too.
4. The same for questions after L2, with `MAWS_QUESTION_STORE`.

*Going back:* set the variable to `0`, never unset it. At `0` the Mac sends an empty list and the hub drops that Mac's records at once. Unset, tasks read as off where they were ever on, but questions leave their last copy at the hub until Q1's marker is there. A Mac put back to an older build is covered by section 5. An app without H8 ignores the store. No step of going back touches how an awake Mac's questions work.

## The owner's to decide

1. **The pictures**, before the screens are built: below.
2. **Switching on**, after each rehearsal: "Your other Mac will start sending its tasks (later, its questions) to your hub, where this Mac reads them. May I turn it on?" It is asked once for tasks and once for questions.

**Pictures needed**, on the redesign, both themes, from invented records:

- *L1:* Tasks with two Macs: names on rows, the Mac filter, one waiting row; the head line for an offline Mac, and for a part still loading; the two hub-down lines; a card of an offline Mac's task with a press waiting, and one not applied; the not-applied toast, also as it reads after a restart. H7's states were approved on the old look, so these confirm them on the new one. Drawn 2026-12-22; what the drawing changed is in sections 4 and 5, with two fixes of spacing and clipping that also change the page with one Mac.
- *L2:* the attention sidebar with a question from an offline Mac beside a greyed permission request of the same Mac, and the same session under Working after its answer was sent; a session of an offline Mac opened, with its question under the offline line; the same after the answer.

## Acceptance & Verification

Hosted gates, on the hub's local runtime with a built daemon as the other Mac, on H3's and H4's scenes (`test/endpoint/task-store.local.test.ts`, `question-store.local.test.ts`) with the app's client as the member.

*L1:*

1. With a signed-in native device and a hub whose site list is empty, the client reads another machine's tasks and its press is applied once by the door. No call for this machine's index or records is made.
2. One hint is dropped with the socket healthy: the app shows the change within two minutes and one read. An index read that fails once is made again with no hint. With nothing changed, a re-read fetches no record and sends no window anything.
3. Sign-out, and a device removed from the org, also while the app was closed, empty every window, main and the file. No record of another machine is ever on disk.
4. A press refused while the app was closed is told at the next start, once, with its note. One the app had not sent when it was killed is told as not applied. An applied one leaves no entry.
5. A machine whose link does not list the task kind shows none of its copy's tasks: while up, after it goes offline, and after an app restart.
6. Every row of section 4's second table is reached from a real fate, with the count as it says. With the hub unreachable a press makes no request and the note stays.
7. While records the index names are still unread, the part says it is loading and the count leaves it out.
8. With no other Mac, signed out, or with the kind off, the Tasks page and its row draw as before, and their suites pass unedited. The build before H8 opens a layout left on another Mac's task and shows the tabs.
9. (T7) A Move to Open pressed on one deferral, and a Defer pressed on none, each arriving after another deferral was set: both `stale`, the newer one stands. On a Mac whose set lacks the version, neither act is on the card.

*L2:*

10. With the Mac awake, the question suites of the link pass unedited, the in-app announcement included, with the store on and with it off.
11. The offline rule, by a table of cases over the two sources: copy later, equal, earlier, never held, absent after an app restart; an answer queued and one taken back at one `seq`, seen first by either road; the link's summary fresh and its items stale; a stub, an unreadable body, a missing record and a remade one; an archived session, before and after a restart; a socket reopened with no snapshot yet. No case hides a question open at its Mac that the app was ever told of; one settled by the later word does not return.
12. A Send begun on either road, with the road changing before its verdict, is applied once, and its question is not offered as open meanwhile. A press waiting, and one handed and held by the Mac, each a minute after the Mac came back: the item is back, the sheet is the link's, and the words are not lost. A stopped session with one answer queued and a second question open, its Mac awake and the hub down: the second can be answered. Take back after a Send over the link that was not confirmed: the agent never gets the answer.
13. On one session of an offline Mac a question is counted and not greyed while a permission request is greyed and uncounted; with the hub out of reach both are greyed.
14. A session snoozed over a question is not woken by the change of road, and the draft of its answer is kept.
15. A question of a MAWS-run session whose Mac has been offline since before the app started has a row and can be answered.

*N:* a Mac's first copy posts nothing; a task opened after the app's start posts once.

Then the two-Mac rehearsals, and the owner's own use after each switch. Gates: `scripts/ci-gate.sh "$PWD" --gates static,unit,probes`, with the e2e groups the change touches; the app's runs on macOS follow the load rule.

**Reviews.** `doperpowers:review-code` at `high` for T3 (it signs with the device key) and for Q2 with Q3 (a question must not be hidden or answered twice); `medium` for the rest.

## For the composite's writer

- **H8, purpose, acceptance and edges:** messages and the read mark are out; "after Fleet Web" and "no task before the mark of privacy" are void; the Tasks page stays (Fleet View's R30 is withdrawn). Of ux-wave's six conditions, the store "a machine in the renderer" is held as one window store fed by main's one client, and the default is this Mac's part; the other five hold as written.
- **Section 13:** "replaces the link" goes. The link keeps an awake Mac's questions; the store answers for one that is offline. "It comes after Fleet Web" goes. Retiring the link's question path is no part of H8.
- **Section 4 and H3:** `defer` and `undefer` name the deferral shown, from the set's next version; `stale` is one of their verdicts. A store surface offers neither before it.
- **H3, "A delivery moves the stamp":** built in T1.
- **H4:** the question kind gains the tasks kind's marker, so a variable unset after it was on sends an empty list.
- **Sections 9 and 10:** a task's and a question's body may name the MAWS session its target or keeper runs as.
- **Section 16 and Z7:** `PartCopy` gains whether the Mac is reachable, where a surface knows it.
- **H3, "The switch":** the staging run is replaced by the two-Mac rehearsal here.

## Outcomes & Retrospective

Pending.
