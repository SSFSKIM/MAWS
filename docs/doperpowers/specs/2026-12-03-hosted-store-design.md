# The hosted store: tasks, questions and messages kept on the hub (2026-12-03)

> **Status:** approved for dispatch by the owner on 2026-12-03 ("Approve (Recommended)"), with their seven answers below; the approved baseline is named in the Tracking Map. The Task Board's holder registered the children's tickets by the plan in "What becomes of B4, C6 and C9", and the Tracking Map names each. **Parent:** root, the project's standing purpose (`docs/charter.md`), through three composites that each hand this unit one part: the Task Board (`docs/doperpowers/specs/2026-11-27-task-board-design.md` in the doperpowers repository, child B4), the question sheet (`docs/doperpowers/specs/2026-11-23-question-sheet-design.md`, children C6 and C9) and Fleet View (`docs/doperpowers/specs/2026-11-28-fleet-view-design.md` in doperpowers, Open question 3). **Level name:** the hosted store; its children are H0 to H10. **Replaces:** the relay design of the Task Board's B4 (`docs/doperpowers/specs/2026-12-03-task-board-b4-remote-design.md`, approved the same day and now superseded; it is kept for its facts about the hub, the endpoint and the push). **Consumes:** the Task Board's store, door and readers (its X1 to X3, the published set at version 7) and its components (X8); B7's files and frames as its execution document has them (`docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md` in doperpowers); the question sheet's record, door and view as C2, C6.1 and C8 left them; sminos's host store of what sessions sent their human; the remote layer (`docs/doperpowers/specs/2026-10-26-remote-layer-design.md`), its endpoint (`src/endpoint/`), its protocol package (`apps/org-protocol/`), the hub (`apps/desk-hub/`) and the phone's web app the hub serves today (`apps/desk-web/`; below, the old phone page). **Not this unit's:** Fleet Web, which is the hosted site, its shared UI package and its sign-in. They are Fleet View's, and this document says only what the store needs from them (section 12). Children dispatch per their grain hint, each carrying its section as its spec; each child's artifact opens by citing this document (path, child id, this document's pin).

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

## What the owner decided on this design

Seven decisions turned on taste or on facts only the owner holds. Each was put to them on 2026-12-03 by the Task Board's holder with a recommendation, and each was answered as recommended. The question is quoted where it was relayed word for word.

| | the question | the owner's words | what it settles, and what lost |
|---|---|---|---|
| **F1** | "On the hosted site you chose sign-in only, with no Face ID per act. How should a browser (phone or laptop) become able to act on your agents' tasks and questions?" | "Pair each browser once (Recommended)" | A browser is added once from one of the owner's Macs, as the phone is paired today; after that, signing in is all it takes. Each act is signed with no gesture and every Mac checks the signature itself (section 5). *Lost:* the account's sign-in alone from any browser, under which a Mac would take the hub's word for who pressed. |
| **F2** | "How long should the hub keep tasks, questions, messages and their pictures and videos?" | "Match the Macs (Recommended)" | Section 7's table: a closed task and its files for its Mac's 30 days; a question until it leaves its sheet; a message 30 days; a video exactly as long as what it is on. *Lost:* a video dropped from the hub when its task closes; messages for 7 or 90 days. |
| **F3** | "Some sessions are marked private, and some projects don't share their sessions with the hub today. What should the hub copy?" | "Unshared yes, private no (Recommended)" | A project its Mac does not relay is copied like any other. A private session is not: the page says only how many wait there (section 6). *Lost:* copying private sessions too; showing nothing of them. |
| **F4** | the words for an act that was pressed and whose Mac has not been reached | "\"Sent · waiting for MacBook\" (Recommended)" | While it waits: "Sent · waiting for ‹Mac›". When it lost to an act made at the Mac: "Not applied: already answered at ‹Mac›" (section 4). |
| **F5** | the local page's future | "Keep it, no new work (Recommended)" | It stays as it is, as the page of a Mac with no hub; the owner is asked again two weeks after the hosted site carries tasks and questions (section 14). *Lost:* retiring it when Fleet Web lands. |
| **F6** | "What should a phone notification say when a task, question or message arrives?" | "Title and Mac (Recommended)" | The task's title, the question's header or the message's first line, with the Mac's name (section 8). *Lost:* only that something waits, as today. |
| **F7** | live prompts on the hosted page | "Store them too, later (Recommended)" | A permission prompt becomes a fourth kind of the store, as a later child, H10, so the page has one transport; the hub then reads the tool call a prompt shows (section 10). *Lost:* a sealed link to each Mac kept for prompts; prompts answered at a Mac or in the app only. |

**The approval.** Asked: "The design for storing your tasks, questions and messages on the hub now has your seven answers. The hub keeps a copy and serves the hosted site. Each Mac stays in charge of its own records. Your presses wait at the hub until the Mac applies them. Paired browsers act with sign-in alone. Things are kept as long as the Macs keep them. Private sessions aren't copied. Notifications show the title and the Mac. Building would start with the store's formats, then the hub and the Macs side by side, then tasks, questions and messages one at a time. Approve the design?" The owner: "Approve (Recommended)" (2026-12-03).

**One refinement of F1 came after the answer and is not the owner's ruling.** Fleet View's writer, who owns the sign-in, has a paired browser's acts signed by a key the browser makes at each sign-in, which the passkey made at pairing certifies with one gesture a month (section 5). It keeps what the owner chose: pairing once, no gesture per act, every Mac checking for itself. It adds two things the owner should hear from that writer: Face ID about once a month, and that a passkey the owner's account syncs to another of their devices lets that device sign in with no Mac.

## Parent-Level Acceptance

The unit closes when each line holds, seen and not inferred. Lines 1 to 9 are first shown through the store's own interface, by a scripted client against the hub's local runner and a real `mawsd`; at the close they are seen on Fleet Web, on the owner's Macs and phone.

1. **A sleeping Mac.** With a Mac asleep, the hosted page shows its open and closed tasks, its sessions' open questions with their references, and the messages its sessions sent, each as of the Mac's last sync, with that time shown. A picture is drawn and a video plays.
2. **An act waits, then applies once.** A done with a note and a picture, an answer to a question, and a reply to a message, each pressed while the Mac is asleep, show as sent and waiting. When the Mac connects, each is applied by its door once and the session is told or woken as from a local surface. The page then shows what the door answered.
3. **Once.** An act delivered twice (a lost answer, a hub restarted mid-delivery, a Mac restarted mid-apply, a page reloaded) is applied once, and the page shows the door's first answer.
4. **A late act loses cleanly.** A question answered at the Mac, or a task revised there, while an act for it waited at the hub: the act is refused by the door, nothing changes on the Mac, and the page says it was not applied and why.
5. **Only the owner's devices.** An act signed by no listed device of the owner, nor by a key such a device certified, is applied by no Mac, also when it was written straight into the hub's store. A device removed from the org is refused by each Mac from the moment that Mac has taken the state that drops it, and a Mac that has not read the org's state afresh applies no press at all.
6. **Whose.** A machine's tasks are shown to that machine's owners alone, and a session's questions and messages to that session's owners alone. Any other member is sent nothing of them: no record, no count, no notification.
7. **Kept no longer than its Mac keeps it.** A question that is answered leaves the hub at the next sync. A task closed 30 days ago leaves the hub with its files whether or not its Mac is on. A record or a file removed on the Mac is removed from the hub. A Mac removed from the org leaves nothing. A session that turns private takes its copy with it.
8. **One notification.** A new blocking task, a new question and a new message each raise one notification on the owner's phone, sent by the hub, where nothing fails; and never two, whatever fails: not after a restart of either side, a second sync, a comment, or with the old phone page subscribed beside the hosted one. A hub that fails between writing a notice down and sending it sends none, which is tested on its own.
9. **The hub is not needed.** With the hub unreachable, every local surface and every session works as today. When it returns, the copy catches up with nothing doubled and nothing lost that the Mac still holds.
10. **Nothing in use changes.** Until the switch-over (H9), the phone's cards, the MAWS app's view of another Mac's sheet and the local page work as they did. A machine, an app, a page or a hub of before this unit, in any pairing with a newer one, is sent nothing it has not said it reads. No state of the org that an older reader would refuse is signed while such a reader is in use (section 12).

## Grounding Baseline

Read on MAWS `origin/master` at `69c94e54a` and doperpowers `origin/main` at `707376db1`, 2026-12-03. Each line was read in code unless it says otherwise.

- **The hub is one Worker with three kinds of object, and it has no place for bytes.** `Registry` (one an org), `Project` (one a project's log) and `Machine` (in two roles, the second the relay that holds a machine's socket) are all on SQLite storage. `apps/desk-hub/wrangler.jsonc` binds no bucket, no key-value namespace and no database. No route, object or table holds a question, a task or a message. A request's JSON body is at most 64 KiB, and a row at most 8 MB by the platform's limits page as it reads on 2026-12-03 (H0 measured it on the hub's runtime).
- **The hub already stores content it can read.** A relayed project's log is kept as signed, unencrypted events, with no pruning found (`apps/desk-hub/src/objects/log-store.ts`). Listings carry a session's title and owners. So R22 extends what the hub reads; it is not the first content there.
- **A machine reaches the hub in two ways under one credential.** Its endpoint, which runs inside `mawsd`, holds one socket (RL1: text frames of at most 1 MiB, `apps/org-protocol/src/relay.ts`) and calls routes under `/machine/` over HTTP (`src/endpoint/hub-http.ts`), both under the machine's Access service token. The hub's welcome and the endpoint's hello each carry a list of capabilities. A heartbeat's answer confirms the frames sent before it.
- **`mawsd` is up whenever the owner is logged in; the spine is not.** `mawsd` is a LaunchAgent that restarts itself. The endpoint and its hub socket live in it and stay up while the machine is listed in the org. The spine, which holds the sheet service and the board service, is loaded on a command, an engine host's event or an endpoint's call, and released after ten quiet minutes (`src/mawsd/spine-seam.ts`). While it is released nothing reads the board. The sheet's records are watched from outside it by `src/mawsd/sheet-watch.ts`, which compares stamps, reads no record, and loads the spine on a difference.
- **The board is one file a machine, read through a command.** `tasks/state.json` is replaced whole under a lock, with a `seq` that rises at each change. The board's service runs `sminos task list --json` and `show --json` and hands lines to `sminos task act`. A task's files are `tasks/files/<sha256>.<ext>`: the id is the SHA-256 of the bytes. An image is at most 16 MiB and a video 64 MiB. A closed task is kept 30 days and then removed by the daemon's hourly duty, once every outcome was shown to its asker.
- **The board's door applies at once and remembers every key.** A line carries a UUID key. The first verdict is stored under it with a digest of the line, in the same write that applies the act, for as long as the task is kept; the same line again answers the same verdict, and a different line under a used key is refused. A done, a decline and a reopen name a revision and are refused `stale` when it moved. The door then tells the asker itself, through sminos, with the lock let go.
- **The sheet is one record a conversation, with an inbox.** `sheet/<storage session>/` holds `state.json`, written only by the step inside the engine's process, and `inbox.jsonl`, to which every surface appends through one door, `sminos sheet put`. A line carries a key, and its verdict is kept for the record's life. A record names its keeper and a keeper generation once a conversation has moved; a put names the pair it was judged for and exits 6 when they moved, and 5 when the record fell back. The door fills a line's `at`. A line's `by` is one of four values, and a line is a strict object (`src/shared/sheet/model.ts`). An answer's states are queued, accepted, delivered and not delivered, read from the record. A stopped terminal session is not started for an answer.
- **Messages to the owner are in a third store.** On a machine cut over to its endpoint, `sminos record` writes each message-tool call to `projects/<id>/host/<writer>.jsonl`, in the log's event shape with sequence numbers of its own. sminos sends each event up to the endpoint as an RL10 `host` message and, after a reconnect, each session's last 50 again. The endpoint journals them on the machine (at most 2,000 a project, 30 days) and tells the hub only that a session wrote. The text never reaches the hub. Both message tools are recorded, so a session MAWS runs is covered. (Read by Fleet View's writer in `sminos.py`, `sminos_uplink.py` and `src/endpoint/rl10/link.ts`, and taken from its grounding; not read again here.)
- **A device is a key the org's signed state lists, and that key signs.** `Device` in `apps/org-protocol/src/types.ts` has a class (`native-mac` or `web-cards`), a `channelPub`, and for the phone a passkey. The channel key is an ECDSA P-256 key made for `sign` and `verify` (`apps/org-protocol/src/keys.ts`); in a browser it is not extractable. A device enters the state only when a Mac signs a successor state, after the owner compared fingerprints (`apps/desk-web/src/cards/register.ts`). The remote layer designed a third class, `web`, which is in no code. The guard that reads the org's state takes exactly those two classes and refuses a state that lists another (`isDevice`, `apps/org-protocol/src/shapes.ts`), and the rule for who may sign a person's words in a log admits every class but the phone's (`signerFor`, `apps/org-protocol/src/events.ts`).
- **Today a Mac acts only on what a device signed.** An act arrives sealed in a channel, fresh within 60 seconds, and the phone's also carries a passkey assertion, which the endpoint checks (`src/endpoint/authorize.ts`, `step-up.ts`, `freshness.ts`). The endpoint refuses every act while the org's state it holds is too old (`state-too-old`). The hub verifies no assertion. Each machine takes a passkey's assertion from one web origin, its enrolled hub's (from Fleet View's writer's grounding, in `src/endpoint/endpoint.ts`; not read again here). Human sign-in at the hub is Cloudflare Access with a 30-day session, which the remote layer calls "admission to the hub only".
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

- **A store object a machine.** A fourth kind of object, addressed by the org and the machine's ref as the relay object is, on SQLite storage: the records, the inbox, the notices already pushed, the read marks, and for each of the machine's bytes which records name it. One object a machine keeps a machine's deletion one act and its size its own. It is keyed by the ref and not by the machine's name because the link it checks a list against is counted for the ref (section 3): under a name, a rename would start that count again and the store would refuse the machine for good.
- **A record** is kept as an envelope and a body. The envelope is the part the hub reads: the kind, the id, whose it is, when it lapses, the bytes it names, and a notice it may ask for (section 8). The body is the kind's own shape, which the hub stores and serves and does not read. A record's **digest** is of its envelope and its body together, so a change of whose it is, with no change of its text, is still a change. A record is at most 512 KiB (section 3, "Size"), a sixteenth of a row, so a record always fits in one row.
- **The bytes are in a bucket**, under the machine's ref and their SHA-256, served through the Worker with ranges, so a video can play as it loads. A file is served to a member only through a record that names it and that the member may read at that moment; knowing a hash opens nothing. Each answer carries the type the machine read from the file's signature, tells the browser not to guess another, and is marked as a download for anything that is not an image or a video. The bucket is the hub's first, and making it is the owner's (Children, H1). *Weighed:* bytes cut into rows of the store object, which needs no setup. It lost because a 64 MiB video is then at least eight full rows read through one object's memory, with no ranges.
- **Nothing is shared between machines.** Equal bytes on two machines are kept twice. A shared copy would make one machine's deletion depend on another's records, and would tell a caller whether some other machine holds a file.

### 3. How a machine keeps the hub current

**The machine pushes what it holds; the hub asks for what it lacks [binding: it is what makes a restart, a lost answer and a hub that lost its data the same case].** There is no log of changes and no position to agree on.

For the two kinds whose records are replaced whole:

1. The machine sends a **list**: every record it holds of the kind, each as its id, its digest and a digest of whose it is. The list names the machine's **link** to the hub and a number that rises within that link. The link is the number of the machine's present connection to the hub. The hub counts it for the machine's ref, it rises at every new connection and never falls, and the hub tells it to the machine in its nudge (below).
2. The hub takes a list only under the machine's present link, and only one whose number is not below the last it took for that kind on that link. It checks the link once for each list, not on every call, and refuses, in the same step that installs the list, one whose link is below the highest it has taken a list of: the connection and the store are two objects, so a list checked a moment before a reconnect could otherwise be installed after the new link's list and put back what that list dropped. The same list sent again under the same number is answered again, since its first answer may have been lost; other content under that number is refused. It removes every copy the list does not name. Where a record's owners differ from the copy's, it stops serving the old copy at once, before the new one arrives. It answers which records it lacks, holds under another digest, or holds and not yet whole; the last lets a machine that restarted between a record and its files learn what is missing.
3. The machine sends each of those, envelope and body, naming the list it answers. The hub takes a record only for the latest list it holds, and only under the digest that list gave: a record sent for an older list, which a newer one may have dropped, is refused. The hub answers which of the record's bytes it lacks, and the machine sends them. The hub checks each file's hash as it arrives. A file names no list: the hub takes it only where a record it holds for the machine names it. A file sent again is answered as the first time when its bytes are the same, refused when they are not, and never written over.
4. **A record is shown only when it is whole.** Until its body and every file it names have arrived, the page shows the record as it was, or not yet.

**Why the link and not the relay's generation.** The hub already counts a generation for each machine, but it counts it for the machine's name, and it starts again at one after a rename. A rule that a link never falls would then lock a renamed machine out. The connection number is counted for the ref, which a rename does not change. It identifies no one: the hub knows the caller by its credential, and the link only tells a stale process from the present one.

**A list is sent only from a whole read.** A reader that failed, timed out or answered in part gives no list, so a record is never removed because the machine could not read it.

**Every list carries the kind's status**: whether the kind is on at the machine, whether the machine is read-only, the version of the kind's published set its door takes, and the private counts (section 6). A kind that is off sends an empty list that says so. The page offers an act only where the status says the door takes it, and section 5's rule 4 is judged against the same facts on the machine.

Messages are added and never changed, but a session can turn private and a hub can lose its copy, so they are reconciled too. They are listed by **stream**: one writer in one project, since a writer's numbers start again in another project. A stream's entry gives the range of sequence numbers the machine keeps, how many messages lie in it, a digest of exactly those numbers, and its owners' digest. A range alone cannot say what is missing: a stream's messages are not numbered one after another, and the journal drops messages by age and not by number. The hub removes every message of a stream the list does not name and every one outside its range, and drops a stream whose owners changed and asks for it whole. For each other stream it asks for nothing when the digests match, and for the whole stream when it holds as many messages as the entry counts or more and the digests still differ. Where it holds fewer, it names the highest number it holds and how many it holds up to there: the machine sends what lies above that number when its own count up to there agrees, and the whole stream when it does not, so a hole below the highest number is found too. It keeps each message once under its project, its writer and its sequence number together. What the machine keeps is its endpoint's journal, which holds 30 days, so a hub that lost its copy is filled again from there.

**What starts a sync.** A change of the board's stamp or of a sheet record's stamp, seen from outside the spine as the sheet's watch does today (the same pass, which then also follows the board's one file); the link to the hub coming up; a slow pass every few minutes for what changes with no write, such as an asking session stopping; and the hub asking for one, which it does when it holds nothing for a machine that says it syncs. A difference loads the spine, since the readers are its services, and wakes no engine host.

**Where it runs.** In the endpoint, inside `mawsd`, over HTTP under the machine's own credential: a list, a record and a file each have a size a socket frame cannot carry. The socket gains one small frame in each direction, and neither carries anything of a record. The machine's frame says it is ready (`store-ready`). The hub's frame, its nudge (`store-ask`), names the link and says what to ask for: the lists, the presses, or both. It also names the hosted site's hosts, which section 5 needs. The hub sends a nudge only on the connection whose number it names, and only once that connection is welcomed, and every reconnect gets a nudge of its own with the new link. A machine makes no call before a nudge has named its link. The hub says in its welcome that it keeps a store, and a machine sends nothing to a hub that has not; the hub says so only once its Registry runs the code that reads a machine's owners for it, since one deploy brings the hub's parts up at different moments.

**A machine that is off** sends nothing, and its copy stands as it was, with the time of its last sync. **A machine that restarts** has a new connection and so a new link, and sends its list under it; it keeps nothing across a restart that it could lose. A list made under an older link, still in flight, is refused and sent again under the new one. An upload already under way for a list the hub took survives a short drop of the socket, since records are checked against the latest list and files against the records the hub holds, neither against the link. **A hub that lost a machine's copy** asks, and gets everything. **A board that is switched off** sends an empty list, and the hub holds nothing of it.

**Size.** A record is at most 512 KiB, and one JSON call or answer between a machine and the hub at most 1 MiB, the size the hub already allows a signed state of the org. A file is sent on its own, at most 64 MiB, the board's bound on a video. H0 measured them on the hub's runtime: a row there holds 8 MB, and the largest list H0's checks admit is about 1,006,000 bytes, read and checked in 8 to 14 ms (H0's execution document, under Interfaces, has every bound). A record larger than 512 KiB arrives as a stub: its id, its title or header, its state, and a line that says it is too large to show here; a task's comments have no bound on their number, so a task can grow past it. No act is offered on a stub, since nothing of it was read. A machine that holds more of a kind than one list may name sends no list at all, never part of one, and its copy stands, as for a board too large for its reader (section 9).

### 4. A press: from the page to the door and back

**A press is the owner's act, exactly as the door will take it, with what the owner was shown [binding: it is what keeps the door the only judge, and what lets an act wait for days and still be safe to apply].** It says:

- a **key**, which the surface makes at the press. It names the press at the hub and on the machine: its row in the inbox, a cancel, its answer;
- the machine, the kind and the record;
- the **lines** for the door, each with its own key, the one its door applies it under. One Send of a sheet is one press of up to fifty lines, appended together as today;
- the **bound**: what the owner was shown. For a task, nothing beyond the line: the board's line already names the revision, and the press's bound is empty. For a question, the record's keeper and generation, and on each line its question's id, the revision shown and the question's digest. A press whose bound no longer holds is refused where its line is applied, so a late press loses (below);
- the bytes it brings, by their hash. The page sends a pasted picture to the hub first, and a press may name only bytes its own member sent for that machine;
- the org, who pressed, on which device, and when; and the signer's signature over all of it, each line's own target among it (section 5).

**Its states at the hub** are three, and the hub moves a press between them and never judges it:

| state | what it means | what the page may do |
|---|---|---|
| **waiting** | recorded; the machine has not been handed it | show "Sent · waiting for ‹Mac›" (F4); cancel it |
| **handed** | the machine asked for its presses and was given this one | show the same words; no cancel |
| **answered** | the machine said what became of it | show the answer, for 7 days |

A press is made `handed` in the same step that gives it out, so a cancel and a delivery can never both win. A press that is still waiting or handed 30 days after it was signed is closed by the hub as expired, whether or not its machine has been heard from: by then no machine would take it (section 5). An answered press keeps its key, its record's id and its answer, and its lines are erased. To take back an answer that was handed, the owner presses the sheet's own Take back, which is a press of its own, as from every surface.

**The road.** The hub nudges the machine when a press arrives and when the machine's link comes up. The machine asks for the presses not yet answered and is given them in pages, in the order the hub recorded them. It asks for each next page by the place of the last press it was given, and starts again from the first to retry what it left unanswered. Without that, a first page of presses whose doors are busy would be handed over and over, and later presses whose doors are free would never be reached. Before it checks any press, the machine has read the org's state afresh on its present link (section 5, rule 2). Then, for each press, in this order:

1. it checks who signed it and that they may (section 5);
2. it looks for the key: the press's key in its own record of the presses it has answered, and then each line's key at the door, which knows every line key it has applied, so a machine that stopped between applying a line and recording the answer still finds it. For the board, running the door is the lookup, since the door answers a known key before it reads the task; for a sheet, the record lists the keys it has seen. **A press whose key is known is answered with what was first answered, before anything about the record as it now stands is read**, where it is the same press, by the fingerprint of what was signed, which the machine keeps with each press's key. An act that was applied has itself changed its record, so a bound checked first would refuse the very press that moved it. The fingerprint matters because the signer chooses a key, so a key alone does not say which press it is. The hub takes each key once for each machine and refuses a second press under it. A press that comes under a known key with another fingerprint could exist only if the hub broke that rule: it is neither applied nor given the first press's answer, which was made for another act and perhaps another member, and it ends when the hub expires it;
3. only for a key that is new: it fetches the bytes the press names and checks their hashes, stages them through the kind's own command, checks the member's standing once more, and runs the door.

It then sends the hub the answer and asks again until no press is left. The hub's reply disposes of each part of the answer once: a part the hub confirmed, the machine keeps a week more; a part the hub says it will never hold (it no longer knows the press, or closed it itself first, by a cancel, the 30 days or the machine's removal), the machine forgets at once; a part named in neither, it sends again. A sheet line's verdict is sent only once the hub has confirmed its press's receipt.

