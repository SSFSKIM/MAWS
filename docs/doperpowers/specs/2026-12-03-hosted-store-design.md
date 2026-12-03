# The hosted store: tasks, questions and messages kept on the hub (2026-12-03)

> **Status:** a design put to the owner, not yet approved. Nothing here is dispatched, and no ticket is registered from it. **Parent:** root, the project's standing purpose (`docs/charter.md`), through three composites that each hand this unit one part: the Task Board (`docs/doperpowers/specs/2026-11-27-task-board-design.md` in the doperpowers repository, child B4), the question sheet (`docs/doperpowers/specs/2026-11-23-question-sheet-design.md`, children C6 and C9) and Fleet View (`docs/doperpowers/specs/2026-11-28-fleet-view-design.md` in doperpowers, Open question 3). **Level name:** the hosted store; its children are H0 to H9. **Replaces:** the relay design of the Task Board's B4 (`docs/doperpowers/specs/2026-12-03-task-board-b4-remote-design.md`, approved the same day and now superseded; it is kept for its facts about the hub, the endpoint and the push). **Consumes:** the Task Board's store, door and readers (its X1 to X3, the published set at version 7) and its components (X8); B7's files and frames as its execution document has them (`docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md` in doperpowers); the question sheet's record, door and view as C2, C6.1 and C8 left them; sminos's host store of what sessions sent their human; the remote layer (`docs/doperpowers/specs/2026-10-26-remote-layer-design.md`), its endpoint (`src/endpoint/`), its protocol package (`apps/org-protocol/`), the hub (`apps/desk-hub/`) and the phone's web app the hub serves today (`apps/desk-web/`; below, the old phone page). **Not this unit's:** Fleet Web, which is the hosted site, its shared UI package and its sign-in. They are Fleet View's, and this document says only what the store needs from them (section 12). Children dispatch per their grain hint, each carrying its section as its spec; each child's artifact opens by citing this document (path, child id, this document's pin).

## Purpose

The owner runs agent sessions on several machines and is often at none of them. A session that needs the owner puts a question on its sheet, assigns a task on the board, or sends a message. Today each of these lives on the machine it was made on. It is seen from elsewhere only through a live, sealed link to that machine, so a Mac that is asleep shows nothing, and a phone must open a link to each Mac before it can show a card.

After this unit the hub keeps a copy of all three for every machine. One hosted page shows every machine's tasks, questions and messages, a sleeping Mac's among them. The owner acts there with a sign-in and no gesture per act. Each act is recorded at the hub and handed to the machine it is for, which applies it through the same door every local surface uses. The agent is told as it is told today, by its own machine.

**How to see it working.** A session on a second Mac assigns a blocking task with a screen recording and stops. The Mac's lid is closed. The owner's phone shows one notification with the task's title. They open the hosted page, play the recording, type a note, press Done. The card says the act is sent and waiting for that Mac. Later the lid opens: within seconds the door applies the act, the session starts in the background with the board's notice, and the page shows the task under Closed. Thirty days later the task and its recording are gone from the hub, as they are from the Mac.

**What it must not be.**

- Not a second writer. The door on each machine stays the one writer of its records. The hub never applies an act and never judges one.
- Not something agents depend on. If the hub is down, sessions, doors and local surfaces work as they do today, and the page goes stale.
- Not an archive. The hub holds what a machine holds and no longer.
- Not a way for anyone but the owner's own signed-in devices to instruct an agent. The hub may read what it stores (the owner's ruling). It still cannot forge an act (section 5).
- Not three mechanisms. Tasks, questions and messages share one structure, which a fourth kind can join.

## What the owner ruled

All on 2026-12-03. The record of each is in the Fleet View composite, by its number there, with the owner's words.

| ruling | what it says |
|---|---|
| R18 | The hosted site is first-class. Every question and task is stored there. It replaces the Task Board's R33, under which the local page and the hosted page were equals. |
| R21 | The messages sessions send the owner are stored there too. Fleet Web is built before the MAWS app's fleet mode. |
| R22 | The hub can read what it stores. The store is an ordinary hosted service's behind the owner's login, not encrypted to the owner's devices. |
| R24 | "Hub stores, Mac applies." The hub keeps the full copy and serves the page while a Mac is asleep. An act is recorded at the hub and delivered to the Mac, whose door applies it once, by its key, and tells or wakes the session. Chosen over the hub being the only store. |
| R25 | "Sign-in only." No gesture per act and no window of acts, approving a tool run included. It replaces the per-act confirmation of the remote layer's `web` class. The owner was told that whoever holds a signed-in session can then instruct their agents. |
| R26 | Pictures and videos are stored on the hub too. That supersedes the sheet's rule that a video never leaves its machine, and it needs a rule for how long they are kept and how they are deleted. |
| R27 | One store design for tasks, questions and messages, written by the Task Board's holder with the sheet's holder and Fleet View's writer advising. Fleet View's writer owns the site, the UI package and the sign-in. |

The owner also said, on a network outage: "if internet is down than so is agents". So the store need not serve the page with no network; it must only never stop an agent.

## Open decisions (the owner's)

Each turns on taste or on facts only the owner holds. The design below is written on the recommended answer and marks where each stands. An answer that differs changes the sections named.

- **F1. What "signed in" means for an act.** *Recommended: a browser is added once from one of the owner's Macs, as the phone is paired today, and after that signing in is all it takes.* Each act is then signed, with no gesture, by a key that browser holds, and every Mac checks the signature itself. A lost phone is removed at any Mac, and from then no Mac takes its acts, whatever the hub says. *The other answer:* the account's sign-in alone, from any browser. Then a Mac takes the hub's word for who pressed, and a fault in the hub, or a stolen login, is enough to instruct an agent. The cost of the recommended answer is that a new browser cannot be added while the owner is away from every Mac. It is put with Fleet View's writer, who owns the sign-in. Sections 5 and 12.
- **F2. How long the hub keeps things.** *Recommended:* a closed task with its files for the 30 days its Mac keeps it; a question until it is answered, dismissed or withdrawn, and its files with it; a message for 30 days; the fate of an act for 7 days after its Mac answered; everything of a Mac the hub has not heard from for 30 days. A video is kept exactly as long as the task or question it is on. *Other answers:* a video dropped from the hub when its task closes, and shown at the Mac only after that; messages for 7 or 90 days. Section 7.
- **F3. Private sessions, and projects a Mac does not share with the org.** *Recommended:* a project the Mac does not relay is copied like any other, since the copy is shown to the owner alone and R18 says every question. A session marked private is not copied: its questions, tasks and messages stay on its Mac, and the page says only how many wait there. *Other answers:* copy private sessions too; or show nothing of them, not even a number. Section 6.
- **F4. The words for "pressed, the Mac not reached yet".** *Recommended:* "Sent · waiting for ‹Mac's name›". When an act lost to one made at the Mac meanwhile: "Not applied: already answered at ‹Mac's name›". The wording of the sheet's other states is already the owner's. Section 4.
- **F5. The local page.** *Recommended:* it stays as it is, with no new work, as the page of a Mac that has no hub; whether to retire it is asked again once the hosted page has carried both the board and the sheet for two weeks. *Other answers:* retire it when Fleet Web lands; or keep both first-class, which R18 already replaced. Section 14.
- **F6. What a notification says.** The hub can now read the text. *Recommended:* the task's title, the question's header or the message's first line, with the Mac's name. *The other answer:* as today, only that something waits. Section 8.
- **F7. Live prompts on the hosted page.** A permission prompt is not a sheet question: it is a session stopped on the engine's own prompt, and today it reaches the phone over the sealed link. *Recommended:* it becomes a fourth kind of the store, as a later child, so the page needs one transport and not two; the hub then reads the tool call a prompt shows. *Other answers:* the page keeps a sealed link to each Mac for prompts; or prompts are answered at a Mac or in the MAWS app only. It is Fleet View's to put, with its strip of live prompts. Section 11.

## Parent-Level Acceptance

The unit closes when each line holds, seen and not inferred. Lines 1 to 9 are first shown through the store's own interface, by a scripted client against the hub's local runner and a real `mawsd`; at the close they are seen on Fleet Web, on the owner's Macs and phone.

