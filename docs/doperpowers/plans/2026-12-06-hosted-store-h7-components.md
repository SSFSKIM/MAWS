# The hosted store, H7 — the components take a store's host: execution (2026-12-06)

> **Changed since (2026-12-22): every session's records are sent, private ones among them** (`docs/doperpowers/specs/2026-12-03-hosted-store-design.md`, section 6; the owner's reversal of its F3). No private count reaches a component any more: `PartCopy` has no `private`, and KS9's line for it ("2 more on ‹Mac›, from private sessions"), its place in clause 9 and in S17, and its pictures are gone. KS9's line for the records a build cannot read stands.
>
> **Composite:** `docs/doperpowers/specs/2026-12-03-hosted-store-design.md`, child **H7** (The components take a store's host). **Parent pin:** MAWS `origin/master` at `7cbe1007d`, where that file's SHA-256 begins `9d97990857dc1916` (re-pinned at H7b's start; since `d7e7903cb` the composite changed only to fold MAWS #1087 into section 4 and Z4). The child's section there ("### H7: …") is its purpose, acceptance and edges. Its design is sections 4, 9 and 10, with the contracts Z2 and Z3, which it draws, and **Z7, which it owns and which this document writes** ("Interfaces and Dependencies"). This document restates none of the composite. Ticket: MAWS #996. It does not close with this document.
>
> **The components' own designs.** The board's: the Task Board's composite, doperpowers `docs/doperpowers/specs/2026-11-27-task-board-design.md` (read at doperpowers `origin/main` `3cc2887b5`, where its SHA-256 begins `71b6cb25b494e746`), contract X8, rulings R29 and R42, and D8. The sheet's: `docs/doperpowers/specs/2026-11-23-question-sheet-design.md`, contract X5 (what a surface gives the sheet's components). H7 changes X8 in place, and the sheet's host likewise.
>
> **Built on, all on master.** The store's contracts (H0, `apps/org-protocol/src/store*.ts`). B7 whole: `src/shared/attached-files/`, `src/renderer/src/attached-files/`, `src/shared/sealed-frame/`, `src/renderer/src/sealed-frame/`. H3's record and press (`src/shared/task-store/`; `docs/doperpowers/plans/2026-12-06-hosted-store-h3-tasks.md`). H4's record, press and receipt (`src/shared/sheet/store.ts`; `docs/doperpowers/plans/2026-12-06-hosted-store-h4-questions.md`). Fleet Web's first landing (`apps/fleet-web/`; `docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md`), whose M7 mounts what this child leaves.
>
> **In flight, and sequenced around** ("How it lands"). The Task Board's B8 on MAWS branch `task-board-b8` (read at `f2c13d69e`; doperpowers `docs/doperpowers/plans/2026-12-04-task-board-b8-defer.md`), which changes the same card, list, toolbar, memory, counts and model. B9 and B10 after it (doperpowers `docs/doperpowers/plans/2026-12-06-task-board-b9-linked-files.md` and `2026-12-06-task-board-b10-delivered.md`).
>
> **Written against:** MAWS master at `d7e7903cb`, and reconciled at H7b's start against master at `7cbe1007d`, which holds B8 (#1103), MAWS #1087 (as #1090) and H7a (#1091). Every name below that the code holds was read there and is spelled as the code spells it; a name this child adds says so. What the reconciliation moved is in Progress (2026-12-06).

## Purpose

The owner's tasks and questions are drawn by two sets of components: the Task Board's (`src/renderer/src/task-board/`) and the question sheet's (`src/renderer/src/sheet/`). Both were built for one machine's records on a surface whose door answers at once. The hosted page and the MAWS app on another Mac read the hub's copy instead, of several machines, and an act there is a **press**: recorded at the hub, applied by its Mac perhaps days later.

After this child the same components draw from a copy. The owner opens one list of every Mac's tasks, each row naming its Mac where there is more than one, with a Mac filter. A Mac that has not called for a while says how old its copy is, once, and not on every row. A Done pressed for a sleeping Mac reads "Sent · waiting for ‹Mac›", can be cancelled until its Mac is handed it, and stops counting as something the owner must do. When the Mac answers, the card says what the door said, and where the act was not applied it says why and counts the task again. A press sent as the connection dropped says its arrival is not known and offers to send the same press again. The sheet's cards do the same for an answer.

**How to see it working.** After the first landing: `scripts/ci-gate.sh . --gates static,unit,probes` is green, and `src/renderer/src/task-board/test-support/store-host.ts` and `src/renderer/src/sheet/test-support/store-host.ts` each hold a host written against Z7's types from nothing but what Fleet Web's store layer gives today. After the second: in the `unit` log, `src/renderer/src/task-board/TaskBoard.store.test.tsx` draws two machines that each hold `t7` as two rows, presses Done on one through a host made for the test, reads "Sent · waiting for studio" with a Cancel, and reads the door's `stale` words once the host's press is answered so; and the pictures of every drawn state, wide and narrow, light and dark, are in the run's `h7-pictures/`.

**What it must not be.**

- Not a second drawing. Fleet Web and the app mount these components and draw neither a task nor a question themselves (Fleet View's R14).
- Not a judge. The components draw where a press stands and what its Mac answered. They never decide whether an act applies; the door does (the composite's section 4, binding).
- Not a client of the store. No component fetches, signs or keeps a session. A host does, and Z7 is the whole of what the components ask of one.
- Not a change to what is in use. The local page (`apps/sheet-page/`) and the app's own board and sheet draw and behave as before, and their suites pass with no edit to what they assert.

## Progress

- [x] (2026-12-05) This document written against MAWS `d7e7903cb`, branch `task-board-b8` at `f2c13d69e` and doperpowers `3cc2887b5`.
- [x] (2026-12-05) The document's two reviews, one round each, by `doperpowers:adversarial-reviewer`. *Against the composite's H7 section and Z7:* thirteen findings, all taken. What moved: a sheet's press is bound to what was drawn and not to the copy as it is when the press is signed (S16); an answered press is drawn from its receipt also where its lines are not held (S7); a sheet's line is settled by its own verdict under the press, which the copy cannot say (M4); a draft that was sent belongs to its press and a late answer never touches a newer one (S5, M3); an applied Done stays out of the counts until the copy shows it (S6); an overview's row opens by its machine and its session (Z7); an address that names a session is read into its roles and its owner rules which it opens (S18); a reference's body is decoded by its reference's kind (Z7); a part's copy carries the door's set (`PartCopy.set`); a sheet too large to send is a record of its own kind (Z7); a stub that carries a notice is a blocking task's (S13); and a kind that stopped syncing on a Mac that still calls is named as what S9 cannot show (Limits). *Of the execution section's buildability:* twelve findings, all taken. What moved beyond those shared with the first: M1 adds one compiler option to the local page's typecheck, without which its static gate is red; the card's type is named from M1 so that M2's union does not break it; M2 holds the two pure rules its pictures need (the counts, a copy behind); a receipt this build cannot read ends its press in words of its own; the sheet's one Send slot is released when the hub answers; B9's shared path through the card is named; the landing's Mac group names its lane.
- [x] (2026-12-05) A second, narrow look at what the first round changed: nine findings, all taken, and no further round. What moved: an applied Done is held out of the counts by the task itself, which carries its outcome once the copy has caught up, and not by a list's time (S6); a sent note goes back only into a field that is empty and that no act holds, and a `seen` is no pending act (S5, S11, M3); a press is drawn from its host's lines whether or not this page made it, so the memory keeps only what was folded and closed (S4, M3, M4); a line's verdict strikes its queue wherever the copy still shows it, and an applied one retires its act (M4); a verdict that names no question is a note of the sheet's; a draft whose question is gone stays on its note; a line's task id and the memory's key are two things (S3); an image no viewer takes is `gone`.
- [x] (2026-12-05) The rulings on what this document left open, each written where it bears. *The composite's writer (event-manager):* a member's read of its own press carries its lines while it waits or is handed, which is MAWS #1087 at the hub and what M3 builds on (S7); the index will say whether a machine's link is up, MAWS #1088, and until then one rule draws a copy behind (S9); what a part says of itself is this child's to draw (S17). *Fleet View's writer, as V2's owner, with the sheet's holder:* an address opens the record stored under its id first (S18). *The sheet's holder:* C9's two optional members of the sheet's host. *Fleet Web's holder:* how its M7 is cut around this child's landings. The words of the look and what a card offers while a Done waits stay the owner's, at M2's pictures.
- [x] (2026-12-05) M1 — Z7's types, on branch `hosted-store-h7-types`. Its review (doperpowers:review-code, medium) found eight, all taken, and a check of those fixes two more, taken: what moved is in M1's decisions "as built" (the fixtures' presses, the scan, and the indexes' re-exports of the neutral part).
- [ ] Landing H7a (M1).
- [ ] B8's last MAWS landing on master (external; "How it lands").
- [x] (2026-12-07) M2 — the drawn states: pictures from fixtures, on `hosted-store-h7` at `8245d91aa`, run as three tasks (the board, the sheet, the harness and its pictures), each reviewed clean. 55 pictures of gate run 47740655414, outside the repository. What moved beyond the text, for M3 and M4: the memory marks a press by its machine and key (`pressMark`) and keeps `folded` and `closed`, so M3's fold marks `folded`; `verdictOfReceipt` (`src/shared/task-board/presses.ts`) reads a receipt through the model's schemas and is what `resultOfFate` builds on; the list's tabs, headings and counts come from one pure view (`R/task-board/list-view.ts`) with one awaiting rule; a card's offer is derived once from its presses and its part; a row says one status (unknown arrival, then what waits, then not applied or an unread answer); a sheet's `SentAct` carries its question's `header` for a note whose question has left the sheet, which M4's fold records; the copy-age line is `CopyAge`, a disclosure, exported by the sheet's index and used by the board; the sheet's `memory.ts` still writes the door's words for `closed`, which M4 changes on a store's path.
- [x] (2026-12-07) ux-wave's advice on the pictures (verbatim with the composite's writer), taken into the redraw but for its shorter next-start words, which are H4's. Its first item proposes a handed press's own words, "Sent · ‹Mac› has it", against clause 4's "the same words"; drawn so, and put to the owner as its own question. Settled with the composite's writer on its questions: a second send of a press of unknown arrival never doubles (the same bytes under the same key; the door's "Once"), so "Sending again is safe" is said; a queued answer's Take back and Edit work from a store's host from M4 (a retract, and a retract with its new answer); a Mac dropped after 30 days is shown again when it returns (the composite: "When it returns it sends everything again").
- [x] (2026-12-07) *The owner's ruling on the handed words* (relayed by the composite's writer): "Sent · studio has it", ux-wave's proposal, on the board's row and card and on the sheet. Clause 4 read before: "once handed, the same words and no cancel"; it now reads "once handed, \"Sent · ‹Mac› has it\" and no Take back", with the sheet keeping its Take back once handed by clause 11. KS4, KS5 and KS11 carry the words.
- [x] (2026-12-07) The owner's look at the rest of M2's pictures: their board's t78 marked done with no comment, which approves every state as drawn at `8245d91aa`, the wrapped date line that opens with "·" and "Later 0" over an applied deferral among them (relayed by the composite's writer). Open items 1 and 2 are settled by it: the words are as drawn, and a card offers Take back and Comment while a done or a decline waits (KS5).
- [x] (2026-12-06) B8 on master as one landing (#1103, `7cbe1007d`), Dismiss on the card among it. H7b starts from it on branch `hosted-store-h7`. C9's `frame` is not on master yet (`question-sheet-c9-frame`), so the sheet host table's last two rows stand as "where C9 has landed it".
- [x] (2026-12-06) The document reconciled against master at `7cbe1007d`, the parent re-pinned. What moved: `isMachineRef` is the protocol package's (`apps/org-protocol/src/names.ts`) and `addressOf` throws for a ref that is not one, so a fixture machine's `ref` is a valid ref and its `name` is "studio" or "loft" (S3, M2); `boardCounts` reads only `state`, `class` and `deferred`, so its second argument widens what it reads to the task's `id` (S6); `boardOfCopy` sets the read's `defers` and `dismisses` as a reader of the part's set prints them, without which Later never draws (M3); the harness's build drops the local page's dynamic-import gate by the plugin's name, since the configuration does not export it (M2); KS1's place in B8's row of parts. One new ruling folded: whether a Markdown draws a diagram is the host's (S19).
- [x] (2026-12-05) MAWS #1087 on master, as #1090 (3db559d0b): a member's read of its own open press carries its lines, on the opt-in read `storePressLinesPath` (external; before M3).
- [x] (2026-12-07) M3 — the board sends and reads a press, reviewed clean after four fix rounds (`01650cd65`..`f6efe01a5`). What moved beyond the text: one receipt read (`receiptOf`) serves the fold, the drawing and the counts, so a receipt whose key or act is not the line's is unread everywhere; an applied press whose line is held reads "Applied on ‹Mac› · updating" until the copy shows it, and once shown it is settled for good by a third memory mark (`shown`, beside `folded` and `closed`), judged from the copy alone (a revision at or past the verdict's; at the same revision its state, and for a Move to Open the deferral gone) and never by comparing a Mac's date with the hub's; a `seen` is never marked; the Updated badge hides only while the viewing's mark covers the task's `agentSeq`.
- [x] (2026-12-07) M4 — the sheet sends and reads a press, reviewed clean after two fix rounds (`c7db3268f`..`e58bcde92`). What moved beyond the text: `reconcile` takes an optional store mode, in which an applied line is forgotten at its verdict and `closed` reads F4's words; every verdict is folded once by its key from the model's `sent` (`foldVerdicts`, `SheetMemory.folded`), a cross-page `stale` marking its question where it is listed; one retract-target lookup (`targetsOf`) serves the sending page and another; a store act snapshots its question's header; a `fell-back` receipt's successor is kept and linked through `SessionSheetProps.sheetHref`, validated; `settling` also covers an applied line the copy shows open with no queue, drawn without lines; the store fixture gives `frame`, and a store's host runs a preview. Nothing decides by a read-back line's `by`.
- [x] (2026-12-07) M5 — the acceptance, and the pictures of what was built, reviewed clean after one fix round (`e0a7f0ee0`..`3528b533d`). Clauses 1 to 15 are seen on the landing's gates, with every group the `E2E-Coverage` advisory names. The 62 pictures are taken with their hosts answering and the browser's clock pinned: 55 are as the owner approved them, 0 differ, and 7 are of states M3 and M4 added (an answer unread, a Take back of one answer of a Send of two, a fell-back press with its successor's link, among them). What moved beyond the text: master's B9b (linked copies, the host's `linked` and `save`, Markdown's decorate stage) was merged beside H7's parts and `diagrams`; `TaskBody` is declared in `src/shared/task-store/body.ts` (Constraints), and the protocol guard follows every import chain from what a component runs and from the copy readers to a Node module; `org-protocol` is left to its own typecheck, which runs against no runtime's types.
- [x] (2026-12-07) The branch review (doperpowers:review-code, medium, `3287e535f`..`457f41311`), converged in three rounds (`a62895c14`..`3e89762fe`). Three P1s fixed: a store Send could be signed twice (a rejected press offered the door's retry, and a sent question was sendable before its press was drawn), and `boardOfCopy` dropped B9's linked copies. Thirteen P2s fixed, among them the mount contracts in "What another child's writer is told"; one, a board answer with no lines before its own call returns, is in the tracker.
- [x] (2026-12-07) *The owner's words for a lost store Send* (owner via AskUserQuestion, 2026-12-07, relayed by the composite's writer): a Send whose call the page no longer has, with no line shown arrived, reads "This page lost track of it, so it is not known whether it was sent. If it arrived, its card will say so.", drawn whole and not after "Not sent:", since it may have arrived. Proposed before it: "Not sent: this page lost track of it. If it arrived, its card says so." The pictures draw no such state.
- [ ] Landing H7b (M2 to M5).

## Acceptance

The composite's H7 acceptance, cut into clauses, with what its inherited sections add. Each is seen in a suite beside the components, with a host made for the test, unless its last words say otherwise. "studio" and "loft" are two fixture machines.

1. **Equal ids stay apart.** With `t7` on studio and on loft: two rows; choosing one opens its card and no other's; a note typed on one is not on the other; a press on one goes to its own part's host; what one's host answers is drawn on it alone.
2. **One list, a filter, labels.** Both machines' tasks stand in one list under the class headings. With two parts each row names its Mac and the toolbar holds a Mac filter, which narrows every tab and is counted by the line that says what a view hides. With one part there is no label and no filter.
3. **A part's age.** A part whose machine last called an hour ago says how old its copy is in one line at the list's head and on a card of that part, and on no row. A part whose machine called a minute ago says nothing, whatever its copy's own time.
4. **A waiting press.** A Done with a note pressed on a store's host: the note leaves the field, the card reads F4's words with the Mac's name and offers Take back; once handed, "Sent · ‹Mac› has it" and no Take back (the owner's ruling of 2026-12-07; the sheet keeps its Take back once handed, by clause 11). Its row is drawn as waiting, and `boardCounts` leaves the task out of `open` and `blocking`. A comment that waits takes nothing out of the counts. A Done whose receipt says `applied` stays out of the counts while the copy still shows the task open without the outcome that receipt names, and a task reopened after it, which is open and holds that outcome, counts again.
5. **A press answered.** Applied: the card says what the door told, and the note field holds what the owner has typed since, untouched. Not applied: for each door verdict (`stale`, `closed`, `unknown`, `open`, a refusal's `key-reused`, `too-many-open`, `file-missing`, a deferral's `until-past`), each of `PRESS_REFUSALS`, each of `PRESS_ENDS`, and a receipt this build cannot read: the card shows the reason with the note that was sent, above the task as the copy now has it, and the task counts again. The sent note is back in the field where the field was empty and no act held it, and offered where not. Two presses on one task answered in either order, with a third note typed between them, leave that third note as typed; an answer that comes while another act of the task is being sent changes nothing of what that act sends.
6. **An arrival not known.** A press the host answers `unknown` reads that it is not known whether it arrived, never that it was not sent, and offers Send again; pressing it calls the host's `again` with that press's key, and the host's `press` is not called a second time.
7. **Later and Defer from a copy.** A part's deferred tasks stand under Later; Defer and Move to Open are offered where its host says the door takes one; each is a press that waits as a Done does.
8. **The stub.** A record too large to send draws a row with its title and a card that says so and offers no act. One that carries a notice stands under Blocking and counts as blocking.
9. **What a part says of itself.** A read-only part's cards offer no act and say why. An act the part's door is too old for is not offered. A part's private count is one line, in the composite's words. A part the hub has dropped says so. A part with a record this build cannot read draws the rest and says how many it left out.
10. **Bytes.** With a store's host that gives `file`, a card draws a picture and plays a video; with one that gives none it draws their names. Attach is offered only where the host stages and says it takes files; a staged file's id is the SHA-256 of its bytes.
11. **The sheet.** A Send on a store's host hands the host what the sheet drew, and a host given a newer body than the one drawn signs the bounds that were drawn. Each sent question's card reads F4's words; a second question can be answered while the first waits; Take back cancels the press while it waits and sends a retract line, naming the answer's own line, once it is handed. Each line is settled by its own verdict as the press gains it, a batch of two whose verdicts arrive apart among them: `applied`, `stale`, `closed`, `retracted` and `too-late` each read as the sheet reads that verdict from a door today, with F4's words for `closed`, also while the copy still shows the line queued, when the card offers neither Take back nor Edit on it. A receipt that is not `appended`, a refusal and an end read as H4's table ("What a page is told") says, with the drafts kept. With a part whose door's set is 3, or that is off or read-only, no card offers Send, Dismiss, Take back or a paste; with a set of 4 or none known, each is offered. An arrival not known reads so and offers the same press again. The overview lists the sheets of two machines that hold the same session id as two rows that open two addresses, with a Mac's name only where there are two machines. A record too large to send is listed by its title, opens by its address, and says so in the sheet's place.
12. **Nothing in use changes.** `apps/sheet-page`'s suites and specs, `src/renderer/src/task-board-app/`'s, `src/renderer/src/tools/sheet/`'s and `apps/desk-web/src/task-board-import.test.tsx` pass with no edit to what they assert. A test's type annotation that names a renamed type may follow the rename (M2); nothing a test expects changes. *(the gate's `unit`, `e2e:sheet-page`, `e2e:desk-web`, `e2e:lane-a`)*
13. **The drawn states were seen before they were built on.** ux-wave's advice and the owner's look at M2's pictures are recorded in Progress before M3 starts. *(Progress)*
14. **A page that did not make the press.** With an empty memory and a host that gives an open press's lines: a waiting Done is drawn as in clause 4 and is out of the counts. With a host that gives none: nothing of the open press is drawn and the task counts. With either, a press answered by a receipt that was not applied is drawn from the receipt, with no note to give back; one answered `applied` is not; one ended by a refusal or by the hub, whose act nothing names, is not. On a sheet the same: an open press with lines draws its question's waiting line and Take back, and a verdict of a press with none is a note at the sheet's head.
15. **Diagrams by the host.** With a host whose `markdown.diagrams` is false, a closed Mermaid fence in a task's body, in a comment and in a question's Markdown is drawn as code, and the diagram's module is not loaded; with a host that gives none, each draws as today. A sealed HTML or SVG block of a task's body is drawn as B7 draws it either way.

## Execution

**Verification.** This document gets one independent review against the composite's H7 section and Z7, and one buildability review of its execution section by the `doperpowers:adversarial-reviewer` agent, since it has several milestones (both done; Progress). The branch of each landing is reviewed through doperpowers:review-code at **medium**, the rung the composite's Verification names for H7. The look is the owner's eye on M2's pictures, with ux-wave's advice before it; no review by an agent stands in for it. M4's diff is read by the sheet's holder before H7b lands, since the sheet's components are that holder's (the Task Board's X8 gives the rule for the neutral parts; this child holds the sheet's own to it too).

### How it lands

| landing | branch | holds | waits on | what exists after it |
|---|---|---|---|---|
| H7a | `hosted-store-h7-types`, from master | M1 | nothing | Z7's types on master. No component reads them and nothing is drawn differently. Fleet Web's M7 can write its two hosts against them. |
| H7b | `hosted-store-h7`, from master | M2 to M5 | B8's last MAWS landing on master; before M3, ux-wave's advice, the owner's look, and MAWS #1087 | the components draw from a copy; Fleet Web's M7 and H8 can mount them |

**Why two.** Fleet Web's holder builds its store layer against Z7 now, and the types are the part of Z7 that can land with no card change. Everything that touches the card, the list, the toolbar, the memory or the counts waits for B8, which is changing those same files; building beside it would be a merge of two rewrites of `TaskCard.tsx`.

**B8 and H7a touch one file each way.** On `task-board-b8`, `src/renderer/src/task-board/host.ts` gains one member of `TaskBoardHost` (`takesDefer?`), and B8's plan gives it a second (`takesDismiss`). M1 edits no line of `TaskBoardHost`: it adds `StoreBoardHost` after it, which extends `Omit<TaskBoardHost, 'act'>` and so takes B8's members with no edit. Whichever of the two lands second merges master and keeps both additions; there is nothing to reconcile by hand. B8 touches neither `src/renderer/src/task-board/index.ts` nor anything of the sheet's.

**B9 and B10 follow B8 and need not be waited for, and B9 shares one path with H7b.** B9 gives `TaskBoardHost` a further optional part (`Partial<LinkedCopyHost>`, `src/shared/attached-files/host.ts`), which `StoreBoardHost` inherits the same way, exports through the board's `index.ts`, and has `TaskBoard.tsx` hand `TaskCard.tsx` whether the chosen read gives linked copies. H7b changes how `TaskBoard.tsx` chooses that read (one board, or a part). The flag is optional, so the two merge cleanly and a lost hand-over would fail no typecheck: whichever of B9 and H7b lands second runs B9's own case for a card with the reader's links on and off, on a one-board mount and on a part, before it lands. B10 changes one function, `sentLine` (`src/renderer/src/task-board/words.ts`), with the model and the pin, and shares nothing with H7b but `copy.ts`, where each adds words of its own.

**"B8 landed" means its last MAWS landing.** B8 lands in MAWS as one landing or as two (B8a, B8b), by its plan's "The writer's call". H7b starts from a master that holds Dismiss on the card (B8's M6), so that the card's row of acts is rewritten once more and not twice.

**M3 waits for MAWS #1087** (built as #1090). That change at the hub gives a member's read of its own press the press's lines while it is waiting or handed, on the opt-in read `storePressLinesPath` names (S7). From it on, a page that did not make a press draws it as the page that did, which is what the composite's section 9 asks of every surface. M3 and M4 are built on a master that holds it, so their fixtures give lines in the hub's own shape and clause 14's first case is of a real read; a hub of before it is the clause's second case. M1 and M2 wait for neither it nor the look.

### Constraints that bind every milestone

- **Nothing of MAWS is typechecked or run whole on the authoring Mac.** One vitest file or one eslint file at a time, under `nice`; one browser spec at a time. Every gate is a run of `scripts/ci-gate.sh` on GitHub Actions against the committed head.
- **Landing.** A pull request's head holds current master, and `scripts/ci-gate.sh <sha> --gates static,unit,probes` is green on that exact tree; for H7b with `e2e:sheet-page` and `e2e:desk-web` as well, `e2e:lane-a` on a macOS lane ("Concrete Steps"), and any other group the run's `E2E-Coverage` advisory names. The landing session merges.
- **MAWS is public.** No host, domain, account or local path in code, fixtures, this document, a commit or a pull request. The pictures are kept outside the repository.
- **No package enters the lockfile, and nothing a component runs imports the protocol package.** The components are bundled into the local page, which does not depend on `org-protocol`, and into the hosted page, where a change to what the page bundles is reviewed as a security change (`apps/fleet-web/CLAUDE.md`, V6). So this child's code is in two kinds of module. What a component runs (`src/shared/store-host/host.ts`, `src/shared/task-board/presses.ts`, `src/shared/sheet/store-host.ts`, and the two component directories) imports `org-protocol` as types alone. What a host runs to read a copy (`src/shared/task-board/copied.ts`, and H4's `src/shared/sheet/store.ts`, which imports the package's values already) may import it, and no component imports those two but for a type. `src/shared/task-store/records.ts` imports `node:crypto`, so neither kind imports it, not even for a type (this document's writer, 2026-12-07, at M5; it read "is imported by neither kind but for a type" before): a type import still loads the module into a browser-only page's typecheck, which is how M5 found it (Fleet Web's page failed on `copied.ts`'s `TaskBody`). The task body's type is declared in `src/shared/task-store/body.ts`, which imports nothing, and `records.ts` re-exports it. A test scans the first kind's sources for a value import of `org-protocol`, as `test/support/tokens-guard.test.ts` scans for a colour, and both kinds for any import that reaches a Node module.
- **Tokens only, both themes.** The components draw in the light and the dark theme by MAWS's tokens (`CLAUDE.md`), and `test/support/tokens-guard.test.ts` scans them.
- **Nothing new is kept in a browser.** What a component holds between renders is the memory its consumer keeps for it, in memory only, as today (B2's P11; Fleet Web's rule that nothing of a record is stored).
- **The two component directories keep their one way in.** A consumer imports `src/renderer/src/task-board/index.ts` and `src/renderer/src/sheet/index.ts`, and `src/shared/`. Everything this child adds for a consumer is exported there.
- **A door's host is served by the code that serves it today.** Every function of the two memories that a door's answer goes through (`press`, `answered`, `actTrouble`, `again`, `hold` in the board's; `startSend`, `settle`, `reconcile` in the sheet's) keeps its behaviour for a host with no `press`. What a store's host needs is added beside them.
- **Binding inheritance:** the composite's section 4 (a press is the act as the door takes it, with what the owner was shown; its three states; the same bytes again and never another press), section 9's "A task with a done or a decline waiting" and section 10's "A Send is one press". **Contracts:** Z2 and Z3 are drawn as H0 wrote them; Z7 is written here; the Task Board's X8 and the sheet's X5 are changed in place.

### Decisions that span the milestones

Each is this child's own. The composite does not carry it.

- **S1. A store's host is an interface of its own, not a door's with more members.** A door answers a line with its verdict in one call. A store's host can answer only that the press was recorded, or that its arrival is not known; the verdict comes with the copy, perhaps days later, perhaps to a page that was reloaded since. So `StoreBoardHost` is `TaskBoardHost` without `act`, with `press`, `again` and `cancel`, and `StoreSheetHost` is `SheetHost` without `send`, with the same three. The components tell the two by `'press' in host`. *Lost:* widening `act`'s answer, under which every caller of today would have to learn that "recorded" is not a verdict; and an optional `press` beside a required `act`, a member a store's host would have to supply and must never have called.
- **S2. A machine's board is a part, and a board is one or several parts.** `BoardPart` is one machine's reads, its host, its presses and what its copy says of itself. The board draws one list from all of them (R29). This machine's own board is a part like another, with a door's host and no copy, so the app can stand its own board beside the copies of others (H8's condition, "this machine's part the default").
- **S3. A task's key is its machine's ref and its id, spelled as an address is.** `taskKey(ref, id)` is `<ref>/<id>`. A ref holds no `/` (`isMachineRef`, `apps/org-protocol/src/names.ts`: 16 to 64 of `[A-Za-z0-9_-]`), so the split is exact. The functions are the board's own, in `src/shared/task-board/presses.ts`, and do not import `@shared/machine/address`: that module's imports are the wire's schemas, which would enter the hosted page's bundle. A test holds `taskKey` equal to that module's `addressOf`, which throws for a ref that is not one: a fixture machine's `ref` is a valid ref, and "studio" and "loft" are its `name`. The memory is keyed by it; a mount with one board and no machine keys by the id alone, so what the page and the app keep today reads as it did. A key is never a line's task: every function of the memory that builds or resends a line (`press`, `pressQueued`, `again`, `opened`) looks the memory up by the key and writes the task's own id on the line, and what drains queued and held acts sends each through the host of the part its key names, whichever card is chosen.
- **S4. A press is drawn from its part's `presses`, whoever made it; the memory keeps only what was done with its answer.** The memory lives as long as the page; the hub's inbox outlives it. So a card reads a press's standing, and its lines where the host holds them, from the part, and draws it the same whether this page made it or another did. The memory keeps three things by a press's key: that its answer was folded, that its note was closed, and that an applied press was settled once the copy showed it (`shown`). *Why the third (M3's review, ruled by this document's writer, 2026-12-07):* an applied press can be judged settled only from the copy, since a Mac's date and the hub's are not one clock, and a later copy may no longer show the state that settled it (a task reopened after a Done); once shown, the press stays settled for the page's life, or the card would draw "Applied … · updating" again over a task that has moved on.
- **S5. A draft that was sent belongs to its press, and an answer never touches what the owner typed since.** A door answers in seconds and the card holds the field meanwhile, so today's `answered` may clear the task's note when the verdict comes. A press can wait for days with the field free (KS5), so that rule would erase a newer note. On a store's host the note and the files leave the field when the press is recorded or its arrival is unknown, and stay with the press. An answer is read as a door's is (`resultOfFate` reads a receipt, which for a task is the verdict object the door printed, into a `BoardActResult`), and folded by a function of the store path's own: applied, the card says what the door told; not applied, the press stays on the card as a note with its reason and the note that was sent, which goes back into the field only where the field is empty and no act of the task holds it (one being sent, one queued for its files, one held). M3 has the rule whole.
- **S6. What needs the owner.** A task leaves the counts while a press of the owner's whose line is a `done` or a `decline` is `waiting` or `handed`, and stays out once that press is answered `applied` for as long as the copy still shows the task open **without the outcome the receipt names** (an applied done's and decline's verdict carries `outcome`, and a task keeps its outcomes through a reopen): a press's fate reaches a page apart from its machine's records, and without that an applied Done would count again until the next sync. A task that is open and holds that outcome was reopened since, and counts. *Lost:* comparing the answer's time with the list's (`PartCopy.listed`): a list is taken before its records arrive, and a reopen copied before a late receipt would be held out. Any other answer puts the task back at once. A press of unknown arrival does not take it out: the owner still has something to do there. A waiting `comment`, `defer`, `undefer`, `reopen` or `seen` takes nothing out. The rule is one function beside `boardCounts`, which every count reads.
- **S7. A press is drawn from what its host holds of it.** The hub gives a member's read of their own press its lines while the press is waiting or handed (MAWS #1087, built as #1090), to the member who pressed and to no one else, and erases them when the press is answered, as it does today. The read is opt-in: `GET <machine>/presses/<key>?lines=1`, whose path is org-protocol's `storePressLinesPath(ref, key)`, answers `StorePressView` with `lines?: PressLine[]`; a plain read keeps the shape of before. The lines are the press's as signed (`PressLine`), which a host reads back into its unit's line. So an **open** press is drawn on every surface of the owner's, a reloaded page and another device among them, and a host fills `StorePress.lines` for each. Lines are null in two cases. *An answered press read by a page that did not make it:* one whose receipt reads as a door's verdict is drawn from the receipt, which names its act: not applied, as a note on the card with no sent note to give back, until the owner closes it; applied, by S6 alone. One that a refusal or the hub ended names no act and is not drawn, since nothing tells it from the `seen` that opening a card sends; that limit stays. *An open press on a hub of before #1087:* it is not drawn and changes no count, for the same reason.
- **S8. The Mac filter is the surface's, by address, and one for the board.** Z8 gives it an address (`/tasks?machine=<ref>`), as a chosen task has one, so it is a prop beside `chosen` and not a member of the kept `BoardView`. `BoardViewSchema` is a strict schema two surfaces keep in a browser; a new member there would make a view kept by a newer build unreadable to an older one, for a filter that an address already carries.
- **S9. A copy is behind by one rule, kept with the neutral types, and its words say the copy's time.** A part's age is shown where its machine's last store call (`heard`) is more than `COPY_BEHIND_MS` ago, ten minutes, and the time shown is the kind's `listed`. Ten minutes is the bound Fleet Web's shell already uses (`ASLEEP_MS`); two bounds on one page would have the shell and the list disagree, so the shell takes `copyBehind` in its M7 ("What another child's writer is told"). The words claim the copy's time and never that the Mac sleeps: a machine makes no store call while nothing changes, so a Mac that is awake and has had nothing to send is drawn behind too, and the index cannot tell the two apart until it says whether a machine's link is up (MAWS #1088, which does not block this child; `PartCopy` then gains that one member, `copyBehind` reads it first, and "asleep" comes to mean a link that is down). *Why not by `listed` alone:* a machine sends a list only when something changed, so a board nobody touched has an old `listed` on a Mac that is awake, and nearly every part would carry the line nearly always. One case the rule does not show, and #1088 will not either: a kind that stopped syncing on a Mac that still calls for another kind (Limits).
- **S10. A Mac is named on a row where the board has more than one part,** whether or not the other part has a row on screen. A label that came and went as the other Mac's tasks did would move every row.
- **S11. A `seen` on a store's host is a press at the hub and no act of the card's.** Its line names the task's `agentSeq` (H3's finding: a copy carries no `seq` of the store), which is what a store's part gives as a card's `seq`. It is sent on its own, as it is for a door (from the capture of the person's first touch, before the control's own act), and it never takes the task's pending slot, is never kept, and is never drawn: "Updated" clears at once (the composite's section 9), `recorded` and `no` alike leave nothing, an `unknown` one is not sent again (the next viewing sends another), and its answer is never folded.
- **S12. A mount of today is not edited.** `TaskBoardProps` becomes a union of today's props, under the name `OneBoardProps`, and `BoardPartsProps`; `SessionSheetProps` and `SheetOverviewProps` gain optional members. Inside, one board with no machine is one part. That is what makes clause 12 a matter of suites that were not touched.
- **S13. A stub is a row and a card of its own kind, and its notice says its class.** A stub's body carries a title and a state (`StoreStub`), and its envelope is the record's own less its files (`sendable`, `src/endpoint/store/list.ts`), so it keeps the notice H3 gives a task exactly while it is open and blocking (`taskNotice`). A stub with a notice stands under Blocking and counts as blocking; one without stands after the class headings and counts as open where its state is `open`. A blocking stub whose deferral stands cannot be told from one that waits, since the notice is kept through a deferral: it is counted, because a blocking task dropped in silence is the worse error. No stub offers an act.
- **S14. What a card offers on a store's part is read from the part's status by the model's own tests.** For the board they are the host's flags, as a door's are: `takesReopen` is `setTakesReopen(status.set)`, and B8's `takesDefer` and `takesDismiss` likewise by `setTakesDefer` and `setTakesDismiss`, each also needing `status.on` and not `status.readOnly`; an act H3's `TASK_PRESS_ACTS` does not name is never offered, whatever the set. So Dismiss is not offered from a copy until H3 names it, and `takesFiles` is false until H3's M7 says from which version a press brings files. For the sheet they are one function of the part's copy, `sheetTakes(copy)`, which every control of a sheet on a store's host reads (Send, Dismiss, Take back, a paste): acts are offered where the part is on, not read-only and not gone, and `set` is null or at least `QUESTION_DOOR_SET` (H4's QS12: a probe that failed once must not hide Send).
- **S15. The words live in each unit's `copy.ts`, marked `own` until the owner has seen them.** A sentence that names a Mac takes the name as an argument. The words that say "this Mac" today stay for a mount with no machine.
- **S16. A sheet's press carries what was drawn.** The composite's section 4 binds a press to what the owner was shown, and a dismissal's line names no revision, so a host that read the question's digest from the copy at the moment of signing could sign a question the owner never saw, rewritten between the drawing and the press. `sheetOfRecord` gives, with the model, a `SheetShown`: the keeper, its generation, and each open question's revision and digest, of that same body. The sheet is handed it beside the model and hands it back with the lines (`press(session, lines, shown)`), and `pressLinesOf` reads every bound from it and from nothing else. The board needs none: its line names the revision the card showed, which the component writes.
- **S17. What a part says of itself is the components' to draw.** The private count's line, a part that is off, read-only or gone, and a record this build cannot read (clause 9, KS9, KS10): the composite gives the first its words and names no child for any of them, and a list drawn from a copy is the only place they can stand.
- **S18. An address opens the record stored under its id first.** `/machines/<ref>/s/<id>` takes a storage session or a keeper, and one id can be both: a session keeps a moved conversation's record and has a record of its own. The record whose storage session is the id is opened; else the one the id keeps now; else one it formerly kept; and the sheet's own "Other sheets of this conversation" leads to the rest. *Why not the order the sheet's resolver has on a machine* (`src/services/sheet/keepers.ts`: the record an id keeps, then one it formerly kept, then its own): every address the system writes names a storage session, a push's and an overview's row among them, and for those that order opens the wrong sheet. A surface that starts from a session resolves the record first and writes its storage id, so Fleet Web writes no other kind of address. The rule is V2's owner's, with the sheet's holder; `sheetsAt` gives the roles it is applied to.
- **S19. Whether a Markdown draws a diagram is the host's.** *Ruled (event-manager, 2026-12-06, from Fleet View FV4's review):* on Fleet Web's origin agent-written Markdown shows a diagram's fence as code (Fleet View's V6), and the transcript's Markdown draws a closed Mermaid fence as an SVG through `dangerouslySetInnerHTML`. So the host says it, not a prop each mount threads: `TaskBoardHost` and `SheetHost` gain an optional `markdown?: { diagrams: boolean }`, which `StoreBoardHost` and `StoreSheetHost` take through their `Omit`; absent, a diagram draws as today, so the app's and the local page's hosts are not edited; Fleet Web's hosts give `false`. The components hand it to every Markdown they draw (a task's body, its comments and withdrawal notes, the sheet's `SheetMarkdown`), and the transcript's `Markdown` takes it as a prop, default on, which `MermaidFence` reads: off, the fence is drawn as code and the diagram's module is never requested. B7's sealed blocks are untouched by it: they are HTML nodes a frame takes (`opensFrame`), never a fence, and a frame is safe on any origin already. *Lost:* the transcript's `offscreen` context, which draws the fence as code too but also turns off highlighting and the parse cache.

## Interfaces and Dependencies

Types from `org-protocol` keep their names. `R/` is `src/renderer/src/`.

### Z7 · A store's host

What the board's and the sheet's components ask of a host that draws from a copy. M1 lands every type below; each function lands with the milestone named beside it.

**The neutral part** (`src/shared/store-host/host.ts`, new; it names nothing of the board or the sheet, as `@shared/attached-files/host` and `@shared/sealed-frame/host` name neither):

```ts
import type { PressFate } from 'org-protocol';

/** A machine as a surface of several names it: `ref` is the store's and the addresses' name for it (Z8); `name` is what a person reads. */
export type StoreMachine = { ref: string; name: string };

/** Where one press stands, as a card draws it: the hub's three states (Z2) with its answer (Z3), and one the surface
 *  alone knows. `unknown`: sent with no answer, and not found by its key (Z2); never drawn as not sent. */
export type PressStanding = { state: 'unknown' } | { state: 'waiting' } | { state: 'handed' } | Extract<PressFate, { state: 'answered' }>;

/** One press of the member's on a record of the part. `Line` is the unit's own line: `BoardActLine`, `SheetLine`. */
export type StorePress<Line> = {
  key: string;                    // the press's key at the hub: `again` and `cancel` name it
  record: string;                 // the record it names: a task's id, a sheet's storage session
  recorded: string | null;        // the hub's clock when it took the press; null while its arrival is not known
  lines: readonly Line[] | null;  // the lines it carries, where the host holds them; null: the hub gives no lines back (S7)
  standing: PressStanding;
};

/** What became of sending one press. `no`: the hub holds no press for it (its intake refused it, or nothing left the
 *  surface), and the same act pressed again is a new press. `unknown` is never answered where `no` is certain. */
export type Pressed = { sent: 'recorded'; press: string } | { sent: 'unknown'; press: string } | { sent: 'no'; message: string };

/** What both units' store hosts give for a press already made. Neither returns: what came of it is read from `presses`. */
export interface PressHost {
  again(press: string): void;     // the same signed bytes again, under the same key (Z2); never another press
  cancel(press: string): void;    // a `waiting` press; one already handed stays as it stands
}

/** What a part's copy says of itself (Z4's index, for one kind of one machine). */
export type PartCopy = {
  listed: string | null;          // when the machine's latest list of the kind was taken; null: the hub holds none
  heard: string | null;           // the machine's last store call
  gone: boolean;                  // the hub dropped the copy: thirty days unheard (the index's `silent`)
  on: boolean;                    // the kind is on at the machine
  readOnly: boolean;
  set: number | null;             // the version of the kind's published set the machine's door takes; null: not known
  private: number;                // records of private sessions that wait there, as the index counts them for this member
};

export const COPY_BEHIND_MS = 10 * 60_000;                                            // M2 (S9)
export function copyBehind(copy: Pick<PartCopy, 'heard'>, now: number): boolean;      // M2: `heard` null, or older than the bound
```

**The board** (`R/task-board/host.ts`, added after `TaskBoardHost`, which is not edited; `R/task-board/parts.ts`, new; both exported through `R/task-board/index.ts`):

```ts
/** What a host that draws from a store's copy gives in place of a door (Z7). */
export interface StoreBoardHost extends Omit<TaskBoardHost, 'act'>, PressHost {
  /** One press of one line. It settles once the hub answered or the arrival is not known, and never rejects. */
  press(line: BoardActLine): Promise<Pressed>;
}

/** One board's props, as every mount of today gives them. M1: an alias of `TaskBoardProps`, here. From M2: the
 *  interface itself, under this name, in `TaskBoard.tsx`, and `TaskBoardProps` is `OneBoardProps | BoardPartsProps`. */
export type OneBoardProps = TaskBoardProps;

/** A task among several machines' (S3): `machine` is a `StoreMachine.ref`. */
export type TaskRef = { machine: string; task: string };
/** A record too large to send (the composite's section 3; `StoreStub`). `blocking`: its envelope carries a notice (S13). */
export type BoardStub = { id: string; title: string; state: string; blocking: boolean };

/** One machine's board among several (S2). The first five members are `OneBoardProps`' own, for this machine. */
export interface BoardPart {
  machine: StoreMachine;
  board: BoardRead | null;
  trouble?: 'unavailable' | 'failed' | null;
  closed: BoardRead | null;
  closedTrouble?: 'unavailable' | 'failed' | null;
  card(task: string): ReturnType<OneBoardProps['card']> | { stub: BoardStub };
  stubs: readonly BoardStub[];
  unread?: number;                                 // records of the part this build cannot read, left out (clause 9); absent: none
  host: TaskBoardHost | StoreBoardHost;
  presses: readonly StorePress<BoardActLine>[];   // none for a door's host
  copy: PartCopy | null;                           // null: this machine's own board, read from its own services
  pairing?(): number;                              // as `OneBoardProps.pairing`
}

/** A board of several machines. What is not named here is `OneBoardProps`' own member of the same name. */
export interface BoardPartsProps {
  parts: readonly BoardPart[];
  chosen: TaskRef | null;
  onChoose(task: TaskRef | null): void;
  machine: string | null;                          // the Mac filter (S8): a ref, or null for every Mac
  onMachine(machine: string | null): void;
  hrefOf?: (task: TaskRef) => string;
  view: BoardView;
  onView(view: BoardView): void;
  memory: BoardMemory;
  onMemory(update: (memory: BoardMemory) => BoardMemory): void;
  onClosedShown?(shown: boolean): void;
  onActed?(task: TaskRef): void;
}
```

**What a store's board host holds to**, so that two hosts agree. The left column is a member the code has today.

| member | on a store's host |
|---|---|
| `newKey()` | a UUID in lower case, for a line; the press's own key is the host's to make |
| `current(task)` | true where the copy holds the task whole: a record that reads, not a stub |
| `wakesMawsSessions` | the record body's `wakesMaws` (`TaskBody`), which is one for the machine as of its sync |
| `takesReopen`, B8's `takesDefer` and `takesDismiss` | S14 |
| `takesFiles` | S14: false until H3's M7 |
| `markdown` | `{ diagrams: false }` on the hosted page (S19); a host of the app's may give none |
| `openLink(url)` | opens it in a new tab with no opener, or the system's browser |
| `openPath`, `writerHere` | absent: a path on another machine opens nowhere, and the card draws such a link refused, as the local page does |
| `file(id, kind, signal)` | the bytes of the record that names `id` in its envelope's `bytes` (a task's file id is the SHA-256 of its bytes, which is the store's name for them), read by a `GET` of the store's bytes route for that record. The URL is one an `<img>` or a `<video>` can load: the route's own address where the surface's session guards it and ranges matter (the hosted page), an object URL where each request is signed (the app). `gone` where no record of the part names the id, or the store serves it as another type than `kind`; `failed` where it could not be read now |
| `stage(file, admitted)`, `admit()` | uploads the bytes as chosen, by a `PUT` of the store's uploads route under their SHA-256, and answers `{ id: <that hash>, kind, bytes }`, the kind read by `checkAttached` (`@shared/attached-files/stage`); `admit` captures the session and the part's `on` and not `readOnly`. The press that carries the line names those ids as its `bytes`, and is sent only after its uploads were taken |
| `frame(document)`, `open(href)` | B7's `SealedFrameHost` as it stands: an address on another site that serves the document under `SEALED_FRAME_POLICY`, released when the component lets it go |
| `press(line)` | one press: kind `task`, `record` the line's `task`, `bound` null, `lines` the one line as the door takes it, `bytes` the ids of the line's `files` (the shape `readPressLine` reads, `src/shared/task-store/acts.ts`) |
| the part's `presses` | every press of the member's the copy shows for the kind, and every one this host sent from the moment its `press` settled, whether or not the index has caught up; with its lines where the host holds them. Both hosts, the sheet's too |

**The board's rules for a press and a copy** (new, so that no host holds one; the milestone is beside each). What a component runs is `src/shared/task-board/presses.ts`:

```ts
export const taskKey: (machine: string | null, task: string) => string;                // M2. S3: `<ref>/<id>`; the id alone for null
export const refOfKey: (key: string) => { machine: string | null; task: string };       // M2

/** M2. S6: the tasks of a part the owner's `done` or `decline` keeps out of the counts: one with an open press
 *  (`waiting`, `handed`) whose line is one; or one with a press answered by a receipt that reads `applied` for one,
 *  while `open` holds the task without the outcome the receipt names. That receipt is read here, by the model's own
 *  verdict schema (it names its act and its `outcome`, so a press with no lines held counts too), and waits for
 *  nothing of M3. `boardCounts` takes the set as a second, optional argument and leaves those tasks out; it reads a task's
 *  `id` for that alone, and a call with one argument counts as it does today (its callers outside the components,
 *  `src/services/task-board/watch.ts` and the local page's `Workspace.tsx`, are not edited). */
export function awaited(presses: readonly StorePress<BoardActLine>[], open: readonly BoardTask[]): ReadonlySet<string>;

/** M3. S5: a door's receipt as a `BoardActResult` (its one verdict in the list its act rides: `verdicts`, `reopened`,
 *  B8's `deferred` and `dismissed`, or its key in `fileMissing`); null where the fate is no receipt, or the receipt is no
 *  verdict this build reads. `line`: the line it was pressed with, or null where the host holds none (S7): the
 *  receipt's own `key` and `act` are read then. */
export function resultOfFate(line: BoardActLine | null, fate: Extract<PressFate, { state: 'answered' }>): BoardActResult | null;
```

What a host runs is `src/shared/task-board/copied.ts`:

```ts
export type CopiedBoard = {                                                            // M3
  board: BoardRead;                // the open tasks, deferred among them, under `status.set` as the read's `set`
  closed: BoardRead;               // the rest
  stubs: BoardStub[];              // `blocking` where the record's envelope carries a notice (S13)
  unread: number;                  // records that are neither a task this build reads nor a stub: left out, and counted
  wakesMaws: boolean;
  card(task: string): ReturnType<BoardPart['card']>;   // a task's `seq` is its `agentSeq` (S11); `files` by `readTakesFiles(set, true)`
};
/** M3. A part's reads from the records of kind `task` the copy holds for one machine, and that kind's status. */
export function boardOfCopy(records: readonly Pick<StoreRead, 'envelope' | 'body'>[], status: { on: boolean; readOnly: boolean; set: number | null }): CopiedBoard;
```

A body is read as `TaskBody` (the type alone, from `src/shared/task-store/body.ts`; never from `records.ts`, by Constraints): `body.task` through `BoardTaskSchema`, or `StoreStub` through `isStoreStub`. A task's file ids are its envelope's `bytes`, at most `STORE_RECORD_MAX_FILES` of them (H3's limit); a file past that is drawn by its name, as a host with no `file` draws one.

**The sheet** (`R/sheet/host.ts`, added after `SheetHost`, which is not edited; `src/shared/sheet/store-host.ts`, new, for `SheetShown`; exported through `R/sheet/index.ts`):

```ts
/** S16: what a sheet drew of the body its model was made from, handed back with a Send. */
export type SheetShown = { keeper: string; keeperGen: number; questions: Readonly<Record<string, { revision: number; digest: string }>> };

/** What a host that draws from a store's copy gives in place of the sheet's door (Z7). */
export interface StoreSheetHost extends Omit<SheetHost, 'send'>, PressHost {
  /** One Send: one press of these lines, which the door appends together. `session` is the record's storage session;
   *  `shown` is what the sheet drew, and every bound the press signs is read from it (S16). */
  press(session: string, lines: SheetLine[], shown: SheetShown): Promise<Pressed>;
}

/** One machine's sheets in an overview of several. `stubs`: records too large to send, by storage session. */
export interface SheetPart { machine: StoreMachine; sessions: readonly SheetSummary[]; stubs: readonly { session: string; title: string }[]; copy: PartCopy | null }
```

From M2: `SessionSheetProps.host` is `SheetHost | StoreSheetHost`, and the props gain five optional members, `machine?: StoreMachine`, `presses?: readonly StorePress<SheetLine>[]`, `copy?: PartCopy`, `shown?: SheetShown` and `settling?: ReadonlyMap<string, 'applied' | 'other'>` (`CopiedSheet`'s). `SheetOverviewProps` gains `parts?: readonly SheetPart[]`, read in place of `sessions` where given; with parts, `onOpen` and `hrefOf` are called with the part's machine's ref as a second argument, and a row is keyed by that ref with its session, so two machines that list one session id are two rows with two addresses. A record too large to send has no model: the sheet's unit exports `SheetStubView` (`{ title: string; machine: StoreMachine }`), which a consumer mounts in the sheet's place. The components that only draw (`QuestionCard.tsx`, `ReferenceView.tsx`, `SheetMarkdown.tsx`) take the members of a host they read, which both hosts have; none needs `send`.

| member | on a store's sheet host |
|---|---|
| `by` | `pressBy(deviceClass)` (`src/shared/sheet/store.ts`): what the machine will stamp the lines with |
| `newKey()` | as today |
| `body(session, of)` | for `{ ref }`: the reference of the record's open questions that has that hash, and the bytes the record's envelope names under it, read by a `GET` of the store's bytes route for that record and decoded **by the reference's own `kind` and `mediaType`**, never by the type the route answers under (the hub serves a text as plain bytes), through `bodyOfBytes`. `{ kind: 'gone' }` where no open question's reference or no entry of the envelope has the hash. For `{ upload }` and `{ text }`: `{ kind: 'gone' }`, since an answer's pictures and a long answer's text are not copied up (H4's fifth proposal) |
| `saveImage(session, image)` | uploads the bytes by a `PUT` of the store's uploads route and answers `{ ok: true, path: pressUploadName(sha256, mediaType) }`; the press names the hash among its `bytes` |
| `openFile`, `openPath` | absent |
| `frame`, where C9 has landed it | the question sheet's C9 gives `SheetHost` two optional members, which `StoreSheetHost` takes through `Omit<SheetHost, 'send'>` with no edit here. `frame` (its Track H, in flight): B7's `SealedFrameHost.frame`, the same the board's host gives, minting an address at every call. A host with none draws an option's HTML preview as its text, under "Not run here." |
| `file`, where C9 has landed it | (its Track V, later): an image's or a video's bytes as an object URL. A host with none draws a video as "can't be shown here". A question's video lives in its record's `videos/<sha256>` and is not among what `body` serves; reading one from the store's bytes is later work of the hosted store's, not this child's |
| `sessionHeld` | false |
| `markdown` | as the board's (S19) |
| `press(session, lines, shown)` | one press: kind `question`, `record` the storage session, `bound` `{ keeper, keeperGen }` of `shown` (`QuestionPressBound`), `lines` by `pressLinesOf(lines, shown)`, `bytes` the hashes of the images its lines name (`pressUploadHash`). `no` where `pressLinesOf` answers null |

**The sheet's rules for a press and a copy** (the milestone is beside each). What a host runs is in `src/shared/sheet/store.ts`, beside `QuestionBody`:

```ts
/** One record of kind `question` as the components read it. `session` is the envelope's id, `keeper` the envelope's
 *  `whose.session`, both there for a stub too. */
export type CopiedSheet =
  | { is: 'sheet'; session: string; keeper: string; keeperGen: number; formerKeepers: string[]; fellBack: boolean; model: SheetModel; tooLarge: SheetTooLarge; shown: SheetShown; settling: ReadonlyMap<string, 'applied' | 'other'> }
  | { is: 'unreadable'; session: string; keeper: string; keeperGen: number }
  | { is: 'too-large'; session: string; keeper: string; title: string };
/** M4. A record's body through `QuestionBodySchema`, or `StoreStub` through `isStoreStub`; null: neither. The model is
 *  `modelOfView`'s over the body's items, with `known.sent` from `sentOfVerdicts(presses)`. Where a line's key has a
 *  verdict there, the copy lags the press, and the key is struck wherever the body still carries it: its queued `sent`
 *  entry is left out, and its question's `queued` is cleared unless the verdict is `applied`. `settling` names, by
 *  question id, each question the body still shows queued or hidden under such a key: `applied`, or any other verdict
 *  on a hidden row, whose question the body does not hold to draw. */
export function sheetOfRecord(read: Pick<StoreRead, 'envelope' | 'body'>, presses: readonly StorePress<SheetLine>[]): CopiedSheet | null;
/** M4. Each line's verdict the presses hold (`fate.verdicts`, by line key), as the model's `sent` entry: the verdict's
 *  own fields with the line's key, `applied` as `accepted` and any other under its own name, through `SheetSentSchema`;
 *  one that does not parse is left out. */
export function sentOfVerdicts(presses: readonly StorePress<SheetLine>[]): SheetSent[];
/** M4. S16: the lines of one Send as a press signs them: no `by`, `at` or `batch`; an answer's and a dismissal's
 *  `bound` (`id`, `revision`, `digest`) from `shown.questions`. Null where a line's question is not there. */
export function pressLinesOf(lines: readonly SheetLine[], shown: SheetShown): QuestionPressLine[] | null;
/** M4. An overview's row for a sheet. `title`: the host's, null where it has none. */
export function summaryOf(sheet: Extract<CopiedSheet, { is: 'sheet' | 'unreadable' }>, title: string | null): SheetSummary;
/** M4. The records of one machine an address's `<id>` (V2) names, by role: the record stored under it; those it keeps
 *  now; those that list it among their former keepers. An address opens `own`, else the first of `keeps`, else the first of `kept` (S18). */
export function sheetsAt(sheets: readonly CopiedSheet[], id: string): { own: string | null; keeps: string[]; kept: string[] };
/** M4. A reference's bytes as the viewer takes them: UTF-8 text for `kind: 'text'`; base64 with its `mediaType` for an
 *  image of one of `SheetBody`'s four types; `{ kind: 'gone' }` for any other image, as the door's own reader answers one. */
export function bodyOfBytes(reference: SheetReference, bytes: Uint8Array): SheetBody;
```

What a component runs is in `src/shared/sheet/store-host.ts`, with `SheetShown`:

```ts
/** M2. S14: whether a sheet on a store's part takes a press, and why not. */
export function sheetTakes(copy: PartCopy): { takes: true } | { takes: false; why: 'off' | 'read-only' | 'gone' | 'old-door' };
```

`QUESTION_DOOR_SET` moves to that module, which `sheetTakes` reads it from, and `src/shared/sheet/store.ts` exports it on as before, so nothing of H4's that imports it is edited.

### What Z7 asks of Fleet Web's store layer

Read against `apps/fleet-web/src/store/` at the parent pin. The middle column exists today; the last is what M7 adds, and none of it needs a route the hub does not have.

| Z7 needs | `StoreClient`, `StoreCopy` and `pressAct` give | M7 adds |
|---|---|---|
| the parts | `StoreCopy.machines()`: for each `MachineCopy` with `store` on, its `ref` and `name`, `heard`, `silent`, and for the kind its `listed`, `status` and `private` | `PartCopy` from them |
| a part's records | `StoreCopy.records(machine, kind)`, as `StoreRead[]` | `boardOfCopy`, `sheetOfRecord` over them |
| a part's presses | `MachineCopy.presses` of the kind, and `StoreCopy.fate(machine, key)`, which reads an answered press again as its `parts` rise, so a sheet line's later verdict arrives | each open press read by its key for its lines, by `storePressLinesPath(ref, key)` (`…/presses/<key>?lines=1`; MAWS #1087, built as #1090), whose `StorePressView.lines` the host reads back into the unit's lines (today the copy reads by key only a press that is answered, and by the plain path); the lines of each press this page sent, kept by its key in memory for the page's life, which is what an answered press's note gives back; and the presses whose arrival is not known |
| `press` | `pressAct(act)` answers `{ key }`, throws `PressUnknown` (which holds `key` and `retry`), or throws `StoreRefused` | `Pressed` from the three: `recorded`, `unknown`, `no` with the refusal's words |
| `again` | `PressUnknown.retry()` | kept by key |
| `cancel` | `cancelPress(machine, key)` | nothing |
| a file's bytes | `StoreCopy.bytesUrl(machine, kind, record, sha256)`, a `GET …/bytes/<sha256>` for a record that names it | the record that names an id, found in `records()` by `envelope.bytes` |
| an upload | `upload(machine, bytes)`, a `PUT …/uploads/<sha256>`, before the press that names it | nothing |
| a frame | `FrameTickets` and `SiteInfo.frames` | B7's `SealedFrameHost` over them: `frame` mints a ticket, its `release` forgets it |
| `/machines/<ref>/s/<id>` | `Route`'s `{ at: 'sheet'; machine; id; question }` | `sheetsAt` over the machine's sheets, opened by S18's order; every address the page itself writes names the storage session |
| the Mac filter | `Route`'s `{ at: 'tasks'; machine }` | `BoardPartsProps.machine` and `onMachine` |

### What another child's writer is told

- **Fleet Web's M7.** The two tables above. *How it is cut around this child:* its first part needs only M1 on master, and holds the two store hosts, `PartCopy`, the presses with their lines, `Pressed`, a file's record, the frame host and the Mac filter. Mounting the two places, and anything that calls `boardOfCopy`, `sheetOfRecord` or `sheetsAt`, waits for M3 and M4. *The shell:* its `asleep` and `ASLEEP_MS` give way to `copyBehind` and `COPY_BEHIND_MS` once M2's rule is on master, and its words to S9's, which say the copy's time; "asleep" returns with MAWS #1088, meaning a link that is down. *Titles:* a session's title is not in a question's record, so `summaryOf` is handed the title Fleet View's `session` kind gives, and the overview draws "Session ‹id›" where there is none. *Addresses:* every address the page writes names a storage session (S18), resolved through `sheetsAt(…).keeps` where it starts from a session.
- **Fleet Web's M7 and H8: a part is handed again when it changes.** The components are built under the React Compiler and read a part's `presses`, reads and copy by identity, so a host whose presses, records or status change hands the board a new `parts` array (and a sheet new `presses`) rather than mutating the one it handed (found at M3).
- **Fleet Web's M7: the sheet's successor link.** A Send whose receipt is `fell-back` and names a successor (H4) offers "Open the sheet it moved to" only where the mount gives `SessionSheetProps.sheetHref` (added at M4), which turns a storage session into the page's address for it; without it no link is drawn.
- **Fleet Web's M7: what a store mount must give, as the branch review fixed it (2026-12-07).** A sheet on a store's host is mounted through `StoreSessionSheetProps`, which requires `shown` (from `sheetOfRecord`), `copy` and `machine`; a door's host is typed `SheetHost & { press?: never }`, so a host carrying both cannot skip them. `StoreSheetHost.press` resolves for every outcome of a Send that left the page, an ambiguous one as `unknown` with its key; a rejection or a throw is read as not sent, with no retry, since a retry would sign a new press. A board's `onMemory` (`BoardPartsProps`, as `OneBoardProps` already said) applies each update before it returns: a mount keeps its memory in a ref or an external store, not a React state setter, and a board whose update did not run refuses the act with an error that says so. `boardOfCopy`'s card offers a linked copy only where its record's envelope carries the bytes.
- **H8.** The app's own board is a part with `copy: null` and its door's host; another machine's is a part with a store's host. `awaited` is what the Tasks row's count takes for a sleeping machine's waiting acts.
- **H3.** A hosted Dismiss needs a `dismiss` row in `TASK_PRESS_ACTS`; attaching from a copy needs M7 to say from which version a press brings files. Until each, S14 keeps the control off a store's part.
- **The sheet's holder.** M4 changes `SessionSheet.tsx`, `QuestionCard.tsx`, `SheetOverview.tsx`, `memory.ts` and `copy.ts`, and adds to `src/shared/sheet/store.ts`. Its diff is that holder's to read before H7b lands. C9's `frame` and `file` are the sheet host table's last two rows: where C9's second landing is on master before M4, M4's fixture host gives `frame` and the sheet on a store's host draws a preview through it; where it is not, C9 takes this child's types as it finds them.

## The look

*Stood (2026-12-07):* the owner approved the states as M2 drew them at `8245d91aa`, after ux-wave's advice (Progress). Where a word below differs from the units' `copy.ts` at that commit, `copy.ts` holds what stood and is authoritative; the table keeps the structure and the reasons. The changes that moved: a handed press reads "Sent · ‹Mac› has it"; Cancel is "Take back"; a row's status slot also reads "Not applied", "Not confirmed" and "Answer unread"; KS6's sentence is "The connection dropped, so it is not known whether this was sent. Sending again is safe."; every KS7 variant leads "Not applied:", Put it back is "Use this note", and a deferral refused names its day; a stub's row reads "‹Mac› · too large to show here" under a heading of its own; KS9's unreadable line is "1 task on ‹Mac› can't be shown here. Open it on ‹Mac›."; KS10's gone line is "‹Mac› is not shown: not heard from for 30 days. It is shown again once ‹Mac› is on and online."; a card names its Mac on its id line wherever the board has more than one part.

As first proposed, for ux-wave and then the owner; M2 draws exactly this and nothing is built on it before they have seen it (clause 13). Words the composite or an owner's answer already fixed are marked with their source; every other is this document's and goes into `copy.ts` marked `own`.

| | what is drawn | words |
|---|---|---|
| KS1 | **A row's Mac**, where the board has more than one part: the Mac's name among the parts of the row's second line (B8's `OpenSecond`: who, age, due, the Later day), the last to give way: the age first, then who, then the name | the name |
| KS2 | **The Mac filter**, in the toolbar beside the three filters, where the board has more than one part | "All Macs", then each name |
| KS3 | **A part that is behind**: one line at the list's head for each such part, and the same line under the head of a card of that part; `text-fg-muted`, no warning colour, the exact time on a press | "‹Mac› · copy from 2 h ago" (ux-wave's answer 5 to Fleet Web) |
| KS4 | **A waiting task's row**: in its class, drawn in the muted ink, the words in the place of its age; its tab's and its heading's count leave it out. An applied act the copy does not show yet is drawn the same way with its own words | "Sent · waiting for ‹Mac›" (the owner's F4); handed, "Sent · ‹Mac› has it" (the owner's, 2026-12-07); "Applied on ‹Mac› · updating" |
| KS5 | **A waiting press on a card**: a line above the acts with what was sent and its note; Take back while it waits, none once handed. With a done or a decline waiting, Done, Decline, Defer and Dismiss are not drawn; the note field, empty again, and Comment stay. A waiting comment, deferral or reopen is a line of the card's history with the same words | "Sent · waiting for ‹Mac›"; handed, "Sent · ‹Mac› has it"; "Take back" |
| KS6 | **An arrival not known**: the same line, with Send again; no other act on that task until it is known | "It is not known whether this reached the hub. If it did, ‹Mac› applies it as usual." (Fleet Web's sentence); "Send again" (the board's own) |
| KS7 | **A press not applied**: a note above the task as it now reads, with the reason and the note that was sent, and a Close. Where the field holds other words, a control puts the sent note in their place; where the press carried files, a line says they are to be attached again | below; "Put it back"; "Its files were not kept: attach them again." |
| KS8 | **A stub**: a row with its title, under Blocking where it is a blocking task's and after the class headings where not; a card with its title and one sentence | "Too large to show here. Open it on ‹Mac›." |
| KS9 | **A part's private count**: one line at the list's foot; and beside it, where a part holds records this build cannot read | "2 more on ‹Mac›, from private sessions" (the composite's section 6); "1 task on ‹Mac› cannot be read by this version." |
| KS10 | **A part that takes no act**: in the place of the acts on its cards; a part that is off or gone, one line at the list's head | "Nothing can be sent to ‹Mac› from here: it is set read-only."; "Tasks are switched off on ‹Mac›."; "Nothing is kept of ‹Mac›: it has not been heard from for 30 days." |
| KS11 | **A sheet's waiting answer**: on the question's card, in the place of "Queued…", with the sheet's own Take back. A question whose line has a verdict the copy does not show yet is drawn with no Take back and no Edit | "Sent · waiting for ‹Mac›" (F4); handed, "Sent · ‹Mac› has it" (the owner's, 2026-12-07); "Applied on ‹Mac› · updating"; "Updating from ‹Mac›" |
| KS12 | **A sheet's answer not applied, or held**: H4's table, "What a page is told", row for row; a line's `retracted` and `too-late` as the sheet says them today. A note whose question is gone from the sheet shows the answer that was sent. A verdict that names no question, read by a page that did not send it, is a note at the sheet's head | that table's, F4's "Not applied: already answered at ‹Mac›" among them; "A Take back sent from another page came too late." |
| KS13 | **The overview across machines**: KS1's label on a row, KS3's line, KS9's line counting questions, a stub's row by its title | as above; "Too large to show here." |

**KS7's reasons.** A door's verdict keeps the words the card has for it today (`stale`, `unknownTask`, `keyReused`, the `file-missing` sentence, B8's `untilPast`), with "this Mac" given the Mac's name. `closed` reads F4's "Not applied: already answered at ‹Mac›" on the card, beside K15's note at the list's head. The rest are new:

| the press ended | words proposed |
|---|---|
| `read-only` | "Not applied: ‹Mac› is set read-only." |
| `switched-off` | "Not applied: tasks are switched off on ‹Mac›."; with the detail `no-record`, "Not applied: ‹Mac› no longer shares this task." |
| `old-door` | "Not applied: sminos on ‹Mac› needs an update to take this from here." |
| `not-theirs` | "Not applied: you are no longer an owner of ‹Mac›." |
| `not-proven` | "Not applied: ‹Mac› does not list this device. Pair it again at a Mac." |
| `file-missing` | the card's sentence for a file the door does not hold |
| `too-old`, the hub's `expired` | "Not applied: ‹Mac› was not reached within 30 days." |
| the hub's `machine-gone` | "Not applied: ‹Mac› has not been heard from for 30 days." |
| `malformed`, `not-here` | "Not applied: ‹Mac› could not read it." |
| a receipt this build cannot read | "‹Mac› answered, and this version cannot read the answer. The task below is as ‹Mac› has it." |
| the hub's `cancelled` | "Cancelled.", and only where the sent note could not go back into the field by itself |

**The pictures.** Each numbered state at two sizes: wide, a 1440 px window in which the list stands beside the card, as the app draws it; and narrow, 390 px, one pane, as a phone on the hosted page draws it. All in the light theme; in the dark theme too: the list of two machines, a waiting card, a press not applied, and a sheet's waiting answer. The states: (1) the list of two machines with a part behind and a private count; (2) the Mac filter open, and chosen; (3) a waiting Done's row and card, with Cancel, and its counts; (4) the same, handed; (5) an arrival not known; (6) a Done not applied as `stale`, once with the field empty and once with other words in it, and one refused `read-only`; (7) a deferral refused `until-past`, and Later from a copy; (8) a stub's row and card, a blocking one's among them; (9) a read-only part's card, and a part that is gone; (10) a sheet's waiting answer and one handed; (11) a sheet's answer not applied, and one that waits for its session's next start; (12) the overview of two machines, a stub's row among it.

## Plan of Work

### M1 — Z7's types

**What exists at its end.** Master holds every type of "Z7 · A store's host" and exports it through the two `index.ts`, the neutral part's among them (each unit's index re-exports it, and the sheet's `SheetShown`). A fixture host of each kind is written against them. Nothing is drawn differently and no existing interface has a changed line.

**What it touches.** New: `src/shared/store-host/host.ts`; `R/task-board/parts.ts`; `R/task-board/test-support/store-host.ts`; `R/sheet/test-support/store-host.ts`. New: `src/shared/sheet/store-host.ts` (`SheetShown`). Edited by addition alone: `R/task-board/host.ts`, `R/task-board/index.ts`, `R/sheet/host.ts`, `R/sheet/index.ts`. One compiler option: `apps/sheet-page/tsconfig.json`. The scan of the constraints, as a test (`test/support/protocol-guard.test.ts`). *As built:* the two fixture hosts share their presses through `src/shared/store-host/test-support/presses.ts` (`fixturePresses`, and `partCopyOf`, a part's copy from the index's kind); and `eslint.config.js`'s block for the neutral shared parts names `src/shared/store-host/` beside `attached-files` and `sealed-frame`, so the neutral part's "names nothing of the board or the sheet" is held by lint as theirs is.

**Interfaces.** Produces `StoreMachine`, `PressStanding`, `StorePress`, `Pressed`, `PressHost`, `PartCopy`, `StoreBoardHost`, `OneBoardProps`, `TaskRef`, `BoardStub`, `BoardPart`, `BoardPartsProps`, `SheetShown`, `StoreSheetHost`, `SheetPart`. Consumes nothing of this child.

**Decisions.**

- **Types and their fixtures, and nothing that runs.** `COPY_BEHIND_MS`, `copyBehind` and every function of Z7 land with the milestone named beside them. `TaskBoardProps`, `SessionSheetProps` and `SheetOverviewProps` are not edited here; `BoardPartsProps` and `SheetPart` stand declared and unread until M2.
- **The local page's typecheck takes the protocol package's imports.** `src/shared/store-host/host.ts` imports a type from `org-protocol`, and the board's `index.ts` reaches it, so `apps/sheet-page`'s typecheck now reads that package, whose own imports end in `.ts`. Its `tsconfig.json` gains `allowImportingTsExtensions`, as `apps/desk-web`'s and `apps/fleet-web`'s have for the same reason. It changes nothing that is built: the option is the typecheck's, and the import is type-only. Without it the static gate is red with `TS5097` on the package's files, and the red names no host.
- **The fixture hosts are the proof that the types can be met.** Each is written from the shapes Fleet Web's store layer gives (`StoreRead`, `StorePressSummary`, `PressFate`, a key and a retry), holds presses in an array a test can move through every standing, and sends nothing. M2's pictures and M3's and M4's suites mount them, so they are written once, here.
- **What the fixtures give, as built.** `fixturePresses` maps the store layer's three outcomes of a press (`pressAct`'s key; `PressUnknown`'s key and retry; `StoreRefused`'s words) to `Pressed`, and holds each press that left; `again` runs the kept retry (waiting when answered, unknown still when not), `cancel` ends a `waiting` press `cancelled` and leaves any other, `summary(StorePressSummary, lines?)` keeps an open press another page made, with or without its lines (#1087), `fate(PressFate)` sets a held press's standing, and `view(StorePressView, lines?)` keeps one first seen by its key, an answered one among them; a press the copy shows arrived is never moved back by a late retry, and default keys are unique across fixtures, so one page's press never takes another's key. `presses` is a new array at each change, so a mount sees it move. The board's host gives no `file`, `stage` or `frame` yet and `takesFiles` false (S14); the sheet's takes `body` from `fixtureHost`, stamps `by` as a store's host does (`desk` by default, or `maws`), holds no session, and offers no paste until M4 gives `saveImage` the store's upload name (`pressUploadName`). A milestone that needs more adds it to these files.
- **The scan reads syntax, not text.** It parses each source a component runs (the five paths of "Constraints", test files left out) and fails on any import, re-export or `import()` of `org-protocol`, or of a module a host runs (`src/shared/task-board/copied.ts`, `src/shared/sheet/store.ts`, `src/shared/task-store/records.ts`, by `@shared` or a relative path), that is not `import type` / `export type`, an `import { type X }` among them, since that form keeps a bare import where a bundler preserves imports. A path not there yet (M2's `presses.ts`) is scanned once it is.
- **`BoardPart.card`'s type is written through `OneBoardProps`,** an alias here and the interface from M2, so the reference holds across the union and takes whatever B8 makes of that member's answer.
- **How this meets B8** is "How it lands": no line of `TaskBoardHost` or `SheetHost` is edited.

**What it does not touch.** `TaskBoard.tsx`, `TaskList.tsx`, `TaskCard.tsx`, `memory.ts`, `copy.ts`, `words.ts`, anything under `src/shared/task-board/`, `src/shared/sheet/store.ts`, any component of the sheet, any other file under `apps/`.

**What it proves.** The static gate is green: every existing implementer of `TaskBoardHost` and `SheetHost` compiles unedited, `apps/sheet-page`'s typecheck among it, and each fixture host satisfies its interface. Beyond that, one type test: a value of `PressStanding` narrows by `state` to `unknown`, `waiting`, `handed` and `answered`, and within `answered` to the hub's end, a machine's refusal and a door's receipt.

### M2 — The drawn states: pictures from fixtures

A spike: its deliverable is the owner's and ux-wave's word on the look, not shipped behaviour.

**The question it answers.** Do the states of "The look" read right at both sizes and in both themes, and do their words stand?

**What exists at its end.** The components draw every state of "The look" from props, and a harness page mounts them over fixtures with M1's fixture hosts. The pictures of "The pictures" are in the run's `h7-pictures/`, and outside the repository as a set with an index and one page that sets them out by state, each with the one thing to judge, as B7's M8 handed its pictures over. No press is sent: an act pressed on a store's part does nothing yet.

**What it touches.** `R/task-board/TaskBoard.tsx`, `TaskList.tsx`, `TaskCard.tsx`, `copy.ts`, `memory.ts` (its keys and its lines' task ids, S3; what it keeps of a press, S4, which the harness seeds); `R/sheet/SessionSheet.tsx`, `QuestionCard.tsx`, `ReferenceView.tsx`, `SheetMarkdown.tsx`, `SheetOverview.tsx`, `SheetStubView.tsx` (new), `copy.ts`; `R/task-board/TaskMarkdown.tsx` and the transcript's `Markdown` with `MermaidFence` (S19); `src/shared/task-board/presses.ts` (new: `taskKey`, `refOfKey`, `awaited`), `counts.ts` (its second argument); `src/shared/store-host/host.ts` (`COPY_BEHIND_MS`, `copyBehind`); `src/shared/sheet/store-host.ts` (`sheetTakes`, `QUESTION_DOOR_SET`) and `src/shared/sheet/store.ts` (which exports that constant on); new, under `apps/sheet-page/e2e/`: the harness page (`store-drawn/`) and its spec (`store-drawn.spec.ts`).

**Interfaces.** Consumes M1's. Produces `OneBoardProps` as the interface and `TaskBoardProps` as the union, the optional members of `SessionSheetProps` and `SheetOverviewProps`, `SheetStubView`, `taskKey`, `refOfKey`, `awaited` with `boardCounts`' second argument, `copyBehind`, `sheetTakes`.

**Decisions.**

- **The pictures are of the real components over fixtures, not of a mock.** A mock would be drawn twice and judged once. The harness is a page of its own under `apps/sheet-page/e2e/store-drawn/` (an HTML file and its entry, which imports the page's `src/styles/app.css` with its `@source` lines). The spec builds it itself with Vite's `build`, under `apps/sheet-page/vite.config.ts` (its aliases, Tailwind, the React plugin) with the harness's HTML as the one input, and serves the output from a scratch directory; `apps/desk-web/e2e/store-press.spec.ts` is the precedent for a spec that builds its own page. *Two pitfalls in that configuration:* its `outDir` is `out/sheet-page` with `emptyOutDir`, which the rig's daemon serves and the Mac app's archive holds, so the harness's build names an output directory of its own; and its `gateDynamicImports` plugin rewrites every dynamic import to the page's chunk gate (`src/chunk-gate.ts`), which the harness does not install, so the harness's build leaves that one plugin out. The configuration does not export it, so the spec filters the loaded configuration's `plugins` by the plugin's name (`sheet-page:gate-dynamic-imports`).
- **Why a harness and neither surface.** No surface mounts a store's host until Fleet Web's M7 and H8, which wait on this child. The wide size stands for the app and the narrow for the hosted page on a phone; the theme is set on the root as `board-drawn.spec.ts`'s B7 pictures set it.
- **What a picture shows is asserted before it is taken,** as B6's and B7's are, so none is of a board that did not draw it. Each is written under the suite's output directory, in `h7-pictures/`, named `<wide|narrow>-<light|dark>-<n>-<subject>.png`; the gate keeps them with the run's reports under `--evidence`; none is committed.
- **The fixtures are the pins'.** The board's parts are built from `test/fixtures/task-board/set` through `R/task-board/test-support/pin.ts`, the sheet's from `test/fixtures/sheet/set` through `R/sheet/test-support/pin.ts`, each given a machine. Machines are "studio" and "loft"; no fixture names a real one.
- **Drawn from props alone, with the two rules a picture cannot be right without.** A waiting, handed or unknown press is read from the part's `presses`; a press not applied is drawn from a memory the harness seeds, as `R/task-board/test-support/kept-memory.ts` seeds one today. KS4's counts and KS3's line are rules, not drawings, so `awaited` with the counts' second argument and `copyBehind` are built here, with their unit tests; so is `sheetTakes`, which KS10's kin on a sheet reads. That is the split M3 and M4 keep (S4, S5): they add the sending and the folding and redraw nothing.
- **The diagrams' switch (S19) lands here,** with the drawing it rides: the two host types' optional `markdown`, the transcript `Markdown`'s prop and `MermaidFence`'s reading of it, and the components' hand-over to each Markdown they draw. The sheet's holder owns `SheetMarkdown` and reads that part of the diff. The fixture hosts take `markdown` as an option.
- **The drawing components stop asking for a door.** `QuestionCard.tsx`, `ReferenceView.tsx` and `SheetMarkdown.tsx` take a `SheetHost` today and read only what both hosts have; their prop types narrow to that, so a store's host is handed to them as it is and no host has to invent a `send`. The board's legacy test helper types its props as `Partial<TaskBoardProps>` and reads a member only one board has; its annotation follows the rename to `OneBoardProps` (clause 12).
- **Promote or redraw.** The pictures go to the composite's writer, who asks ux-wave and then the owner. What either asks changed is changed here and the pictures taken again, until the owner says they stand; "The look" is rewritten to what stood. Then M3 and M4 give the drawing its behaviour and its tests. A state the owner strikes is removed from the components and from the acceptance's clause that names it, and the composite's writer is told ("For the composite's writer").

**What it does not touch.** How a press is sent, folded or cancelled. The page's and the app's own mounts. `apps/fleet-web/`.

**What it proves.** Clause 13, once Progress records the two answers. In unit tests: `awaited` and `boardCounts` for each case of S6, a receipt that arrives before its record, a record before its receipt, and a reopen copied before a late receipt among them; a one-board mount's lines and a part's lines each name the task's own id, with a door's part's queued file sent through that part's host while the other machine's task of the same id is chosen; `copyBehind` at the bound, and a part whose `listed` is an hour old and whose `heard` is a minute old draws no line (S9's known case); `sheetTakes` for a set of 3, of 4 and of none, and for off, read-only and gone; `taskKey` against `addressOf`; clause 15 on both units, the module's request among it, and on a task's sealed block. The gate's existing suites are green with no edit to what they assert, which is clause 12 as far as M2 reaches.

### M3 — The board sends and reads a press

**What exists at its end.** On a board of parts, an act on a store's part is pressed through its host; the card follows the press from the part's `presses`; an answer is folded once and never into what the owner typed since; Cancel and Send again reach the host. Clauses 1 to 10 and 14 hold.

**What it touches.** `R/task-board/TaskBoard.tsx`, `TaskCard.tsx`, `TaskList.tsx`, `memory.ts`, `copy.ts`; `src/shared/task-board/presses.ts` (`resultOfFate`), `copied.ts` (new: `boardOfCopy`); new suites beside each, `R/task-board/TaskBoard.store.test.tsx` among them.

**Interfaces.** Consumes M1's and M2's. Produces `boardOfCopy` and `resultOfFate`.

**Decisions.**

- **One press, one line, and the line is the door's.** The board builds the line exactly as it does for a door (`press` in `memory.ts`, B8's defer and undefer among it) and hands it to `host.press`. Nothing of the line is changed for the store.
- **While `host.press` has not settled,** the task's pending act is `sending` and the card holds the field, as for a door today. A `seen` is not such an act (S11).
- **What `Pressed` leaves.** `recorded` and `unknown`: the pending act ends, and what the line carried leaves the field, the note and the files chosen (a deferral the note alone, as B8's L23; a Move to Open nothing). The press is among the part's `presses` from that moment (Z7), with its line, and the card draws KS5 or KS6 from there. `no`: the pending act ends, the field is as it was, and the message is the task's trouble, as a door's refused call is today.
- **What the card draws of a press** is decided by what the part gives, never by who made it (S4). With its lines: open, KS5; of unknown arrival, KS6; answered, the fold below. With none: open, nothing; answered by a receipt that reads not applied for an act that is not `seen`, the fold below, read by `resultOfFate` with no line; anything else, nothing (S7).
- **Folding an answered press,** once, by its key, whichever card is mounted; the memory marks it folded. A receipt is read by `resultOfFate`. *Applied:* the card says what the door told, as after a door's `applied`; nothing else changes. *Not applied* (any other verdict, a receipt `resultOfFate` cannot read, a refusal, an end): the press is a note on the card (KS7) with its reason and, where its line is held, the note that was sent, until the owner closes it, which the memory marks. In the step of the fold the sent note goes back into the field where the field is empty **and no act of the task holds it**: none `sending`, none queued for its files, none held. Otherwise it stays on the card's note, whose Put it back replaces the field's words and is off while an act holds the field. Its files are not given back. A `closed` and a reopen's `open` add K15's note, as today. No fold reads or writes the field but by that one conditional put-back, so an answer that arrives while another act is being sent changes nothing of what that act carries.
- **Several presses on one task.** Today a task has one pending act, for the seconds a door takes. A press can wait for days, so a second act on the same task is a second press under its own key, drawn and folded apart. Nothing here assumes an order: a machine goes on past a press that must wait, so two presses may be answered in either order.
- **`again` and `cancel` are pressed, and the card waits for `presses`.** Neither changes the memory by itself.
- **What is offered** is S14's, read from the part's host as a door's flags are read today (when a card is drawn and at a press), and KS10's from `PartCopy`.
- **A copy's read says what its set prints.** `boardOfCopy`'s two reads carry `defers: true` where `setTakesDefer(status.set)` and `dismisses: true` where `setTakesDismiss(status.set)`, as the reader of that set prints them (B8's `BoardReadSchema`); without `defers` the Later tab never draws (`showsLater`) and a deferred task stands under Open. What a card offers stays S14's.
- **`boardOfCopy` fails no board for one record.** A body that is neither a task this build reads nor a stub is counted in `unread`, which the part's line says; the rest of the part is drawn.
- **Pitfalls seen in the code.** `answered` and `hold` find a task by scanning the memory for a pending key, and `answered` clears the task's note and files on `applied`: both are right for a door and stay for one (the constraints), and neither is called for a store's press. `pressQueued` takes one argument as the memory's key and as the line's task, and the drain of queued and held acts walks every key with the one host the board was given: S3's rule is what makes both right on a board of parts, a door's part among them. `TaskCard` holds the field for a pending and for a queued act alike, which is the "held" the put-back reads. `TaskBoard`'s `transact` decides on the memory as it stands at commit, and a fold goes through it for the same reason a door's answer does. `opened` takes a read's `seq`; on a store's part that is the card's `seq`, which S11 makes the task's `agentSeq`.

**What it does not touch.** The sheet. `apps/`. `src/renderer/src/task-board-app/` and `apps/sheet-page/src/board/`, which mount one board as before. `TaskLink.tsx`, `body-ink.ts`, `words.ts`'s `sentLine` (B9's and B10's).

**What it proves.** Clauses 1 to 10 and 14. Beyond them: a press answered while its card is not mounted is folded when the board next renders, once; two presses on one task answered in each order, with a note typed between the two answers, leave that note as typed and each a KS7 note of its own; a comment refused while a Done with no words is being sent puts nothing into the field and leaves its note on the card; a `seen` whose press is refused, or of unknown arrival, draws nothing and blocks no act; a receipt whose key is the line's and whose verdict this build does not know ends the press in KS7's words for it; a part whose host is a door's, beside a part whose host is a store's, sends each act the right way, and the door's part behaves as `TaskBoard.test.tsx` already holds it to; `boardOfCopy` over H3's own record fixtures (`taskRecord`, `taskStub`, a stub with a notice among them) gives the tasks the reader printed.

### M4 — The sheet sends and reads a press

**What exists at its end.** On a sheet given a store's host, a Send is one press of what was drawn; each sent question's card follows it; Take back cancels or retracts; every line is settled by its own verdict; the overview lists several machines. Clause 11 holds.

**What it touches.** `R/sheet/SessionSheet.tsx`, `QuestionCard.tsx`, `OutcomeCard.tsx`, `SheetOverview.tsx`, `memory.ts`, `copy.ts`; `src/shared/sheet/store.ts` (`sheetOfRecord`, `sentOfVerdicts`, `pressLinesOf`, `summaryOf`, `sheetsAt`, `bodyOfBytes`); their suites, `R/sheet/store-host.test.tsx` among them.

**Interfaces.** Consumes M1's and M2's, and H4's `QuestionBody`, `QuestionPressLine`, `QuestionReceipt`, `pressUploadName`, `pressUploadHash`, `pressBy`. Produces the six functions.

**Decisions.**

- **A Send is one press of up to fifty lines** (the composite's section 10), built as `sendOf` builds them today and handed to `host.press` with the `shown` the sheet was given for the model it drew (S16), read at the press and never from a later render. The components never see a `QuestionPressLine`.
- **The one Send slot is held for the call and no longer.** `startSend` holds it as today. `recorded` and `unknown` release it as a door's answer that queued every line does (`settle` with a put whose every entry is `queued`), so another question can be answered and a Take back pressed while the first Send waits; the acts stay as `startSend` made them. `no` releases it as a refused put does (`settle` with `refused` and the message), drafts kept.
- **Three keys, three jobs.** The attempt names the call and is done when the slot is released. The press's key names the Send at the hub: `again` and `cancel` take it. Each line's key names one answer: the card finds its question's press through it, its verdict comes back under it, and a retract targets it.
- **A card's state before the copy says anything** is read from `presses`: a question whose act's key is a line of a press that is `waiting` or `handed` draws KS11, of one that is `unknown` KS6.
- **Each line is settled by its own verdict, which only the press carries.** The copy lists a line while it is queued and then drops it (`viewItems`), so a `stale`, a `closed`, a `retracted` or a `too-late` is never in it, and an `applied` only as the outcome it made. `sheetOfRecord` puts every verdict the presses hold into the model's `sent` (`sentOfVerdicts`) and strikes the key wherever a lagging body still carries it (Z7), and `reconcile` then reads the entry as it reads a door's: `stale` puts the draft back and marks the question, `closed` and `too-late` leave their notes, `retracted` is forgotten. Verdicts of one Send can arrive on separate reads, days apart; each settles its own line.
- **An applied line retires its act at the verdict.** `reconcile` keeps an `accepted` act until the record says `delivered`, which a copy never says. On the store's path the act and the draft it sent go when the verdict `applied` is read, and what follows (accepted, delivered, not delivered) is drawn from the copy's own outcomes alone, as the composite says. Nothing is read from an outcome's absence.
- **Between a verdict and the copy that shows it,** the card is drawn from `settling`: a question whose line was applied reads KS11's "Applied on ‹Mac› · updating" and offers nothing; a hidden row whose dismissal has any verdict reads "Updating from ‹Mac›" and offers no Take back, since the body does not hold the question to draw it open again. A body that no longer carries the queue ends it.
- **A press that ends with no line appended** (a receipt `none` or `fell-back`, a refusal, the hub's `expired`, `machine-gone` or `cancelled`): each of its lines' acts ends and its draft is kept, as `settle`'s released branch does for a refused put, found by the lines' keys since the attempt is long done; KS12's words, and none for `cancelled`. Where the line's question is still on the sheet the draft goes back to it. Where it is gone (`none`, `fell-back`, a question withdrawn meanwhile), `reconcile` would drop a draft put back, so the act keeps it and its note shows the answer that was sent, until the owner closes the note.
- **Take back.** Of an answer in a `waiting` press: `host.cancel`, which takes back every line of that Send; where the Send held more than one answer the card says so first. Of one in a `handed` press, or queued in the copy: the retract line the sheet sends today, targeting the answer's own line key, as a Send of its own. The sheet finds a retract's question today among the queues the copy shows; for an answer handed and not yet copied it is taken from the press's own line, so the retract's act stands on the right card.
- **What is offered** is `sheetTakes` of the part's copy (S14), read by Send, Dismiss, Take back and the paste alike, with KS10's words in the footer's place.
- **A press drawn by a page that did not send it** (S4, S7). With lines from its host: as any press, its question found by its line. With none: open, nothing. Answered, each verdict is drawn from itself, since `reconcile` settles only the acts a memory holds: the store's path makes an act for the verdict (its key, its kind, no draft), so the sheet's head draws the note it draws for that state today, closed with `closeNote` and kept closed by its key for the page's life. An answer's and a dismissal's verdict names its question (`id`); a retract's (`retracted`, `too-late`) names a line (`target`), and an unseen one another key (`by`): where that line is among a press's lines the note names its question, and where not it is KS12's note of the sheet's, naming none. An `applied` and a `retracted` draw nothing.
- **A sheet too large to send** is `sheetOfRecord`'s `too-large`: a row of its part's `stubs`, an address `sheetsAt` finds by its envelope's session and keeper, and `SheetStubView` in the sheet's place.
- **A read-back line's `by` is provisional.** *Ruled (event-manager, 2026-12-06):* a press read back through `storePressLinesPath` carries no device class, so a host turns its `PressLine` into a `SheetLine` with its own `pressBy` (Fleet Web's `pressBy('web-cards')`, marked provisional). That stands only while `by` is drawn and never decided on, as it is on master: nothing of M4 decides by a read-back line's `by`. Should M4 find it needs the line's true class, it stops and says so to the composite's writer.
- **Pitfall seen in the code.** `SheetHost.by` is read when a line is built. On a store's host it is what the machine will stamp, so a queued line drawn before the copy shows it reads as the copy will.

**What it does not touch.** The board. `src/renderer/src/tools/sheet/` and `apps/sheet-page/`'s sheet, which mount a door's host as before. The sheet's record, door or view.

**What it proves.** Clause 11. Beyond it: a body that changes between the drawing and the press signs the bounds that were drawn, a dismissal's among them; `pressLinesOf` over the pin's lines gives lines `questionPressError` takes, and null for a question `shown` does not hold; a Send of two whose receipt and two verdicts arrive on three reads settles each line once, with no terminal entry in the body; a verdict read against a body that still carries its queue, as `question.queued` and as a hidden row, takes Take back and Edit off the card; an applied line's act is gone at its verdict and stays gone through the outcome's arrival, its leaving and the fate's own end; a Take back that came too late reads so, to the page that sent it and to one that did not; a whole-Send cancel keeps both drafts; a press answered `fell-back` after its question left the sheet keeps the answer on its note; a handed retract names the answer's line and not the press, and stands on its question's card before the copy lists the answer; `sheetOfRecord` over a body made by `questionBody` gives the model `viewItems` was made from, as far as a view carries it, and over a real stub gives its session, keeper and title; `sheetsAt` for an id that is a storage session, a keeper and a former keeper at once names all three roles; `bodyOfBytes` reads a text reference from bytes answered as `application/octet-stream`, and answers `gone` for an image of a type no viewer takes.

### M5 — The acceptance, and the pictures of what was built

**What exists at its end.** Every clause of the acceptance is seen as written. The pictures are taken again from the built components, and the limits are in the tracker.

**What it touches.** `apps/sheet-page/e2e/store-drawn.spec.ts` (the harness's hosts now answer, so a picture is of a press that was pressed); `docs/tech-debt-tracker.md`; this document's Progress, Limits and Outcomes.

**Decisions.** The acceptance is run as its clauses say, by the landing's gates of "Concrete Steps" on the branch's head, green, with the suites the clauses name in the `unit` log and `h7-pictures/` among the reports. Clause 12 is read from the diff as well: no file under `apps/sheet-page/src/`, `src/renderer/src/task-board-app/` or `src/renderer/src/tools/sheet/` changed what a test asserts. The pictures are handed to the composite's writer with a line for each state that differs from what the owner saw at M2; a difference the owner did not ask for is a fault and is fixed.

**What it does not touch.** Anything a milestone before it built, but for a fault the run or the pictures find, fixed where it lives.

**What it proves.** Clauses 1 to 15, on the landing's gates.

## Concrete Steps

One file at a time on the authoring Mac, from the worktree's root:

    nice -n 19 pnpm vitest run src/renderer/src/task-board/TaskBoard.store.test.tsx
    nice -n 19 pnpm vitest run src/shared/task-board/presses.test.ts
    nice -n 19 pnpm exec eslint src/shared/store-host/host.ts

M1's gate, and each later milestone's:

    scripts/ci-gate.sh . --gates static,unit,probes

It prints each job's conclusion and ends with the line `ci-gate: run <id> success`, exit 0; any other last word is a red run. On M1, a red `static` with `TS5097` in `apps/org-protocol/` is the compiler option M1 names, missing; one that names an implementer of `TaskBoardHost` or `SheetHost` means an existing interface was edited, and M1 edits none.

M2's pictures, and M5's:

    scripts/ci-gate.sh . --gates static,unit,probes,e2e:sheet-page --evidence

The `e2e:sheet-page` job's reports hold `h7-pictures/`, one file for each state, size and theme of "The pictures". On a Mac, one spec by hand (the spec builds its own harness, so nothing is built first):

    nice -n 19 pnpm --filter sheet-page exec playwright test e2e/store-drawn.spec.ts

H7b's landing gates, two runs on the same head. The hosted one:

    scripts/ci-gate.sh . --gates static,unit,probes,e2e:sheet-page,e2e:desk-web --evidence

and the app's group, which no Linux lane takes, on a macOS lane, as B7's landing ran it:

    scripts/ci-gate.sh . --gates e2e:lane-a --runner macos

These are the landing's gates, not `--gates all`. A Mac job on the mini is asked of the composite's writer first, as B8's plan has it.

## Limits

Each is in `docs/tech-debt-tracker.md` since M5 (2026-12-07), with its reason and what would close it. *State at M5:* none has moved; #1087 is built on master (#1090) and the first closes once it has reached every deployment; #1088 is not built; H3 names no `dismiss` yet.

- An open press made in another page's life, or on another device, is not drawn on its card and takes nothing out of the counts; on a sheet, its question shows no waiting line and no Take back (S7), on a hub of before MAWS #1087. Closed by that hub change reaching every deployment.
- A press ended by a machine's refusal or by the hub, read by a page that did not make it, is not drawn: nothing of it names its act (S7). Closed only by a press's row keeping what it was.
- A Mac that is awake and has had nothing to send for ten minutes is drawn as behind (S9). Closed by MAWS #1088.
- A kind that stopped syncing on a Mac that still calls for another kind shows no age: its copy is stale and says nothing, and nothing wrong is done with it, since the door judges every press. Fleet View's two kinds are alike. Closed by a machine's list saying that a kind could not be read.
- A blocking stub whose deferral stands is counted as blocking (S13).
- A note made from an answer alone, on a card or at a sheet's head, comes back at each reload for as long as the hub keeps the answer, which for a door's receipt is up to 37 days from the press's signing: nothing records that the owner closed it.
- Attaching, and Dismiss, are not offered on a store's part until H3 takes each (S14).
- A sheet's line read back from a press another page or device made carries its host's `by`, not the one the machine stamped for it, since a read-back press names no device class (M4's ruling). Harmless while `by` is drawn alone; closed by a press's read naming its device's class.
- A press whose arrival stays unknown past the hub's minute, and that the hub never took, reads unknown until the page is reloaded; the owner is offered only the same press again (the composite's section 4).

## Open items

Two questions, both the owner's, both answered at M2's pictures. Neither stops M1 or M2.

1. **The words** of "The look" (the owner, with ux-wave). *Recommended:* as proposed there.
2. **What a card offers while a done or a decline waits** (the owner). *Recommended:* KS5: Cancel and Comment, and no second Done, Decline, Defer or Dismiss.

## Outcomes & Retrospective

*Written at H7b's pull request (2026-12-07). Landing is the landing session's.*

**What was built.** Z7's types (H7a, MAWS #1091) and then H7b: the task board and the question sheet, drawn by one set of components, take a store's host beside a door's. On a store's host a card's act is one signed press. Its life (waiting, handed, of unknown arrival, answered) is drawn in the owner's words, and each answer is read from its receipt and its verdicts, by the page that made the press and by one that did not. The counts leave a waiting or applied act out until the copy shows it. A board of several machines' parts names its Mac where there are two, with each part's copy age, gone and stub states. The sheet sends what was drawn, settles each line by its own verdict, takes back by cancel or retract, and lists the sheets of several machines. All fifteen clauses hold on the landing's gates, and the pictures the owner approved at M2 are reproduced from the built components. Fleet Web's M7b already builds on the branch (at `fd8383643`) with its mount's `markdown.diagrams` false.

**What moved from the document, and why.**
- *The handed words.* They were the owner's ruling of 2026-12-07 at M2's pictures: clause 4 now reads "Sent · ‹Mac› has it" with no Take back on the board. The sheet keeps its Take back, as a retract.
- *A third memory mark, `shown`.* M3's review found that an applied press could not be settled by comparing a Mac's clock with the hub's, so the press is settled once, from the copy alone.
- *A per-verdict fold on the sheet (M4).*
- *`TaskBody` in a module of its own.* Fleet Web's browser typecheck found the type-only import of a Node module. The Constraints now say a browser-reached module does not import `records.ts` even for a type.
- *Two contracts for a mount, recorded for Fleet Web's writer.* A mount hands new `parts` and `presses` arrays on change, since the compiled components read them by identity. And `sheetHref` is how a fell-back press links its successor.

**What remains.** The nine Limits, each in the tracker with what would close it. Item 14 of "For the composite's writer" (Dismiss and the counts) is with the composite's writer. Fleet Web's M7 passes `inView` and `sheetHref`.

**Retrospective.** Splitting into milestones paid off at M2: the owner judged the look from pictures drawn from fixtures before any press was wired, and their one change, the handed words, cost a sentence of copy. Each review round caught a real fault, the one-way settlement of an applied press most of all. The two late insertions both came from consumers of the branch: B9b's merge and the leak Fleet Web's typecheck found. Both were cheap because the merges were small and the fix sat in its own module. One lesson: the landing gates' list should be read from the spec's Constraints, `E2E-Coverage` groups included, and not from a brief's summary of them. That omission cost one gate round.

## For the composite's writer

Sentences of the composite at the parent pin that this child's decisions make false or incomplete, each with the replacement proposed. None is edited from here. An advisory sentence is overturned by this document from now on; a binding one stands until its writer rules.

1. **H7's edges, "waits for B7 landed whole, since both change the card and its host".** B7 has landed. *Proposed:* "its types (Z7) land at once, on master as it is; every change to the card, the list and the toolbar waits for the Task Board's B8 landed whole, which is changing the same files. B9 and B10 need not be waited for."
2. **H7's status, and the Tracking Map's row, "not-dispatched; waits for B7".** *Proposed:* "its execution document is `docs/doperpowers/plans/2026-12-06-hosted-store-h7-components.md`; it lands in two parts, the types first."
3. **Z7, "What the components ask of a host that draws from a copy (H7)".** *Proposed:* add "Written in H7's execution document, under Interfaces: a store's host is the board's host without its door and the sheet's without its put, each with `press`, `again` and `cancel` (`StoreBoardHost`, `StoreSheetHost`); a machine's board is a part (`BoardPart`) with its presses and what its copy says of itself; the neutral types are `src/shared/store-host/host.ts`."
4. **Section 9, "A task with a done or a decline waiting is no longer counted as needing the owner, on the page and in the app" (binding by section 4's frame).** Its first half, ruled and built as MAWS #1087, is in the composite since (section 4 and Z4). "A press that is refused puts it back, with the reason on the card": *proposed:* add "A page that did not make the press shows the reason where the door answered, since a receipt names its act; a press its Mac refused before the door, or the hub ended, names none and is shown only by the page that made it. An applied act stays out of the count until the copy shows it."
5. **Section 16, "A copy is as old as its last sync. The page shows that time", and H7's purpose, "once that age is a few minutes".** *Ruled (event-manager, with Fleet View's writer, 2026-12-05):* "once its machine has made no store call for ten minutes, by one rule the list and Fleet Web's shell share, in words that say the copy's time and never that the Mac sleeps. A Mac that is awake and has nothing to send is drawn so too, until the index says whether a machine's link is up (MAWS #1088); a kind that stopped syncing on a Mac that still calls shows no age, an accepted limit."
6. **Section 6, "The page says '2 more on ‹Mac›, from private sessions'", and section 7, "and the page says so".** Neither names who draws it. *Ruled (event-manager, 2026-12-05):* "drawn by the components (H7), from what a part's copy says of itself."
7. **Section 3, "No act is offered on a stub".** *Proposed:* add "A task's stub keeps its envelope's notice, so it is counted as blocking exactly where it carries one, a deferral standing or not."
8. **Section 9, "the hosted page has the Later tab and Defer once the components draw them from a copy (H7)".** *Proposed:* add "Dismiss (the Task Board's R50) is offered from a copy only once H3's `TASK_PRESS_ACTS` names it, and attaching once H3's M7 says from which version a press brings files."
9. **Section 4, the table's "waiting … cancel it".** *Proposed:* add "A cancel of a sheet's Send takes back every answer of that Send, and the card says so first where it held more than one."
10. **Section 4, "The bound: what the owner was shown".** Nothing says where a page takes a question's digest from. *Proposed:* add "A page signs the digest of the body it drew, which the components hand back with the press; it never reads one from its copy at the moment of signing."
11. **Z8, "`/machines/<ref>/s/<storage session>`", with Fleet View's V2, under which the id may also be a keeper.** One id can have both roles. *Ruled (Fleet View's writer, as V2's owner, with the sheet's holder, 2026-12-05; Fleet View's composite folds it into V2):* add "An address opens the record stored under its id, else the one the id keeps, else one it formerly kept, with the sheet's 'Other sheets of this conversation' for the rest. Every address the system writes names a storage session; a surface that starts from a session resolves the record first and writes its storage id."
12. **Verification, "The owner's: the drawn states before H7 builds".** *Proposed:* "before H7 builds on them: its types land first, and its second milestone is the pictures."
13. **The Ordering & Dependency Map, "H7 (after B7 landed whole)".** *Proposed:* "H7: its types at once; the rest after the Task Board's B8."

14. **Section 9's counts and a dismissal.** S6 takes a task out for a `done` or `decline` that waits or was applied, and B8's Dismiss is a third way to close one, whose applied verdict carries `state: 'done'` and no `outcome`. It is moot while `TASK_PRESS_ACTS` names no `dismiss` (S14). *Proposed:* before H3 names it, rule whether a waiting dismissal takes the task out of the counts, and what stands for the outcome a copy is held to while an applied one is not shown yet (a closed task with `closed.dismissed`).

**For the Task Board's composite** (the same writer). X8's sentence on H7 stands; add that `TaskBoardProps` takes one board or several parts, and that a store's host is `StoreBoardHost`. **For the question sheet's composite.** X5 gains `StoreSheetHost`, `SheetShown` and the sheet's readings of a record (`sheetOfRecord`, `sentOfVerdicts`, `pressLinesOf`, `summaryOf`, `sheetsAt`, `bodyOfBytes`) in `src/shared/sheet/store.ts`, with `sheetTakes` in `src/shared/sheet/store-host.ts`; §4.3's added state is read from a press's standing and not from the record.
