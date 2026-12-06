# The hosted store, H7 — the components take a store's host: execution (2026-12-06)

> **Composite:** `docs/doperpowers/specs/2026-12-03-hosted-store-design.md`, child **H7** (The components take a store's host). **Parent pin:** MAWS `origin/master` at `d7e7903cb`, where that file's SHA-256 begins `bc6118e32380410f`. The child's section there ("### H7: …") is its purpose, acceptance and edges. Its design is sections 4, 9 and 10, with the contracts Z2 and Z3, which it draws, and **Z7, which it owns and which this document writes** ("Interfaces and Dependencies"). This document restates none of the composite. Ticket: MAWS #996. It does not close with this document.
>
> **The components' own designs.** The board's: the Task Board's composite, doperpowers `docs/doperpowers/specs/2026-11-27-task-board-design.md` (read at doperpowers `origin/main` `3cc2887b5`, where its SHA-256 begins `71b6cb25b494e746`), contract X8, rulings R29 and R42, and D8. The sheet's: `docs/doperpowers/specs/2026-11-23-question-sheet-design.md`, contract X5 (what a surface gives the sheet's components). H7 changes X8 in place, and the sheet's host likewise.
>
> **Built on, all on master.** The store's contracts (H0, `apps/org-protocol/src/store*.ts`). B7 whole: `src/shared/attached-files/`, `src/renderer/src/attached-files/`, `src/shared/sealed-frame/`, `src/renderer/src/sealed-frame/`. H3's record and press (`src/shared/task-store/`; `docs/doperpowers/plans/2026-12-06-hosted-store-h3-tasks.md`). H4's record, press and receipt (`src/shared/sheet/store.ts`; `docs/doperpowers/plans/2026-12-06-hosted-store-h4-questions.md`). Fleet Web's first landing (`apps/fleet-web/`; `docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md`), whose M7 mounts what this child leaves.
>
> **In flight, and sequenced around** ("How it lands"). The Task Board's B8 on MAWS branch `task-board-b8` (read at `f2c13d69e`; doperpowers `docs/doperpowers/plans/2026-12-04-task-board-b8-defer.md`), which changes the same card, list, toolbar, memory, counts and model. B9 and B10 after it (doperpowers `docs/doperpowers/plans/2026-12-06-task-board-b9-linked-files.md` and `2026-12-06-task-board-b10-delivered.md`).
>
> **Written against:** MAWS master at `d7e7903cb`. Every name below that the code holds was read there and is spelled as the code spells it; a name this child adds says so.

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
- [ ] The document's two reviews ("Verification").
- [ ] M1 — Z7's types. Waits on nothing.
- [ ] Landing H7a (M1).
- [ ] B8's last MAWS landing on master (external; "How it lands").
- [ ] M2 — the drawn states: pictures from fixtures.
- [ ] ux-wave's advice on the pictures, then the owner's look (external; the composite's H7 edge).
- [ ] M3 — the board sends and reads a press.
- [ ] M4 — the sheet sends and reads a press.
- [ ] M5 — the acceptance, and the pictures of what was built.
- [ ] The branch review (doperpowers:review-code, medium), then landing H7b (M2 to M5).

## Acceptance

The composite's H7 acceptance, cut into clauses, with what its inherited sections add. Each is seen in a suite beside the components, with a host made for the test, unless its last words say otherwise. "studio" and "loft" are two fixture machines.

1. **Equal ids stay apart.** With `t7` on studio and on loft: two rows; choosing one opens its card and no other's; a note typed on one is not on the other; a press on one goes to its own part's host; what one's host answers is drawn on it alone.
2. **One list, a filter, labels.** Both machines' tasks stand in one list under the class headings. With two parts each row names its Mac and the toolbar holds a Mac filter, which narrows every tab and is counted by the line that says what a view hides. With one part there is no label and no filter.
3. **A part's age.** A part whose copy is an hour old says so in one line at the list's head and on a card of that part, and on no row. A part heard from a minute ago says nothing.
4. **A waiting press.** A Done with a note pressed on a store's host: the card reads F4's words with the Mac's name and offers a cancel; once handed, the same words and no cancel. Its row is drawn as waiting, and `boardCounts` leaves the task out of `open` and `blocking`. A comment that waits takes nothing out of the counts.
5. **A press answered.** Applied: the card reads as after a door's `applied`. Not applied: for each door verdict (`stale`, `closed`, `unknown`, `open`, a refusal's `key-reused`, `too-many-open`, `file-missing`, a deferral's `until-past`), each of `PRESS_REFUSALS` and each of `PRESS_ENDS` but `cancelled`, the card shows its reason and the task as the copy now has it, the note is back in the field, and the task counts again. A cancel leaves the draft as it was and says nothing.
6. **An arrival not known.** A press the host answers `unknown` reads that it is not known whether it arrived, never that it was not sent, and offers Send again; pressing it calls the host's `again` with that press's key, and the host's `press` is not called a second time.
7. **Later and Defer from a copy.** A part's deferred tasks stand under Later; Defer and Move to Open are offered where its host says the door takes one; each is a press that waits as a Done does.
8. **The stub.** A record too large to send draws a row with its title and a card that says so and offers no act.
9. **What a part says of itself.** A read-only part's cards offer no act and say why. An act the part's door is too old for is not offered. A part's private count is one line, in the composite's words. A part the hub has dropped says so.
10. **Bytes.** With a store's host that gives `file`, a card draws a picture and plays a video; with one that gives none it draws their names. Attach is offered only where the host stages and says it takes files; a staged file's id is the SHA-256 of its bytes.
11. **The sheet.** A Send on a store's host: each sent question's card reads F4's words; Take back cancels the press while it waits and sends a retract line once it is handed. After the answer, each row of H4's table ("What a page is told") reads as that table says. An arrival not known reads so and offers the same press again. The overview lists the sheets of two machines with a Mac's name only where there are two. A record too large to send says so in the sheet's place.
12. **Nothing in use changes.** `apps/sheet-page`'s suites and specs, `src/renderer/src/task-board-app/`'s, `src/renderer/src/tools/sheet/`'s and `apps/desk-web/src/task-board-import.test.tsx` pass with no edit to what they assert. *(the gate's `unit`, `e2e:sheet-page`, `e2e:desk-web`, `e2e:lane-a`)*
13. **The drawn states were seen before they were built on.** ux-wave's advice and the owner's look at M2's pictures are recorded in Progress before M3 starts. *(Progress)*

## Execution

**Verification.** This document gets one independent review against the composite's H7 section and Z7, and one buildability review of its execution section by the `doperpowers:adversarial-reviewer` agent, since it has several milestones. The branch of each landing is reviewed through doperpowers:review-code at **medium**, the rung the composite's Verification names for H7. The look is the owner's eye on M2's pictures, with ux-wave's advice before it; no review by an agent stands in for it. M4's diff is read by the sheet's holder before H7b lands, since the sheet's components are that holder's (the Task Board's X8 gives the rule for the neutral parts; this child holds the sheet's own to it too).

### How it lands

| landing | branch | holds | waits on | what exists after it |
|---|---|---|---|---|
| H7a | `hosted-store-h7-types`, from master | M1 | nothing | Z7's types on master. No component reads them and nothing is drawn differently. Fleet Web's M7 can write its two hosts against them. |
| H7b | `hosted-store-h7`, from master | M2 to M5 | B8's last MAWS landing on master; between M2 and M3, ux-wave's advice and the owner's look | the components draw from a copy; Fleet Web's M7 and H8 can mount them |

**Why two.** Fleet Web's holder builds its store layer against Z7 now, and the types are the part of Z7 that can land with no card change. Everything that touches the card, the list, the toolbar, the memory or the counts waits for B8, which is changing those same files; building beside it would be a merge of two rewrites of `TaskCard.tsx`.

**B8 and H7a touch one file each way.** On `task-board-b8`, `src/renderer/src/task-board/host.ts` gains one member of `TaskBoardHost` (`takesDefer?`), and B8's plan gives it a second (`takesDismiss`). M1 edits no line of `TaskBoardHost`: it adds `StoreBoardHost` after it, which extends `Omit<TaskBoardHost, 'act'>` and so takes B8's members with no edit. Whichever of the two lands second merges master and keeps both additions; there is nothing to reconcile by hand. B8 touches neither `src/renderer/src/task-board/index.ts` nor anything of the sheet's.

**B9 and B10 follow B8 and need not be waited for.** B9 gives `TaskBoardHost` a further optional part (`Partial<LinkedCopyHost>`, `src/shared/attached-files/host.ts`), which `StoreBoardHost` inherits the same way, and changes `TaskLink.tsx`, `body-ink.ts` and the card's links, which this child does not edit. B10 changes one function, `sentLine` (`src/renderer/src/task-board/words.ts`), which this child does not edit either. Where B9 or B10 lands while H7b is being built, H7b merges master and takes its additions; where H7b lands first, they take H7b's. The one shared file is `src/renderer/src/task-board/copy.ts`, where each adds words of its own.

**"B8 landed" means its last MAWS landing.** B8 lands in MAWS as one landing or as two (B8a, B8b), by its plan's "The writer's call". H7b starts from a master that holds Dismiss on the card (B8's M6), so that the card's row of acts is rewritten once more and not twice.

### Constraints that bind every milestone

- **Nothing of MAWS is typechecked or run whole on the authoring Mac.** One vitest file or one eslint file at a time, under `nice`; one browser spec at a time. Every gate is a run of `scripts/ci-gate.sh` on GitHub Actions against the committed head.
- **Landing.** A pull request's head holds current master, and `scripts/ci-gate.sh <sha> --gates static,unit,probes` is green on that exact tree; for H7b with `e2e:sheet-page`, `e2e:desk-web` and `e2e:lane-a` as well, and any other group the run's `E2E-Coverage` advisory names. The landing session merges.
- **MAWS is public.** No host, domain, account or local path in code, fixtures, this document, a commit or a pull request. The pictures are kept outside the repository.
- **No package enters the lockfile.** The components are bundled into the hosted page, where a change to what the page bundles is reviewed as a security change (`apps/fleet-web/CLAUDE.md`, V6). Nothing this child adds imports beyond what the two component directories import today, plus type-only imports of `org-protocol`.
- **Tokens only, both themes.** The components draw in the light and the dark theme by MAWS's tokens (`CLAUDE.md`), and `test/support/tokens-guard.test.ts` scans them.
- **Nothing new is kept in a browser.** What a component holds between renders is the memory its consumer keeps for it, in memory only, as today (B2's P11; Fleet Web's rule that nothing of a record is stored).
- **The two component directories keep their one way in.** A consumer imports `src/renderer/src/task-board/index.ts` and `src/renderer/src/sheet/index.ts`, and `src/shared/`. Everything this child adds for a consumer is exported there.
- **Binding inheritance:** the composite's section 4 (a press is the act as the door takes it; its three states; the same bytes again and never another press), section 9's "A task with a done or a decline waiting" and section 10's "A Send is one press". **Contracts:** Z2 and Z3 are drawn as H0 wrote them; Z7 is written here; the Task Board's X8 and the sheet's X5 are changed in place.

### Decisions that span the milestones

Each is this child's own. The composite does not carry it.

- **S1. A store's host is an interface of its own, not a door's with more members.** A door answers a line with its verdict in one call. A store's host can answer only that the press was recorded, or that its arrival is not known; the verdict comes with the copy, perhaps days later, perhaps to a page that was reloaded since. So `StoreBoardHost` is `TaskBoardHost` without `act`, with `press`, `again` and `cancel`, and `StoreSheetHost` is `SheetHost` without `send`, with the same three. The components tell the two by `'press' in host`. *Lost:* widening `act`'s answer, under which every caller of today would have to learn that "recorded" is not a verdict; and an optional `press` beside a required `act`, a member a store's host would have to supply and must never have called.
- **S2. A machine's board is a part, and a board is one or several parts.** `BoardPart` is one machine's reads, its host, its presses and what its copy says of itself. The board draws one list from all of them (R29). This machine's own board is a part like another, with a door's host and no copy, so the app can stand its own board beside the copies of others (H8's condition, "this machine's part the default").
- **S3. A task's key is its machine's ref and its id, spelled as an address is.** `taskKey(ref, id)` is `<ref>/<id>`. A ref holds no `/` (`isMachineRef`), so the split is exact. The functions are the board's own, in `src/shared/task-board/`, and do not import `@shared/machine/address`: that module's imports are the wire's schemas, which would enter the hosted page's bundle. A test holds `taskKey` equal to that module's `addressOf`. The memory is keyed by it; a mount with one board and no machine keys by the id alone, so what the page and the app keep today reads as it did.
- **S4. Where a press stands is read from its part's `presses`, never from the memory.** The memory lives as long as the page; the hub's inbox outlives it. The memory keeps what it keeps today (the draft, the wake, the files chosen, what the door last answered) and which answered presses it has already folded in.
- **S5. An answered press is folded into the memory once, by the function that folds a door's answer.** A door's receipt for a task is the verdict object the door printed (H3's kind sends exactly that), so `resultOfFate` reads it into a `BoardActResult` and `answered` takes it as it takes a door's. A machine's refusal and the hub's own end are not door verdicts: they end the pending act, keep the note, and leave the reason as the task's trouble (`ActTrouble`), in the words of "The look".
- **S6. What needs the owner.** A task leaves the counts while a press of the owner's whose line is a `done` or a `decline` is `waiting` or `handed`. It comes back the moment that press is answered with anything but `applied`. A press of unknown arrival does not take it out: the owner still has something to do there. A waiting `comment`, `defer`, `undefer`, `reopen` or `seen` takes nothing out. The rule is one function beside `boardCounts`, which every count reads.
- **S7. A press whose lines its host does not hold is not drawn, and changes no count.** The hub gives a member where a press stands and never its lines (`StorePressView`), so after a reload, or on another device, the page cannot tell a waiting Done from the `seen` that opening a card sends. Drawing every such press as "an act waits" would put that line on every card the owner had opened. `StorePress.lines` is null for such a press, and the components skip it. It is a limit, and Open item 1 asks for what closes it; nothing in the components changes when it is closed.
- **S8. The Mac filter is the surface's, by address, and one for the board.** Z8 gives it an address (`/tasks?machine=<ref>`), as a chosen task has one, so it is a prop beside `chosen` and not a member of the kept `BoardView`. `BoardViewSchema` is a strict schema two surfaces keep in a browser; a new member there would make a view kept by a newer build unreadable to an older one, for a filter that an address already carries.
- **S9. A copy is behind by one rule, kept with the neutral types.** A part's age is shown where its machine's last store call (`heard`) is more than `COPY_BEHIND_MS` ago, ten minutes, and the time shown is the kind's `listed`. Ten minutes is the bound Fleet Web's shell already draws a Mac asleep by (`ASLEEP_MS`); two bounds on one page would have the shell and the list disagree. Fleet Web's shell takes `copyBehind` in its M7 ("What another child's writer is told"). The rule cannot tell a Mac that is awake and quiet from one asleep (Open item 2).
- **S10. A Mac is named on a row where the board has more than one part,** whether or not the other part has a row on screen. A label that came and went as the other Mac's tasks did would move every row.
- **S11. A `seen` on a store's host is a press like another, and is drawn nowhere.** Its line names the task's `agentSeq` (H3's finding: a copy carries no `seq` of the store), which is what a store's part gives as a card's `seq`. "Updated" clears at once (the composite's section 9), and no standing of a `seen` is drawn.
- **S12. A mount of today is not edited.** `TaskBoardProps` becomes a union of today's props, unchanged, and `BoardPartsProps`; `SessionSheetProps` and `SheetOverviewProps` gain optional members. Inside, one board with no machine is one part. That is what makes clause 12 a matter of suites that were not touched.
- **S13. A stub is a row and a card of its own kind.** It carries a title and a state and nothing else (`StoreStub`), so it stands after the class headings, counts as open where its state is `open` and never as blocking, and offers no act.
- **S14. What a card offers on a store's part is read from the part's status by the model's own tests.** `takesReopen` is `setTakesReopen(status.set)`, and B8's `takesDefer` and `takesDismiss` likewise by `setTakesDefer` and `setTakesDismiss`, each also needing `status.on` and not `status.readOnly`; an act H3's `TASK_PRESS_ACTS` does not name is never offered, whatever the set. So Dismiss is not offered from a copy until H3 names it, and `takesFiles` is false until H3's M7 says from which version a press brings files. A sheet's acts are offered where `status.set` is null or at least `QUESTION_DOOR_SET` (H4's QS12). These are a host's to compute; Z7 says how, so that Fleet Web's host and the app's agree.
- **S15. The words live in each unit's `copy.ts`, marked `own` until the owner has seen them.** A sentence that names a Mac takes the name as an argument. The words that say "this Mac" today stay for a mount with no machine.

## Interfaces and Dependencies

Types from `org-protocol` keep their names. `R/` is `src/renderer/src/`.

### Z7 · A store's host

What the board's and the sheet's components ask of a host that draws from a copy. M1 lands every type below; the functions land with the milestone named beside them.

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
  private: number;                // records of private sessions that wait there, as the index counts them for this member
};

export const COPY_BEHIND_MS = 10 * 60_000;                                            // M3 (S9)
export function copyBehind(copy: Pick<PartCopy, 'heard'>, now: number): boolean;      // M3: `heard` null, or older than the bound
```

**The board** (`R/task-board/host.ts`, added after `TaskBoardHost`, which is not edited; `R/task-board/parts.ts`, new; both exported through `R/task-board/index.ts`):

```ts
/** What a host that draws from a store's copy gives in place of a door (Z7). */
export interface StoreBoardHost extends Omit<TaskBoardHost, 'act'>, PressHost {
  /** One press of one line. It settles once the hub answered or the arrival is not known, and never rejects. */
  press(line: BoardActLine): Promise<Pressed>;
}

/** A task among several machines' (S3): `machine` is a `StoreMachine.ref`. */
export type TaskRef = { machine: string; task: string };
/** A record too large to send (the composite's section 3; `StoreStub`). */
export type BoardStub = { id: string; title: string; state: string };

/** One machine's board among several (S2). The first five members are `TaskBoardProps`' own, for this machine. */
export interface BoardPart {
  machine: StoreMachine;
  board: BoardRead | null;
  trouble?: 'unavailable' | 'failed' | null;
  closed: BoardRead | null;
  closedTrouble?: 'unavailable' | 'failed' | null;
  card(task: string): ReturnType<TaskBoardProps['card']> | { stub: BoardStub };
  stubs: readonly BoardStub[];
  host: TaskBoardHost | StoreBoardHost;
  presses: readonly StorePress<BoardActLine>[];   // none for a door's host
  copy: PartCopy | null;                           // null: this machine's own board, read from its own services
  pairing?(): number;                              // as `TaskBoardProps.pairing`
}

/** A board of several machines. What is not named here is `TaskBoardProps`' own member of the same name. */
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

From M2, `TaskBoardProps` is `OneBoardProps | BoardPartsProps`, where `OneBoardProps` is today's interface under a new name (S12).

**What a store's board host holds to**, so that two hosts agree. The left column is a member the code has today.

| member | on a store's host |
|---|---|
| `newKey()` | a UUID in lower case, for a line; the press's own key is the host's to make |
| `current(task)` | true where the copy holds the task whole: a record that reads, not a stub |
| `wakesMawsSessions` | the record body's `wakesMaws` (`TaskBody`), which is one for the machine as of its sync |
| `takesReopen`, B8's `takesDefer` and `takesDismiss` | S14 |
| `takesFiles` | S14: false until H3's M7 |
| `openLink(url)` | opens it in a new tab with no opener, or the system's browser |
| `openPath`, `writerHere` | absent: a path on another machine opens nowhere, and the card draws such a link refused, as the local page does |
| `file(id, kind, signal)` | the bytes of the record that names `id` in its envelope's `bytes` (a task's file id is the SHA-256 of its bytes, which is the store's name for them). The URL is one an `<img>` or a `<video>` can load: the route's own address where the surface's session guards it and ranges matter (the hosted page), an object URL where each request is signed (the app). `gone` where no record of the part names the id, or the store serves it as another type; `failed` where it could not be read now |
| `stage(file, admitted)`, `admit()` | uploads the bytes as chosen and answers `{ id: <their SHA-256>, kind, bytes }`, the kind read by `checkAttached` (`@shared/attached-files/stage`); `admit` captures the session and the part's `on` and not `readOnly`. The press that carries the line names those ids as its `bytes` |
| `frame(document)`, `open(href)` | B7's `SealedFrameHost` as it stands: an address on another site that serves the document under `SEALED_FRAME_POLICY` |
| `press(line)` | one press: kind `task`, `record` the line's `task`, `bound` null, `lines` the one line as the door takes it, `bytes` the ids of the line's `files` (the shape `readPressLine` reads, `src/shared/task-store/acts.ts`) |

**What a store's part gives for its reads** (`src/shared/task-board/copied.ts`, new, so that no host holds the rule; M3 but for the two keys, which M2's drawing needs):

```ts
export const taskKey: (machine: string | null, task: string) => string;                // M2. S3: `<ref>/<id>`; the id alone for null
export const refOfKey: (key: string) => { machine: string | null; task: string };       // M2

export type CopiedBoard = {
  board: BoardRead;                // the open tasks, deferred among them, under `status.set` as the read's `set`
  closed: BoardRead;               // the rest
  stubs: BoardStub[];
  unread: number;                  // records that are neither a task this build reads nor a stub: left out, and said in one line
  wakesMaws: boolean;
  card(task: string): ReturnType<BoardPart['card']>;   // a task's `seq` is its `agentSeq` (S11); `files` by `readTakesFiles(set, true)`
};
/** A part's reads from the records of kind `task` the copy holds for one machine, and that kind's status. */
export function boardOfCopy(records: readonly Pick<StoreRead, 'envelope' | 'body'>[], status: { on: boolean; readOnly: boolean; set: number | null }): CopiedBoard;

/** S5: a door's receipt as the answer `answered` folds, for the line it was pressed with; null where the fate is not a receipt, or the receipt is no verdict this build reads. */
export function resultOfFate(line: BoardActLine, fate: Extract<PressFate, { state: 'answered' }>): BoardActResult | null;

/** S6: the tasks of a part that a `done` or a `decline` of the owner's waits on. `boardCounts` takes it as a second, optional argument. */
export function awaited(presses: readonly StorePress<BoardActLine>[]): ReadonlySet<string>;
```

A body is read as `TaskBody` (`src/shared/task-store/records.ts`): `body.task` through `BoardTaskSchema`, or `StoreStub` through `isStoreStub`.

**The sheet** (`R/sheet/host.ts`, added after `SheetHost`, which is not edited; exported through `R/sheet/index.ts`):

```ts
/** What a host that draws from a store's copy gives in place of the sheet's door (Z7). */
export interface StoreSheetHost extends Omit<SheetHost, 'send'>, PressHost {
  /** One Send: one press of these lines, which the door appends together. `session` is the record's storage session. */
  press(session: string, lines: SheetLine[]): Promise<Pressed>;
}

/** One machine's sheets in an overview of several. */
export interface SheetPart { machine: StoreMachine; sessions: readonly SheetSummary[]; copy: PartCopy | null }
```

From M2, `SessionSheetProps.host` is `SheetHost | StoreSheetHost`, and the props gain three optional members: `machine?: StoreMachine`, `presses?: readonly StorePress<SheetLine>[]` and `copy?: PartCopy`. `SheetOverviewProps` gains `parts?: readonly SheetPart[]`, read in place of `sessions` where given. `SessionSheetProps` also gains `whole?: 'too-large'`, for a record that arrived as a stub: the sheet's place says so and offers nothing.

| member | on a store's sheet host |
|---|---|
| `by` | `pressBy(deviceClass)` (`src/shared/sheet/store.ts`): what the machine will stamp the lines with |
| `newKey()` | as today |
| `body(session, of)` | for `{ ref }`: the bytes the record names under that hash, read into a `SheetBody` by the type the store serves them under. For `{ upload }` and `{ text }`: `{ kind: 'gone' }`, since an answer's pictures and a long answer's text are not copied up (H4's fifth proposal) |
| `saveImage(session, image)` | uploads the bytes and answers `{ ok: true, path: pressUploadName(sha256, mediaType) }`; the press names the hash among its `bytes` |
| `openFile`, `openPath` | absent |
| `sessionHeld` | false |
| `press(session, lines)` | one press: kind `question`, `record` the storage session, `bound` the keeper and generation the page drew (`QuestionPressBound`), `lines` by `pressLinesOf`, `bytes` the hashes of the images its lines name (`pressUploadHash`) |

**What a store's sheet gives for its reads** (M4; in `src/shared/sheet/store.ts`, beside `QuestionBody`):

```ts
/** A record's body as the components read it: `modelOfView` over its items, with its keeper fields. */
export function modelOfBody(body: QuestionBody): { model: SheetModel; tooLarge: SheetTooLarge } | 'unreadable';
/** The lines of one Send as a press signs them: no `by`, `at` or `batch`; an answer's and a dismissal's `bound` from the
 *  body's `digests`. Null where a line's question has no digest there: it left the sheet, and nothing is sent. */
export function pressLinesOf(lines: readonly SheetLine[], body: QuestionBody): QuestionPressLine[] | null;
/** An overview's row for a record. `title`: the host's, null where it has none. */
export function summaryOfBody(body: QuestionBody, title: string | null): SheetSummary;
/** V2's `<id>`: the storage session of the record an address names, among one machine's bodies: the record whose
 *  `session` is `id`; else the one `id` keeps now; else the one that lists `id` among `formerKeepers`, the highest
 *  `keeperGen` first. Null: none. */
export function sheetAt(bodies: readonly QuestionBody[], id: string): string | null;
```

### What Z7 asks of Fleet Web's store layer

Read against `apps/fleet-web/src/store/` at the parent pin. The middle column exists today; the last is what M7 adds, and none of it needs a route the hub does not have.

| Z7 needs | `StoreClient`, `StoreCopy` and `pressAct` give | M7 adds |
|---|---|---|
| the parts | `StoreCopy.machines()`: for each `MachineCopy` with `store` on, its `ref` and `name`, `heard`, `silent`, and for the kind its `listed`, `status` and `private` | `PartCopy` from them |
| a part's records | `StoreCopy.records(machine, kind)`, as `StoreRead[]` | `boardOfCopy`, `modelOfBody` over them |
| a part's presses | `MachineCopy.presses` of the kind, and `StoreCopy.fate(machine, key)` | each press's lines, kept by its key in memory for the page's life, with the presses whose arrival is not known |
| `press` | `pressAct(act)` answers `{ key }`, throws `PressUnknown` (which holds `key` and `retry`), or throws `StoreRefused` | `Pressed` from the three: `recorded`, `unknown`, `no` with the refusal's words |
| `again` | `PressUnknown.retry()` | kept by key |
| `cancel` | `cancelPress(machine, key)` | nothing |
| a file's bytes | `StoreCopy.bytesUrl(machine, kind, record, sha256)`, a `GET …/bytes/<sha256>` | the record that names an id, found in `records()` by `envelope.bytes` |
| an upload | `upload(machine, bytes)`, a `PUT …/uploads/<sha256>`, before the press that names it | nothing |
| a frame | `FrameTickets` and `SiteInfo.frames` | B7's `SealedFrameHost` over them |
| `/machines/<ref>/s/<id>` | `Route`'s `{ at: 'sheet'; machine; id; question }` | `sheetAt` over the machine's bodies |
| the Mac filter | `Route`'s `{ at: 'tasks'; machine }` | `BoardPartsProps.machine` and `onMachine` |

### What another child's writer is told

- **Fleet Web's M7.** The two tables above. Its shell's `asleep` and `ASLEEP_MS` give way to `copyBehind` and `COPY_BEHIND_MS` once M3 lands, so one rule draws a Mac behind (S9). A session's title is not in a question's record: the overview draws "Session ‹id›" until Fleet View's `session` kind gives one, which is M7's or FV4's to hand `summaryOfBody`.
- **H8.** The app's own board is a part with `copy: null` and its door's host; another machine's is a part with a store's host. `awaited` is what the Tasks row's count takes for a sleeping machine's waiting acts.
- **H3.** A hosted Dismiss needs a `dismiss` row in `TASK_PRESS_ACTS`; attaching from a copy needs M7 to say from which version a press brings files. Until each, S14 keeps the control off a store's part.
- **The sheet's holder.** M4 changes `SessionSheet.tsx`, `QuestionCard.tsx`, `SheetOverview.tsx`, `memory.ts` and `copy.ts`, and adds four functions to `src/shared/sheet/store.ts`. Its diff is that holder's to read before H7b lands.

## The look

Proposed, for ux-wave and then the owner; M2 draws exactly this and nothing is built on it before they have seen it (clause 13). Words the composite or an owner's answer already fixed are marked with their source; every other is this document's and goes into `copy.ts` marked `own`.

| | what is drawn | words |
|---|---|---|
| KS1 | **A row's Mac**, where the board has more than one part: the Mac's name among the parts of the row's second line, the last to give way after the age (B8's M3 made that line one row of parts) | the name |
| KS2 | **The Mac filter**, in the toolbar beside the three filters, where the board has more than one part | "All Macs", then each name |
| KS3 | **A part that is behind**: one line at the list's head for each such part, and the same line under the head of a card of that part; `text-fg-muted`, no warning colour, the exact time on a press | "‹Mac› · copy from 2 h ago" (ux-wave's answer 5 to Fleet Web) |
| KS4 | **A waiting task's row**: in its class, drawn in the muted ink, the words in the place of its age; its tab's and its heading's count leave it out | "Sent · waiting for ‹Mac›" (the owner's F4) |
| KS5 | **A waiting press on a card**: a line above the acts with what was sent and its note; Cancel while it waits, none once handed. With a done or a decline waiting, Done, Decline, Defer and Dismiss are not drawn; the note field and Comment stay. A waiting comment, deferral or reopen is a line of the card's history with the same words | "Sent · waiting for ‹Mac›"; "Cancel" |
| KS6 | **An arrival not known**: the same line, with Send again; no other act on that task until it is known | "It is not known whether this reached the hub. If it did, ‹Mac› applies it as usual." (Fleet Web's sentence); "Send again" (the board's own) |
| KS7 | **A press not applied**: the reason as a note above the task as it now reads, the note back in the field | below |
| KS8 | **A stub**: a row after the class headings with its title; a card with its title and one sentence | "Too large to show here. Open it on ‹Mac›." |
| KS9 | **A part's private count**: one line at the list's foot | "2 more on ‹Mac›, from private sessions" (the composite's section 6) |
| KS10 | **A part that takes no act**: in the place of the acts on its cards; a part that is off or gone, one line at the list's head | "Nothing can be sent to ‹Mac› from here: it is set read-only."; "Tasks are switched off on ‹Mac›."; "Nothing is kept of ‹Mac›: it has not been heard from for 30 days." |
| KS11 | **A sheet's waiting answer**: on the question's card, in the place of "Queued…", with the sheet's own Take back | "Sent · waiting for ‹Mac›" (F4) |
| KS12 | **A sheet's answer not applied, or held**: H4's table, "What a page is told", row for row | that table's, F4's "Not applied: already answered at ‹Mac›" among them |
| KS13 | **The overview across machines**: KS1's label on a row, KS3's line, KS9's line counting questions | as above |

**KS7's reasons.** A door's verdict keeps the words the card has for it today (`stale`, `unknownTask`, `keyReused`, the `file-missing` sentence, B8's `untilPast`), with "this Mac" given the Mac's name. `closed` reads F4's "Not applied: already answered at ‹Mac›" on the card, beside K15's note at the list's head. The rest are new:

| the press ended | words proposed |
|---|---|
| `read-only` | "Not applied: ‹Mac› is set read-only." |
| `switched-off` | "Not applied: tasks are switched off on ‹Mac›."; with the detail `no-record`, "Not applied: ‹Mac› no longer shares this task." |
| `old-door` | "Not applied: sminos on ‹Mac› needs an update to take this from here." |
| `not-theirs` | "Not applied: you are no longer an owner of ‹Mac›." |
| `not-proven` | "Not applied: ‹Mac› does not list this device. Pair it again at a Mac." |
| `file-missing` | the card's sentence for a file the door does not hold, the files cleared and the note kept |
| `too-old`, the hub's `expired` | "Not applied: ‹Mac› was not reached within 30 days." |
| the hub's `machine-gone` | "Not applied: ‹Mac› has not been heard from for 30 days." |
| `malformed`, `not-here` | "Not applied: ‹Mac› could not read it." |
| the hub's `cancelled` | nothing: the draft is as it was |

**The pictures.** Each numbered state at two sizes: wide, a 1440 px window in which the list stands beside the card, as the app draws it; and narrow, 390 px, one pane, as a phone on the hosted page draws it. All in the light theme; in the dark theme too: the list of two machines, a waiting card, a press not applied, and a sheet's waiting answer. The states: (1) the list of two machines with a part behind and a private count; (2) the Mac filter open, and chosen; (3) a waiting Done's row and card, with Cancel; (4) the same, handed; (5) an arrival not known; (6) a Done not applied as `stale`, and one refused `read-only`; (7) a deferral refused `until-past`, and Later from a copy; (8) a stub's row and card; (9) a read-only part's card, and a part that is gone; (10) a sheet's waiting answer and one handed; (11) a sheet's answer not applied, and one that waits for its session's next start; (12) the overview of two machines.

## Plan of Work

### M1 — Z7's types

**What exists at its end.** Master holds every type of "Z7 · A store's host" and exports it through the two `index.ts`. A fixture host of each kind is written against them. Nothing is drawn differently and no existing interface has a changed line.

**What it touches.** New: `src/shared/store-host/host.ts`; `R/task-board/parts.ts`; `R/task-board/test-support/store-host.ts`; `R/sheet/test-support/store-host.ts`. Edited by addition alone: `R/task-board/host.ts`, `R/task-board/index.ts`, `R/sheet/host.ts`, `R/sheet/index.ts`.

**Interfaces.** Produces `StoreMachine`, `PressStanding`, `StorePress`, `Pressed`, `PressHost`, `PartCopy`, `StoreBoardHost`, `TaskRef`, `BoardStub`, `BoardPart`, `BoardPartsProps`, `StoreSheetHost`, `SheetPart`. Consumes nothing of this child.

**Decisions.**

- **Types and their fixtures, and nothing that runs.** `COPY_BEHIND_MS`, `copyBehind` and every function of Z7 land with the milestone that reads them. `TaskBoardProps`, `SessionSheetProps` and `SheetOverviewProps` are not edited here; `BoardPartsProps` and `SheetPart` stand declared and unread until M2.
- **The fixture hosts are the proof that the types can be met.** Each is written from the shapes Fleet Web's store layer gives (`StoreRead`, `StorePressSummary`, `PressFate`, a key and a retry), holds presses in an array a test can move through every standing, and sends nothing. M2's pictures and M3's and M4's suites mount them, so they are written once, here.
- **`BoardPart.card`'s type is written by reference** (`ReturnType<TaskBoardProps['card']>`), so that a change B8 makes to that member's answer reaches it with no edit.
- **How this meets B8** is "How it lands": no line of `TaskBoardHost` or `SheetHost` is edited.

**What it does not touch.** `TaskBoard.tsx`, `TaskList.tsx`, `TaskCard.tsx`, `memory.ts`, `copy.ts`, `words.ts`, anything under `src/shared/task-board/` or `src/shared/sheet/`, any component of the sheet, `apps/`.

**What it proves.** The static gate is green: every existing implementer of `TaskBoardHost` and `SheetHost` compiles unedited, and each fixture host satisfies its interface. Beyond that, one type test: a value of `PressStanding` narrows by `state` to `unknown`, `waiting`, `handed` and `answered`, and within `answered` to the hub's end, a machine's refusal and a door's receipt.

### M2 — The drawn states: pictures from fixtures

A spike: its deliverable is the owner's and ux-wave's word on the look, not shipped behaviour.

**The question it answers.** Do the states of "The look" read right at both sizes and in both themes, and do their words stand?

**What exists at its end.** The components draw every state of "The look" from props, and a harness page mounts them over fixtures with M1's fixture hosts. The pictures of "The pictures" are in the run's `h7-pictures/`, and outside the repository as a set with an index and one page that sets them out by state, each with the one thing to judge, as B7's M8 handed its pictures over. No press is sent: an act pressed on a store's part does nothing yet.

**What it touches.** `R/task-board/TaskBoard.tsx`, `TaskList.tsx`, `TaskCard.tsx`, `copy.ts`, `memory.ts` (its keys alone, S3); `R/sheet/SessionSheet.tsx`, `QuestionCard.tsx`, `SheetOverview.tsx`, `copy.ts`; `src/shared/task-board/copied.ts` (`taskKey`, `refOfKey`); new, under `apps/sheet-page/e2e/`: the harness page (`store-drawn/`) and its spec (`store-drawn.spec.ts`).

**Interfaces.** Consumes M1's. Produces `OneBoardProps`, `TaskBoardProps` as the union, the optional members of `SessionSheetProps` and `SheetOverviewProps`, `taskKey` and `refOfKey`.

**Decisions.**

- **The pictures are of the real components over fixtures, not of a mock.** A mock would be drawn twice and judged once. The harness is a page of its own under `apps/sheet-page/e2e/store-drawn/` (an HTML file and its entry, which imports the page's `src/styles/app.css` with its `@source` lines). The spec builds it itself with Vite's `build`, under `apps/sheet-page/vite.config.ts` (its aliases, Tailwind, the React plugin) with the harness's HTML as the one input, and serves the output from a scratch directory; `apps/desk-web/e2e/store-press.spec.ts` is the precedent for a spec that builds its own page. *Two pitfalls in that configuration:* its `outDir` is `out/sheet-page` with `emptyOutDir`, which the rig's daemon serves and the Mac app's archive holds, so the harness's build names an output directory of its own; and its `gateDynamicImports` plugin rewrites every dynamic import to the page's chunk gate (`src/chunk-gate.ts`), which the harness does not install, so the harness's build leaves that one plugin out.
- **Why a harness and neither surface.** No surface mounts a store's host until Fleet Web's M7 and H8, which wait on this child. The wide size stands for the app and the narrow for the hosted page on a phone; the theme is set on the root as `board-drawn.spec.ts`'s B7 pictures set it.
- **What a picture shows is asserted before it is taken,** as B6's and B7's are, so none is of a board that did not draw it. Each is written under the suite's output directory, in `h7-pictures/`, named `<wide|narrow>-<light|dark>-<n>-<subject>.png`; the gate keeps them with the run's reports under `--evidence`; none is committed.
- **The fixtures are the pins'.** The board's parts are built from `test/fixtures/task-board/set` through `R/task-board/test-support/pin.ts`, the sheet's from `test/fixtures/sheet/set` through `R/sheet/test-support/pin.ts`, each given a machine. Machines are "studio" and "loft"; no fixture names a real one.
- **Drawn from props alone.** A waiting, handed or unknown press is read from the part's `presses`; a press not applied is drawn from a memory the harness seeds, as `R/task-board/test-support/kept-memory.ts` seeds one today. That is the split M3 keeps (S4, S5), so the drawing is not thrown away.
- **Promote or redraw.** The pictures go to the composite's writer, who asks ux-wave and then the owner. What either asks changed is changed here and the pictures taken again, until the owner says they stand; "The look" is rewritten to what stood. Then M3 and M4 give the drawing its behaviour and its tests. A state the owner strikes is removed from the components and from the acceptance's clause that names it, and the composite's writer is told ("For the composite's writer").

**What it does not touch.** How a press is sent, folded, cancelled or counted. `src/shared/task-board/counts.ts`. The page's and the app's own mounts. `apps/fleet-web/`.

**What it proves.** Clause 13, once Progress records the two answers. The gate's existing suites are green with no edit (the one-board mounts are unchanged), which is clause 12 as far as M2 reaches.

### M3 — The board sends and reads a press

**What exists at its end.** On a board of parts, an act on a store's part is pressed through its host; the card follows the press from the part's `presses`; an answer is folded into the memory once; Cancel and Send again reach the host; the counts leave a waiting Done out. Clauses 1 to 10 hold.

**What it touches.** `R/task-board/TaskBoard.tsx`, `TaskCard.tsx`, `TaskList.tsx`, `memory.ts`, `copy.ts`; `src/shared/task-board/copied.ts` (`boardOfCopy`, `resultOfFate`, `awaited`), `counts.ts`; `src/shared/store-host/host.ts` (`COPY_BEHIND_MS`, `copyBehind`); new suites beside each, `R/task-board/TaskBoard.store.test.tsx` among them.

**Interfaces.** Consumes M1's and M2's. Produces `boardOfCopy`, `resultOfFate`, `awaited`, `copyBehind`, and `boardCounts`' second argument.

**Decisions.**

- **One press, one line, and the line is the door's.** The board builds the line exactly as it does for a door (`press` in `memory.ts`, B8's defer and undefer among it) and hands it to `host.press`. Nothing of the line is changed for the store.
- **What `Pressed` leaves in the memory.** `recorded`: the pending act names the press and stops being "sending"; the note and the files stay in the memory until the press is answered, so that a press not applied can give them back (S5), and the card draws KS5 from the part's `presses`. `unknown`: the same, and the card draws KS6. `no`: the pending act goes, the draft stays, and the message is the task's trouble, as a door's refused call is today.
- **Folding.** When a pending act's press reads `answered` in its part: a receipt goes through `resultOfFate` into `answered` and `actTrouble`, the two functions a door's answer goes through; a refusal or an end clears the pending act, keeps the note and sets the trouble (S5). A press is folded once, by its key, whichever card is mounted. A press the memory holds and the part does not show yet is drawn as it last stood.
- **A waiting press does not block another act.** Today a task has one pending act, for the seconds a door takes. A press can wait for days, so a second act on the same task is a second press, under its own key, applied in the order the hub recorded them. What the card offers while a done or a decline waits is KS5's.
- **`again` and `cancel` are pressed, and the card waits for `presses`.** Neither changes the memory by itself.
- **What is offered** is S14's, read from the part's host as a door's flags are read today (when a card is drawn and at a press), and KS10's from `PartCopy`.
- **`boardOfCopy` fails no board for one record.** A body that is neither a task this build reads nor a stub is counted in `unread`, which the part's line says; the rest of the part is drawn.
- **Pitfalls seen in the code.** `answered` and `hold` find a task by scanning the memory for a pending key: with keyed tasks and several presses a task, the lookup is by the press. `TaskBoard`'s `transact` decides on the memory as it stands at commit, and a fold must go through it for the same reason a door's answer does. `opened` takes a read's `seq`; on a store's part that is the card's `seq`, which S11 makes the task's `agentSeq`.

**What it does not touch.** The sheet. `apps/`. `src/renderer/src/task-board-app/` and `apps/sheet-page/src/board/`, which mount one board as before. `TaskLink.tsx`, `body-ink.ts`, `words.ts`'s `sentLine` (B9's and B10's).

**What it proves.** Clauses 1 to 10. Beyond them: a press answered while its card is not mounted is folded when the board next renders, once; two presses on one task are each drawn and each folded under its own key; an answered press with `lines: null` changes nothing; a part whose host is a door's, beside a part whose host is a store's, sends each act the right way; `taskKey` equals `@shared/machine/address`'s `addressOf` for a ref and a task id; `boardOfCopy` over H3's own record fixtures (`taskRecord`, `taskStub`) gives the tasks the reader printed.

### M4 — The sheet sends and reads a press

**What exists at its end.** On a sheet given a store's host, a Send is one press; each sent question's card follows it; Take back cancels or retracts; H4's receipts and verdicts read as its table says; the overview lists several machines. Clause 11 holds.

**What it touches.** `R/sheet/SessionSheet.tsx`, `QuestionCard.tsx`, `OutcomeCard.tsx`, `SheetOverview.tsx`, `memory.ts`, `copy.ts`; `src/shared/sheet/store.ts` (`modelOfBody`, `pressLinesOf`, `summaryOfBody`, `sheetAt`); their suites, `R/sheet/store-host.test.tsx` among them.

**Interfaces.** Consumes M1's and M2's, and H4's `QuestionBody`, `QuestionPressLine`, `QuestionReceipt`, `pressUploadName`, `pressUploadHash`, `pressBy`. Produces the four functions.

**Decisions.**

- **A Send is one press of up to fifty lines** (the composite's section 10), handed to `host.press` as the lines `sendOf` builds today. The host turns them into a press's lines by `pressLinesOf`; the components never see a `QuestionPressLine`.
- **One state is added before queued, and it is read from `presses`.** While a question's line is in a press that is `waiting` or `handed`, its card draws KS11. Once the receipt is `appended`, the copy's own `sent` takes over as it does today (`reconcile`), with H4's two refinements read from the receipt's `running` and `startSet`.
- **Take back** cancels a press that is `waiting`, which takes back every line of that Send, and says so before it does where the Send held more than one answer. Of a press already handed it is the retract line the sheet sends today, as a press of its own.
- **A receipt that is not `appended`, a refusal and an end** release the Send's hold and keep the drafts, as a door's refused put does today (`notSentNote`), with KS12's words. A line's verdict `stale` puts its draft back and marks its question, as `reconcile` does for a stale answer; `closed` leaves F4's note.
- **`sheetAt`'s order** is in its docstring. A former keeper can be listed by more than one record; the highest generation is the conversation's latest.
- **Pitfall seen in the code.** `SheetHost.by` is read when a line is built. On a store's host it is what the machine will stamp, so a queued line drawn before the copy shows it reads as the copy will.

**What it does not touch.** The board. `src/renderer/src/tools/sheet/` and `apps/sheet-page/`'s sheet, which mount a door's host as before. The sheet's record, door or view.

**What it proves.** Clause 11. Beyond it: `pressLinesOf` over the pin's lines gives lines `questionPressError` takes; a line whose question has no digest sends nothing; `modelOfBody` over a body made by `questionBody` gives the model `viewItems` was made from, as far as a view carries it; `sheetAt` for a storage session, its keeper, and a former keeper two records list.

### M5 — The acceptance, and the pictures of what was built

**What exists at its end.** Every clause of the acceptance is seen as written. The pictures are taken again from the built components, and the limits are in the tracker.

**What it touches.** `apps/sheet-page/e2e/store-drawn.spec.ts` (the harness's hosts now answer, so a picture is of a press that was pressed); `docs/tech-debt-tracker.md`; this document's Progress, Limits and Outcomes.

**Decisions.** The acceptance is run as its clauses say: `scripts/ci-gate.sh . --gates static,unit,probes,e2e:sheet-page,e2e:desk-web,e2e:lane-a --evidence` on the branch's head, green, with the suites the clauses name in the `unit` log and `h7-pictures/` among the run's reports. Clause 12 is read from the diff as well: no file under `apps/sheet-page/src/`, `src/renderer/src/task-board-app/` or `src/renderer/src/tools/sheet/` changed what a test asserts. The pictures are handed to the composite's writer with a line for each state that differs from what the owner saw at M2; a difference the owner did not ask for is a fault and is fixed.

**What it does not touch.** Anything a milestone before it built, but for a fault the run or the pictures find, fixed where it lives.

**What it proves.** Clauses 1 to 13, and the full gate.

## Concrete Steps

One file at a time on the authoring Mac, from the worktree's root:

    nice -n 19 pnpm vitest run src/renderer/src/task-board/TaskBoard.store.test.tsx
    nice -n 19 pnpm vitest run src/shared/task-board/copied.test.ts
    nice -n 19 pnpm exec eslint src/shared/store-host/host.ts

M1's gate, and each later milestone's:

    scripts/ci-gate.sh . --gates static,unit,probes

It prints each job's conclusion and ends with the line `ci-gate: run <id> success`, exit 0; any other last word is a red run. A red `static` on M1 that names an implementer of `TaskBoardHost` or `SheetHost` means an existing interface was edited; M1 edits none.

M2's pictures, and M5's:

    scripts/ci-gate.sh . --gates static,unit,probes,e2e:sheet-page --evidence

The `e2e:sheet-page` job's reports hold `h7-pictures/`, one file for each state, size and theme of "The pictures". On a Mac, one spec by hand (the spec builds its own harness, so nothing is built first):

    nice -n 19 pnpm --filter sheet-page exec playwright test e2e/store-drawn.spec.ts

H7b's landing gate:

    scripts/ci-gate.sh . --gates static,unit,probes,e2e:sheet-page,e2e:desk-web,e2e:lane-a --evidence

## Limits

Each goes into `docs/tech-debt-tracker.md` at M5 with its reason and what would close it.

- A press made in another page's life, or on another device, is not drawn on its card and takes nothing out of the counts (S7). Closed by Open item 1.
- A Mac that is awake and has had nothing to send for ten minutes is drawn as behind (S9). Closed by Open item 2.
- A blocking task too large to send is a stub, which is counted as open and never as blocking (S13). Closed by a stub that says its class, which is H0's shape to change.
- Attaching, and Dismiss, are not offered on a store's part until H3 takes each (S14).
- A press whose arrival stays unknown past the hub's minute, and that the hub never took, reads unknown until the page is reloaded; the owner is offered only the same press again (the composite's section 4).

## Open items

Questions only the owner or the composite's writer can answer. None stops M1; the first two do not stop M2 to M5 either, which ship with the limit named.

1. **What a waiting press was, read back** (the composite's writer, with the hub's holder). The hub gives a member where a press stands and not its lines, so "a task with a done or a decline waiting is no longer counted as needing the owner" holds only in the page that pressed it, until that page is reloaded. *Recommended:* the member's read of a press (`StorePressView`) gives its presser the press's `lines` while it is waiting or handed. The hub holds them until the press is answered and erases them then, so nothing is kept longer, and they go to the member who pressed and to no one else, as a press's fate does. A host then fills `StorePress.lines` for every open press, and S7's limit closes with no change to a component.
2. **Whether a Mac is awake** (the composite's writer, with the hub's holder and Fleet View's writer, whose shell reads the same times). A machine makes no store call while nothing changes, so `heard` and `listed` are hours old on a Mac that is connected and current, and ux-wave's "a Mac that is awake shows no time" cannot be kept from them. *Recommended:* the index says whether the machine's link is up now, which the relay knows; `PartCopy` gains that one member and `copyBehind` reads it first. Until then S9's rule stands, and its words claim only the copy's time, never that the Mac sleeps.
3. **The words** of "The look" (the owner, with ux-wave, at M2's pictures). *Recommended:* as proposed there.
4. **What a card offers while a done or a decline waits** (the owner, at M2's pictures). *Recommended:* KS5: Cancel and Comment, and no second Done, Decline, Defer or Dismiss.
5. **Whether the private count, a part that is off, read-only or gone, and a record that does not read are this child's to draw** (the composite's writer). The composite gives the private count's words and names no child for them, and names the other three nowhere on a card. *Decided here, to confirm:* they are H7's, since a list drawn from a copy is the only place they can stand (clause 9, KS9, KS10).

## Outcomes & Retrospective

Pending: written when H7b has landed.

## For the composite's writer

Sentences of the composite at the parent pin that this child's decisions make false or incomplete, each with the replacement proposed. None is edited from here. An advisory sentence is overturned by this document from now on; a binding one stands until its writer rules.

1. **H7's edges, "waits for B7 landed whole, since both change the card and its host".** B7 has landed. *Proposed:* "its types (Z7) land at once, on master as it is; every change to the card, the list and the toolbar waits for the Task Board's B8 landed whole, which is changing the same files. B9 and B10 need not be waited for."
2. **H7's status, and the Tracking Map's row, "not-dispatched; waits for B7".** *Proposed:* "its execution document is `docs/doperpowers/plans/2026-12-06-hosted-store-h7-components.md`; it lands in two parts, the types first."
3. **Z7, "What the components ask of a host that draws from a copy (H7)".** *Proposed:* add "Written in H7's execution document, under Interfaces: a store's host is the board's host without its door and the sheet's without its put, each with `press`, `again` and `cancel` (`StoreBoardHost`, `StoreSheetHost`); a machine's board is a part (`BoardPart`) with its presses and what its copy says of itself; the neutral types are `src/shared/store-host/host.ts`."
4. **Section 9, "A task with a done or a decline waiting is no longer counted as needing the owner, on the page and in the app" (binding by section 4's frame).** Incomplete: the hub gives no press its lines back, so it holds only in the page that pressed, until a reload (Open item 1). *Proposed, with the recommended ruling:* add "The member's read of a press gives its presser the press's lines while it is open, so every surface of theirs draws it." *Without it:* add "in the page that pressed it; another surface learns of the act when its Mac applies it."
5. **Section 16, "A copy is as old as its last sync. The page shows that time", and H7's purpose, "once that age is a few minutes".** *Proposed:* "once its machine has made no store call for ten minutes, which is also when Fleet Web's shell draws a Mac asleep. A Mac that is awake and has nothing to send is drawn so too, until the index says whether a machine's link is up (H7's Open item 2)."
6. **Section 6, "The page says '2 more on ‹Mac›, from private sessions'", and section 7, "and the page says so".** Neither names who draws it. *Proposed:* "drawn by the components (H7), from what a part's copy says of itself."
7. **Section 3, "No act is offered on a stub".** *Proposed:* add "A stub is counted as open by its state and never as blocking, since it carries no class."
8. **Section 9, "the hosted page has the Later tab and Defer once the components draw them from a copy (H7)".** *Proposed:* add "Dismiss (the Task Board's R50) is offered from a copy only once H3's `TASK_PRESS_ACTS` names it, and attaching once H3's M7 says from which version a press brings files."
9. **Section 4, the table's "waiting … cancel it".** *Proposed:* add "A cancel of a sheet's Send takes back every answer of that Send, and the card says so first where it held more than one."
10. **Verification, "The owner's: the drawn states before H7 builds".** *Proposed:* "before H7 builds on them: its types land first, and its second milestone is the pictures."
11. **The Ordering & Dependency Map, "H7 (after B7 landed whole)".** *Proposed:* "H7: its types at once; the rest after the Task Board's B8."

**For the Task Board's composite** (the same writer). X8's sentence on H7 stands; add that `TaskBoardProps` takes one board or several parts, and that a store's host is `StoreBoardHost`. **For the question sheet's composite.** X5 gains `StoreSheetHost` and the sheet's four readings of a record (`modelOfBody`, `pressLinesOf`, `summaryOfBody`, `sheetAt`), in `src/shared/sheet/store.ts`; §4.3's added state is read from a press's standing and not from the record.