1. **A sleeping Mac.** With a Mac asleep, the hosted page shows its open and closed tasks, its sessions' open questions with their references, and the messages its sessions sent, each as of the Mac's last sync, with that time shown. A picture is drawn and a video plays.
2. **An act waits, then applies once.** A done with a note and a picture, an answer to a question, and a reply to a message, each pressed while the Mac is asleep, show as sent and waiting. When the Mac connects, each is applied by its door once and the session is told or woken as from a local surface. The page then shows what the door answered.
3. **Once.** An act delivered twice (a lost answer, a hub restarted mid-delivery, a Mac restarted mid-apply, a page reloaded) is applied once, and the page shows the door's first answer.
4. **A late act loses cleanly.** A question answered at the Mac, or a task revised there, while an act for it waited at the hub: the act is refused by the door, nothing changes on the Mac, and the page says it was not applied and why.
5. **Only the owner's devices.** An act that no listed device of the owner signed is applied by no Mac, also when it was written straight into the hub's store. A device removed from the org is refused from that moment at every Mac. (Under F1's other answer this line is dropped, and section 16 says what is lost.)
6. **Whose.** A machine's tasks are shown to that machine's owners alone, and a session's questions and messages to that session's owners alone. Any other member is sent nothing of them: no record, no count, no notification.
7. **Kept no longer than its Mac keeps it.** A question that is answered leaves the hub at the next sync. A task closed 30 days ago leaves the hub with its files whether or not its Mac is on. A record or a file removed on the Mac is removed from the hub. A Mac removed from the org leaves nothing. A session that turns private takes its copy with it.
8. **One notification.** A new blocking task, a new question and a new message each raise one notification on the owner's phone, sent by the hub, and never two: not after a restart of either side, a second sync, or a comment.
9. **The hub is not needed.** With the hub unreachable, every local surface and every session works as today. When it returns, the copy catches up with nothing doubled and nothing lost that the Mac still holds.
10. **Nothing in use changes.** Until the switch-over (H9), the phone's cards, the MAWS app's view of another Mac's sheet and the local page work as they did. A machine, an app, a page or a hub of before this unit, in any pairing with a newer one, is sent nothing it has not said it reads.

## Grounding Baseline

Read on MAWS `origin/master` at `69c94e54a` and doperpowers `origin/main` at `707376db1`, 2026-12-03. Each line was read in code unless it says otherwise.

- **The hub is one Worker with three kinds of object, and it has no place for bytes.** `Registry` (one an org), `Project` (one a project's log) and `Machine` (in two roles, the second the relay that holds a machine's socket) are all on SQLite storage. `apps/desk-hub/wrangler.jsonc` binds no bucket, no key-value namespace and no database. No route, object or table holds a question, a task or a message. A request's JSON body is at most 64 KiB, and a row at most 2 MB by the platform's limit as the hub's design read it.
- **The hub already stores content it can read.** A relayed project's log is kept as signed, unencrypted events, with no pruning found (`apps/desk-hub/src/objects/log-store.ts`). Listings carry a session's title and owners. So R22 extends what the hub reads; it is not the first content there.
- **A machine reaches the hub in two ways under one credential.** Its endpoint, which runs inside `mawsd`, holds one socket (RL1: text frames of at most 1 MiB, `apps/org-protocol/src/relay.ts`) and calls routes under `/machine/` over HTTP (`src/endpoint/hub-http.ts`), both under the machine's Access service token. The hub's welcome and the endpoint's hello each carry a list of capabilities. A heartbeat's answer confirms the frames sent before it.
- **`mawsd` is up whenever the owner is logged in; the spine is not.** `mawsd` is a LaunchAgent that restarts itself. The endpoint and its hub socket live in it and stay up while the machine is listed in the org. The spine, which holds the sheet service and the board service, is loaded on a command, an engine host's event or an endpoint's call, and released after ten quiet minutes (`src/mawsd/spine-seam.ts`). While it is released nothing reads the board. The sheet's records are watched from outside it by `src/mawsd/sheet-watch.ts`, which compares stamps, reads no record, and loads the spine on a difference.
- **The board is one file a machine, read through a command.** `tasks/state.json` is replaced whole under a lock, with a `seq` that rises at each change. The board's service runs `sminos task list --json` and `show --json` and hands lines to `sminos task act`. A task's files are `tasks/files/<sha256>.<ext>`: the id is the SHA-256 of the bytes. An image is at most 16 MiB and a video 64 MiB. A closed task is kept 30 days and then removed by the daemon's hourly duty, once every outcome was shown to its asker.
- **The board's door applies at once and remembers every key.** A line carries a UUID key. The first verdict is stored under it with a digest of the line, in the same write that applies the act, for as long as the task is kept; the same line again answers the same verdict, and a different line under a used key is refused. A done, a decline and a reopen name a revision and are refused `stale` when it moved. The door then tells the asker itself, through sminos, with the lock let go.
- **The sheet is one record a conversation, with an inbox.** `sheet/<storage session>/` holds `state.json`, written only by the step inside the engine's process, and `inbox.jsonl`, to which every surface appends through one door, `sminos sheet put`. A line carries a key, and its verdict is kept for the record's life. A record names its keeper and a keeper generation once a conversation has moved; a put names the pair it was judged for and exits 6 when they moved, and 5 when the record fell back. The door fills a line's `at`. A line's `by` is one of four values, and a line is a strict object (`src/shared/sheet/model.ts`). An answer's states are queued, accepted, delivered and not delivered, read from the record. A stopped terminal session is not started for an answer.
- **Messages to the owner are in a third store.** On a machine cut over to its endpoint, `sminos record` writes each message-tool call to `projects/<id>/host/<writer>.jsonl`, in the log's event shape with sequence numbers of its own. sminos sends each event up to the endpoint as an RL10 `host` message and, after a reconnect, each session's last 50 again. The endpoint journals them on the machine (at most 2,000 a project, 30 days) and tells the hub only that a session wrote. The text never reaches the hub. Both message tools are recorded, so a session MAWS runs is covered. (Read by Fleet View's writer in `sminos.py`, `sminos_uplink.py` and `src/endpoint/rl10/link.ts`, and taken from its grounding; not read again here.)
- **A device is a key the org's signed state lists, and that key signs.** `Device` in `apps/org-protocol/src/types.ts` has a class (`native-mac` or `web-cards`), a `channelPub`, and for the phone a passkey. The channel key is an ECDSA P-256 key made for `sign` and `verify` (`apps/org-protocol/src/keys.ts`); in a browser it is not extractable. A device enters the state only when a Mac signs a successor state, after the owner compared fingerprints (`apps/desk-web/src/cards/register.ts`). The remote layer designed a third class, `web`, which is in no code.
- **Today a Mac acts only on what a device signed.** An act arrives sealed in a channel, fresh within 60 seconds, and the phone's also carries a passkey assertion, which the endpoint checks (`src/endpoint/authorize.ts`, `step-up.ts`, `freshness.ts`). The hub verifies no assertion. Human sign-in at the hub is Cloudflare Access with a 30-day session, which the remote layer calls "admission to the hub only".
- **Private and unrelayed sessions never reach the hub today.** A session is listed only when it is not private and its project is relayed (`Listings.qualifies`, `src/endpoint/listings.ts`), and the count and the push go only for a listed session. The task store has no private mark: a task names its asking session, and privacy is that session's record.
- **A permission prompt is not a sheet question.** It is a broker item of a session MAWS runs, or a sminos request of a terminal session, and reaches the phone on the `cards` subscription beside the sheet (`src/endpoint/plane-a.ts`, `plane-b.ts`).
- **The hub pushes by itself already.** It holds the push key and the subscriptions (at most 20 a member, bound to an origin) and sends a payload of four keys with no text. It serves the phone's page with no content policy, from one origin, and has no guard against a write from a sibling site on its shared domain (`docs/tech-debt-tracker.md`, the entry on `Sec-Fetch-Site`).
- **Nothing of B4 was built.** Its six tickets are open and on hold. B7's sminos milestone is merged; its MAWS milestones are being built on their own branch. MAWS #994, a blocking task's title reaching members who do not own its machine through the attention feed, is open and is a fault in what is deployed.

## Design

Grades: a decision marked **[binding: reason]** is one only the whole picture could settle, and a child does not reopen it. Everything unmarked is advisory inheritance: a child may overturn it with evidence, saying so in its own document and listing the sentence for this document's writer.

### 1. The shape: one structure, three kinds

**For each machine the hub holds a copy, an inbox and the bytes, and nothing else of that machine's [binding: it is the one structure the three units share, and what every child is cut by].**

- The **copy** is the machine's records as the machine last sent them. The machine is the only writer of a record's copy. The hub keeps a record whole or not at all and changes nothing inside one.
- The **inbox** holds the owner's **presses**: one act each, recorded when it was pressed, handed to the machine when it can be reached, and closed by the machine's answer.
- The **bytes** are files named by the SHA-256 of their content.

A **kind** joins the store by saying five things. The engine on either side knows nothing more of a kind than these.

| | tasks | questions | messages |
|---|---|---|---|
| **a record is** | one task of the machine's board | one conversation's sheet, by its storage session, with its keeper and generation | one message a session sent the owner |
| **its reader on the machine** | the board's service (`sminos task list` and `show`, as JSON) | the sheet's service: the view of what can be acted on | the endpoint's journal of sminos's `host` messages |
| **how it is kept current** | replaced whole | replaced whole | added, never changed |
| **its bytes** | the task's files | reference bodies, a question's video, pictures pasted into an answer | none |
| **its door** | `sminos task act` | `sminos sheet put` | a keyed entrance for the owner's words, which sminos gains (H6) |
| **whose it is** | the machine's owners | the session's owners | the session's owners |
| **when it lapses** | 30 days after it closed, by its machine's rule | when the sheet is calm | 30 days after it was sent |

Two things the owner writes are not presses, because nothing on a machine can refuse them and no agent waits on them: the mark that a message was read (section 11) and a draft, which stays in the browser.

*Weighed and lost.* The hub as the only store: the owner chose against it (R24), and an act can be applied only where the door and the asker are. Changes sent as a log of operations: neither the board nor the sheet keeps one, and a log needs a position both sides agree on, which is the thing a restart loses. A copy for each kind built on its own: three inboxes, three rules for "once" and three deletions to get wrong.

### 2. What the hub holds, and where

- **A store object a machine.** A fourth kind of object, addressed by the machine's ref, on SQLite storage: the records, the inbox, the notices already pushed, the read marks, and for each of the machine's bytes which records name it. One object a machine keeps a machine's deletion one act and its size its own.
- **A record** is kept as an envelope and a body. The envelope is the part the hub reads: the kind, the id, a digest of the body, whose it is, when it lapses, the bytes it names, and a notice it may ask for (section 8). The body is the kind's own shape, which the hub stores and serves and does not read. A body too large for a row is kept with the bytes.
- **The bytes are in a bucket**, under the machine's ref and their SHA-256, served to a signed-in owner through the Worker with ranges, so a video can play as it loads. Each answer carries the type the machine read from the file's signature, tells the browser not to guess another, and is marked as a download for anything that is not an image or a video. The bucket is the hub's first, and making it is the owner's (Children, H1). *Weighed:* bytes cut into rows of the store object, which needs no setup. It lost because a 64 MiB video is then more than thirty rows read through one object's memory, with no ranges.
- **Nothing is shared between machines.** Equal bytes on two machines are kept twice. A shared copy would make one machine's deletion depend on another's records, and would tell a caller whether some other machine holds a file.

### 3. How a machine keeps the hub current

**The machine pushes what it holds; the hub asks for what it lacks [binding: it is what makes a restart, a lost answer and a hub that lost its data the same case].** There is no log of changes and no position to agree on.

For the two kinds whose records are replaced whole:

1. The machine sends a **list**: every record it holds of the kind, each as its id and its digest, with a counter that only rises and an epoch that changes if the counter is ever lost.
2. The hub drops a list that is not newer than the last it took. It removes every copy the list does not name. It answers which records it lacks or holds under another digest.
3. The machine sends each of those, envelope and body. The hub answers which of the record's bytes it lacks, and the machine sends them. The hub checks each file's hash as it arrives.
4. **A record is shown only when it is whole.** Until its body and every file it names have arrived, the page shows the record as it was, or not yet.

Messages are added and never changed, so they go as they come: the machine sends each new one with its writer and sequence number, the hub keeps each pair once, and the machine keeps, for each writer, how far the hub has confirmed.

**What starts a sync.** A change of the board's stamp or of a sheet record's stamp, seen from outside the spine as the sheet's watch does today (the same pass, which then also follows the board's one file); the link to the hub coming up; a slow pass every few minutes for what changes with no write, such as an asking session stopping; and the hub asking for one, which it does when it holds nothing for a machine that says it syncs. A difference loads the spine, since the readers are its services, and wakes no engine host.

**Where it runs.** In the endpoint, inside `mawsd`, over HTTP under the machine's own credential: a list, a record and a file each have a size a socket frame cannot carry. The socket gains one small frame in each direction, a nudge that says "ask" and carries nothing of a record. The hub says in its welcome that it keeps a store, and a machine sends nothing to a hub that has not; the hub says so only once its Registry runs the code that reads a machine's owners for it, since one deploy brings the hub's parts up at different moments.

**A machine that is off** sends nothing, and its copy stands as it was, with the time of its last sync. **A machine that restarts** sends its list; if it lost its counter it sends a new epoch, and the hub takes the list as the newest. **A hub that lost a machine's copy** asks, and gets everything. **A board that is switched off** sends an empty list, and the hub holds nothing of it.

**Size.** A record larger than the hub takes (the bound is H0's to fix; a task's comments have no bound on their number) arrives as a stub: its id, its title or header, its state, and a line that says it is too large to show here. No act is offered on a stub, since nothing of it was read.

### 4. A press: from the page to the door and back

**A press is the owner's act, exactly as the door will take it, with what the owner was shown [binding: it is what keeps the door the only judge, and what lets an act wait for days and still be safe to apply].** It says:

- a **key**, which the surface makes at the press. It is the key the door applies the act under;
- the machine, the kind and the record;
- the **lines** for the door. One Send of a sheet is one press of up to fifty lines, each with its own key, appended together as today;
- the **bound**: what the owner was shown. For a task, its revision. For a question, its id, its revision and its digest, with the record's keeper and generation. The door or the machine's check refuses a press whose bound no longer holds, so a late press loses;
- the bytes it brings, by their hash. The page sends a pasted picture to the hub first;
- who pressed, on which device, and when; and that device's signature over all of it (section 5).

**Its states at the hub** are three, and the hub moves a press between them and never judges it:

| state | what it means | what the page may do |
|---|---|---|
| **waiting** | recorded; the machine has not been handed it | show "Sent · waiting for ‹Mac›" (F4); cancel it |
| **handed** | the machine asked for its presses and was given this one | show the same words; no cancel |
| **answered** | the machine said what became of it | show the answer, for 7 days |

A press is made `handed` in the same step that gives it out, so a cancel and a delivery can never both win. To take back an answer that was handed, the owner presses the sheet's own Take back, which is a press of its own, as from every surface.

**The road.** The hub nudges the machine when a press arrives and when the machine's link comes up. The machine asks for its presses and is given every one not yet answered, in the order they were pressed. For each one it checks the press (section 5), fetches the bytes it names and checks their hashes, stages them through the kind's own command, and runs the door. It then sends the hub the answer, and asks again until none is left.

**The answer** is one of two things. Where the door ran, it is the door's own verdict, word for word (`applied`, `stale`, `closed`, `open`, `unknown`, a refusal with its reason; for a sheet, each line's state, or that the record moved or fell back). Where the machine refused the press before the door, it is that refusal: not proven (the signature, or a device that is no longer listed), not theirs (the member no longer owns the machine or the session), read-only, switched off, a file missing, or too old (below). Where the door could not answer (busy, timed out, the spine yielded), there is no answer yet: the press stays handed and is tried again.

