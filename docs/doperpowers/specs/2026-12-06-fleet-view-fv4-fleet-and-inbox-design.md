# Fleet View FV4: the fleet and the message inbox (2026-12-06)

> **Composite:** doperpowers `docs/doperpowers/specs/2026-11-28-fleet-view-design.md`, child **FV4**. This document settles FV4's own architecture and what look round 2 left open; D2 to D5, D11, D12, V2 to V6, R19, R20 and R35 to R38 bind it and are not restated. **Built against,** all under `docs/doperpowers/plans/`: the messages' contract, `2026-12-06-hosted-store-h5-messages.md` (Interfaces, Limits, "Asked of others" 7; the document is the contract, its branch only shows shapes); the shell, `2026-12-04-fleet-view-fv1-fleet-web.md`; the two kinds and their merge, `2026-12-04-fleet-view-fv2-threads-kind.md`; the components' host types, `2026-12-06-hosted-store-h7-components.md`. **The look** is look round 2's frames as the owner answered them, with ux-wave's changes (the composite's FV4 section), handed over at dispatch. Where a frame draws an option the owner did not take (a "Needs you" block lifted to a message's top), R35 rules.

## Purpose

After FV4 the owner opens Fleet on a phone and lands on their channels: each channel's threads, its machines, and in words what each has waiting. From there they add, drop and retire threads, pin machines, read what threads sent them, and reply. A reply pressed while the thread's Mac sleeps waits at the hub and wakes the thread when the Mac returns. Questions and Tasks stay the sheet's and the board's own views, reached from a thread or a channel.

**How to see it working.** The gate's `e2e:fleet-web` specs walk Acceptance 1 to 8 at 390 px and 1280 px against the hub's local runtime, with two scripted machines of which one has stopped calling. Then the owner's sitting on staging with two Macs, one asleep.

## Progress

- [ ] Approved baseline; the owner's answers to "Open for the owner" folded; architectural spec review folded.
- [ ] M1, the fleet. M2, the inbox.
- [ ] M3, the sitting and the switch-on; whole-branch review.

## Design

### G1. One package, drawn from a host (V5)

`src/renderer/src/fleet/` holds the components and `src/shared/fleet/` the pure readings beside FV2's files. The package fetches nothing, keeps nothing, knows no router and imports nothing under `apps/`. *Why:* FV6 mounts it from the app's own reads, and the composite's acceptance draws it from fixtures. The host gives:

- each machine's `session`, `channel` and `message` records with each kind's `PartCopy` (H7's type, so `copyBehind` is the one rule for a Mac behind), and each message stream's read mark;
- for each session, what waits elsewhere, as numbers: open questions, open tasks, whether one blocks. The host makes them with the sheet's and the board's own readings; the package reads no task and no sheet (R14);
- the member's presses of `channel` and `message` as H7's `StorePress`, with `press`, `again` and `cancel`;
- writing a stream's mark; an address for everything a row leads to; and opening a session in the foreground, which Fleet Web's host does not give.

### G2. Addresses (additions to V2, proposed to the composite's writer)

| address | what it is |
|---|---|
| `/` | the fleet: narrow, the channel list; wide, the first channel open. A cold open lands here (R35); the page restores no last place |
| `/unchanneled` | the sessions in no channel, by project |
| `/find`, `/find?channel=<id>` | the picker: with a channel it adds to it; without, a chosen thread joins a channel or starts a new one. Narrow, a page; wide, a dialog |
| `/messages?channel=<id>`, `/questions?channel=<id>`, `/tasks?channel=<id>` | the place cut to that channel's present member sessions, on every Mac |

Fleet Web's host cuts Questions and Tasks before the unit's view is handed its parts, under one line that names the channel and leads to the whole place. *Why:* a channel spans Macs, and a cut at the host changes nothing in the board's or the sheet's components. A thread's opened row has no address: R35 opens it in place.

### G3. The way back

A lead from a channel or a thread carries where it came from in the history entry's state, never in the address. Inside a record the bar's way back goes there, else to the place's list as FV1 built it. *Why:* notices and, after H9, sminos write the same addresses, and a `?from=` would give one record two.

### G4. The shell

- **Numbers (R36).** A place's number counts what that place lists: open questions, blocking tasks, unread conversations. *Why not the hub's count:* a number must equal the rows the owner finds there. The icon's number is the hub's, which counts private sessions' items too, so the two can differ by those.
- **The icon.** The page sets the badge from the member's read of their count when it opens, at each feed frame and at each whole re-read, since a change of a kind's `waits` alone sends no frame. A null answer leaves the badge as it is.
- **What the count leaves out.** Where the copy lists a Mac that does not sync its tasks or its questions, the foot of that place's list names it: "‹Mac› does not sync its tasks to Fleet, so they are not here or in the icon's count."
- Messages names `message` among its push kinds, so FV1's registration lists it at the next start with no new ask (R37 ruled which messages notify).

### G5. The inbox

- A row is one conversation: one session's message streams on one machine, named from that session's `session` record where the copy holds one, else from its newest message's sender and project, so the inbox works for a Mac that sends no sessions (R38's opt-out). *Why a session and not a thread:* a stream names its session and no thread, and a thread's earlier session leaves the hub today (H5's Limits).
- Unread is the store's: a stream whose last number is past the member's mark. "Needs you" stands on a row while an unread message of it has an ask, by H5's own reader (`messageNotice`), the rule the push uses, never a second parser.
- A private count is of messages, not of threads (H5's MS7): "‹n› messages on ‹Mac›, from private sessions".

### G6. What makes a message read

A message is read once its last line has been on screen while the page is visible and focused; the mark moves to the highest such number of its stream. A conversation opens at its first unread message, and read messages above it fold to their first line. *Why:* it is R9's rule, on screen, carried to a phone; a mark written on opening would read a long conversation opened and closed in a second, and take its "Needs you" with it. The inbox's menu offers "Mark all read": at the first open thirty days of messages are unread, and until H8 builds the app's write of the mark, every message of a session the owner talks to in MAWS arrives unread here.

### G7. Drawing a message (V6 binds)

A message's Markdown is drawn by the sheet's own Markdown component, which the page already bundles under V6. No message text reaches an HTML sink; HTML written in a message shows as its text. A link to a file on the Mac shows as its plain name and leads nowhere; a web link is kept. Bold italics are tinted where they stand (R35).

### G8. A reply

- The press is H5's MS10 as written: kind `message`, one line `{v:1,key,act:'reply',session,text}`, `record` the newest message of that session the conversation showed. The composer refuses what the door would (empty, past 20,000 characters, a lone surrogate) before anything is signed.
- A reply is offered for every conversation, a session MAWS runs among them, whatever the status says of the door's set.
- **The owner's own replies.** The hub erases a press's lines when it is answered (the store's section 4), and a reply is in no project's log. So a reply shows its words while it waits or is handed, and afterwards only in the page that sent it; any other page draws an answered reply as one line, "You replied · ‹time›", with its fate, placed by the press's `record`. The page draws a reply's words wherever the press's read gives lines, so a change at the store needs none here ("Open for the owner", 1).

### G9. A reply's fate, in the page's words

| the press | under the reply |
|---|---|
| waiting; handed | Sent · waiting for ‹Mac› (Cancel while waiting) |
| applied, `running` | Delivered. ‹alias› is running on ‹Mac›. |
| applied, `waking` | Delivered. ‹Mac› is waking ‹alias› for it. |
| applied, `held` | Held on ‹Mac›: "‹sminos's words›". ‹alias› gets it when it next runs. |
| refused by the door | Not delivered: "‹sminos's words›". |
| `not-theirs`, the thread it was sent under now holds another session | Not delivered: ‹alias› has moved to a new session since you read this. "Send to the session it holds now", where the page still holds the words |
| `not-theirs`, the copy no longer lists the session | Not delivered: ‹Mac› no longer runs that session. |
| `not-theirs` otherwise | Not delivered: this account can read ‹alias› and cannot reply to it. |
| `not-proven` | Not delivered: this browser was removed from the org while the reply waited. |
| `old-door` | Not delivered: sminos on ‹Mac› is too old to take a reply. |
| any other refusal or end | Not delivered, with its cause in plain words (‹Mac› is read-only; it waited 30 days) |

A press of unknown arrival follows D11.

- **Waking ages.** Ten minutes after a `waking` receipt (two of the machine's state reads, D12), where the copy shows no later message of the session and the session not running, the line reads "No answer from ‹alias› yet." Where the Mac is behind, the line says the copy's time and does not age.
- **Held is words only.** A hold is that Mac's own reason not to wake the thread, so the page offers no act on it. The same words serve a session MAWS released: it gets the reply when MAWS runs it again, which the perf-under-load design's Landing 4 makes automatic.
- **What cannot be shown.** The endpoint's later judgment of held words (R33's refusal, or delivery as a peer's message) reaches no page: H5 reports nothing after the door's verdict. Only `not-proven`, judged when the press is handed, has words.
- **Accepted limit.** A reply refused while no page held its words, for a session whose streams have since left the hub, is shown nowhere (closes with doperpowers #793's first part).

### G10. The fleet

- A thread in two channels counts in each channel's words and once in a place's number, so the channels' words do not add up to the places'. That is D12, not a defect.
- A line is written through FV2's guards, its `session` the one the row drew. An act on a thread is offered only where that Mac's `channel` status says set 3 or above; below it the row says the Mac's sminos is too old for it.
- An act's states (the frame `q5-act-states`) are read in this order: the press's fate; the door's verdict; for `pending`, the request the verdict names in the channel's record.
- Left undrawn, each for want of a source in the copy: a failed or interrupted turn (Open question 6), today's asks (Open question 9), "Open in foreground".

### Architectural notes (advisory)

- On iOS the badge needs the notification permission, and the composer must stay above the keyboard in the installed app.
- FV1's shell names a record by its Mac; ux-wave's trail names the channel or the thread, so a place's record context grows.

### Open for the owner

The design states the recommended answer to each; an answer the other way changes the section named.

1. **Your own replies.** Keep a reply's words at the hub for 30 days, as messages are kept, readable only by you? *Recommended: yes.* It is a change at the store; until it exists G8's one line stands. *Otherwise* a conversation shows your side without its words once the Mac has answered, and a reply refused while Fleet was closed cannot be sent again.
2. **What counts as read on a phone.** A message is read when its end has been on screen (G6, *recommended*), or a whole conversation is read when it is opened.
3. **A reply a Mac holds.** Words only (G9, *recommended*), or a new "wake it anyway" act, which is sminos work and overrides that Mac's own rule from a phone.

## Plan of Work

- **M1, the fleet.** The package and Fleet Web's host for it; `/` as the channel list; a channel, its threads and machines; Unchanneled; the picker; the six acts and their states; the shell's order, trail and way back; the leads to Questions and Tasks with the channel cuts. Proves Acceptance 1, 2, 5 and 8. *Needs* FV1's second part on master (the two views mounted) for the leads.
- **M2, the inbox.** Messages and a conversation; the mark; a reply and its fate; the numbers, the badge and the line about Macs that do not sync; `message` among the push kinds. Proves Acceptance 3, 4, 6 and 7. *Needs* H5's second part on master.
- **M3, the sitting and the switch-on.** Staging deployed; the sitting's steps written into `apps/fleet-web/deploy/README.md` in the order a phone meets them; each accepted limit written into `docs/tech-debt-tracker.md`. After the owner's sitting, one change turns `FLEET_STORE_DEFAULT_ON` and `MESSAGE_STORE_DEFAULT_ON` to `true` (R38; H5's MS2), once the store's holder has been told and has no switch-on blocker open on either kind. The sitting and production are the owner's.

## Acceptance & Verification

Seen on Fleet Web in a browser, narrow and wide, with machine A calling and machine B silent for more than ten minutes after its last copy. Parent acceptance 1 to 6 and 9 hold as the composite words them; these lines are what FV4 adds to them.

1. **Landing and the fleet (parent 1, 2, 9).** A cold open lands on the channel list, over a foot bar reading Channels, Questions, Tasks, Messages. Machine B's threads show with the time of its copy and no claim that it sleeps.
2. **Acts (parent 3, 9).** An act for machine B reads "Sent · waiting for ‹Mac›", can be cancelled, and is applied when B calls again. A request the copy no longer lists reads unknown and is offered again.
3. **The mark (parent 4).** A message scrolled to its end in one browser reads as read in a second signed-in browser within one re-read. A long message opened and closed stays unread. "Mark all read" leaves no unread row. A message read in the MAWS app is H8's acceptance.
4. **A reply (parent 5).** Pressed for a stopped thread on machine B, a reply waits; when B calls and answers with the door's verdict, the page shows G9's line for `running`, for `waking` and for `held`. A `waking` line with no later message reads "No answer from ‹alias› yet" after ten minutes. A reply for a session its thread no longer holds offers the session it holds now; one at a sminos with no words door is refused in G9's words. A reload shows a waiting reply's words and, after the answer, G8's one line.
5. **Leads and the way back (parent 6).** A channel's "2 questions" opens Questions cut to that channel. The way back from a sheet or a task reached from a channel returns to the channel; the same address opened cold returns to its place's list.
6. **Numbers and the icon (R36).** Questions, Tasks and Messages carry G4's numbers and none at zero; Channels carries none. With the page open the badge equals the member's count, moves when a question is answered on a machine, and is left alone on a null answer. A machine that does not sync its tasks is named at the foot of Tasks.
7. **Notices (R37).** A signed-in browser's subscription lists `message`, and a tapped message notice opens that conversation.
8. **The package.** Every state above draws from fixtures with a host made for the test, and no module of the package imports from `apps/`.
9. **The sitting (the owner's).** On staging with two Macs, one asleep, parent acceptance 1 to 6 and 9 are walked on a phone.

**Verification.** One architectural review of this document by `doperpowers:adversarial-reviewer` before the build. The branch is reviewed through `doperpowers:review-code` at **high**: the page signs the owner's words into a session, and FV4 widens what Fleet Web's origin bundles (V6). Its brief is two walks: every path by which text an agent wrote is drawn, and every press the page signs, from what was drawn to the line. The build cannot run the sitting, and leaves Acceptance 9 open.

## Outcomes & Retrospective

Pending.
