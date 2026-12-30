# The Messages page

What the owner's sessions told them, by project, on the local page `mawsd` serves (`/messages`, beside the sheet at `/` and the Task Board at `/tasks`; the question sheet's composite, `2026-11-23-question-sheet-design.md` §8.2, owns the page's rules).

**The owner's words** (2026-12-24, to the question sheet's session): "since projects like Palladion has tons of sessions running, i can't check all of their messages. How big of work would it be to make webpage shows the message inboxes from sessions, grouped by projects?" Of the options offered they chose "Build it on the page" and, for read marks, "Shared with the app".

**What it is for.** Fifteen sessions of one project send some seventy messages in half a day. The app shows each session's inside that session. The page is one place to read them all, project by project, so that nothing a session told the owner goes unseen. A message lost to a wrong read mark is therefore the worst thing this feature can do, and every rule below errs towards unread.

## What the owner gets

- `/messages` lists the projects with a message in the last 30 days, each with its count of unread messages, the most recently spoken first. `/messages/<project>` opens one: its messages and questions, newest first, each with its session's name and its time.
- A project opens on **Unread** when it has any, else on **All**. "Mark all read" clears a project at once.
- A message counts as read once its end has been on screen for a second in the front tab. It keeps its place and shows itself read, so nothing moves under the eyes.
- A question is marked as one, with its choices. An answered one shows the answer; an open one on the question sheet links to its sheet (`/s/<session>`), where it is answered.
- A session's name opens the session in MAWS. Where the app is not running, the page says so.
- Words are drawn by the app's own Markdown. Bold italics (an ask of the owner) are tinted. HTML in a message is its text and an image its words. An `http` or `https` link opens a tab, and since 2026-12-25 a link to a file on this Mac opens the file on the page (`2026-12-25-page-files-design.md`).

## Where the messages come from

The spine's **project channel journal** (`src/services/channel/journal.ts`, the index's `channel_entries`), read in process. It holds the to-human entries of every session on this Mac, terminal and MAWS-run, per sminos project, for 30 days and 2,000 entries a project. sminos's hook writes each to its host store and the endpoint hands it on.

Checked on the owner's Mac on 2026-12-24 for everything since 2026-12-12: each of the 5,000 or so host events in sminos's store is in the journal, the question sheet's under its own key.

Weighed and lost: running `sminos chat <project> --host --json` (5 s a project on this Mac, and there are 158 projects), and reading sminos's files (a second reader of a store another plugin owns, with its own watch and memory, for the same rows). The journal is one indexed query. Its cost is that a Mac with no enrolled endpoint has no terminal session's messages there; the owner's are enrolled, and the page's empty state says nothing false on one that is not.

**One Mac.** Since the endpoint cutover each Mac keeps its own sessions' messages (sminos's `HOST_STORE`), so this page shows this Mac's, as the sheet and the overview do. The mini's sessions sent about 50 messages in the last week, this Mac's about 2,200. The other Mac's own page shows its own.

**The journal gains one column, `call`** (`channel_entries.call`, an added column): the id of the tool call an entry was, from the host event's `src` and from lane B's own. An answer names its question by it, and a read mark names its message by it. An entry recorded before the column gets it when sminos sends its last 50 again. It is not part of `HostEntry` and never leaves the machine. A MAWS-run session's words reach the journal by both lanes under two origins; the page takes the same words of the same session once.

## One read state

The app decides unread from one mark a session, the person's last look, against the newest thing the session said to them. The page reads messages one at a time and in any order, and it does not hold everything a session said: a turn's plain final answer is in the app alone. So **the page never moves the look**. It keeps a mark for each message read, on the same record, and the app subtracts them.

- `SessionRecord.readAhead`: the messages read on the page, by the ids `PersonFacts.words` gives them. A look in the app leaves it as it is, since the app lists a session on screen by the look before that one, and what an act on the session covers is the newest word that was unread when it was made. Those from before the person's newest prompt are dropped at the next mark. It is the owners' own reading, so another member's reading of the record does not carry it.
- `PersonFacts.words`: every word to the person since their newest prompt, each by its call (a plain answer by its row) and at the transcript's own time, where the facts held only the newest (`addressed`). The facts' version moves to 7, so each transcript's tail is read again once.
- **In the app**, the session's last word to the person (`placeInputOf`'s `addressedAt`) is the newest one not in `readAhead`. That is the one place every surface reads it (the sidebar, the Projects page, the notifier), so a session leaves Attention when all it said was read, on either surface or between them. The list of what it said leaves out the messages read.
- **On the page**, a message or question is unread when it was said after the person last looked at the session, prompted it or was at its terminal, is not in `readAhead`, and (a question) is not answered. Its time is the transcript's where the facts hold it, else sminos's, which is mostly a second later and has been hours. Where the transcript was not read that far (an idle Mac parks the reader), the message counts as unread.
- A session the app puts away has nothing unread on the page either: one archived, or unpinned and silent for three days. When it speaks again its unread messages count again. There is no limit on a message's own age but the journal's 30 days.

