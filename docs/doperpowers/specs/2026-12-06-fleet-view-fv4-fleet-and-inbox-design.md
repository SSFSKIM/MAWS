# Fleet View FV4: the fleet and the message inbox (2026-12-06)

> **Composite:** doperpowers `docs/doperpowers/specs/2026-11-28-fleet-view-design.md`, child **FV4**. This settles FV4's own architecture and what look round 2 left open; D2 to D5, D11, D12, V2 to V6, R19, R20 and R35 to R38 bind it and are not restated. **Built against,** under `docs/doperpowers/plans/`: the messages' contract, `2026-12-06-hosted-store-h5-messages.md` (the document is the contract; its branch only shows shapes); the shell, `2026-12-04-fleet-view-fv1-fleet-web.md`; the two kinds and their merge, `2026-12-04-fleet-view-fv2-threads-kind.md`; the components' host types, `2026-12-06-hosted-store-h7-components.md`. **The look** is look round 2's frames as the owner answered them, with ux-wave's changes (the composite's FV4 section), handed over at dispatch. Where a frame draws an option the owner did not take, R35 rules.

## Purpose

After FV4 the owner opens Fleet on a phone and lands on their channels: each channel's threads, its machines, and in words what each has waiting. From there they add, drop and retire threads, pin machines, read what threads sent them, and reply; a reply pressed while the thread's Mac sleeps waits at the hub and wakes the thread when the Mac returns. Questions and Tasks stay the sheet's and the board's own views.

**How to see it working.** The gate's `e2e:fleet-web` specs walk Acceptance 1 to 8 at 390 px and 1280 px against the hub's local runtime with two scripted machines; then the owner's sitting on staging.

## Progress

- [x] (2026-12-06) Written under the composite's approval, with the owner's look (R35 to R38) and their three answers of the same day (G6, G8, G9); one architectural review (`doperpowers:adversarial-reviewer`, nine findings, all folded).
- [x] (2026-12-07) M1, the fleet. M2, the inbox. Built on branch `fleet-view-fv4`; the package suite (`src/renderer/src/fleet/fleet.test.tsx`), the pure readings (`src/shared/fleet/readings.test.ts`) and the browser walk (`apps/fleet-web/e2e/fleet.spec.ts`).
- [x] (2026-12-07) Of M3: the sitting's steps in `apps/fleet-web/deploy/README.md`; each accepted limit in `docs/tech-debt-tracker.md`; the whole-branch review at high and its one re-review, their fix-now findings fixed.
- [ ] M3's rest, the owner's: staging deployed, the sitting (Acceptance 9), then the switch-on.

## Design

### G1. One package, drawn from a host (V5)

`src/renderer/src/fleet/` holds the components and `src/shared/fleet/` the pure readings beside FV2's files. The package fetches nothing, keeps nothing, knows no router and imports nothing under `apps/`, since FV6 mounts it from the app's own reads. The host gives one **part** per machine, of two sorts, as H7's board has:

- a **store part**: the machine's `session`, `channel` and `message` records with each kind's `PartCopy` (H7's type, so `copyBehind` is the one rule for a Mac behind) and each stream's read mark. Its acts are presses;
- a **local part**, the app's own machine (FV6): the same records read live, with no `PartCopy` and never behind. Its acts go straight to that machine's door and come back as the door's answer, with no press and nothing waiting.

Beside the parts the host gives:

- for each session, what waits elsewhere, as numbers: open questions, open tasks, whether one blocks. The host makes them with the sheet's and the board's own readings; the package reads no task and no sheet (R14);
- the member's `channel` and `message` presses in a type of FV4's own, keyed by machine and press key, with a record that may be null. *Why not H7's `StorePress`:* it requires a record, and a channel act names none (FV2's `lineOf` refuses one that does). No record id is invented. FV1's copy drops a press with no record today; it must carry them, or an act for a sleeping Mac vanishes at a reload;
- `press`, `again`, `cancel`; writing a stream's mark; an address for everything a row leads to; and opening a session in the foreground, which Fleet Web's host does not give.

### G2. Addresses (additions to V2, proposed to the composite's writer)

| address | what it is |
|---|---|
| `/` | the fleet: narrow, the channel list; wide, the first channel open. The page restores no last place (R35) |
| `/unchanneled` | the sessions in no channel, by project |
| `/find`, `/find?channel=<id>` | the picker: with a channel it adds to it; without, a chosen thread joins a channel or starts one. Narrow, a page; wide, a dialog |
| `/messages?channel=<id>`, `/questions?channel=<id>`, `/tasks?channel=<id>` | the place cut to that channel's present member sessions, on every Mac |

