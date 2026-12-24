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
- Words are drawn by the app's own Markdown. Bold italics (an ask of the owner) are tinted. HTML in a message is its text, an image its words, a path its plain name, and only `http` and `https` links lead anywhere.

## Where the messages come from

The spine's **project channel journal** (`src/services/channel/journal.ts`, the index's `channel_entries`), read in process. It holds the to-human entries of every session on this Mac, terminal and MAWS-run, per sminos project, for 30 days and 2,000 entries a project. sminos's hook writes each to its host store and the endpoint hands it on.

Checked on the owner's Mac on 2026-12-24 for everything since 2026-12-12: each of the 5,000 or so host events in sminos's store is in the journal, the question sheet's under its own key.

Weighed and lost: running `sminos chat <project> --host --json` (5 s a project on this Mac, and there are 158 projects), and reading sminos's files (a second reader of a store another plugin owns, with its own watch and memory, for the same rows). The journal is one indexed query. Its cost is that a Mac with no enrolled endpoint has no terminal session's messages there; the owner's are enrolled, and the page's empty state says nothing false on one that is not.

**One Mac.** Since the endpoint cutover each Mac keeps its own sessions' messages (sminos's `HOST_STORE`), so this page shows this Mac's, as the sheet and the overview do. The mini's sessions sent about 50 messages in the last week, this Mac's about 2,200. The other Mac's own page shows its own.

**The journal gains one column, `call`** (`channel_entries.call`, an added column): the host event's `src` where it is a tool call's id. Two things need it: an answer names its question by it, and the app's own list of what a session said knows a message by it. An entry recorded before the column gets it when sminos sends its last 50 again. It is not part of `HostEntry` and never leaves the machine.

## One read state

There is one read state, the session record's, which the app already has: the person's last look (`lastSeen.at`), and the facts of the transcript (their newest prompt, their presence at its terminal). The page adds to it the one thing it lacks, a message read before an older one of the same session.

**Unread**, for an entry of session S that is a message or a question, said within the last three days (the app's own `QUIET_MS`, past which it puts a quiet session away):

1. S is not archived and has a record in the index;
2. it was said after the person's last look at S, their newest prompt and their last presence, whichever is latest;
3. it is not among the messages read ahead (below);
4. a question: it is not answered. A message: **the app, too, holds S to have something unread** (`lastWord(person).at` is later than that look). The journal's time is sminos's, seconds and at worst minutes after the message was said, so a message read live in the app can be stamped after the look; the app's fact, timed by the transcript, settles that.

**Reading on the page** writes the same record:

- While S keeps an unread entry, the ones read are kept on the record as `readAhead` (their call ids, or the entry's origin where it has none).
- Once none is left, `lastSeen.at` moves to the newest entry's time, `readAhead` empties, and the app's `unread` flag clears if the session's last word is no later. Every surface of the app that reads the look (the sidebar's place, the Projects page, the notifier, the phone) then holds it read with no code of its own.
- The look never moves while something older is unread, never backwards, and never to "now": a message that arrives while the owner reads stays unread.

**Reading in the app** moves the look, as today, and the page follows it at its next read.

The app's list of what a session said (`projects/unread.ts`) leaves out the messages in `readAhead`. `SessionRecord.readAhead` is an optional field, additive on the wire.

What stays apart, by design: a turn's plain final answer counts as something said in the app and is not on this page, whose source holds messages and questions alone. Such a session can be read here and still be unread there, for those words.

## The parts

- `src/shared/messages/model.ts`: the shapes the page is answered, and the unread rule as one pure function.
- `src/services/messages/service.ts`: `overview()`, `project(id, {unread, before})`, `read(project, …)` and `open(session)` over the index, on the spine's root as `messages`, in process as `taskBoard` is.
- `src/mawsd/sheet-page/`: `messages-access.ts` and `messages-routes.ts`; five routes that meet the page's three checks in their order: `/messages` and under it (the shell), `GET /api/messages`, `GET /api/messages/project/<id>`, `POST /api/messages/read`, `POST /api/messages/open`. The reads refuse another's Origin, the writes require the page's, all four data routes require the credential, and each write asks again that the browser is paired once its body has come. Answers are JSON alone, so the fourth rule holds with nothing added.
- `apps/sheet-page/src/messages/`: the store and the view.
- `messages.openSession`, one machine event to this machine's own app, which brings its window forward and shows the session by the road a pressed notification takes.

**The page's clock.** The tab reads the overview every five seconds while Messages is on screen and the document is visible, as the board's tab reads its own, and a project again only when the overview says it moved. The live connection's protocol does not change.

## What it does not do

No reply from the page (the owner opens the session, or answers a question on its sheet), no push or sound, no search, no other Mac's sessions.

## Acceptance

1. On the owner's data the list and its counts appear within a second of opening, and a project's messages likewise.
2. A message read on the page is gone from the app's list for that session; reading a session's last unread message on the page takes the session out of the app's Attention, unless it said something the page does not hold.
3. Showing a session in the app clears its messages on the page within five seconds.
4. Of three unread messages of one session, reading the newest alone leaves the other two unread on both surfaces, across a restart of `mawsd`.
5. A request to any of the data routes with no credential, another Host or another Origin is refused. A message holding `<script>`, an `<img>` and a `javascript:` link draws text.
