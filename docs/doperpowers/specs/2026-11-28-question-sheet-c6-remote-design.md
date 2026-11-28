# The question sheet on the phone and on other machines (2026-11-28)

> **Parent:** `docs/doperpowers/specs/2026-11-23-question-sheet-design.md`, child C6, parent pin `da931831a` (MAWS master). **Level name:** C6 of the question sheet (board ticket 871, under 600). **Consumes:** the sheet's record and the writer's door as C2 landed them (the parent's X1 and X2: doperpowers `main`, the set at version 1, digest `594200ae…e277`); the spine's sheet service and the shared components as C3 landed them (X5: `src/services/sheet/`, `src/shared/sheet/`, `src/renderer/src/sheet/`); the local page's registration as C4 landed it (X4); the remote endpoint and its offer table (`src/endpoint/`), the sealed channel (`apps/org-protocol/`) and desk-web's cards (`apps/desk-web/src/cards/`, `src/views/cards/`). Children dispatch per their grain hint, each carrying its section as its spec; each child's artifact opens by citing this document (path, child id, this document's pin).

## Purpose

A session's question can be answered today from the phone and, in the MAWS app, for a session that runs on another Mac. The sheet replaces today's question tools, and the owner's ruling is that nothing in use stops working at any step. So before any session's default changes to the sheet (the parent's C7), a sheet question must be answerable from every place a question is answerable today: the phone's cards and the MAWS app on another machine. This unit builds that, once, for both kinds of session.

It also gives something that does not exist today: a MAWS-run session's question answered from the phone. Today the phone draws such a question as "waits in MAWS" (`apps/desk-web/src/cards/cards.ts`, `views/cards/ChannelCard.tsx`).

## Parent-Level Acceptance

1. **The phone.** A person who owns a session, on the phone's cards, sees that the session has open sheet questions, opens its sheet, answers, dismisses and takes back, each under a passkey gesture, and the session receives the answer. It holds for a terminal session and for a MAWS-run session, running or stopped.
2. **Another machine.** In the MAWS app on one Mac, a session that runs on another Mac shows its sheet in the side sheet, its transcript rows read their answers, and an answer sent there reaches the session. It holds for both kinds of session.
3. **A body stays off the hub.** A reference's body is fetched when the person opens it, over the sealed channel; no hub record, listing, notification or log entry written by this unit holds it.
4. **Once.** An answer resent over the remote path (a lost acknowledgement, a reload of the phone's page, a second press) is applied once.
5. **Permissions as today.** A remote caller reads a session's sheet only where it may view the session and writes to it only where it may converse with it; a phone only for a session its member owns. A caller that holds less is refused, for both kinds of session.
6. **Reach.** A machine whose endpoint carries sheets and is enrolled registers a surface with `reach: remote`, and a terminal session started under `SSH_CONNECTION` on it takes the sheet; its terminal line shows a link that opens the session's sheet on the phone's web app.
7. **Nothing in use changes.** A build with this unit's parts, with the sheet's setting off, behaves as before for every remote surface: today's question cards, today's answers, today's notifications. An older peer (an app or a phone page that does not know the sheet) is not sent anything it would find malformed.

## Grounding Baseline

Read on MAWS `origin/master` at `da931831a` and doperpowers `origin/main` at `68520df54` (sminos 1.65.0), 2026-11-28.

- **No remote hop knows the sheet.** The endpoint's offer table has no `sheet.*` row (`src/endpoint/offers.ts`), sminos's remote code holds no sheet code, and desk-web imports none of the components. All five `sheet.*` commands are refused `not-offered` to every remote caller (step 1 of `src/endpoint/authorize.ts`); the `no-rule` rows of `src/endpoint/by-effect.ts` and the `no-target` refusal of `sheet.list` are reached only under a test's fixture table (`test/endpoint/grades.test.ts`).
- **The MAWS app would refuse to send them.** `dispatchOverLink` sends only a command graded plainly `list` or `view`; the sheet's grades are by-effect objects (`src/main/machines/remote/dispatch.ts`). The renderer's sheet store reads the local machine alone (`src/renderer/src/stores/sheet.ts`).
- **The phone's device class names four commands** (`endpoint.listings`, `session.answer`, `sminos.answer`, `sminos.decide`: `WEB_CARDS` in `authorize.ts`), sends no call and subscribes to no feed, and its board lists a session only while the hub's count for it is above zero. That count comes from the endpoint's notifier (`src/endpoint/notify.ts`), which counts sminos's requests of terminal sessions and the engine host's broker items, never sheet questions.
- **A sealed message is at most 4 MiB** (`MESSAGE_MAX_BYTES`, `apps/org-protocol/src/channel.ts`); a call result over it answers `too-large`. The sheet service serves a body of up to 16 MiB, and nothing bounds a model's size.
- **Sheet attention items cross to another machine's app for MAWS-run sessions only.** The machine's `attention` feed places each session as a MAWS-run one; a terminal session's member record is of the other kind, so its items are dropped for every caller (read from `src/endpoint/attention-feed.ts`, `targets.ts` and `rl10/members.ts`, not yet run).
- **A resent line is already applied once** by the step (`sminos_sheet_step.py`: a line whose key has a verdict is set aside, and verdicts are never pruned).
- **Every line that arrives over MAWS's wire is stamped `by: 'maws'`** (`src/services/sheet/service.ts`); the set also knows `desk` (`src/shared/sheet/model.ts`).

## Design

### 1. The carrier

A sheet is read and written on another machine through that machine's **endpoint and its spine's sheet service** **[binding: both surfaces and both kinds of session rest on it, and it decides that no doperpowers change is needed]**. The service already reads every record under the sminos home whichever kind of session wrote it and appends through the door (`sminos sheet put`), and the endpoint already routes calls and acts to the spine (the `machine` executor, with its `machine.op` ledger).

sminos's remote operations, which carry today's terminal question to the phone, were weighed and lost. A session operation there needs a terminal session, a live bridge, a running session and a hub project (`sminos_rpc.py`), and refuses a MAWS-run session by design. A sheet must take an answer for a stopped session of either kind, which is the point of the sheet being a file. Carrying it there would mean a second reader of the record and a second path to the door, against the parent's X5 ("C4 and C5 add no reader") and X2.

The consequence is one known limit, the same as today's: the endpoint authorizes by a session's member record, so a terminal session in a project the endpoint does not relay has no record there and cannot be answered remotely.

### 2. What a remote caller may ask

All names are the spine's existing commands (`src/shared/ipc/schema/sheet.ts`); this unit adds their rules, their offer rows and their placement, and changes none of their shapes except where a section below says so.

| name | kind | holds | offered to |
|---|---|---|---|
| `sheet.read` | call | `view` on the session | a native device; the phone for a session its member owns |
| `sheet.body` | call | `view` on the session | the same |
| `sheet.put` | act | `converse` on the session | the same; on the phone under a passkey gesture, as every act there |
| `sheet.list` | call | cut per session to those the caller may view | a native device |
| the `sheet` feed | subscription | cut per session, as the `attention` feed is | a native device |
| `sheet.upload` | – | – | no remote caller in this unit (put to the owner, 2026-11-28; written as recommended until answered) |

- **Placement [binding: one rule for both surfaces].** A sheet is named by the engine's session id, for both kinds of session, and neither existing target rule fits: the `session` rule places every id as a terminal session, and a member record is found only where its kind matches the target's. The sheet's rule finds the session's member record whatever its kind and ranks the caller on it as that kind's own commands do (a MAWS-run session by its app session's placements). Its consequence, stated once: a caller holds on a session's sheet exactly what it holds on the session.
- **A line's grade.** A line is an answer, a dismissal or a retraction; each is graded `converse`, as answering today's question is. Nothing in a line raises it.
- **`by` is the endpoint's to say [binding: a caller cannot choose who it claims to be].** The machine-side handler stamps every remote line from the requester's class: `desk` for the phone's class, `maws` for a native device. A `by` in a caller's line is overwritten. The record does not name the member (that would be a set version 2 and a re-pin of X1; not built, see Deferred).
- **Keys are the caller's.** A remote Send carries the keys its surface minted (the parent's §4.2), so a resend is the same lines. The act's operation id in the `machine.op` ledger is a second guard, not the first.
- **A new capability, `rl2.sheet`,** listed by an endpoint that carries sheets and by a device that reads them, gates every use: a device asks nothing of the sheet from an endpoint that did not list it, and the endpoint sends no sheet feed message to a device that did not. This is what keeps an older peer unaffected (acceptance 7).