**The bound is judged where the line is applied, under the record's lock [binding: a check made before the door leaves a moment in which the record changes, and a retry must not meet a check its own first try made false].** The board's door already does this: it looks for the key first, then judges the revision. The sheet's step judges an answer's revision, and a dismissal names none, so the sheet's set gains what the step needs to judge a line's bound itself (H6, which is the question sheet's C10). The step looks for the key first, where a key already applied answers its first verdict and is never judged again, and then judges the bound, where a mismatch is refused as stale and nothing is applied (the sheet's holder's answer of 2026-12-03, which takes it as sminos work of the sheet's). **A sheet press that reaches a door older than that version is refused before the door**, and the page says the Mac's sminos needs an update. Sending it as the phone's lines are sent today was weighed and lost on that holder's advice: it would claim the phone's check before the door, which is the check a retry breaks. The machine asks the door which version it knows, a question that appends nothing (`sminos sheet version`); a door that cannot answer it is an older one. The door's version alone is not enough, because a running session applies lines with the step of the plugin it started with, which can be older than the door. So a press's lines go to a file of their own beside the sheet's inbox, which an older step never opens, and wait there for a step that can apply them. Asked about one session, the same command says whether its process runs and which version its last start's step knew, so the page can say that a press waits for the session's next start. The board's door needs no new version to judge a bound; an older one is only not given the pressed time.

