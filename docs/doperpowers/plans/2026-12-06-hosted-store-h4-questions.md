# The hosted store, H4 — questions through the store: execution (2026-12-06)

> **Composite:** `docs/doperpowers/specs/2026-12-03-hosted-store-design.md`, child **H4** (Questions through the store). **Parent pin:** `6900e84d7` (master, the merge of #1062, the composite's revision 2). **Ticket:** MAWS #1007. The child's section there ("### H4: Questions through the store") is its spec: its purpose, its acceptance, its edges, the sheet's holder's notes for the build, and "A notice's id, for the build". Its design is the composite's sections 6, 7, 8 and 10, with what sections 3, 4 and 5 say of a kind and of a press, and Z1 to Z6 under Cross-Child Contracts. This document restates none of it.
>
> **Built on, all landed.** The store's contracts (H0, `apps/org-protocol/src/store*.ts`), its hub (H1, master `15b48ff9d`, `apps/desk-hub/src/objects/store*.ts`) and its engine on a machine (H2, master `8f34ca0f3` and #1041: `src/endpoint/store/`, `src/endpoint/press-check.ts`), each with its execution document beside this one, whose Interfaces and "As built" lists are the truth about what exists. The sheet's set at version 4 (the question sheet's C10: doperpowers #735, sminos 1.78.0; pinned here as `test/fixtures/sheet/set/` by #1024), whose `README.md` is the authority on a press's line, the press file, the bound, the door's exits and `sminos sheet version`; and C10's execution document, `docs/doperpowers/plans/2026-12-03-question-sheet-c10-press.md` in the doperpowers repository, whose §W1 to §W6 and §W10 this child consumes and whose rows 1, 3 and 9 of §W10 name what is H4's. The sheet's endpoint as its C6.1, C6.3 and C8 left it (`src/endpoint/sheet-*.ts`, `notify.ts`, `src/services/sheet/`, `src/shared/sheet/`). Fleet View's FV2 (`docs/doperpowers/plans/2026-12-04-fleet-view-fv2-threads-kind.md`), the one kind built on the engine so far, whose form for a kind made inside the endpoint this child follows, and FV1, whose service worker draws the store's push.
>
> **Written against:** MAWS master at `6900e84d7`; doperpowers main at `3e49f3793` (sminos 1.89.0, the sheet's set at version 4). Every fact below about what exists was read there and names its file and symbol.
>
> **Rulings and advice taken.** *The composite's writer* (2026-12-05, in the H4 section): a question's notice id is the question's own id, the guard for a notice's id is widened to admit it, and that lands on the hub before any machine sends one; one envelope names the newest new question; a rewritten question keeps its id and is not pushed again. *The sheet's holder* (the notes in the H4 section and on the ticket; C10's document): the door's capability is read from `sminos sheet version`; the machine reads the press file and `laterVerdicts`, checks which record a snapshot read, counts the press file in a record's stamp, and sends no stale dismissal's entry to a remote client of before; the copy carries the former keepers; a private session's question raises at most one push that names nothing. *The composite's writer, on the ticket* (2026-12-03): the `cause` on the older frame is this child's to send for a question, and only where this kind's list was answered on the present link. *The sheet's holder's review of this document's sheet points* (2026-12-05, at the draft `344f85b35`, against doperpowers `3e49f3793`): the five read the set correctly; its corrections are folded (the door's exit 2 on a record that holds nothing, QS11; the support file M2 edits; the row 9 test; `running` as a signal, QS13), and *the composite's writer* ruled two of them: an exit 2 on a record that holds nothing is answered as a sheet that is gone, and a private count of questions is accepted. Every other decision here is this document's own (QS1 to QS16), each with its reason. What it asks of others is in "Asked of others" and "For the composite's writer".

## Purpose

An agent on a Mac asks the owner a question on its sheet. Today the owner answers at that Mac, in the MAWS app, or from the old phone page through a live link to that Mac, so a Mac that is asleep shows no question and takes no answer. After this child each Mac keeps the hub's copy of its sessions' open sheets current, each reference's body with it. A new question raises one push, which opens the sheet at that question. A Send pressed on the hosted page while the Mac sleeps waits at the hub, is appended as one batch through the sheet's own door, `sminos sheet put`, when the Mac wakes, and what the session's step made of each line comes back under the press. MAWS's own surfaces show a press's line that waits for its session as queued, as they show any queued line.

**How to see it working.** `scripts/ci-gate.sh . --gates static,unit,probes` on the branch's head is green. In its `unit` log, `test/endpoint/question-store.local.test.ts` runs a built `mawsd` enrolled at desk-hub's Worker on the local runtime, with a scripted sminos behind it and the store's scripted member in front: the member reads a sheet a terminal session opened while the spine was released, fetches its reference's body, and is pushed once for the question; with the daemon stopped the member still reads the sheet, presses three answers in one Send, and reads them waiting; the daemon starts, the scripted door is run once with three lines, and the member reads each question queued, then accepted, then gone, with `applied` under each line's key.

**What it must not be.**

- Not a judge of a member or of a bound. Whether the member may press is `press-check.ts`'s alone, on the sheet target H2 built; whether a line's bound still holds is the step's alone, under the record's lock (the composite's section 4, binding). The kind checks a press's shape and names what it is aimed at.
- Not a second reader of a record. Every record is read through the sheet service (`src/services/sheet/`); the stamp and the watch read none.
- Not a way for anything of a private session to reach the hub: no id, no text, no hash, and no answer to a press aimed at one (QS4, QS8, QS16).
- Not a change to anything in use. With its switch off, which is the default at landing, no kind is built and every frame and call is today's (QS2); the sheet's endpoint suites pass with no edit (acceptance 16).
- Not a cost on a quiet machine: with nothing moved, a restart, a reconnect and a slow pass load no spine and run no command (QS9).

## Progress

- [x] (2026-12-05) This document written against MAWS `6900e84d7` and doperpowers `3e49f3793`.
- [x] (2026-12-05) The sheet's holder read the draft's sheet points (the door's exits and uploads, the reader of version 4, the stamp, the notice, `sheet version --session`) and found them true to the set; three corrections and the composite's writer's two rulings on them are folded.
- [x] (2026-12-05) The document's buildability review (`doperpowers:adversarial-reviewer`), first round: thirteen findings. Ten changed the document, each in the section it bears on (a press waits on sminos's present word and is refused for a session turned private, QS16; a not-delivered outcome's successor is cut from the items, QS5; a read lists the root itself, QS9; a private notice's id is keyed, QS8; the notice is carried while anything waits, QS7; the probe's evidence is bound to the keeper judged, QS13; an unreadable record is no evidence that a line is gone; the named upload is verified and written whole; acceptance 1's ids; the status's `set` is read at each read, and a set below 4 is unknown, QS12; a line that is never empty, QS7). Two are limits, each with its reason (a second push for a private question whose queued answer is taken back or whose session turns private). One goes to the composite's writer (both roads at a reconnect; Asked of others). One was half taken: a read is not fenced to the membership it began under, and QS4 says why.
- [ ] The re-review of what the first round changed.
- [ ] M1 — the hub takes a question's id as a notice.
- [ ] The first part's pull request (M1), landed; the hub deployed to staging and to production from a master that holds it (the owner's act).
- [ ] M2 — MAWS reads a press's lines.
- [ ] M3 — the question kind syncs.
- [ ] M4 — a Send is a press.
- [ ] M5 — the acceptance on the hub's local runtime.
- [ ] The branch review (doperpowers:review-code, high).
- [ ] The second part's pull request (M2 to M5), behind `MAWS_QUESTION_STORE`, off.

## Acceptance

The composite's H4 acceptance and its parent lines 1 to 4 and 7 to 9 for a question, cut into clauses. Clause 1 is seen in M1's suites and clause 2 in M2's. Clauses 3 to 16 are seen at the last milestone in `test/endpoint/question-store.local.test.ts`, with a built `mawsd`, desk-hub's Worker on the local runtime keeping a store (`test/endpoint/miniflare-hub.ts`), the store's scripted member (`apps/desk-hub/test/support/store-member.ts`) and a scripted sminos (Test support); M3 and M4 show them first on H2's double of the hub. A sentence that needs a seam only the double has (a call's answer held, a held press's file lost) says so, and is seen there alone. "The member reads" means through the store's member routes (Z4). "The bytes uploaded" means every request body the machine sent under `/machine/store/`, captured at the scene's proxy. "The door" is the scripted `sminos sheet put`, which keeps what it was run with.

1. **The hub takes a question's id as a notice (M1).** `isStoreNotice` and `isStorePush` take the id `q7` and `q999999999`, and refuse `q0`, `q07`, `Q7` and `q`; every key is taken as before, `q1234567890` among them, which is a key by its length and no question id. A scripted machine sends two `question` records, each with the notice id `q1`: each is pushed once. One of them sent again under another digest with the same id is pushed no more; sent with the id `q2`, once more. The push names the record's id as `record`, the id as `notice` and the envelope's session as `session`. Fleet Web's worker opens `/machines/<ref>/s/<record>?q=q1` for it, and the same address with no `q` for a notice that is no question id, `q1234567890` among them.
2. **MAWS reads a press's lines (M2).** For every case and side of the pinned set, the reader's model equals the set's `show.<side>.json`, the ten cases new in version 4 among them: a press's line that waits reads queued on its question, a press's outcome carries its `press`, and a dismissal's `stale` is in `sent`. A record's stamp moves when its `press.jsonl` grows and nothing else of it does. `sheet.lookup` hands no entry of a stale dismissal's shape.
3. **A question on a quiet machine reaches the hub.** With the spine released and no engine host running, a terminal session's record gains a question that has a text reference. Within the suite's bound the member reads one `question` record: its id the record's storage session, its `whose` the keeper's session with that session's owners, its body the sheet's items with the question among them and a digest under the question's id that equals `questionDigest` of it. The member fetches the reference's body and reads the captured bytes. One push was sent: `record` the storage session, `notice` the question's id, `session` the keeper, `line` the question's header. The daemon's log shows the spine loaded for it as an event (`[spine] loading (event)`), and no engine host ran. (That the load is one is seen on the double, in M3, where the spine's stand-in counts its loads.)
4. **One push for one ask.** A second question raises one more push, under its id. Two questions asked in one step raise one, naming the one asked last. A question rewritten raises none. The newest question answered at the Mac while an older one still waits raises none. On a sheet with nothing waiting at the hub, two questions asked and the newer answered at the Mac before the kind next reads raise one, whose line is the older one's header. A daemon started again, a reconnect, and a list sent again raise none. A sheet that was waiting when the kind first synced raised none.
5. **The older frame says its cause only while the kind syncs.** A `notify` told for a sheet's new question carries `cause: 'question'` once a list of the kind sent on the present link was answered; before that answer, after the link ends, with the switch at `0` or unset, and in a frame in which the requests' part of the count also rose, it carries none. (Before the answer and after the link's end are seen on the double, in M3, where a list's answer can be held; the built daemon shows the cause on a synced link and none with the switch unset.)
6. **Nothing of a private session leaves.** A session whose record says `private` asks a question with a reference: the bytes uploaded hold neither the record's storage session, the keeper's id, the question's text, its header nor the reference's hash; the kind's status counts one waiting question for that session's owners, under a notice id that is not the SHA-256 of anything the hub was ever sent (the suite computes the unkeyed digest of the storage session and the question's id, and finds it nowhere); one push is sent, a private count that names the machine and the kind alone. A session that turns private after its sheet was sent: at the next sync the member's index no longer names the record, and its reference's body is no longer served. A sheet whose keeper the endpoint holds no record of is neither sent nor counted. Each "holds neither" is searched for as literal strings, and the same search finds them in a control taken from the same sheet under a session that is not private.
7. **An answered question leaves, and a calm sheet leaves.** A question answered and delivered at the Mac is in no item of the record at the next sync. When the sheet holds no open or hidden question, no queued line and no pending outcome, the member's index names the record no more.
8. **A sleeping Mac's copy stands.** With the daemon stopped the member reads the same record and the hub's time of the machine's last sync.
9. **A Send is one press, applied once.** With the daemon stopped, the member presses one Send of three answers to three questions of one sheet, and reads the press waiting. The daemon starts. The door was run once, with three lines on its standard input, `--keeper` and `--keeper-gen` the record's own, each line carrying `by: 'desk'` (the press was signed under a certificate), `press.at` the time the hub recorded the press, and the `bound` the member signed. The press's receipt is `{ sheet: 'appended', lines: 3 }`. The member reads each question queued. The scripted step applies the three: the member reads `applied` under each line's key, each answer pending (accepted), and then, once the step marks them delivered, none of the three in the record. With the daemon killed after the door appended and before the hub confirmed the receipt, the press handed again is answered the same, the door was not run again, and the press file holds three lines.
10. **A late act loses, and says how.** An answer bound to a question the agent rewrote while the press waited: the door appends it, the step's verdict `stale` comes back under the line's key, and the question stays open on the copy at its new wording. A dismissal bound to the same: `stale`, read from the record's `laterVerdicts`. An answer to a question answered at the Mac meanwhile: `closed`.
11. **An earlier door.** With the scripted sminos answering `sheet version` as a door of before the set's version 4 does (exit 2, nothing on standard output), a press is refused `old-door` with the detail `set-4`, and the door was never run. With the probe timing out, the press waits and is not refused; once the probe answers `{"set": 4}` it is applied.
12. **A conversation that moved.** A press whose `bound` says the keeper and generation its page drew before a move, signed by a member who owns the session that keeps the record now: applied, the door given the record's own pair. The same press signed by a member who owns only the earlier keeper: `not-theirs`, detail `sheet`, the door never run. A door that exits 6 (the record moved between the judgment and the append): no answer is sent, the press is judged again, and the door is run with the new pair. A door that exits 5: the receipt is `{ sheet: 'fell-back', … }`, and it names the successor only where the pressing member owns that session.
13. **A pasted picture.** A Send whose answer names `uploads/store-<sha256>.png` and whose press brings those bytes: before the door runs, the record's `uploads/` holds the file under that name. Bytes that are not a PNG: `malformed`, the door never run. A file the hub no longer holds: `file-missing`. The same press handed again after the door appended it, with its file gone from the hub: its first receipt, and nothing staged again. (The two sentences on a file the hub no longer holds are seen on the double, in M4: the hub keeps a waiting press's file, and the local runtime has no seam that loses one.)
14. **No standing, nothing written.** A member who owns neither the keeper nor the machine presses an answer: `not-theirs`, nothing staged, the door never run. On a machine set read-only: `read-only`. While sminos's link to the endpoint is down or its restatement is not done, a handed press waits, and is judged on the records the restatement brings. A press handed for a sheet whose session has turned private since it was pressed: `switched-off`, detail `private`, the door never run; and for a line appended before the turn, no verdict is sent while the session is private. With the switch at `0` after a sync: `switched-off`, and the member's index names no `question` record.
15. **The hub is not needed.** With the proxy refusing every connection, a question is asked and answered through the sheet's own door at the Mac as today, on a sheet with nothing else waiting. When the proxy answers again the copy catches up, and no push is sent for the question that was asked and answered meanwhile. A second question, asked during the outage and still waiting when it ends, is pushed once.
16. **Nothing in use changes.** With `MAWS_QUESTION_STORE` unset the endpoint's `hello` lists what it lists today, no `/machine/store/` call is made for a question, and no `notify` carries a cause. `git diff origin/master...HEAD --stat -- 'test/endpoint/sheet-*' 'src/mawsd/sheet-*.test.ts' test/endpoint/lane-b-notify.test.ts` prints nothing, and the `unit` gate, those suites among it, is green.

Where the composite's clauses are seen: a question on the hub with its reference's body and one push, 3 and 4; a Send of three, 9; an answer to a question rewritten or answered meanwhile, 10; a door of before version 4, 11; a press drawn before a move and one whose conversation moves under it, 12; what a push names and where it opens, 1 and 3; the cause, 5; a private session's question, 6; an answered question, 7; the sheet's endpoint tests, 16. The parent's lines: 1 is 3 and 8; 2 and 3 are 9; 4 is 10; 7 is 6 and 7; 8 is 4 and 5; 9 is 15.

## Execution

**Verification.** One buildability review of this document by the `doperpowers:adversarial-reviewer` agent before the build, and a re-review of what it changed. The branch is reviewed through doperpowers:review-code at **high**, which the composite's Verification names for H4: it is a third origin into the sheet's door, beside the app's and the phone's. The review's brief names this document and the commit that added it, and is a walk, not a list of files: every path by which something of a sheet leaves the machine (a list, a record's envelope and body, a file, a status's count and its notice ids, a receipt, a verdict, a log line), and every path by which a line reaches `sminos sheet put` or a file reaches a record's `uploads/`. Each milestone is reviewed at its boundary by the execution loop. When each pull request opens, the sheet's holder is told what changed in the files it shares (`src/services/sheet/`, `src/shared/sheet/`, `notify.ts`), Fleet View's writer what changed in `apps/fleet-web/src/sw/notice.ts`, and the hub's holder what changed in `apps/desk-hub/` and `apps/org-protocol/`.

**Constraints that bind every milestone.**

- **The authoring MacBook runs no typecheck, no Electron e2e and no whole suite.** There, one test file a run, under `nice` (Concrete Steps). Every other check is a hosted gate: `scripts/ci-gate.sh` tests the committed head on GitHub Actions, so a commit must already hold what the gate needs. One call of the gate at a time, each under a label of its own: a second call with the same settings cancels the first (H1's lesson). `--affected` runs are for iterating and are never landing evidence.
- **MAWS is public.** No host name, address, account, project id, secret's name or value, or path of the owner's in code, fixtures, this document or a pull request; the docs gate refuses a home-folder path. A fixture's hosts end in `.test`, its sessions are the pinned set's or invented in the set's form, and a fixture's key is a word and a number, since the publish scan reads a random-looking value named `key` as a credential (H0's lesson). Nothing a real sminos printed on the owner's machine is committed.
- **The sheet's endpoint suites are not edited** (the composite's H4 acceptance; clause 16 holds the diff): `test/endpoint/sheet-*`, the support files of that name among them (`sheet-notifier.ts`, `sheet-walk.ts`, `sheet-world.ts`), `src/mawsd/sheet-*.test.ts` and `test/endpoint/lane-b-notify.test.ts`. A red one is a finding against the change, never a reason to edit the suite. One file those suites import is edited, and only in one function: `test/support/sheet-records.ts`, whose `readerModel` M2 changes; its `seedRecord` and `rewriteState`, which they seed with, stay as they are. The suites that C10's M3 wrote to hold *the reader of before* are a different thing and are changed by M2, which makes MAWS that later reader: they are named there.
- **The engine and the check are not edited.** No file under `src/endpoint/store/`, nor `press-check.ts`, `sheet-standing.ts`, `channel-standing.ts`, `authorize.ts`, `actions.ts`, nor any `src/endpoint/sheet-*.ts`. H4 adds no press target and no standing: the sheet target and its judgment are H2's, built for this child. MAWS #1052 (one `judgedOnce` in `src/endpoint/judged-once.ts`) had not landed at this writing (`src/endpoint/judged-once.ts` does not exist at `6900e84d7`), and nothing here depends on it or adds a copy of that rule. `door(`, `stage(` and `known(` stay called from one file (`test/endpoint/store-one-door.test.ts`).
- **The engine knows no kind.** Nothing under `src/endpoint/store/`, nor `press-check.ts`, imports from `src/endpoint/question/`, `src/shared/sheet/` or `src/services/`.
- **The mawsd side imports types alone from the endpoint and the protocol package** (`src/mawsd/endpoint-seam.ts`'s header says why): the new seam under `src/mawsd/` holds no runtime import of either. It may import the sheet's reader functions it needs outside the spine (`listRecords`, `recordStamp`, `sheetRoot`, `pruneSheetDirectory`), as `src/mawsd/sheet-watch.ts` does.
- **The spine is loaded only for a difference** (H2's constraint). The kind's `stamp`, `watch` and `open` never load it and read no record.
- **Nothing logs content.** A log line may carry the kind's name, a record's storage session, a press's key, a refusal's name, a count and an exit code; never a question's text or header, an answer, a notice's line, a reference's path, or anything a command printed.
- **The pinned set is never edited** (`test/fixtures/sheet/set/`); a test that needs another record seeds a copy under a scratch home and edits that (`seedRecord`, `test/support/sheet-records.ts`).
- **No new dependency, no new IPC name.** Nothing here crosses a process boundary that is not already crossed, so `WIRE_MINOR` does not move. Should the build find it needs a name, it takes the next free number at landing and adds `e2e:cross-build`.
- **Binding inheritance:** the composite's section 3 (a list only from a whole read; nothing sent from a read its source has moved on from), section 4 (a press is the act as the door will take it; the bound is judged where the line is applied, so nothing here judges one; a sheet press that reaches an older door is refused before the door), section 5 (the check, which a kind never loosens), section 6 (a private session stays on its machine), section 7 (the hub keeps nothing a machine has dropped) and section 8 (the machine decides what deserves a notification, the hub sends each once). **Contracts:** Z1 to Z3 as H0 built them, with the one change M1 makes to a notice's id; Z5 at the hub; Z6, whose `StoreKind` this child fills and does not change; the sheet's set at version 4, which MAWS pins and this child does not move.

**Decisions that span the milestones.** Each is this child's own unless it names a ruling; code and tests cite them by id.

- **QS1. Two parts, the hub's first.** The composite's writer ruled that the widened guard is on the hub before any machine sends a question's id. The reason is exact: a hub of before refuses a record whose notice id is `q7` as `bad-shape`, the engine then waits for the kind's stamp to move, and meanwhile `syncs('question')` is already true, since the list itself was answered. The machine would then tell the older road that the store carries its questions while the store holds none of them, and an owner who reads the store would be pushed by neither road. So M1 is a pull request of its own, landed first; the hub is deployed from a master that holds it, to staging and to production, which is the owner's act; and only then may the kind's switch be turned on at a machine of that deployment. M2 to M5 are the second pull request. They may land before the deploys, because QS2's switch is off.
- **QS2. One switch, off at landing.** `MAWS_QUESTION_STORE` in the daemon's own environment, read once where the daemon builds the endpoint's extras, with FV2's F2 as its rule and its reasons: unset, the constant `QUESTION_STORE_DEFAULT_ON` decides, and it is `false`, so no source is handed to the endpoint and no kind is built; `1`, the kind is on; `0`, the kind is built and says it is off, so the engine sends an empty list that says so, the hub drops what it held, and a press is `switched-off`; any other value is taken as unset and said once. *Why off at landing:* turning it on starts the upload of every open question's text and references from that Mac, and QS1's order must hold first; nothing reads the copy until Fleet Web mounts the sheet (its M7). When the constant turns `true` is not this child's to decide (Asked of others). *Lost:* no switch, the kind on wherever the hub keeps a store, which would make QS1's order a property of deploy timing.
- **QS3. The kind is made inside the endpoint, from a source mawsd gives,** as Fleet View's two are (`EndpointOptions.fleet`, `src/endpoint/fleet/`), and not through `store-seam.ts`'s makers. It needs what only the endpoint holds in the step it makes a record: each session's record as sminos reported it (`rl10.members`), the machine's owners by the head, the engine's `syncs`, and the class the head lists for a press's device. The machine's side is a `QuestionSource` (Interfaces), whose calls outside the spine read no record and whose other calls load the spine as an event.
- **QS4. Which sheets are sent.** One synchronous look decides, from the sheets read and the endpoint's records as they are in that step.
  - A record is **in the read** while its view holds an item: an open or a hidden question, a queued line, or a pending outcome, one marked not delivered among them. A calm record is in none, so its copy leaves at the next sync (the composite's section 7). A record that fell back and holds nothing but what the fallback withdrew is calm.
  - Its **keeper** is the model's (`keeperOf`). The endpoint's record of the keeper is `rl10.members`' `recordOf`, which reads the member frame sminos reported, whatever its lane, and writes nothing. With no record, the sheet is neither sent nor counted: nothing says whose it is or whether it is private, and the store's rule is that it is then private. *Why not the standing check's placement:* a placement loads the index, and for a session with no record it answers the spawner's bridge, which is private by construction; the frame sminos sent is what FV2's kinds read for the same question, and the hub's audience and the machine's own check at a press are two enforcements, not one. The endpoint's records are read only in that last step, never before an await, so no record older than the step's can be in a read and there is nothing of them to fence a read to; what was read from disk before the step is held to its moment by the engine's own second look at the stamp before anything is sent (H2, #1041).
  - A record whose access is `private` is not sent. It is counted (QS8).
  - Otherwise it is sent where its owners resolve, as authorization resolves them (a member id stands; `@machine` is the machine's owners by the head, `machineOwnerMembers`), to between one and `STORE_OWNERS_MAX` members.
  - A record this build cannot read (`unreadable`) is sent, as a body that says only that, where its state still names its keeper and that keeper passes the rules above; one that names no keeper is in no read, as nothing of it is handed to any remote caller today.
- **QS5. The record.** The envelope: `kind` `question`; `id` the storage session; `whose` `{ of: 'session', session: <the keeper>, project, owners }`, the project the keeper's member frame names, null where it is no store name; `lapses` null, since a sheet leaves by its list; `bytes` by QS6; `notice` by QS7. The body is `QuestionBody` (Interfaces): the keeper, its generation and its former keepers; the view's items whole, `viewItems(model)`, which is what the sheet's remote surfaces read today, with no page cut and no stub of the sealed link's; the fallback's withdrawn list where there is one; and a digest for each open question. Three things are not in it. A reference's `changed` is sent null: it is computed at each read from a file outside the record, so no stamp could follow it, and the hub serves the captured body, not the file. The fallback's successor is never named: the body says `fellBack` and no more, since its readers are the keeper's owners and the successor is another session. No item names it either: `viewItems` copies each pending outcome whole, and an outcome the fallback marked not delivered holds the successor in `notDelivered.successor` (the pinned `fallback-asked`'s `show.after.json`), so each such outcome is sent with its `notDelivered` keeping `at` and `sent` and losing `successor`, which is what the sealed link's `successorsAsSeen` hands a caller who views no successor. And the door's state, which is the machine's and rides the kind's status as `set`.
- **QS6. A record's files are its open questions' reference bodies.** Each is named by the hash the record already keeps it under (`refs/<sha256>`), with the reference's `bytes` as its size, and as its type the reference's `mediaType` for an image of the sheet's four types and `text/plain` for a text. At most `STORE_RECORD_MAX_FILES` distinct hashes, the first in the sheet's order; a reference past that keeps its entry in the body and has no file at the hub. *Not sent:* an answer's pictures and a long answer's text file. A queued or pending answer's text is in its item whole, and its pictures are named by path, not by hash, so sending them would mean hashing every upload at every read for something the owner attached themselves; the page says how many an answer carries. A question's video waits for the sheet's C9 (the composite's H4 edge).
- **QS7. The notice.** A sheet's envelope carries a notice while any of its questions waits (`waitingIds`: open, with no queued answer), and none otherwise. Its id is the id of the newest question the record ever asked: the highest question number among the model's open, hidden, pending and closed entries, which only a new ask can raise, since sminos numbers questions from the record's `nextId`, never reuses one, and keeps a closed entry for the record's life. Its line is the header of the newest question that waits, or that question's text where it has no header or an empty one, cut to 240 UTF-16 units without splitting a surrogate pair, and `Question` where both are empty: a line that is empty or too long fails the envelope's guard, and one envelope out of shape loses the whole list. In the ordinary case the newest question asked is the one that waits, and the id is its own (the ruling). *Why the id is not the newest waiting question's:* two questions asked in one step are sent under the newer one's id; once that one is answered the older would become the newest waiting, its id would be new to the hub's ledger, and the owner would be pushed for a question they were already told of. *Why the notice does not wait on the newest question itself:* with two asked and the newer answered at the Mac before the kind next reads, the older one is newly waiting and unannounced, and an envelope with no notice would leave it so, while QS15's cause quiets the older road for it. Under this rule a push is owed exactly when a question was asked since the hub last saw the sheet and something waits. Its one wrong case is a duplicate (Limits). A rewritten question keeps its id and is not pushed again (the ruling).
- **QS8. A private count is of waiting questions, and its notice ids name nothing.** For each set of resolved owners, the count is the number of waiting questions across that set's private sessions' sheets, since "question" is the noun the page and the notification give the kind's count; a count of sheets would say 1 for a sheet with five. A set whose count is zero is not listed. A private sheet whose QS7 notice would exist adds one id: the first 32 hexadecimal digits of an HMAC-SHA-256, under a secret of this machine's that never leaves it, of the storage session, a line feed and QS7's id. It is the same at every sync, differs between sheets, and is no question id, so the hub's guard for a private count's id stays a key's. *Why keyed:* a session that turns private was public a moment before, so the hub knows its storage session and how far its questions were numbered, and could match an unkeyed digest to it. The secret is 32 random bytes in the endpoint's state directory (`question-secret.json`), made at first need and kept by `store-synced.json`'s rules: it names the enrollment it was made under, one made under another is nothing held, and it is moved aside where that file is. Losing it costs one more push for each private sheet with a question waiting. At most `STORE_PRIVATE_NOTICES_MAX` ids a set, the lowest in order, and at most `STORE_PRIVATE_MAX` sets, the largest counts first.
- **QS9. The stamp, the watch, and what a read costs.** The stamp is made with no spine and no record read. It is null while sminos's link is not whole (below), where no sminos home is found, and where the sheet's root cannot be listed; otherwise it is a digest of: `QUESTION_PROJECTION`; whether the kind is on; each record the root lists with its files' stamp (`recordStamp`, which M2 extends with the press file); for every session the endpoint holds, its id, lane, access, resolved owners and project; and the machine's owners. *Why every session and not the keepers:* which session keeps a record is in the record, which the stamp may not read; the cost is one read when a session comes, goes or changes hands, which finds the same list and sends nothing. *Linked:* `rl10.members` keeps what it held when sminos's connection ends until the next restatement is done, and those records prove nothing of a session that turned private meanwhile. `Members` gains `linked()`, true from the end of `restated()` for a restatement opened on the link still held and false from a link's end or a restatement's opening, which are the moments `onSeen` already tells; the kind reads it in the stamp and again in the step that makes the records. The watch is the source's (the sheet's root followed with the sheet's own prune), `onSeen`, and a change of the org's head. A read loads the spine as an event, lists the sheet's root itself, as the stamp did, and answers for every record that listing names: the model a read of this call verified, or the service's last verified one where the service holds the record and its files have not moved since (`stale`), so a pass re-reads only what changed. *Why not the service's own inventory* (`held`): it is the service's last scan, and a record made on disk a moment ago can be in the stamp's listing and not yet in that inventory; the list made without it would be held under a stamp that already counts it, and no later pass would read again. A record that cannot be paired now (`busy`) makes the whole read null, and the copy stands; so does a root that cannot be listed.
- **QS10. A press of kind `question`** (Interfaces has the shape). Its `record` is the sheet's storage session. Its lines are the door's press lines less what the machine and the door add: a signed line names no `by`, no `press`, no `at` and no `batch`. Its per-line `bound` is the line's own member (`id`, `revision`, `digest`), as the set's §W2 has it. The press's own `bound` is null, or the keeper and generation the page drew, which no machine reads beyond its shape (the composite's section 10). The kind adds `by`, from the class the head lists for the press's device as the machine side stamps a remote line today (`desk` for `web-cards`, `maws` for `native-mac`), and `press: { at }`, the time the hub recorded the press (`DoorContext.recorded`). *A pasted picture is named by its hash:* the line is signed before the machine can name an upload, so a press's image is `uploads/store-<sha256>.<ext>`, its hash one of the press's `bytes`, and `stage` saves each fetched file under exactly that name. The same name on a retry is the same file.
- **QS11. The door's answer for a sheet is the kind's own small object, made from the door's exit and what it printed** (`QuestionReceipt`, Interfaces). The composite's section 4 says a sheet's receipt says one of four things and that the door's word for a line is no part of it, since that word can be `queued` first and `accepted` later; and for two of the four (a refused line, no such sheet) the door prints nothing on its standard output at all. So: exit 0 is `{ sheet: 'appended', lines }`; exit 5 is `{ sheet: 'fell-back', fallback }`, the door's own `fallback` object with its successor kept only where the pressing member owns it (`outcomeAsSeen` with the step the check prepared, at `own`); exit 3 is `{ sheet: 'none' }`; and exit 2, where the door appended nothing, is read against the record, since for a press it has two meanings. The door also exits 2 where the record holds no question, no pending outcome and no closed entry (C10's J14), and that is what a waiting press meets when its sheet was removed and a later start made a new, empty record at the same path. So after an exit 2 the kind reads the record: one that is not there, or holds none of the three, is `{ sheet: 'none' }`, the sheet the person was shown being gone; any other is the refusal `malformed` with the detail `door`, a line that is no line, as the channel door's exit 2 is (the composite's writer's ruling of 2026-12-05, on the sheet's holder's finding). Everything else waits. An `appended` receipt names every line's key in `verdicts`, and each line's verdict is the record's own object for that key, word for word. *Lost:* the door's printed `{ session, results }` as the receipt. Its per-line words differ between a first run and a second, so `known` could not answer what the door first did.
- **QS12. The door's version is asked of the door, and only one answer means an earlier door** (the set's README, "`sminos sheet version`"; C10's J7). `sminos sheet version` with no session: exit 0 with a `set` of 4 or more, the door takes a press; exit 2 with no JSON object on standard output, an earlier door, and the press is `old-door` with the detail `set-4`; anything else (no command found, a timeout, another exit, an exit 0 whose object names a lower set or none) is unknown, and the press waits, so that no person is told to update a Mac that is current. The answer is kept for an installed sminos by its token, as FV2's `doorSet` keeps its own, and the door is run only at the sminos whose token admitted the press. The kind's `status.set` is the set's number where the probe last answered one, else null; the kind asks at each read, which runs no command while the installed sminos is the one it last asked, so a page is told the door takes a press before any press comes.
- **QS13. What the session's step knew rides the receipt, as evidence.** After an append the kind asks `sminos sheet version --session` once and, where it answers for the keeper the press was judged on, adds `running` and `startSet` to the `appended` receipt. The command resolves the record again and says which keeper it looked at; where a move came between the append and the probe that is another session, perhaps another member's, and its answer is dropped. `known` answers the receipt without them: a press handed again has no receipt at the hub, so the two never meet, and what `known` and the door must agree on is `sheet` and `lines`. A page can then say that a line will be delivered when the session next runs (`running` false: nothing applies a stopped session's lines), or that it waits for the session's next start (a running session whose last start's step knew no set 4). Nothing rests on it: the line is safe in the press file whatever it says (C10's J3, J7). It is in the receipt because the copy cannot carry it: whether a process runs changes with no write, which no stamp could follow, and asking at every read would be one command for each sheet.
- **QS14. MAWS's reader reads the press file itself.** The sheet's holder gave two ways to learn of a press's lines: read the file and what the step records, or ask `sminos sheet show --json --keys`. The reader reads it, as the set's §W6 says a reader of version 4 does: the composite's acceptance has a waiting press's line read *queued on the copy*, the copy is made from the service's model, and a model patched for each sheet from a second command's answer would be two readers of one record. The local surfaces then show the same queue.
- **QS15. The cause is told only for a frame that is a question's alone.** `Notifier` sends `cause: 'question'` on a `waiting` frame it tells because a sheet's question is fresh, where the requests' part of that listing's count did not rise in the same frame and the engine says the kind syncs on the present link (`StoreEngine.syncs`). A frame in which a live request also rose carries no cause: on a cause of `question` the hub leaves the frame's push unsent to an owner who reads the store, and only the older road announces a request until H10. H4 sends no other cause.

- **QS16. A press reaches the door only for a sheet the store carries now.** The check judges ownership, on the endpoint's records; two things it does not judge are this kind's. *The records must be sminos's present word:* `admit` waits while `Members.linked()` is false, and its `stands()` is false once it turns false, so a press is never judged on what a link left behind (an owner changed while sminos was away would otherwise still stand). *The session must not be private:* in the step `known` and `door` are called in, the kind reads the endpoint's record of the keeper the check named (`DoorContext.kept`), and where its access is `private` answers the refusal `switched-off` with the detail `private`, with nothing read and nothing run: for that session the store is off (the composite's section 6), and the member told so was just judged its owner. For the same reason `verdict` answers "not yet" while the record's keeper is private or has no record: a line appended before the turn keeps its verdict on the machine. *Lost:* applying the press, since the member owns the session. Its receipt and each verdict, with a question's id and the time it was answered, would then be the first things of a private session on the hub.

## Plan of Work

### M1 — The hub takes a question's id as a notice

**What exists at its end.** A record whose notice id is a sheet's question id is taken by the hub and pushed once for that id on that record, and Fleet Web's worker opens the sheet at that question. Acceptance 1. It is the first part (QS1), with a pull request of its own.

**What it touches.** `apps/org-protocol/src/store.ts` (`isStoreNoticeId`; `isStoreNotice`), `store-member.ts` (`isStorePush`), `vectors/store.ts`, `test/store-record.test.ts`, `test/store-member.test.ts`. `apps/desk-hub/src/objects/store-notices.ts`, `apps/desk-hub/test/store-push.test.ts`. `apps/fleet-web/src/sw/notice.ts` and its suite.

**Interfaces.** Exposes `isStoreNoticeId` (Interfaces). Consumes nothing of this document.

**Decisions that are this milestone's.**

- **One guard for a notice's id, used in two places.** `isStoreNoticeId` is a key (`isStoreKey`) or a sheet's question id, `/^q[1-9][0-9]{0,8}$/`, which is sminos's `ID_RE` and MAWS's `ID` (`src/shared/sheet/read.ts`). `isStoreNotice` and `isStorePush`'s `notice` take it. A press's key, a line's key and a private count's notice id stay keys (QS8).
- **The ledger's test for a known id is its key's.** `StoreNotices.holds` asks by kind and notice alone today, though the table's key is kind, notice and record. Two sheets that each ask their first question both send `q1`, and under today's test the second is never pushed while the first sheet's row stands. `shown` asks by kind, notice and record. A private count's id keeps its row under the empty record, so `listed` is as it was. No row changes shape, so there is no migration.
- **H0's fixture of a question's record** names its notice `question-q3-r1`, a form no machine sends. It becomes `q3`, in the record and in the push beside it (`apps/org-protocol/vectors/store.ts`; the store's fixtures are constants there and nothing is generated).
- **The worker.** At this writing `describeStorePush` opens a question's sheet with no `q` (`question: null`), and FV1's document leaves the field to this child. It passes the push's `notice` where that is a question id, by a pattern of the worker's own (its bundle imports the protocol's types alone), and null otherwise, so a payload of before draws as before. If Fleet View's second landing has made this change by the time M1 is built, M1 keeps theirs and adds only the test.
- **Pitfalls seen in the code.** `apps/fleet-web/src/sw/notice.ts` parses a push with its own function, not the package's guard, and takes any text as a notice: only its address changes. The hub's push for a private count is made in `listed`, not `shown`.

**What it does not touch.** `src/`. Any route, table or migration of the hub. The guard for a private count's id.

**What it proves.** Acceptance 1. Beyond it: a `task` record's notice under a key pushes as before, once; a record that leaves the hub and returns under the same question id is pushed once more (its row left with it, H1's rule); a private count's id is held as before across two sheets.

### M2 — MAWS reads a press's lines

**What exists at its end.** MAWS's reader is a reader of the set's version 4: it reads `press.jsonl` beside the inbox as one snapshot, a key's verdict from `laterVerdicts` and then `verdicts`, and lists a waiting press's line as queued. The app's window and the local page draw such a record from the same model. A record's stamp counts the press file. Acceptance 2.

**What it touches.** `src/shared/sheet/model.ts` (the state's `press` and `laterVerdicts`; the stale dismissal's entry in `SheetSentSchema`), `read.ts` (`modelOf` over both tails; `pressLineError`), `src/services/sheet/reader.ts` (the snapshot; `recordStamp` and `recordStampSync`), `remote.ts` (`lookup`), with the suites beside them. Of the suites C10's M3 wrote to hold the reader of before: `src/shared/sheet/press.test.ts`, `src/renderer/src/sheet/press.test.tsx`, `src/renderer/src/sheet/test-support/pin.ts` and `readerModel` in `test/support/sheet-records.ts`.

**Interfaces.** Exposes `pressLineError` and the reader's model of a version-4 record, which M3 and M4 consume. Consumes the pinned set.

**Decisions that are this milestone's.**

- **The reader is a port of the set's, held to its files.** What a reader of version 4 does is the set's README ("The press file", "A bound", "A reader's snapshot") and C10's §W1, §W4 for the order of a drain's sequence, and §W6. The proof is the set's own: for every case and side, the model equals `show.<side>.json`. `earlier.<side>.json` stays in the set as what a reader of version 3 computes. `readerModel` answers `show.*` for every case, so a suite that walks every case through it changes in nothing else. `src/shared/sheet/press.test.ts` is another matter: it was written to pin the reader of version 3 ("nothing here reads a press file"), so it is rewritten, not handed a new expected file, as the suite that holds the reader of version 4 to the ten new cases.
- **The snapshot** is the set's J16: `state.json`, the inbox's tail and its size, the press file's tail, the inbox's size again and `state.json` again, started over while `seq`, the inbox's size or the record's identity moved, at most four times, then `busy`. The identity is the directory's device and inode with the nonce in `.incarnation`, read and never minted. A record with no press file is read as today, with no second look.
- **`pressLineError(line, stamped)`** is the port of sminos's `press_error` (the set's `schema/press-line.schema.json` with the README's cross-field rules), beside `lineError`. The reader uses it for a line of the press file (`stamped`), and M4's `admit` for a line as a caller hands it.
- **The stamp gains the press file as a third part,** by size and modification time, `-` where there is none, in `recordStamp` and in `recordStampSync` alike. So the sheet's watch outside the spine and the service's poll see a new press's line, as the sheet's holder's note asks. A stamp kept under the two-part form (`sheet-counted.json`) differs once from the three-part one: that is one load of the spine at the first pass after an upgrade, and it tells nothing fresh, since the tally counts by question id and not by stamp.
- **`lookup` hands no stale dismissal's entry** (§W10's row 9). A client of before this child parses `sent` with a schema that refuses that shape. The view lists only queued lines, so `lookup` is the one place such an entry could leave on the sealed link; it is left out there, its key named in none of the answer's lists, as a key the record does not know is. No capability is added: a client of the sealed link sends no press, so it holds no key that could read `stale` as a dismissal. C10 left this row "Not verified: H4's", so the test named under "What it proves" is its only evidence.
- **Pitfalls seen in the code.** `SheetStateSchema` and every record-sourced shape are loose objects, but `verdicts` is not: a `stale` of kind `dismiss` there is still a record this build cannot read, and only `laterVerdicts` may hold one. `press.test.ts`'s header says what it pins and that H4 changes it. The components' loader parses every model it globs at import, so `pin.ts` and the schema change in one commit. `src/mawsd/sheet-watch.test.ts` writes a kept stamp by hand for a record that is not on disk, which stays a difference under either form.

**What it does not touch.** The door's client (`putLines`), the service's `put`, any endpoint file, `sheet-watch.ts` itself, any component's drawing: a queued press's line is drawn as a queued line of that `by` is today.

**What it proves.** Acceptance 2. §W10's row 9, by one test of its own: on `press-stale`'s `after` record, a `lookup` that names all four keys answers the two answers' `stale` entries and neither dismissal's, the dismissals' keys in none of `sent`, `closed` and `tooLarge`, and the answer parses under `SheetLookupSchema` as it stood before this child. Beyond them: a record whose press file is shorter than its cursor is read from the file's end; a line of the press file that is no press's line is counted skipped and listed nowhere; a record made again at its path between the two reads of its state is read again, not mixed; every existing fixture's model is byte for byte what it was.

### M3 — The question kind syncs

**What exists at its end.** With the switch on, an endpoint keeps the hub's copy of this machine's sheets current, each with its references' bodies, its notice and the private counts, and the older frame says its cause while the kind syncs. Acceptance 3 to 8 and 16, on H2's double.

**What it touches.** New: `src/shared/sheet/store.ts` and `store-source.ts` (the record's shape, the notice, the source's type), `src/endpoint/question/` (the reader and the kind), `src/mawsd/question-seam.ts`, with suites under `test/endpoint/` and `src/mawsd/`. Edited: `src/endpoint/endpoint.ts` (`EndpointOptions.question`; the kind joins `options.store`'s and Fleet View's; the notifier's `storeSyncs`), `src/endpoint/index.ts`, `src/endpoint/notify.ts` (QS15), `src/endpoint/rl10/members.ts` (`linked()`), `src/endpoint/state/store.ts` and `state/unenroll.ts` (`question-secret.json`), `src/mawsd/endpoint-seam.ts` (`EndpointExtras.question`), `src/mawsd/daemon.ts` (QS2's switch and the seam). The source's `read` is made of the reader's `listRecords` and what `SheetService` already gives (`summary`, `stale`, `verified`, `readVerified`, `resolve`), so no file under `src/services/` changes here.

**Interfaces.** Consumes M2's reader, H2's `StoreKind`, `KindRead` and `StoreEngine.syncs`, `rl10.members`, `machineOwnerMembers`, `viewItems`, `withdrawnOf`, `waitingIds`, `questionDigest`, `watchStore`. Exposes `QuestionBody`, `questionNotice`, `privateNoticeId`, the kind, and `QuestionSource` with the four calls a sync needs (`stamps`, `watch`, `ref`, `read`); M4 adds the rest. Until M4 the kind's `admit` refuses every press `malformed` and its `status.set` is null, so no page offers an act.

**Decisions that are this milestone's.**

- **A read is whole, and its records come from one moment.** Everything that awaits comes first: the source's `read`, and each open question's digest. The records are then made in one synchronous step from what was read and the endpoint's records as they are in that step, in which `linked()` is asked again. The read answers null, so no list is sent and the copy stands, where the kind is not linked in that step and where the source answered null (QS9). Not linked, the read answers at once and loads no spine.
- **The order of a list** is the order the engine sends records in: sheets whose notice exists first, then the rest, each group by storage session.
- **`open(sha256)`** asks the source for a regular file `refs/<sha256>` in any record the root lists, outside the spine. It keeps no map from a read: a hole owed across a restart is retried with no read (H2), and the hash is the file's whole identity.
- **`stub`** answers the notice's line where the record has one, else the first open question's line by QS7's rule, else `Question sheet`, so its title is never empty; its state is `open` where a question is open and `pending` otherwise.
- **A kind that is off** (QS2's `0`) answers a constant stamp, a read of no records whose status says off, and `switched-off` to `admit`; it asks the source for nothing and starts no watch.
- **The seam** is `fleet-seam.ts`'s shape: the calls that need the service load the spine as an event and answer a failure, never a throw. The sminos home is the one the daemon already finds once for the sheet's watch.
- **Pitfalls seen in the code.** `SheetService.held()` is the last scan's inventory, null until a load's first scan is done, which is why QS9's read lists the root itself. `readVerified` makes a read of its own at every call, which is why QS9 takes the last verified model where the files have not moved; and it answers a fresh null model alike for no record and for one it cannot read, which `resolve` tells apart. A question's `header` and `question` may each be the empty string. `rl10.members`' `record` for lane B can write the handed-off mark; a read here writes nothing, so `recordOf`. `Notifier`'s frame is built in one place (`#tellNow`), where whether the requests' part rose and which questions are fresh are both already known. `test/endpoint/hub-link.test.ts` is in `TIMING_NODE_TESTS` (`vitest.config.ts`); a new suite that waits on real timers belongs there, and one that injects its clock does not. `eslint.config.js` lets only named suites under `src/mawsd/` reach inside the endpoint module.

**What it does not touch.** `press-check.ts`, `store/kind.ts`, the door. `FleetReader`, which derives the same word for linked from the same tellings by itself: a row in `docs/tech-debt-tracker.md` says so, and what closes it is that reader asking `Members.linked()`.

**What it proves.** Acceptance 3 to 7 and 16 on the double, with `test/endpoint/store-rig.ts` (8 needs the hub's own time of a sync, and is M5's). Beyond them: a second engine over the same state directory and unchanged records sends its list on the new link and asks the source's `read` for nothing; while sminos restates, no read is made and no stamp is answered; a session that turns private between the source's read and the step that makes the records is in no record of that read; with the spine warm and the service's inventory held behind the disk, a record made on disk is in the list the pass that sees its stamp sends; a root that cannot be listed sends no list; a record that cannot be paired sends no list and the hub's copy stands; the pinned `fallback-asked`'s `after` record is sent with its not-delivered outcome and its `at`, and the bytes uploaded hold the successor's id nowhere; a sheet whose newest waiting question has an empty header and an empty text, and one whose header is 300 characters outside the basic plane, are sent with a line the envelope's guard takes, beside an ordinary sheet in the same list; a question asked while the link was down, after the hub's baseline, with an old phone subscription beside the store's: the older frame goes at the welcome with no cause, the store pushes once when the list is answered, and the suite counts both (Limits says why two are accepted there); a sheet with seventy distinct reference hashes names sixty-four files and lists all seventy references; an unreadable record whose state names its keeper is sent as a body that says only that, and one that names none is not sent; two private sheets of one owner set with two and three waiting questions count five and carry two ids, which hold no part of either storage session's id; a body that changed shape under a raised `QUESTION_PROJECTION` is sent again by a daemon that had synced before; with the variable unset the `hello` lists what it lists today.

### M4 — A Send is a press

**What exists at its end.** A press of kind `question` is admitted by the kind, judged by the store's check on the sheet target, staged, and handed to `sminos sheet put` once; its receipt and each line's verdict go back under the press. Acceptance 9 to 14, on H2's double.

**What it touches.** New: `src/services/sheet/press.ts` (the probe, a press's put, the named upload, the session's start) with its suite; `src/endpoint/question/press.ts`. Edited: `src/shared/sheet/store.ts` (the press's shapes and the receipt), `src/services/sheet/service.ts` and `files.ts`, `src/mawsd/question-seam.ts`, `src/endpoint/question/` (the kind's `admit`, `stage`, `known`, `door` and `verdict`, and its read, which now asks `doorSet` for the status's `set`), `test/support/fake-sminos-cli.mjs` (Test support).

**Interfaces.** Consumes M2's `pressLineError` and model, M3's kind and source, H2's `DoorContext`, `DoorAnswer` and `KindAdmit`, `outcomeAsSeen`. Exposes nothing to M5 but the kind whole.

**Decisions that are this milestone's.**

- **`admit`, `stage`, `known`, `door` and `verdict` are the tables under Interfaces, and are the whole of each.**
- **The door's client for a press is a second function beside `putLines`,** which returns the run uninterpreted (whether it started, whether it timed out, its exit code and its standard output). `putLines` reads a result into the app's words and takes lines of today's schema; a press's lines carry `press` and `bound`, and QS11 reads the exit itself. It finds and runs the command as the service's put does: no shell, the parent session's variables removed, bounded by `SHEET_TIMING.putMs`.
- **The named upload** puts `uploads/store-<sha256>.<ext>` in the record at the mode `writeUpload` uses, only where the fetched file's bytes are the image type its extension names and within `UPLOAD_MAX_BYTES`. It is written under a temporary name in `uploads/` and renamed into place, never through a link, so a death leaves no short file under the name. A file already under the name is kept only where its own SHA-256 is the name's, and replaced otherwise: the engine hashed the download, not what a record already holds, and the door checks only that the name is a regular file. Where the record is not there, `stage` answers that it staged and stages nothing: the door's exit 3 is then the press's answer, which a wait would withhold until the press expires.
- **`known` reads; it never runs the door.** The sheet's door looks no key up: run again, it appends the lines again. They would be set aside by the step, but a press with a picture cannot be run again once its file has left the hub, which is why the engine asks a kind that stages for `known`.
- **Pitfalls seen in the code.** The door refuses a caller that keeps a session's variables; the run must lose them, as the service's does. A press's call on a record that holds no question, no outcome and no closed entry exits 2 (C10's J14), the same exit as a line that is no line: QS11 tells the two apart by reading the record after the run. The door checks an image is a regular file of the record before it appends, so `stage` comes first, which the road already does. `judgePress` freezes the press it proved: the kind builds the door's lines as new objects and changes nothing of the press. A press check context whose `org()` answers a new head object at each call makes every press wait `moved` for ever (FV2's trap for a rig).

**What it does not touch.** The road and the record of answers (`road.ts`, `answered.ts`); the sheet's own put path (`sheet.put`, `actions.ts`, `sheet-cards.ts`); sminos.

**What it proves.** Acceptance 9 to 14 on the double, with `test/endpoint/store-press-rig.ts`. Beyond them: with no press ever handed, the kind's status says `set: 4` after its first read at a door that knows the set, and null at an earlier door; a `sheet version` that exits 0 naming set 3 is a wait, not `old-door`; a press admitted while linked and handed to the door after sminos's link ended waits; an owner changed while sminos was away is judged on the restated record; a record that becomes unreadable after an append and readable again still has its verdict sent, and neither `known` nor `verdict` answers for it meanwhile; a move between the append and the probe leaves the receipt with no evidence; a file under an upload's name whose bytes are another picture of the same length is replaced before the door runs; a door that exits 2 on a record that holds a question is `malformed`, and on a record made anew and empty at the same path `{ sheet: 'none' }`; a press with a line that names `by`, `press`, `at` or `batch`, with an image that is not `uploads/store-<hash>.<ext>` or whose hash is not among its `bytes`, with a hash no line names, with a `record` that is no session id, or with a `bound` of another shape, is `malformed`; a retract is a press of one line with no `bound`, and reads `retracted` or `too-late` under its own key; a door run that exits 0 with something other than the door's object on standard output is a wait, and the next handing finds the keys by `known`; exits 75 and 1, a timeout and a run that did not start are waits; a line the record no longer lists and never judged reads `never`; the lines handed to the door are the press's lines with `by` and `press` added and nothing else changed; a press under a native device's key is stamped `maws`; the door is not run where the installed sminos's token is no longer the one that admitted the press.

### M5 — The acceptance on the hub's local runtime

**What exists at its end.** `test/endpoint/question-store.local.test.ts`, which runs the Acceptance section's clauses 3 to 16 as written, the limits written where they are kept, and this document's last sections current. H4 is whole.

**What it touches.** New: the suite, and its scene under `test/endpoint/` (Test support). Edited: `vitest.config.ts` (`TIMING_NODE_TESTS`), `docs/tech-debt-tracker.md` (one row for each entry of Limits), this document (Progress, "For the composite's writer").

**Interfaces.** Consumes everything above, and from H1 and FV2 as landed: the store in desk-hub's Worker on the local runtime (`test/endpoint/miniflare-hub.ts`, with `store`), the scripted member, and the scene of a built daemon behind a capturing proxy (`test/endpoint/fleet-machine.ts`). Read H1's execution document, "What H2, the kinds and Fleet Web hold to", and FV2's "As built (M4)" before writing the suite.

**Decisions that are this milestone's.**

- **It starts on a branch that holds master with M1.**
- **The machine is the built `mawsd`** with `MAWS_QUESTION_STORE=1`, its sminos home a scratch directory the suite seeds from the pinned set, its sminos the scripted one. The scene reuses FV2's machine; where that must take the question's switch and a sminos home, it takes them as options, and FV2's suite is not otherwise edited.
- **"Off" is the daemon stopped,** and "killed" is its process ended between the scripted door's append and the hub's confirmation, which the scripted door's barrier makes exact.
- **The step is the suite's.** MAWS's gates run no sminos. The scripted door appends and prints; the suite then writes the record's `state.json` as a step would have, from a side of a pinned fixture where one fits (`press-stale`, `press-closed`, `press-answer-applied`) and from a seeded copy it edits where none does (a Send of three).
- **Each clause that says a thing is absent** searches for literal strings and first shows the same search finding them in a control (clause 6 says which), and the record that should carry the rest is seen to survive: FV2's lesson, that an absence proves something only beside both.
- **A file in both directions.** Clause 3's reference and clause 13's picture are the first files to cross the engine and H1's hub together: Fleet View's run carries none, and H3's opening run may not have been built. A failure there that is the engine's or the hub's is reported to its holder and not worked around here.

**What it does not touch.** `src/`, but for a defect the acceptance finds.

**What it proves.** Acceptance 3 to 16, clause by clause, and with it the whole `unit` gate, in whose log clauses 1 and 2 are seen again in M1's and M2's suites.

## Concrete Steps

All from the worktree `.claude/worktrees/hosted-store-h4`, on branch `hosted-store-h4`, from `origin/master`. When M1's review is clean the controller pushes that commit as the branch `hosted-store-h4-hub` and opens the first part's pull request from it; M2 onward go on in `hosted-store-h4`, which merges master once the first part has landed, and before M5 at the latest.

    nice -n 10 pnpm exec vitest run <one test file>       # iterating on the MacBook: one file a run
    scripts/ci-gate.sh . --gates unit --affected          # iterating on Actions; never landing evidence
    scripts/ci-gate.sh . --gates static,unit,probes       # each milestone's end, and the head before review

Expected, near the end: `ci-gate: run <id> success`. A red run names each failed job and keeps its transcript under the directory the script prints; a suite's own result is read with `gh run view <id> --log`.

Acceptance 16's diff, on the second part's head with master merged:

    git diff origin/master...HEAD --stat -- 'test/endpoint/sheet-*' 'src/mawsd/sheet-*.test.ts' test/endpoint/lane-b-notify.test.ts    # prints nothing

Before each pull request, on the pushed head (the Mac-only groups are run by the dispatching session where the executor cannot):

    scripts/ci-gate.sh <sha> --gates static,unit,probes,unit:darwin,e2e:lane-a,e2e:remote,e2e:machines,e2e:supervisor-daemon

Those are the groups H2 and FV2 named for `daemon.ts`, `endpoint.ts` and `endpoint-seam.ts`, which the second part edits. The first part touches Fleet Web's worker, so it adds `e2e:fleet-web`; the second changes the model the local page and the old phone page parse, so it adds `e2e:sheet-page` and `e2e:desk-web`. `ci-gate` prints `missing e2e:<group>` for a group the change reaches and the call left out: its warnings on the head are the final word on groups. All are expected green with no edit to a spec, since the switch is off and no record of today holds a press file.

**Landing.** Each pull request's head holds current master; class 1a (`static,unit,probes`) is green on that exact tree, with every touched e2e group; the session that lands MAWS's pull requests is then sent the head's sha and the run, and lands it. The second part's pull request names `MAWS_QUESTION_STORE` and says it is off, so that session can check that no kind is given and no frame changed. Nothing here merges. After the first part lands, the hub's deploys are the owner's (QS1); the dispatching session puts that on the owner's board and does not turn a switch on before both are done.

## Interfaces and Dependencies

Types from `org-protocol` keep their names.

### A notice's id (`apps/org-protocol/src/store.ts`, M1)

```ts
/** A notice's id: a key, or a sheet's question id (the composite's H4, "A notice's id, for the build"). */
export const isStoreNoticeId: (value: unknown) => value is string;   // isStoreKey(value) || /^q[1-9][0-9]{0,8}$/.test(value)
```

`isStoreNotice` and `isStorePush` hold a notice's id to it. `StoreNotices.holds(kind, notice, record)` (`apps/desk-hub/src/objects/store-notices.ts`) is the ledger's test for a record's id.

### The record (`src/shared/sheet/store.ts`, M3)

```ts
export const QUESTION_KIND = 'question';        // STORE_KINDS.question
/** The revision of what a record holds. In the stamp, so a change of the body's shape reaches a machine that synced before it. */
export const QUESTION_PROJECTION = 1;
/** The sheet's set a door must know to take a press. */
export const QUESTION_DOOR_SET = 4;

/** A `question` record's body. Its envelope is QS5's. */
export type QuestionBody =
  | {
      v: 1;
      session: string;                      // the storage session: the envelope's id
      keeper: string;
      keeperGen: number;
      formerKeepers: string[];              // oldest first; empty where no move touched the record
      fellBack?: true;                      // the record fell back: it takes no more answers. The successor is never named
      seq: number;
      items: SheetViewItem[];               // viewItems(model), whole; each reference's `changed` null, no `notDelivered.successor`
      withdrawn?: SheetWithdrawn[];         // withdrawnOf(model), where there are any
      digests: Record<string, string>;      // by question id, for each open question: questionDigest
    }
  | { v: 1; session: string; keeper: string; keeperGen: number; unreadable: true };

export function questionNotice(model: SheetModel): StoreNotice | undefined;       // QS7
export function privateNoticeId(secret: Uint8Array, storage: string, question: string): string;   // QS8: 32 hexadecimal digits of an HMAC
```

Each body has a zod schema beside it, closed, which the kind holds its output to and Fleet Web reads with.

### The press (`src/shared/sheet/store.ts`, M4)

```ts
/** One line of a question press as it is signed: the set's press line (§W2) less `by`, `press`, `at` and `batch`. */
export type QuestionPressLine = {
  v: 1;
  key: string;
  kind: 'answer' | 'dismiss' | 'retract';
  id?: string; revision?: number; picks?: string[]; text?: string;
  images?: string[];                                            // each `uploads/store-<sha256>.<ext>`, the hash among the press's `bytes`
  target?: string;                                              // a retract's
  bound?: { id: string; revision: number; digest: string };     // an answer's and a dismissal's; never a retract's
};
/** A question press's own `bound`: for the page's use. No machine reads it beyond its shape. */
export type QuestionPressBound = { keeper: string; keeperGen: number } | null;

export type QuestionReceipt =
  | { sheet: 'appended'; lines: number; running?: boolean; startSet?: number | null }     // QS13: both or neither
  | { sheet: 'fell-back'; fallback: { why: 'asked' | 'today'; successor?: string } }      // QS11
  | { sheet: 'none' };

export const pressUploadName: (sha256: string, type: SheetImageType) => string;           // `uploads/store-<sha256>.<ext>`
/** The `by` a press's line is stamped with: `desk` for `web-cards`, `maws` for `native-mac`. A test holds it equal to the
 *  service's `byOf` (`src/services/sheet/remote.ts`), which the endpoint module cannot import. */
export const pressBy: (deviceClass: DeviceClass) => 'maws' | 'desk';
/** Why a press is not a question press in shape, or null: `admit`'s whole reading of it. */
export function questionPressError(press: Press): string | null;
```

`questionPressError` holds, in this order: `record` is a sheet's session id; `bound` is null or exactly `QuestionPressBound`; no line names `by`, `press`, `at` or `batch`; each line, with `by: 'desk'` and a `press` added, is a press's line by `pressLineError(line, false)`; every image a line names is `pressUploadName`'s form with its hash among the press's `bytes`; every hash of `bytes` is named by a line.

### The machine's side (`src/shared/sheet/store-source.ts`, `src/mawsd/question-seam.ts`, `src/services/sheet/`)

```ts
export type QuestionSheetRead =
  | { storage: string; is: 'model'; model: SheetModel }
  | { storage: string; is: 'unreadable'; keeper: string | null; keeperGen: number };      // keeper null: its state names none

/** What the endpoint's kind asks of mawsd. No call throws. `stamps`, `watch`, `ref` and `read` are M3's; the rest M4's. */
export interface QuestionSource {
  /** Outside the spine, reading no record: each record the sheet's root lists with its files' stamp, by storage session;
   *  null: no sminos home, or the root could not be listed. */
  stamps(): Promise<ReadonlyArray<readonly [storage: string, stamp: string]> | null>;
  /** Outside the spine: follows the sheet's root under the sheet's own prune; returns its stop. */
  watch(changed: () => void): () => void;
  /** Outside the spine: the path of `refs/<sha256>` in a record that holds it as a regular file, never through a link; null: none. */
  ref(sha256: string): Promise<string | null>;
  /** Loads the spine as an event. Lists the sheet's root and answers for every record listed that is not calm (QS4),
   *  each by QS9's rule; null: no spine, a root that could not be listed, or a record that could not be paired now. */
  read(): Promise<QuestionSheetRead[] | null>;
  /** QS12. `token` names the installed sminos; an answer is kept for it. */
  doorSet(): Promise<{ is: 'set'; set: number; token: string } | { is: 'earlier'; token: string } | { is: 'unknown' }>;   // `set`: 4 or more
  /** QS13: `sminos sheet version --session`, with the keeper it says it looked at; null where it did not answer. */
  start(storage: string): Promise<{ keeper: string; running: boolean; startSet: number | null } | null>;
  /** What one verified read of the record holds of these keys: `queued`, or the record's verdict for the key
   *  (`laterVerdicts` first), an object whose `verdict` is `applied`, `stale`, `closed`, `retracted` or `too-late`;
   *  a key it does not list is absent. `keeper`: the record's. `empty`: the record holds no open or hidden question, no
   *  pending outcome and no closed entry (the door takes no press on it). `none`: the record's directory is seen not to
   *  be there. `unreadable`: a record that is there and this build cannot read. `busy`: anything else that is no
   *  verified read (no home, no spine, files that could not be paired). */
  keys(storage: string, keys: readonly string[]): Promise<
    { is: 'read'; keeper: string; empty: boolean; keys: Record<string, 'queued' | Record<string, unknown>> } | { is: 'none' } | { is: 'unreadable' } | { is: 'busy' }
  >;
  /** Saves a fetched file as the record's upload under `name` (M4, "The named upload"). */
  stage(storage: string, name: string, from: string): Promise<'staged' | 'no-record' | 'refused' | 'failed'>;
  /** One call of the door with a press's lines, run only where the installed sminos has `token`. */
  put(storage: string, lines: readonly Record<string, unknown>[], judged: { keeper: string; keeperGen: number }, token: string):
    Promise<{ started: false } | { started: true; timedOut: boolean; code: number | null; stdout: string }>;
}

// src/mawsd/question-seam.ts
export const QUESTION_STORE_DEFAULT_ON = false;
export function questionExtras(/* the spine, the sheet's home, the environment, the log */): { question?: QuestionOptions };

// src/endpoint/endpoint.ts
export type QuestionOptions = { source: QuestionSource; on: boolean };

// src/endpoint/rl10/members.ts
linked(): boolean;      // QS9

// src/endpoint/notify.ts, NotifyContext
storeSyncs?(kind: 'question'): boolean;      // QS15; absent: no cause is ever told
```

`SheetService` gains the methods the source's spine calls pass through to (`doorSet`, `start`, `keys`, `stage`, a press's put), each bounded and never rejecting, in the manner of `ChannelsService`. `keys` answers from the reader's model: a `sent` entry whose state is `queued` is `queued`, and any other entry is the entry less its `key` and `state`, which is the record's verdict.

### The kind (`src/endpoint/question/`)

The status: `on` by QS2; `set` by QS12; `private` by QS8.

**`admit`**, in this order, the first that answers:

| what it finds | answer |
|---|---|
| the kind is off | refusal `switched-off` |
| `questionPressError` | refusal `malformed` |
| `Members.linked()` is false | wait (QS16) |
| `doorSet()` is `unknown` | wait |
| `doorSet()` is `earlier` | refusal `old-door`, detail `set-4` |
| otherwise | target `{ of: 'sheet', session: press.record }`; `stands()` true while `linked()` is true and the token is the one the kind last saw |

**`stage`**: for each image a line names, the source's `stage` with that name and the fetched file's path.

| the source's answer | `stage` answers |
|---|---|
| `staged` for every file, or `no-record` | `{ ok: true }` |
| `refused` (not the type its name says, or too large) | refusal `malformed`, detail `image` |
| `failed` | wait |

**`known`**: the source's `keys` for every line's key.

| what it finds | answer |
|---|---|
| the keeper `DoorContext.kept` names is private by the endpoint's record, read in the step of the call | refusal `switched-off`, detail `private` (QS16); nothing is asked of the source |
| `busy`, or `unreadable` | wait |
| `none`, or any line's key absent | null |
| every line's key listed | receipt `{ sheet: 'appended', lines }`, `verdicts` every line's key |

**`door`**: with no `DoorContext.kept`, or where the head lists no class for the press's device in that step, a wait; where the keeper `kept` names is private by the endpoint's record in that step, the refusal `switched-off` with the detail `private` (QS16). Otherwise one `put` of the press's lines, each with `by` and `press` added (QS10), judged on `kept`'s keeper and generation, at the admitted token.

| the door's run | `DoorAnswer` |
|---|---|
| exit 0, and standard output is the door's object naming the record asked, with one result for each line by key | receipt `appended` (QS13's evidence where `start` answers for `kept`'s keeper), `verdicts` every line's key |
| exit 0 with anything else on standard output | wait, logged once a press |
| exit 5, and standard output is the door's object naming the record asked, with its `fallback` | receipt `fell-back`, that `fallback` cut by `outcomeAsSeen(ctx.standing, …, 'own')` |
| exit 5 with anything else on standard output | wait, logged once a press |
| exit 3 | receipt `{ sheet: 'none' }` |
| exit 2 | by the source's `keys` for the record, asked after the run (QS11): `none`, or `empty`, receipt `{ sheet: 'none' }`; a record that holds something, refusal `malformed`, detail `door`; `busy` or `unreadable`, wait |
| exit 6, exit 75, exit 1, any other exit, a timeout, a run that did not start | wait |

**`verdict`** for one line: the source's `keys` for that key. `busy` or `unreadable`: null, since neither is evidence that the line is gone, and `'never'` retires a line for good. `none`: `'never'`. A read whose keeper is private or has no record at the endpoint: null (QS16). The key absent from a read: `'never'`. `queued`: null. A verdict: that object.

**The stamp** is QS9's. **`read`** is M3's.

### What a page is told, and the words proposed for it

The sheet's holder left the words to this child. They are a proposal: the cards are H7's to draw, and H7 takes its drawn states to ux-wave and the owner before it builds (the composite's H7 edge). What is fixed here is what a page can tell the cases apart by.

| what the page reads | what it means | words proposed |
|---|---|---|
| the refusal `old-door`, detail `set-4` | the Mac's sminos cannot take a press | "Not sent: sminos on ‹Mac› needs an update to take answers from here." |
| the receipt `appended` with `running: false`, and no verdict yet | the session is stopped, and nothing applies its lines until it runs | the components' words of today: delivered when this session next runs |
| the receipt `appended` with `running: true` and a `startSet` that is null or below 4, and no verdict yet | the line waits in the press file for a step that can apply it | "Queued · waits for this session's next start on ‹Mac›." |
| the receipt `appended`, any other evidence or none, and no verdict yet | queued, as from any surface | the components' words for a queued line |
| a line's verdict `stale` | the question changed since it was shown | the components' words for a stale answer, for a dismissal too |
| a line's verdict `closed` | answered, dismissed or withdrawn at the Mac first | F4's "Not applied: already answered at ‹Mac›" |
| the receipt `fell-back` | the conversation moved on to another session | the components' words for a sheet that fell back, the successor linked only where the receipt names it |
| the receipt `none` | the sheet is gone from the Mac | "Not sent: this sheet is no longer on ‹Mac›." |
| the refusal `switched-off`, detail `private` | the session was made private after the press | "Not sent: this session is private now. Answer it at ‹Mac›." |

### Test support

- `test/support/fake-sminos-cli.mjs`, the stand-in door every suite already names in `MAWS_SMINOS_CLI`, gains, with nothing of today's changed: `sheet version` and `sheet version --session` (what the set's `examples/door/version*.json` print), with a knob for an earlier door (exit 2, nothing printed), one for a probe that does not answer, and one for the set it names; a put whose lines carry `press` appended to `press.jsonl`, never to the inbox, with the door's `at`; a file it appends each run's arguments and standard input to; a second barrier, between its append and its print; and its staged outcome replayed for a press's lines as for the inbox's.
- `test/endpoint/store-hub.ts`, `store-rig.ts`, `store-press-rig.ts`: H2's double of the hub and its two rigs, which M3 and M4 drive with the question kind. A stand-in for `QuestionSource` over a scratch sminos home and for the endpoint's records, edited by the suite, gives the kind its inputs.
- The scene for M5 (`test/endpoint/question-machine.ts`): FV2's machine with the question's switch, a seeded sminos home, and sminos's side of RL10 restating the members the suite holds, as `test/endpoint/fleet-machine.ts` does.
- From H1 as landed: `apps/desk-hub/test/support/store-machine.ts` for M1, the scripted member, and the local runtime's store.

## Limits

Each is a staleness or a refusal the owner can see, accepted here with its reason; M5 writes each into `docs/tech-debt-tracker.md` with what would close it.

- **An answer's pictures and a long answer's text file are not on the hub** (QS6). The page shows a pending answer's text and how many pictures it carries. *Closes with:* an upload named by its hash in the record, which is the sheet's to give.
- **A sheet with more than 64 distinct reference bodies sends the first 64.** The rest are listed and have no body at the hub.
- **A reference's "changed since it was captured" mark is not on the copy** (QS5).
- **A private owner set past 32 sheets with a new question may raise no push for one of them,** and a machine with more than 16 private owner sets counts the largest 16 (QS8, the store's own bounds).
- **A sheet can be pushed twice for one question, in three rare cases.** *(a)* A question the owner was told of still waits, and a newer one is asked and answered at the Mac before the kind next reads, which takes an outage: the envelope's id rose, and the older question is announced again (QS7). The other choice misses a question, which is worse. *(b)* In a private session, an answer queued on the only waiting question and then taken back: the count went to zero, an owner set with no count is not listed, and the hub lets go of an id no list carries, so the same id is new on its return. *(c)* A session that turns private while its question waits: the public record's id and the private count's id are not one id. Each is one extra notification, to the session's owners alone. *Closes with:* for (b) and (c), the store letting a private id stand through a count of zero, which is the protocol's to allow.
- **At a reconnect, a question asked while the link was down can be announced by both roads** to an owner who has both an old phone page's subscription and the hosted site's. The older frame goes at the welcome, before this link's list of the kind is answered, so by the ruling it carries no cause and the older road pushes; the store then pushes for the record. An owner with one of the two subscriptions gets one push. It is in "Asked of others". *Closes with:* H9, which retires the old page's sheet notices.
- **A file staged for a press that the door then refuses stays in the record's `uploads/`** until the record is removed: nothing renames or removes an upload, and the door reads neither its name's stem nor its bytes.
- **A press whose record was removed reads `not-theirs` or `none`,** by whether sminos still reports the session: the standing check comes before the door.
- **A page reads that a line waits for its session's next start only from the receipt's evidence** (QS13), which is of the moment of the append and can be wrong after a reload of the plugin (C10's J7).
- **The kind's door set can be stale on a quiet machine:** the status says the set read at the last read, so after sminos is upgraded the page hides an answer that admission, which asks the door, would take, until a sheet next changes. FV2 accepted the same. *Closes with:* the installed sminos's token in the stamp, which needs it read outside the spine.
- **A session that comes, goes or changes hands costs the kind one read that sends nothing** (QS9).
- **A sheet whose keeper sminos has not reported is not on the hub** until it is (QS4).
- **Taking `MAWS_QUESTION_STORE` away after it was `1` leaves the machine's last copy at the hub** until the hub's thirty days of silence; `0` withdraws it (QS2).
- **The gate proves the press against a scripted door and a scripted step.** A real `sminos sheet put` taking a press's line from MAWS is first met when the switch is first turned on at a Mac, which is the sitting "Asked of others" names.
- **`FleetReader` derives "linked" by itself** (M3).

## Asked of others

Not this document's to decide; each with what it recommends.

- **When `QUESTION_STORE_DEFAULT_ON` turns `true`** (the composite's writer, and through them the owner). *Recommended:* at the sitting in which Fleet Web first mounts the sheet (its M7), on one Mac by `MAWS_QUESTION_STORE=1` first, with a real `sminos sheet put` seen to take a press there; the constant in the change that follows that sitting. Not before both hub deployments run M1 (QS1).
- **A third moment at which a question's notification can be doubled** (the composite's writer; the ruling that the cause is sent only where this kind's list was answered on the present link makes it): at a reconnect, for a question asked while the link was down, to an owner subscribed on both the old phone page and the hosted site (Limits). *Recommended:* accept it beside section 8's two, until H9. What would remove it is the notifier holding a question's frame at a welcome until the kind's first list of that link is answered or fails, which needs a signal the engine does not give and a new hold in the tally; it is not built here.
- **The hub's deploys after the first part lands** (the owner; staging first, as H1's were). The dispatching session puts them on the owner's board.
- **Whether the door should print an object on its exit 3 and exit 2 for a press's call** (the sheet's holder; it would change the set). *Recommended:* no. QS11's receipt does not need it, exit 2's two meanings are told apart by reading the record, and a set version for it costs more than it gives.
- **The words a card says** for an earlier door, a line that waits for its session's next start, a sheet that is gone and a session made private (the owner and ux-wave, through H7's drawn states). *Recommended:* the four sentences under Interfaces, "What a page is told".
- **An upload named by its hash** (the sheet's holder), which would let an answer's pictures be the store's bytes (Limits). *Recommended:* weigh it with C9, whose video is the same question.

## For the composite's writer

Sentences of the composite at the parent pin that this child's work makes false or incomplete, each with the replacement proposed. None is edited from here.

1. **H4, "A notice's id, for the build": "the ledger of what was pushed is kept by kind, notice and record, so an id need only be its own within one sheet".** True of the table's key and false of its test as H1 built it: `StoreNotices.holds` asked by kind and notice alone. *Proposed:* add "H4 makes the ledger's test for a known id its key's (`store-notices.ts`); until then a second sheet's `q1` would not be pushed."
2. **The same paragraph, "when several questions of one sheet are new at once it names the newest".** Incomplete: it does not say what the envelope carries when nothing is new. *Proposed:* "An envelope carries a notice while any question of the sheet waits: its id the id of the newest question the record ever asked, its line the newest waiting question's. So an older question that comes to be the newest one waiting is no news, an id never goes back, and a question asked and still waiting is announced even where a newer one was asked and answered before the machine next synced."
3. **Section 4, "The answer", "it is the door's own answer, word for word: the JSON object the door printed for the call", and Z3, "A door's verdict or receipt carried word for word".** For a sheet the door prints no object where it refused a line or found no sheet, and its printed word for a line is not an answer (the same section). *Proposed:* "For a sheet the receipt is the kind's object, made from the door's exit and what it printed: appended, fell back with the door's own `fallback`, or no such sheet, which is also what a door's refusal on a record that holds nothing means. A door that appended nothing because a line is no line is answered `malformed`, as a channel door's is. Each line's verdict is the record's own object, word for word."
4. **Section 6, "The machine sends only a number: how many such records wait"** (accepted by the composite's writer on 2026-12-05, with the sheet's holder content: it is what the older road counts). *Proposed:* add "For questions the number is of waiting questions, not of sheets, since that is the noun the page gives it; its notice ids are digests keyed by a secret the machine keeps, so the hub cannot match one to a session it knew while that session was public." And to the same section: "A press handed for a session that has turned private since is refused as switched off, and a verdict owed for one is held on the machine while it is private."
5. **Section 1's table, a question's bytes, "reference bodies, a question's video, pictures pasted into an answer", and section 10, "Bodies and pictures".** *Proposed:* "A sheet's record names its open questions' reference bodies, at most 64. A picture pasted into an answer goes down with its press and is named in its line by its hash; an answer's pictures and a long answer's text file are not copied up."
6. **Section 4, "so the page can say that a press waits for the session's next start".** It does not say what carries it. *Proposed:* "The machine asks once after the append and adds what it was told to the receipt, as evidence."
7. **Section 10, "The copy is the view of what can be acted on".** *Proposed:* add "A record that fell back says so and names no successor; a record this build cannot read is copied as that fact alone where its state names its keeper; a reference's changed mark is not copied."
8. **H4's edges and status.** *Proposed:* "It lands in two parts: the hub's (the guard and the ledger's test) first, deployed before any machine's switch is on; the machine's behind `MAWS_QUESTION_STORE`, off at landing." And in H4's acceptance, "The sheet's endpoint tests pass with no edit": add "the suites C10 wrote to hold the reader of before are changed with the reader, which H4 makes a reader of version 4."
9. **Z8 and section 8, "so the notification opens the sheet at that question (Z8's `?q=`)".** At the parent pin Fleet Web's worker opens the sheet with no `q`. *Proposed:* no change to the sentence; H4's M1 fills the field.
10. **Section 8, "Two limits are accepted", and acceptance 8.** A third moment exists and is not yet accepted: the reconnect in "Asked of others". *Proposed:* name it with the two, until H9. And one more cause of a second push, for a private session alone: a queued answer taken back, and a session turning private while its question waits (this document's Limits).
11. **Z6, the fourth target and #1052.** Nothing to change: H4 adds no target and no standing, and uses neither copy of the once-more rule directly.

For Fleet View's writer, through the dispatching session: FV1's M7 reads `QuestionBody`, `QuestionPressLine`, `QuestionPressBound` and `QuestionReceipt` from `src/shared/sheet/store.ts`; a question's record id is the storage session, as its document assumed; and the worker's `q` is M1's.

## Outcomes & Retrospective

Pending: written at finish, after the branch review.