### 3. Live updates

A machine feed named `sheet` carries what `sheet.changed` carries locally (a session and its summary, or null), cut per session to those the subscriber may view. A device reads a model with `sheet.read` only for a session it shows, as a local window does.

The `attention` feed's placement is corrected so that a terminal session's sheet items reach another machine's app (the baseline's fifth fact; first proven by a test that fails on master). It also carries which items are silent, so that a remote daemon that restarts does not raise a notice for questions that were waiting all along (the residue C3 left for this unit).

### 4. Size

The sealed channel's 4 MiB is the bound, and this unit does not page.

- **A body over the bound** is answered as too large, and the card draws "Too large to show on this device." in the reference's place, with its path and line range still shown. The body result's shape gains that case, and the shared reference viewer draws it; both surfaces use it.
- **A model over the bound** is answered as too large, and the surface draws the session's sheet as unavailable here with the same reason. A model holds at most the open questions with their previews; a real sheet is expected to be tens of kilobytes.
- **Delegated unknown:** the size and the round-trip time of a real sheet over the hub's relay, measured in the first child's live check. If real sheets come near the bound, paging is a corrective child, cut then.

### 5. The MAWS app, for a session on another machine

Main gains an adapter for the sheet over a machine link (the two reads, the act with its step-up as `sminos.answer` has today, the feed), and the renderer's store holds sheets per machine. The side sheet, the transcript's row and the waiting card then work for a remote session as for a local one, because they draw from the store. The host the components get for a remote session has no `saveImage` and no `openFile`: pasting an image is not offered for a session on another machine in this unit (the owner's question, above), and a reference's file lives on the other Mac.

A session whose machine's endpoint does not list `rl2.sheet` shows what it shows today: its attention item opens the session, with nothing to answer in.

### 6. The phone

The phone's device class is the narrowest the endpoint knows: a passkey-held page that may answer what is asked of a session its member owns, and nothing else. This unit widens it by exactly the sheet **[binding: the class's reach is security-relevant and is reviewed at the high rung]**:

- It may name `sheet.read`, `sheet.body` and `sheet.put`, each only for a session its member owns. It may not name `sheet.list`, `sheet.upload` or the feeds. How it learns which sessions have sheets and when one changes (a part of its `cards` view, or the sheet feed admitted to it) is the child's to settle against the class's rule that it subscribes to one view.
- `sheet.put` from the phone needs the passkey assertion every act of the class needs. One Send is one act and one gesture, however many answers it carries. A lone Dismiss or Take back is its own act and its own gesture (put to the owner, 2026-11-28; written as recommended until answered, and shown to the owner on the built screens before it ships).
- **The count.** The endpoint's notifier counts a session's open sheet questions into the count it tells the hub, as a set of its own beside the two it keeps, so that none settles another's sessions after a restart. The phone's board lists a session on that count, as it does today. **The count and the drawing land together**: a count alone would list a session with nothing in it.
- **The push.** A rise in a session's sheet count pushes once per call of the tool, however many questions the call added, for both kinds of session; questions found waiting when the endpoint starts are counted and do not push (put to the owner, 2026-11-28; written as recommended until answered). The hub learns a session's id and count, as today, and no question text from this unit. (A question's text already reaches the hub in the project log, the parent's §11; a reference's body does not.)
- **The sheet on the cards screen.** desk-web imports the two directories of X5 as the local page does (its aliases already match; its stylesheet needs the components' directory as a class source). Its host says `by: 'desk'`, sends through the sealed act, fetches a body through the sealed call, offers no paste and no file control, and **keeps a Send's lines and keys in the browser's storage before the act leaves**, so that a resend after a reload goes under the same keys (acceptance 4). Drafts and what was seen are the surface's memory, kept in the browser's storage as the page keeps them.
- **`/s/<session>`** on the phone's web app opens that session's sheet, for the link an SSH terminal prints (section 7). It carries no secret; the page behind it is the passkey-held one.
- The sheet stays inside the lazily loaded cards part of desk-web: the grid's first load keeps its budget (`e2e/phone-load.spec.ts`).

The local page's three known costs were checked against the phone. Its 1.34 MB start is the price of its gate against a stranger on its loopback port, which desk-web does not have. Its sliced responses and its stall rule belong to `mawsd`'s HTTP server; the sealed channel has its own framing. The missing `silent` is handled in section 3 for the app and by "questions found at start do not push" for the phone.

### 7. Reach, and a session under SSH

The parent's §7 says a machine's registration turns to `reach: remote` when its endpoint carries sheets. As C2 and C4 built it, that would break the link: a session's terminal line prints the registered `url` with `/s/<session>`, and `mawsd`'s is `http://sheet.localhost:47590`, which a person at the far end of an SSH connection cannot open.

So `mawsd`'s own registration stays `local`, and **a second registration with `reach: remote` is written beside it** **[binding: it changes the parent's X4 and §7, which the parent's writer rewrites]**: its `url` is the phone web app's origin, and it is written and kept alive only while the machine's endpoint is enrolled, lists `rl2.sheet` and is connected. sminos needs no change: its reader takes the first alive registration whose reach suits the session, `mawsd` first, so a local terminal still gets the local page and a session under `SSH_CONNECTION` gets the remote one.

This is the unit's one change that alters what a session takes (an SSH session with the setting on takes the sheet where it had today's tool), so it lands last, after the phone has been seen answering a sheet live. Before that an SSH session would take a sheet nobody at its far end can answer.

### 8. What this design leaves out

- **Today's `ask` on the phone.** It is retired when sessions change to the sheet (the parent's C7); the phone gets the sheet only.
- **The local page for a session on another machine** (the parent's §10).
- **A pasted image from another Mac's MAWS app, and from the phone** (the first is the owner's question; the second is the parent's §8.4).
- **Who answered, by member.**
- **Paging** of a model or a body.

## Children

### C6.1: The endpoint carries the sheet — plan

- **Purpose:** A device that may view or converse with a session on another machine can read its sheet, fetch a body, append lines and follow changes, under the endpoint's grades, for both kinds of session; and the shared pieces both surfaces need exist once.
- **Acceptance:** In the endpoint's suites, with test devices over the sealed channel, for a terminal session and for a MAWS-run session: a caller holding `view` reads the sheet and a body and is refused a put; one holding `converse` puts lines, and the same act sent again is applied once; one holding nothing is refused each, and `sheet.list` and the feed show it no such session; a line arrives stamped by the requester's class whatever it claimed; a body or a model over the bound answers as too large and the reference viewer draws it; the `sheet` feed tells a change to a subscriber that may view the session and to no other; a terminal session's sheet attention item reaches a remote subscriber, with its silence. The phone's class is offered none of it. A peer that did not list `rl2.sheet` is sent nothing new. Live, on one Mac with a second device over the hub's relay: a real sheet read and a body fetched, their sizes and times recorded (section 4's unknown).
- **Edges:** blocked-by: — (the parent's C2 and C3 have landed). blocks: C6.2, C6.3.
- **Contracts:** owner of Y1 and Y2.
- **Design inheritance:** sections 1 to 4, binding where marked. Advisory: the feed as a machine feed of its own and not a part of `attention`; the list cut modelled on the lane-aware cut `channel.history` uses (`src/endpoint/calls.ts`, `channel-view.ts`); the placement modelled on `recordOf` reading a record "whatever its lane" (`src/endpoint/rl10/members.ts`). The parent's C5 is building beside this child in `src/services/sheet/` (a new `owed.ts`) and `src/engine-host/`; this child's change to the service is the `by` stamp in its wire handler.
- **Required:** required.
- **Status:** not-dispatched (dispatchable now, on the owner's approval of the cut).

### C6.2: The MAWS app, for a session on another machine — plan

- **Purpose:** The side sheet, the transcript's row and the waiting card work for a session that runs on another Mac.
- **Acceptance:** Acceptance 2 and 4 in the remote e2e group, for both kinds of session: the sheet shows, an answer sent reaches the record, a Send resent after a dropped link is applied once, a remote machine without `rl2.sheet` shows today's behaviour, and a remote daemon's restart raises no notice for questions already waiting. Live on the owner's two Macs at recomposition.
- **Edges:** blocked-by: C6.1; its check for a MAWS-run session's delivery also the parent's C5. blocks: the parent's C7.
- **Contracts:** consumer of Y1 and Y2.
- **Design inheritance:** section 5. Advisory: the adapter beside the existing lane adapters in `src/main/`; the store keyed by machine.
- **Required:** required.
- **Status:** not-dispatched (blocked-by C6.1).

### C6.3: The phone — plan

- **Purpose:** A session's sheet is answered from the phone's cards, and the phone is told when one has questions.
- **Acceptance:** Acceptance 1, 3, 4 and 5 for the phone's class, in the endpoint's suites and desk-web's e2e group with a virtual authenticator: a member's own session's sheet is read, answered, dismissed and taken back, each act under an assertion; another member's session is refused; `sheet.list`, `sheet.upload` and the feeds are refused to the class; a Send resent after a reload carries the same keys; the count rises and falls with the session's open sheet questions and a restart restates it without a push. Live on a Mac with the hub and a driven browser, for a terminal session and a MAWS-run session; and the built screens on a real phone put to the owner, with the gesture per act.
- **Edges:** blocked-by: C6.1; its live check for a MAWS-run session also the parent's C5. blocks: C6.4.
- **Contracts:** consumer of Y1 and Y2; owner of Y3.
- **Design inheritance:** section 6, binding where marked. The owner's two pending answers (the push, the gesture for a lone Dismiss) bind when given.
- **Required:** required.
- **Status:** not-dispatched (blocked-by C6.1).

### C6.4: Reach, and a session under SSH — brief

- **Purpose:** A machine that can carry sheets to the phone says so, and a terminal session under SSH on it takes the sheet.
- **Acceptance:** Acceptance 6: with the endpoint enrolled, listing `rl2.sheet` and connected, a second registration with `reach: remote` and the phone web app's origin is alive beside `mawsd`'s; it is not alive 30 seconds after the endpoint loses its enrolment or its connection; a session started with `SSH_CONNECTION` set and the setting on takes the sheet and its line links to `/s/<session>` there, and a local session still gets the local page. Live on a Mac over a real SSH connection, the question answered from the phone's web app.
- **Edges:** blocked-by: C6.3, seen live. blocks: the parent's C7.
- **Contracts:** writer of the parent's X4, as section 7 revises it.
- **Design inheritance:** section 7.
- **Required:** required.
- **Status:** not-dispatched (deliberately late: it changes what an SSH session takes).

## Cross-Child Contracts

- **Y1 · The endpoint's sheet surface.** Section 2's table: the names, each one's kind and grade, the placement, the `by` stamp, the capability `rl2.sheet`, and the `sheet` feed's name and message. *Owner:* C6.1, which fixes the exact shapes in its execution document and its fixtures. *Binds:* C6.2, C6.3. C6.3 adds the phone's class to the rows; it changes no grade and no placement.
- **Y2 · The too-large case.** The body result's and the model read's too-large answers, and the reference viewer's and the sheet's drawn states for them (section 4), in `src/shared/sheet/` and `src/renderer/src/sheet/`. *Owner:* C6.1. *Consumers:* C6.2, C6.3, and the parent's local page, which never meets the case.
- **Y3 · The sheet count.** What the endpoint's notifier tells the hub for a session's open sheet questions, and when it pushes (section 6). *Owner:* C6.3. No other child reads it.
- **The parent's X4, revised by this unit:** a surface's `reach` is its own; `mawsd`'s page registers `local`, and a machine whose endpoint carries sheets writes a second registration with `reach: remote` whose `url` is the phone web app's origin.

## Ordering & Dependency Map

    C6.1 ──► C6.2 ──────────────► (the parent's C7)
       └───► C6.3 ──► C6.4 ─────► (the parent's C7)

C6.1 is first because both surfaces read the same grades and placement, and those are the security surface: settled once, against fixtures, the two surface children are transport and drawing. C6.2 and C6.3 then run in parallel; they share no file but Y1's and Y2's, which C6.1 has landed. C6.4 is last by the rule that a default-shaped change waits for its replacement to be seen working. The parent's C5 blocks only the two live checks that need a MAWS-run session to deliver.

Two vertical children, the phone first and then the app on another machine, each with its own endpoint rows, were weighed and lost: the shared placement and size bound would be designed in the first and revisited in the second, and the review of the phone's widened class would not have the native rows beside it.

## Verification

- This document: one adversarial review of the design and the cut together.
- Each plan child's execution document: the buildability review.
- Branch reviews through doperpowers:review-code: *high* for C6.1 (it widens what crosses the endpoint) and for C6.3 (it widens the passkey-only class); *medium* for C6.2; C6.4 at the rung its diff warrants.
- Recomposition: acceptance 1 to 7 as written, on the owner's Macs and phone, reusing a child's evidence where it proved the item on the real surface; the parent's Acceptance 10 is this unit's acceptance 1 and 2.

## Risks & Mitigations

- **A widened class is a widened attack surface.** The phone's class gains three names; each is admitted only for an owned session, and the high-rung review reads those rows with the native ones.
- **Two builds beside each other in the sheet service.** C6.1 and the parent's C5 both touch `src/services/sheet/`; C6.1's change there is one stamp in the handler, and whichever lands second merges master first.
- **A real phone is the owner's.** No gate can press Face ID. The suites use a virtual authenticator; the built screens and the gesture's feel are the owner's look before C6.3 ships.

## Deferred / Out of Scope

**Deferred (may return):** a pasted image from the MAWS app for a session on another machine (`sheet.upload` at `converse`, bounded by the channel's message size); the member who answered, in the record (a set version 2); paging of a model or a body, if section 4's measurement asks for it.

**Out of scope:** today's `ask` on the phone; the local page for another machine; a paste on the phone.

## Tracking Map

Approved cut: pending the owner's answer to the division (asked 2026-11-28).

| child | artifact | status |
|---|---|---|
| C6.1 the endpoint carries the sheet | – | not-dispatched |
| C6.2 the MAWS app, another machine | – | not-dispatched |
| C6.3 the phone | – | not-dispatched |
| C6.4 reach and SSH | – | not-dispatched |

## Outcomes & Retrospective

Pending — written when the unit closes. Closing is a recomposition check: verify the acceptance above as written, then retrospect.
