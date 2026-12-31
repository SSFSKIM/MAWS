# The Messages page, hosted

What every Mac's sessions told the owner, by project, on the hosted site (Fleet Web), with the read state the app and the local page already share.

**The owner's words** (2026-12-27): "can we pehraps now deploy the inbox page to hosted web now, beyond local webpage?" Of three ways on they chose "Today's Messages page, hosted, with shared read marks": the local page's project list, unread counts and Reply; both Macs in one list; a message read in any place is read everywhere; the site opens on Messages and channels stay hidden; staging first, then production. The question said, and their answer accepted, that message text is then kept on their own hub for up to 30 days, readable by the hub, behind their sign-in, and that the answer is the yes to start sending it and to deploy production.

**Builds on:** the Messages page (`2026-12-24-messages-page-design.md`), whose rules hold here unless this document says otherwise; the hosted store (`2026-12-03-hosted-store-design.md`: kinds, presses, sections 2 to 7); Fleet Web (`docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md`: sign-in, V6). It takes the hosted site up again from its pause (Fleet View's R40) for this alone, and replaces the inbox of `2026-12-06-fleet-view-fv4-fleet-and-inbox-design.md` (G5 to G9).

## Progress

- [x] (2026-12-27) Approved by the owner; this document written.
- [x] (2026-12-27) One architectural review (nine findings, all taken). A reply goes by sminos's words door with its proof and not by the local send; a mark names messages and never a time; records are of one day, lapse by their oldest message and keep words apart; reply words stay their writer's; the Mac's half is accepted on the real endpoint.
- [x] (2026-12-27) The kind, on each machine: built, off by default (`MAWS_INBOX_STORE`), reviewed twice at high; acceptance 6 to 11 on CI (`test/endpoint/inbox-store.local.test.ts`).
- [x] (2026-12-27) The page: Messages first, Questions and Tasks beside it, no Channels; reviewed twice at high; acceptance 1 to 5 in a browser on CI (`apps/fleet-web/e2e/messages.spec.ts`).
- [x] (2026-12-28) Staging, with a real Mac.
- [x] (2026-12-28) Production, with both of the owner's Macs' messages, questions and tasks on it.
- [x] (2026-12-28) The three kinds on by default (#1343).
- [x] (2026-12-29) A build that holds that on both Macs, and the variables set by hand taken away.
- [x] (2026-12-28) After staging, a step of their own: the `question` and `task` kinds on (the owner's widened goal, 2026-12-27: what an agent on any machine asks, says or assigns shows on one page).

**"Mac" below is any enrolled machine**, a Linux host among them: nothing of the kind may assume macOS, and the page names a machine by its name.

## What the owner gets

- The site opens on **Messages**: the projects of every synced Mac in one list with their unread counts, and a project's messages newest first, drawn as on the local page (Unread and All, read when seen, "Mark all read", questions with their choices and answers, replies under their message). Where more than one Mac syncs, a message says which Mac its session is on.
- A project both Macs hold is one project.
- A message read here is read in that Mac's app and local page, and the reverse.
- **Reply** works as on the local page. While the Mac is away the reply reads "Waiting for ‹Mac›" and can be cancelled; once the Mac took it, it reads what the local page would say of it.
- A Mac that is asleep still shows what it last sent, marked as a copy from that time.
- An open question links to its sheet here where that Mac syncs its questions, and otherwise says to answer it on ‹Mac›.

## The design

### 1. Each Mac sends what its own Messages page shows [binding]

A new kind of the hosted store, `inbox`, of form `whole`, whose records are made from the spine's Messages service (`src/services/messages/service.ts`). The unread rule, the pairing of answers with questions, sessions' and projects' names, and a reply's state are computed there and nowhere else; the page computes none of them.

*Why:* the read state is one rule over the transcript's facts, the person's looks and the marks (`unreadOf`), and none of its inputs is at the hub. A second reading of it on the page would disagree with the app, and a wrong read mark is the worst thing this feature can do. *Weighed and lost:* the built `message` kind (H5) with the hub's own read mark. That mark is one highest number a stream, which cannot say "read the newest, not the two before it", which this page lets the owner do; the kind holds no question, answer or read state; and it sends nothing of a session sminos no longer reports, where the local page shows thirty days. H5's `message` kind stays built and off. Its road for a reply is used (section 3).

The hub takes any kind by name, so **no hub or protocol source changes**.

### 2. The records [binding: a wire format between builds]

Two sorts, told apart by id, each of one UTC day of when a message was said:

- **A head**, one a project and day: the project's id and name, and for each message its name, session (the engine session a reply now goes to, and its title), kind, time, unread, whether answered, where an open question waits, its replies' keys, times and states, and which text record holds its words. It holds no words of a message, an answer or a reply.
- **A text record**, one a session, project and day: those words, by the message's name.

One too large for a record is split, so that no record is ever sent as a stub. Adding a message, or dropping one, rewrites its own day's records and no other's.

*Why two:* the owner's Mac holds about 7,200 entries and 9 MB of text for 30 days. A read mark must not send words again, and the page must list and count without fetching them. That Mac comes to some 190 heads and 820 text records, against the store's 2,500 a list.

- **A message's name** is made from the journal's `src`, never from the journal's row number: numbers start again if a Mac's index is rebuilt. A name says which message is marked. It never decides where words go (section 3).
- **Whose:** the machine's owners (`whose: machine`), as the local page is. *Why:* it is the Mac owner's reading, and a session that ended has no owners on record while its messages still count. Every session's messages are sent, private ones among them (the store's F3). **Reply words are the replier's alone** (the store's section 11, Fleet View's R39), and the Mac keeps no word of who wrote one: so a machine with more than one owner sends its replies' times and states and no words of them. A machine with one owner sends the words of the replies made since that owner has been its only one, as far as the machine saw it. Where words are held back the page shows the reply's time and state and says its words are on the machine.
- **Lapse:** a record lapses 30 days after the *earliest* message in it, so nothing is at the hub past the 30 days the owner approved, the Mac off or on. While the Mac is on it sends the day again without what lapsed. While it is off, a day's last messages can go up to a day early. No receipt carries a message's or a reply's words.
- **Bounds:** past the store's limit on a list, whole days are left out, oldest first, and the page says older messages are on the Mac.
- No record asks for a notification.

### 3. Reading and replying are presses [binding]

Kind `inbox`, two acts.

**`read`** names the messages the owner read, by name, and is aimed at the machine: an owner of the machine alone. "Mark all read" names every message the page's own list showed unread at the press, in as many presses as it takes; it never sends a time. *Why:* the Mac can hold unread messages the copy lacks (an older one sent again by sminos, a day left out), and a time would clear them unseen.

- A mark is the fact that the owner saw a message. The Mac keeps it whatever the session's standing is then: one put away for its silence must not show the message unread again when it speaks. It never moves the owner's look at the session.
- The receipt lists the names the machine could mark (not one of a message it no longer has), so a page loaded after the hub dropped the press's lines still knows them.
- The page counts a message read while a read press naming it is waiting, handed or applied, in every browser of the owner. A press refused, cancelled or expired takes away its own word alone.
- A message can be marked, or answered, only once its own words are drawn. A place holder for words not yet fetched is never "seen".

**`reply`** goes by the road H5 built and no other: the press's one line is the words door's (`src/shared/message-store/reply.ts`), and the Mac runs `sminos words act` with the press as its proof. It is **never** the local page's `sminos send`. *Why:* that send is a person's at the Mac. It carries no proof, so a browser removed while words are held would still have them delivered; and its key lives in the index, which can be rebuilt.

- **Signed whole.** The line names the engine session the head showed, and its text is what the session will read: the owner's words alone (the owner's ruling of 2026-12-31). The message it answers is named by the press's record, not quoted to the session. A session that has gone on or ended since is refused by sminos in its own words, and the page says so. Nothing is redirected. A reply to a message the machine's journal no longer holds is still delivered, since the signed line holds the words and the session the owner saw; it only has no message to stand under there. A question that still waits is answered as a question and nowhere else, so the page offers no Reply on one its head shows open; the page's own rule is enough, as an answered question never opens again.
- **Who may.** An owner of the machine who may also converse with that session; both are asked by `press-check.ts`, and again in the step the command starts.
- **Once.** The door keeps each key and its first verdict, refusals among them, for 45 days, outside MAWS's index and the endpoint's own record. The page sends a press of unknown arrival again as the same signed press. New words, or a send after a refusal, are a new press.
- **Held words are judged again** when sminos is about to hand them over (`press?`), which the endpoint must answer for this kind's presses with H5's kind off.
- **On the Mac it is a reply like any other.** Once applied, and before its receipt, the Messages service keeps it under its key and message, so it stands under its message in the app, on the local page and here, the message is read, and the rule that a reply reads one message alone holds. A press handed again does that once.
- The page says "Waiting for ‹Mac›", or what the door answered. Nothing claims a delivery.

### 4. What the Mac spends

The kind watches the service's own word of a change, and sends a list only when a head or a text record differs. Working sessions move the index all the time without changing what the page shows, and that must cause no upload and must not load an idle spine. What time alone changes (a session silent for three days has nothing unread) may arrive up to an hour late.

### 5. The switch

`MAWS_INBOX_STORE` in the daemon's environment: on unless it is `0`, where the kind tells the hub it is off and the hub drops what it held. The `task` and `question` kinds' switches are read the same way. Each landed off by default, with a marker file for a profile where it had been on; the default turned on in a change of its own after the staging check, on the owner's answer above (and of 2026-12-28, for every machine), and the marker, which only an off default needed, went with it.

### 6. The page

- **The local page's views, not a second drawing.** The project list, the project view and the reply desk become shared between `apps/sheet-page` and `apps/fleet-web`, over a store each gives. Fleet Web's store reads the copy: heads first, and a text record only when a message of it is drawn.
- **V6 binds** (`apps/fleet-web/CLAUDE.md`). A message's words reach no HTML sink: a Mermaid fence and any other extension that renders to HTML is drawn as code, as FV4's G7 has it. A link to a file on a Mac opens the file, which that Mac sends as it is pressed (`2026-12-31-hosted-page-whole-design.md`, section 4); a Mac of an older build sends none, and there it is its name and leads nowhere. A web link is kept.
- **Places.** `/` and `/messages` are the list, `/messages/<project>` a project. Questions and Tasks are shown only where some Mac syncs that kind. Channels, its addresses and its picker are not reachable, and Fleet's own inbox is removed.
- A session's name is plain text: there is no MAWS here to open it.

## What it does not do

No notifications, phone layout work or install prompt beyond what the site has; no images in a reply; no other Mac's messages in the app or on the local page; no switching on of the `task`, `question`, `message`, `session` or `channel` kinds in these landings. The `task` and `question` kinds, both built, are switched on after this unit's staging run, by the owner's words of 2026-12-27: "Ultimately, questions asked, message sent, tasks assigned from agent running on any machine should show up on centralized webpage". So the page must work with Questions and Tasks beside Messages. `message`, `session` and `channel` stay off.

## Acceptance

**On the page:** the browser specs (`e2e:fleet-web`), over the hub's local runtime with two scripted machines.

1. Signed in, the site opens on Messages: one list of both machines' projects, a project they share listed once, with the sum of its unread.
2. On data the size of the owner's (7,000 messages, 9 MB), the list and its counts are drawn without any text record having been fetched.
3. With the machine away: a message read stays read after a reload and in a second browser, and still once the press was answered and before a new head came; a reply reads "Waiting for ‹Mac›", and a cancelled one is never handed over.
4. "Mark all read" pressed as a new message arrives leaves that one unread.
5. A message holding `<script>`, an `<img>`, a `javascript:` link and a Mermaid fence draws text or code. A message whose words were not fetched is not marked read, however long it is on screen.

**On the Mac:** the real endpoint, kind and Messages service over the hub's local runtime, with a stand-in for the `sminos` command that counts what it is given.

6. Of three unread messages of one session, a press reading the newest leaves the other two unread in the app's list and the local page's, and across a restart. A read or a reply made there shows in the next head.
7. A reply handed twice, one whose daemon died between the door and the receipt, and one replayed after the index was rebuilt reach the door under one key, and stand once under their message.
8. A press by a member who does not own the machine, one by an owner who may not converse with the session, and one by a device removed while the command was being found run nothing. Held words of a removed device are refused at `press?`.
9. A member who does not own the machine reads none of its `inbox` records. On a machine with two owners no record holds a reply's words.
10. A read mark uploads no text record. A session that works without speaking uploads nothing. With the Mac off, no record is served past 30 days from the oldest message in it.
11. Switched off after it was on, the hub holds no `inbox` record of that machine.

**With real parts:**

12. **On staging, a real Mac and a real sminos:** the list is drawn within two seconds of the sign-in's end. A real session's message appears; read on the site, it is read in that Mac's app within fifteen seconds, and the reverse. A reply reaches a running session and a stopped one, once each, without a quote, and leaves that session's other unread messages unread.
13. **On production, after the app build that turns the kind on:** both of the owner's Macs' messages are listed, with the unread counts each Mac's own local page shows.

**Reviews:** one architectural read of this document (`doperpowers:adversarial-reviewer`); the finished branch by `doperpowers:review-code` at **high**, since a press puts the owner's words into their agents' sessions.

## Advisory

- The store's client reads every record of a kind as it finds it (`src/shared/store-client/copy.ts`). It needs a way to hold some records by name and digest only until asked for.
- `stamp()` may load no spine (`src/endpoint/store/kind.ts`), while everything this kind reads is the spine's. Nothing a head holds changes while the spine is not loaded, time apart, so a mark that the loaded spine moves and that starts new at each daemon start is enough.
- The hub's production deployment has the store on and names no site. Naming it is a hub deploy (`DESK_STORE_SITES`) before Fleet Web's own (`apps/fleet-web/deploy/README.md`). The owner chose both site names on 2026-12-06 (the FV1 plan's act 1); neither may enter the repository. Theirs alone is pairing each browser with a passkey.
- A press's `record` is any store id and the hub reads nothing in it, so a reply's can be its message's name, as H5's was an anchor. `src/endpoint/press-check.ts`'s channel target already carries `machine?: true`; a converse target can take the same.
- The store's `src/endpoint/message/press.ts` holds the door's every wait and refusal. Share it, do not write a second.
- The kind and the page land apart: the kind first, off, so an installed app can carry it before the site exists.

## Outcomes & Retrospective

**The machine's half (2026-12-27).** Built as designed, with no change of the hub, the wire or the index's tables. What building it settled:

- The kind is told what the page shows by a mark kept in a small file of the profile, not one that begins anew at each daemon start: a unit daemon starts again after each release of its spine, and would have loaded the spine it had just let go. The file is open while a spine is followed, so a daemon that died with one loaded begins a new mark. A machine nobody uses still loads its spine when messages reach thirty days, once an hour at most.
- Messages leave the hub up to 75 minutes before their thirty days, on the hour, so that their day is there again without them before the hub drops it.
- A reply is kept with the time the machine took it, not the press's: whether a held one was given to its session is read from what the session did since.
- Both reviews' findings of weight were about order: a new index, a daemon that died, an endpoint that stops before the spine. What was left is in `docs/tech-debt-tracker.md` (#1295's rows) and in the pull request.

**The page (2026-12-27).** The local page's views, shared, over a store of the hosted copy (`apps/fleet-web/src/places/messages/store.ts`). What building it settled:

- The places stand in the top bar on a wide screen, as on the local page, and in a bottom bar on a phone.
- A machine's messages are drawn once the presses still open there were read, so that a mark waiting for its machine never shows as unread. Answered presses are not waited for: there can be a month of them. A mark answered by a machine that then slept before it sent a new head can show unread for the moment until its receipt is read.
- A machine's refusal is no proof that a reply did not arrive, since the daemon can have died after the door took it. Only the door's own refusal reads "Not sent" and offers the words again. Either stays until it is dismissed, which each browser remembers for itself.
- A reply is signed for the session its message showed when it was begun, and says so if the message's session has changed since.
- A row drawn as one line is not a message seen, though its words were fetched: only one drawn whole can be marked read. That was wrong on the local page and in the app's Inbox too, whose view this is.
- Fleet View's inbox and its mount are gone from the site. The Channels components stay in the tree, mounted nowhere, still tested.