Fleet Web's host cuts Questions and Tasks before the unit's view is handed its parts, under one line that names the channel and leads to the whole place. *Why:* a cut at the host changes nothing in the board's or the sheet's components. A thread's opened row has no address: R35 opens it in place.

### G3. The way back

A lead from a channel or a thread carries where it came from in the history entry's state, never in the address. Inside a record the bar's way back goes there, else to the place's list as FV1 built it. *Why:* notices and, after H9, sminos write the same addresses, and a `?from=` would give one record two.

### G4. The shell

- **Numbers (R36).** A place's number counts what that place lists (open questions, blocking tasks, unread conversations), since it must equal the rows the owner finds there. The icon's number is the hub's, summed from what each Mac's lists say waits.
- **The icon.** The page sets the badge from the member's read of their count when it opens, at each feed frame and at each whole re-read, since a change of a kind's `waits` alone sends no frame. A null answer leaves the badge as it is. A read begun under one member publishes nothing once a retirement (a sign-out or another account, in any tab) has begun: the write follows FV1's ordering in `apps/fleet-web/src/push/push.ts`, under the draw lock and only while the retirement epoch it began in stands.
- **What the count leaves out.** Where the copy lists a Mac that does not sync its tasks or its questions, the foot of that place's list names it: "‹Mac› does not sync its tasks to Fleet, so they are not here or in the icon's count."
- Messages names `message` among its push kinds, so FV1's registration lists it at the next start with no new ask (R37 ruled which messages notify).

### G5. The inbox

