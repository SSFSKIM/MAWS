# The hosted store, H5 — messages through the store: execution (2026-12-06)

> **Composite:** `docs/doperpowers/specs/2026-12-03-hosted-store-design.md`, child **H5** (Messages through the store). **Parent pin:** master at `a9f480efc`, where the composite's last commit is `5e4f1aad6`. **Ticket:** MAWS #1008. The child's section there ("### H5: Messages through the store") is its spec. Its design is the composite's section 5 ("Words that are held"), sections 6 to 8 and section 11, with what sections 3 and 4 say of a kind kept by streams and of a press, and Z1 to Z6. This document restates none of it. It carries the constraints, the decisions the composite leaves to this child, the interfaces and the milestones.
>
> **The owner's rulings this child builds, which change the composite** (2026-12-06, at Fleet View's second look round; recorded there as R36 and R37). *Which messages notify:* "one with a bold-italic only". A message is a notice only when its text holds bold italics; no other message is one, a "⚠ Critical" opening included. It replaces section 8's "a message newly written", and the owner chose it knowing that a message pointing at a question or a task then notifies beside that question's or task's own notice. *What the notification says:* the thread's alias beside the Mac, and as its line the whole sentence that holds the bold italics. *The home-screen icon:* each push carries a count, open questions plus blocking tasks, for the member it goes to; it may read too high after an answer at a Mac until the next push or open, and never too low. Section 5's ruling on a held reply ("Depends on the cause", Fleet View's R33) is already in the child's acceptance.
>
> **Built on, all landed.** The store's contracts (H0, `apps/org-protocol/src/store*.ts`), its hub (H1, `apps/desk-hub/src/objects/store*.ts`) and its engine on a machine (H2, `src/endpoint/store/`, `src/endpoint/press-check.ts`), each with its execution document beside this one. The two sibling kinds, whose form for a kind made inside the endpoint this child follows: tasks (H3, `2026-12-06-hosted-store-h3-tasks.md`) and questions (H4, `2026-12-06-hosted-store-h4-questions.md`), with Fleet View's two (`2026-12-04-fleet-view-fv2-threads-kind.md`). The one once-more rule for every press target's standing, `judgedOnce` in `src/endpoint/judged-once.ts` (MAWS #1052, landed as #1093). In the doperpowers repository: the words door (H6's words gate, `docs/doperpowers/plans/2026-12-04-hosted-store-h6-words-gate.md`, sminos 1.86.0), whose published set `sminos/types/words/` (version 1) is the authority on a reply's line, the door's verdict and exits, and the `press?` frame; and the Task Board's delivery receipts (B10, `docs/doperpowers/plans/2026-12-06-task-board-b10-delivered.md`, sminos 1.92.0), read for what they cover.
>
> **Written against:** MAWS master at `a9f480efc`; doperpowers main at `2ec7d928e` (sminos 1.93.0). Every fact below about what exists was read there and names its file and symbol.
>
> **Three things this child cannot give, each an open item with a recommendation** ("Asked of others", 1 to 3): a message stays on the hub only while its session is one sminos still reports; a message of a project sminos keeps no host store for never reaches the endpoint; and nothing after the door's verdict is reported for a reply. Each needs something of sminos that does not exist.

## Purpose

A session that wants the owner's eye sends a message. Today the text stays on its Mac: the hub is told only that a session wrote, so a phone learns of a message only through a live link to that Mac, and nothing can be answered from it. After this child each Mac keeps the hub's copy of what its sessions sent the owner. A message that holds an ask in bold italics raises one push, which names the thread and quotes the sentence, and every push says how many questions and blocking tasks wait across the owner's Macs, so the home-screen icon can show it. The owner's reply, pressed on the hosted page while the Mac sleeps, waits at the hub, is handed once to sminos's words door when the Mac wakes, and the page reads what the door answered: the session runs, is being woken, or holds the reply and why. A reply that sminos holds for a stopped session is delivered only after this Mac's endpoint has said again, at that moment, that its signer still may speak to that session.

**How to see it working.** `scripts/ci-gate.sh . --gates static,unit,probes` on the branch's head is green. In its `unit` log, `test/endpoint/message-store.local.test.ts` runs a built `mawsd` enrolled at desk-hub's Worker on the local runtime, with a scripted sminos behind it and the store's scripted member in front. The member reads two messages, one of a terminal session and one of a session MAWS runs. One push was sent, for the one that holds bold italics, naming the thread's alias and carrying the count. With the daemon stopped the member still reads both, presses a reply, and reads it waiting. The daemon starts, the scripted words door is run once with the reply's line, and the member reads the door's verdict under the press. The scripted sminos then asks `press?` for the same reply and is answered `words`.

**What it must not be.**

- Not a judge of a member in a second place. Whether a member may reply is decided in `press-check.ts`, at the door and again at each `press?`. The kind names what a press is aimed at.
- Not a way for anything of a private session to reach the hub: no text, no id, no alias, no notice, and no receipt of a reply (MS5, MS7, MS12).
- Not a report of an arrival. The endpoint's answer to `press?` is leave to hand over; nothing of it, and nothing of the fact that it was asked, reaches the hub (MS13).
- Not a new cost on a quiet machine. The kind's stamp and its read load no spine and run no command (MS3, MS8).
- Not a change to anything in use. With `MAWS_MESSAGE_STORE` off, which is the default at landing, no kind is built, no journal is kept, RL10's welcome lists what it lists today, and every message frame is today's (MS2). The count is a separate rollout, which follows the hub and not this switch (MS1, MS14).

## Progress

- [x] (2026-12-06) This document written against MAWS `a9f480efc` and doperpowers `2ec7d928e`.
- [x] (2026-12-06) The independent review against the composite and the rulings, and the buildability review of the execution section, each by `doperpowers:adversarial-reviewer`: fourteen and seventeen findings. What moved, each in the section it bears on: a stream is sent only while sminos reports its session, and a withdrawal is no proof of an end (MS5); a message is its writer's session's and is never re-homed (MS4); a reply's standing is judged on the session the press names and no other (MS11); `press?` has an entry of its own in the one judge, gated on a fresh state before anything is refused, which answers a step called where the frame is written (MS13); nothing is started for a reply while the store does not carry its session (MS12); a message never changes once journaled, and the stamp is a function of what the journal holds (MS4, MS8); a journal that cannot be read gives no list (MS8); a notice is spent when its stream is left out (MS6); the notice's reading has the drawn message's syntax settings (MS6); an incomplete count is left out, never summed, and a departed machine is skipped (MS14); the status's `set` is the protocol's (MS8); each acceptance clause names the rig that can see it; the ingestion boundary, M3's interim types and M5's fixture are spelled out. Three findings became open items (the header), and four are limits with their reasons.
- [ ] The re-review of what the first round changed.
- [ ] M1 — the hub counts what waits, and a notice names its thread. Its own pull request.
- [ ] The owner's deploys after M1 lands: Fleet Web, then the hub, staging and then production, once the page clears the badge at a sign-out (MS1).
- [ ] M2 — what a message's notice is, its record, and the journal.
- [ ] M3 — the message kind syncs.
- [ ] M4 — a reply is a press.
- [ ] M5 — held words: the endpoint answers `press?`.
- [ ] M6 — the board's and the sheet's kinds say what waits.
- [ ] M7 — the acceptance on the hub's local runtime.
- [ ] The branch review (doperpowers:review-code, high), and the second pull request (M2 to M7), behind `MAWS_MESSAGE_STORE`, off.

## Acceptance

The composite's H5 acceptance and the three rulings, cut into clauses. Each clause says where it is seen, since no one rig sees everything:

- **the units**: M1's, M2's and M6's own suites;
- **the double**: H2's double of the hub with the kind (`test/endpoint/store-rig.ts`, `store-press-rig.ts`), which sees every list, record and answer the machine would send, and a spine stand-in that counts its loads;
- **the frame rigs**: the notifier's and the links' own suites (`test/endpoint/notify-cause.test.ts`, `store-link.test.ts`, and M5's RL10 rig), which see a frame as it is written;
- **the scene**: `test/endpoint/message-store.local.test.ts` at the last milestone, with a built `mawsd`, desk-hub's Worker on the local runtime keeping a store (`test/endpoint/miniflare-hub.ts`), the store's scripted member (`apps/desk-hub/test/support/store-member.ts`) and a scripted sminos, which sees what a member reads and what is pushed.

"The member reads" means through the store's member routes (Z4). "The bytes uploaded" means every request body the machine sent under `/machine/store/`. "The door" is the scripted `sminos words act`, which keeps what it was run with.

1. **The hub takes what a machine now says** (the units, M1). `isStoreStatus` takes a status with `waits` and one without; `isStoreNotice` takes a notice with `alias` and one without; `isStorePush` takes each of its two shapes with and without `waiting`, and a notice with and without `alias`. Each refuses a `waits` entry with a count of 0, two entries of one owner set, an empty `alias` and a negative `waiting`. A welcome lists `store-waits` to a machine whose `Store` object answers `reads()`, and not otherwise.
2. **The count is the member's own, across Macs** (the units, M1). Two scripted machines. The member owns machine A, whose `task` list says `waits: [{ owners: [the member], count: 2 }]`, and is an owner of a session on machine B, whose `question` list says 3 for the member's set and 4 for another member's. A push to the member carries `waiting: 5`; one to the other member carries 4. A `task` tally whose owners name a member who does not own that machine adds nothing for them. With machine B's `question` list on and saying no `waits`, a push to the member carries no `waiting`; with machine A's `task` list saying none, a push to the other member, who does not own A, still carries 4. A message's notice with `alias` is pushed with that `alias`, and with `waiting: 0` where nothing waits.
3. **Fleet Web's worker draws it** (the units, M1). For a message's push the notification's title is the line and its body `‹alias› · ‹Mac›`; with no `alias` the body is the Mac's name, as today. Where the page granted the subscription and the push carries `waiting`, the app's badge is set to it, and cleared at 0. A push drawn with its content and no `waiting`, and a platform with no badge, leave the badge as it is. A push drawn as the plain prompt clears it. A payload of before this child draws as before.
4. **A notice is bold italics, and its line is the sentence** (the units, M2). `messageNotice` answers a notice for `***x***`, `___x___`, `**_x_**`, `_**x**_`, `*__x__*`, `__*x*__`, for an emphasis inside a longer strong run, and for `***x***` on the line after a line that holds only `<div>`; and none for `**x**`, `*x*`, the same spellings inside a code span, a fenced block or an indented block, a line that is only `***`, the stars escaped with backslashes, `<b><i>x</i></b>`, and a text that opens with "⚠ Critical" and holds no bold italics. For "Tests pass. ***Can I push to main?*** The diff is small." the line is "Can I push to main?"; for a paragraph of one sentence with the phrase inside it, the whole sentence; for a list item, that item's sentence. A line longer than 240 UTF-16 units is cut at 240, never through a surrogate pair.
5. **A message reaches the hub** (the scene; the loads on the double). A terminal session's `host` message of kind `message` arrives on RL10. Within the suite's bound the member reads one `message` record: its id `‹project›/‹writer›/‹seq›`, its `stream` those three, its `whose` the session with its owners, its `lapses` thirty days after the event's time, its body the project, the session, the alias that sent it, the text, the time and the event's `src`. The same for a message of a session MAWS runs (a lane B member). On the double, a stamp, a read, a reconnect and a slow pass with a journal that holds messages load no spine and run no command.
6. **One push for an ask, none for a report** (the scene). A message whose text holds bold italics raises one push: `kind` `message`, `record` its id, `notice` `bold-italic`, `session` the session, `alias` the event's `from`, `line` the sentence. A message that holds none raises no push, a "⚠ Critical" one among them. The same message sent again by sminos, a daemon started again, a reconnect and a list sent again raise none. Messages already journaled when the kind first synced raise none.
7. **The older frame says its cause only while the kind syncs** (the frame rigs). A `notify` of kind `wrote` carries `cause: 'message'` once a list of the kind sent on the present link was answered; before that answer, after the link ends and with no kind given it carries none. (The scene shows the outcome: with the kind syncing and both an old page's subscription and the store's for one owner, a message with no bold italics raises no push by either road.)
8. **Nothing of a private session leaves** (the double for the bytes; the scene for the push and the index). A session whose record says `private` sends a message with bold italics: the bytes uploaded hold neither its text, its alias, its session id nor its writer; the kind's status counts one for that session's owners; no push is sent. A session that turns private after its messages were sent: at the next sync the member's index no longer names its stream. Made public again, its messages return and no push is sent for them. Each "holds neither" is searched for as literal strings, and the same search finds them in a control taken from the same message under a session that is not private.
9. **The hub holds what the Mac would send now** (the double; the last sentence in the scene). A message whose time is thirty days past is in no list. A session sminos stops reporting (a `member` frame that says `gone`, or a restatement that leaves it out): at the next sync its stream is in no list. Reported again, its messages return and no push is sent for them. A message of a session the endpoint holds no record of is not sent. A journal whose files are there and cannot be read gives no list, and the hub's copy stands. With the hub's copy removed (the local runtime's storage cleared), the next sync brings every sent stream back and pushes nothing.
10. **The read mark, by stream, at the store's interface** (the scene). The member, signed in as a browser's session, writes a mark for a stream this machine synced; the same member, by the app's proof of one request, reads that mark in the index, and the mark the app's way writes is read by the browser's session. A mark for one stream leaves another's as it was. (The MAWS app's own writing of the mark is not this clause, and is not built here: MS16.)
11. **A reply waits, then is applied once** (the scene; the double first). With the daemon stopped the member presses a reply to the terminal session and reads the press waiting. The daemon starts. The door was run once, with no session variable set, with one line on its standard input: the signed line, its `v` written `1`, and `press`, whose `at` is the time the hub recorded the press and whose `proof` decodes to the press the member signed. The member reads the door's verdict as the press's receipt, word for word: `applied` with `delivery` `running`. The same where the door answers `waking`, and `held` with `hold` `lane`. With the daemon killed after the door kept the reply and before it printed its verdict, the press handed again is answered with the door's kept verdict, the door kept one reply, and the member reads that verdict. (That a `waking` reply wakes its thread once is the words gate's own acceptance, A3 to A5 of its document; MAWS's gates run no sminos.)
12. **A reply that cannot be applied says why** (the double). From a member who may not converse with the session: `not-theirs`, detail `session`, the door never run. For a session this machine holds no record of, a thread's earlier session among them: the same. For a session whose thread goes on between the check and the door: the door is run, its kept refusal comes back as the receipt, and its `words` say the thread has gone on. For a session that is private, or whose owners do not resolve, when the press is handed: no answer is sent and the door is not run; made public, it is applied. On a machine set read-only: `read-only`. With the switch at `0`: `switched-off`. With a sminos that has no words door: `old-door`, detail `no-door`. With the door's lock held (exit 75) or the door giving no answer (exit 1): no answer is sent and the press is tried again.
13. **Held words are judged again** (the frame rigs; the scene for one `words`). With the kind on, RL10's welcome lists `press`. sminos asks `press?` for a reply the door took. Answered `words` where everything section 5 asks still holds. Answered `refuse` where the member's device was removed since, where the proof's signature no longer verifies, where the proof's line names another key, session or text than the ask, and on a machine since set read-only. Answered `peer` where the member lost the leave to converse and still holds `list` on the session; `refuse` where they hold nothing on it. Not answered while the org's state was not read afresh on the hub's link, whatever the proof holds, and answered once it was; not answered for a session the endpoint holds no record of. A device removed, or the machine set read-only, between the judgment and the frame's writing: no answer goes, for a `words` and for a `peer` alike. For each ask, the machine makes no call on the store's answers route and the press's fate as the member reads it is what it was before the ask.
14. **The two kinds say what waits** (the units, M6; their own scenes for the push). On a link whose welcome lists `store-waits`: the `task` kind's status says one entry for the machine's owners, whose count is the tasks that are open, blocking and under no standing deferral, a private session's among them; a deferred task and a closed one are not counted, and with none the list says `waits: []`. The `question` kind's says, for each owner set, its waiting questions across sent and private sheets; with a sheet it cannot read, it says no `waits` at all. On a link whose welcome does not list it, neither status holds `waits`, and each kind's stamp differs between the two links. In H3's and H4's scenes (`test/endpoint/task-store.local.test.ts`, `question-store.local.test.ts`) each push now carries the `waiting` the kinds' lists say.
15. **The hub is not needed** (the scene). With the proxy refusing every connection, a message is journaled and the older road's `wrote` waits as today. When the proxy answers again the copy catches up; a bold-italic message written meanwhile is pushed once by the store.
16. **Nothing of a message changes while its switch is off** (the frame rigs and the units). With `MAWS_MESSAGE_STORE` unset the endpoint's `hello` lists what it lists today, RL10's welcome lists no `press`, a `press?` is logged once as a frame this endpoint does not know, no journal directory is made, and no `notify` carries `cause: 'message'`. `git diff origin/master...HEAD --stat -- 'test/endpoint/sheet-*' 'src/mawsd/sheet-*.test.ts' test/endpoint/lane-b-notify.test.ts` prints nothing.

Where the composite's clauses are seen: a message from a terminal session and from a session MAWS runs, each on the hub, 5; "each raises one push" as the ruling replaced it, 6; a mark written by one surface and read by another, 10, at the store's interface; a reply pressed while the machine is off, 11; a thread's earlier session, 12, in the one case the door is reached ("Asked of others", 4); a private session's messages, 8; the welcome and `press?`, a signer removed, a lost leave to converse, a read-only machine, the fresh state and "shown nowhere as an arrival", 13; the cause, 7. The rulings: which messages notify, 4 and 6; what the notification says, 3, 4 and 6; the count, 1, 2, 3 and 14. The parent's lines: 1 is 5 and 9; 2 and 3 are 11; 7 is 8 and 9; 8 is 6 and 7; 9 is 15; 10 is 16.

## Execution

**Verification.** One independent review of this document against the composite's H5 section, its sections 8 and 11 and the rulings, and one buildability review of this execution section, both by the `doperpowers:adversarial-reviewer` agent before the build, with a re-review of what they change. The branch is reviewed through doperpowers:review-code at **high**, which the composite's Verification names for H5: a reply is a new origin into a session's inbox, and a new press target goes into the press check. The review's brief names this document and the commit that added it, and is a walk, not a list of files: every path by which something of a message leaves the machine (a list, an envelope and a body, a status's count, a notice's line and alias, a receipt, a log line), every path by which a line reaches `sminos words act`, and every path by which a `press?` is answered. Each milestone is reviewed at its boundary by the execution loop. When each pull request opens, the hub's holder is told what changed in `apps/desk-hub/` and `apps/org-protocol/`, Fleet View's writer what changed in `apps/fleet-web/src/sw/`, and the board's and the sheet's holders what M6 changed in their kinds and their scenes.

**Constraints that bind every milestone.**

- **The authoring MacBook runs no typecheck, no Electron e2e and no whole suite.** There, one test file a run, under `nice` (Concrete Steps). Every other check is a hosted gate: `scripts/ci-gate.sh` tests the committed head on GitHub Actions. One call of the gate at a time; a second call with the same settings cancels the first. `--affected` runs are for iterating and are never landing evidence.
- **MAWS is public.** No host name, address, account, project id, secret's name or value, or path of the owner's in code, fixtures, this document or a pull request. A fixture's hosts end in `.test`, and a fixture's key is a word and a number, since the publish scan reads a random-looking value named `key` as a credential (H0's lesson). Nothing a real sminos printed on the owner's machine is committed.
- **One judge.** Whether a member may is decided in `src/endpoint/press-check.ts` and the standing modules it calls, through `judgedOnce` (`src/endpoint/judged-once.ts`). M4 adds a target there, M5 adds the delivery's entry there, and no check is written anywhere else. No second copy of the once-more rule is written.
- **The engine knows no kind.** Nothing under `src/endpoint/store/`, nor `press-check.ts`, imports from `src/endpoint/message/` or `src/shared/message-store/`. `door(`, `stage(` and `known(` stay called from one file (`test/endpoint/store-one-door.test.ts`).
- **The mawsd side imports types alone from the endpoint and the protocol package** (`src/mawsd/endpoint-seam.ts`'s header says why).
- **The kind loads the spine only for a reply's door.** Its `stamp`, `watch`, `read` and `open` load none and run no command. (The channel's journal, which `Rl10Link`'s `#host` feeds today, loads the spine for each message as it did; that path is not this child's.)
- **Nothing logs content.** A log line may carry the kind's name, a stream's project and writer, a number, a press's key, a refusal's name, a count and an exit code; never a message's text, a notice's line, an alias, a reply's text or proof, or anything a command printed.
- **The sheet's endpoint suites are not edited** (acceptance 16 holds the diff), as H4 held them. H3's and H4's store scenes are another thing, and M6 changes what they expect of a push.
- **A pinned set is never edited** (`test/fixtures/sheet/set/`, `test/fixtures/task-board/set/`, and the words set M4 pins).
- **In `apps/fleet-web/`, only the worker's notice handling is edited** (`src/sw/notice.ts`, `src/sw/handlers.ts`, `src/sw/service-worker.ts` and their suites). Anything else the build finds it needs there is reported to the dispatching session, not made.
- **No new dependency, no new IPC name.** `mdast-util-from-markdown` is already a dependency of the root package. Should the build find it needs an IPC name, it takes the next free number at landing and adds `e2e:cross-build`.
- **Binding inheritance:** the composite's section 3 (a list only from a whole read; nothing sent from a read its source has moved on from; messages reconciled by stream), section 4 (a press is the act as the door will take it; every refusal ends its press), section 5 (the five rules, judged on the session a press names; a held reply's three words), section 6 (a private session stays on its machine), section 7 (the hub keeps nothing a machine has dropped) and section 8 (the machine decides what deserves a notification, the hub sends each once). **Contracts:** Z1 and Z4 with the additions M1 makes; Z2 and Z3 as H0 built them; Z5 at the hub; Z6, whose `StoreKind` this child fills and whose `PressTarget` gains its fourth member; the words set at version 1, which MAWS pins and this child does not move.

**Decisions that span the milestones.** Each is this child's own unless it names a ruling; code and tests cite them by id.

- **MS1. Two pull requests, the hub's first, and a machine sends only what its hub said it reads.** M1 changes three shapes a hub of before refuses whole: a status's `waits`, a notice's `alias` and the push's new members. H4 met the same with a notice's id and ordered the deploys by hand (its QS1). Here the board's and the sheet's kinds, whose switches may already be on at a Mac, are the senders, so the order is held by the link itself: the hub's welcome lists a capability, `store-waits`, once the machine's `Store` object answers that it reads the new members, and a kind sends them only on a link whose welcome listed it (M6, MS14). The message kind sends nothing at all to a hub that did not list it (MS8). So the second pull request can land before the deploys. *The deploys* after M1 lands are the owner's: Fleet Web first, then the hub, staging and then production. Fleet Web goes first for two reasons. Its worker of before reads a push by its exact keys (`parseStorePush`) and draws the plain prompt for one that carries `waiting`; a browser whose worker has not yet updated itself draws that prompt in the meantime (Limits). And the badge is the installation's, not the member's: Fleet Web's page must clear it when it retires a subscription (a sign-out, a change of account), which is a change in the page and so not this child's ("Asked of others", 7). The hub is not deployed with M1 before that change is on the site. *Lost:* a registration that says what its worker reads, which would close the first window and needs the page's registration and a table at the hub changed for a window of hours.
- **MS2. One switch, off at landing.** `MAWS_MESSAGE_STORE` in the daemon's own environment, read once where the daemon builds the endpoint's extras, by H4's QS2 as its rule: unset, the constant `MESSAGE_STORE_DEFAULT_ON` decides, and it is `false`, so no journal is kept, no kind is built and RL10's welcome lists no `press`; `1`, the kind is on; `0`, the kind is built and says it is off, so the engine sends an empty list that says so, the hub drops what it held, a press is `switched-off`, and the welcome lists no `press` (MS13); any other value is taken as unset and said once. The journal exists only while the kind is on: a daemon that starts with the kind off or not given removes the journal's directory where there is one, so the text does not outstay the switch. *Why off at landing:* turning it on starts the upload of the messages that Mac holds, and nothing reads the copy until Fleet View's FV4 has a place for it. The constant turns `true` at the sitting in which Fleet Web first shows the inbox, in the change that follows it.
- **MS3. The reader is a journal of the endpoint's own.** The composite names the kind's reader "the endpoint's journal of sminos's `host` messages". In the code that journal is the spine's: `ChannelJournal` (`src/services/channel/journal.ts`), a table of the index, fed by the endpoint through `EndpointServices.channel`. This child does not read it. It keeps a second, small journal in the endpoint's state directory, fed at the one place every `host` message passes (`Rl10Link`'s `#host`, beside the hand-over to the channel's journal). *Why:* a kind's stamp must be made with no spine and mean the same after a restart, and nothing outside the spine can say what the index holds; the channel's journal also holds lane B's own entries (`src/services/channel/lane-b.ts`), which have no writer and no number, where a stream needs both; and a notice must be decided once, when a message is first seen, and kept with it (MS6), which a table this child does not own cannot hold. *What it costs:* a second copy of thirty days of message text on the machine's disk, in a directory only the daemon reads, removed when the kind is off (MS2). *Its source is narrower than "every message":* sminos sends a `host` message for each message of a session in a project it keeps a host store for, which is its own project and every hub project on a machine cut over to its endpoint (`host_store_holds`, sminos's `sminos.py`); a session MAWS runs is among them (`MESSAGE_TOOLS`, `record_session`). A local or git-mirrored project's messages stay in that project's log and never reach the endpoint ("Asked of others", 2). *Weighed and lost:* reading sminos's host store or a project's log from outside the spine. Neither file's format is in a published set, so MAWS would be bound to files sminos may change.
- **MS4. The record, and what is journaled.** A `host` message is journaled as one message where all of these hold, and is otherwise passed by, said once a stream: its event's `kind` is `message`; its project and writer are names the store takes (`isStreamName`); its `seq` is a positive safe integer; its `session` is a store name of at most 128 characters and is the session the writer names (`writerSession`, `apps/org-protocol/src/audience.ts`), which is how sminos makes the frame; its `text` is a string that is not empty; and its id fits `isStoreId`. An event's `from` and `src` are taken where they are strings, `from` cut to 64 UTF-16 units without splitting a surrogate pair. Its time is the event's `ts` where that reads as a time not ahead of the machine's clock, else the moment it is journaled. Events of kind `question` and `answered` are not messages: a question is the sheet's.
  - *A stream is one writer in one project, and its session is its writer's.* A message is never moved to another session's stream, so no message is ever shown to another session's audience.
  - *A message never changes.* The first event journaled at a number is the message; the same event again changes nothing, and another event at that number is passed by and said once. *Why:* a machine's list names a stream by a digest of its numbers alone (`streamDigest`), so the hub never asks again for a number it holds; a record that changed on the machine would differ from the hub's for as long as both keep it. For the same reason there is no revision of a record's shape to raise: a change of `MessageBody` reaches the hub only for messages journaled after it.
  - *The envelope:* `kind` `message`; `id` `‹project›/‹writer›/‹seq›`, as H0's fixture has it; `stream` those three; `whose` `{ of: 'session', session, project, owners }` (MS5); `lapses` the message's time plus thirty days; `bytes` empty; `notice` by MS6. The body is `MessageBody` (Interfaces).
- **MS5. A stream is sent only while the endpoint holds its session's record.** One synchronous look decides, from the journal and the endpoint's records (`rl10.members`) as they are in that step.
  - The endpoint **holds** the session's record (`recordOf`, which writes nothing) and it is not `private`: the stream is sent where the record's owners resolve, as authorization resolves them (`resolveOwners`, `src/endpoint/fleet/select.ts`), to between one and `STORE_OWNERS_MAX` members.
  - The record is `private`: the stream is not sent, and is counted (MS7).
  - The endpoint holds **no record**: the stream is neither sent nor counted. Nothing says whose it is or whether it is private, and the store's rule is that it is then private.
  - No list is made while `Members.linked()` is false: the records are then what a link left behind.
  - *What this costs, and why it is not softened here.* The endpoint's records are a cache that drops a session when sminos withdraws it, so a session's messages leave the hub when the session ends, is retired, or goes on in another session after a `/clear`, although the composite keeps a message thirty days. *Lost:* keeping each stream's audience as last read and going on sending an ended session's messages under it. That is unsound on what sminos sends today: a `member` frame that says `gone` is also sent when a session's record cannot be read, which is exactly when its policy is unknown (`publish_members`, sminos's `sminos_uplink.py`), and it names neither a reason nor the session's last policy; and a session can turn private and leave between two of the kind's reads. Keeping the composite's thirty days needs sminos to say, when it withdraws a session, that it ended and under which policy ("Asked of others", 1). Until it does, the kind fails closed, and the journal keeps the messages, unsent, so that nothing is lost on the machine.
- **MS6. The notice** (the owner's ruling). A message carries a notice only where its text holds bold italics.
  - *What bold italics are.* A message's text is drawn by the transcript's Markdown (`src/renderer/src/owner/view/Message.tsx`, through `src/renderer/src/transcript/view/markdown/`), which is micromark with CommonMark's two HTML constructs switched off, so a tag is text and what follows it is Markdown (`remarkLiteralHtml`, `sanitize.ts`). The same reading decides: in `fromMarkdown(text, { extensions: [{ disable: { null: ['htmlFlow', 'htmlText'] } }] })`, a `text` node that is not all white space and has both a `strong` and an `emphasis` ancestor. So `***x***` and each spelling that draws the same are one rule, and what the owner sees drawn bold and italic is what notified. A code span's and a code block's text are `inlineCode` and `code` nodes, and a line of stars is a `thematicBreak`: none can be either ancestor. *Lost:* a scan for runs of three stars or underscores outside MAWS's own code regions (`codeRegions`, `src/shared/owner/to-human-parser.ts`). It misreads CommonMark's flanking rules and the mixed spellings, and would notify for text the page does not draw bold and italic.
  - *Its line* is the sentence that holds the first such node. The node's block is its nearest `paragraph` or `heading` ancestor. The block is flattened to plain text: `text` and `inlineCode` values, an image's `alt`, a `break` as one space, everything else by its children, runs of white space made one space, the ends trimmed. The text is cut into sentences by `Intl.Segmenter('en', { granularity: 'sentence' })`, and the line is the segment that holds the node's first character, trimmed, cut to 240 UTF-16 units without splitting a surrogate pair (`cutTitle`, `src/shared/task-store/records.ts`). *Why the segmenter:* it is the platform's own, the same in Node and a browser, and it ends a sentence at `。` as well as at a full stop, which a hand-written pattern would not.
  - *Its alias* is the event's `from`, which is the alias the session had when it wrote the message (sminos's `host_events`), left out where it is empty. It rides the notice and not the body alone, because the hub reads the envelope and nothing else; and it is the event's and not the session's present alias, because a message never changes.
  - *Its id* is the constant `bold-italic`. The hub's ledger holds an id by kind, notice and record, so an id need only be its own within one record, and the constant says the cause.
  - *It is decided once, when the message is first journaled, and kept with it.* A message is **news** only where its event is above the durable mark the older road keeps for its writer (`hosts.json`, read in `Rl10Link`'s `#host`), which is that road's own test for a message it has not told: sminos sends each session's last fifty again after every reconnect, and a journal that starts empty is filled from them. A message that is not news is journaled with no notice.
  - *A notice is spent when its stream is left out.* The hub lets go of a record's ids when the record leaves, so a stream that leaves and returns would otherwise have every bold-italic message it kept announced again, one push each. So at each read that answers, a stream that read leaves out, and that an earlier read sent or whose session is private, is spent through its highest number: a message at or below a stream's spent number carries no notice from then on. A stream no read has sent and whose session the endpoint holds no record of is not spent, since a session's first message can arrive a moment before its `member` frame. The spent number and whether a stream was sent are kept with the journal. They are not part of what the stamp digests (MS8), because neither changes what any read shows until the stream is sent again, which the membership part moves; one lost to a crash is set again by the next read that leaves the stream out.
- **MS7. A private count is of messages, and carries no notice.** For each set of resolved owners, the count is the messages the journal keeps of that set's private sessions; a set whose count is zero is not listed; at most `STORE_PRIVATE_MAX` sets, the largest counts first. Its `notices` are empty, so a private session's message raises no push. That is what happens today, where a private session is not listed and its `wrote` is never pushed, and it is an open item for the owner ("Asked of others", 5).
- **MS8. The stamp, the watch and the read.** All three are made from memory and the journal's files, with no spine and no command.
  - *The stamp* is null while `linked()` is false, while the hub's welcome on the present RL1 connection does not list `store-waits` (MS1), where the machine's owners cannot be read, and where the journal's files are there and cannot be read: a reader that failed gives no list, so the hub's copy stands (the composite's section 3). A journal with no directory yet is an empty one. Otherwise the stamp is a digest of: whether the kind is on; the journal's **mark**, which is a digest of every message it keeps by project, writer and number, so the same content gives the same mark after a restart and nothing is counted before it is synced to disk; the membership part, which is each session the endpoint holds with its access and resolved owners, and the machine's owners; and the door's set as last read (MS12).
  - *A stamp call may drop what has lapsed.* Before it digests, it drops every message whose thirty days have passed, from the time the journal keeps beside each message; it reads no text. `StoreKind`'s contract forbids a stamp to load the spine or read a record, not to tidy its own source.
  - *The watch* is the journal's own telling, `Members.onSeen`, a change of the org's head, a change of the hub's capabilities, and a change of the door's set as read.
  - *A read* answers the kind's `streams` form: for each sent stream, its `whose` and its records in rising number. It is bound to a stamp call of its own, as H3's and H4's kinds bind theirs (`src/endpoint/tasks/kind.ts`'s header; H4's QS4): each stamp call captures what it digested before its first await; a read takes the capture of the latest stamp call begun, awaits the owners, and in one synchronous step makes its records and answers null where the journal's mark, the membership part, `linked()`, the capabilities, the enrollment or the owners' `stands()` is not what that capture took. A read changes nothing the stamp digests (MS6's spent numbers are outside it). At most `STORE_LIST_MAX_STREAMS` streams are named, those with the newest messages; the rest are left out, said once, and spent as any stream left out is.
  - *The status's `set`* is the words door's set where the door was last read to have one, and null otherwise, which is all `isStoreStatus` takes. A page offers Reply whatever it says; a press at a sminos with no door is refused in words (`old-door`, `no-door`).
- **MS9. The cause.** `Notifier` sends `cause: 'message'` on a `wrote` frame where the engine says the kind syncs on the present link (`StoreEngine.syncs('message')`), and on no other frame. So an owner who reads the store's messages is pushed for a message by the store alone, which is what makes the ruling hold for them: a report with no bold italics raises nothing. An owner whose only subscription is the old phone page's is pushed for every message, as today; the ruling is about the store's notices.
- **MS10. A press of kind `message` is one reply.** Its `lines` hold exactly one line, which is the words set's line less `press`: `{ v: 1, key, act: 'reply', session, text }`, the `key` a lower-case UUID, the `text` 1 to 20,000 characters with no lone surrogate, by the set's `schema/act-line.schema.json` and its README. `bound` is null and `bytes` is empty. `record` is null, or the id of a message of that session: the page names the message the reply was written under, so that another of the owner's surfaces can place the reply's fate in its conversation once the hub has erased its lines. No machine reads `record` beyond its shape. The kind adds `press: { at, proof }` around the signed line: `at` is the time the hub recorded the press (`DoorContext.recorded`), and `proof` is the press itself, as `judgePress` proved it, in the canonical form the protocol signs (`canonicalize`), UTF-8, base64url with no padding. A press is at most `STORE_PRESS_MAX_BYTES`, so a proof is within the set's bound for one. The line handed to the door is serialised again by the kind, so its `v` reads `1` whatever the signer wrote.
- **MS11. The fourth press target: one who may converse with the session.** `PressTarget` gains `{ of: 'converse'; session: string }` (the composite's Z6 calls it "a session at the rank of one who may converse"). Its standing is a module of its own beside the two that exist, `src/endpoint/converse-standing.ts`, which `press-check.ts` calls through `judgedOnce`.
  - *The rule* is the one the endpoint already holds a device's words to (`decideWords`, `src/endpoint/rl10/words.ts`): the member's rank on the session the press names, by the endpoint's own record of that session (`rl10.members.recordOf`, either lane) and the machine's owners by the head, is `converse` or above (`sessionRank`, `rankAtLeast`, `src/endpoint/grades.ts`). A session MAWS runs is stood on like any other: a reply ends nothing.
  - *It is judged on the session the press names, and on no other* (the composite's section 5, rule 3, binding). The endpoint drops a session's record when sminos withdraws it, so a press for the session a thread held before a `/clear` meets no record and is `not-theirs`, exactly as a session the member may not speak to is. *Lost:* judging such a press on the session the machine's listing shows the thread holds now, so that the door would be reached and refuse it in sminos's words. That stands a member on another session than the one they signed for, and a successor's policy is copied from its predecessor's when it is made and not bound to it after. So the composite's "refused in words that say so" holds here only where the door is reached: the thread goes on between the check and the door ("Asked of others", 4).
  - *The step*, in this order, the first that answers: the owners read no longer stands, `moved`; `linked()` false, `unavailable`; the endpoint holds no record of the session, `lost`; else `holds` where the rank is `converse` or above, and `lost` otherwise. A `lost` says whether the member still **reaches** the session: their rank is `list` or above, which is what reach's own rule asks of a single known sender who is no owner (`decideReach`, `src/endpoint/rl10/reach.ts`, D2).
  - At the door `lost` is the refusal `not-theirs` with the detail `session`, whatever it says of reach; `unavailable`, and a second `moved`, is the wait `session-unavailable`.
- **MS12. The door is run once for a press, and running it is the lookup.** The words door applies a key once and answers its kept verdict to the same line again, whatever `press` holds the second time (the set's README), so the kind gives no `known` and no `stage`, as Fleet View's `channel` kind gives none.
  - `admit` reads the press's shape (MS10), then the door's set, `sminos words act --set`: a set of 1 or more that lists `reply` admits; a sminos with no door (exit 2) is `old-door` with the detail `no-door`; a set that cannot be read is a wait. It then names the target, `{ of: 'converse', session }`, the line's session. The answer is kept for an installed sminos by its token, as FV2's `doorSet` keeps its own, and `stands()` is false once a later probe reads another token.
  - *Nothing is started for a reply while the store does not carry its session.* A member who owns a session, or holds a share on it, may converse with it after it turns private, and the door's verdict says more of a private session than a count: that it runs, why it is held, its alias in a refusal. So `door` waits where the session is not **carried** in the step it starts the command: the endpoint holds its record, the record is not `private`, and its owners resolve (MS5's first case). The press stays handed and is applied if the session is made public again; else the hub expires it. H4's kind does the same for a sheet (its QS16), by the composite's writer's ruling there, which this follows.
  - `door` runs the door with no session variable set, one line, at the admitted token, asking `DoorContext.holds()` and "carried" last before the command starts. Its answer is the table under Interfaces. A verdict is a receipt only where the run exited 0 and printed one line that is a verdict of the set under the line's key; it is returned as printed, since its `words` are about the session the member was just judged on.
  - The kind gives no `verdict`: a reply's receipt is all the page is told (MS15).
- **MS13. `press?`.** sminos asks it, on RL10, each time it is about to hand a reply over (the set's README, "`press?`").
  - *The welcome lists `press`* exactly where the kind is built and on. Off or absent, it is not listed, sminos does not ask, and a held reply waits; that keeps rule 4 (nothing is applied where the kind is switched off) without ending a reply because a switch was flipped for an hour.
  - *It is judged by an entry of its own in `press-check.ts`,* `judgeHeld`, which shares with `judgePress` everything that is the same question and leaves out what is the door's alone. It does not ask the kind's `admit`: the door's set is no part of whether held words are still the owner's, and an unreadable door must not hide a read-only machine. In this order:
    1. the link is named and the org's state was read afresh on it, the head is not too old, and sminos's link is whole: else **no answer**, whatever the proof holds;
    2. the endpoint holds a record of the ask's session: else no answer (its restatement may not have reached it);
    3. the proof decodes to a press of kind `message` with exactly one line, whose `key`, `session` and `text` are the ask's: else `refuse`;
    4. `checkPress`, on the head as it is now: a press signed too far ahead is no answer; any other failure is `refuse` (a device removed, a member out of the org, a signature or a certificate that no longer verifies, a press past its thirty days);
    5. the machine is set read-only: `refuse`;
    6. the converse standing on the ask's session (MS11): `holds` is `words`; `lost` is `peer` where the member still reaches the session and `refuse` where they do not; `unavailable`, or moved twice, is no answer. *Why `refuse` where they reach nothing:* the composite gives `peer` to a member who "may still message the session", and neither other word is true of one who may not.
  - *The word is made where the frame is written.* `judgeHeld` answers null, or a step. The link calls the step with no await in the step it writes the frame, on the connection that asked, while that connection is the live one. The step answers the word only where everything it rested on is as the judgment found it, for `peer` and `refuse` as for `words`: the link's epoch and freshness, the head and the certificates, the read-only setting, and the standing asked again as it is in that step. Otherwise it answers null and nothing is sent; sminos asks again at its deadline and counts nothing.
  - *An answer names the ask it answers and nothing else*, `{ t: 'press', id, verdict }`, and is made for that ask alone: the endpoint keeps no word by a reply's key. sminos binds each answer to the writer and number of the reply's event it asked about, and a word remembered by key would defeat that.
  - *Nothing is shown.* A `press?` and its answer make no store call, write nothing to the record of answers, and change no fate.
- **MS14. The count** (the owner's ruling).
  - *Each machine says its own numbers.* A kind's status, which rides every list, gains `waits`: for each set of resolved owners, how many things of that kind wait on them now. The `task` kind says one entry, for the machine's owners: its tasks that are open, blocking and under no deferral that stands at the read, sent and private alike. The `question` kind says, for each owner set, the waiting questions (`waitingIds`: open, with no queued answer) of its sheets, sent and private alike. A list with nothing waiting says `waits: []`. A kind that cannot count whole says none at all: a sheet it cannot read, or more owner sets than `STORE_WAITS_MAX`. No other kind says one: a message is not counted.
  - *The hub sums.* For a member, the count is the sum, over every machine of the org the store serves, of the entries of each `task` and `question` list that is on whose owners name the member, a `task`'s only where the member also owns that machine, as the hub reads its owners. It is computed when a push is planned, by one call to each machine's `Store` object, and rides the push as `waiting`.
  - *Unknown is not zero.* Where a `task` or `question` list that is on and could count for the member says no `waits`, or a machine's `Store` does not answer, the member's count cannot be told and the push carries no `waiting`: the worker then leaves the badge as it is. A `task` list counts for no one but its machine's owners, so one that says nothing leaves another member's count whole. A machine that has left the org is not asked and adds nothing.
  - *It counts what the store carries.* A machine whose `task` or `question` kind is not given, or whose copy the hub has dropped for thirty days' silence, holds no list of it, and adds nothing: the page shows nothing of it either.
  - *Why the status, and not the hub's own reading.* The hub reads envelopes and never a body, so it cannot tell a blocking task from another or count a sheet's questions. A count of the records that carry a notice lost: a deferred blocking task keeps its notice, and a sheet with three questions carries one. A number on each envelope lost to the status: it would change every record's digest for a number the list already sums, and a private session's records have no envelope at all.
  - *What "never too low" comes to.* A push never says a number below what the hub's lists say at that moment, and says none where it cannot tell. The icon is set only when a push arrives or the page is open, so it can still read low after a change that raises no push (Limits), which is for the owner to accept or not ("Asked of others", 6).
  - *The worker* sets the app's badge from `waiting` where the page granted the subscription, with the Badging API, as the old phone page's worker does (`apps/desk-web/src/sw/handlers.ts`), and clears it for a push it draws as the plain prompt: no member's count is shown on an installation that no longer holds their grant.
- **MS15. What becomes of a reply after the door's verdict is not reported here.** The dispatching session asked for a later verdict under the reply's key, from sminos's delivery receipts, so that a wake that failed or was capped reads as such. B10's receipts are written only for the board's own notices (`notice_receipt` returns at once for any other event). What became of a reply is in sminos's reply store (`settled`, the words gate's G15), and no verb reads it; that store's file is in no published set. So this needs a reader sminos does not have ("Asked of others", 3). The engine already has the place for it, a kind's `verdict` for a line whose receipt names it, and nothing built here has to change shape to take it. *Why the endpoint does not report its own `refuse`:* an answer that reaches sminos past its deadline is no answer, and the next ask can be answered otherwise; only sminos knows what a reply came to.
- **MS16. The read mark needs nothing new at the hub, and the app's writing of it is not built here.** H1 built the mark by stream, for a browser's session and for the app's proof of a request (`Store.mark`, `StoreMarkCall`). This child proves it at the store's interface, on streams a real machine synced (acceptance 10). The composite's section 11 also has the MAWS app write the mark when a message is read there. That needs the app's client of the store's member routes, which is H8's and exists nowhere in `src/` today. It is left to H8, which is the composite's writer's to confirm ("Asked of others", 8); until they do, that sentence of the composite is not met by this child, and acceptance 10 does not claim it.

## Plan of Work

### M1 — The hub counts what waits, and a notice names its thread

**What exists at its end.** The hub takes a status that says what waits and a notice that names an alias, sums a member's count across their Macs into every push, tells a machine that it reads them, and Fleet Web's worker draws the alias and sets the badge. Acceptance 1 to 3. It is the first pull request (MS1).

**What it touches.** `apps/org-protocol/src/store-sync.ts` (`StoreStatus`, `isStoreStatus`), `store.ts` (`StoreNotice`, `isStoreNotice`, `STORE_WAITS_MAX`), `store-member.ts` (`StorePush`, `isStorePush`), `relay.ts` (`RL1_CAPABILITIES`), `vectors/store.ts` and the suites beside them. `apps/desk-hub/src/objects/store-copy.ts`, `store.ts`, `store-notices.ts`, `store-gate.ts`, `store-push.ts`, `relay.ts` and their suites. `apps/fleet-web/src/sw/notice.ts`, `handlers.ts`, `service-worker.ts` and their suites.

**Interfaces.** Exposes the shapes under "The protocol's additions" and "The hub's parts". Consumes nothing of this document.

**Decisions that are this milestone's.**

- **Every new member is optional, and a reader of before is sent nothing new.** A list, a record and a push of before this child pass every guard as they did. The hub adds `alias` to a push only where the notice has one. It adds `waiting` where the count is known (MS14). The fixtures of before stay; a message's push, with `alias` and `waiting`, is a new vector beside them.
- **How the count is threaded through `StoreGate.storeChanged`.** The judgment it already makes under the head (`underHead`) also reads, for each machine of `store_machines`, whether it has left and who owns it, and carries that snapshot out with the plan. After the plan and before `StorePushes.prepare`, the gate calls `Store.waiting` once for each machine that has not left, with every member the plan sends to and whether each owns that machine. Each planned push is then split by its targets' member, each part given that member's `waiting` where every machine answered a number for them, and made ready as its own payload. The final look that already guards a delivery (the head's version and the certificates' unchanged, and each subscription still the one chosen) is unchanged and guards the count too. *Why asked, and not a tally kept in the Registry:* a kept tally is a second copy that each list would have to keep true, and a push is rare; the cost is one call a machine a push.
- **What makes a count unknown.** A `Store` that throws, lacks the method or answers null for the member. A machine judged to have left is skipped and adds nothing. A machine whose departure could not be judged makes it unknown.
- **The capability is the `Store`'s word.** The relay lists `store-waits` in a welcome where it lists `store` and that machine's `Store` object answers `reads()` with `waits` among it, as it lists `store` on the Registry's `keepsStore`: one deploy brings the hub's parts up at different moments, and a `Store` on the code before lacks the method, which is no.
- **The ledger hands the alias on.** `StoreNotices.shown` keeps nothing new: the alias goes out with the notice it announces, in the report (`StoreReport.notices[].alias`), and is not written to the ledger.
- **The worker.** `parseStorePush` takes each shape with its keys of before and, beside them, `waiting` on either and `alias` on a notice, and nothing else. `describeStorePush` puts a notice's `alias` before the Mac's name. `onPush` sets the badge for a push drawn with its content, and clears it for one drawn as the plain prompt (MS14).
- **Pitfalls seen in the code.** `isStorePush` and the worker's `parseStorePush` are two guards of one shape, and the worker's bundle may import the protocol's types alone (`sw-bundle.config.ts`). `StorePushes.plan` runs inside the step that judged the head and must stay synchronous: the count is added after it. `StorePushes.prepare` makes one payload ready for a whole list of targets, which is why a planned push is split by member first. A push for a private count is planned from `report.privates`. `lists.status` is kept as JSON text, so the count reads it as `StoreCopy.index` does. A statement takes at most 100 bound values.

**Edges.** After it lands, the deploys are the owner's, and wait on Fleet Web's page clearing the badge (MS1); the dispatching session puts them on the owner's board.

**What it does not touch.** `src/`. Any route a member calls: the index does not gain the count. The older road's push and its `waiting`. In `apps/fleet-web/`, anything outside `src/sw/`.

**What it proves.** Acceptance 1 to 3. Beyond them: a list whose status says `waits` and whose kind is off is refused as any list that says off and names something is; a count is unknown where a machine's `Store` call fails, and the push still goes; a member removed from the head between the plan and the delivery is sent nothing; a machine that left the org is not asked and the count is still known; two members named by one notice each receive their own count; a private count's push carries the member's `waiting`; the worker's badge call that rejects does not stop the notification.

### M2 — What a message's notice is, its record, and the journal

**What exists at its end.** The pure parts and the journal, each proved by itself: a text's notice, a message's record, and a durable journal of messages by stream. Acceptance 4.

**What it touches.** New: `src/shared/message-store/notice.ts`, `records.ts` and their suites; `src/endpoint/message/journal.ts` and its suite. Edited: `src/endpoint/state/store.ts` and `state/unenroll.ts` (the journal's directory, kept and moved aside as the store's other files are).

**Interfaces.** Exposes `messageNotice`, `MessageBody`, `messageRecord`, `messageStub`, `MESSAGE_KIND` and `MessageJournal` (Interfaces). Consumes M1's `StoreNotice` with `alias`.

**Decisions that are this milestone's.**

- **`messageNotice` is MS6's first two points and nothing else.** It is in `src/shared/` so that Fleet Web can mark the same words. It is given a text and answers a line or null; whether a message is news, and its alias, are the journal's caller's.
- **The journal is files in a private subdirectory of the endpoint's state directory**, written as `InboundIndex` writes its lines (`src/endpoint/rl10/inbound-index.ts`): a message is appended and synced before it is counted in the mark, so a stamp never names what a restart would lose. The spent numbers and the sent flags (MS6) are in one small file written whole; losing it costs what MS6 says. The directory names the enrollment it was made under and is moved aside with the store's other files at an unenrollment.
- **Three states of the files, told apart.** No directory: a new, empty journal. Files that read: the journal. Anything else, a line that does not hold its shape among it: unreadable. An unreadable journal takes nothing and gives no mark, which makes the kind's stamp null (MS8), and says so once. It is never emptied by the code: the hub would take the empty list that followed as the machine's word and delete a good copy. The owner removes the directory to start again.
- **Bounds.** Thirty days from a message's time; a message whose time is older when it arrives is not kept. At most `MESSAGE_KEPT_MAX` (2,000) a project, the oldest dropped, which is the bound the channel's journal already holds a project to. A text is kept whole; the engine sends a record over the store's bound as a stub.
- **`messageStub`** answers the notice's line where the record has one, else the text's first line that is not blank, cut as a line is, else `Message`; its state is `message`.
- **Pitfalls seen in the code.** `mdast-util-from-markdown` is ESM-only; its one user today is the renderer, so the first step of this milestone is to see the daemon's bundle take it, in a hosted `static` run of a commit that imports it from `src/shared/message-store/notice.ts`, and to report to the controller before going on if it does not. No GFM extension is a dependency of the root package, so a table is read as a paragraph (Limits). A `host` message's event is untyped at the link (`SessionLaneMessage.body`). `Intl.Segmenter` answers segments with their index in the string, which is what MS6's line is found by.

**What it does not touch.** `src/endpoint/rl10/link.ts`, the kind, `apps/`.

**What it proves.** Acceptance 4. Beyond it: a notice's line for a heading, a block quote and a nested list item; a bold-italic node whose block has no sentence end; a text of only white space inside the marks is no notice; a journal read back after its process ended gives the same mark; a message appended and not yet synced is not in the mark; another event at a held number changes nothing and the mark does not move; each case MS4 passes by (a session that is not its writer's, a `seq` of 0, a session of 129 characters, an empty text, an id past the bound) is not journaled, and a valid message taken beside it is; a `from` whose 64th unit is half a surrogate pair is cut before it; the thirty-day drop and the 2,000 bound each move the mark only where they drop something; a file with a line out of shape makes the journal unreadable and leaves the file as it was; a spent number survives a restart, and one lost with its file is none.

### M3 — The message kind syncs

**What exists at its end.** With the switch on, an endpoint journals each `host` message as it arrives and keeps the hub's copy of this machine's messages current, with their notices and the private counts, and the older frame says its cause while the kind syncs. Acceptance 5 to 9, 15 and 16, each on the rig its clause names.

**What it touches.** New: `src/endpoint/message/kind.ts`, `src/mawsd/message-seam.ts`, with suites under `test/endpoint/` and `src/mawsd/`. Edited: `src/endpoint/rl10/link.ts` (`#host` hands a message to the journal; `Rl10Context.messages`), `src/endpoint/endpoint.ts` (`EndpointOptions.message`; the kind joins the others; the notifier's `storeSyncs`), `src/endpoint/index.ts`, `src/endpoint/notify.ts` (MS9), `src/mawsd/endpoint-seam.ts` (`EndpointExtras.message`), `src/mawsd/daemon.ts` (MS2's switch, and the journal's removal where the kind is not on), `test/endpoint/notify-cause.test.ts` and `store-link.test.ts` (clauses 7 and 16).

**Interfaces.** Consumes M2's journal, record and notice; H2's `StoreKind`, `KindRead` and `StoreEngine.syncs`; `rl10.members` (`recordOf`, `sessions`, `linked`, `onSeen`); the endpoint's guarded owners read, as `QuestionKind` is given it; `resolveOwners`; the hub's capabilities on the present connection (`HubLink.capabilities`). Exposes the kind, and `MessageOptions` as `{ on: boolean }`, which M4 widens. Until M4 the kind's `admit` refuses every press `malformed`, its `door` answers a wait no press can reach, and its `status.set` is null; the milestones land together, behind a switch that is off.

**Decisions that are this milestone's.**

- **The journal is fed where the channel's is.** `#host` hands the journal every sub-less `host` message whose event's kind is `message`, with whether it is news (MS6), before the durable mark is read for the older road's `wrote`, and whether or not that `wrote` can go. A journal that cannot write says so once and takes nothing: the mark does not move, and sminos's next resend brings the message again, by then not news (Limits).
- **A read decides and then spends.** In its synchronous step a read decides each stream by MS5, makes its records, and then sets the sent flag of each stream it sends and the spent number of each stream it leaves out, by MS6. Neither is in the stamp.
- **A kind that is off** (MS2's `0`) answers a constant stamp and a read of no streams whose status says off, journals nothing, and hears nothing.
- **The seam** is `question-seam.ts`'s shape. In this milestone it gives the endpoint only the switch; M4 adds the door.
- **Pitfalls seen in the code.** `Notifier`'s `wrote` frames are built in one place (`#flush`); at a welcome the held ones go before this link's list of the kind is answered, so they carry no cause (Limits). `rl10.members`' `record` for lane B can write the handed-off mark; a read here writes nothing, so `recordOf`. `Members.onSeen` tells a word and no session, so the kind reads the records afresh at each telling. The engine calls a kind's `read` even after a null stamp (`sync.ts`, `#pass`), and starts a new link's pass without waiting for the old link's, so a read takes the capture of the latest stamp call begun and answers null with none. `eslint.config.js` lets only named suites under `src/mawsd/` reach inside the endpoint module. A suite that waits on real timers belongs in `TIMING_NODE_TESTS` (`vitest.config.ts`).

**What it does not touch.** The channel's journal and its feed (`#journal`), `Notifier`'s counts, `press-check.ts`, any file under `src/endpoint/store/`.

**What it proves.** On the double: acceptance 5's records and loads, 8's bytes and count, and 9 but for its last sentence. On the frame rigs: 7 and 16. Beyond them, on the double: a second engine over the same state directory and an unchanged journal sends its list on the new link with no read; while sminos restates, no stamp is answered; a session that turns private between a stamp call and its read's step makes the read null; a stamp call of the link before, finishing during the new link's read, binds nothing; on a hub whose welcome does not list `store-waits` the stamp is null and no `wrote` carries a cause; a message that arrives before its session's `member` frame is journaled, is left out and not spent at that read, and is sent with its notice once the frame arrives; a message at or below the older road's mark is journaled with no notice; a stream sent, left out because sminos withdrew its session, and sent again carries no notice on the messages it held and carries one on a message that arrived while it was out; a private session's messages carry no notice after it is made public; two sessions of one owner set, one private with three messages, count three; a stream past `STORE_LIST_MAX_STREAMS` is not named and the list is still sent; an unreadable journal gives a null stamp and the double's copy stands.

### M4 — A reply is a press

**What exists at its end.** A press of kind `message` is admitted by the kind, judged by the store's check on the new converse target, and handed to `sminos words act` once; the door's verdict goes back under the press. Acceptance 11 and 12, on the double.

**What it touches.** New: `src/endpoint/converse-standing.ts`; `src/shared/message-store/reply.ts`; `src/shared/message-store/words/` (the pinned set and its `PROVENANCE.md`); `src/endpoint/message/press.ts`; `src/services/words/service.ts`; their suites. Edited: `src/endpoint/store/kind.ts` (`PressTarget`), `src/endpoint/press-check.ts` (the target's branch; `PressCheckContext.converse`), `src/endpoint/endpoint.ts` (`MessageOptions` gains `door`), `src/endpoint/message/kind.ts`, `src/services/spine-root.ts`, `src/mawsd/message-seam.ts`, `test/support/fake-sminos-cli.mjs` (Test support), `test/endpoint/store-one-door.test.ts` (its allow-list, where the kind hands `door` on).

**Interfaces.** Consumes M3's kind; H2's `DoorContext`, `DoorAnswer` and `KindAdmit`; `judgedOnce`; `sessionRank` and `rankAtLeast`. Exposes the `converse` target and its judgment in `judgePress`, `prepareConverseStanding`, `proofOf` and `pressOfProof`, which M5 consumes.

**Decisions that are this milestone's.**

- **`press-check.ts` gains a third standing branch of the two that exist, in their form:** a preparation, a `judge` that calls `unmoved()` first, `judgedOnce` with the standing's own `Unavailable` error, and a `now` for `holds`. Its words join that file's list: the detail `session`, the wait `session-unavailable`. A target that names no session is `malformed`, `no-session`, as the others are.
- **The words set is pinned as FV2 pinned the channel door's** (`src/shared/fleet/channel-act/`): the directory copied whole from doperpowers at the commit this document names, beside a provenance note with the sminos version and the set's digest, and held by a test that recomputes the digest. The line's and the verdict's guards are written against its schemas.
- **The door's client is a service of the spine's**, in the manner of `ChannelsService.act` and `doorSet` (`src/services/channels/service.ts`): it finds and runs the command as the sheet's put does, with no shell and the parent session's variables removed, bounded in time, and returns the run uninterpreted. Whether the two services share one runner is the executor's.
- **Pitfalls seen in the code.** The door refuses a caller that keeps a session's variable (exit 3). Its `press.at` must be the set's time form, with milliseconds and `Z`, which the hub's `recorded` is. A press arrives as parsed JSON, so a `v` the signer wrote `1.0` is the number 1 by then; what matters is the bytes the kind writes to the door. `judgePress` freezes the press it proved: the kind builds the door's line as a new object. A press check context whose `org()` answers a new head object at each call makes every press wait `moved` for ever (FV2's trap for a rig). The road logs a kind's wait under its own word, never the kind's.

**What it does not touch.** The road and the record of answers (`road.ts`, `answered.ts`); the sheet's and the channel's standing rules; `src/endpoint/fleet/`; sminos.

**What it proves.** Acceptance 11 and 12 on the double. Beyond them: a press whose line names a field beyond the five, a `text` of 20,001 characters or with a lone surrogate, a `v` of 2, a `bound`, a file, two lines, or a `record` that is no store id is `malformed`; a share at `converse` holds and one at `view` does not; an `org-converse` session holds for any member, and stops holding for a member with no share once it turns private; an owner of a session that turned private holds, and the door waits because the session is not carried; a session made private between the judgment and the door's start launches nothing; a head adopted between the preparation and the step is judged again once and then waits; a link to sminos that ended waits; a door run that exits 0 with two lines, or with a verdict under another key, is a wait logged once; exit 2 is `malformed` with the detail `door`; exits 3, 75 and 1, a timeout and a run that did not start are waits; the door is not run where the installed sminos's token is no longer the one that admitted the press; the bytes written to the door are the signed line with `"v":1` and `press` added and nothing else changed; the proof written to the door decodes to the press that was judged.

### M5 — Held words: the endpoint answers `press?`

**What exists at its end.** RL10's welcome lists `press` where the kind is on, and each `press?` is answered `words`, `peer` or `refuse` from the proof and the org's state as they are at that moment, or not at all. Acceptance 13.

**What it touches.** New: `src/endpoint/rl10/press.ts`, `test/endpoint/rl10/press.test.ts` and its fixture `test/endpoint/rl10/press.json` (the two frames, from the pinned set's `examples/asks.json`). Edited: `src/endpoint/press-check.ts` (`judgeHeld`, and the body it shares with `judgePress`), `src/endpoint/rl10/link.ts` (`welcomeCapabilities`; the `press?` case; `Rl10Context.press`), `src/endpoint/endpoint.ts`, and a suite beside `src/shared/engine/arrival.ts`.

**Interfaces.** Consumes M4's converse standing, `pressOfProof`, the pinned set's `schema/ask.schema.json`. Exposes nothing later milestones build on.

**Decisions that are this milestone's.**

- **`judgeHeld` is MS13's order and step, whole, and lives in `press-check.ts`.** What it shares with `judgePress` (the link and the state's gates, `checkPress`, the read-only setting, the standing through `judgedOnce`, what a step rests on) is one body both call; neither is a copy of the other. `src/endpoint/rl10/press.ts` only reads the frame, decodes the proof and calls it.
- **The frame is held to the set's schema.** A `press?` out of shape is logged once and not answered.
- **One ask at a time is judged for a session**, in the link's own turn order, as `words?` is.
- **The link's fixture.** `test/endpoint/rl10/conversation.json` and its replay stay as they are: that conversation's welcome lists no `press`, which is what a sminos replaying it expects. The two frames are a fixture of their own, replayed by M5's suite on a link whose kind is on, with a proof the suite signs.
- **MAWS reads a `peer` reply as a peer's.** sminos frames a reply delivered on `peer` as `from press`. `peerMessage` (`src/shared/engine/arrival.ts`) takes only `from human` as the owner's own, so nothing changes there; a test pins that a `from press` frame is read as a peer's message and never as the owner's.
- **Pitfalls seen in the code.** The link ignores a frame it does not know and says so once (`#frame`'s default), which is what an endpoint with the switch off does with a `press?` and what acceptance 16 reads. `welcomeCapabilities` is exported and tested as a list. sminos reads `press` from the welcome of the link it holds, so the capability is decided before the welcome is sent. `judgePress` answers a guard (`holds`) only for a judgment that holds; a refusal has none, which is why `judgeHeld` answers a step for every word.

**What it does not touch.** `words.ts` and its `words?`, which no reply is asked through; `reach.ts`. The store: no call, no answer, no fate.

**What it proves.** Acceptance 13, on M5's rig and, for one `words`, in the scene. Beyond it: the three answers of the set's `examples/asks.json` are frames this endpoint sends; a proof that does not decode is not answered before the state is fresh and is `refuse` after; a press signed thirty-one days ago is `refuse`; a certificate whose passkey's site is no longer one of the hub's is `refuse`; an unreadable door (`sminos words act --set` failing) changes no answer; a session's record that leaves between the judgment and the frame's writing: no answer goes; an answer is never sent to a connection that replaced the asking one; the same ask sent twice is judged twice.

### M6 — The board's and the sheet's kinds say what waits

**What exists at its end.** On a link whose hub lists `store-waits`, the `task` and `question` kinds' lists say how many of their things wait on each owner set, and their pushes carry the count. Acceptance 14.

**What it touches.** `src/endpoint/store/kind.ts` (`KindStatus.waits`), `src/endpoint/store/list.ts` (`prepare` carries it), `src/endpoint/tasks/kind.ts`, `src/shared/task-store/records.ts`, `src/endpoint/question/kind.ts`, `src/shared/sheet/store.ts`, `src/endpoint/endpoint.ts` (each kind is given whether the hub reads `waits`), their suites, and the two scenes `test/endpoint/task-store.local.test.ts` and `question-store.local.test.ts`.

**Interfaces.** Consumes M1's `StoreStatus.waits`, `STORE_WAITS_MAX` and `RL1_CAPABILITIES.storeWaits`. Exposes nothing.

**Decisions that are this milestone's.**

- **Whether the hub reads `waits` is in each kind's stamp**, so a hub that begins or stops listing the capability brings a fresh read and a new list. A kind is given it as a function it asks with no await, and its watch is told when it changes.
- **The numbers are MS14's first point.** A task's deferral stands or not as the board's reader said at that read (`StoreTask`, which gains what it needs to say so). A sheet's waiting questions are `waitingIds`, the same the private count is made of.
- **Whole or nothing.** A kind that cannot count everything it holds leaves `waits` out, and the count is then unknown at the hub: a sheet it cannot read, or more owner sets than `STORE_WAITS_MAX`.
- **The scenes' expectations change with it.** H3's and H4's scenes compare a push's whole object. With this milestone a push carries `waiting`, so each expectation gains it; one case in each keeps a hub that lists no `store-waits` and the payload of before, byte for byte.

**What it does not touch.** Any record's envelope or body: `TASK_PROJECTION` and `QUESTION_PROJECTION` do not move. The press path of either kind. The sheet's endpoint suites.

**What it proves.** Acceptance 14. Beyond it: a task deferred to a day that has come is counted at the read that sees it; a task revised from blocking is no longer counted; two sheets of one owner set, one private, add into one entry; a kind that is off says no `waits`; a list of before, with no `waits`, is unchanged byte for byte on a link without the capability.

### M7 — The acceptance on the hub's local runtime

**What exists at its end.** `test/endpoint/message-store.local.test.ts`, which runs what the Acceptance section gives the scene: clauses 5, 6, 8's push and index, 9's last sentence, 10, 11, 13's `words` and 15, with 7's outcome; the limits written where they are kept; and this document's last sections current. H5 is whole.

**What it touches.** New: the suite, and its scene `test/endpoint/message-machine.ts`. Edited: `test/endpoint/fleet-machine.ts` (the two controls below, as options and methods that change nothing for its other users), `vitest.config.ts` (`TIMING_NODE_TESTS`), `docs/tech-debt-tracker.md` (one row for each entry of Limits), this document.

**Interfaces.** Consumes everything above, and from H1, FV2 and H4 as landed: the store in desk-hub's Worker on the local runtime (`test/endpoint/miniflare-hub.ts`, with `store`), the scripted member, and the scene of a built daemon behind a capturing proxy (`test/endpoint/fleet-machine.ts`, as `test/endpoint/question-machine.ts` uses it). Read H1's execution document, "What H2, the kinds and Fleet Web hold to", and H4's "As built (M5)" before writing the suite.

**Decisions that are this milestone's.**

- **It starts on a branch that holds master with M1**, so the local runtime's hub lists `store-waits`.
- **The machine is the built `mawsd`** with `MAWS_MESSAGE_STORE=1`, its sminos the scripted one. The scene's sminos gains two controls: it sends a `host` message for a session it holds, as sminos frames one; and it sends one frame and waits for the endpoint's frame that names the same `id`, which is how a `press?` is asked and its answer read. It holds a lane A and a lane B member.
- **"Off" is the daemon stopped,** and "killed" is its process ended at the scripted door's barrier, between its keeping of the reply and its print (acceptance 11).
- **Each clause that says a thing is absent** searches for literal strings and first shows the same search finding them in a control, as H4's M5 learned to.
- **The count is seen whole here once:** with the `task` and `question` kinds also on at the machine, a bold-italic message's push carries the `waiting` their two lists say. It is not a clause; M1's and M6's suites hold the parts.
- **What the scene cannot see stays where its clause says:** the frames on the hub's link, which the scene's proxy pipes without reading; the loads of the spine; a session's record leaving mid-judgment.

**What it does not touch.** `src/`, but for a defect the acceptance finds.

**What it proves.** The scene's part of the acceptance, clause by clause, and with it the whole `unit` gate, in whose log every other clause is seen again in its own suite.

## Concrete Steps

M1 from the worktree `.claude/worktrees/hosted-store-h5-m1`, on branch `hosted-store-h5-m1` from `origin/master`; when its review is clean the controller opens the first pull request from it. M2 onward in `.claude/worktrees/hosted-store-h5`, on branch `hosted-store-h5`, made from `hosted-store-h5-m1`, which merges master once the first part has landed, and before M7 at the latest.

    nice -n 10 pnpm exec vitest run <one test file>       # iterating on the MacBook: one file a run
    scripts/ci-gate.sh . --gates unit --affected          # iterating on Actions; never landing evidence
    scripts/ci-gate.sh . --gates static,unit,probes       # each milestone's end, and the head before review

Expected, near the end: `ci-gate: run <id> success`. A red run names each failed job and keeps its transcript under the directory the script prints.

Acceptance 16's diff, on the second part's head with master merged:

    git diff origin/master...HEAD --stat -- 'test/endpoint/sheet-*' 'src/mawsd/sheet-*.test.ts' test/endpoint/lane-b-notify.test.ts    # prints nothing

Before each pull request, on the pushed head (the Mac-only groups are run by the dispatching session where the executor cannot):

    scripts/ci-gate.sh <sha> --gates static,unit,probes,unit:darwin,e2e:lane-a,e2e:remote,e2e:machines,e2e:supervisor-daemon

Those are the groups H2, FV2 and H4 named for `daemon.ts`, `endpoint.ts`, `endpoint-seam.ts` and RL10's link, which the second part edits. The first part touches Fleet Web's worker and the hub, so it runs `static,unit,probes` and `e2e:fleet-web`. `ci-gate` prints `missing e2e:<group>` for a group the change reaches and the call left out: its warnings on the head are the final word on groups. All are expected green with no edit to a spec, since the switch is off.

**Landing.** Each pull request's head holds current master; `static,unit,probes` is green on that exact tree, with every touched e2e group; the session that lands MAWS's pull requests is then sent the head's sha and the run, and lands it. The second pull request names `MAWS_MESSAGE_STORE` and says it is off, and says that the board's and the sheet's kinds now send `waits` to a hub that lists `store-waits`. Nothing here merges. After the first part lands, the deploys are the owner's (MS1).

## Interfaces and Dependencies

Types from `org-protocol` keep their names.

### The protocol's additions (`apps/org-protocol/src/`, M1)

```ts
// store.ts
export const STORE_WAITS_MAX = 64;
/** `alias`: who a notice is from where the Mac's name does not say: a message's thread, as it was named when it wrote. */
export type StoreNotice = { id: string; line: string; alias?: string };        // alias: isStoreText(alias, 64)

// store-sync.ts
/** How many things of a kind wait on one set of owners now. `owners` by `isStoreOwners`; `count` 1 or more. */
export type StoreWaits = { owners: MemberId[]; count: number };
/** `waits`: absent, the machine does not say; else at most `STORE_WAITS_MAX` entries, no owner set twice. */
export type StoreStatus = { on: boolean; readOnly: boolean; set: number | null; private: StorePrivate[]; waits?: StoreWaits[] };

// store-member.ts
/** `waiting`: what waits on the member this push goes to, across their machines; absent where it cannot be told. */
export type StorePush =
  | { v: 1; store: 'notice'; machine: string; name: string; kind: string; record: string; notice: string; line: string; session: string | null; alias?: string; waiting?: number }
  | { v: 1; store: 'private'; machine: string; name: string; kind: string; count: number; waiting?: number };   // waiting: isStoreCount(waiting, 0)

// relay.ts
export const RL1_CAPABILITIES = { audience: 'audience', projects: 'projects', store: 'store', storeWaits: 'store-waits' } as const;
```

A status that says off says no `waits`, as it names no record.

### The hub's parts (`apps/desk-hub/src/objects/`, M1)

```ts
// store.ts
/** What this object's code reads beyond H0's shapes: ['waits']. A Store of before lacks the method. */
async reads(): Promise<string[]>;
/** What waits on each of `callers` in this machine's copy, in their order; null for one whose count cannot be told. */
async waiting(callers: StoreCaller[]): Promise<Array<number | null>>;

// store-push.ts
/** The kinds whose lists count toward a member's `waiting` (the owner's ruling: open questions and blocking tasks). */
export const WAITING_KINDS: readonly string[];        // STORE_KINDS.task, STORE_KINDS.question
```

`StoreCopy`'s count for one caller, over the held lists of the kinds in `WAITING_KINDS` that are on. A list counts for the caller where its kind is not one `ownersOnly` names, or `caller.owns`. The answer is null where a list that counts for the caller says no `waits`; else the sum of the entries, of the lists that count for the caller, whose `owners` name the caller's member. A machine with no such list answers 0. `StoreReport.notices[]` gains `alias?: string`.

### The record and the notice (`src/shared/message-store/`, M2)

```ts
// records.ts
export const MESSAGE_KIND = 'message';                 // STORE_KINDS.message
export const MESSAGE_KEPT_MS = 30 * 86_400_000;
export const MESSAGE_KEPT_MAX = 2_000;                 // a project
export const MESSAGE_NOTICE_ID = 'bold-italic';

/** A `message` record's body. `from`: the alias that sent it, empty where the event named none; `src`: the event's own, a tool call's id or a span's. */
export type MessageBody = { v: 1; project: string; session: string; from: string; text: string; at: string; src: string | null };

/** One message as the journal keeps it. `notice`: MS6's, decided once; null: none. */
export type JournaledMessage = {
  project: string; writer: string; seq: number; session: string;
  from: string; text: string; at: string; src: string | null;
  notice: { line: string; alias?: string } | null;
};
export function messageId(at: { project: string; writer: string; seq: number }): string;          // `<project>/<writer>/<seq>`
/** MS4's envelope and body. `spent`: MS6's, the message carries no notice. Passes isStoreRecord. */
export function messageRecord(message: JournaledMessage, whose: StoreWhose, spent: boolean): StoreRecord;
export function messageStub(record: StoreRecord): { title: string; state: string };

// notice.ts
/** MS6: the line of the sentence that holds the text's first bold italics; null where it holds none. */
export function messageNotice(text: string): { line: string } | null;
```

`MessageBody` has a zod schema beside it, closed, which the kind holds its output to and Fleet Web reads with.

### The journal (`src/endpoint/message/journal.ts`, M2)

```ts
/** One stream as the journal holds it. `sent`: a read sent it; `spent`: MS6's number, 0 for none. */
export type JournaledStream = { project: string; writer: string; session: string; sent: boolean; spent: number; messages: readonly JournaledMessage[] };
/** A `host` message as the link hands it over, not yet held to MS4. */
export type HostMessage = { project: string; session: unknown; event: Record<string, unknown> };

export class MessageJournal {
  /** False while the files are there and cannot be read (M2): nothing is taken and no mark is given. */
  readable(): boolean;
  /** A digest of every message kept, by project, writer and number; null while not readable. The same for the same content. */
  mark(): string | null;
  /** Takes one `host` message where MS4 admits it. `news`: MS6's test, the caller's. False where it was passed by, held already, not kept, or could not be written. */
  take(message: HostMessage, news: boolean, now: number): boolean;
  /** Every stream, each with its messages in rising number, as they are now. */
  streams(): readonly JournaledStream[];
  /** Drops what is past its thirty days at `now`, reading no text. */
  prune(now: number): void;
  /** MS6: after a read. Neither moves the mark. */
  setSent(stream: { project: string; writer: string }): void;
  spend(stream: { project: string; writer: string }): void;      // through its highest number now
  onChange(listener: () => void): () => void;                    // the mark moved
}
```

### The kind (`src/endpoint/message/`, M3 and M4)

```ts
// src/endpoint/endpoint.ts
/** The `message` kind as `mawsd` gives it: whether it is on (MS2), and from M4 its door. */
export type MessageOptions = { on: boolean; door: WordsDoor };       // M3: { on: boolean }

// src/shared/message-store/reply.ts (M4)
/** One line of a reply press as it is signed: the words set's line less `press`. */
export type ReplyLine = { v: 1; key: string; act: 'reply'; session: string; text: string };
export const WORDS_DOOR_SET = 1;
/** Why a press is not a reply press in shape, or null: `admit`'s whole reading of it (MS10). */
export function replyPressError(press: Press): string | null;
/** MS10: the press as proved, canonical, base64url; and back. `pressOfProof` answers null for what is no such encoding. */
export function proofOf(press: Press): string;
export function pressOfProof(proof: string): unknown | null;

/** What the kind asks of mawsd for a reply (`src/mawsd/message-seam.ts`). No call throws; each loads the spine as an event. */
export interface WordsDoor {
  /** `sminos words act --set`. `token` names the installed sminos; an answer is kept for it. */
  doorSet(): Promise<{ is: 'set'; set: number; acts: string[]; token: string } | { is: 'none'; token: string } | { is: 'unknown' }>;
  /** One line to `sminos words act`, run only where the installed sminos is the one `token` names and `stands`,
   *  asked synchronously once the command is found and before it is spawned, is true; else not started. */
  act(line: string, token: string, stands: () => boolean): Promise<{ started: false } | { started: true; timedOut: boolean; code: number | null; stdout: string }>;
}
```

**`admit`**, in this order, the first that answers:

| what it finds | answer |
|---|---|
| the kind is off | refusal `switched-off` |
| `replyPressError` | refusal `malformed` |
| `doorSet()` is `unknown` | wait |
| `doorSet()` is `none` | refusal `old-door`, detail `no-door` |
| a set below `WORDS_DOOR_SET`, or one that does not list `reply` | refusal `old-door`, detail `set-1` |
| otherwise | target `{ of: 'converse', session }`, the line's; `stands()` true while the token is the one the kind last saw |

**`door`**: where the line's session is not carried (MS12), a wait. Otherwise one `act` of the signed line with `press: { at: ctx.recorded, proof: proofOf(press) }`, at the admitted token, whose `stands` is `ctx.holds()` and "carried", both asked in that step.

| the door's run | `DoorAnswer` |
|---|---|
| exit 0, and standard output is one line that is a verdict of the set under the line's key | receipt: that verdict, as printed; no `verdicts` |
| exit 0 with anything else on standard output | wait, logged once a press |
| exit 2 | refusal `malformed`, detail `door` |
| exit 3, exit 75, exit 1, any other exit, a timeout, a run that did not start | wait |

The status: `on` by MS2; `set` by MS8; `private` by MS7.

### The converse standing, and the two entries of the judge (`src/endpoint/`, M4 and M5)

```ts
// store/kind.ts
export type PressTarget =
  | { of: 'machine' }
  | { of: 'sheet'; session: string }
  | { of: 'channel'; thread: string; session: string; machine?: true }
  | { of: 'converse'; session: string };   // one who may converse with the session, by converse-standing.ts

// converse-standing.ts
export type ConverseStandingContext = {
  /** The machine's owners as member ids under the head held now, and whether that head still stands. */
  machineOwners(): { owners: Promise<readonly string[]>; stands(): boolean };
  records: { recordOf(session: string): SessionRecord | null; linked(): boolean };
};
/** `reaches`: the member's rank on the session is `list` or above (MS11). */
export type ConverseVerdict = { is: 'holds' } | { is: 'lost'; reaches: boolean } | { is: 'moved' } | { is: 'unavailable' };
export type ConverseStanding = (session: string) => ConverseVerdict;
export class ConverseUnavailable extends Error {}
/** Reads the machine's owners. Throws ConverseUnavailable where they cannot be read. */
export function prepareConverseStanding(member: string, ctx: ConverseStandingContext): Promise<ConverseStanding>;

// press-check.ts
// PressCheckContext
converse?: ConverseStandingContext;        // none: a `converse` press waits `session-unavailable`, and `judgeHeld` answers null

export type HeldWord = 'words' | 'peer' | 'refuse';
/** What sminos asks about: the ask's own fields, and the press its proof decodes to (null: it decodes to none). */
export type HeldAsk = { session: string; key: string; text: string; recorded: string; press: unknown | null };
/**
 * MS13: whether words sminos holds may be handed over now. Null: no answer. Else a step, called with no await where the
 * frame is written, which answers the word, or null where anything the judgment rested on has moved.
 */
export function judgeHeld(ask: HeldAsk, ctx: PressCheckContext): Promise<(() => HeldWord | null) | null>;
```

### `press?` on the link (`src/endpoint/rl10/`, M5)

```ts
// press.ts
/** Reads a `press?` frame by the set's schema and judges it: null for a frame out of shape and for no answer. */
export function decidePress(frame: Record<string, unknown>, check: PressCheckContext): Promise<(() => HeldWord | null) | null>;

// link.ts
export const PRESS_CAPABILITY = 'press';
/** Rl10Context: where given, the welcome lists `press`, and a `press?` is answered by calling the step it resolves to
 *  in the step that writes `{ t: 'press', id, verdict }`, on the asking connection while it is the live one. */
press?: (frame: Record<string, unknown>) => Promise<(() => HeldWord | null) | null>;
```

The frames are the pinned set's: `{ t: 'press?', id, project, session, reply: { key, text, at, proof } }` from sminos, `{ t: 'press', id, verdict }` to it.

### The machine's side, and what waits (`src/mawsd/`, `src/endpoint/`)

```ts
// src/mawsd/message-seam.ts
export const MESSAGE_STORE_DEFAULT_ON = false;
export function messageExtras(/* the spine, the environment, the state directory, the log */): { message?: MessageOptions };

// src/endpoint/notify.ts, NotifyContext
storeSyncs?(kind: 'question' | 'message'): boolean;      // MS9; absent: no cause is ever told

// src/endpoint/rl10/link.ts, Rl10Context (M3)
/** Where given, every sub-less `host` message whose event's kind is `message` is handed to it, with MS6's test for news. */
messages?: { take(message: HostMessage, news: boolean): void };

// src/endpoint/store/kind.ts (M6)
export type KindStatus = { on: boolean; set: number | null; private: StorePrivate[]; waits?: StoreWaits[] };
```

### Test support

- `test/support/fake-sminos-cli.mjs`, the stand-in every suite already names in `MAWS_SMINOS_CLI`, gains, with nothing of today's changed: `words act --set` (what the set's `examples/verdicts.json` has for it), with a knob for a sminos with no door (exit 2) and one for a probe that fails; `words act`, which keeps each run's arguments, environment and standard input as bytes, keeps one reply a key and answers its kept verdict to a key it has seen, takes its verdict for a new key from its settings file (`running`, `waking`, `held` with a `hold`, a refusal with its words), and has a barrier between its keeping of a reply and its print, and knobs for exits 75 and 1.
- `test/endpoint/store-hub.ts`, `store-rig.ts`, `store-press-rig.ts`: H2's double of the hub and its two rigs, which M3 and M4 drive with the message kind, with a stand-in for the endpoint's records that the suite edits and a spine stand-in that counts its loads. The double's welcome lists `store-waits` unless a suite says otherwise.
- M5's rig (`test/endpoint/rl10/press.test.ts`): an `Rl10Link` with `test/endpoint/rl10/fake-sminos.ts` on its socket, a press check context the suite moves (the head, the read-only setting, the records, the hub link's freshness), and presses it signs with the protocol's test signer (`apps/org-protocol/test-support/store-signer.ts`).
- The scene for M7 (`test/endpoint/message-machine.ts`): FV2's machine with the message's switch and the two controls M7 names.
- From H1 as landed: `apps/desk-hub/test/support/store-machine.ts` for M1, the scripted member with both ways in, and the local runtime's store.

## Limits

Each is a staleness, a miss or a refusal the owner can see, accepted here with its reason; M7 writes each into `docs/tech-debt-tracker.md` with what would close it. The first three are also open items, since they are more than limits.

- **A session's messages leave the hub when sminos stops reporting it** (MS5): at its end, at a retire, and for the earlier session of a thread that went on after a `/clear`. They stay in the machine's journal for their thirty days. *Closes with:* "Asked of others", 1.
- **A message of a local or git-mirrored project is not on the hub** (MS3). *Closes with:* "Asked of others", 2.
- **Nothing tells the page what became of a reply after the door's verdict** (MS15). A wake that failed or was capped reads "waking" until Fleet Web ages the line by itself. *Closes with:* "Asked of others", 3.
- **A reply for a thread's earlier session reads `not-theirs`**, as a reply the member may not send does, unless the thread went on in the moment between the check and the door (MS11). The page can tell the two apart from its own copy of the thread.
- **A reply to a session that is private when its press is handed waits until the hub expires it** (MS12), and cannot be cancelled once handed. A reply the door took, whose receipt was lost with the daemon and whose session turned private before it is handed again, also waits, and reads `expired` though it was recorded: the door is the only lookup, and it is not run for a session the store does not carry. *Closes with:* a lookup by key in the words door that applies nothing.
- **A browser whose worker has not updated draws the plain prompt for a push that carries the count** (MS1), from the hub's deploy until that browser's next update check. It still opens Fleet, and the prompt clears the badge.
- **The icon can read low until the next push or open.** A change that raises the count and no push sets no badge: a deferred task's return and the owner's own reopen of a blocking task raise none by the composite's section 8. A Mac on a build of before M6 says no number, so every push to a member who can read its tasks or questions carries none. Two pushes can reach a phone out of order, and the later one's number then stands. *Closes with:* the page setting the badge when it is open, which is Fleet View's; every Mac on M6; and, for the order, a time on the count that the worker compares, should it ever be seen.
- **The count is of the hub's copy, and of what the store carries** (MS14). A question answered or a task marked done by a press that still waits at the hub is counted until its Mac applies it. A Mac whose board or sheet is not synced to the store adds nothing.
- **A push can be lost, never doubled, in three more moments.** A journal write that fails: the older road's mark moves with its `wrote`, and the message is not news when sminos sends it again. A message that arrives after the kind's first list is answered and before its first sync is whole: the hub writes its notice down as backlog while the cause already quiets the older road, as section 8 accepts for a question. And a stream that a read sent, whose upload did not finish before sminos withdrew its session: its notices are spent when it returns.
- **A message is announced by the older road, or by both, at a reconnect,** to an owner subscribed on both the old phone page and the hosted site: the older frame for a message written while the link was down goes at the welcome, before this link's list is answered, so it carries no cause. H4 accepted the same for a question. For a message the older road then pushes one that holds no bold italics too. *Closes with:* the owner dropping the old page's subscription, or the older road's `wrote` retiring.
- **A message missed while `mawsd` was down is missed on the hub**, where one session sent more than fifty meanwhile, as it is missed in the channel today.
- **A bold-italic message of a stream the kind cannot send raises no push by either road** while the kind syncs: a stream past the list's bound, or one MS4 passes by.
- **A fresh enrollment announces what sminos resends.** The older road's mark is moved aside with the rest, so each session's last fifty are news again, to the older road as today and, where they hold bold italics and arrive after the kind's first list, to the store. *Closes with:* a notice only for a message younger than a bound when it is first journaled, should it ever be seen.
- **An unreadable journal stops the kind until the owner removes it** (M2). The hub's copy stands meanwhile and lapses on its own clock.
- **A sentence is the platform's, and a table is a paragraph.** `Intl.Segmenter` ends a sentence at an abbreviation's full stop, so a line can be shorter than the sentence a reader sees; and with no table syntax read, an ask inside a table's cell is quoted with its row's neighbours and pipes.
- **The status's `set` says nothing of a sminos with no door** (MS8): the page offers Reply, and the press is refused `old-door`.
- **The gate proves the reply against a scripted door and a scripted `press?`.** A real `sminos words act` taking a line from MAWS, and a real sminos asking `press?`, are first met when the switch is first turned on at a Mac.

## Asked of others

Not this document's to decide; each with what it recommends. The first three are things the composite promises and this child cannot build from what exists.

1. **What keeps a message on the hub after its session leaves** (the composite's writer, and sminos's holder). The composite keeps a message thirty days; MS5 sends it only while sminos reports its session, because a withdrawal today proves neither an end nor the session's last policy. *Recommended:* sminos says, on the `member` frame that withdraws a session, why (it ended, was retired, went on in another session, or cannot be read) and the record's policy as it last read whole; the kind then keeps an ended session's stream under that policy, and treats every other withdrawal as it does now. It is one field on one frame and a capability word. Until then the inbox loses a conversation's earlier part at each `/clear`, which the owner should hear before FV4's sitting.
2. **Messages of a project sminos keeps no host store for** (sminos's holder; the owner's F3 has an unrelayed project copied like any other). A local or git-mirrored project's messages stay in its log and are never sent to the endpoint. *Recommended:* sminos sends them on the session lane as it sends a host store's, from the log; nothing of this child changes shape for it.
3. **A later verdict under a reply's key** (the dispatching session asked for it; sminos's holder would build it). It needs a read-only reader in sminos that answers, for a reply's key, whether it is still owed or how it was settled and when (the words gate's G15 outcomes), published in the words set's next version so that `--set` says whether a sminos has it. *Recommended:* ask for it as a small child of the words gate; the kind then names the line's key in its receipt's `verdicts` and answers `verdict` from that reader, with no shape of this child's changed. The same reader's lookup, applying nothing, would also close the private-session limit above. Until then Fleet Web's own ageing of the line stands in.
4. **"A reply pressed for a thread's earlier session is refused in words that say so"** (the composite's writer; H5's acceptance). MS11 keeps rule 3 to the letter, so such a press is `not-theirs` unless the door is reached. *Recommended:* the page says it, from its copy of the thread's sessions, where a reply for a session that thread no longer holds reads `not-theirs`; and the composite's clause is reworded to what the machine can say. The other way is evidence from sminos that applies nothing and is safe to show the signer, which item 3's reader could carry.
5. **Whether a private session's bold-italic message raises a push that names nothing** (the owner; MS7). *Recommended:* no, as today. A private count's push says only how many, and "3 private messages" on a lock screen tells the owner less than the inbox's own count.
6. **Whether the icon's low cases are accepted** (the owner, through the dispatching session; Limits). The ruling's words are "never too low"; what can be built is MS14's "what it comes to". *Recommended:* accept, with Fleet Web setting the badge whenever its page is open, which closes each case at the next open.
7. **Fleet Web, beyond the worker** (Fleet View's writer, through the dispatching session). Before the hub is deployed with M1: the page clears the badge when it retires a subscription. With FV4: the page sets the badge when it is open; a subscription lists `message` once the inbox has a place; a reply press is MS10's shape, with `record` the message it was written under; the words for each of the door's verdicts and for `not-theirs` on a reply are the page's, from the frames the owner answered.
8. **The MAWS app's write of the read mark** (the composite's writer; Fleet View's D5 gives it to H5; MS16). *Recommended:* build it with H8, whose client of the store's member routes it needs, and give H8 the acceptance for it; a second, earlier client for one call is what ux-wave's conditions on H8 rule out.
9. **The older road's `wrote` for an owner on both pages** (the composite's writer; Limits). *Recommended:* accept as H4's reconnect limit was.
10. **`waits` in the board's and the sheet's kinds, and their scenes' expectations** (their holders; M6). Each is a small edit in files this child does not own; the holders are told when the pull request opens.
11. **What the MAWS app calls a peer named `press`** (ux-wave). A reply delivered on `peer` is drawn as a peer's message from `press`. *Recommended:* leave it until one is seen.

## For the composite's writer

Sentences of the composite at the parent pin that this child's work or the owner's rulings make false or incomplete, each with the replacement proposed. None is edited from here. A binding sentence stands until the composite's writer rules; items 6, 8 and 13 touch one.

1. **Section 8, "What a notice stands for … a message newly written", and acceptance 8, "a new message".** The owner's ruling. *Proposed:* "a message whose text holds bold italics, as its Markdown draws them; no other message is a notice, one that opens with ⚠ Critical among them. The machine decides it once, when the message is first seen. An owner whose only subscription is the old phone page's is pushed for every message, as before."
2. **Section 8, "What it says (F6) … a message's first line … and the machine's name", and F6's row.** The owner's ruling. *Proposed:* "for a message, the sentence that holds the bold italics, with the thread's alias beside the machine's name. A notice may carry an `alias`, which the push hands on."
3. **Section 8 and H1's purpose: the count.** The owner's ruling, built here and not in H1. *Proposed:* add to section 8: "Every push carries, where it can be told, how many things wait on the member it goes to across their machines: open questions and blocking tasks, of what the store carries. Each of those two kinds' status says how many of its things wait on each owner set (`waits`), private ones among them, and the hub sums them when it plans a push. A count that cannot be told is left out, never sent low; the icon can still read low after a change that raises no push." And in H1's status: "the count is H5's first milestone."
4. **Section 6, "this one kind is named in the hub's rule, and no other anywhere in the hub", and "no breakdown finer than the kind".** The count names `task` and `question` at the hub as the kinds that are counted, and a board's `waits` beside its private count lets the hub, not a member, tell how many private tasks block. *Proposed:* say both, as what the count's ruling costs.
5. **Section 3, "Every list carries the kind's status", and Z1.** *Proposed:* add "and, for the board and the sheet, how many of the kind's things wait on each owner set."
6. **Section 7's table, "a message: 30 days after it was sent", and section 6, "A session's questions and messages are that session's owners'".** True of the machine's journal and, at the hub, only while sminos reports the session. *Proposed, until item 1 of "Asked of others" is built:* "a message: until thirty days after it was sent, or until its machine no longer holds its session's record, whichever is first."
7. **Section 1's table, the message kind's reader, "the endpoint's journal of sminos's `host` messages", and the grounding's "The endpoint journals them on the machine (at most 2,000 a project, 30 days)" and "so a session MAWS runs is covered".** The journal that line describes is the spine's channel journal, and sminos sends `host` messages only for a project it keeps a host store for. *Proposed:* "a journal of the endpoint's own, outside the spine, of sminos's `host` messages of kind `message`"; and in section 6, beside F3: "a local or git-mirrored project's messages do not reach the endpoint today."
8. **Section 5, rule 3, "one who may converse with the session for a reply"; Z6, "A fourth, a session at the rank of one who may converse, is H5's to add"; section 11, "A thread that has gone on answers a press for its earlier session with a refusal that says so"; and H5's acceptance of the same.** *Proposed:* "`{ of: 'converse'; session }`, by `src/endpoint/converse-standing.ts`: the member's rank on the session the press names is `converse` or above, by the endpoint's own record of it, either lane. A standing not held is `not-theirs` with the detail `session`; its wait is `session-unavailable`." And for section 11: "The machine holds no record of a thread's earlier session, so a press for one is `not-theirs`; the page, which holds the thread's sessions, says that the thread has gone on. sminos's own refusal says so where the thread goes on between the check and the door."
9. **Section 5, "Words that are held", the three words.** *Proposed:* add to `refuse`: "and a member who lost the leave to converse and does not reach the session either"; to `peer`: "who still holds `list` on it"; and: "The endpoint lists `press` only while the message kind is on at the machine; switched off, a held reply waits and is not refused. The endpoint answers nothing, whatever the proof holds, before the org's state is fresh. The proof is the press as it was proved, in the protocol's canonical form."
10. **Section 6, the private count, and section 4.** *Proposed:* add "For messages the number is of the messages kept of private sessions, and it carries no notice" (if the owner confirms item 5 of "Asked of others"); and "nothing is started for a reply while its session is private or the machine holds no record of it: the press waits, as a sheet's does."
11. **Section 11, "A delivery's outcome under the reply's key is deferred".** It stands. *Proposed:* add "It needs a reader of a reply's settlement that sminos does not have; the Task Board's delivery receipts cover the board's notices alone."
12. **Section 11, "The host store still holds them; reading them from there is H5's to weigh".** *Proposed:* "weighed and not read: the host store's format is in no published set."
13. **Section 11, "and so does the MAWS app when a message is read there or arrives while its session is on screen".** Not built by this child (MS16). *Proposed:* "the app's write is built with its client of the store, in H8", with H8's acceptance naming it.
14. **Section 4, "the machine, the kind and the record", and H0's note on `Press.record`, "Null for an act that names no record (a reply, a channel act)".** *Proposed:* "a reply's `record` is null, or the message it was written under, for the page's use; no machine reads it."
15. **Section 3, "Another record sent there replaces the held one", and section 15's last row.** A machine of this child never sends another record at a held number: a message does not change once journaled. *Proposed:* add "the message kind keeps the first event at a number."
16. **H5's edges and status.** *Proposed:* "It lands in two parts: the hub's (the count, a notice's alias, the capability) first; the machine's behind `MAWS_MESSAGE_STORE`, off at landing. A machine sends the new members only to a hub whose welcome lists `store-waits`. MAWS's fixture of the link keeps its conversation; the two frames are a fixture of their own."
17. **Section 8, "Two limits are accepted", and section 16.** *Proposed:* name with them this document's Limits on a push lost, on a reconnect, on a browser whose worker is of before the count, and on the icon's low cases (if accepted).
18. **Z1 and Z4.** *Proposed:* Z1 gains a status's `waits` and a notice's `alias`; Z4's `StorePush` gains `alias` and `waiting`; the relay's capabilities gain `store-waits`.

## Outcomes & Retrospective

Pending: written when the child closes.
