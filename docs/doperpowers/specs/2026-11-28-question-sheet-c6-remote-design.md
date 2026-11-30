# The question sheet on the phone and on other machines (2026-11-28)

> **Parent:** `docs/doperpowers/specs/2026-11-23-question-sheet-design.md`, child C6, parent pin `da931831a` (MAWS master). **Level name:** C6 of the question sheet (board ticket 871, under 600). **Consumes:** the sheet's record and the writer's door as C2 landed them (the parent's X1 and X2: doperpowers `main`, the set at version 1, digest `594200ae…e277`); the spine's sheet service and the shared components as C3 landed them (X5: `src/services/sheet/`, `src/shared/sheet/`, `src/renderer/src/sheet/`); the local page's registration as C4 landed it (X4); the remote endpoint and its offer table (`src/endpoint/`), the sealed channel (`apps/org-protocol/`) and desk-web's cards (`apps/desk-web/src/cards/`, `src/views/cards/`). Children dispatch per their grain hint, each carrying its section as its spec; each child's artifact opens by citing this document (path, child id, this document's pin).

## Purpose

A session's question can be answered today from the phone and, in the MAWS app, for a session that runs on another Mac. The sheet replaces today's question tools, and the owner's ruling is that nothing in use stops working at any step. So before any session's default changes to the sheet (the parent's C7), a sheet question must be answerable from every place a question is answerable today: the phone's cards and the MAWS app on another machine. This unit builds that, once, for both kinds of session.

It also gives one thing that does not exist today. The phone answers a terminal session's question and a MAWS-run session's built-in question (`question.requested`), but it draws a question asked with MAWS's own `ask` tool as "waits in MAWS" (`apps/desk-web/src/cards/cards.ts`, `views/cards/ChannelCard.tsx`). With the sheet, every question of a MAWS-run session is answerable there.

## Parent-Level Acceptance

1. **The phone.** A person who owns a session, on the phone's cards, sees that the session has open sheet questions, opens its sheet, answers, dismisses and takes back, each under a passkey gesture, and the session receives the answer. It holds for a terminal session and for a MAWS-run session, running or stopped, a stopped MAWS-run session with nothing else waiting included.
2. **Another machine.** In the MAWS app on one Mac, a session that runs on another Mac shows its sheet in the side sheet, its transcript rows read their answers, and an answer sent there reaches the session. It holds for both kinds of session.
3. **A body stays off the hub.** A reference's body is fetched when the person opens it, over the sealed channel; nothing the hub stores or logs holds it.
4. **Once.** An answer resent over the remote path (a lost acknowledgement, a reload of the phone's page, a second press) is applied once.
5. **Permissions as today.** A remote caller reads a session's sheet only where it may view the session and writes to it only where it may converse with it; a phone only for a session its member owns, only what is on the sheet to be acted on, and only as lines that match what the sheet holds at that moment. A caller that holds less is refused, for both kinds of session.
6. **Reach.** A machine whose endpoint carries sheets to the phone registers a surface with `reach: remote`. A terminal session started under `SSH_CONNECTION` on it takes the sheet when the phone can reach that session, and its terminal line links to the session's sheet on the phone's web app; a session the phone cannot reach keeps today's tool.
7. **Nothing in use changes.** With the sheet's setting off, every remote surface behaves as before: today's question and permission cards, today's answers, today's notifications. That holds across versions: an older app, an older phone page and an endpoint with only part of this unit are sent nothing they would find malformed, and today's cards and notifications keep working for them. One limit is stated and not built around: the count on the hub is not negotiated, so a phone page still running older code lists a session that has only sheet questions with no card, until it reloads.

## Grounding Baseline

Read on MAWS `origin/master` at `da931831a` and doperpowers `origin/main` at `68520df54` (sminos 1.65.0), 2026-11-28.

- **No remote hop knows the sheet.** The endpoint's offer table has no `sheet.*` row (`src/endpoint/offers.ts`), sminos's remote code holds no sheet code, and desk-web imports none of the components. All five `sheet.*` commands are refused `not-offered` to every remote caller (step 1 of `src/endpoint/authorize.ts`); the `no-rule` rows of `src/endpoint/by-effect.ts` and the `no-target` refusal of `sheet.list` are reached only under a test's fixture table (`test/endpoint/grades.test.ts`).
- **The MAWS app would refuse to send them.** `dispatchOverLink` sends only a command graded plainly `list` or `view`; the sheet's grades are by-effect objects (`src/main/machines/remote/dispatch.ts`). The renderer's sheet store reads the local machine alone (`src/renderer/src/stores/sheet.ts`), and the side sheet's `openSheet` returns at once for a remote session (`src/renderer/src/tools/sheet/SheetTool.tsx`).
- **The phone's device class names four commands** (`endpoint.listings`, `session.answer`, `sminos.answer`, `sminos.decide`: `WEB_CARDS` in `authorize.ts`), sends no call, subscribes to one view (`cards`) and to no feed. Its code is served by the hub and is not trusted (the remote layer's design, §5.10): a passkey gesture proves presence, not intent, so the endpoint admits an answer only to a request that is pending, and the executing side checks a digest of the request as it was shown.
- **The phone's board lists a session only while the hub's count for it is above zero.** The count comes from the endpoint's notifier (`src/endpoint/notify.ts`): one number per session, from sminos's requests for a terminal session and from the engine host's broker items for a MAWS-run one. The hub sends every member's app the whole map of counts of listed sessions (`apps/desk-hub/src/objects/relay.ts`), and the browser cuts it to the sessions its member owns (`apps/desk-web/src/cards/board.ts`).
- **A sealed message is at most 4 MiB** (`MESSAGE_MAX_BYTES`, `apps/org-protocol/src/channel.ts`), with headroom reserved for its envelope; a call result over it answers `too-large`. The sheet service serves a body of up to 16 MiB (an image as base64, a third larger on the wire). A model holds every key's verdict and every closed question for the record's life (`src/shared/sheet/read.ts`), so it grows with a session's age whatever is open.
- **The machine's ledger of acts keeps no session for a sheet act.** The endpoint forwards the member and the device, and a target only for an artifact (`src/endpoint/actions.ts`); the spine reads a target from an input's `appSessionId`, never its `session` (`src/services/machine-ops.ts`). The requester's device class is not forwarded.
- **Sheet attention items cross to another machine's app for MAWS-run sessions only.** The machine's `attention` feed places each session as a MAWS-run one; a terminal session's member record is of the other kind, so its items are dropped for every caller (read from `src/endpoint/attention-feed.ts`, `targets.ts` and `rl10/members.ts`, not yet run). Which items are silent is carried by the local change event and by no snapshot (`src/shared/ipc/schema/attention.ts`).
- **A resent line is already applied once** by the step (`sminos_sheet_step.py`: a line whose key has a verdict is set aside, and verdicts are never pruned). A retraction that names a key the record has not seen reserves a verdict against that key's later arrival.
- **Every line that arrives over MAWS's wire is stamped `by: 'maws'`** (`src/services/sheet/service.ts`); the set also knows `desk` (`src/shared/sheet/model.ts`).
- **sminos's start choice asks only whether a surface that suits is alive** (`sminos/hooks/mods/sheet-model.tsx`), not whether this session can be reached through it; the terminal line prints the surface's `url` with `/s/<session>`.

## Design

### 1. The carrier

A sheet is read and written on another machine through that machine's **endpoint and its spine's sheet service** **[binding: both surfaces and both kinds of session rest on it]**. The service already reads every record under the sminos home whichever kind of session wrote it and appends through the door (`sminos sheet put`), and the endpoint already routes calls and acts to the spine (the `machine` executor, with its `machine.op` ledger).

sminos's remote operations, which carry today's terminal question to the phone, were weighed and lost. A session operation there needs a terminal session, a live bridge, a running session and a hub project (`sminos_rpc.py`), and refuses a MAWS-run session by design. A sheet must take an answer for a stopped session of either kind, which is the point of the sheet being a file. Carrying it there would mean a second reader of the record and a second path to the door, against the parent's X5 ("C4 and C5 add no reader") and X2.

The endpoint authorizes by a session's record among its members, so a terminal session in a project the endpoint does not relay cannot be answered remotely at all, and a private session has no listing and no count on the hub, so it is not on any phone's board (a native device still reaches it over the channel). Both are today's limits, and section 7 keeps such a session on today's tool under SSH.

### 2. Which session, and who may

**One resolver [binding: every remote path uses it, so no two can disagree about whose sheet a session id names].** A sheet is named by the engine's session id, for both kinds of session. Neither existing target rule fits: the `session` rule places every id as a terminal session, and a MAWS-run session is listed under its app session id, which can have named more than one engine session (a `/clear`). The sheet's resolver takes an engine session id to exactly one session record, the one that names that engine session now, and ranks the caller on that record by the same lookup the session's own commands use: its kind, its durable hand-off, and the spawner's standing before hand-off. A session id is a terminal session's where sminos holds a terminal session's record of it; otherwise the index says which app session's record names it now, and one that no record names is refused. It never ranks a caller by another engine session's placement: after a `/clear` the old engine session is ranked on its own record alone, once the index holds its transcript as one, and never through the app session that moved on. The direct calls, the act, each row of a list, each attention item and each feed message go through it.

Its consequence, stated once: a caller holds on a session's sheet exactly what it holds on the session. Which record names a session id is part of that standing, not a fact read once: the resolver is evaluated again wherever standing is checked, on the index's binding read synchronously in the step of the hand-over (the index is in the endpoint's process while the spine is loaded). Nothing read before a wait is the proof after it: a feed message that waits for room is checked when it is taken. Where the spine is not loaded in the endpoint's process in that step, the answer is that the sheet is unavailable; that includes a machine whose spine an older app still holds. A result that depends on the sheet (a call's answer, a feed's message, an act's completion, a query's reply) is published only if the caller's standing still holds as the result is handed to the channel, and a caller that loses its standing is told the session is gone from its view and nothing more; a put the door already accepted is neither undone nor run again, and its completion then says only that its outcome is unknown to this caller. Nothing a caller below the floor can observe depends on a sheet it may not view: not a list's other fields, and not whether a read failed. In an output that names several sessions (a list, the attention list and feed, the phone's pages) only the spine's readiness, read before any row, makes the whole answer unavailable; a row whose own binding cannot be read in that step is left out as one the caller may not view, and is shown at that session's next change or the caller's next read. Nothing says that a row was left out, since that would tell a caller that a sheet it may not view exists. An index that is not ready touches a device's sheet items alone: the attention list leaves out a sheet item it cannot judge, the attention feed holds back one the device has not been given and asks again, each retry a request that can load the spine, and it ends as unavailable only where the device already holds a sheet item whose standing can no longer be checked; every other attention item goes as today.

**The act keeps its session.** A sheet act is stored in the machine's ledger with its session as its target, so a later query of it is authorized against the session as it stands then, not against the machine. A query of an act on an engine session that no record names any more is refused, and a surface then shows that Send as not confirmed. The endpoint hands the machine side the requester's device class beside the act, outside anything the caller wrote.

**`by` is the endpoint's to say [binding: a caller cannot choose who it claims to be].** The machine side stamps every remote line from that class: `desk` for the phone's class, `maws` for a native device. A `by` in a caller's line is overwritten. The record does not name the member (Deferred).

**Keys are the caller's.** A remote Send carries the keys its surface minted (the parent's §4.2), so the same lines sent again, in the same act or in a new one, are the same lines to the step. The act's operation id in the ledger guards a replay of the act; the keys guard a resend of the lines.

### 3. What a native device may ask

| name | kind | holds |
|---|---|---|
| `sheet.view` and `sheet.lookup` (section 4) | call | `view` on the session |
| `sheet.body` | call | `view` on the session |
| `sheet.put` | act, with the step-up `sminos.answer` has today | `converse` on the session: a line is an answer, a dismissal or a retraction, and nothing in a line raises it |
| `sheet.list` | call | cut per session to those the caller may view |
| the `sheet` feed | subscription | cut per session, as the `attention` feed is |
| `sheet.upload` | – | not offered in this unit (the owner's ruling of 2026-11-28, "Not in this round"); registered as a later ticket. |

A capability, `rl2.sheet`, is listed by an endpoint that offers these and by a device that reads them. A device asks nothing of the sheet from an endpoint that did not list it, and the endpoint sends a device that did not list it no sheet feed message and nothing changed in a message it already receives. The app lists it from C6.2 on, with its reader of what a listing device is sent; until then only the endpoint lists it.

**Live updates.** A machine feed named `sheet` carries what `sheet.changed` carries locally (a session and its summary, or null), cut per session by the resolver. A device reads a view only for a session it shows, as a local window does. A remote list and the feed's snapshot hold only sheets with something on them, since a record outlives its questions and the whole list grows with a machine's age; a sheet that drains is still told as a change. A remote list says nothing of the door, whose state is the machine's and moves when anyone's sheet is read, nor does the view of a sheet that cannot be answered; the feed repeats an unchanged summary only for a sheet that can be answered.

**Attention.** For a device that listed `rl2.sheet`, the `attention` feed and the attention list place a sheet item by the resolver, so a terminal session's items reach another machine's app from C6.2 on (first proven by a test that fails on master); a device that did not list it is sent the feed in today's shape and without a terminal session's items, so today's app is shown no row it cannot open, and each MAWS-run session's sheet item it is sent is admitted by the resolver on the item's own engine session (today's cut ranks an item by its app session's placement, which can have moved on). A message whose shape changes for the capability changes only where both the device and the endpoint listed it. Silence is carried in the feed's snapshot as well as in its changes, for a device that listed the capability: a device that subscribes after the daemon's first scan, or after the app's own quiet period at start, still learns which waiting questions were there all along and raises no notice for them (the residue C3 left for this unit). The sessions of an attention snapshot, of the attention list and of coalesced changes go in the order of the earliest item of each that this caller is sent, ties by app session id, for every device: today's order was the order sessions entered the endpoint's map, which a hidden item also moves, so it could not be kept without telling a caller that a hidden item exists. It is today's order except where an earlier item settled, a restored item arrived late or times tie; today's app shows it only in the order of the notices raised after a reconnect.

### 4. The remote view, and size

The sealed channel's 4 MiB bounds every message, and a model grows with a session's age. So no remote caller is sent the model. **A remote caller reads a view of what can be acted on [binding: it is what keeps an old session answerable, and what bounds what a phone can read]:**

- the outcomes pending delivery, the questions hidden by a queued dismissal, the queued lines, and the open questions in the sheet's order with what is queued on each;
- as one sequence of items cut into pages by their encoded size, every collection in it and no item split. An item that alone is too large for a page (a question imported from an old call has no size bound, and a pending outcome's labels are bounded each but not in number) is sent as a stub with its id and header, and its card says it is too large to show on this device; the items after it are still sent. A pending outcome's stub carries the small fields its schema requires, so a surface's model stays whole. A question can turn into a stub without its revision moving, when a large answer is queued on it elsewhere: a draft on it is kept and left out of Send. A real sheet fits one page; the rule exists so that no content of a record can make its sheet unreadable.
- each page names the cut it belongs to, a digest of the whole view, and how many pages that cut has (the model's sequence number does not move when a line is queued or a reference changes, so it cannot name a cut). A surface treats the pages as a sheet only when it holds every page of one cut, and until then keeps what it has: the components drop a draft whose question is absent from the model, so a part of a view must never be handed to them as the whole.

What is closed is answered by lookup: the fate of the keys the caller names (a surface asks for the keys of its own Sends), and, for a native device, the closing of the question ids it names (the transcript's rows ask for theirs). Each lookup takes a bounded number of names, and an entry too large for the answer is answered as too large, so a lookup asked again always gets further.

A body is fetched whole or not at all: one over the bound, as it would be encoded, answers as too large, and the card draws "Too large to show on this device." in the reference's place, its path and line range still shown. The shared reference viewer draws that case; the local page never meets it.

The view is a command of its own, `sheet.view`, and its lookups another, `sheet.lookup` (fixed by C6.1): `sheet.read` keeps one meaning, the whole model, and is offered to no remote caller. The local windows and the local page keep reading the model.

### 5. The MAWS app, for a session on another machine

Main gains an adapter for the sheet over a machine link (the view and its lookups, the body, the act with its step-up, the feed), and the renderer's store holds sheets per machine. The side sheet opens for a remote session (its guard for one is removed), and the transcript's row and the waiting card draw from the store as for a local one. The host the components get for a remote session has no `saveImage` and no `openFile`: a paste is not offered there in this unit, and a reference's file lives on the other Mac.

A session whose machine's endpoint does not list `rl2.sheet` shows what it shows today: its attention item opens the session, with nothing to answer in. The app asks such an endpoint for nothing of the sheet: an older build would close the channel on a feed name it does not know, where a build that has the feed and withholds the name refuses it.

### 6. The phone

The phone's class is the narrowest the endpoint knows: a page whose code the hub serves and the endpoint does not trust, held by a passkey, which may answer what is asked of a session its member owns. This unit widens it by the sheet and keeps that boundary **[binding throughout this section: the class's reach is security-relevant and is reviewed at the high rung]**.

**What it reads.** The phone names neither the view nor `sheet.list` nor a feed. Its `cards` view of a session it owns gains a sheet part: section 4's view, supplied by the spine's sheet service, so it exists for a stopped session and for a MAWS-run session with no other item waiting, and it names the engine session id a put takes. The endpoint sends the part's pages in full on that subscription, at its start and again when the sheet changes; the phone names no page and no continuation. In the phone's part a pending outcome carries the receipt its card draws and not the answer's text, which may be another surface's and long. The phone has no lookups: the fate of a Send is its act's result, which the phone asks for again by the act's query, as the class does for its answers today, and no closed question is shown. It may name `sheet.body` for a reference of a question that is open in that view, and for nothing else: no upload, no answer's text file, no reference of a closed question.

**What it writes.** `sheet.put`, for a session its member owns, under the passkey assertion every act of the class needs, and bound to what the sheet holds:

- beside its lines the act says, for each answer and each dismissal, the question's id, its revision and a digest of the question as the view gave it. The machine side reads the record and admits the line only if that question is open with that revision and that digest. A dismissal is bound this way too, although a dismissal's line carries no revision.
- a retraction is admitted only if the line it names is queued in the record. The phone therefore settles a Send it is unsure of (it sends the same lines again) before it takes one back, and a retraction never arrives ahead of its line.
- a line whose key the record already knows is passed to the door without the check, since the step answers it with what became of it and applies nothing.
- one line that fails refuses the whole act, before the door is called.
- a Send kept for a resend keeps what it said beside its lines; it is never rebuilt from the sheet as it reads later.

The check is made before the door is called, not under the door's lock, and that is enough for what it is for. It keeps an act from landing on something other than what was pending when the person confirmed; it cannot make untrusted code honest, since the page computes the digests itself. In the instant between the check and the append an answer is still decided by the step's own revision check, under its lock, and a dismissal can land on a question rewritten in that instant, as it can from every surface, since a dismissal's line carries no revision. A conditional append inside sminos's door was weighed and lost: it would move the phone's rule into the writer's door (the parent's X2) to close a window that no caller controls.

A native device's put is not bound this way: its code is the app's, and the door's own checks hold for it as for a local surface.

**The gesture.** One Send is one act and one gesture, however many answers it carries. A lone Dismiss or Take back is its own act and its own gesture, at once (the owner's ruling of 2026-11-28, "Ask at once"); the owner sees it on the built screens before it ships.

**The count.** The endpoint's notifier tells the hub one number per listed session. A session's open sheet questions are added to that number as a contribution of their own: the number told is the sum of what each source holds for the session, a source that restates its set changes its own contribution only, and what each contributed is kept across a restart, whichever source reports first after it. A MAWS-run session's sheet is joined to its listing through the resolver, since its listing is under its app session id. The count is visible on the hub to every member of the org, as today's is; the sheet adds to the number and adds no field, so what a member who does not own a listed session can learn is what they can learn today, that something waits there.

**The push.** The hub pushes to a session's owners when its sheet gains a question the endpoint had not counted, once for all the questions one observation adds, for both kinds of session. It follows question ids and not the number, so a question answered while another arrives still pushes. A question the notifier has already counted does not push again, a restart of the endpoint included, and at the first start of a build that counts, the questions found waiting are counted without a push (the owner's ruling of 2026-11-28, "Push once per ask"; the next paragraph says what a restart keeps). The hub learns no question text from this unit. (A question's text already reaches the hub in the project log, the parent's §11; a reference's body does not.)

**A quiet machine [binding: a question asked in a terminal session on a machine where nothing is open is counted and pushed].** The count and the push cannot depend on a channel, an app or a working session being there, because the person the push is for has none of them open. Today's question reaches the notifier from sminos over its link to the endpoint, whatever the spine's state. A sheet question is a line in a file, the only watcher of the records is the spine's sheet service, and the spine is released when the machine is quiet (no open channel, no app, no session at work), after which the daemon may start again as a new process. A MAWS-run session asks only while it works, which keeps the spine loaded; a terminal session does not. So the build that counts sheet questions also watches the sheet's records from outside the spine while the spine is not loaded, and takes a change there as an event that loads it, as an engine host's event does and without waking an engine host; the service's first scan then tells the notifier what each sheet holds. That watch reads no record and is not a reader in the parent's X5 sense: it says only that something changed. It has a slow fallback that does not depend on file events, as the followed files on master have, since a lost event here is a lost push. The watch as the means is advisory. sminos telling the endpoint over its link was weighed and lost: it is a change in a second repository, it reaches only a session with a live bridge, and the count would still need the spine's read. A standing hold for every paired device was weighed and lost: it keeps the spine loaded for good.

Because the endpoint now starts again after most quiet periods, "found waiting at a start" cannot mean "not pushed": that would drop the push for the very question that woke the machine. The notifier keeps the ids of the sheet questions it has counted beside the counts it keeps today. A question whose id it holds does not push again after a restart; one it does not hold pushes when it is first observed, also when that is at a start. Only where nothing was kept (the first start of a build that counts, a lost file) are the questions found waiting counted without a push.

**Versions.** The phone's part is gated apart from the native one: an endpoint lists a second capability, `rl2.sheet-cards`, only from the build that serves the phone's sheet part and its rows, so a phone page can tell an endpoint that has section 3 alone from one it can use. The notifier counts sheet questions only from that same build. A sheet count reaches the hub only from a session that took the sheet, which is opt-in until the parent's C7, and desk-web's drawing is deployed before any machine's build counts; a phone page still running older code shows such a session's row with no card until it reloads, which is said in the tracker and not built around.

**The sheet on the cards screen.** desk-web imports the two directories of X5 as the local page does (its aliases already match; its stylesheet needs the components' directory as a class source). Its host says `by: 'desk'`, sends through the sealed act, fetches a body through the sealed call, and offers no paste and no file control. It keeps a Send's lines and keys in the browser's storage before the act leaves, so a resend after a reload goes under the same keys. Everything it stores for a sheet (drafts, what was seen, Sends in flight) is kept under the member, the device's pairing, the machine and the session together, is removed at sign-out and at unpairing, and is offered again only after the session's view has been read again under the same member: the web app's origin serves every member and every machine, where the local page's serves one daemon.

**The link's address** on the phone's web app names the machine and the session (section 7's registration carries the machine) and opens that session's sheet. Where the member's listings do not name that session on that machine, the page says the session is not on this person's cards and names `sminos sheet` in the terminal. The address carries no secret.

The sheet stays inside the lazily loaded cards part of desk-web: the grid's first load keeps its budget (`e2e/phone-load.spec.ts`).

The local page's three known costs were checked against the phone. Its 1.34 MB start is the price of its gate against a stranger on its loopback port, which desk-web does not have. Its sliced responses and its stall rule belong to `mawsd`'s HTTP server; the sealed channel has its own framing. The missing `silent` is section 3's for the app and "questions found at start do not push" for the phone.

### 7. Reach, and a session under SSH

The parent's §7 says a machine's registration turns to `reach: remote` when its endpoint carries sheets. As C2 and C4 built it, that would break the link: a session's terminal line prints the registered `url` with `/s/<session>`, and `mawsd`'s is `http://sheet.localhost:47590`, which a person at the far end of an SSH connection cannot open.

So `mawsd`'s own registration stays `local`, and **a second registration with `reach: remote` is written beside it** **[binding: it changes the parent's X4 and §7, which the parent's writer rewrites]**. Its `url` is the phone web app's origin. It is written and kept alive only while the machine's endpoint is enrolled, lists `rl2.sheet-cards` and is connected, and it names the projects that endpoint relays and the machine, so that the link a terminal prints opens that machine's session and no other's. It is written in a form a reader of the set's version 1 does not take at all (a file version that reader skips): a version-1 reader takes any alive registration with `reach: remote` under SSH and ignores a field it does not know, so an older plugin beside a newer MAWS would otherwise take the sheet for a session nobody can reach.

**A session takes the sheet under SSH only where the phone can reach that session [binding: it changes the start choice, the parent's X6].** A remote registration that is alive is not enough: a session in a project the endpoint does not relay, or a private one, has no card on any phone, and with the sheet it would lose a terminal dialog that works today for a link nobody can use. So under `SSH_CONNECTION` the start choice takes the sheet only when a remote registration is alive, names the session's project, and the session is not private; otherwise the session has today's tool. That is a change to sminos's start choice and a new version of the registration's file, both in the set's next version. A session that already has open questions or owed outcomes still takes the sheet whatever the surfaces say (the parent's §7), so that its sheet is drained. How the start choice knows the session's project and privacy at that moment is this unit's last child's to settle with the parent's writer; a session that turns private after it took the sheet is answered in its terminal with `sminos sheet`, which the terminal line names.

This is the unit's one change that alters what a session takes, so it lands last, after the phone has been seen answering a sheet live.

### 8. What this design leaves out

- **Today's `ask` on the phone.** It is retired when sessions change to the sheet (the parent's C7); the phone gets the sheet only.
- **The local page for a session on another machine** (the parent's §10).
- **A pasted image from another Mac's MAWS app** (the owner's ruling: not in this round) **and from the phone** (the parent's §8.4).
- **Who answered, by member.**
- **A body in parts.** One over the bound is not shown remotely.

## Children

### C6.1: The endpoint carries the sheet — plan

- **Purpose:** A device that may view or converse with a session on another machine can read its sheet's view, fetch a body, append lines and follow changes, under the endpoint's grades, for both kinds of session; and what both surfaces share exists once.
- **Acceptance:** In the endpoint's suites, with test devices over the sealed channel, for a terminal session and for a MAWS-run session:
  - a caller holding `view` reads the view, its lookups and a body and is refused a put; one holding `converse` puts lines; one holding `list` or nothing is refused each, and `sheet.list` and the feed show it no such session;
  - the resolver: an engine session id an app session named before a `/clear` is never ranked through that app session (it is refused while no record names it, and ranked on its own record once the index holds its transcript as one); the spawner is admitted before hand-off and not after; a caller that loses its standing while a body or a feed message is on its way is not sent it;
  - an act replayed under its operation id is answered from the ledger and does not reach the door, and the same lines under a new operation id reach it with the same keys (that the step then applies them once is proven live, against the real door); a query of a sheet act after the caller lost the session is refused, and the completion of a put whose caller lost the session while the door ran says its outcome is unknown and nothing of the sheet;
  - a line arrives stamped by the requester's class whatever it claimed;
  - a view of a record whose closed history alone exceeds the bound still lists a small open question, which is then answered; so does one whose pending outcomes alone exceed a page, and one with an oversized item ahead of the small question, which arrives as a stub; a surface handed one page of two keeps its drafts; a body over the bound answers as too large and the reference viewer draws it;
  - the `sheet` feed tells a change to a subscriber that may view the session and to no other; a terminal session's sheet attention item reaches a remote subscriber; a device that subscribes after the first scan learns which items are silent;
  - the phone's class is offered none of it, and a device or an endpoint that did not list `rl2.sheet` is sent nothing new, with today's question and permission paths unchanged for it.
  Live, on one Mac: a scratch native device (the remote bench's) against a real record and the real door, a view read, a body fetched, a Send applied, the same Send under a new operation id applied once, their sizes and times recorded.
- **Edges:** blocked-by: — (the parent's C2 and C3 have landed). blocks: C6.2, C6.3.
- **Contracts:** owner of Y1 and Y2.
- **Design inheritance:** sections 1 to 4, binding where marked. Advisory: the feed as a machine feed of its own and not a part of `attention`; the list cut modelled on the cut `channel.history` uses for both kinds of session (`src/endpoint/calls.ts`, `channel-view.ts`); where the class is handed to the machine side. The parent's C5 is building beside this child in `src/services/sheet/` (a new `owed.ts`) and `src/engine-host/`; this child's changes to the service are its remote handlers.
- **Required:** required.
- **Status:** landed (ticket 899 closed). Milestones 1 to 3 at master `ae747ca8f` (#915), the live run at `95f3cbf42` (#916): every step passed on a second Mac, no defect in shipped code. Its execution document `docs/doperpowers/plans/2026-11-28-question-sheet-c6-1-endpoint.md` carries the as-built notes the next two children read, and its Outcomes. The high-rung branch review returned eight findings, all of one kind (something below the floor observable through a refusal, its timing, an order, or a feed ended by a hidden sheet), fixed in three rounds; the retrospective's lesson for C6.3 is to walk every publication path against section 2's floor sentence rather than a list.

### C6.2: The MAWS app, for a session on another machine — plan

- **Purpose:** The side sheet, the transcript's row and the waiting card work for a session that runs on another Mac.
- **Acceptance:** Acceptance 2 and 4 in the remote e2e group, for both kinds of session: the side sheet opens for a remote session and shows its questions; an answer sent reaches the record; a Send resent after a dropped link is applied once; a transcript row reads a closed question's answer through the lookup; a remote machine without `rl2.sheet` shows today's behaviour; a remote daemon's restart raises no notice for questions already waiting, also when the app has been running for longer than its quiet period. Live on the owner's two Macs at recomposition.
- **Edges:** blocked-by: C6.1; its check of a MAWS-run session's delivery also the parent's C5. blocks: the parent's C7.
- **Contracts:** consumer of Y1 and Y2.
- **Design inheritance:** section 5. This child adds `rl2.sheet` to the app's capabilities together with its reader of the attention feed's snapshot and changes in the shapes C6.1 fixed; until it lands the app lists none of it. Advisory: the adapter beside the existing lane adapters in `src/main/`; the store keyed by machine.
- **Required:** required.
- **Status:** not-dispatched (blocked-by C6.1).

### C6.3: The phone — plan

- **Purpose:** A session's sheet is answered from the phone's cards, and the phone is told when one has questions.
- **Acceptance:** Acceptance 1, 3, 4, 5 and 7 for the phone's class, in the endpoint's suites and desk-web's e2e group with a virtual authenticator:
  - a member's own session's sheet is read, answered, dismissed and taken back, each act under an assertion, for a running and a stopped session of each kind, a stopped MAWS-run session with no other item included, whose answer is delivered after it resumes;
  - another member's session is refused; the view by name, its lookups, `sheet.list`, `sheet.upload` and the feeds are refused to the class; a body is refused for an upload, for an answer's text file and for a closed question's reference; a long answer accepted from another surface is absent from the phone's part beyond its receipt; a sheet of two pages arrives whole on the subscription; the fate of a Send whose acknowledgement was lost is read by the act's query after a reload;
  - a valid assertion does not carry a line that does not match: an answer or a dismissal for a question rewritten since, or replaced under the same id, is refused; a retraction of a key the record does not hold is refused; one bad line refuses a batch; a line whose key the record knows is answered with its fate;
  - a Send resent after a reload carries the same keys; a second member in the same browser is shown none of the first's drafts or Sends;
  - the count is the sum of a session's sources: a permission waiting beside sheet questions is neither hidden nor cleared by the other, in either order after a restart; a question added while another is answered pushes once, today's permission pushes unchanged; a restart restates the count without a push; a question asked in a terminal session while the spine is released and no channel is open is counted and pushed once, and is not pushed again at the endpoint's next start;
  - the member who does not own a session receives no frame from this unit beyond the count they receive today;
  - a reference's body carries a marker that is absent from what the hub stores and logs, and is not requested until the reference is opened;
  - with the setting off, also for a session that already has a sheet, and with an older phone page, an older endpoint and an endpoint that has C6.1 alone: today's question and permission cards draw, answer and notify as before; the older page shows the stated limit and a reload shows the sheet;
  Live on a Mac with the hub and a driven browser, for a terminal session and a MAWS-run session, the answer's time over the relay measured against the phone's timeouts; and the built screens on a real phone put to the owner, with the gesture per act.
- **Edges:** blocked-by: C6.1; its live check for a MAWS-run session also the parent's C5. blocks: C6.4.
- **Contracts:** consumer of Y1 and Y2; owner of Y3 and Y4.
- **Design inheritance:** section 6, binding, the owner's two rulings in it (the push once per ask; a gesture at once for a lone Dismiss or Take back) included.
- **Required:** required.
- **Status:** not-dispatched (blocked-by C6.1).

### C6.4: Reach, and a session under SSH — brief (both repositories)

- **Purpose:** A machine that can carry sheets to the phone says so, and a terminal session under SSH takes the sheet where the phone can reach it.
- **Acceptance:** Acceptance 6. With the endpoint enrolled, listing `rl2.sheet-cards` and connected, a second registration with `reach: remote`, the phone web app's address for this machine and the relayed projects is alive beside `mawsd`'s, in a form a version-1 reader skips, and is not alive 30 seconds after the endpoint loses its enrolment or its connection; an older plugin on the same Mac, under SSH, has today's tool. Live on one Mac over a real SSH connection, with the setting on: a session in a relayed project takes the sheet, its line links to `/s/<session>`, and the question is answered from the phone's web app; a session in a project that is not relayed, and a private one, on the same Mac in the same state, have today's tool, unless it already has a sheet to drain; a local session still gets the local page.
- **Edges:** blocked-by: C6.3, seen live. blocks: the parent's C7.
- **Contracts:** writer of the parent's X4 and a change to its X6, both as section 7 revises them, through the parent's writer.
- **Design inheritance:** section 7.
- **Required:** required.
- **Status:** not-dispatched (deliberately late: it changes what an SSH session takes).

## Cross-Child Contracts

- **Y1 · The endpoint's sheet surface.** The resolver (section 2); the act's stored target and the class handed to the machine side; the `by` stamp; section 3's names, kinds and grades, `sheet.view` and `sheet.lookup` among them; the capability `rl2.sheet`; the `sheet` feed's name and message; the attention feed's bodies for a device that listed the capability; the view's pages, cut, stub and lookups (section 4); and the endpoint's reads of the spine for them (`sheet.session`, `attention.snapshot`, and the index's bindings read synchronously). *Owner:* C6.1, which fixes the exact shapes in its execution document and its fixtures. *Binds:* C6.2, C6.3. C6.3 adds the phone's class and its capability; it changes no grade and not the resolver.
- **Y2 · The too-large body and the too-large item.** The remote body result's too-large answer (a variant of what a remote host hands the viewer, not of the machine's own command) and the reference viewer's drawn state for it; a stub's drawn card, for a question and for a pending outcome; and the set that says which items of a view are stubs, which Send leaves out. In `src/shared/sheet/` and `src/renderer/src/sheet/`. *Owner:* C6.1. *Consumers:* C6.2, C6.3.
- **Y3 · The sheet count and the push.** A session's sheet contribution to the number the notifier tells the hub, its join to a listing, what is kept across a restart (the counted question ids included), what observes a sheet's change while the spine is not loaded, and when a push is sent (section 6). *Owner:* C6.3. No other child reads it.
- **Y4 · The phone's binding.** What a phone's put says beside its lines, the digest's definition (one function in `src/shared/sheet/`, used by desk-web and by the machine side), and the machine side's check (section 6). *Owner:* C6.3. It rests on Y1's class hand-off.
- **The parent's X4 and X6, revised by this unit:** a surface's `reach` is its own; `mawsd`'s page registers `local`, and a machine whose endpoint carries sheets to the phone writes a second registration with `reach: remote`, in a file version a version-1 reader skips, with the phone web app's address for the machine and the projects it relays; under SSH the start choice takes the sheet only for a session of one of those projects that is not private, or one that already has a sheet.

## Ordering & Dependency Map

    C6.1 ──► C6.2 ──────────────► (the parent's C7)
       └───► C6.3 ──► C6.4 ─────► (the parent's C7)

C6.1 is first because both surfaces read the same resolver, grades and view, and those are the security surface: settled once, against fixtures, the two surface children are transport and drawing, and the phone's widened class is reviewed with the native rows already in the tree. C6.2 and C6.3 then run in parallel. They share Y1's and Y2's files, which C6.1 has landed; C6.3 alone changes the endpoint again (the class's rows, the cards view's sheet part, the notifier), and C6.2 alone changes main and the renderer's store. C6.4 is last by the rule that a default-shaped change waits for its replacement to be seen working. The parent's C5 blocks only the live checks that need a MAWS-run session to deliver.

Two vertical children, the phone first and then the app on another machine, each with its own endpoint rows, were weighed and lost: the resolver and the view would be designed in the first and revisited in the second.

## Verification

- This document: one adversarial review of the design and the cut together (2026-11-28: thirteen findings, all taken), and one narrower re-check of what the repair added (seven findings: six taken, and one, an append conditional on the phone's proof inside sminos's door, weighed and declined in section 6). Review of this document stops here; each plan child's execution document gets its own.
- Each plan child's execution document: the buildability review.
- Branch reviews through doperpowers:review-code: *high* for C6.1 (it widens what crosses the endpoint) and for C6.3 (it widens the passkey-held class); *medium* for C6.2; C6.4 at the rung its diff warrants.
- Recomposition: acceptance 1 to 7 as written, on the owner's Macs and phone, reusing a child's evidence where it proved the item on the real surface; the parent's Acceptance 10 is this unit's acceptance 1 and 2.

## Risks & Mitigations

- **A widened class is a widened attack surface.** The phone's class gains a view part, one call and one act. Each is admitted only for an owned session; the read is the actionable view and never the history; the write is bound to the record; and the high-rung review reads those rows with the native ones.
- **A count is the only thing a non-owner sees.** It is today's disclosure and stays the only one; C6.3's acceptance reads the frames a non-owner receives.
- **Two builds beside each other in the sheet service.** C6.1 and the parent's C5 share `src/services/sheet/service.ts` (the registration of its handlers), `spine-root.ts`, `src/shared/sheet/model.ts`, the wire's manifest and its pinned files; C6.1's own code is in files of its own (`src/services/sheet/remote.ts`, `src/shared/sheet/view.ts`). Whichever lands second merges master first.
- **A real phone is the owner's.** No gate can press Face ID. The suites use a virtual authenticator; the built screens and the gesture's feel are the owner's look before C6.3 ships.
- **The SSH rule reaches into sminos.** It is the unit's one change in the other repository and its last; if the start choice cannot learn a session's project and privacy in time, the session keeps today's tool, which is the safe side.

## Deferred / Out of Scope

**Deferred (may return):** a pasted image from the MAWS app for a session on another machine (`sheet.upload` at `converse`, bounded by the channel's message size); the member who answered, in the record (a set version 2); a body fetched in parts.

**Out of scope:** today's `ask` on the phone; the local page for another machine; a paste on the phone.

## Tracking Map

Approved cut: commit `6adb5c54f` (this document after its reviews and C6.1's), by the owner on 2026-11-28, "Approve and start", with three rulings the same day: the phone pushes once per ask; a pasted image for a session on another Mac is not in this round; a lone Dismiss or Take back on the phone asks for its gesture at once.

| child | artifact | status |
|---|---|---|
| C6.1 the endpoint carries the sheet (#899) | execution document `docs/doperpowers/plans/2026-11-28-question-sheet-c6-1-endpoint.md` (branch `question-sheet-c6-1`) | landed: master `ae747ca8f` (#915) and `95f3cbf42` (#916); high-rung branch review, eight findings fixed in three rounds; live run on a second Mac passed; ticket closed. Retrospective: the execution document's Outcomes |
| C6.2 the MAWS app, another machine (#900) | – | not-dispatched (blocked-by C6.1) |
| C6.3 the phone (#901) | – | not-dispatched (blocked-by C6.1) |
| C6.4 reach and SSH (#902) | – | not-dispatched (deliberately late) |

Tickets are on MAWS's board, children of #871. Deferred: a pasted image for a session on another Mac (#903).

## Outcomes & Retrospective

Pending — written when the unit closes. Closing is a recomposition check: verify the acceptance above as written, then retrospect.