**Once.** The same press handed twice runs the door twice under the same key, and the door answers its first verdict the second time. That holds for the board's door as long as the task is kept, and for the sheet's as long as the record lives. For the kinds whose door sminos gains (a reply, a channel act) the key must be remembered at least as long as a press can arrive, so **a machine refuses a press signed more than 30 days ago**, and a door remembers a key for longer than that. That bound is also the hub's: it is the time after which a silent machine's copy and inbox are removed (section 7).

**The time of an act is when it was pressed.** The door stamps an act when it applies it, so an answer pressed at nine and applied at two would read two, and the sheet's envelope tells the agent an answer's age. So a press carries the time the hub recorded it, and the door keeps it beside its own. That is a field both published sets gain (H6); a machine sends it only to a door whose set knows it.

**After the answer.** What the act did is in the record, and reaches the page as the copy's next sync, not through the press: a task under Closed, an answer accepted and then delivered. The press's own answer is what the page needs when nothing changed, to say why.

### 5. What a machine checks (the new rule)

Today a machine acts on an act a device signed and sealed to it within the last minute, and the phone's also proves a gesture. A press cannot be sealed to a machine that is asleep, and R25 removes the gesture. So:

**A machine applies a press as the act, or the words, of the member it names when all of these hold, and never otherwise [binding: it changes the remote layer's rule for who may act and whose words are the owner's, and it holds only across the device's key, the org's state, the hub's inbox and the door together].**

1. The press is signed by a device the org's state lists for that member, as the machine itself reads that state. The device's class is one that may press: the MAWS app, and the hosted site's class (the remote layer's `web`, without the per-act confirmation R25 removed).
2. The member has, as the machine reads it at that moment, the standing the act needs: an owner of the machine for a task; an owner of the session for a question; one who may converse with the session for a reply.
3. The machine is not set read-only, and the kind is switched on there.
4. The press was signed no more than 30 days ago, and its bound holds.

