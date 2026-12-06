# The hosted store, H5 — messages through the store: execution (2026-12-06)

> **Composite:** `docs/doperpowers/specs/2026-12-03-hosted-store-design.md`, child **H5** (Messages through the store). **Parent pin:** master at `a9f480efc`, where the composite's last commit is `5e4f1aad6`. **Ticket:** MAWS #1008. The child's section there ("### H5: Messages through the store") is its spec. Its design is the composite's section 5 ("Words that are held"), sections 6 to 8 and section 11, with what sections 3 and 4 say of a kind kept by streams and of a press, and Z1 to Z6. This document restates none of it. It carries the constraints, the decisions the composite leaves to this child, the interfaces and the milestones.
>
> **The owner's rulings this child builds, which change the composite** (2026-12-06, at Fleet View's second look round; recorded there as R36 and R37). *Which messages notify:* "one with a bold-italic only". A message is a notice only when its text holds bold italics; no other message is one, a "⚠ Critical" opening included. It replaces section 8's "a message newly written", and the owner chose it knowing that a message pointing at a question or a task then notifies beside that question's or task's own notice. *What the notification says:* the thread's alias beside the Mac, and as its line the whole sentence that holds the bold italics. *The home-screen icon:* each push carries a count, open questions plus blocking tasks, for the member it goes to; it may read too high after an answer at a Mac until the next push or open, and never too low. Section 5's ruling on a held reply ("Depends on the cause", Fleet View's R33) is already in the child's acceptance.
>
> **Built on, all landed.** The store's contracts (H0, `apps/org-protocol/src/store*.ts`), its hub (H1, `apps/desk-hub/src/objects/store*.ts`) and its engine on a machine (H2, `src/endpoint/store/`, `src/endpoint/press-check.ts`), each with its execution document beside this one. The two sibling kinds, whose form for a kind made inside the endpoint this child follows: tasks (H3, `2026-12-06-hosted-store-h3-tasks.md`) and questions (H4, `2026-12-06-hosted-store-h4-questions.md`), with Fleet View's two (`2026-12-04-fleet-view-fv2-threads-kind.md`). The one once-more rule for every press target's standing, `judgedOnce` in `src/endpoint/judged-once.ts` (MAWS #1052, landed as #1093). In the doperpowers repository: the words door (H6's words gate, `docs/doperpowers/plans/2026-12-04-hosted-store-h6-words-gate.md`, sminos 1.86.0), whose published set `sminos/types/words/` (version 1) is the authority on a reply's line, the door's verdict and exits, and the `press?` frame; and the Task Board's delivery receipts (B10, `docs/doperpowers/plans/2026-12-06-task-board-b10-delivered.md`, sminos 1.92.0), read for what they cover.
>
> **Written against:** MAWS master at `a9f480efc`; doperpowers main at `2ec7d928e` (sminos 1.93.0). Every fact below about what exists was read there and names its file and symbol.

## Purpose

A session that wants the owner's eye sends a message. Today the text stays on its Mac: the hub is told only that a session wrote, so a phone learns of a message only through a live link to that Mac, and nothing can be answered from it. After this child each Mac keeps the hub's copy of what its sessions sent the owner, for thirty days. A message that holds an ask in bold italics raises one push, which names the thread and quotes the sentence, and every push says how many questions and blocking tasks wait across the owner's Macs, so the home-screen icon can show it. The owner's reply, pressed on the hosted page while the Mac sleeps, waits at the hub, is handed once to sminos's words door when the Mac wakes, and the page reads what the door answered: the session runs, is being woken, or holds the reply and why. A reply that sminos holds for a stopped session is delivered only after this Mac's endpoint has said again, at that moment, that its signer still may speak to that session.

**How to see it working.** `scripts/ci-gate.sh . --gates static,unit,probes` on the branch's head is green. In its `unit` log, `test/endpoint/message-store.local.test.ts` runs a built `mawsd` enrolled at desk-hub's Worker on the local runtime, with a scripted sminos behind it and the store's scripted member in front. The member reads two messages, one of a terminal session and one of a session MAWS runs. One push was sent, for the one that holds bold italics, naming the thread's alias and carrying the count. With the daemon stopped the member still reads both, presses a reply, and reads it waiting. The daemon starts, the scripted words door is run once with the reply's line, and the member reads the door's verdict under the press. The scripted sminos then asks `press?` for the same reply and is answered `words`.

**What it must not be.**

- Not a judge of a member. Whether a member may reply is `press-check.ts`'s alone, at the door and again at each `press?`. The kind names what a press is aimed at.
- Not a second copy of a private session's words on the hub: no text, no id, no alias, and no notice (MS5, MS7).
- Not a report of an arrival. The endpoint's answer to `press?` is leave to hand over; nothing of it, and nothing of the fact that it was asked, reaches the hub (MS13).
- Not a cost on a quiet machine. The kind's stamp and its read load no spine (MS3); only a reply's door does.
- Not a change to anything in use. With its switch off, which is the default at landing, no kind is built, RL10's welcome lists what it lists today, and every frame and call is today's (MS2).

## Progress

- [x] (2026-12-06) This document written against MAWS `a9f480efc` and doperpowers `2ec7d928e`.
- [ ] The independent review of this document against the composite and the rulings, and the buildability review of its execution section, each by `doperpowers:adversarial-reviewer`; findings folded.
- [ ] M1 — the hub counts what waits, and a notice names its thread. Its own pull request.
- [ ] The owner's deploys after M1 lands: Fleet Web, then the hub, staging and then production (MS1).
- [ ] M2 — what a message's notice is, its record, and the journal.
- [ ] M3 — the message kind syncs.
- [ ] M4 — a reply is a press.
- [ ] M5 — held words: the endpoint answers `press?`.
- [ ] M6 — the board's and the sheet's kinds say what waits.
- [ ] M7 — the acceptance on the hub's local runtime.
- [ ] The branch review (doperpowers:review-code, high), and the second pull request (M2 to M7), behind `MAWS_MESSAGE_STORE`, off.

## Acceptance

The composite's H5 acceptance and the three rulings, cut into clauses. Clauses 1 to 3 are seen in M1's suites, 4 in M2's, 14 in M6's. Clauses 5 to 13, 15 and 16 are seen at the last milestone in `test/endpoint/message-store.local.test.ts`, with a built `mawsd`, desk-hub's Worker on the local runtime keeping a store (`test/endpoint/miniflare-hub.ts`), the store's scripted member (`apps/desk-hub/test/support/store-member.ts`) and a scripted sminos (Test support); M3 to M5 show them first on H2's double of the hub. A sentence that needs a seam only the double has says so. "The member reads" means through the store's member routes (Z4). "The bytes uploaded" means every request body the machine sent under `/machine/store/`, captured at the scene's proxy. "The door" is the scripted `sminos words act`, which keeps what it was run with.