Decided after one adversarial read (2026-12-24), which broke the first form of this. That one moved the look to the newest message once the page's were all read, and held a message read when the app's facts showed nothing newer. It lost messages while the facts were behind the journal (seen live, with the app closed), buried a plain answer that a later message followed (68 of them in three days of the owner's sessions), and dropped messages at three days old in sessions still at work.

## Replying

**The owner's words** (2026-12-26): "for message page -- can we make 'reply' feature so that when I read message and have something for them I can send reply from the message page?" The app's Inbox has the same Reply, since both draw a message with one component; the owner was told so.

- **Where.** Reply stands under each message drawn whole, and under a question once it is answered. A question that still waits is answered as a question and nowhere else: words sent beside it would leave it open.
- **What the session gets** (the owner's ruling, 2026-12-31) is just the person's words. MAWS adds no time, quote or name, even for a subagent's message. Which message they answered belongs to the list, not to the session. The app and local page use the guarded send the Peers tool wakes a thread with (`src/services/peers/send.ts`); the hosted page signs the words for the session it showed. sminos still frames the delivery so the agent knows who spoke. The pages still read an older reply with the quote removed (`src/shared/messages/reply-words.ts`).
- **One press is one message.** The page gives each press a key, and the service keeps the reply under it before anything is sent. The same key again is answered with what became of the first. Where no answer came the box says so and keeps the words, and pressing Send again is safe.
- **What is claimed.** "You replied" once sminos has it, and nothing while it is on its way. Held, with sminos's reason, until the session runs again; one MAWS released is started for it, so that is no hold. "Your reply may not have arrived" where the send's end is not known. Where nothing was sent the box stays, with the words and why.
- **A reply that never arrived** (doperpowers#1050; the owner's pick, 2026-12-29: "Mark the reply itself "Not delivered""). sminos can give up on a reply it took: its attempts ran out, the session ended first, it waited too long, or the machine refused it. sminos lists each in `$SMINOS_HOME/undelivered/undelivered.json`, by its id or its press's key, and MAWS follows that file (`src/services/messages/undelivered.ts`; mawsd loads a released spine for it). The reply then reads "Your reply was not delivered", with why and Send again, which sends the same words as a new reply. Its message is unread again wherever its session stands, until the person has seen it in a list or answered it anew; a look at the session does not clear it, since nothing there says so. A hand-over nothing answered is not listed and stays as it was. It is told as `unsure` with `undelivered`, so a reader of an earlier build says it may not have arrived.
- **A reply reads the message it answers and no other** [binding]. A prompt typed in the session reads all that was said before it. A human message delivered through sminos is a prompt too, but no evidence that the person saw the session. The guarded send comes as `[sminos message from human id=…]`, the hosted press as `[sminos chat … from human → @you]`. Other human sends can look the same, so none of these moves the read mark. The terminal composer's direct bridge delivery carries no such frame. The transcript reader keeps the id of each framed human arrival before the mapping drops the frame, even when the words wait for a later wake. Where the supervisor or a hook kept the frame in the text it reads it there. The old quoted form still counts either way.
- **What stood before it** (`PersonFacts.repliedAfter`) is the newest other prompt or the person's last presence at the terminal, in transcript order. That time stands in the unread rule (`spokeAt`). Where the reading does not reach it, the time the service kept with the reply does. The list knows which message to mark by the reply's own record. In the app's sidebar the session goes back to Working, as after any word to it.

Weighed and lost for the local page: the hosted store's reply door (`sminos words act`), which takes only a press a device signed, and the app's `session.send`, which reaches the sessions MAWS runs alone. A first form told a reply by the id sminos gave it and kept the time before it at the press alone; the review found three ways past that (words that waited for the bridge's wake, a prompt typed while a reply was held, a send whose id was never known), and all three are the transcript's order.

Not in it: images, a reply to a session of another Mac (the page lists none), and a draft kept across a reload of the page.

## The parts

- `src/shared/messages/model.ts`: the shapes the page is answered, and the unread rule as one pure function.
- `src/services/messages/service.ts`: `overview()`, `project(id, {unread, before})`, `read(project, …)`, `reply(…)` and `open(session)` over the index (counted again only when the journal or the index moved), on the spine's root as `messages`, in process as `taskBoard` is.
- `src/mawsd/sheet-page/`: `messages-access.ts` and `messages-routes.ts`; routes that meet the page's three checks in their order: `/messages` and under it (the shell), `GET /api/messages`, `GET /api/messages/project/<id>`, `POST /api/messages/read`, `POST /api/messages/reply`, `POST /api/messages/open`. The reads refuse another's Origin, the writes require the page's, all the data routes require the credential, and each write asks again that the browser is paired once its body has come. Answers are JSON alone, so the fourth rule holds with nothing added.
- `apps/sheet-page/src/messages/`: the store and the view.
- `attention.showAsked`, one event of the spine to this machine's own app, which brings its window forward and shows the session by the road a pressed notification takes.

**The page's clock.** The tab reads the overview every five seconds while Messages is on screen and the document is visible, as the board's tab reads its own, and a project again only when the overview says it moved. The live connection's protocol does not change.

## What it does not do

No push or sound, no search, no other Mac's sessions.

## Acceptance

1. On the owner's data the list and its counts appear within a second of opening, and a project's messages likewise.
2. A message read on the page is gone from the app's list for that session; reading a session's last unread message on the page takes the session out of the app's Attention, unless it said something the page does not hold.
3. Showing a session in the app clears its messages on the page within five seconds.
4. Of three unread messages of one session, reading the newest alone leaves the other two unread on both surfaces, across a restart of `mawsd`; a plain answer the page never showed stays unread in the app whatever was read here.
5. A request to any of the data routes with no credential, another Host or another Origin is refused. A message holding `<script>`, an `<img>` and a `javascript:` link draws text.
6. A reply sent from the page is in the session's conversation as the person's words without a quote, and stands under that message on the page across a reload. The session's other unread messages stay unread on both surfaces once the transcript holds the reply. A reply that is refused leaves the words in the box.