No gesture is asked, for any act, an approval among them (R25). No freshness window is asked: the key, applied once by the door, is what stands against a press sent twice.

**What this keeps of the remote layer.** Its rule that authority comes from a device's key and never from the hub's sign-in stands. The hub still cannot forge an act, alter one, or have one applied twice. A person's words still reach a session as the owner's only when a device of a member who may converse with it signed them; what is new is that the signature rides a stored press and not a live sealed channel, and that the hosted site's class may sign words and approvals with no gesture.

**What it gives up.** The hub can read every record and every press it stores (R22). Code the hub serves to a signed-in browser can use that browser's key, so whoever controls what the hub serves can press as the owner; the gesture was the defence against exactly that, and the owner chose to drop it. And the hub can show the owner a record other than the one the machine holds: the bound then refuses the press, unless the code that computes the bound is also not the owner's.

**Under F1's other answer** (the account's sign-in alone) item 1 becomes "the hub's link named the member". Everything else in this document stands, and section 16 says what is then trusted.

### 6. Whose record, and what stays off the hub

- **A machine's tasks are its owners' alone [binding: the Task Board's writer's ruling of 2026-12-03, carried over from B4].** A session's questions and messages are that session's owners' (the floor the phone's class has for a sheet today).
- **The rule is enforced twice.** The hub serves a record, counts it and pushes for it only to a member the rule names: for a task it reads the machine's owners from the org's state and its certificates, by the functions the endpoint uses; for a question or a message it reads the owners the machine wrote on the envelope. The machine checks again when a press arrives. The hub's check is what keeps a record from a member who should not read it, and there the hub is trusted (R22).
- **Every place a record leaves the hub is held to it, not only the route that lists.** The list, one record, a file, a count, a notification, a message on the page's socket, and a press's answer. H1 tests each with a member who holds everything but ownership.
- **A private session stays on its machine (F3, as recommended).** Its sheet, its messages and the tasks it asked for are not sent. For each kind the machine sends one number, how many such records wait, so that nothing waiting is invisible; the page says "2 more on ‹Mac›, from private sessions" and a blocking one is pushed with no title. A session that turns private takes its copy with it at the next sync. A task whose asking session's privacy the machine cannot read is treated as private.
- **A project the machine does not relay is copied like any other (F3).** Relaying is about sharing a project's log with the org. The copy is shown to its owner alone.

### 7. How long things are kept, and deletion