- A row is one conversation: one session's message streams on one machine, named from that session's `session` record where the copy holds one, else from its newest message's sender and project, so the inbox works for a Mac that sends no sessions (R38's opt-out). *Why a session and not a thread:* a stream names its session and no thread, and a thread's earlier session leaves the hub today (H5's Limits).
- Unread is the store's: a stream whose last number is past the member's mark. A stream of the owner's own replies (G8) is never unread and counts nowhere.
- "Needs you" stands on a row while an unread message of it has an ask: by H5's own reader (`messageNotice`) over a body, the rule the push uses, never a second parser.
- A message too large to send arrives as a stub, a title and a state with no text (H5's Bounds). It keeps its place in its stream, its body labelled as not available here, and takes "Needs you" only where its envelope carries the notice.
- A private session's messages are here like any other's (the hosted store's section 6, 2026-12-22); no line counts what is not sent, since nothing is held back.

### G6. What makes a message read

A message is read once its last line has been on screen while the page is visible and focused (the owner's ruling, 2026-12-06; R9's rule carried to a phone). A stub's end is its stub. The hub keeps one mark per stream, a highest number that never lowers, so the page moves it only along the unbroken run of unread messages, oldest first, whose ends have each been on screen, and never past one that has not. A conversation opens at its first unread message, and read messages above it fold to their first line. Only "Mark all read", in the inbox's menu, skips: until H8 builds the app's write of the mark, every message of a session the owner talks to in MAWS arrives unread here.

### G7. Drawing a message (V6 binds)

No message text reaches an HTML sink. The sheet's Markdown component, which the page bundles, mounts the transcript's renderer, and that renderer draws a closed Mermaid fence as a diagram whose SVG it inserts as HTML. So on Fleet's origin the component runs in a mode that shows such a fence, and any other extension that renders to HTML, as code; the sheet's own mount on Fleet Web takes the same mode (FV1's second part). HTML written in a message shows as its text. A link to a file on the Mac shows as its plain name and leads nowhere; a web link is kept. Bold italics are tinted where they stand (R35).

### G8. A reply

- The press is H5's MS10 as written: kind `message`, one line `{v:1,key,act:'reply',session,text}`, `record` its anchor. A draft is bound, when composing begins, to the machine, the session and the newest message then shown, and sending signs those whatever has arrived since. *Why:* the owner answers what they were reading. The composer refuses what the door would (empty, past 20,000 characters, a lone surrogate) before anything is signed.
- A reply is offered for every conversation, a session MAWS runs among them, whatever the status says of the door's set.
- **The owner's own replies** (the owner's ruling, 2026-12-06; H5's MS17 and its acceptance 17, which this cites and does not restate). The store keeps a reply the door took for 30 days, in a stream of its session that only the replier reads, as a body with a `reply` member, which tells it from a message. The page draws a reply's words from that entry, matched by the press's key, or from the press's lines while it waits or is handed. Where neither holds them, it draws one line, "You replied · ‹time›", with the press's fate. A reply the door did not take is kept nowhere, so its words live only in the page that sent it.

### G9. A reply's fate, in the page's words

| the press | under the reply |
|---|---|
| waiting; handed | Sent · waiting for ‹Mac› (Cancel while waiting) |
| applied, `running` | ‹Mac› took it. ‹alias› was running. |
| applied, `waking` | ‹Mac› took it and is waking ‹alias›. |
| applied, `held` | ‹Mac› took it and holds it: "‹sminos's words›". ‹alias› gets it when it next runs. |
| refused by the door | Not delivered: "‹sminos's words›". |
| refused by the machine before the door | ‹Mac› refused it: ‹the cause in plain words›. Check the conversation before sending it again. |
| ended by the hub | ‹Mac› did not confirm it: ‹the cause›. Check the conversation before sending it again. |

A press of unknown arrival follows D11.

- **What the words claim.** The door's word is how the session stood when the Mac recorded the reply, never that it arrived, so no line says "Delivered". Only the door's own refusal says "Not delivered": after a lost receipt, a machine's refusal or a hub's end can follow words the door already recorded (H5's Limits), and a false "not delivered" invites a second copy.
- **The causes.** `not-theirs` is one answer for a session gone from the Mac and for an account that may not reply to it, and reads as both: "that session is gone from ‹Mac›, or this account may not reply to it". `not-proven` reads "it could not verify this browser's signature".
- **A new send needs evidence.** A Mac may send no sessions, and a `/clear` links none (`former` follows hand-offs). So "Send to the session ‹alias› holds now" is offered only where the page drew the reply under a thread, the copy's `session` records now show that thread on that machine in another session, and the page still holds the words. It is a new press the owner makes, naming that session, anchored to its newest message shown, or to none.
- **Waking ages.** Ten minutes after a `waking` receipt (two of the machine's state reads, D12), the line reads "No answer from ‹alias› yet", but only where the copy is not behind, holds the session's record, and shows it not running with no later message. Otherwise it stands as it is.
- **Held is words only** (the owner's ruling, 2026-12-06): a hold is that Mac's own reason not to wake the thread. The same words serve a session MAWS released, which gets the reply when MAWS runs it again (automatic from the perf-under-load design's Landing 4).
- **What cannot be shown.** The endpoint's later judgment of held words (R33's refusal, or delivery as a peer's message) reaches no page: H5 reports nothing after the door's verdict.

### G10. The fleet

- A thread in two channels counts in each channel's words and once in a place's number, so the channels' words do not add up to the places'. That is D12, not a defect.
- A line is written through FV2's guards, its `session` the one the row drew. An act on a thread is offered only where that Mac's `channel` status says set 3 or above; below it the row says the Mac's sminos is too old for it.
- An act's states are read in this order: the press's fate; the door's verdict; for `pending`, the request the verdict names in the channel's record.
- Left undrawn, each for want of a source in the copy: a failed or interrupted turn (Open question 6), today's asks (Open question 9), "Open in foreground".

*Advisory:* on iOS the badge needs the notification permission, and the composer must stay above the keyboard in the installed app.

## Plan of Work

- **M1, the fleet.** The package and Fleet Web's host; the channel list, a channel, Unchanneled, the picker, the six acts; the shell's order, trail and way back; the leads with the channel cuts. Proves Acceptance 1, 2, 5 and 8. *Needs* FV1's second part on master (the two views mounted) for the leads.
- **M2, the inbox.** Messages, a conversation, the mark, a reply and its fate; the numbers, the badge and the line about Macs that do not sync; `message` among the push kinds. Proves Acceptance 3, 4, 6 and 7. *Needs* H5's second part on master.
- **M3, the sitting and the switch-on.** Staging deployed; the sitting's steps written into `apps/fleet-web/deploy/README.md`; each accepted limit written into `docs/tech-debt-tracker.md`. After the owner's sitting, one change turns `FLEET_STORE_DEFAULT_ON` and `MESSAGE_STORE_DEFAULT_ON` to `true` (R38; H5's MS2), once the store's holder has been told and has no switch-on blocker open on either kind. The sitting and production are the owner's.

## Acceptance & Verification

On Fleet Web in a browser, narrow and wide, with machine A calling and machine B silent for more than ten minutes after its last copy. Parent acceptance 1 to 6 and 9 hold as the composite words them; these lines add to them.

1. **Landing (parent 1, 2, 9).** A cold open lands on the channel list, over a foot bar reading Channels, Questions, Tasks, Messages. Machine B's threads show with the time of its copy and no claim that it sleeps.
2. **Acts (parent 3, 9).** An act for machine B reads "Sent · waiting for ‹Mac›", still does after a reload, can be cancelled, and is applied when B calls again. A request the copy no longer lists reads unknown and is offered again.
3. **Messages and the mark (parent 4).** A message scrolled to its end in one browser reads as read in a second signed-in browser within one re-read. With two unread messages, the later one's end on screen and the earlier one's not, both stay unread. "Mark all read" leaves no unread row. A closed Mermaid fence shows as code, and a stub shows in its place with its body not available. A message read in the MAWS app is H8's acceptance.
4. **A reply (parent 5).** Pressed for a stopped thread on machine B, a reply waits. When B calls and answers with the door's verdict, the page shows G9's line for `running`, for `waking` and for `held`. A `waking` line reads "No answer from ‹alias› yet" after ten minutes only with the copy fresh, the session's record not running and no later message; with machine B behind it does not change. A `not-theirs` reads G9's words, and offers the new send only where the copy shows the same thread in another session and the page holds the words. An `expired` reply does not read "Not delivered". After the answer and a reload, a reply the door took shows its words from the store's kept entry, and its stream makes no row unread.
5. **Leads and the way back (parent 6).** A channel's "2 questions" opens Questions cut to that channel. The way back from a sheet or a task reached from a channel returns to the channel; the same address opened cold returns to its place's list.
6. **Numbers and the icon (R36).** Questions, Tasks and Messages carry G4's numbers and none at zero; Channels carries none. In the gate's browser the page calls the Badging API with the member's count on open and after a question is answered on a machine, makes no call on a null answer, and makes none for a read still in flight when a sign-out begins, in this tab or another. The icon itself is seen at the sitting. A machine that does not sync its tasks is named at the foot of Tasks.
7. **Notices (R37).** A signed-in browser's subscription lists `message`, and a tapped message notice opens that conversation.
8. **The package.** Every state above draws from fixtures with a host made for the test, one fixture holding a local part beside a store part, and no module of the package imports from `apps/`.
9. **The sitting (the owner's).** On staging with two Macs, one asleep, parent acceptance 1 to 6 and 9 are walked on a phone.

**Verification.** The architectural review of this document is folded (Progress). The branch is reviewed through `doperpowers:review-code` at **high**: the page signs the owner's words into a session, and FV4 widens what Fleet Web's origin bundles (V6). Its brief is two walks: every path by which text an agent wrote is drawn, and every press the page signs, from what was drawn to the line. The build cannot run the sitting, and leaves Acceptance 9 open.

## Outcomes & Retrospective

**What landed (2026-12-07).** The package `src/renderer/src/fleet/` with its pure readings in `src/shared/fleet/` (the fleet, the inbox, an act's and a reply's standing, the lines the page signs), mounted on Fleet Web by `apps/fleet-web/src/places/fleet/` with the shell's new order, trail and way back, the channel cuts of Tasks and Questions, the numbers, the badge (`apps/fleet-web/src/push/badge.ts`) and `message` among the push kinds. Acceptance 1 to 7 are walked in the browser at 390 and 1280 pixels against two scripted machines; 8 is the package suite with a local part beside a store part and its no-`apps/` import check; 9, the sitting, is the owner's and open. Neither switch was turned on and nothing was deployed.

**What the build settled that this document left open.** An inbox row draws "Needs you" and no severity mark. The root of every place draws no trail. A channel's words count its questions, its unread conversations and its open tasks, with the blocking mark where one blocks. A pin goes to the machine that carries the channel's log where it is the pinned one, else to a member's; pins need a door of any set, thread acts set 3 (G10). The composer refuses a reply of whitespace alone, stricter than the door. Math is drawn as on every other surface: KaTeX's output is parsed into elements, never inserted as HTML, so it is no sink under G7 (the branch review's finding that it was is overturned at landing, with the sheet's and the store's holders). sminos's `duplicate` and `withheld` request states read as not carried out, in their own words.

**Review.** The whole-branch review at high found six P1s and sixteen P2s; its re-review three P1s and eight P2s on the fixes. All were fixed but four, shipped and logged in the tracker with their reasons. The accepted limits of G5 to G10 are there too.

**Retrospective.** One of the review's P1s was the spec's own words carried further than the build first carried them (G9's evidence for a new send); one, math under G7, was carried too far and was undone at landing, since KaTeX's output never reaches an HTML sink; and one was a contract read without its producer: the meaning of a request's `duplicate` lives in sminos's channel words, not in FV2's schema.
