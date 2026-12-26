# The Messages page, hosted

What every Mac's sessions told the owner, by project, on the hosted site (Fleet Web), with the read state the app and the local page already share.

**The owner's words** (2026-12-27): "can we pehraps now deploy the inbox page to hosted web now, beyond local webpage?" Of three ways on they chose "Today's Messages page, hosted, with shared read marks": the local page's project list, unread counts and Reply; both Macs in one list; a message read in any place is read everywhere; the site opens on Messages and channels stay hidden; staging first, then production. The question said, and their answer accepted, that message text is then kept on their own hub for up to 30 days, readable by the hub, behind their sign-in, and that the answer is the yes to start sending it and to deploy production.

**Builds on:** the Messages page (`2026-12-24-messages-page-design.md`), whose rules hold here unless this document says otherwise; the hosted store (`2026-12-03-hosted-store-design.md`: kinds, presses, sections 2 to 7); Fleet Web (`docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md`: sign-in, V6). It takes the hosted site up again from its pause (Fleet View's R40) for this alone, and replaces the inbox of `2026-12-06-fleet-view-fv4-fleet-and-inbox-design.md` (G5 to G9).

## Progress

- [x] (2026-12-27) Approved by the owner; this document written.
- [ ] The kind, on each Mac.
- [ ] The page.
- [ ] Staging, with a real Mac.
- [ ] Production, and the kind on by default in an app build.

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

*Why:* the read state is one rule over the transcript's facts, the person's looks and the marks (`unreadOf`), and none of its inputs is at the hub. A second reading of it on the page would disagree with the app, and a wrong read mark is the worst thing this feature can do. *Weighed and lost:* the built `message` kind (H5) with the hub's own read mark. That mark is one highest number a stream, which cannot say "read the newest, not the two before it", which this page lets the owner do; the kind holds no question, answer or read state; and it sends nothing of a session sminos no longer reports, where the local page shows thirty days. H5's `message` kind stays built and off, and its press and push are not used.

The hub takes any kind by name, so **no hub or protocol source changes**.

### 2. The records [binding: a wire format between builds]

Two sorts, told apart by id:

- **A head**, one a session with anything kept: the session's id and title, its project's id and name, and for each message its name, kind, time, unread, answer, where an open question waits, its replies, and which text record holds its words.
- **A text record**, the words and choices of one session's messages of one UTC day; a day too large for one record is split.

*Why two:* the owner's Mac holds about 7,200 entries and 9 MB of text for 30 days. A read mark must not send words again, and the page must list and count without fetching them. A day's text stops changing when the day ends.

- **A message's name** is made from the journal's `src`, which is unique and lasts, never from the journal's row number: numbers start again if a Mac's index is rebuilt, and a waiting press would then mark or answer another message.
- **Whose:** the machine's owners (`whose: machine`), as the local page is. A session's own owner list is not consulted. *Why:* it is the Mac owner's reading, and a session that ended has no owners on record while its messages still count. Every session's messages are sent, private ones among them (the store's F3).
- **Lapse:** a text record lapses 30 days after its newest message; a head when its last message does. The hub then removes them with the Mac off.
- **Bounds:** past the store's limit on records in a list, the oldest days are left out first, and the page says older messages are on the Mac.
- No record asks for a notification.

### 3. Reading and replying are presses [binding]

Kind `inbox`, aimed at the machine: only an owner of the machine may press. The door is the same Messages service.

- **`read`** names messages, or a project with the time up to which it was read. It is the service's `read`, so a mark never moves the owner's look at the session.
- **`reply`** names one message and carries the words. It is the service's `reply`, under the press's own key, by the guarded send the local page uses.

What must hold:

- **One reply once.** The key is written before anything is sent, and is kept for longer than the 30 days a press can arrive. A press handed twice, or after a crash between the send and the receipt, sends nothing again and answers what is known, "may not have arrived" included.
- **A press names what the owner saw.** A name the journal no longer holds is answered as gone. A question still open takes no reply. A `through` time marks nothing that was said after it.
- **A read is shown at once and never lost silently.** The page counts a message read while any read press naming it is waiting, handed or applied, in every browser of the owner that can see the press. One refused or expired shows the message unread again.
- **A reply says only what is known.** Waiting for the Mac, or what the Mac's service answered. Nothing claims a delivery.

### 4. What the Mac spends

The kind watches the service's own word of a change, and sends only when a head or a text record differs. Working sessions move the index all the time without changing what the page shows, and that must cause no upload and must not load an idle spine. What time alone changes (a session silent for three days has nothing unread) may arrive up to an hour late.

### 5. The switch

`MAWS_INBOX_STORE`, with the marker file and the fail-closed rule the other kinds have (`message-seam.ts`): switched off after it was on, the kind tells the hub it is off and the hub drops what it held. Off by default when the code lands. The default turns on in a change of its own after the staging check. The owner's answer above is the yes for it.

### 6. The page

- **The local page's views, not a second drawing.** The project list, the project view and the reply desk become shared between `apps/sheet-page` and `apps/fleet-web`, over a store each gives. Fleet Web's store reads the copy: heads first, and a text record only when a message of it is drawn.
- **V6 binds** (`apps/fleet-web/CLAUDE.md`). A message's words reach no HTML sink: a Mermaid fence and any other extension that renders to HTML is drawn as code, as FV4's G7 has it. A link to a file on a Mac is its name and leads nowhere. A web link is kept.
- **Places.** `/` and `/messages` are the list, `/messages/<project>` a project. Questions and Tasks are shown only where some Mac syncs that kind. Channels, its addresses and its picker are not reachable, and Fleet's own inbox is removed.
- A session's name is plain text: there is no MAWS here to open it.

## What it does not do

No notifications, phone layout work or install prompt beyond what the site has; no images in a reply; no files a message links; no other Mac's messages in the app or on the local page; no switching on of the `task`, `question`, `message`, `session` or `channel` kinds. Answering questions on the site is built and needs only the `question` kind on, which has its own step and its own yes (MAWS #997).

## Acceptance

Seen in the browser specs (`e2e:fleet-web`) over the hub's local runtime with two scripted machines, unless a line says otherwise.

1. Signed in, the site opens on Messages: one list of both machines' projects, a project they share listed once, with the sum of its unread.
2. On data the size of the owner's (7,000 messages, 9 MB), the list and its counts are drawn without any text record having been fetched. On staging that is within two seconds of the sign-in's end, on this Mac's connection.
3. Of three unread messages of one session, the newest read on the site alone leaves the other two unread there, in the app and on the local page.
4. A message read in the app or on the local page is read on the site within fifteen seconds. One read on the site is read in both within fifteen seconds while the Mac is connected.
5. With the machine away: a message read stays read after a reload and in a second browser; a reply reads "Waiting for ‹Mac›", and a cancelled one never arrives. When the machine returns, both are applied, and the reply arrives once.
6. A reply's press handed twice, and one whose Mac died after sending and before answering, put the words in the session once.
7. A press naming a message the journal no longer holds, after the index was rebuilt, changes nothing and says the message is gone.
8. A member who does not own the machine reads none of its `inbox` records, and a press of theirs is refused.
9. A read mark uploads no text record. A session that works without speaking uploads nothing.
10. A message holding `<script>`, an `<img>`, a `javascript:` link and a Mermaid fence draws text or code.
11. Switched off after it was on, the hub holds no `inbox` record of that machine.
12. **On staging, with a real Mac and a real sminos:** a real session's message appears; reading it on the site clears it in that Mac's app; a reply reaches a running session and a stopped one.
13. **On production, after the app build that turns the kind on:** both of the owner's Macs' messages are listed, with the unread counts each Mac's own local page shows.

**Reviews:** one architectural read of this document (`doperpowers:adversarial-reviewer`); the finished branch by `doperpowers:review-code` at **high**, since a press puts the owner's words into their agents' sessions.

## Advisory

- The store's client reads every record of a kind as it finds it (`src/shared/store-client/copy.ts`). It needs a way to hold some records by name and digest only until asked for.
- `stamp()` may load no spine (`src/endpoint/store/kind.ts`), while everything this kind reads is the spine's. Nothing a head holds changes while the spine is not loaded, time apart, so a mark that the loaded spine moves and that starts new at each daemon start is enough.
- The hub's production deployment has the store on and names no site. Naming it is a hub deploy (`DESK_STORE_SITES`) before Fleet Web's own (`apps/fleet-web/deploy/README.md`). The owner chose both site names on 2026-12-06 (the FV1 plan's act 1); neither may enter the repository. Theirs alone is pairing each browser with a passkey.
- The kind and the page land apart: the kind first, off, so an installed app can carry it before the site exists.

## Outcomes & Retrospective

*(Not yet.)*