**The hub keeps nothing a machine has dropped, and nothing longer than the machine would [binding: R26 asks for the rule, and it spans the three kinds' own lifetimes, the bucket and a machine that never comes back].**

| what | kept until |
|---|---|
| an open task, with its files | it closes |
| a closed task, with its history and files | 30 days after it closed, which is its machine's rule |
| a sheet | it is calm: no open question, nothing queued, accepted or not delivered still to show |
| a reference's body, a question's video | its question leaves the sheet |
| a message | 30 days after it was sent |
| a press | 7 days after it was answered; or until it is cancelled |
| a file no record names (one pasted and never sent, one a revise replaced) | one day |
| everything of a machine | 30 days after its last sync; at once when the machine leaves the org |

- **Deletion follows the machine.** A record absent from a machine's list is removed, and a file no remaining record names is removed after its day. So a withdrawal, a detached file, a removed sheet and a session turned private each reach the hub at the next sync, which is seconds while the machine is on.
- **Deletion does not wait for the machine.** Each envelope says when its record lapses, where the machine knows it (a closed task's 30 days, a message's). The hub removes it then, by its own clock, whether or not the machine is on.
- **A silent machine.** A machine the hub has not heard from for 30 days loses its copy and its waiting presses, and the page says so. When it returns it sends everything again. This is what bounds how long a screen recording can sit on the hub with no machine behind it.
- **A video is kept as its record is (F2).** No shorter rule of its own: one rule is easier to state and to prove than two.

**A video's safety argument changes.** The sheet's composite lets a video be captured outside Read because its copy "crosses no channel". Under R26 it does. Every decision a Read of the path would get still gates the capture; what is lost is that a screen recording which shows a secret now sits on the hub for as long as its question is open. No guard reads pixels, for an image today either. This is said to the owner and not built around.

### 8. Notices and push

**The machine decides what deserves a notification; the hub sends each once [binding: it replaces B4's count and push number, and the "once" spans a machine's restart, a second sync and the hub's own failure].**

- An envelope may carry a **notice**: an id that is the same every time the machine sends that record for the same cause, and which kind of thing it is. The hub keeps the ids it has pushed for, for as long as it keeps the record, and pushes for an id it has not seen, to the members the record is for.
- **What a notice stands for** is each kind's own rule, unchanged: a task that comes to wait as blocking (assigned blocking, revised to blocking, reopened by its asker; not the owner's own reopen, a comment or a restart); a question newly counted; a message newly written.
- **The first sync of a machine** carries no notices: what was already waiting is not announced.
- **What it says (F6).** The hub can read the envelope, so the notification carries a short line the machine put there for it (a task's title, a question's header, a message's first line) and the machine's name. It opens the record on the hosted page.
- **One notice, one origin.** A push subscription belongs to an origin, and Fleet Web is a new one, so a phone subscribed at both would be told twice. A member who has a subscription at the hosted site is pushed there and not at the old phone page for these kinds.
- **What is promised** is at most one push sent for a notice, not one notification seen. The hub writes an id down before it sends, so a failure between the two loses that push and never doubles it.
- The hub's 90-second rule, which holds back a push from a member whose page is on screen, is not applied to a store's notice. It is not applied to the machine's `notify` today either, and a page on screen is seldom showing the record that is new.

The session-count frame the sheet rides today (`notify`) stays as it is for the old phone page until that page's cards retire (H9).

### 9. Tasks

- **The copy is the whole board**: every open task and every closed one its machine still lists, each as `show` gives it, with its comments, its outcomes and the owner's reopens. So the hosted page has the Closed tab, a closed task's history and Reopen. The Task Board's R32, which held the phone to open tasks, was a bound on a page the endpoint did not trust to read; R18 asks for the full board, and the class that reads it is now the hub's own.
- **What the reader computes at each read** (the asking session's state, whether its machine wakes a session MAWS runs) is in the copy as of the sync. A card offers the wake choice from it, and the door resolves the target when it applies the line, as from every surface.
- **One record for the board itself**: whether it is on, the set's version the machine's door takes, whether the machine is read-only, and the private count. A card offers an act only where this record says the door takes it.
- **Files.** A task's files are the store's bytes under the ids they already have. The owner attaches from the page: the bytes go to the hub, the press names them, and the machine stages each through `sminos task stage`, whose answer is the same id, before it runs the door. Reading and staging on the machine are B7's service's; this unit adds no second reader of the files.
- **Seen.** Opening a card sends a `seen` as a press of its own. It cannot be refused for a reason the owner cares about, so the page clears "Updated" at once.
- **A block of HTML** is text in the task's body. It needs nothing of the store. Its frame, on an origin of its own, is the site's (section 12).

### 10. Questions

What a question has that a task does not:

- **A live reader.** The door only appends; the step inside the engine applies and delivers. So a press's answer is the door's (queued, or each line's verdict where the bridge answered in time), and the rest of an answer's life (accepted, delivered, not delivered) is the record's and reaches the page with the copy. The page shows one more state before all of them: sent, waiting for the Mac (F4). A stopped terminal session is still not started for an answer; the card says it will be delivered when the session next runs, as today.
- **The copy is the view of what can be acted on**, the one the sheet's remote surfaces read today: open questions in the sheet's order, what is queued on each, the outcomes pending delivery. It holds no closed question and no history, which is the sheet's own rule ("the transcript is the record"). The sealed link's page size and its stubs do not apply; section 3's stub does.
- **A digest for each question, sent by the machine.** The bound names it, so a dismissal, whose line has no revision, cannot land on a question rewritten since it was shown.
- **A conversation that moved.** A record is copied under its storage session with its keeper and generation. A press names the pair it was shown. The endpoint judges the newer pair as it does for a put today, and the door's "moved" and "fell back" come back as the press's answer; the copy's next sync shows the sheet under its new keeper, with the draft kept by the components.
- **A Send is one press.** Its lines are appended together under one lock, as today. A Take back of an answer still waiting at the hub cancels the press; of one already handed, it is a retract line.
- **Bodies and pictures.** A reference's body and a question's video are the store's bytes, sent with the record (R22 and R26 retire "a body stays off the hub"). A picture pasted into an answer goes to the hub, then to the machine, which saves it where the door expects an upload.
- **The record's schema is closed**, so a press needs a new version of the sheet's published set: a fifth value of a line's `by`, and the time it was pressed. Until a machine's door knows that version, the machine sends such a line as the phone's is sent today.
- **The log's copy.** On a machine cut over to its endpoint, a question's text no longer enters the project log the hub keeps. Where it still does, the store is a second copy of it, with a shorter life.

**Live prompts (F7).** A permission prompt needs its session running and its machine awake, so the store's reach to a sleeping Mac buys it nothing. What the store would buy is one transport for the page. As a kind it fits the structure as it stands: the record is the pending request as its card shows it, its door is the answer the endpoint takes today, it lapses when the request settles. It is H10, conditional on the owner's answer, and until then the old phone page keeps answering prompts.

### 11. Messages, and acts that have no record

- **A record is one message**: its project, its session, who sent it, its text, its time and the tool call it came from. The page groups them by thread from what the project logs already tell it; the store keeps no thread, channel or summary. A session MAWS runs is no thread, and its messages are listed under its project.
- **The read mark is the hub's own.** For each member and each session, the hub keeps how far that member has read. It only moves forward, so two surfaces can never disagree for longer than a request. The hosted page writes it, and so does the MAWS app when a message is read there or arrives while its session is on screen. No machine is asked: it is the owner's state about their own reading. This settles Fleet View's Open question 2.
- **A reply is a press.** Its door is a keyed entrance sminos gains for the owner's words to a session (H6): it applies a key once, and its answer says whether the session was running, was woken, or holds the message and why, which the page shows.
- **A message that is missed.** sminos sends a session's last 50 again after a reconnect. A machine whose `mawsd` was down while one session sent more than 50 has lost the earlier ones for the hub, as its own journal has today.
- **A channel act** (add a thread, drop one, pin a machine, retire a thread) is a press that names no record. It rides the inbox to the machine that must carry it out, and its door is Fleet View's sminos work. The store carries it and knows nothing of it.

### 12. What the store needs from the site and the sign-in

The site, its look and its sign-in are Fleet View's. The store needs these of them:

- **Who is asking.** For every read: the member, as the hub already resolves it from the sign-in. *Recommended:* the hub also holds the signed-in session to one listed device, so that removing a device stops its reads as well as its presses.
- **A device that signs.** For every press: a device the org's state lists for the member, of a class that may press, holding a key that signs with no gesture (F1). The class is the remote layer's `web`, which enters the protocol package with this unit (H0).
- **How a device is revoked.** By the org's state, as today: a Mac signs a successor that no longer lists it. Every machine then refuses its presses at its next read of the state, and the hub drops its sessions and its push subscriptions.
- **The store's routes on the site's own origin**, or an explicit list of the origins that may call them, and the guard against a write from a sibling site, which the hub's holder builds. A press cannot be forged by such a site, since it cannot sign; a cancel, a read mark and an upload could be.
- **A host for the components.** The board's and the sheet's views mount in the site with a host that reads the copy, sends a press and reads its fate, and reads and sends bytes (H7 says what the components ask of a host).
- **An origin for frames.** A block of HTML runs in a frame on a host of its own, as B4's document found for the phone: a second small Worker that serves one static document under B7's policy, to which the page hands the block in the browser. Nothing of a record is sent to it.
- **A service worker that reads the store's notice**, and one push subscription a browser at the site's origin.
- **A narrow layout early.** The board's and the sheet's components already draw in a narrow column. The owner's first use of this unit is a phone, so the site should mount the two before its own fleet view has a phone layout.

### 13. What the MAWS app reads

- **Its own machine: as today**, from the machine's services and through its door. Nothing local goes through the hub.
- **Another machine: the store**, by the same routes as the hosted page, signing its presses with its device's key. One path for every surface that is not at the record's machine, so the app shows a sleeping Mac's board too, and "once" has one meaning.
- This re-scopes B4's app child (H8) and replaces the link the app uses for another Mac's sheet (C6.2), which stays until H8 lands. It comes after Fleet Web, by R21.
- The app's one notice for a new blocking task on another machine (the Task Board's R30) is raised from the store's changes.

### 14. The local page

Under R18 the hosted page is the first-class one. As recommended in F5, the local page stays as it is: the page of a Mac that has no hub, and of a day the hub is down. It gets no work of its own after B7 and the sheet's C9, and it keeps drawing whatever the shared components draw. A terminal's line names the hosted address where the machine syncs and the session is not private, and the local page otherwise. Whether to retire it is the owner's, asked again at H9.

### 15. What fails, and what then

| what | what happens |
|---|---|
| the hub is down | sessions, doors, the app and the local page work. Syncs and answers are retried with a backoff. The page is stale or unreachable. |
| a machine is asleep or off | its copy stands, with its time. Presses wait. Nothing can wake a Mac from the hub. |
| the machine's link drops while a press is being applied | the press stays handed. On the next link it is handed again, and the door answers what it first answered. |
| the hub restarts between recording a press and handing it | the press is in storage, and is handed at the next ask. |
| the door is busy or times out | no answer is sent. The machine tries the press again. |
| a file the press names is not at the hub | the machine answers "a file missing". The page offers to attach again, as a new press. |
| the owner acts at the Mac while a press waits | the door refuses the press as `stale` or `closed`. The page says so. |
| the hub loses a machine's copy | it asks, and the machine sends everything. Presses already answered are not handed again. |
| a deploy brings the hub's parts up at different moments | the store is said in the welcome only when every part answers; until then a machine sends nothing. |

### 16. What is trusted, and the limits

Said plainly, for the owner's approval.

- **The hub, and its host, can read everything in the store**: every task's text and files, every open question with its references, every message, every press, and every screen recording an agent attached. R22 and R26.
- **Whoever can use a signed-in browser of the owner's can instruct the owner's agents**, a tool approval among it, with no further check. That is: someone holding the unlocked phone, and whoever controls the code the hub serves to it. R25.
- **Under F1 as recommended, no one else can.** Not a stolen login alone, not a fault in the hub's own checks, not another member, not another enrolled machine: none of them holds a listed device's key, and each Mac checks for itself.
- **Under F1's other answer, those are trusted too**: any of them could write a press a Mac would apply. The hub then stands between the internet and a session that runs commands.
- **A copy is as old as its last sync.** The page shows that time. The asker's state on a card can be minutes old; the door decides on the present one.
- **A press can wait for days.** It is then applied as the owner pressed it, if its bound still holds, with the time it was pressed. A waiting press can be cancelled.
- **A message, or an act's note, that holds a secret is on the hub** for its 30 days.
- **At most one push is sent for a notice**, and a failure can lose it.

### 17. Delegated unknowns

Each with the move that resolves it.

- **Whether a notice's id can be read from a task alone** (the revision at which it came to wait as blocking), or whether the machine must keep what it has announced, as the sheet's tally does. H3 reads the reader's output for it.
- **The bound on a record's size, and on a list's**, against the platform's limits as they are on the day. H0 fixes them from a measurement on the hub's local runner.
- **Whether a browser's key that cannot be extracted survives what a phone's browser does to a site's storage**, and what the owner then does. Fleet View's sign-in; it bears on F1.
- **What the bucket and the store object cost** at the owner's volume. H1 states it from the platform's prices before the owner makes the bucket.
- **How a reply is keyed in sminos**, and for how long. H6.

## Children

### H0: The store's contracts — plan (MAWS, `apps/org-protocol/`)

- **Purpose:** fix, as types, guards and fixtures, every shape two sides must agree on, so that the hub and the machine are built against the same files and not against each other.
- **Acceptance:** the package holds, each with fixtures and a guard that refuses a key it does not know: the envelope; the list and its answer; the press with its signing input, and the `web` class; the answer to a press, with the refusals before the door; the notice; the two nudge frames and the capability names. A press signed in a browser's WebCrypto verifies in Node and in the Worker. The bounds of section 17 are stated from a measurement.
- **Edges:** blocks H1, H2. Its shapes go to the hub's holder and the sheet's holder before it is merged.
- **Contracts:** owns Z1, Z2, Z3.
- **Design inheritance:** sections 1, 3, 4 and 5 (binding where marked); section 8's notice.
- **Required:** required.
- **Status:** not-dispatched; dispatchable on approval.

### H1: The hub keeps the store — plan (MAWS, `apps/desk-hub/`)

- **Purpose:** the store object, the bucket, the routes a machine calls and the routes a member calls, the inbox, the lapses and deletions, and the push.
- **Acceptance:** against the local runner, with a scripted machine and a scripted member: a list, records and files go up and are served whole or not at all; a list that omits a record removes it and, a day on, its files; a lapse removes a record with no machine connected; a press is recorded, handed once it is asked for, never both cancelled and handed, and closed by an answer; a notice is pushed once across a restart; a member who is not an owner is sent nothing at any of section 6's places; a silent machine's copy goes at 30 days and a removed machine's at once.
- **Edges:** blocked-by H0; external: the guard against a sibling site's write (the hub's holder builds it) before any member route that writes is deployed; external: the owner makes the bucket, for production and for staging, and runs the deploy. Blocks H3, H4, H5.
- **Contracts:** Z1 to Z5.
- **Design inheritance:** sections 2, 3, 6, 7, 8 and 15.
- **Required:** required.
- **Status:** not-dispatched; blocked-by H0.

### H2: A machine syncs and applies — plan (MAWS, `src/endpoint/`, `src/mawsd/`)

- **Purpose:** the part of the machine that knows no kind: the watch from outside the spine, the sync, the asking for presses, the check of section 5, the fetch of a press's bytes, the record of what was answered, and the switch.
- **Acceptance:** with a kind made for the test: a change on disk reaches the hub with the spine released; a restart, a lost counter and a hub that lost the copy each end with the hub holding what the machine holds; a press with no valid signature, from a removed device, from a member with no standing, on a read-only machine and one signed 31 days ago is each refused before the door, with its reason; a press handed twice runs the door twice under one key; nothing is sent to a hub that did not say it keeps a store.
- **Edges:** blocked-by H0. Blocks H3, H4, H5. It shares the watch with the sheet's and asks its holder.
- **Contracts:** Z1, Z2, Z3, Z6.
- **Design inheritance:** sections 3, 4, 5 and 15.
- **Required:** required.
- **Status:** not-dispatched; blocked-by H0.

### H3: Tasks through the store — plan (MAWS)

- **Purpose:** the board as a kind: its records from the board's service, its files, its presses into `sminos task act`, its notice, the board's own record and the private count.
- **Acceptance:** acceptance 1 to 4 and 7 to 9 for a task, through the store's interface: a blocking task assigned on a machine with nothing open is on the hub with its files and raises one push; a done with a note and a picture pressed while `mawsd` is stopped is applied once when it starts, and the asker is told; a closed task is reopened from the copy; a task of a private session is counted and not sent.
- **Edges:** blocked-by H1, H2; blocked-by H6's tasks gate for the pressed time (it lands without it and takes it when it comes); files wait for B7's MAWS milestones landed whole; MAWS #994 lands on its own, ahead.
- **Contracts:** Z1 to Z6.
- **Design inheritance:** sections 6 to 9.
- **Required:** required.
- **Status:** not-dispatched.

### H4: Questions through the store — plan (MAWS; built with the sheet's holder)

- **Purpose:** the sheet as a kind: the view as the record, a digest for each question, bodies and a video as bytes, a Send as one press through `sminos sheet put` as a third origin beside the app's and the phone's, the keeper and generation, and the private rule.
- **Acceptance:** acceptance 1 to 4 and 7 to 9 for a question: one asked in a terminal session on a quiet machine is on the hub with its reference's body and raises one push; a Send of three answers pressed while the machine is off is appended as one batch when it returns and reads queued, then accepted, then delivered on the copy; an answer to a question rewritten or answered meanwhile is refused and said so; a press shown before a conversation moved is judged on the new keeper; an answered question leaves the hub. The sheet's endpoint tests pass with no edit.
- **Edges:** blocked-by H1, H2; blocked-by H6's sheet gate for a line's `by` and its pressed time. A video waits for the sheet's C9 as its holder rewrites it.
- **Contracts:** Z1 to Z6.
- **Design inheritance:** sections 6 to 8 and 10.
- **Required:** required.
- **Status:** not-dispatched.

### H5: Messages through the store — plan (MAWS)

- **Purpose:** messages as a kind: each `host` message of kind `message` sent up once, the read mark, and a reply as a press.
- **Acceptance:** a message from a terminal session and one from a session MAWS runs are on the hub and each raises one push; a mark written by one surface is read by another; a reply pressed while the machine is off wakes the stopped thread once when it returns, or shows that it is held and why; a private session's messages are not sent.
- **Edges:** blocked-by H1, H2; blocked-by H6's words gate for the reply.
- **Contracts:** Z1 to Z6.
- **Design inheritance:** sections 6 to 8 and 11.
- **Required:** required.
- **Status:** not-dispatched.

### H6: sminos takes a press — plan (doperpowers; each gate is its composite's writer's to rule)

- **Purpose:** the three changes a press needs of sminos.
- **Acceptance, by gate:** *G-sheet (required):* the sheet's published set gains a line's fifth `by` and its pressed time, with what each mix of old and new sminos and MAWS does. *G-tasks (required):* the Task Board's set gains the pressed time on the owner's lines. *G-words (required for H5):* a keyed entrance for the owner's words to a session, which applies a key once, remembers it longer than 30 days, and answers whether the session ran, was woken or holds the message and why.
- **Edges:** blocks H3, H4 (for the fields) and H5 (for the reply). Nothing of it waits on this unit's other children.
- **Contracts:** Z6.
- **Design inheritance:** section 4 ("The time of an act", "Once"); sections 10 and 11.
- **Required:** per gate, above.
- **Status:** not-dispatched; goes to the two composites' writers and to Fleet View's writer with this document.

### H7: The components take a store's host — plan (MAWS, the shared components)

- **Purpose:** what the board's and the sheet's components need to be drawn from a copy: a task keyed by its machine and its id; one list across machines with a machine filter (the Task Board's R29); a machine's part marked with the time of its copy; a press's three states and its refusals on a card; the stub; and what a host must give for bytes.
- **Acceptance:** from fixtures, with a host made for the test: tasks of two machines with equal ids are kept apart; a waiting press shows F4's words and a cancel, and a handed one no cancel; a refused press shows its reason and the card as it now reads; a part whose copy is an hour old says so. The local page and the app draw as before.
- **Edges:** blocked-by H0 (the answer's shape); waits for B7 landed whole, since both change the card and its host; the drawn states go to ux-wave and to the owner before it builds. Blocks Fleet Web's mounting and H8.
- **Contracts:** Z7. It changes the Task Board's X8 in place, and the sheet's host likewise.
- **Design inheritance:** sections 4, 9 and 10. It takes over what B4.0 was to build.
- **Required:** required.
- **Status:** not-dispatched (deliberately after B7).

### H8: The MAWS app reads the store for other machines — plan (MAWS; with ux-wave's consent)

- **Purpose:** the app shows another machine's board, sheets and messages from the store and acts through it, in place of a link to that machine.
- **Acceptance:** with a second machine asleep, the app's Tasks page lists its tasks beside this machine's, and a done pressed there is applied when it wakes; a question of a session there is answered the same way; this machine's own records never go through the hub; one notice is raised for a new blocking task on another machine.
- **Edges:** blocked-by H3, H4, H7; after Fleet Web (R21). It keeps the conditions ux-wave gave B4's app child.
- **Contracts:** Z2, Z4, Z7.
- **Design inheritance:** section 13.
- **Required:** required.
- **Status:** not-dispatched (deliberately late).

### H9: The switch-over, and what retires — decomposing run at dispatch

- **Purpose:** move what sessions and people are pointed at to the hosted page, and remove what the old path alone needed.
- **Acceptance (coarse):** a session under SSH takes the sheet where its machine syncs and it is not private, and its terminal's line opens the hosted page; the old phone page's sheet cards, its per-act assertion and the endpoint rows that served only them are gone, with their tests; the remote layer's document says what this unit made false; the owner has answered F5 again.
- **Edges:** blocked-by H3, H4, H5 and external: Fleet Web carrying the board and the sheet, seen by the owner on a phone. It changes what a session takes, so it lands last, as the sheet's C6.4 did.
- **Contracts:** Z8.
- **Design inheritance:** sections 12 and 14; "What becomes of B4, C6 and C9".
- **Required:** required.
- **Status:** not-dispatched (deliberately late).

### H10: Live prompts as a kind — plan, conditional

- **Purpose:** a session's pending prompt as a record, and its answer as a press (section 10, F7).
- **Edges:** conditional-on the owner's answer to F7; blocked-by H1, H2.
- **Required:** conditional.
- **Status:** conditional.

## Cross-Child Contracts

- **Z1 · The record and the sync.** The envelope's fields; the list, its counter and its epoch; the hub's answers; "whole or not shown"; the stub; how messages are added and confirmed. *Owner:* H0. *Binds:* H1, H2 and every kind.
- **Z2 · The press.** Its fields, its signing input and the domain it is signed under, the classes that may press, and the three states. *Owner:* H0. *Binds:* H1, H2, H7, H8, and Fleet Web's host.
- **Z3 · The answer.** A door's verdict carried word for word; the refusals before the door and their names; "no answer yet". *Owner:* H0. *Binds:* H1, H2, H7.
- **Z4 · The member's routes.** What a page or an app may ask of the store, and what it is sent as things change: the records it may read, a file, a press, a cancel, a read mark, an upload. *Owner:* H1, which fixes the shapes with Fleet View's writer. *Consumers:* Fleet Web, H8.
- **Z5 · Whose, at the hub.** Section 6's rule and its places; how the hub reads a machine's owners. *Owner:* H1. *Binds:* every route and the push.
- **Z6 · A kind.** The five things of section 1, and what a kind's door must do: apply a key once, answer its first verdict again, and say so for longer than a press can arrive. *Owner:* H2 for the engine's side; each kind's child for its own. *Binds:* H3, H4, H5, H6, H10.
- **Z7 · A store's host.** What the components ask of a host that draws from a copy (H7). *Owner:* H7. *Consumers:* Fleet Web, H8.
- **Z8 · The addresses.** A record's address on the hosted page, which a notification, a terminal's line and a registration under the sminos home each name. *Owner:* Fleet View's writer. *Consumers:* H1 (the push), H9.

The parents' contracts: the Task Board's X1 to X3 and the sheet's record and door are consumed; each gains a set version through H6 and nothing else. X4 (the board's address) and the sheet's registration change at H9. X8 is changed in place by H7.

## Ordering & Dependency Map

    H0 ──┬──> H1 ──┐
         ├──> H2 ──┼──> H3 (tasks) ──┐
         │         ├──> H4 (questions)├──> [Fleet Web mounts them] ──> H8 ──> H9
         │         └──> H5 (messages)─┘
         └──> H7 (after B7 landed whole) ──────────────^
    H6 (sminos, three gates) ──> H3, H4 for two fields; H5 for the reply
    MAWS #994 and B7: on their own, ahead, unchanged by this unit

H0 is first because the hub and the machine are built by different hands against it. H1 and H2 run side by side. Tasks go before questions: the board's door applies at once, so the whole road, from a press to a door to an answer, is proved on the simpler kind, and the sheet then adds only what is its own. H7 touches only the shared components and waits for B7, which is changing the same card. H9 is last because it is the one child that changes what a running session is given.

Two cuts were weighed and lost. *A child a kind, each with its own part of the hub and the machine:* the structure would be designed in the first and revisited in the second, which is how B4 and C6 each came to be cut. *The hub and the machine as one child:* two holders, two deploys and two review surfaces, with nothing to test either against until both exist.

## Verification

- **This document:** one adversarial review of the design and the cut together, on 2026-12-03; what it found is in the Tracking Map. Review of this document stops there. Each plan child's execution document gets its own buildability review.
- **Branches,** through doperpowers:review-code: *high* for H1 (the hub begins to hold content and decides who is sent it), H2 (it is the check that lets an act through with no gesture) and H4 (a third origin into the sheet's door); *medium* for H0, H3, H5, H7 and H8; H6 at the rung each composite's writer names; H9 at the rung its cut names.
- **The lesson B4 and C6 left stands:** H1 and H2 are reviewed by walking every path by which something leaves the hub or reaches a door, not a list of routes.
- **The owner's:** the drawn states before H7 builds; a real phone for the push and the page before H9; the two sign-ins of F1 tried on their own phone before Fleet View fixes one.
- **Recomposition:** acceptance 1 to 10 as written, on the owner's Macs and phone, with Fleet Web; a scale review, since the children touch one hub and one endpoint.

## Risks & Mitigations

- **The hub becomes worth attacking.** It holds what the owner's agents were asked and told, and screen recordings. Mitigations: section 7's bounds; private sessions kept off; a press that the hub cannot forge (F1). What remains is section 16, and the owner approves it as written.
- **A press applied long after it was pressed.** The bound refuses one whose question or task has changed; the pressed time travels with it; a waiting press can be cancelled; 30 days is the end.
- **Two holders' code in one check.** Section 5 runs in the sheet's holder's endpoint and decides for the board and for messages too. H2 is built with that holder's consent, and the sheet's own tests pass unedited.
- **The first sync of a busy machine.** Up to 2 GiB of a board's files would go up at once. H3 sends the records first and the files after, the open tasks' before the closed ones', and a record shows as not yet whole until its files arrive.
- **B7 beside this unit.** H7 and the files part of H3 wait for it. Everything else touches the hub, the protocol package, the endpoint and `mawsd`, which B7 does not.
- **Fleet Web is not this unit's.** Acceptance closes on it. Until it mounts the board and the sheet, the store is proved by a scripted client, and the old phone page keeps working (acceptance 10).
- **What the owner will notice, and should be told before approving.** A press on a sleeping Mac does nothing until the Mac wakes. A copy can be minutes old, or days for a Mac that is off. A new browser must be added from a Mac (F1). A private session's task shows as a number. No notification is doubled, and one can be lost.

## Deferred / Out of Scope

**Deferred (may return):** waking a Mac from the hub; a notification when a press has waited long; the member who acted, kept in a machine's store; a board or a sheet for a member who owns a session and not its machine; a search across machines on the hub; bytes shared between machines; the copy read with no network (the owner: not needed).

**Out of scope:** the hosted site, its look, its shared UI package and its sign-in (Fleet View's); the store of channels, threads and their summaries, which already reach the hub in the project logs; any change to how a door applies an act or how an agent is told; encrypting the store to the owner's devices (R22 ruled against it).

## What becomes of B4, C6 and C9

Recommended to the three writers and the owner; no ticket is touched until this document is approved.

| what | becomes |
|---|---|
| MAWS #995, B4.1 (the endpoint carries the board) | closed as superseded. No remote row for the board is built. |
| MAWS #996, B4.0 (the components take a remote board) | kept and re-scoped as H7. |
| MAWS #997, B4.2 (the app, other machines' boards) | kept and re-scoped as H8. |
| MAWS #998, B4.3 (the phone's board on the old phone page) | closed. The phone's board is Fleet Web's. |
| MAWS #999, B4.4 (the count and the push) | closed. Section 8 replaces the count and the push number; the watch from outside the spine moves to H2. |
| MAWS #1000, B4.5 (files over the remote path, the phone's frames) | closed. Files are the store's bytes (H3); the frame's origin is the site's; the guard against a sibling site's write is still the hub's holder's to build. |
| MAWS #994 (the mark's leak) | stands, on its own, ahead of everything. The store does not change the attention feed. |
| MAWS #957, B7 | unchanged and not waited on, but for H7 and H3's files, which wait for it. |
| C6.1 (the endpoint carries the sheet) | kept. Its resolver, standing check and put are what a press is judged by. |
| C6.2 (the app, a session on another machine) | kept until H8 replaces its transport. |
| C6.3 (the phone's class, its assertion, the cards' sheet) | retired at H9, with the old phone page's cards. Its floor, ownership, is section 6's rule. |
| C6.4 (the remote registration) | kept and changed at H9: its address is the hosted page's, and it is alive while the machine syncs. |
| the count and the quiet machine's watch | kept. The watch is what H2 extends; the count stays while the old phone page lives. |
| MAWS #932 (one gesture for a window of acts) | closed as moot under R25. |
| C9 (a video on a question) | its capture rules stand; "a video's copy stays on its machine" and the refusal of its body to every remote caller do not (R26). The sheet's writer rewrites it. |

## Tracking Map

Not approved. The owner's answers to F1 to F7 and their approval of this document come first; the approved baseline is then named here.

**Checked in code for this document** (MAWS `69c94e54a`, doperpowers `707376db1`): the hub's objects, bindings, routes, sign-in and push; the endpoint's link, its HTTP calls, its listings rule and its authorization steps; `mawsd`'s process model and the sheet's watch; the board's service and watch; the device's entry and its key's use; the sheet's line schema and bound; the task store, its door, its keys and its files; the sheet's record, door and exits. **Taken from other holders' grounding and not read again:** the host store and its RL10 path (Fleet View's writer); the keep-and-retire reading of C6 (the sheet's holder). **Inferred:** that a browser's WebCrypto signature over this package's canonical form verifies in Node and the Worker unchanged (H0 proves it); the platform's limits as the hub's own design recorded them in October.

**The adversarial review (2026-12-03):** pending; its findings and what was done with each are recorded here.

| child | artifact | status |
|---|---|---|
| H0 the store's contracts | its execution document, at dispatch | not-dispatched |
| H1 the hub keeps the store | its execution document, at dispatch | not-dispatched; blocked-by H0; the bucket and the deploy are the owner's |
| H2 a machine syncs and applies | its execution document, at dispatch | not-dispatched; blocked-by H0 |
| H3 tasks through the store | its execution document, at dispatch | not-dispatched; blocked-by H1, H2 |
| H4 questions through the store | its execution document, at dispatch | not-dispatched; blocked-by H1, H2 |
| H5 messages through the store | its execution document, at dispatch | not-dispatched; blocked-by H1, H2, H6 |
| H6 sminos takes a press | in doperpowers, at dispatch | not-dispatched; with the composites' writers |
| H7 the components take a store's host | its execution document, at dispatch | not-dispatched; waits for B7 |
| H8 the app reads the store | its execution document, at dispatch | not-dispatched (deliberately late) |
| H9 the switch-over | its own cut, at dispatch | not-dispatched (deliberately late) |
| H10 live prompts as a kind | – | conditional on F7 |

## For the Task Board composite's writer

Entries this design changes in `2026-11-27-task-board-design.md` (doperpowers). None is edited from here.

- **"What the owner ruled".** R33 (both addresses, equals) is replaced by Fleet View's R18. R32 (the phone holds open tasks only) no longer binds the hosted page, which shows closed tasks and has Reopen (section 9). R28 (the hub is told one number a machine and nothing of a task) is replaced by section 8. R31's limit (no attaching from the phone before MAWS #932) lapses: attaching is offered wherever the page is (section 9). R29 and R30 stand and move to H7 and H8. The rulings R24 to R26 of 2026-12-03 are recorded in Fleet View's composite and not yet in this one.
- **"Since the approval".** "B4: no copy of a board is kept off its machine" is reversed (section 1). "B4: a remote act is one line, and the phone's is bound to the task as the machine holds it" becomes section 4's press and bound, with no gesture. "B4: an act whose answer was lost is asked after" becomes section 4's "Once". "B4: the owners' rule holds wherever something of the board leaves the machine" stands, and now also names the hub's places (section 6). "B4: a task is pushed when it comes to wait as blocking" stands as the notice's rule (section 8).
- **D3.** The store stays one a machine, and its one writer stays the door. It gains a copy on the hub, which is no second store in D3's sense: nothing is written to it but what the machine sends. "A file is a copy, and stays on the machine" (D9) no longer holds.
- **D4.** The door is unchanged. A line gains the time it was pressed (H6, the set's next version). The door's keys must be kept as today; nothing shortens them.
- **D5.** Unchanged: the asker is told by its own machine.
- **D8.** "The phone and other machines (B4)" is rewritten: the hosted page is the first-class surface and shows the full board; the MAWS app reads the store for other machines; the local page is F5's.
- **D9.** New limits to state: section 16, whole. "A machine that is off … shows nothing elsewhere" is reversed.
- **B4's section, and the Tracking Map.** B4 is superseded by this document. Its tickets become the table above.
- **X4.** The second registration names the hosted page's address (H9), not the old phone page's.

## For the question sheet composite's writer

Entries this design changes in `2026-11-23-question-sheet-design.md` and in C6's composite. None is edited from here. The sheet's holder's own map of C6 under this direction is what this list was built from.

- **§2.3.** "They are never pushed to the hub" and, for a video, "stays on this machine … crosses no channel": both reversed (R22, R26). The capture's four rules stand. The safety argument for capturing a video outside Read needs rewriting, since its copy now leaves (section 7).
- **§3, §4.** The record, the step, the door and the apply table are unchanged. A line gains a fifth `by` and its pressed time, in the set's next version, with X1's rules for a mix of versions (H6).
- **§4.3.** One state is added before queued: sent, waiting for the Mac, which is the hub's and not the record's (section 4; F4 for its words).
- **§7.** The remote registration's address and what keeps it alive change at H9 (C6's §7 with it).
- **§8.4.** "Reference bodies are fetched on demand over the sealed channel", "no remote caller is served its body [binding]" and "the phone's cards show a video as its file name": replaced by section 10. Pasting a picture is offered on the hosted page.
- **§10.** "An archive or a 'recently answered' list" stays left out, and the store keeps to it (section 7). "Starting a stopped terminal session in order to deliver an answer" stays left out.
- **Acceptance 10, 15 and 21,** and C6's acceptance 1 and 3: each names the passkey gesture, the old phone page, or a body kept off the hub.
- **C6's composite.** §1 [binding] ("read and written on another machine through that machine's endpoint") holds for writes and no longer for reads. §4 [binding] (a remote caller reads the view of what can be acted on) holds, and is what the copy is. §6 [binding throughout] (the phone's class, one gesture an act, "the hub learns no question text") is retired with the class at H9. §7 changes as above.
- **C9.** Rewritten by its holder around R26.
- **X2.** "This line is what keeps a sheet's content off the hub on that path": the reason lapses.

## For the Fleet View composite's writer

Entries this design changes or settles in `2026-11-28-fleet-view-design.md` (doperpowers). None is edited from here.

- **Open question 2** (the read state for messages): settled by section 11. The mark is the hub's own, written by the page and the app.
- **Open question 3 (c)** (the store): this document. Fleet Web's class is the remote layer's `web` without its per-act confirmation, and it signs each press (F1).
- **D5, Messages.** "The source is each machine's own … not through the hub" is replaced: the page reads the store. A reply is a press (section 11).
- **D7.** What the store needs of the site and the sign-in is section 12. The lines the grounding already found false (the hub stores no session content; messages are read from each machine) are this unit's doing.
- **Open question 5** (the owner's acts sminos refuses a surface): each is a press with no record (section 11), and its door is sminos work this unit does not design.
- **D6, the strip.** F7 is Fleet View's to put to the owner; H10 is the store's side of it.
- **Z4, Z7 and Z8** are agreed with Fleet View's writer before H1 and H7 fix them.

## Outcomes & Retrospective

Pending: written when the unit closes. Closing is a recomposition check: verify the acceptance above as written, then retrospect.