1. **The hub takes what a machine now says (M1).** `isStoreStatus` takes a status with `waits` and one without; `isStoreNotice` takes a notice with `alias` and one without; `isStorePush` takes each of its two shapes with and without `waiting`, and a notice with and without `alias`. Each refuses a `waits` entry with a count of 0, two entries of one owner set, an empty `alias` and a negative `waiting`. A welcome lists `store-waits` to a machine whose `Store` object answers `reads()`, and not otherwise.
2. **The count is the member's own, across Macs (M1).** Two scripted machines. The member owns machine A, whose `task` list says `waits: [{ owners: [the member], count: 2 }]`, and is an owner of a session on machine B, whose `question` list says 3 for the member's set and 4 for another member's. A push to the member carries `waiting: 5`; one to the other member carries 4. A `task` tally whose owners name a member who does not own that machine adds nothing for them. With machine B's `question` list on and saying no `waits`, a push to the member carries no `waiting`. A message's notice with `alias` is pushed with that `alias`, and with `waiting: 0` where nothing waits.
3. **Fleet Web's worker draws it (M1).** For a message's push the notification's title is the line and its body `‹alias› · ‹Mac›`; with no `alias` the body is the Mac's name, as today. Where the page granted the subscription and the push carries `waiting`, the app's badge is set to it, and cleared at 0. A push with no `waiting`, a push drawn as the plain prompt, and a platform with no badge leave the badge as it is. A payload of before this child draws as before.
4. **A notice is bold italics, and its line is the sentence (M2).** `messageNotice` answers a notice for `***x***`, `___x___`, `**_x_**`, `_**x**_`, `*__x__*`, `__*x*__` and for an emphasis inside a longer strong run; and none for `**x**`, `*x*`, the same spellings inside a code span, a fenced block or an indented block, a line that is only `***`, the stars escaped with backslashes, raw `<b><i>x</i></b>`, and a text that opens with "⚠ Critical" and holds no bold italics. For "Tests pass. ***Can I push to main?*** The diff is small." the line is "Can I push to main?"; for a paragraph of one sentence with the phrase inside it, the whole sentence; for a list item, that item's sentence. A line longer than 240 UTF-16 units is cut at 240, never through a surrogate pair.
5. **A message reaches the hub.** A terminal session's `host` message of kind `message` arrives on RL10 with the spine released. Within the suite's bound the member reads one `message` record: its id `‹project›/‹writer›/‹seq›`, its `stream` those three, its `whose` the session with its owners, its `lapses` thirty days after the event's time, its body the project, the session, the alias that sent it, the text, the time and the event's `src`. The same for a message of a session MAWS runs (a lane B member). The daemon's log shows no spine loaded for either.
6. **One push for an ask, none for a report.** A message whose text holds bold italics raises one push: `kind` `message`, `record` its id, `notice` `bold-italic`, `session` the session, `alias` the event's `from`, `line` the sentence. A message that holds none raises no push, a "⚠ Critical" one among them. The same message sent again by sminos, a daemon started again, a reconnect and a list sent again raise none. Messages already journaled when the kind first synced raise none.
7. **The older frame says its cause only while the kind syncs.** A `notify` of kind `wrote` carries `cause: 'message'` once a list of the kind sent on the present link was answered; before that answer, after the link ends and with the switch unset it carries none. (Before the answer and after the link's end are seen on the double, in M3.)
8. **Nothing of a private session leaves.** A session whose record says `private` sends a message with bold italics: the bytes uploaded hold neither its text, its alias, its session id nor its writer; the kind's status counts one for that session's owners; no push is sent. A session that turns private after its messages were sent: at the next sync the member's index no longer names its stream. Made public again, its messages return and no push is sent for them. Each "holds neither" is searched for as literal strings, and the same search finds them in a control taken from the same message under a session that is not private.
9. **Kept as the Mac keeps it.** A session ends after its messages were sent (sminos's `gone` on a whole link): the member still reads them, to the same owners. A message whose session the endpoint never held is not sent. A message whose time is thirty days past is in no list. With the hub's copy removed (the local runtime's storage cleared), the next sync brings every journaled message back and pushes nothing.
10. **The read mark, by stream.** The member, signed in as a browser's session, writes a mark for a stream this machine synced; the same member, by the app's proof of one request, reads that mark in the index, and the mark the app's way writes is read by the browser's session. A mark for one stream leaves another's as it was.
11. **A reply waits, then is applied once.** With the daemon stopped the member presses a reply to the terminal session and reads the press waiting. The daemon starts. The door was run once, with no session variable set, with one line on its standard input: the signed line and `press`, whose `at` is the time the hub recorded the press and whose `proof` decodes to the press the member signed. The member reads the door's verdict as the press's receipt, word for word: `applied` with `delivery` `running`. The same with a stopped thread, `waking`; and with a session MAWS released, `held` with `hold` `lane`. With the daemon killed after the door answered and before the hub confirmed the receipt, the press handed again is answered the same and the reply store holds one reply.
12. **A reply that cannot be applied says why.** For a thread's earlier session, where the machine's listing shows the session that thread holds now and the member may converse with it: the door is run, its kept refusal comes back as the receipt, and its `words` say the thread has gone on. From a member who may not converse with the session: `not-theirs`, detail `session`, the door never run. For a session this machine holds no record of and no listing leads from: the same. On a machine set read-only: `read-only`. With the switch at `0`: `switched-off`. With a sminos that has no words door: `old-door`, detail `no-door`. With the door's lock held (exit 75) or the door giving no answer (exit 1): no answer is sent and the press is tried again.
13. **Held words are judged again.** With the switch on, RL10's welcome lists `press`. The scripted sminos asks `press?` for a reply the door took. Answered `words` where everything section 5 asks still holds. Answered `refuse` where the member's device was removed since, where the proof's signature no longer verifies, where the proof's line names another key, session or text than the ask, and on a machine since set read-only. Answered `peer` where the member lost the leave to converse and still holds `list` on the session; `refuse` where they hold nothing on it. Not answered while the org's state was not read afresh on the hub's link, and answered once it was. Across all of it the bytes uploaded hold nothing after the reply's receipt, and no fate the member reads changes. (The frames on the link are held in M5's suite; the built daemon shows the answers its scripted sminos received.)
14. **The two kinds say what waits (M6).** On a link whose welcome lists `store-waits`: the `task` kind's status says one entry for the machine's owners, whose count is the tasks that are open, blocking and under no standing deferral, a private session's among them; a deferred task and a closed one are not counted, and with none the list says `waits: []`. The `question` kind's says, for each owner set, its waiting questions across sent and private sheets. On a link whose welcome does not list it, neither status holds `waits`, and each kind's stamp differs between the two links.
15. **The hub is not needed.** With the proxy refusing every connection, a message is journaled and the older road's `wrote` waits as today. When the proxy answers again the copy catches up; a bold-italic message written meanwhile is pushed once by the store.
16. **Nothing in use changes.** With `MAWS_MESSAGE_STORE` unset the endpoint's `hello` lists what it lists today, RL10's welcome lists no `press`, a `press?` is logged once as a frame this endpoint does not know, no `/machine/store/` call is made for a message, and no `notify` carries `cause: 'message'`. `git diff origin/master...HEAD --stat -- 'test/endpoint/sheet-*' 'src/mawsd/sheet-*.test.ts' test/endpoint/lane-b-notify.test.ts` prints nothing.

Where the composite's clauses are seen: a message from a terminal session and from a session MAWS runs, each on the hub, 5; "each raises one push" as the ruling replaced it, 6; a mark written by one surface and read by another, 10; a reply pressed while the machine is off, 11; a thread's earlier session, 12; a private session's messages, 8; the welcome and `press?`, a signer removed, a lost leave to converse, a read-only machine, the fresh state and "shown nowhere as an arrival", 13; the cause, 7. The rulings: which messages notify, 4 and 6; what the notification says, 3, 4 and 6; the count, 1, 2, 3 and 14. The parent's lines: 1 is 5 and 9; 2 and 3 are 11; 7 is 8 and 9; 8 is 6 and 7; 9 is 15; 10 is 16.

## Execution

**Verification.** One independent review of this document against the composite's H5 section, its sections 8 and 11 and the rulings, and one buildability review of this execution section, both by the `doperpowers:adversarial-reviewer` agent before the build, with a re-review of what they change. The branch is reviewed through doperpowers:review-code at **high**, which the composite's Verification names for H5: a reply is a new origin into a session's inbox, and a new press target goes into the press check. The review's brief names this document and the commit that added it, and is a walk, not a list of files: every path by which something of a message leaves the machine (a list, an envelope and a body, a status's count, a notice's line and alias, a receipt, a log line), every path by which a line reaches `sminos words act`, and every path by which a `press?` is answered. Each milestone is reviewed at its boundary by the execution loop. When each pull request opens, the hub's holder is told what changed in `apps/desk-hub/` and `apps/org-protocol/`, Fleet View's writer what changed in `apps/fleet-web/src/sw/`, `src/endpoint/channel-standing.ts` and `src/endpoint/fleet/`, and the board's and the sheet's holders what M6 changed in their kinds.

**Constraints that bind every milestone.**

- **The authoring MacBook runs no typecheck, no Electron e2e and no whole suite.** There, one test file a run, under `nice` (Concrete Steps). Every other check is a hosted gate: `scripts/ci-gate.sh` tests the committed head on GitHub Actions. One call of the gate at a time; a second call with the same settings cancels the first. `--affected` runs are for iterating and are never landing evidence.
- **MAWS is public.** No host name, address, account, project id, secret's name or value, or path of the owner's in code, fixtures, this document or a pull request. A fixture's hosts end in `.test`, and a fixture's key is a word and a number, since the publish scan reads a random-looking value named `key` as a credential (H0's lesson). Nothing a real sminos printed on the owner's machine is committed.
- **One judge.** Whether a member may is decided in `src/endpoint/press-check.ts` and the standing modules it calls, through `judgedOnce` (`src/endpoint/judged-once.ts`). M4 adds a target there and nowhere else; M5's `press?` calls `judgePress` and writes no check of its own. No second copy of the once-more rule is written.
- **The engine knows no kind.** Nothing under `src/endpoint/store/`, nor `press-check.ts`, imports from `src/endpoint/message/` or `src/shared/message-store/`. `door(`, `stage(` and `known(` stay called from one file (`test/endpoint/store-one-door.test.ts`).
- **The mawsd side imports types alone from the endpoint and the protocol package** (`src/mawsd/endpoint-seam.ts`'s header says why).
- **The spine is loaded only for a reply's door.** The kind's `stamp`, `watch`, `read` and `open` load none and run no command.
- **Nothing logs content.** A log line may carry the kind's name, a stream's project and writer, a number, a press's key, a refusal's name, a count and an exit code; never a message's text, a notice's line, an alias, a reply's text or proof, or anything a command printed.
- **The sheet's endpoint suites are not edited** (acceptance 16 holds the diff), as H4 held them.
- **A pinned set is never edited** (`test/fixtures/sheet/set/`, `test/fixtures/task-board/set/`, and the words set M4 pins).
- **In `apps/fleet-web/`, only the worker's notice handling is edited** (`src/sw/notice.ts`, `src/sw/handlers.ts`, `src/sw/service-worker.ts` and their suites). Anything else the build finds it needs there is reported to the dispatching session, not made.
- **No new dependency, no new IPC name.** `mdast-util-from-markdown` is already a dependency of the root package. Should the build find it needs an IPC name, it takes the next free number at landing and adds `e2e:cross-build`.
- **Binding inheritance:** the composite's section 3 (a list only from a whole read; nothing sent from a read its source has moved on from; messages reconciled by stream), section 4 (a press is the act as the door will take it; every refusal ends its press), section 5 (the check, which a kind never loosens; a held reply's three words), section 6 (a private session stays on its machine), section 7 (the hub keeps nothing a machine has dropped) and section 8 (the machine decides what deserves a notification, the hub sends each once). **Contracts:** Z1 and Z4 with the additions M1 makes; Z2 and Z3 as H0 built them; Z5 at the hub; Z6, whose `StoreKind` this child fills and whose `PressTarget` gains its fourth member; the words set at version 1, which MAWS pins and this child does not move.

**Decisions that span the milestones.** Each is this child's own unless it names a ruling; code and tests cite them by id.

- **MS1. Two pull requests, the hub's first, and a machine sends only what its hub said it reads.** M1 changes three shapes a hub of before refuses whole: a status's `waits`, a notice's `alias` and the push's new members. H4 met the same with a notice's id and ordered the deploys by hand (its QS1). Here the board's and the sheet's kinds, whose switches may already be on at a Mac, are the senders, so the order is held by the link itself: the hub's welcome lists a capability, `store-waits`, once the machine's `Store` object answers that it reads the new members, and a kind sends them only on a link whose welcome listed it (M6, MS14). The message kind sends nothing at all to a hub that did not list it (MS8). So the second pull request can land before the deploys. *The deploys* after M1 lands are the owner's: Fleet Web first, then the hub, staging and then production. Fleet Web goes first because its worker of before reads a push by its exact keys (`parseStorePush`) and draws the plain prompt for one that carries `waiting`. A browser whose worker has not yet updated itself draws that prompt for a push in the meantime (Limits). *Lost:* a registration that says what its worker reads, which would close that window and needs the page's registration and a table at the hub changed for a window of hours.
- **MS2. One switch, off at landing.** `MAWS_MESSAGE_STORE` in the daemon's own environment, read once where the daemon builds the endpoint's extras, by H4's QS2 as its rule: unset, the constant `MESSAGE_STORE_DEFAULT_ON` decides, and it is `false`, so no journal is kept, no kind is built and RL10's welcome lists no `press`; `1`, the kind is on; `0`, the kind is built and says it is off, so the engine sends an empty list that says so, the hub drops what it held, a press is `switched-off`, and the welcome lists no `press` (MS13); any other value is taken as unset and said once. *Why off at landing:* turning it on starts the upload of thirty days of messages from that Mac, and nothing reads the copy until Fleet View's FV4 has a place for it. The constant turns `true` at the sitting in which Fleet Web first shows the inbox, in the change that follows it.
- **MS3. The reader is a journal of the endpoint's own, outside the spine.** The composite names the kind's reader "the endpoint's journal of sminos's `host` messages". In the code that journal is the spine's: `ChannelJournal` (`src/services/channel/journal.ts`), a table of the index, fed by the endpoint through `EndpointServices.channel`. This child does not read it. It keeps a second, small journal in the endpoint's state directory, fed at the one place every `host` message passes (`Rl10Link`'s `#host`, beside the hand-over to the channel's journal). *Why:* the kind's stamp must be made with no spine and survive a restart, and nothing outside the spine can say what the index holds; a read of the index would load the spine for every message a session writes; the channel's journal also holds lane B's own entries (`src/services/channel/lane-b.ts`), which have no writer and no number, where a stream needs both; and a notice must be decided once, when a message is first seen, and kept with it (MS6), which a table this child does not own cannot hold. sminos records both message tools for every member session, a session MAWS runs among them (`MESSAGE_TOOLS` and `record_session` in sminos's `sminos.py`), so its `host` messages are the whole source. *What it costs:* a second copy of thirty days of message text on the machine's disk, in a directory only the daemon reads. *Weighed and lost:* reading sminos's host store (`projects/<id>/host/<writer>.jsonl`) from outside the spine, which the composite leaves this child to weigh for a message missed while `mawsd` was down. Its format is in no published set, so MAWS would be bound to a file sminos may change; the miss stands as it does today (Limits), and a published reader would be sminos's to give.
- **MS4. The record.** A `host` message whose event's `kind` is `message`, with a writer, a number and a session, is one record. The envelope: `kind` `message`; `id` `‹project›/‹writer›/‹seq›`, as H0's fixture has it; `stream` those three; `whose` `{ of: 'session', session, project, owners }` (MS5); `lapses` the event's time plus thirty days; `bytes` empty; `notice` by MS6. The body is `MessageBody` (Interfaces). The time is the event's `ts` where it reads as a time not ahead of the machine's clock, else the moment it was journaled. A message whose project or writer is not a name the store takes (`isStreamName`), or whose id passes `isStoreId`'s length, is not journaled, said once a stream. Events of kind `question` and `answered` are not messages and are not journaled: a question is the sheet's.
- **MS5. Whose a stream is, and what is sent.** A stream is one writer in one project; its session is the one its newest message names. One synchronous look decides, from the journal and the endpoint's records (`rl10.members`) as they are in that step.
  - While the endpoint **holds** the session's record (`recordOf`, which writes nothing), that record decides: `private`, the stream is not sent and is counted (MS7); otherwise it is sent where its owners resolve, as authorization resolves them (`resolveOwners`, `src/endpoint/fleet/select.ts`), to between one and `STORE_OWNERS_MAX` members. At each such look the journal keeps the record's owners as it names them, and its access, as the stream's **kept audience**, written only where they differ.
  - A session that **ended in sight** keeps its stream on the hub: where sminos's `gone` for it was heard while `Members.linked()` was true, the stream is marked ended, and from then its kept audience decides, its owners resolved against the head at each read. *Why:* the endpoint's records are a cache that drops a session at `gone`, and a report is most often read after the session that wrote it has finished; a kind that sent only live sessions' messages would empty the inbox as each session ends. A session cannot turn private after it has ended.
  - Any other stream is **unknown** and is neither sent nor counted: one whose session the endpoint never held, and one whose session was held when a link ended and was not restated. *Why not its kept audience:* a session can turn private and end while `mawsd` is away, and the audience kept before would then send words written under privacy. It fails closed, and costs the messages of a session that ended during a restart of the daemon.
  - The stamp is null, and no list is made, while `linked()` is false: the records are then what a link left behind.
- **MS6. The notice** (the owner's ruling). A message carries a notice only where its text holds bold italics.
  - *What bold italics are.* MAWS draws a message's text as CommonMark through micromark (streamdown, under `src/renderer/src/transcript/view/markdown/`; `fromMarkdown` in `src/renderer/src/task-board/body-ink.ts`). The same reading decides: in `fromMarkdown(text)`, with no extension, a `text` node that is not all white space and has both a `strong` and an `emphasis` ancestor. So `***x***` and each spelling that draws the same are one rule, and what the owner sees drawn bold and italic is exactly what notified. A code span's and a code block's text are `inlineCode` and `code` nodes, raw HTML is an `html` node, and a line of stars is a `thematicBreak`: none can be either ancestor. *Lost:* a scan for runs of three stars or underscores outside MAWS's own code regions (`codeRegions`, `src/shared/owner/to-human-parser.ts`). It misreads CommonMark's flanking rules and the mixed spellings, and would notify for text the page does not draw bold and italic.
  - *Its line* is the sentence that holds the first such node. The node's block is its nearest `paragraph` or `heading` ancestor. The block is flattened to plain text: `text` and `inlineCode` values, an image's `alt`, a `break` as one space, everything else by its children, runs of white space made one space, the ends trimmed. The text is cut into sentences by `Intl.Segmenter('en', { granularity: 'sentence' })`, and the line is the segment that holds the node's first character, trimmed, cut to 240 UTF-16 units without splitting a surrogate pair (`cutTitle`, `src/shared/task-store/records.ts`). *Why the segmenter:* it is the platform's own, the same in Node and a browser, and it ends a sentence at `。` as well as at a full stop, which a hand-written pattern would not.
  - *Its alias* is the event's `from`, which is the alias the session had when it wrote the message (sminos's `host_events`), cut to 64 units, left out where it is empty. It rides the notice and not the body alone, because the hub reads the envelope and nothing else; and it is the event's and not the session's present alias, because a rename would otherwise change every old message's envelope, and a message never changes.
  - *Its id* is the constant `bold-italic`. The hub's ledger holds an id by kind, notice and record, so an id need only be its own within one record, and the constant says the cause.
  - *It is decided once, when the message is first journaled, and kept with it.* A later build that reads bold italics otherwise must not make a week-old message a notice, since the hub would push for an id it had not seen. A message is **news** only where its event is above the durable mark the older road keeps for its writer (`hosts.json`, read in `Rl10Link`'s `#host`), which is that road's own test for a message it has not told: sminos sends each session's last fifty again after every reconnect, and a journal that starts empty is filled from them. A message that is not news is journaled with no notice.
  - *A message of a session seen private loses its notice for good.* The hub lets go of a record's ids when the record leaves, so a session made private and then public again would otherwise have every bold-italic message it kept announced again, one push each.
- **MS7. A private count is of messages, and carries no notice.** For each set of resolved owners, the count is the messages the journal keeps of that set's private sessions; a set whose count is zero is not listed; at most `STORE_PRIVATE_MAX` sets, the largest counts first. Its `notices` are empty, so a private session's message raises no push. That is what happens today, where a private session is not listed and its `wrote` is never pushed, and it is an open item for the owner ("Asked of others").
- **MS8. The stamp, the watch and the read.** All three are made from memory and the journal's files, with no spine and no command. The stamp is null while `linked()` is false, while the hub's welcome on the present RL1 connection does not list `store-waits` (MS1), and where the machine's owners cannot be read. Otherwise it is a digest of: `MESSAGE_PROJECTION`; whether the kind is on; the journal's generation, a number kept with it that rises at every change of what it holds (a message taken, replaced or dropped, a stream's mark or kept audience changed, a notice taken away); and the membership part, which is each session the endpoint holds with its access and resolved owners, and the machine's owners. A stamp call first drops every message whose `lapses` has passed, which moves the generation where it drops one. The watch is the journal's own telling, `Members.onSeen`, and a change of the org's head. A read answers the kind's `streams` form: for each sent stream, its `whose` and its records in rising number. It is bound to its stamp as `StoreKind.read`'s contract asks (`src/endpoint/store/kind.ts`): a read takes what the latest stamp call captured, awaits the owners, and in one synchronous step makes its records and answers null where the generation, the membership part, `linked()` or the owners' `stands()` is not what that call took. At most `STORE_LIST_MAX_STREAMS` streams are named, those with the newest messages; the rest are not sent, said once. The status's `set` is the words door's set where the door was last read (MS12), `0` where the installed sminos has none, and null where it is not known; a read asks nothing of the door.
- **MS9. The cause.** `Notifier` sends `cause: 'message'` on a `wrote` frame where the engine says the kind syncs on the present link (`StoreEngine.syncs('message')`), and on no other frame. So an owner who reads the store's messages is pushed for a message by the store alone, which is what makes the ruling hold: a report with no bold italics raises nothing.
- **MS10. A press of kind `message` is one reply.** Its `lines` hold exactly one line, which is the words set's line less `press`: `{ v: 1, key, act: 'reply', session, text }`, the `key` a lower-case UUID, by the set's `schema/act-line.schema.json` and the three things its README says the schema does not. `bound` is null and `bytes` is empty. `record` is null, or the id of a message of that session: the page names the message the reply was written under, so that another of the owner's surfaces can place the reply's fate in its conversation once the hub has erased its lines. No machine reads `record` beyond its shape. The kind adds `press: { at, proof }` around the signed line: `at` is the time the hub recorded the press (`DoorContext.recorded`), and `proof` is the press itself, as `judgePress` proved it, in the canonical form the protocol signs (`canonicalize`), UTF-8, base64url with no padding. A press is at most `STORE_PRESS_MAX_BYTES`, so a proof is within the set's bound for one.
- **MS11. The fourth press target: one who may converse with the session.** `PressTarget` gains `{ of: 'converse'; session: string }` (the composite's Z6 calls it "a session at the rank of one who may converse"). Its standing is a module of its own beside the two that exist, `src/endpoint/converse-standing.ts`, which `press-check.ts` calls through `judgedOnce`.
  - *The rule* is the one the endpoint already holds a device's words to (`decideWords`, `src/endpoint/rl10/words.ts`): the member's rank on the session, by the endpoint's own record of it (`rl10.members.recordOf`, either lane) and the machine's owners by the head, is `converse` or above (`sessionRank`, `rankAtLeast`, `src/endpoint/grades.ts`). A session MAWS runs is stood on like any other: a reply ends nothing.
  - *A thread's earlier session.* The endpoint drops a session's record when the session leaves, so a press for the session a thread held before a `/clear` meets no record. Where Fleet View's reader is given, the standing asks the machine's listing for the one local row, not ended, whose `former` names the pressed session, and judges the member on that row's session: a continuation inherits its predecessor's owners and access. The door is then reached, and sminos's own kept refusal says the thread has gone on. *Why:* the composite has the thread answer such a press "with a refusal that says so", and only the door has those words; the check cannot say them, since it answers a session it holds nothing on exactly as one the member may not speak to.
  - *The step*, in this order, the first that answers: the owners read no longer stands, `moved`; `linked()` false, `unavailable`; the endpoint holds the session's record, `holds` or `lost` by the rule; no listing is given, `lost`; the listing's mark is null, `unavailable`, or is not the one the preparation took, `moved`; the listing names no such row, `lost`; the endpoint holds no record of that row's session, `unavailable`; else `holds` or `lost` by the rule on that session. The preparation asks for a listing (`ThreadSource.ask`) only where the endpoint holds no record of the pressed session.
  - `lost` is the refusal `not-theirs` with the detail `session`; `unavailable`, and a second `moved`, is the wait `session-unavailable`.
- **MS12. The door is run once for a press, and running it is the lookup.** The words door applies a key once and answers its kept verdict to the same line again, whatever `press` holds the second time (the set's README), so the kind gives no `known` and no `stage`, as Fleet View's `channel` kind gives none.
  - `admit` reads the press's shape (MS10), then the door's set, `sminos words act --set`: a set of 1 or more that lists `reply` admits; a sminos with no door (exit 2) is `old-door` with the detail `no-door`; a set that cannot be read is a wait. It then names the target, `{ of: 'converse', session }`, the line's session. The answer is kept for an installed sminos by its token, as FV2's `doorSet` keeps its own, and `stands()` is false once a later probe reads another token.
  - `door` runs the door with no session variable set, one line, at the admitted token, asking `DoorContext.holds()` last before the command starts. Its answer is the table under Interfaces. A verdict is a receipt only where the run exited 0 and printed one line that is a verdict of the set under the line's key; it is returned as printed, since its `words` are about the session the member was just judged on, or its thread.
  - The kind gives no `verdict`: a reply's receipt is all the page is told (MS15).
- **MS13. `press?`.** sminos asks it, on RL10, each time it is about to hand a reply over (the set's README, "`press?`").
  - *The welcome lists `press`* exactly where the kind is built and on. Off or absent, it is not listed, sminos does not ask, and a held reply waits; that keeps rule 4 (nothing is applied where the kind is switched off) without ending a reply because a switch was flipped for an hour.
  - *The answer* is `judgePress`'s, on the press the proof decodes to, with the ask's `reply.at` as its recorded time. First, with no judgment: a proof that does not decode to a press of kind `message` with one line, or whose line's `key`, `session` or `text` is not the ask's, is `refuse`. Then: a judgment that holds, asked again with no await in the step that sends (`holds()`), is `words`; a wait of any kind is no answer; the refusal `not-theirs` is `peer` where reach's own rule would deliver a message from that member to that session, and `refuse` otherwise; every other refusal is `refuse`, `read-only` among them. *Why `refuse` where they hold nothing:* the composite gives `peer` to a member who "may still message the session", and neither other word is true of one who may not. The reach rule is the one `decideReach` applies to an event's senders (`src/endpoint/rl10/reach.ts`: an owner shared with the session, or `list` or above); M5 makes it one function both call.
  - *An answer names the ask it answers and nothing else*, `{ t: 'press', id, verdict }`, and is made for that ask alone: the endpoint keeps no word by a reply's key. sminos binds each answer to the writer and number of the reply's event it asked about, and a word remembered by key would defeat that.
  - *No answer* is given while the judgment waits. sminos asks again at its deadline and counts nothing.
  - *Nothing is shown.* A `press?` and its answer make no store call, write nothing to the record of answers, and change no fate.
- **MS14. The count** (the owner's ruling).
  - *Each machine says its own numbers.* A kind's status, which rides every list, gains `waits`: for each set of resolved owners, how many things of that kind wait on them now. The `task` kind says one entry, for the machine's owners: its tasks that are open, blocking and under no deferral that stands at the read, sent and private alike. The `question` kind says, for each owner set, the waiting questions (`waitingIds`: open, with no queued answer) of its sheets, sent and private alike. A list with nothing waiting says `waits: []`. No other kind says one: a message is not counted.
  - *The hub sums.* For a member, the count is the sum, over every machine the store serves, of the entries of each `task` and `question` list that is on whose owners name the member, a `task`'s only where the member also owns that machine, as the hub reads its owners. It is computed when a push is planned, by one call to each machine's `Store` object, and rides the push as `waiting`.
  - *Unknown is not zero.* Where a `task` or `question` list that is on says no `waits` (a machine of before M6), or a `Store` does not answer, the member's count cannot be told and the push carries no `waiting`: the worker then leaves the badge as it is, which cannot make it read low.
  - *Why the status, and not the hub's own reading.* The hub reads envelopes and never a body, so it cannot tell a blocking task from another or count a sheet's questions. A count of the records that carry a notice lost: a deferred blocking task keeps its notice, and a sheet with three questions carries one. A number on each envelope lost to the status: it would change every record's digest for a number the list already sums, and a private session's records have no envelope at all.
  - *The worker* sets the app's badge from `waiting` where the page granted the subscription, with the Badging API, as the old phone page's worker does (`apps/desk-web/src/sw/handlers.ts`).
- **MS15. What becomes of a reply after the door's verdict is not reported here.** The dispatching session asked for a later verdict under the reply's key, from sminos's delivery receipts, so that a wake that failed or was capped reads as such. B10's receipts are written only for the board's own notices (`notice_receipt` returns at once for any other event). What became of a reply is in sminos's reply store (`settled`, the words gate's G15), and no verb reads it; that store's file is in no published set. So this needs a reader sminos does not have, and it is an open item with a recommendation ("Asked of others"). The engine already has the place for it, a kind's `verdict` for a line whose receipt names it, and nothing built here has to change shape to take it. *Why the endpoint does not report its own `refuse`:* an answer that reaches sminos past its deadline is no answer, and the next ask can be answered otherwise; only sminos knows what a reply came to.
- **MS16. The read mark needs nothing new at the hub.** H1 built it by stream, for a browser's session and for the app's proof of a request (`Store.mark`, `StoreMarkCall`). This child proves it on streams a real machine synced (acceptance 10). The MAWS app's own write of the mark, when a message is read there, needs the app's client of the store's member routes, which is H8's and exists nowhere in `src/` today; it is an open item ("Asked of others").

## Plan of Work

### M1 — The hub counts what waits, and a notice names its thread

**What exists at its end.** The hub takes a status that says what waits and a notice that names an alias, sums a member's count across their Macs into every push, tells a machine that it reads them, and Fleet Web's worker draws the alias and sets the badge. Acceptance 1 to 3. It is the first pull request (MS1).

**What it touches.** `apps/org-protocol/src/store-sync.ts` (`StoreStatus`, `isStoreStatus`), `store.ts` (`StoreNotice`, `isStoreNotice`, `STORE_WAITS_MAX`), `store-member.ts` (`StorePush`, `isStorePush`), `relay.ts` (`RL1_CAPABILITIES`), `vectors/store.ts` and the suites beside them. `apps/desk-hub/src/objects/store-copy.ts`, `store.ts`, `store-notices.ts`, `store-gate.ts`, `store-push.ts`, `relay.ts` and their suites. `apps/fleet-web/src/sw/notice.ts`, `handlers.ts`, `service-worker.ts` and their suites.

**Interfaces.** Exposes the shapes under "The protocol's additions" and "The hub's parts". Consumes nothing of this document.

**Decisions that are this milestone's.**

- **Every new member is optional, and a reader of before is sent nothing new.** A list, a record and a push of before this child pass every guard as they did. The hub adds `alias` to a push only where the notice has one. It adds `waiting` where the count is known (MS14).
- **A member's count is asked of each machine when a push is planned.** In `StoreGate.storeChanged`, after the plan and before the pushes are made ready, the gate reads the owners of each machine it has served (`store_machines`) that has not left, under the head it judged, and calls that machine's `Store.waiting` once with every member the plan sends to. The final look that already guards a delivery (the head's version and the certificates' unchanged) guards the count too. *Why asked, and not a tally kept in the Registry:* a kept tally is a second copy that each list would have to keep true, and a push is rare; the cost is one call a machine a push. A machine that left, or whose `Store` throws or lacks the method, makes the count unknown.
- **One payload a member.** A planned push goes to several members' subscriptions; each is made ready with its own member's `waiting`.
- **The capability is the `Store`'s word.** The relay lists `store-waits` in a welcome where it lists `store` and that machine's `Store` object answers `reads()` with `waits` among it, as it lists `store` on the Registry's `keepsStore`: one deploy brings the hub's parts up at different moments, and a `Store` on the code before lacks the method, which is no.
- **The ledger hands the alias on.** `StoreNotices.shown` keeps nothing new: the alias goes out with the notice it announces, in the report (`StoreReport.notices[].alias`), and is not written to the ledger.
- **The worker.** `parseStorePush` takes each shape with its keys of before and, beside them, `waiting` on either and `alias` on a notice, and nothing else. `describeStorePush` puts a notice's `alias` before the Mac's name. `onPush` sets the badge only for a push drawn with its content. H0's fixture of a message's push gains an `alias` and a `waiting`.
- **Pitfalls seen in the code.** `isStorePush` and the worker's `parseStorePush` are two guards of one shape, and the worker's bundle may import the protocol's types alone (`sw-bundle.config.ts`). `StorePushes.plan` runs inside the step that judged the head and must stay synchronous: the count is added after it. A push for a private count is planned from `report.privates`. `lists.status` is kept as JSON text, so the count reads it as `StoreCopy.index` does. A statement takes at most 100 bound values.

**Edges.** After it lands, the deploys are the owner's (MS1); the dispatching session puts them on the owner's board.

**What it does not touch.** `src/`. Any route a member calls: the index does not gain the count. The older road's push and its `waiting`. In `apps/fleet-web/`, anything outside `src/sw/`.

**What it proves.** Acceptance 1 to 3. Beyond them: a list whose status says `waits` and whose kind is off is refused as any list that says off and names something is; a count is unknown where a machine's `Store` call fails, and the push still goes; a member removed from the head between the plan and the delivery is sent nothing; the count of a machine that left the org is not asked for and adds nothing; a `task` list's `waits` for a member who owns the machine is counted, and the same entry on a `question` list is counted for a member who does not; a private count's push carries the member's `waiting`; the worker's badge call that rejects does not stop the notification.

### M2 — What a message's notice is, its record, and the journal

**What exists at its end.** The pure parts and the journal, each proved by itself: a text's notice, a message's record, and a durable journal of messages by stream with each stream's kept audience. Acceptance 4.

**What it touches.** New: `src/shared/message-store/notice.ts`, `records.ts` and their suites; `src/endpoint/message/journal.ts` and its suite. Edited: `src/endpoint/state/store.ts` and `state/unenroll.ts` (the journal's directory, kept and moved aside as the store's other files are).

**Interfaces.** Exposes `messageNotice`, `MessageBody`, `messageRecord`, `MESSAGE_KIND`, `MESSAGE_PROJECTION` and `MessageJournal` (Interfaces). Consumes M1's `StoreNotice` with `alias`.

**Decisions that are this milestone's.**

- **`messageNotice` is MS6's first two points and nothing else.** It is in `src/shared/` so that Fleet Web can mark the same words. It is given a text and answers a line or null; whether a message is news, and its alias, are the journal's.
- **The journal is files in a private subdirectory of the endpoint's state directory**, written as `InboundIndex` writes its lines (`src/endpoint/rl10/inbound-index.ts`): a message is appended and synced before the generation moves, so a stamp never names what a restart would lose. A stream's mark and kept audience are in one small file written whole. It names the enrollment it was made under and is moved aside with the store's other files at an unenrollment; sminos's next resend then fills it again.
- **A message is kept once by its project, writer and number.** The same event again changes nothing. Another event at a held number replaces the held one and is said once in the log, as the hub does with a record sent at a held number; the notice decided for the first stands.
- **Bounds.** Thirty days from a message's time; a message whose time is older when it arrives is not kept. At most `MESSAGE_KEPT_MAX` (2,000) a project, the oldest dropped, which is the bound the channel's journal already holds a project to. A text is kept whole; the engine sends a record over the store's bound as a stub.
- **`stub`** answers the notice's line where the record has one, else the text's first line that is not blank, cut as a line is, else `Message`; its state is `message`.
- **Pitfalls seen in the code.** `mdast-util-from-markdown` is ESM-only; its one user today is the renderer, so the first step of this milestone is to see the daemon's bundle take it, in a hosted `static` run of a commit that imports it from `src/shared/message-store/notice.ts`, and to report to the controller before going on if it does not. A `host` message's event is untyped at the link (`SessionLaneMessage.body`). `Intl.Segmenter` answers segments with their index in the string, which is what MS6's line is found by.

**What it does not touch.** `src/endpoint/rl10/link.ts`, the kind, `apps/`.

**What it proves.** Acceptance 4. Beyond it: a notice's line for a heading, a block quote and a nested list item; a bold-italic node whose block has no sentence end; a text of only white space inside the marks is no notice; a journal read back after its process ended holds what it held, with the same generation; a message appended and not synced is not counted by the generation; a message replaced at its number keeps its first notice; a stream marked ended keeps its audience when its session's record is gone; a stream held at a link's end and not restated is unknown; a notice taken away (MS6's last point) moves the generation and stays away after a restart; the thirty-day drop and the 2,000 bound each move the generation only where they drop something; a file that does not hold its shape is moved aside and the journal starts empty.

### M3 — The message kind syncs

**What exists at its end.** With the switch on, an endpoint journals each `host` message as it arrives and keeps the hub's copy of this machine's messages current, with their notices and the private counts, and the older frame says its cause while the kind syncs. Acceptance 5 to 9, 15 and 16, on H2's double.

**What it touches.** New: `src/endpoint/message/kind.ts`, `src/mawsd/message-seam.ts`, with suites under `test/endpoint/` and `src/mawsd/`. Edited: `src/endpoint/rl10/link.ts` (`#host` hands a message to the journal; `Rl10Context.messages`), `src/endpoint/endpoint.ts` (`EndpointOptions.message`; the kind joins the others; the notifier's `storeSyncs`), `src/endpoint/index.ts`, `src/endpoint/notify.ts` (MS9), `src/mawsd/endpoint-seam.ts` (`EndpointExtras.message`), `src/mawsd/daemon.ts` (MS2's switch).

**Interfaces.** Consumes M2's journal, record and notice; H2's `StoreKind`, `KindRead` and `StoreEngine.syncs`; `rl10.members` (`recordOf`, `sessions`, `linked`, `onSeen`); the endpoint's guarded owners read, as `QuestionKind` is given it; `resolveOwners`; the hub's capabilities on the present connection (`HubLink.capabilities`). Exposes the kind, and `MessageOptions`. Until M4 the kind's `admit` refuses every press `malformed` and its `status.set` is null; the milestones land together, behind a switch that is off.

**Decisions that are this milestone's.**

- **The journal is fed where the channel's is.** `#host` hands the journal every sub-less `host` message whose event's kind is `message`, with whether it is news (MS6), before the durable mark is read for the older road's `wrote`, and whether or not that `wrote` can go. A journal that cannot write says so once and takes nothing: the stamp does not move, and sminos's next resend brings the message again.
- **The audience is the kind's, the journal only keeps it.** The kind hears `onSeen`: at `gone`, read with `linked()` true, it marks the session's streams ended; at `done` it marks unknown every stream that was held and whose session the endpoint does not hold; at each read it writes the kept audience of each held session's streams where it differs, and takes away the notices of a stream it sees private (MS6).
- **A kind that is off** (MS2's `0`) answers a constant stamp and a read of no streams whose status says off, journals nothing, and hears nothing.
- **The seam** is `question-seam.ts`'s shape. In this milestone it gives the endpoint only the switch; M4 adds the door.
- **Pitfalls seen in the code.** `Notifier`'s `wrote` frames are built in one place (`#flush`); at a welcome the held ones go before this link's list of the kind is answered, so they carry no cause (Limits). `rl10.members`' `record` for lane B can write the handed-off mark; a read here writes nothing, so `recordOf`. The engine calls a kind's `read` even after a null stamp (`sync.ts`, `#pass`), so the kind answers null itself. `eslint.config.js` lets only named suites under `src/mawsd/` reach inside the endpoint module. A suite that waits on real timers belongs in `TIMING_NODE_TESTS` (`vitest.config.ts`).

**What it does not touch.** The channel's journal and its feed (`#journal`), `Notifier`'s counts, `press-check.ts`, any file under `src/endpoint/store/`.

**What it proves.** Acceptance 5 to 9, 15 and 16 on the double, with `test/endpoint/store-rig.ts`. Beyond them: a second engine over the same state directory and an unchanged journal sends its list on the new link with no read; while sminos restates, no stamp is answered; a session that turns private between the stamp and the read's step makes the read null; on a hub whose welcome does not list `store-waits` the stamp is null and no `wrote` carries a cause; a message that arrives before its session's `member` frame is journaled, is unknown at that read, and is sent with its notice once the frame arrives; a message at or below the older road's mark is journaled with no notice; a stream whose session changed is the newer session's; two sessions of one owner set, one private with three messages, count three; a stream past `STORE_LIST_MAX_STREAMS` is not named and the list is still sent; a body that changed shape under a raised `MESSAGE_PROJECTION` is sent again by a daemon that had synced before.

### M4 — A reply is a press

**What exists at its end.** A press of kind `message` is admitted by the kind, judged by the store's check on the new converse target, and handed to `sminos words act` once; the door's verdict goes back under the press. Acceptance 11 and 12, on H2's double.

**What it touches.** New: `src/endpoint/converse-standing.ts`; `src/shared/message-store/reply.ts`; `src/shared/message-store/words/` (the pinned set and its `PROVENANCE.md`); `src/endpoint/message/press.ts`; `src/services/words/service.ts`; their suites. Edited: `src/endpoint/store/kind.ts` (`PressTarget`), `src/endpoint/press-check.ts` (the target's branch; `PressCheckContext.converse`), `src/endpoint/channel-standing.ts` (`ThreadSource.after`), `src/endpoint/fleet/reader.ts` (which fills it), `src/endpoint/endpoint.ts`, `src/endpoint/message/kind.ts`, `src/services/spine-root.ts`, `src/mawsd/message-seam.ts`, `test/support/fake-sminos-cli.mjs` (Test support), `test/endpoint/store-one-door.test.ts` (its allow-list, where the kind hands `door` on).

**Interfaces.** Consumes M3's kind; H2's `DoorContext`, `DoorAnswer` and `KindAdmit`; `judgedOnce`; `sessionRank` and `rankAtLeast`; Fleet View's `ThreadSource`. Exposes the `converse` target and its judgment in `judgePress`, `proofOf` and `pressOfProof`, which M5 consumes.

**Decisions that are this milestone's.**

- **`press-check.ts` gains a third standing branch of the two that exist, in their form:** a preparation, a `judge` that calls `unmoved()` first, `judgedOnce` with the standing's own `Unavailable` error, and a `now` for `holds`. Its words join that file's list: the detail `session`, the wait `session-unavailable`. A target that names no session is `malformed`, `no-session`, as the others are.
- **The words set is pinned as FV2 pinned the channel door's** (`src/shared/fleet/channel-act/`): the directory copied whole from doperpowers at the commit this document names, beside a provenance note with the sminos version and the set's digest, and held by a test that recomputes the digest. The line's and the verdict's guards are written against its schemas.
- **The door's client is a service of the spine's**, in the manner of `ChannelsService.act` and `doorSet` (`src/services/channels/service.ts`): it finds and runs the command as the sheet's put does, with no shell and the parent session's variables removed, bounded in time, and returns the run uninterpreted. Whether the two services share one runner is the executor's.
- **`ThreadSource.after(session)`** answers from the same listing `of` answers from, under the same mark.
- **Pitfalls seen in the code.** The door refuses a caller that keeps a session's variable (exit 3). Its `press.at` must be the set's time form, with milliseconds and `Z`, which the hub's `recorded` is. `judgePress` freezes the press it proved: the kind builds the door's line as a new object. A press check context whose `org()` answers a new head object at each call makes every press wait `moved` for ever (FV2's trap for a rig). The road logs a kind's wait under its own word, never the kind's.

**What it does not touch.** The road and the record of answers (`road.ts`, `answered.ts`); the sheet's and the channel's standing rules; sminos.

**What it proves.** Acceptance 11 and 12 on the double, with `test/endpoint/store-press-rig.ts`. Beyond them: a press whose line names a field beyond the five, a `text` of 20,001 characters or with a lone surrogate, a `v` of `1.0`, a `bound`, a file, two lines, or a `record` that is no store id is `malformed`; a session's record that turns private changes nothing of the standing, which reads rank; a share at `converse` holds and one at `view` does not; an `org-converse` session holds for any member; a head adopted between the preparation and the step is judged again once and then waits; a link to sminos that ended waits; a listing whose mark moved is prepared again once; with no Fleet reader given, an earlier session is `not-theirs`; a door run that exits 0 with two lines, or with a verdict under another key, is a wait logged once; exit 2 is `malformed` with the detail `door`; exits 3, 75 and 1, a timeout and a run that did not start are waits; the door is not run where the installed sminos's token is no longer the one that admitted the press; the line handed to the door is the signed line with `press` added and nothing else changed; the proof handed to the door decodes to the press that was judged.

### M5 — Held words: the endpoint answers `press?`

**What exists at its end.** RL10's welcome lists `press` where the kind is on, and each `press?` is answered `words`, `peer` or `refuse` from the proof and the org's state as they are at that moment, or not at all. Acceptance 13.

**What it touches.** New: `src/endpoint/rl10/press.ts` and its suite. Edited: `src/endpoint/rl10/link.ts` (`welcomeCapabilities`; the `press?` case; `Rl10Context.press`), `src/endpoint/rl10/reach.ts` (the rule as one function), `src/endpoint/endpoint.ts`, `test/endpoint/rl10/conversation.json` (the link's fixture gains the two frames), and a suite beside `src/shared/engine/arrival.ts`.

**Interfaces.** Consumes M4's `judgePress` with the converse target, `pressOfProof`, the pinned set's `schema/ask.schema.json`. Exposes nothing later milestones build on.

**Decisions that are this milestone's.**

- **`decidePress` is MS13, whole.** It is given the frame and the press check's context, and answers a word or null.
- **The frame is held to the set's schema.** A `press?` out of shape is logged once and not answered.
- **One ask at a time is judged for a session**, in the link's own turn order, as `words?` is; an answer is sent only on the connection that asked, while it is still the live one.
- **MAWS reads a `peer` reply as a peer's.** sminos frames a reply delivered on `peer` as `from press`. `peerMessage` (`src/shared/engine/arrival.ts`) takes only `from human` as the owner's own, so nothing changes there; a test pins that a `from press` frame is read as a peer's message and never as the owner's.
- **Pitfalls seen in the code.** The link ignores a frame it does not know and says so once (`#frame`'s default), which is what an endpoint with the switch off does with a `press?` and what acceptance 16 reads. `welcomeCapabilities` is exported and tested as a list. sminos reads `press` from the welcome of the link it holds, so the capability is decided before the welcome is sent.

**What it does not touch.** `words.ts` and its `words?`, which no reply is asked through. The store: no call, no answer, no fate.

**What it proves.** Acceptance 13, with the link's rig. Beyond it: the three answers of the set's `examples/asks.json` are frames this endpoint sends; a `press?` for a session the endpoint holds no member of is not answered; a press signed thirty-one days ago is `refuse`; a certificate whose passkey's site is no longer one of the hub's is `refuse`; a judgment that held and whose head moved before the send is not answered; an answer is never sent to a connection that replaced the asking one; the same ask sent twice is judged twice.

### M6 — The board's and the sheet's kinds say what waits

**What exists at its end.** On a link whose hub lists `store-waits`, the `task` and `question` kinds' lists say how many of their things wait on each owner set. Acceptance 14.

**What it touches.** `src/endpoint/store/kind.ts` (`KindStatus.waits`), `src/endpoint/store/list.ts` (`prepare` carries it), `src/endpoint/tasks/kind.ts`, `src/shared/task-store/records.ts`, `src/endpoint/question/kind.ts`, `src/shared/sheet/store.ts`, `src/endpoint/endpoint.ts` (each kind is given whether the hub reads `waits`), and their suites.

**Interfaces.** Consumes M1's `StoreStatus.waits`, `STORE_WAITS_MAX` and `RL1_CAPABILITIES.storeWaits`. Exposes nothing.

**Decisions that are this milestone's.**

- **Whether the hub reads `waits` is in each kind's stamp**, so a hub that begins or stops listing the capability brings a fresh read and a new list. A kind is given it as a function it asks with no await.
- **The numbers are MS14's first point.** A task's deferral stands or not as the board's reader said at that read (`StoreTask`, which gains what it needs to say so). A sheet's waiting questions are `waitingIds`, the same the private count is made of.
- **Past the bound, nothing is said.** A kind whose owner sets pass `STORE_WAITS_MAX` leaves `waits` out, and the count is then unknown at the hub, which is never low.
- **An unreadable sheet adds nothing**, as it adds nothing to a private count (Limits).

**What it does not touch.** Any record's envelope or body: `TASK_PROJECTION` and `QUESTION_PROJECTION` do not move. The press path of either kind.

**What it proves.** Acceptance 14. Beyond it: a task deferred to a day that has come is counted at the read that sees it; a task revised from blocking is no longer counted; two sheets of one owner set, one private, add into one entry; a kind that is off says no `waits`; a list of before, with no `waits`, is unchanged byte for byte on a link without the capability.

### M7 — The acceptance on the hub's local runtime

**What exists at its end.** `test/endpoint/message-store.local.test.ts`, which runs the Acceptance section's clauses 5 to 13, 15 and 16 as written; the limits written where they are kept; and this document's last sections current. H5 is whole.

**What it touches.** New: the suite, and its scene `test/endpoint/message-machine.ts`. Edited: `vitest.config.ts` (`TIMING_NODE_TESTS`), `docs/tech-debt-tracker.md` (one row for each entry of Limits), this document.

**Interfaces.** Consumes everything above, and from H1, FV2 and H4 as landed: the store in desk-hub's Worker on the local runtime (`test/endpoint/miniflare-hub.ts`, with `store`), the scripted member, and the scene of a built daemon behind a capturing proxy (`test/endpoint/fleet-machine.ts`, as `test/endpoint/question-machine.ts` uses it). Read H1's execution document, "What H2, the kinds and Fleet Web hold to", and H4's "As built (M5)" before writing the suite.

**Decisions that are this milestone's.**

- **It starts on a branch that holds master with M1**, so the local runtime's hub lists `store-waits`.
- **The machine is the built `mawsd`** with `MAWS_MESSAGE_STORE=1`, its sminos the scripted one, whose side of RL10 sends the `host` messages, the `member` frames of a lane A and a lane B session, and the `press?` asks the suite holds.
- **"Off" is the daemon stopped,** and "killed" is its process ended between the scripted door's answer and the hub's confirmation, which the scripted door's barrier makes exact.
- **Each clause that says a thing is absent** searches for literal strings and first shows the same search finding them in a control, as H4's M5 learned to.
- **The count is seen whole here once:** with the `task` and `question` kinds also on at the machine, a bold-italic message's push carries the `waiting` their two lists say. It is not a clause; M1's and M6's suites hold the parts.
- **Seen on the double alone**, and said so in the suite: the frames on the link (clause 7's before and after, clause 13's frames), since the scene's proxy pipes a link's upgrade without reading it; and a press for a thread's earlier session through Fleet View's listing, which needs that reader's source in the scene.

**What it does not touch.** `src/`, but for a defect the acceptance finds.

**What it proves.** Acceptance 5 to 13, 15 and 16, clause by clause, and with it the whole `unit` gate, in whose log clauses 1 to 4 and 14 are seen again in their milestones' suites.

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

**Landing.** Each pull request's head holds current master; `static,unit,probes` is green on that exact tree, with every touched e2e group; the session that lands MAWS's pull requests is then sent the head's sha and the run, and lands it. The second pull request names `MAWS_MESSAGE_STORE` and says it is off. Nothing here merges. After the first part lands, the deploys are the owner's (MS1).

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

`StoreCopy`'s count for one caller: null where a held list of a kind in `WAITING_KINDS` is on and says no `waits`; else the sum, over those lists that are on, of the entries whose `owners` name the caller's member, a kind for which `ownersOnly` is true only where `caller.owns`. A machine with no list of those kinds counts 0. `StoreReport.notices[]` gains `alias?: string`.

### The record and the notice (`src/shared/message-store/`, M2)

```ts
// records.ts
export const MESSAGE_KIND = 'message';                 // STORE_KINDS.message
/** The revision of what a record holds. In the stamp, so a change of the body's shape reaches a machine that synced before it. */
export const MESSAGE_PROJECTION = 1;
export const MESSAGE_KEPT_MS = 30 * 86_400_000;
export const MESSAGE_KEPT_MAX = 2_000;                 // a project
export const MESSAGE_NOTICE_ID = 'bold-italic';

/** A `message` record's body. `from`: the alias that sent it; `src`: the event's own, a tool call's id or a span's. */
export type MessageBody = { v: 1; project: string; session: string; from: string; text: string; at: string; src: string | null };

/** One message as the journal keeps it. `notice`: MS6's, decided once; null: none. */
export type JournaledMessage = {
  project: string; writer: string; seq: number; session: string;
  from: string; text: string; at: string; src: string | null;
  notice: { line: string; alias?: string } | null;
};
export function messageId(at: { project: string; writer: string; seq: number }): string;          // `<project>/<writer>/<seq>`
export function messageRecord(message: JournaledMessage, whose: StoreWhose): StoreRecord;          // MS4; passes isStoreRecord
export function messageStub(record: StoreRecord): { title: string; state: string };

// notice.ts
/** MS6: the line of the sentence that holds the text's first bold italics; null where it holds none. */
export function messageNotice(text: string): { line: string } | null;
```

`MessageBody` has a zod schema beside it, closed, which the kind holds its output to and Fleet Web reads with.

### The journal (`src/endpoint/message/journal.ts`, M2)

```ts
/** A stream's audience as the journal keeps it. `owners`: as the session's record named them, unresolved. */
export type KeptAudience = { owners: string[]; access: string };
export type StreamSight = 'held' | 'ended' | 'unknown';
export type JournaledStream = { project: string; writer: string; session: string; sight: StreamSight; audience: KeptAudience | null; messages: readonly JournaledMessage[] };

export class MessageJournal {
  /** A number that rises at every change of what the journal holds, durable before it is answered. */
  generation(): number;
  /** Takes one `host` message. `news`: MS6's test, the caller's. False where it was held already, was not kept, or could not be written. */
  take(message: Omit<JournaledMessage, 'notice'>, news: boolean, now: number): boolean;
  /** Every stream, each with its messages in rising number, as they are now. */
  streams(): readonly JournaledStream[];
  /** Drops what is past its thirty days at `now`. */
  prune(now: number): void;
  setAudience(session: string, audience: KeptAudience): void;     // every stream of the session, where it differs; sight `held`
  mark(session: string, sight: 'ended' | 'unknown'): void;
  /** MS6: takes the notice from every message of the session's streams, for good. */
  dropNotices(session: string): void;
  onChange(listener: () => void): () => void;
}
```

### The kind (`src/endpoint/message/`, M3 and M4)

```ts
// src/endpoint/endpoint.ts
/** The `message` kind as `mawsd` gives it: whether it is on (MS2), and from M4 its door. */
export type MessageOptions = { on: boolean; door: WordsDoor };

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

**`door`**: one `act` of the signed line with `press: { at: ctx.recorded, proof: proofOf(press) }`, at the admitted token, with `ctx.holds` as `stands`.

| the door's run | `DoorAnswer` |
|---|---|
| exit 0, and standard output is one line that is a verdict of the set under the line's key | receipt: that verdict, as printed; no `verdicts` |
| exit 0 with anything else on standard output | wait, logged once a press |
| exit 2 | refusal `malformed`, detail `door` |
| exit 3, exit 75, exit 1, any other exit, a timeout, a run that did not start | wait |

The status: `on` by MS2; `set` by MS8; `private` by MS7.

### The converse standing (`src/endpoint/converse-standing.ts`, `src/endpoint/store/kind.ts`, M4)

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
  /** Fleet View's listing, where its reader is given (MS11's second point). */
  threads?: Pick<ThreadSource, 'ask' | 'mark' | 'after'>;
};
export type ConverseVerdict = { is: 'holds' } | { is: 'lost' } | { is: 'moved' } | { is: 'unavailable' };
export type ConverseStanding = (session: string) => ConverseVerdict;
export class ConverseUnavailable extends Error {}
/** Reads the owners; asks for a listing only where the endpoint holds no record of `session`. Throws ConverseUnavailable. */
export function prepareConverseStanding(member: string, session: string, ctx: ConverseStandingContext): Promise<ConverseStanding>;

// channel-standing.ts, ThreadSource
/** The session this machine's listing holds now for the thread `session` was once of: the one local row, not ended,
 *  whose `former` names it. Null: none, or more than one. */
after(session: string): { session: string } | null;

// press-check.ts, PressCheckContext
converse?: ConverseStandingContext;        // none: a `converse` press waits `session-unavailable`
```

### `press?` (`src/endpoint/rl10/`, M5)

```ts
// press.ts
/** MS13: the word for one `press?`, or null for no answer. */
export function decidePress(frame: Record<string, unknown>, check: PressCheckContext, reach: ReachRule): Promise<'words' | 'peer' | 'refuse' | null>;

// reach.ts
/** D1 and D2 for senders already known: `deliver`, or why not. `decideReach` calls it with an event's senders. */
export function reachOf(senders: readonly string[], record: SessionRecord, recipientOwners: readonly string[], machineOwners: readonly string[]): ReachVerdict;

// link.ts
export const PRESS_CAPABILITY = 'press';
/** Rl10Context: where given, the welcome lists `press` and a `press?` is answered by it. */
press?: (frame: Record<string, unknown>) => Promise<'words' | 'peer' | 'refuse' | null>;
```

The frames are the pinned set's: `{ t: 'press?', id, project, session, reply: { key, text, at, proof } }` from sminos, `{ t: 'press', id, verdict }` to it.

### The machine's side, and what waits (`src/mawsd/`, `src/services/`, `src/endpoint/store/`)

```ts
// src/mawsd/message-seam.ts
export const MESSAGE_STORE_DEFAULT_ON = false;
export function messageExtras(/* the spine, the environment, the log */): { message?: MessageOptions };

// src/endpoint/notify.ts, NotifyContext
storeSyncs?(kind: 'question' | 'message'): boolean;      // MS9; absent: no cause is ever told

// src/endpoint/rl10/link.ts, Rl10Context (M3)
/** Where given, every sub-less `host` message of kind `message` is handed to it, with MS6's test for news. */
messages?: { take(message: SessionLaneMessage, news: boolean): void };

// src/endpoint/store/kind.ts (M6)
export type KindStatus = { on: boolean; set: number | null; private: StorePrivate[]; waits?: StoreWaits[] };
```

### Test support

- `test/support/fake-sminos-cli.mjs`, the stand-in every suite already names in `MAWS_SMINOS_CLI`, gains, with nothing of today's changed: `words act --set` (what the set's `examples/verdicts.json` has for it), with a knob for a sminos with no door (exit 2); `words act`, which keeps each run's arguments, environment and standard input, answers a kept verdict to a key it has seen, takes its verdict for a new key from its settings file (`running`, `waking`, `held` with a `hold`, a refusal with its words), and has a barrier between its answer's keeping and its print, and knobs for exits 75 and 1.
- `test/endpoint/store-hub.ts`, `store-rig.ts`, `store-press-rig.ts`: H2's double of the hub and its two rigs, which M3 and M4 drive with the message kind. The double's welcome lists `store-waits` unless a suite says otherwise.
- The scene for M7 (`test/endpoint/message-machine.ts`): FV2's machine with the message's switch and sminos's side of RL10 as M7's decisions give it.
- From H1 as landed: `apps/desk-hub/test/support/store-machine.ts` for M1, the scripted member with both ways in, and the local runtime's store.

## Limits

Each is a staleness, a miss or a refusal the owner can see, accepted here with its reason; M7 writes each into `docs/tech-debt-tracker.md` with what would close it.

- **Nothing tells the page what became of a reply after the door's verdict** (MS15). A wake that failed or was capped reads "waking" until Fleet Web ages the line by itself. *Closes with:* a reader of a reply's settlement in sminos, and a `verdict` in this kind.
- **A browser whose worker has not updated draws the plain prompt for a push that carries the count** (MS1), from the hub's deploy until that browser's next update check. It still opens Fleet.
- **The icon can read low until the next push or open, in two cases the ruling's words do not cover.** A deferred task's return raises no push (the composite's section 9), so nothing sets the badge when it comes back. And a Mac on a build of before M6 says no number, so every push to a member who can read it carries none. *Closes with:* the page setting the badge when it is open, which is Fleet View's; and every Mac on M6.
- **The count is of the hub's copy.** A question answered or a task marked done by a press that still waits at the hub is counted until its Mac applies it; an unreadable sheet's questions are not counted; a kind whose owner sets pass 64 says nothing.
- **A message is announced by both roads, or by the older one alone, at a reconnect,** to an owner subscribed on both the old phone page and the hosted site: the older frame for a message written while the link was down goes at the welcome, before this link's list is answered, so it carries no cause. H4 accepted the same for a question. For a message the older road then pushes one that holds no bold italics too. *Closes with:* the owner dropping the old page's subscription, or the older road's `wrote` retiring.
- **A message missed while `mawsd` was down is missed on the hub**, where one session sent more than fifty meanwhile (MS3), as it is missed in the channel today.
- **A session that ended while the daemon was away loses its messages on the hub** (MS5). They stay in the journal, unsent, for their thirty days.
- **A bold-italic message of a stream the kind cannot send raises no push by either road** while the kind syncs: a stream past the list's bound, or whose names the store does not take (MS4, MS8, MS9).
- **A fresh enrollment announces what sminos resends.** The older road's mark is moved aside with the rest, so each session's last fifty are news again, to the older road as today and, where they hold bold italics and arrive after the kind's first list, to the store. *Closes with:* a notice only for a message younger than a bound when it is first journaled, should it ever be seen.
- **A sentence is the platform's.** `Intl.Segmenter` ends one at an abbreviation's full stop, so a line can be shorter than the sentence a reader sees.
- **A reply to a thread's earlier session reads `not-theirs` where Fleet View's kinds are not on at that Mac** (MS11).
- **A page reads that replies are not offered only from the status's `set`,** which is the door's set as last read; after sminos is updated the page can hide Reply until a reply is next admitted or the daemon restarts. *Closes with:* the door's set probed at the daemon's start.
- **The gate proves the reply against a scripted door and a scripted `press?`.** A real `sminos words act` taking a line from MAWS, and a real sminos asking `press?`, are first met when the switch is first turned on at a Mac.

## Asked of others

Not this document's to decide; each with what it recommends.

1. **A later verdict under a reply's key** (the dispatching session asked for it; sminos's holder would build it). It needs a read-only reader in sminos that answers, for a reply's key, whether it is still owed or how it was settled and when (the words gate's G15 outcomes), published in the words set's next version so that `--set` says whether a sminos has it. *Recommended:* ask for it as a small child of the words gate; the kind then names the line's key in its receipt's `verdicts` and answers `verdict` from that reader, with no shape of this child's changed. Until then Fleet Web's own ageing of the line stands in.
2. **The MAWS app's write of the read mark** (Fleet View's D5 gives it to H5; MS16). *Recommended:* build it with H8, whose client of the store's member routes it needs; a second, earlier client for one call is what ux-wave's conditions on H8 rule out.
3. **Whether a private session's bold-italic message raises a push that names nothing** (the owner; MS7). *Recommended:* no, as today. A private count's push says only how many, and "3 private messages" on a lock screen tells the owner less than the inbox's own count.
4. **Whether the icon's two low cases are accepted** (the owner, through the dispatching session; Limits). *Recommended:* accept both. The first follows from two of the owner's own rulings and closes when the page is next open; the second ends when every Mac runs M6.
5. **The older road's `wrote` for an owner on both pages** (the composite's writer; Limits). *Recommended:* accept as H4's reconnect limit was.
6. **Fleet Web, beyond the worker** (Fleet View's writer, through the dispatching session): the page sets the badge when it is open and clears it at a sign-out; a subscription lists `message` once the inbox has a place; a reply press is MS10's shape, with `record` the message it was written under; Reply is offered where the status's `set` is null or at least 1; the words for each of the door's verdicts and for `not-theirs` on a reply are the page's, from the frames the owner answered.
7. **`ThreadSource.after` in Fleet View's reader, and `waits` in the board's and the sheet's kinds** (their holders; M4, M6). Each is a small edit in a file this child does not own; the holders are told when the pull request opens.
8. **What the MAWS app calls a peer named `press`** (ux-wave). A reply delivered on `peer` is drawn as a peer's message from `press`. *Recommended:* leave it until one is seen.

## For the composite's writer

Sentences of the composite at the parent pin that this child's work or the owner's rulings make false or incomplete, each with the replacement proposed. None is edited from here.

1. **Section 8, "What a notice stands for … a message newly written", and acceptance 8, "a new message".** The owner's ruling. *Proposed:* "a message whose text holds bold italics, as its Markdown draws them; no other message is a notice, one that opens with ⚠ Critical among them. The machine decides it once, when the message is first seen, and a message of a session seen private keeps no notice."
2. **Section 8, "What it says (F6) … a message's first line … and the machine's name", and F6's row.** The owner's ruling. *Proposed:* "for a message, the sentence that holds the bold italics, with the thread's alias beside the machine's name. A notice may carry an `alias`, which the push hands on."
3. **Section 8 and H1's purpose: the count.** The owner's ruling, built here and not in H1. *Proposed:* add to section 8: "Every push carries, where it can be told, how many things wait on the member it goes to across their machines: open questions and blocking tasks. Each kind's status says how many of its things wait on each owner set (`waits`), and the hub sums them when it plans a push. A count that cannot be told is left out, never sent low." And in H1's status: "the count is H5's first milestone."
4. **Section 3, "Every list carries the kind's status", and Z1.** *Proposed:* add "and, for the board and the sheet, how many of the kind's things wait on each owner set."
5. **Section 1's table, the message kind's reader, "the endpoint's journal of sminos's `host` messages", and the grounding's "The endpoint journals them on the machine (at most 2,000 a project, 30 days)".** The journal that line describes is the spine's channel journal. *Proposed:* "a journal of the endpoint's own, outside the spine, of sminos's `host` messages of kind `message`, kept thirty days."
6. **Section 6, "A session's questions and messages are that session's owners'".** Incomplete for a session that has ended. *Proposed:* add "A message outlives its session on the hub: where the machine heard the session end, its messages stay with the audience the machine last read for it. A session the machine never held, or one that left while the machine's link to sminos was down, is treated as private."
7. **Section 6, the private count.** *Proposed:* add "For messages the number is of the messages kept of private sessions, and it carries no notice, so a private session's message raises no push" (if the owner confirms item 3 of "Asked of others").
8. **Section 5, rule 3, "one who may converse with the session for a reply", and Z6, "A fourth, a session at the rank of one who may converse, is H5's to add".** *Proposed:* "`{ of: 'converse'; session }`, by `src/endpoint/converse-standing.ts`: the member's rank on the session is `converse` or above, by the endpoint's own record of it, either lane. A press for a thread's earlier session is judged on the session the machine's listing shows that thread holds now, so the door is reached and refuses it in words. A standing not held is `not-theirs` with the detail `session`; its wait is `session-unavailable`."
9. **Section 5, "Words that are held", the three words.** *Proposed:* add to `refuse`: "and a member who lost the leave to converse and may not message the session either"; to `peer`: "judged by the rule the endpoint holds a peer's message to". And: "The endpoint lists `press` only while the message kind is on at the machine; switched off, a held reply waits and is not refused. The proof is the press as it was proved, in the protocol's canonical form."
10. **Section 11, "A delivery's outcome under the reply's key is deferred".** It stands. *Proposed:* add "It needs a reader of a reply's settlement that sminos does not have; the Task Board's delivery receipts cover the board's notices alone."
11. **Section 11, "The host store still holds them; reading them from there is H5's to weigh".** *Proposed:* "weighed and not read: the host store's format is in no published set."
12. **Section 11, "and so does the MAWS app when a message is read there".** *Proposed:* "the app's write is built with its client of the store, in H8" (if the composite's writer takes item 2 of "Asked of others").
13. **Section 4, "the machine, the kind and the record", and H0's note on `Press.record`, "Null for an act that names no record (a reply, a channel act)".** *Proposed:* "a reply's `record` is null, or the message it was written under, for the page's use; no machine reads it."
14. **H5's edges and status.** *Proposed:* "It lands in two parts: the hub's (the count, a notice's alias, the capability) first; the machine's behind `MAWS_MESSAGE_STORE`, off at landing. A machine sends the new members only to a hub whose welcome lists `store-waits`."
15. **Section 8, "Two limits are accepted", and section 16.** *Proposed:* name with them: a message at a reconnect, as a question is; a browser on a worker of before the count draws a plain prompt until it updates; and the icon's two low cases (if accepted).
16. **Z1 and Z4.** *Proposed:* Z1 gains a status's `waits` and a notice's `alias`; Z4's `StorePush` gains `alias` and `waiting`; the relay's capabilities gain `store-waits`.

## Outcomes & Retrospective

Pending: written when the child closes.