**The answer** is one of two things. Where the door ran, it is the door's own answer, word for word: the JSON object the door printed for the call, never its error text. For the board that is the verdict (`applied`, `stale`, `closed`, `open`, `unknown`, a refusal with its reason), which never changes. For a sheet it comes in two parts, each of which never changes once given. First the door's receipt: that the lines were appended, or that a line was refused, that there is no such sheet, or that the record fell back to a successor. Then, for each line, its verdict once the step has judged it (`applied`, `stale`, `closed`, `retracted`, `too-late`), which for a stopped session can be days later: the machine reads it from the record by the line's key and sends it on under the press. The door's first word for a line can be "queued" and its second "accepted", so neither is a press's answer. The verdicts must come back under the press because the copy cannot say them: an answer that was applied and delivered leaves the sheet's view exactly as a dismissed question does. Where the machine refused the press before the door, the answer is that refusal: out of shape, not for this org or this machine, not proven (the signature, or a device that is no longer listed), not theirs (the member no longer owns the machine or the session), read-only, switched off (a kind the machine does not have among it), an old door (above), a file missing, or too old (below).

**Every refusal ends its press**, so the machine sends one only for what will not come right for that press. What may still pass gets no answer yet: the press stays handed and is tried again, until it expires. That covers a door that could not answer (busy, timed out, the spine yielded), the org's state not yet read afresh on this link, a file whose fetch failed on the network, and a press signed more than a minute ahead of the machine's clock, since two clocks each within a minute of the hub's can be more than a minute apart, and a clock catches up. It also covers a sheet whose conversation moved to another keeper between the machine's judgment and the append. The machine passes the door the keeper and generation its own fresh judgment named, so the door's "the record moved" can only mean that race, and the next try's judgment takes the new pair (this document's writer's ruling of 2026-12-03, on the sheet's holder's advice). "Fell back" stays a receipt.

An answer names another session, as "fell back" does, only to a member who may see that session. The machine takes the name out before it sends the answer, as the endpoint cuts it today, because the hub knows no kind and cannot cut it.

**Once.** The same press handed twice is looked up before it is judged, and the door answers its first verdict the second time. That holds for the board's door as long as the task is kept, and for the sheet's as long as the record lives. For the kinds whose door sminos gains (a reply, a channel act) the key must be remembered at least as long as a press can arrive, so **a machine refuses a press signed more than 30 days ago**, and a door remembers a key for longer than that. That bound is also the hub's: it is the time after which a silent machine's copy and inbox are removed (section 7).

**The time of an act is when it was pressed.** The door stamps an act when it applies it, so an answer pressed at nine and applied at two would read two, and the sheet's envelope tells the agent an answer's age. So a press carries the time the hub recorded it, and the door keeps it beside its own. That is a field both published sets gain (H6); a machine sends it only to a door whose set knows it. The time is the hub's and outside the signature: a hub that lies about it mislabels an act's age to an agent and can do nothing else with it.

**After the answer.** What the act did is in the record, and reaches the page as the copy's next sync, not through the press: a task under Closed, an answer accepted and then delivered. The press's own answer is what the page needs when nothing changed, to say why.

### 5. What a machine checks (the new rule)

Today a machine acts on an act a device signed and sealed to it within the last minute, and the phone's also proves a gesture. A press cannot be sealed to a machine that is asleep, and R25 removes the gesture. So:

**A machine applies a press as the act, or the words, of the member it names when all of these hold, and never otherwise [binding: it changes the remote layer's rule for who may act and whose words are the owner's, and it holds only across the device's key, the org's state, the hub's inbox and the door together].**

1. The press names this org, this machine, a member and a device the org's state lists for that member, as the machine itself reads that state, and it is signed in one of two ways, by the device's class. *By the device's own key:* the MAWS app, a native device. *By a key the device certified:* a browser of the hosted site makes a key it cannot export at each sign-in, and the passkey made when the browser was paired signs, with one gesture, a certificate that names the org, the member, that key and the dates it holds between, at most 30 days. The certificate names no device, because a browser whose storage was wiped signs in with its passkey before it knows which device it is. The device is the member's one listed device whose passkey made the certificate's signature. A passkey that two devices list resolves to neither, so pairing must never list one passkey twice. The press names that device too, and it must be the same one. The press carries the certificate. The machine checks the certificate against the listed passkey as it checks a phone's assertion today, then the dates against the time the press was signed, then the press's signature. The origin it checks the passkey's signature against is `https://` followed by the passkey's relying party, as the org's state records it. **A passkey certifies only where its relying party is one of the hosted site's hosts**, matched as a whole name and never as a suffix, which the hub tells each machine in its nudge (section 3). Each deployment names only its own hosts, and a list of none means only native devices press. So a passkey paired with the old phone page certifies nothing: one gesture there must not become 30 days of acts with none, and every browser pairs once with the hosted site.
2. The machine has read the org's state afresh since its link came up, and that state is not older than the bound the endpoint already holds every act to. A Mac that wakes applies nothing on the state it fell asleep with.
3. The member has, as the machine reads it, the standing the act needs: an owner of the machine for a task; an owner of the session for a question; one who may converse with the session for a reply. It is read when the press arrives and again as the line is handed to the door.
4. The machine is not set read-only, and the kind is switched on there.
5. The press was signed no more than 30 days ago and not in the future, by more than the minute the endpoint allows a clock.

No gesture is asked, for any act, an approval among them (R25). The machine asks no freshness window (the hub's minute for an arriving press is below): the key, applied once by the door, is what stands against a press sent twice. These ages are a press's alone; an action sealed in a channel keeps its minute.

**A certificate's dates are judged at the time the press was signed**, so a press that waits for days past its certificate's end is still the owner's. The browser sets that time, so a browser whose certificate ended could backdate a press into the dates. **The hub closes that when a press arrives:** it takes a press only if it was signed within a minute of its arrival and its certificate is good at that moment as well as at the signed time. A hub that skips this check gains nothing it does not already have, since whoever controls the hub can press while a certificate holds (section 16), so the machine's own rule trusts no one for it.

**Why only the hosted site's hosts, and why named.** The relying party in the org's state says where a passkey was made, and nothing about what it may do, so the leave is named and not inferred. Refusing only the passkeys of the hub's own host was weighed and lost: the old phone page records whatever host it was opened under, and one hub answers under several names, so a phone paired under another of them would have passed. A hub that lies about its site's hosts can at most let another listed passkey certify, which still takes that passkey's own gesture on a page of its own origin. A whole-name match matters because a relying party may be a parent domain of the page that made the passkey, and on a shared parent, as a hosting platform's is, a suffix match would take a passkey made on a sibling deployment or on staging. The rule is the same before and after the old phone page retires. This document's writer, the Task Board's holder, ruled it on 2026-12-03 as the session that dispatched H0. It is not an owner's ruling.

**Words that are held.** A reply to a stopped session can be held by sminos for days before it is delivered. The proof travels with it: when the words are delivered, the signature, the device's listing and the member's leave to converse are checked again, as remote words are checked at delivery today, and a reply whose signer has been removed is not delivered as the owner's.

**What this keeps of the remote layer.** Its rule that authority comes from a device's key and never from the hub's sign-in stands. The hub still cannot forge an act, alter one, or have one applied twice. A person's words still reach a session as the owner's only when a device of a member who may converse with it signed them; what is new is that the signature rides a stored press and not a live sealed channel, and that a browser of the hosted site may sign words and approvals with no gesture per act, under a certificate one gesture made.

**What it gives up.** The hub can read every record and every press it stores (R22). Code the hub serves to a signed-in browser can use that browser's key, so whoever controls what the hub serves can press as the owner; the gesture was the defence against exactly that, and the owner chose to drop it. The hub can show the owner a record other than the one the machine holds: the bound then refuses the press, unless the code that computes the bound is also not the owner's. And the hub can keep a newer state of the org from a machine, as it can today: the state's age bound is what limits that, and a removed device is refused by a machine only once that machine has the state that drops it.

**Why a certified key and not the paired key itself** (Fleet View's writer's, as the sign-in's owner, taken here). A browser that lost its storage signs in again with its passkey and needs no Mac. The key that signs presses lives no longer than a sign-in. And the device's entry in the org's state is what the phone's already is, so no state changes shape. The cost is that the unit of removal is the passkey: removing it signs out every device that holds it.

### 6. Whose record, and what stays off the hub

- **A machine's tasks are its owners' alone [binding: the Task Board's writer's ruling of 2026-12-03, carried over from B4].** A session's questions and messages are that session's owners' (the floor the phone's class has for a sheet today).
- **The rule is enforced twice.** The hub serves a record, counts it and pushes for it only to a member the rule names: for a task it reads the machine's owners from the org's state and its certificates, by the functions the endpoint uses; for a question or a message it reads the owners the machine wrote on the envelope. The machine checks again when a press arrives. The hub's check is what keeps a record from a member who should not read it, and there the hub is trusted (R22).
- **Every place a record leaves the hub is held to it, not only the route that lists.** The list, one record, a file, a count, a notification, a message on the page's socket, and a press's answer. H1 tests each with a member who holds everything but ownership.
- **A private session stays on its machine (the owner's answer, F3).** Its sheet, its messages and the tasks it asked for are not sent. The machine sends only a number: how many such records wait, counted apart for each set of owners, so that no member is told of a record that is not theirs, with no record's id, title, session or project in it, and no breakdown finer than the kind. A count may carry notice ids, which name nothing, so that its push is sent once. The page says "2 more on ‹Mac›, from private sessions". A new blocking task or a new question of a private session raises at most one push, for the total count only: it has no title, no session, no address, and its data carries none of them either (the sheet's holder's advice, taken for questions as it already stood for tasks).
- **A read mark is held to the same rule**: a member writes and reads one only for a session they own. A session that turns private takes its copy with it at the next sync. A task whose asking session's privacy the machine cannot read is treated as private.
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
| a press, and the bytes it names | until it is answered, cancelled, or 30 days from its signing; its key and its answer 7 days more |
| a file that no record and no open press names (one pasted and never sent, one a revise replaced) | one day |
| everything of a machine | 30 days after its last sync; at once when the machine leaves the org |

- **Deletion follows the machine.** A record absent from a machine's list is removed, and a file no remaining record names is removed after its day. So a withdrawal, a detached file, a removed sheet and a session turned private each reach the hub at the next sync, which is seconds while the machine is on.
- **Deletion does not wait for the machine.** Each envelope says when its record lapses, where the machine knows it (a closed task's 30 days, a message's). The hub removes it then, by its own clock, whether or not the machine is on.
- **A silent machine.** A machine the hub has not heard from for 30 days loses its copy and its waiting presses, and the page says so. When it returns it sends everything again. This is what bounds how long a screen recording can sit on the hub with no machine behind it.
- **A video is kept as its record is (F2).** No shorter rule of its own: one rule is easier to state and to prove than two.
- **These bounds are the store's.** The project logs the hub already keeps are not pruned, and where a question's text or a notice's words still enter one, that copy outlives the store's. The hub's push ledger and its logs hold ids and no text.

**A video's safety argument changes.** The sheet's composite lets a video be captured outside Read because its copy "crosses no channel". Under R26 it does. Every decision a Read of the path would get still gates the capture; what is lost is that a screen recording which shows a secret now sits on the hub for as long as its question is open. No guard reads pixels, for an image today either. This is said to the owner and not built around.

### 8. Notices and push

**The machine decides what deserves a notification; the hub sends each once [binding: it replaces B4's count and push number, and the "once" spans a machine's restart, a second sync and the hub's own failure].**

- An envelope may carry a **notice**: an id that is the same every time the machine sends that record for the same cause, and the short line the notification shows (below); the kind is the envelope's own. A private count's notice is an id with no line (section 6). The hub keeps the ids it has pushed for, for as long as it keeps the record, and pushes for an id it has not seen, to the members the record is for.
- **What a notice stands for** is each kind's own rule, unchanged: a task that comes to wait as blocking (assigned blocking, revised to blocking, reopened by its asker; not the owner's own reopen, a comment or a restart); a question newly counted; a message newly written.
- **A machine's first sync is not announced**: what was already waiting when the store began is not pushed. The machine sends the same notice ids every time and keeps nothing to tell a first sync by, so the hub decides it. For each machine and kind it notes when it has a **baseline**: once every record a list asked for has arrived whole. It loses the baseline only with the machine's copy. Until then it pushes for no notice and writes every id it is sent down as already pushed. So a link that drops between the first list and its records announces nothing when the next link lists the same backlog.
- **What it says (F6).** The hub can read the envelope, so the notification carries a short line the machine put there for it (a task's title, a question's header, a message's first line) and the machine's name. It opens the record on the hosted page.
- **One notice, one road.** Three things could double a notification, and the hub decides all three in one place. *Two origins:* a push subscription belongs to an origin and Fleet Web is a new one, so a subscription says what it reads. It does so as a list of capabilities, one name for each kind of payload (the store's notice is `store-notice`), which the page takes from its active service worker when it subscribes, since the page and the worker can be of different versions. The hub keeps the list in a table of its own, keyed by the subscription, because older hub code rewrites a subscription's whole row at every start and would wipe a new column after a rollback. A subscribe that sends no list reads nothing new. *Two frames for one question:* the machine's older frame (`notify`) asks for a push of its own, and its count mixes sheet questions and messages with live requests, which the store does not carry until H10. So that frame says which cause moved its count. For a question or a message on a machine that syncs, a member with a subscription that reads the store's notices is sent the store's and not the older one; a member with none is sent the older one, as today. *A live request* is pushed by the older road, to the old phone page's subscriptions, until H10 has given prompts their place on the hosted page: only that page can answer one before then.
- **What is promised** is at most one push sent for a notice, not one notification seen. The hub writes an id down before it sends, so a failure between the two loses that push and never doubles it.
- The hub's 90-second rule, which holds back a push from a member whose page is on screen, is not applied to a store's notice. It is not applied to the machine's `notify` today either, and a page on screen is seldom showing the record that is new.

The machine's older frame stays as it is for a member with no such subscription, and for the old phone page's count: for questions until that page's sheet cards retire (H9), and for live requests until H10. That count is sent to every member's app today, which the sheet's C6 weighed and accepted; the store adds nothing to it and sends no count of its own to a member who is not an owner.

### 9. Tasks

- **The copy is the whole board**: every open task and every closed one its machine still lists, each as `show` gives it, with its comments, its outcomes and the owner's reopens. The list is made from one read at one `seq` of the store (the reader's `--all`), never from the open and the closed lists read apart, between which a task can move. A board too large for its reader's output is unreadable on the machine's own surfaces today and gives no list, so its copy stands as it was, with the time of its last sync. So the hosted page has the Closed tab, a closed task's history and Reopen. The Task Board's R32, which held the phone to open tasks, was a bound on a page the endpoint did not trust to read; R18 asks for the full board, and the class that reads it is now the hub's own.
- **What the reader computes at each read** (the asking session's state, whether its machine wakes a session MAWS runs) is in the copy as of the sync. A card offers the wake choice from it, and the door resolves the target when it applies the line, as from every surface.
- **The board's status** rides its list, as every kind's does (section 3): whether it is on, the set's version the machine's door takes, whether the machine is read-only, and the private counts. A card offers an act only where the status says the door takes it.
- **Files.** A task's files are the store's bytes under the ids they already have. The owner attaches from the page: the bytes go to the hub, the press names them, and the machine stages each through `sminos task stage`, whose answer is the same id, before it runs the door. Reading and staging on the machine are B7's service's; this unit adds no second reader of the files.
- **Seen.** Opening a card sends a `seen` as a press of its own. It cannot be refused for a reason the owner cares about, so the page clears "Updated" at once.
- **A task with a done or a decline waiting** is no longer counted as needing the owner, on the page and in the app: its card says it waits for its Mac. A press that is refused puts it back, with the reason on the card (ux-wave's advice, taken: the owner has done their part, and a count that still names the task would send them back to it).
- **A block of HTML** is text in the task's body. It needs nothing of the store. Its frame, on an origin of its own, is the site's (section 12).

### 10. Questions

What a question has that a task does not:

- **A live reader.** The door only appends; the step inside the engine applies and delivers. So a press's answer has two parts (section 4): the door's receipt at once, and each line's verdict when the step has judged it. What follows a verdict (accepted, then delivered, or not delivered) is the record's and reaches the page with the copy. The page shows one more state before all of them: sent, waiting for the Mac (F4). A stopped terminal session is still not started for an answer; the card says it will be delivered when the session next runs, as today.
- **The copy is the view of what can be acted on**, the one the sheet's remote surfaces read today: open questions in the sheet's order, what is queued on each, the outcomes pending delivery. It holds no closed question and no history, which is the sheet's own rule ("the transcript is the record"). The sealed link's page size and its stubs do not apply; section 3's stub does.
- **A digest for each question, sent by the machine.** The bound names it, so a dismissal, whose line has no revision, cannot land on a question rewritten since it was shown.
- **A conversation that moved.** A record is copied under its storage session with its keeper, its generation and its former keepers, so a hosted address that names an earlier keeper still finds the sheet. A press names the pair it was shown. The endpoint judges the newer pair as it does for a put today, and passes the door the pair its judgment named. If the conversation moves again between that judgment and the append, the press gets no answer yet and is judged again on the next try (section 4). The door's "fell back" comes back as the press's answer. The copy's next sync shows the sheet under its new keeper, with the draft kept by the components.
- **A Send is one press.** Its lines are appended together under one lock, as today. A Take back of an answer still waiting at the hub cancels the press; of one already handed, it is a retract line.
- **Bodies and pictures.** A reference's body and a question's video are the store's bytes, sent with the record (R22 and R26 retire "a body stays off the hub"). A picture pasted into an answer goes to the hub, then to the machine, which saves it where the door expects an upload.
- **The record's schema is closed**, so a press needs a new version of the sheet's published set (the question sheet's C10). A press's line carries a new member, `press`, which holds the time it was pressed, and the bound it was shown; its `by` stays one of today's four values. A fifth value of `by` lost because MAWS of the version before reads `by` as a list of four, and a record holding a fifth would be unreadable to it whole; a new member is passed over. A press's lines are kept in a file of their own beside the inbox, `press.jsonl`, which a step of before that version never opens. A machine whose door does not know that version refuses a sheet press before the door (section 4).
- **The log's copy.** On a machine cut over to its endpoint, a question's text no longer enters the project log the hub keeps. Where it still does, the store is a second copy of it, with a shorter life.

**Live prompts (the owner's answer, F7: stored too, later).** A permission prompt needs its session running and its machine awake, so the store's reach to a sleeping Mac buys it nothing; what the store buys is one transport for the page, and Fleet View's strip of live prompts then reads the store and answers by a press. As a kind it fits the structure as it stands: the record is the pending request as its card shows it, its door is the answer the endpoint takes today, and it lapses when the request settles. It is H10, after the three kinds. Until it lands the old phone page keeps answering prompts under its per-act assertion, and the older push keeps announcing them (section 8).

### 11. Messages, and acts that have no record

- **A record is one message**: its project, its session, who sent it, its text, its time and the tool call it came from. The page groups them by thread. This unit stores no thread, channel or summary: Fleet View adds them as a kind of its own on this engine, as a child of that composite (a thread as sminos gives it on its own machine, and each channel that machine has a member in), since a project its machine does not relay has no log on the hub to read them from. A session MAWS runs is no thread, and its messages are listed under its project.
- **The read mark is the hub's own.** For each member and each session, the hub keeps how far that member has read. It only moves forward, so two surfaces can never disagree for longer than a request. The hosted page writes it, and so does the MAWS app when a message is read there or arrives while its session is on screen. No machine is asked: it is the owner's state about their own reading. This settles Fleet View's Open question 2.
- **A reply is a press.** Its door is a keyed entrance sminos gains for the owner's words to a session (H6): it applies a key once, and its answer says whether the session was running, was woken, or holds the message and why, which the page shows.
- **A message that is missed.** sminos sends a session's last 50 again after a reconnect. A machine whose `mawsd` was down while one session sent more than 50 has lost the earlier ones from its journal, and so from the hub, as today. The host store still holds them; reading them from there is H5's to weigh.
- **A channel act** (add a thread, drop one, pin a machine, retire a thread) is a press that names no record. It rides the inbox to the machine that must carry it out, and its door is Fleet View's sminos work, as the door of its kind. The store carries it and knows nothing of it.

### 12. What the store needs from the site and the sign-in

The site, its look and its sign-in are Fleet View's. The store needs these of them:

- **Who is asking.** For every read: the member, as the hub already resolves it from the sign-in. The hub also holds a signed-in session to one listed device, by checking the same certificate a press carries, so that a stolen login alone reads nothing and removing a device stops its reads as well as its presses (taken by Fleet View's writer). The certificate alone is not a sign-in: it rides every press, so the hub, every machine and anyone who read a press hold a copy of it. So at sign-in the certified key also signs a challenge the hub made for that one sign-in, before any read is granted. The hub's answer tells the page which device the certificate resolved to, and the page names that device on every press. That exchange is the sign-in's own, Fleet View's writer's with H1, and no shape of the store's.
- **A signer.** For every press: a device the org's state lists for the member, and a signature section 5 takes. For the hosted site that is a paired browser, a passkey made at pairing, and a certificate at each sign-in (the owner's F1; Fleet View's writer's refinement).
- **No new class of device.** The hosted site's browsers are listed under the phone's existing class, `web-cards`, and the press's rule alone gives them their leave (Fleet View's writer's answer, taken). A third class was the remote layer's plan and is in no code; adding one would make every reader of before it refuse the org's state whole, a later revocation with it, and would hand the new class the right to sign a log's words unasked, since that rule admits every class but the phone's. So H0 writes one table, which names every class and the one way each signs a press: a native device with its own key, a `web-cards` device only through a certificate. A class added later gets no leave until the table names it, which a rule that named only what it refuses would not give (the hub's holder's advice). A `web-cards` press may carry every kind's acts, approvals and replies among them (R25); on a sealed channel, in a log event and in an endorsement of another device the class may do exactly what it may today. A machine needs no setting of its own for the hosted site: the origin a certificate is checked against is the listed passkey's relying party, which a root key signed into the org's state, and which hosts may certify comes in the hub's nudge (section 5).
- **How a device is revoked.** By the org's state, as today: a Mac signs a successor that no longer lists it. Every machine then refuses its presses at its next read of the state, and the hub drops its sessions and its push subscriptions.
- **The store's routes on the site's own origin.** Every route a member calls sits on the hosted site's origin and answers only a request from that origin, a read as much as a write (Fleet View's writer's answer). A press cannot be forged by another site, since it cannot sign; a cancel, a read mark, an upload and a read could be. How the site's Worker reaches the hub's objects is the site's child's to settle with the hub's holder.
- **A host for the components.** The board's and the sheet's views mount in the site with a host that reads the copy, sends a press and reads its fate, and reads and sends bytes (H7 says what the components ask of a host).
- **An origin for frames.** A block of HTML runs in a frame on a host of its own, on another site than the page's, as B4's document found for the phone: a second small Worker that serves one static document under B7's policy, to which the page hands the block in the browser. It is Fleet Web's to provide, and both hosts are the owner's to make. Nothing of a record is sent to it.
- **A service worker that reads the store's notice**, and one push subscription a browser at the site's origin.
- **A narrow layout early.** The board's and the sheet's components already draw in a narrow column. The owner's first use of this unit is a phone, and Fleet View's writer has taken it: the site's first slice is tasks and questions on a phone, with push, one pane at a time.

### 13. What the MAWS app reads

- **Its own machine: as today**, from the machine's services and through its door. Nothing local goes through the hub.
- **Another machine: the store**, by the same routes as the hosted page, signing its presses with its device's key. One path for every surface that is not at the record's machine, so the app shows a sleeping Mac's board too, and "once" has one meaning.
- This re-scopes B4's app child (H8) and replaces the link the app uses for another Mac's sheet (C6.2), which stays until H8 lands. It comes after Fleet Web, by R21.
- The app's one notice for a new blocking task on another machine (the Task Board's R30) is raised from the store's changes.

### 14. The local page

Under R18 the hosted page is the first-class one. By the owner's answer (F5) the local page stays as it is: the page of a Mac that has no hub, and of a day the hub is down. It gets no work of its own after B7 and the sheet's C9, and it keeps drawing whatever the shared components draw. A terminal's line names the hosted address where the machine syncs and the session is not private, and the local page otherwise. The owner is asked again whether to retire it two weeks after the hosted site carries tasks and questions, at H9.

### 15. What fails, and what then

| what | what happens |
|---|---|
| the hub is down | sessions, doors, the app and the local page work. Syncs and answers are retried with a backoff. The page is stale or unreachable. |
| a machine is asleep or off | its copy stands, with its time. Presses wait. Nothing can wake a Mac from the hub. |
| the machine's link drops while a press is being applied | the press stays handed. On the next link it is handed again, and the door answers what it first answered. |
| the hub restarts between recording a press and handing it | the press is in storage, and is handed at the next ask. |
| the door is busy or times out | no answer is sent. The machine tries the press again. |
| a conversation moves to another keeper while its press is being applied | no answer is sent. The next try judges the press on the new keeper. |
| a file the press names is not at the hub | the machine answers "a file missing". The page offers to attach again, as a new press. |
| the owner acts at the Mac while a press waits | the door refuses the press as `stale` or `closed`. The page says so. |
| the hub loses a machine's copy | it asks, and the machine sends everything. Presses already answered are not handed again. |
| a deploy brings the hub's parts up at different moments | the store is said in the welcome only when every part answers; until then a machine sends nothing. |

### 16. What is trusted, and the limits

Said plainly, for the owner's approval.

- **The hub, and its host, can read everything in the store**: every task's text and files, every open question with its references, every message, every press, and every screen recording an agent attached. R22 and R26.
- **Whoever can use a signed-in browser of the owner's can instruct the owner's agents**, a tool approval among it, with no further check. That is: someone holding the unlocked phone, and whoever controls the code the hub serves to it. R25.
- **No one else can.** Not a stolen login alone, not a fault in the hub's own checks, not another member, not another machine under its own credential: none of them holds a listed device's key or its passkey, and each Mac checks for itself. The owner's MAWS app on another Mac is a listed device, and can. So can any device the owner's account has synced the passkey to.
- **A copy is as old as its last sync.** The page shows that time. The asker's state on a card can be minutes old; the door decides on the present one.
- **A press can wait for days.** It is then applied as the owner pressed it, if its bound still holds, with the time it was pressed. A waiting press can be cancelled.
- **A message, or an act's note, that holds a secret is on the hub** for its 30 days.
- **At most one push is sent for a notice**, and a failure can lose it.

### 17. Delegated unknowns

Each with the move that resolves it.

- **Whether a notice's id can be read from a task alone** (the revision at which it came to wait as blocking), or whether the machine must keep what it has announced, as the sheet's tally does. H3 reads the reader's output for it.
- **What the bucket and the store object cost** at the owner's volume. H1 states it from the platform's prices before the owner makes the bucket.
- **How a reply is keyed in sminos**, and for how long. H6.

## Children

### H0: The store's contracts — plan (MAWS, `apps/org-protocol/`)

- **Purpose:** fix, as types, guards and fixtures, every shape two sides must agree on, so that the hub and the machine are built against the same files and not against each other.
- **Acceptance:** the package holds, each with fixtures and a guard that refuses a key it does not know: the envelope and the digest; the list, its link and its answers; every call a machine makes of the hub and every answer, a file's transfer and an answer's confirmation among them, with transcripts of the failures both sides must agree on (a list answered twice, a record sent for an older list, a call under an older link, an answer not confirmed); the press with its signing input, for a device's own key and for a certified one, with the certificate and its check; the answer to a press, with the refusals a machine sends before the door, every one of which ends its press, and what may still pass, which is never sent (a press signed more than a minute ahead of the machine's clock among it); the notice; the two nudge frames and the capability names. A press signed in a browser's WebCrypto verifies in Node and in the Worker. Section 12's table of what a `web-cards` press may carry is written and tested, and a reader of before this unit is shown to take every state of the org signed after it, since none changes shape. The bounds on a record, a call and a list are stated from a measurement on the hub's runtime.
- **Edges:** blocks H1, H2. Its shapes went to the hub's holder, the sheet's holder and Fleet View's writer before it was merged, and each one's advice is folded.
- **Contracts:** owns Z1, Z2, Z3.
- **Design inheritance:** sections 1, 3, 4 and 5 (binding where marked); section 8's notice.
- **Required:** required.
- **Ticket:** MAWS #1003.
- **Status:** built and landed: MAWS pull request #1013, merged at `b9869e024`. Its execution document is `docs/doperpowers/plans/2026-12-03-hosted-store-h0-contracts.md`, whose Interfaces section holds the shapes and every bound, with the numbers measured.

### H1: The hub keeps the store — plan (MAWS, `apps/desk-hub/`)

- **Purpose:** the store object, the bucket, the routes a machine calls and the routes a member calls, the inbox, the lapses and deletions, and the push.
- **Acceptance:** against the local runner, with a scripted machine and a scripted member: a list, records and files go up and are served whole or not at all; a list that omits a record removes it and, a day on, its files; a lapse removes a record with no machine connected; a press is recorded, handed once it is asked for, never both cancelled and handed, and closed by an answer; a second press under a key the hub holds for that machine is refused at intake, and so is an arriving press signed more than a minute from the hub's clock or whose certificate is not good at that moment; a notice is pushed once across a restart, and none before the machine's baseline; a member who is not an owner is sent nothing at any of section 6's places; a silent machine's copy goes at 30 days and a removed machine's at once.
- **Edges:** blocked-by H0. External: the owner turns on the platform's bucket service once for the account, makes two buckets, one for production and one for staging, and runs the deploy, staging first; the account needs no new token, secret or access policy while the store's routes stay under the hub's existing route prefixes (the hub's holder's reading). External: the hosted site's hosts go into each deployment's settings, from which the nudge reads them; making that host is the owner's, at the site child's deploy. The guard against a sibling site's write is built and on master (the hub's holder's); it must be deployed before any member route that writes is. Blocks H3, H4, H5.
- **Notes from the hub's holder, for the build:**
  - Declare the store's class as the existing ones are declared, with a new migration that lists it among the SQLite classes. Do not move to the platform's newer way of declaring classes in the same change: it cannot be combined with migrations and cannot be undone.
  - Production and staging share one configuration file, and a bucket belongs to the whole account. So each deployment needs a bucket name of its own, which the deploy tool writes into the binding, and a list of the site's hosts of its own, each host written exactly and in lower case.
  - The platform refuses a rollback across a new class of object. So the store ships with its switch, and undoing it means a fix shipped forward, with the class kept and the store switched off.
  - A statement is at most 100 KB and takes at most 100 bound values. So bind a body as a value, never write it into a statement, and take a list of 2,500 entries in chunks.
  - The store asks the relay for the present connection number once for each list, and never compares generations.
  - A press's key is needed only until a press under it would be refused as too old, 30 days after it was signed. A sweep of the store's own can drop it then, which keeps the table of keys bounded, but never while the press's fate is still kept for the page (section 7: 7 days after the press ends), and a key the hub still holds is never taken again: a key goes at whichever comes later.
  - The read mark is a member's route that must take the MAWS app as a caller as well as the site's page (section 11).
  - H0's execution document, "What H1 and H2 hold to", lists the rest.
- **Contracts:** Z1 to Z5.
- **Design inheritance:** sections 2, 3, 6, 7, 8 and 15.
- **Required:** required.
- **Ticket:** MAWS #1004.
- **Status:** not-dispatched; dispatchable, since H0 has landed.

### H2: A machine syncs and applies — plan (MAWS, `src/endpoint/`, `src/mawsd/`)

- **Purpose:** the part of the machine that knows no kind: the watch from outside the spine, the sync, the asking for presses, the check of section 5, the fetch of a press's bytes, the record of what was answered, and the switch.
- **Acceptance:** with a kind made for the test: a change on disk reaches the hub with the spine released; a restart, a call still in flight from the link before it, and a hub that lost the copy each end with the hub holding what the machine holds and nothing it dropped; a press with no valid signature, from a removed device, from a member with no standing, on a read-only machine, one signed 31 days ago and one that names another machine is each refused before the door, with its reason; no press is applied before the org's state was read afresh on the present link; a press handed twice is applied once, and one handed again after its own act moved the record's revision is answered as it first was, not as stale; a press under a known key with another fingerprint is neither applied nor given the first answer; a press signed more than a minute ahead of the machine's clock is tried again and never refused; nothing is sent to a hub that did not say it keeps a store.
- **Edges:** blocked-by H0. Blocks H3, H4, H5. The sheet's holder's advice, taken as conditions: the board is a watched source of its own with a state of its own; the sheet's watching, counted and notified files and their tests are unchanged, and nothing the board does wakes the sheet's notifier; the press's check is a module of its own beside `authorize.ts`, and it judges a keeper and a generation by calling `sheet-standing`, never by a copy of it.
- **Contracts:** Z1, Z2, Z3, Z6.
- **Design inheritance:** sections 3, 4, 5 and 15.
- **Required:** required.
- **Ticket:** MAWS #1005.
- **Status:** not-dispatched; dispatchable, since H0 has landed.

### H3: Tasks through the store — plan (MAWS)

- **Purpose:** the board as a kind: its records from the board's service, its files, its presses into `sminos task act`, its notice, the board's status and the private count.
- **Acceptance:** acceptance 1 to 4 and 7 to 9 for a task, through the store's interface: a blocking task assigned on a machine with nothing open is on the hub with its files and raises one push; a done with a note and a picture pressed while `mawsd` is stopped is applied once when it starts, and the asker is told; a closed task is reopened from the copy; a task of a private session is counted and not sent.
- **Edges:** blocked-by H1, H2; blocked-by H6's tasks gate for the pressed time (it lands without it and takes it when it comes); files wait for B7's MAWS milestones landed whole. The fix for MAWS #994 has landed (#1002).
- **Contracts:** Z1 to Z6.
- **Design inheritance:** sections 6 to 9.
- **Required:** required.
- **Ticket:** MAWS #1006.
- **Status:** not-dispatched; blocked-by H1, H2.

### H4: Questions through the store — plan (MAWS; built with the sheet's holder)

- **Purpose:** the sheet as a kind: the view as the record, a digest for each question, bodies and a video as bytes, a Send as one press through `sminos sheet put` as a third origin beside the app's and the phone's, the keeper, its generation and its former keepers, and the private rule.
- **Acceptance:** acceptance 1 to 4 and 7 to 9 for a question: one asked in a terminal session on a quiet machine is on the hub with its reference's body and raises one push; a Send of three answers pressed while the machine is off is appended as one batch when it returns and reads queued, then accepted, then delivered on the copy; an answer to a question rewritten or answered meanwhile is refused by the step and its verdict comes back under the press; a press that reaches a door of before the set's new version is refused before the door, with the reason; a press shown before a conversation moved is judged on the new keeper, and one whose conversation moves between that judgment and the append gets no answer and is judged again; a question of a private session raises at most one push, which names nothing of it; an answered question leaves the hub. The sheet's endpoint tests pass with no edit.
- **Edges:** blocked-by H1, H2; blocked-by H6's sheet gate, the question sheet's C10 (doperpowers #724), for a line's `press` member, which carries its pressed time, and its bound. A video waits for the sheet's C9 as its holder rewrites it.
- **Notes from the sheet's holder, for the build.** Whether a machine can take a press is read from `sminos sheet version`, not from the door's version alone (section 4). The machine also reads the press file and what the step records for a press's lines, or asks `sminos sheet show --json --keys` instead, and counts the press file in a record's change stamp so the watch sees a new press line. C10's plan lists these, and ticket #1007 carries them.
- **Contracts:** Z1 to Z6.
- **Design inheritance:** sections 6 to 8 and 10.
- **Required:** required.
- **Ticket:** MAWS #1007.
- **Status:** not-dispatched; blocked-by H1, H2, C10.

### H5: Messages through the store — plan (MAWS)

- **Purpose:** messages as a kind: each `host` message of kind `message` sent up once, the read mark, and a reply as a press.
- **Acceptance:** a message from a terminal session and one from a session MAWS runs are on the hub and each raises one push; a mark written by one surface is read by another; a reply pressed while the machine is off wakes the stopped thread once when it returns, or shows that it is held and why; a private session's messages are not sent.
- **Edges:** blocked-by H1, H2; blocked-by H6's words gate for the reply.
- **Contracts:** Z1 to Z6.
- **Design inheritance:** sections 6 to 8 and 11.
- **Required:** required.
- **Ticket:** MAWS #1008.
- **Status:** not-dispatched; blocked-by H1, H2, and H6's words gate.

### H6: sminos takes a press — plan (doperpowers; each gate changes a set its composite's writer publishes, and G-sheet is taken by the sheet's holder as a child of the sheet's)

- **Purpose:** the three changes a press needs of sminos.
- **Acceptance, by gate:** *G-sheet (required):* the sheet's published set gains a line's `press` member, which carries its pressed time, and the bound a line was shown (a dismissal's among them), which the step judges as it applies the line; a line's `by` stays one of today's four, and a press's lines wait in a file of their own that an older step never opens; with what each mix of old and new sminos and MAWS does. *G-tasks (required):* the Task Board's set gains the pressed time on the owner's lines. *G-words (required for H5):* a keyed entrance for the owner's words to a session, which applies a key once, remembers it longer than 30 days, answers whether the session ran, was woken or holds the message and why, and carries the press's proof so that held words are checked again at delivery (section 5).
- **Edges:** blocks H3, H4 (for the fields) and H5 (for the reply). Nothing of it waits on this unit's other children.
- **Contracts:** Z6.
- **Design inheritance:** section 4 ("The time of an act", "Once"); sections 10 and 11.
- **Required:** per gate, above.
- **Ticket:** doperpowers #723; its sheet gate is doperpowers #724, which the sheet's holder took as the question sheet's C10.
- **Status:** G-sheet: C10's plan is written, not yet built. G-tasks and G-words: not-dispatched.

### H7: The components take a store's host — plan (MAWS, the shared components)

- **Purpose:** what the board's and the sheet's components need to be drawn from a copy: a task keyed by its machine and its id; one list across machines with a machine filter (the Task Board's R29); a machine's part marked with its copy's age, once that age is a few minutes and not on every row; a machine's label on a row only where more than one machine is on the board; a task with a done or a decline waiting drawn as waiting and left out of what needs the owner (ux-wave's advice, taken); a press's three states and its refusals on a card; the stub; and what a host must give for bytes.
- **Acceptance:** from fixtures, with a host made for the test: tasks of two machines with equal ids are kept apart; a waiting press shows F4's words and a cancel, and a handed one no cancel; a refused press shows its reason and the card as it now reads; a part whose copy is an hour old says so. The local page and the app draw as before.
- **Edges:** blocked-by H0 (the answer's shape); waits for B7 landed whole, since both change the card and its host; the drawn states go to ux-wave and to the owner before it builds. Blocks Fleet Web's mounting and H8.
- **Contracts:** Z7. It changes the Task Board's X8 in place, and the sheet's host likewise.
- **Design inheritance:** sections 4, 9 and 10. It takes over what B4.0 was to build.
- **Required:** required.
- **Ticket:** MAWS #996, re-scoped from B4.0.
- **Status:** not-dispatched (deliberately after B7). H0, which it was blocked by, has landed.

### H8: The MAWS app reads the store for other machines — plan (MAWS; with ux-wave's advice)

- **Purpose:** the app shows another machine's board, sheets and messages from the store and acts through it, in place of a link to that machine.
- **Acceptance:** with a second machine asleep, the app's Tasks page lists its tasks beside this machine's, and a done pressed there is applied when it wakes; a question of a session there is answered the same way; a message from a session there is read and replied to, and its read mark agrees with the hosted page's; this machine's own records never go through the hub; one notice is raised for a new blocking task on another machine.
- **Edges:** blocked-by H3, H4, H5, H7; after Fleet Web (R21). ux-wave's six conditions, restated for the store on 2026-12-03 and taken, bind it: one client of the store for every other machine, with this machine's own board on the path it has; a store a machine in the renderer, this machine's part the default; an optional machine on the board's destination, which falls back to this machine's board where the named copy is not held; the Tasks row's count taking a sleeping machine's blocking tasks from its copy, and the last copy read while the hub is down, never dropping a task in silence and counting again on a change of the store, never on a timer; one way through the app's navigation; and the notice raised from the store's changes, once a task and revision, a task met at first contact untold.
- **Contracts:** Z2, Z4, Z7.
- **Design inheritance:** section 13.
- **Required:** required.
- **Ticket:** MAWS #997, re-scoped from B4.2.
- **Status:** not-dispatched (deliberately late).

### H9: The switch-over, and what retires — decomposing run at dispatch

- **Purpose:** move what sessions and people are pointed at to the hosted page, and remove what the old path alone needed.
- **Acceptance (coarse):** a session under SSH takes the sheet where its machine syncs and it is not private, and its terminal's line opens the hosted page; on the old phone page, what is the sheet's alone is gone with its tests: its sheet cards and their handlers, the endpoint rows that served only them, and the sheet's notices; the remote layer's document says what this unit made false; the owner has answered F5 again. What H9 does not retire: the phone's device class, under which the hosted site's browsers are listed (section 12), and so never; and the old phone page's request cards, its push path, over which live prompts are pushed (section 8), and the per-act assertion a prompt is answered under, which stay until H10 has landed and the owner has answered a prompt on the hosted page.
- **Edges:** blocked-by H3, H4, H5 and external: Fleet Web carrying the board and the sheet, seen by the owner on a phone. It changes what a session takes, so it lands last, as the sheet's C6.4 did.
- **Contracts:** Z8.
- **Design inheritance:** sections 12 and 14; "What becomes of B4, C6 and C9".
- **Required:** required.
- **Ticket:** MAWS #1009.
- **Status:** not-dispatched (deliberately late).

### H10: Live prompts as a kind — plan (MAWS; with Fleet View's writer, whose strip reads it)

- **Purpose:** a session's pending prompt as a record, and its answer as a press (section 10; the owner's answer, F7).
- **Acceptance (coarse):** a permission prompt raised by a terminal session and by a session MAWS runs is on the hub while it is pending and gone when it settles; allowing and denying it from the store's interface unblocks the session once; a prompt of a private session is not sent; from then the older road pushes nothing the store already announces.
- **Edges:** blocked-by H1, H2; after H3 and H4, which prove the road. Blocks the part of H9 that retires the old phone page's request cards and their assertion.
- **Contracts:** Z1 to Z6.
- **Design inheritance:** sections 5, 6, 8 and 10.
- **Required:** required (the owner's answer of 2026-12-03).
- **Ticket:** MAWS #1010.
- **Status:** not-dispatched (deliberately late).

## Cross-Child Contracts

- **Z1 · The record and the sync.** The envelope's fields and the digest; the list, its link and its number, and the status it carries; every call a machine makes of the hub, a file's among them, and the hub's answers; what is refused as late; "whole or not shown"; the stub and every bound; how messages are reconciled by stream; the two nudge frames. *Owner:* H0, built (`apps/org-protocol/src/store.ts`, `store-sync.ts`, `relay.ts`). *Binds:* H1, H2 and every kind.
- **Z2 · The press.** Its fields, its signing input and the domain it is signed under; its key and its fingerprint; its signer, a native device's own key or a key a listed passkey certified, with the certificate's shape and its check, which takes the hosted site's hosts; section 12's table for each class; the hub's check of an arriving press; and the three states. *Owner:* H0, built (`apps/org-protocol/src/store-press.ts`). *Binds:* H1, H2, H7, H8, and Fleet Web's host.
- **Z3 · The answer.** A door's verdict or receipt carried word for word; the refusals before the door and their names, every one of which ends its press; "no answer yet" (a busy door, and a sheet door's "moved" among it), and when it ends; the presses handed in pages; the order of section 4's road (a fresh state, then who, then the key, then the record); the confirmation after which a machine may forget an answer; and the fate a page reads. *Owner:* H0, built (`apps/org-protocol/src/store-answer.ts`). *Binds:* H1, H2, H7.
- **Z4 · The member's routes.** What a page or an app may ask of the store, and what it is sent as things change: the records it may read, a file, a press, a cancel, a read mark, an upload. *Owner:* H1, which fixes the shapes with Fleet View's writer. *Consumers:* Fleet Web, H8.
- **Z5 · Whose, at the hub.** Section 6's rule and its places; how the hub reads a machine's owners. *Owner:* H1. *Binds:* every route and the push.
- **Z6 · A kind.** The five things of section 1, and what a kind's door must do: apply a key once, answer its first verdict again, and say so for longer than a press can arrive. *Owner:* H2 for the engine's side; each kind's child for its own. *Binds:* H3, H4, H5, H6, H10, and the kind Fleet View adds for threads and channels.
- **Z7 · A store's host.** What the components ask of a host that draws from a copy (H7). *Owner:* H7. *Consumers:* Fleet Web, H8.
- **Z8 · The addresses.** A record's address on the hosted page, which a notification, a terminal's line and a registration under the sminos home each name. *Owner:* Fleet View's writer, who gave them on 2026-12-03, each under the site's origin and naming a machine by its ref: `/tasks` (with `?machine=<ref>`) and `/machines/<ref>/tasks/<task id>`; `/machines/<ref>/s/<storage session>` (with `?q=<question id>`); `/messages` and `/machines/<ref>/messages/<session>`. At H9 the sheet's registration names `<origin>/machines/<ref>`, to which sminos appends `/s/<session>` as it does today, and the board's (X4) names `<origin>/tasks`. *Consumers:* H1 (the push), H9.

The parents' contracts: the Task Board's X1 to X3 and the sheet's record and door are consumed; each gains a set version through H6 and nothing else. X4 (the board's address) and the sheet's registration change at H9. X8 is changed in place by H7.

## Ordering & Dependency Map

    H0 (landed) ─┬──> H1 ──┐
                 ├──> H2 ──┼──> H3 (tasks) ──┐
                 │         ├──> H4 (questions)├──> [Fleet Web mounts them] ──> H8 ──> H9
                 │         └──> H5 (messages)─┘
                 └──> H7 (after B7 landed whole) ──────────────^
    H6 (sminos, three gates; G-sheet is the sheet's C10) ──> H3 for a field; H4 for the fields and the bound; H5 for the reply
    H10 (live prompts) after H3 and H4 ──> the last part of H9
    B7: on its own, ahead, unchanged by this unit (MAWS #994's fix landed as #1002)

H0 is first because the hub and the machine are built by different hands against it. H1 and H2 run side by side. Tasks go before questions: the board's door applies at once, so the whole road, from a press to a door to an answer, is proved on the simpler kind, and the sheet then adds only what is its own. H7 touches only the shared components and waits for B7, which is changing the same card. H9 is last because it is the one child that changes what a running session is given.

Two cuts were weighed and lost. *A child a kind, each with its own part of the hub and the machine:* the structure would be designed in the first and revisited in the second, which is how B4 and C6 each came to be cut. *The hub and the machine as one child:* two holders, two deploys and two review surfaces, with nothing to test either against until both exist.

## Verification

- **This document:** one adversarial review of the design and the cut together, on 2026-12-03; what it found is in the Tracking Map. Review of this document stops there. Each plan child's execution document gets its own buildability review.
- **Branches,** through doperpowers:review-code: *high* for H1 (the hub begins to hold content and decides who is sent it), H2 (it is the check that lets an act through with no gesture) and H4 (a third origin into the sheet's door); *medium* for H0, H3, H5, H7 and H8; H6 at the rung each composite's writer names; H9 at the rung its cut names.
- **The lesson B4 and C6 left stands:** H1 and H2 are reviewed by walking every path by which something leaves the hub or reaches a door, not a list of routes.
- **The owner's:** the drawn states before H7 builds; a real phone for the push and the page before H9.
- **Recomposition:** acceptance 1 to 10 as written, on the owner's Macs and phone, with Fleet Web; a scale review, since the children touch one hub and one endpoint.

## Risks & Mitigations

- **The hub becomes worth attacking.** It holds what the owner's agents were asked and told, and screen recordings. Mitigations: section 7's bounds; private sessions kept off; a press that the hub cannot forge (F1). What remains is section 16, and the owner approves it as written.
- **A press applied long after it was pressed.** The bound refuses one whose question or task has changed; the pressed time travels with it; a waiting press can be cancelled; 30 days is the end.
- **Two holders' code in one check.** Section 5 runs in the sheet's holder's endpoint and decides for the board and for messages too. H2 is built on that holder's advice, and the sheet's own tests pass unedited.
- **The first sync of a busy machine.** Up to 2 GiB of a board's files would go up at once. H3 sends the records first and the files after, the open tasks' before the closed ones', and a record shows as not yet whole until its files arrive.
- **A new class of device would reach every reader of the org's state.** One state that lists it, read by an older build, is refused whole. So none is added (section 12); if one is ever wanted it enters reader-first. Acceptance 10 is tested with a reader of before this unit.
- **B7 beside this unit.** H7 and the files part of H3 wait for it. Everything else touches the hub, the protocol package, the endpoint and `mawsd`, which B7 does not.
- **Fleet Web is not this unit's.** Acceptance closes on it. Until it mounts the board and the sheet, the store is proved by a scripted client, and the old phone page keeps working (acceptance 10).
- **What the owner will notice** (the first five were in the question they approved or in their answers; the last two came after, and are told them with the site's sign-in)**.** A press on a sleeping Mac does nothing until the Mac wakes. A copy can be minutes old, or days for a Mac that is off. A new browser must be added from a Mac (F1). A private session's task shows as a number. No notification is doubled, and one can be lost. Face ID about once a month at sign-in. A phone already paired with the old phone page is paired again, once, with the hosted site (section 5).

## Deferred / Out of Scope

**Deferred (may return):** a reader of the board that lists ids at one `seq` and gives tasks one at a time, for a board too large for one read; waking a Mac from the hub; a notification when a press has waited long; the member who acted, kept in a machine's store; a board or a sheet for a member who owns a session and not its machine; a search across machines on the hub; bytes shared between machines; the copy read with no network (the owner: not needed).

**Out of scope:** the hosted site, its look, its shared UI package and its sign-in (Fleet View's); threads, channels and their summaries, which Fleet View adds as a kind of its own on this engine, as a child of that composite; any change to how a door applies an act or how an agent is told; encrypting the store to the owner's devices (R22 ruled against it).

## What becomes of B4, C6 and C9

The ticket plan, which the Task Board's holder applied once the design was approved. In short: MAWS #995, #998, #999, #1000 and #932 are closed; #996 is re-scoped as H7 and #997 as H8; H0, H1, H2, H3, H4, H5, H9 and H10 each have a new MAWS ticket, and H6 a doperpowers one, each citing this document, its child id and the approved baseline. Each child's section names its ticket.

| what | becomes |
|---|---|
| MAWS #995, B4.1 (the endpoint carries the board) | closed as superseded. No remote row for the board is built. |
| MAWS #996, B4.0 (the components take a remote board) | kept and re-scoped as H7. |
| MAWS #997, B4.2 (the app, other machines' boards) | kept and re-scoped as H8. |
| MAWS #998, B4.3 (the phone's board on the old phone page) | closed. The phone's board is Fleet Web's. |
| MAWS #999, B4.4 (the count and the push) | closed. Section 8 replaces the count and the push number; the watch from outside the spine moves to H2. |
| MAWS #1000, B4.5 (files over the remote path, the phone's frames) | closed. Files are the store's bytes (H3); the frame's origin is the site's; the guard against a sibling site's write is built by the hub's holder and on master, and deploying it is the owner's. |
| MAWS #994 (the mark's leak) | fixed on its own, ahead of everything (#1002, merged). The store does not change the attention feed. |
| MAWS #957, B7 | unchanged and not waited on, but for H7 and H3's files, which wait for it. |
| C6.1 (the endpoint carries the sheet) | kept. Its resolver, standing check and put are what a press is judged by. |
| C6.2 (the app, a session on another machine) | kept until H8 replaces its transport. |
| C6.3 (the phone's class, its assertion, the cards' sheet) | its sheet rows and cards, and the sheet's notices on the old phone page, retire at H9. The phone's class stays, since the hosted site's browsers are listed under it (section 12); the push path and the per-act assertion stay for live prompts until H10. Its floor, ownership, is section 6's rule. |
| C6.4 (the remote registration) | kept and changed at H9: its address is the hosted page's, and it is alive while the machine syncs. |
| the count and the quiet machine's watch | kept. The watch is what H2 extends; the count stays while the old phone page lives. |
| MAWS #932 (one gesture for a window of acts) | closed as moot under R25. |
| C9 (a video on a question) | its capture rules stand; "a video's copy stays on its machine" and the refusal of its body to every remote caller do not (R26). The sheet's writer rewrites it. |
| H0, H1, H2, H3, H4, H5, H9, H10 | a new MAWS ticket each, from its section here: #1003 to #1008, #1009 and #1010 |
| H6 | new, in doperpowers, #723: G-sheet with the sheet's holder, as its C10 (#724); G-tasks with the Task Board's; G-words with Fleet View's |

## Tracking Map

**Approved for dispatch by the owner on 2026-12-03** ("Approve (Recommended)"), on the question quoted under "What the owner decided on this design", after their seven answers of the same day. The approved baseline is the commit that folded those answers and that approval, `62385ec88`. The tickets were registered from it by the plan above.

**Revised after H0 was built (2026-12-03).** Building H0 and the advice of three peer sessions made sixteen sentences here false or incomplete. H0's execution document listed them, and this document's writer took all sixteen, two of them in sections marked binding: the link in place of the relay's generation (section 3), and the certificate that names no device (section 5). The same revision took the sheet's holder's corrections (a line's `press` member in place of a fifth `by`, settled by the question sheet's C10; what H9 retires; a private session's question), the hub's holder's advice (below), and this document's writer's two rulings on H0's forks (which passkeys may certify, section 5; a door's "moved" is no answer yet, section 4). None is new owner input. What changed since the approval is `git diff 62385ec88 -- docs/doperpowers/specs/2026-12-03-hosted-store-design.md`.

**Advice folded with the answers (2026-12-03), each taken on its merits and none a condition of the approval.** *From Fleet View's writer:* a press of the hosted site is signed by a key made at sign-in and certified by the device's passkey, so Z2's signer is a native device's key or a certified one (section 5; taken because it keeps every Mac's own check, recovers a browser that lost its storage with no Mac, and changes no shape of the org's state); the site's browsers stay in the phone's class under the press rule, with no new class (section 12; it removes the migration the review's third finding asked for); the member's routes on the site's own origin, same-origin only, and frames on another site (section 12); the addresses (Z8); the older push kept for live requests until H10 (section 8; the first draft would have silenced them); threads and channels as a kind Fleet View adds, where this document had said they are not stored (section 11, Out of scope). *From the sheet's holder:* the bound judged by the step under the lock, key first; a sheet press's fate sent back under the press, since the view cannot say it; a press refused at a door of before the new set, never sent as the phone's lines are (section 4, H4, H6); its conditions on the watch and on the check's module (H2); a private count that is aggregate only (section 6). *From ux-wave:* its six conditions for the app, restated (H8); a waiting done or decline leaves what needs the owner (section 9, H7); a copy's age shown once it matters and a machine's label only among several (H7). *From the hub's holder* (folded after H0): the store keyed by the org and the machine's ref, and a list checked against the relay's connection number once for each list, never against the generation (sections 2 and 3); the nudge sent only on the connection it names, once welcomed, and again at every reconnect (section 3); a file sent again answered as the first time and never written over (section 3); a subscription's capabilities as a list in a table of its own (section 8); the press rule naming every class, and the hosted site's hosts matched as whole names, each deployment naming only its own (sections 5 and 12); and, for H1's build alone, a bucket for each deployment, the class's migration, a switch in place of a rollback, the platform's statement limits and a sweep of press keys (H1). It also asked that lines which read as one session's consent read as advice, under the owner's rule that sessions are equals (H2, H6, H8, Risks).

**Checked in code for this document** (MAWS `69c94e54a`, doperpowers `707376db1`): the hub's objects, bindings, routes, sign-in and push; the endpoint's link, its HTTP calls, its listings rule and its authorization steps; `mawsd`'s process model and the sheet's watch; the board's service and watch; the device's entry and its key's use; the sheet's line schema and bound; the task store, its door, its keys and its files; the sheet's record, door and exits. **Taken from other holders' grounding and not read again:** the host store and its RL10 path (Fleet View's writer); the keep-and-retire reading of C6 (the sheet's holder). **Inferred at writing, and shown since by H0:** that a browser's WebCrypto signature over the protocol package's canonical form verifies in Node and the Worker unchanged (presses signed in Chromium and in WebKit); the platform's row limit, which is 8 MB as measured on the hub's runtime and not October's 2 MB.

**The adversarial review (2026-12-03):** one round, twelve findings, all taken; no second round is run. What each changed: (1) a retry met a bound its own first try had made false, and a sheet's first word could differ from its second: the key is looked up before the record is read, the bound is judged where the line is applied, and a sheet press's answer is the door's receipt (section 4, H6); (2) a waking Mac could apply a press on an old state of the org: a fresh read and the state's age bound come first, standing is read again at the door, and the revocation promise says what it can (section 5, acceptance 5); (3) a third device class makes older readers refuse the org's state, and would gain the right to sign a log's words unasked (section 12, H0, acceptance 10); (4) a late upload could put back a record a newer list dropped: lists are held to the link and records to the latest list (section 3); (5) a change of owners alone left the digest as it was: the digest covers the envelope, and a narrower audience withdraws the old copy at once (sections 2 and 3); (6) messages could be neither withdrawn nor refilled: they are reconciled by stream, a writer in a project (sections 3 and 11); (7) a waiting press's picture was deleted after a day, and a handed press never ended: a press holds its bytes and expires on its own clock (sections 4 and 7); (8) a held reply outlived its signer: checked again at delivery (section 5, H6); (9) one private count told each owner of the other's records, and an answer could name a session its reader may not see (sections 4 and 6); (10) the older push ran beside the new one: one routing decision, and acceptance 8 says at most one (section 8); (11) a board read as two lists, or past its reader's bound (section 9, Deferred); (12) the machine's calls had no contract, H8 lacked its edge to H5, and H9 retired what live prompts still use (H0, H8, H9, Z1, Z3).

| child | ticket | artifact | status |
|---|---|---|---|
| H0 the store's contracts | MAWS #1003 | `docs/doperpowers/plans/2026-12-03-hosted-store-h0-contracts.md` | built and landed: pull request #1013, merged at `b9869e024` |
| H1 the hub keeps the store | MAWS #1004 | its execution document, at dispatch | not-dispatched; dispatchable; the bucket, the site's hosts and the deploy are the owner's |
| H2 a machine syncs and applies | MAWS #1005 | its execution document, at dispatch | not-dispatched; dispatchable |
| H3 tasks through the store | MAWS #1006 | its execution document, at dispatch | not-dispatched; blocked-by H1, H2 |
| H4 questions through the store | MAWS #1007 | its execution document, at dispatch | not-dispatched; blocked-by H1, H2, and H6's sheet gate (C10) |
| H5 messages through the store | MAWS #1008 | its execution document, at dispatch | not-dispatched; blocked-by H1, H2, and H6's words gate |
| H6 sminos takes a press | doperpowers #723; G-sheet #724 | G-sheet: the question sheet's C10 plan, in doperpowers; the other gates at dispatch | G-sheet planned, not built; G-tasks and G-words not-dispatched |
| H7 the components take a store's host | MAWS #996 | its execution document, at dispatch | not-dispatched; waits for B7 |
| H8 the app reads the store | MAWS #997 | its execution document, at dispatch | not-dispatched (deliberately late) |
| H9 the switch-over | MAWS #1009 | its own cut, at dispatch | not-dispatched (deliberately late) |
| H10 live prompts as a kind | MAWS #1010 | its execution document, at dispatch | not-dispatched (deliberately late); required by the owner's answer to F7 |

## For the Task Board composite's writer

Entries this design changes in `2026-11-27-task-board-design.md` (doperpowers). None is edited from here.

- **"What the owner ruled".** R33 (both addresses, equals) is replaced by Fleet View's R18. R32 (the phone holds open tasks only) no longer binds the hosted page, which shows closed tasks and has Reopen (section 9). R28 (the hub is told one number a machine and nothing of a task) is replaced by section 8. R31's limit (no attaching from the phone before MAWS #932) lapses: attaching is offered wherever the page is (section 9). R29 and R30 stand and move to H7 and H8. The rulings R24 to R26 of 2026-12-03 are recorded in Fleet View's composite and not yet in this one. The owner's seven answers and the approval of 2026-12-03, quoted in this document under "What the owner decided on this design", were given to this composite's holder and are its to number: F1 (a browser paired once), F2 (kept as the Macs keep), F3 (unshared yes, private no), F4 (the waiting words), F5 (the local page kept, no new work, asked again two weeks after the hosted site carries tasks and questions), F6 (title and Mac), F7 (prompts stored too, later).
- **"Since the approval".** "B4: no copy of a board is kept off its machine" is reversed (section 1). "B4: a remote act is one line, and the phone's is bound to the task as the machine holds it" becomes section 4's press and bound, with no gesture. "B4: an act whose answer was lost is asked after" becomes section 4's "Once". "B4: the owners' rule holds wherever something of the board leaves the machine" stands, and now also names the hub's places (section 6). "B4: a task is pushed when it comes to wait as blocking" stands as the notice's rule (section 8).
- **D3.** The store stays one a machine, and its one writer stays the door. It gains a copy on the hub, which is no second store in D3's sense: nothing is written to it but what the machine sends. "A file is a copy, and stays on the machine" (D9) no longer holds.
- **D4.** The door is unchanged. A line gains the time it was pressed (H6, the set's next version). The door's keys must be kept as today; nothing shortens them.
- **D5.** Unchanged: the asker is told by its own machine.
- **D8.** "The phone and other machines (B4)" is rewritten: the hosted page is the first-class surface and shows the full board; the MAWS app reads the store for other machines; the local page is F5's.
- **D9.** New limits to state: section 16, whole. "A machine that is off … shows nothing elsewhere" is reversed.
- **B4's section, and the Tracking Map.** B4 is superseded by this document. Its tickets become the table above.
- **X4.** The second registration names the hosted page's address (H9), not the old phone page's.

## For the question sheet composite's writer

Entries this design changes in `2026-11-23-question-sheet-design.md` and in C6's composite. None is edited from here. The sheet's holder's own map of C6 under this direction is what this list was built from, and that holder applied it to both documents on 2026-12-03 (MAWS #1012).

- **§2.3.** "They are never pushed to the hub" and, for a video, "stays on this machine … crosses no channel": both reversed (R22, R26). The capture's four rules stand. The safety argument for capturing a video outside Read needs rewriting, since its copy now leaves (section 7).
- **§3, §4.** The record, the step and the door are unchanged in what they are. In the set's next version a press's line gains a `press` member, which carries its pressed time, and the bound it was shown, while its `by` stays one of today's four; a press's lines wait in a file of their own that an older step never opens; and the apply table judges the bound under the lock, the key first; with X1's rules for a mix of versions, under which a press that reaches an older door is refused before it (H6's G-sheet, which the sheet's holder takes as a child of the sheet's).
- **§4.3.** One state is added before queued: "Sent · waiting for ‹Mac›", which is the hub's and not the record's, and when a press lost, "Not applied: already answered at ‹Mac›" (the owner's words, F4; section 4).
- **§7.** The remote registration's address and what keeps it alive change at H9 (C6's §7 with it).
- **§8.4.** "Reference bodies are fetched on demand over the sealed channel", "no remote caller is served its body [binding]" and "the phone's cards show a video as its file name": replaced by section 10. Pasting a picture is offered on the hosted page.
- **§10.** "An archive or a 'recently answered' list" stays left out, and the store keeps to it (section 7). "Starting a stopped terminal session in order to deliver an answer" stays left out.
- **Acceptance 10, 15 and 21,** and C6's acceptance 1 and 3: each names the passkey gesture, the old phone page, or a body kept off the hub.
- **C6's composite.** §1 [binding] ("read and written on another machine through that machine's endpoint") holds for writes and no longer for reads. §4 [binding] (a remote caller reads the view of what can be acted on) holds, and is what the copy is. §6 [binding throughout] (the phone's class, one gesture an act, "the hub learns no question text") is retired at H9 for the sheet alone: the sheet's rows, cards and notices on the old phone page. The phone's class stays, since the hosted site's browsers are listed under it (section 12), and the old page's push path and the per-act assertion stay for live prompts until H10 (section 8). A private session's question raises at most one push, which names nothing of it (section 6). §7 changes as above.
- **C9.** Rewritten by its holder around R26.
- **X2.** "This line is what keeps a sheet's content off the hub on that path": the reason lapses.

## For the Fleet View composite's writer

Entries this design changes or settles in `2026-11-28-fleet-view-design.md` (doperpowers). None is edited from here.

- **Open question 2** (the read state for messages): settled by section 11. The mark is the hub's own, written by the page and the app.
- **Open question 3 (c)** (the store): this document. Fleet Web's browsers are paired once (the owner's F1) and listed under the phone's class; each press is signed by a key made at sign-in that the paired passkey certified (this writer's refinement, section 5), which the owner is still to hear from this writer: Face ID about once a month, and a synced passkey signing in another of their devices with no Mac.
- **D5, Messages.** "The source is each machine's own … not through the hub" is replaced: the page reads the store. A reply is a press (section 11).
- **D7.** What the store needs of the site and the sign-in is section 12. The lines the grounding already found false (the hub stores no session content; messages are read from each machine) are this unit's doing.
- **Open question 5** (the owner's acts sminos refuses a surface): each is a press with no record (section 11), and its door is sminos work this unit does not design.
- **D6, the strip.** The owner answered F7: prompts are stored too, later. H10 is the store's side; the strip reads it and answers by a press. Until H10 the old phone page answers prompts and the older push announces them.
- **The sign-in** (section 12): the certificate alone is no sign-in, since every press carries a copy, so the certified key also signs a challenge the hub made for that sign-in, and the hub's answer tells the page its device. A passkey certifies only where its relying party is one of the hosted site's hosts, which each deployment of the hub names in its settings (section 5), so a phone paired with the old phone page pairs again with the site. The owner should hear this from this writer, along with the monthly Face ID.
- **Z4 and Z7** are read by Fleet View's writer when H1 and H7 draft them; **Z8** is this writer's, as given on 2026-12-03.
- **A kind of Fleet View's own.** Threads and channels are stored as a kind this composite adds on the store's engine, with a sminos door for the owner's channel acts; Z6 says what a kind must give. This document's first draft had them unstored.

## Outcomes & Retrospective

Pending: written when the unit closes. Closing is a recomposition check: verify the acceptance above as written, then retrospect.
