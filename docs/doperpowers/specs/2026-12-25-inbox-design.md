# The Inbox

One page of the app for everything the sessions say to the person and want from them: messages, questions and tasks, by project. It takes the place of the Tasks page.

**The owner's words** (2026-12-25): "on MAWS -- can we replace 'Task' with task/question sheet/messages ?" Of the drawing (`mockups/inbox/inbox.html`, dark theme, 1380 × 860; its texts are made up): "build it that way, looks good", and "Build it" over three separate tabs.

**What it is for.** Some forty sessions run at once. What they tell the person lies in forty transcripts, their questions on forty sheets, their tasks on a board. The person should be able to open one place, see per project what waits for them, settle it there, and then read what is new, without opening a session. The worst things it can do are to lose a message to a wrong read mark, and to hide something that waits.

## What the person gets [binding]

1. **The sidebar's row "Inbox"** stands where Tasks stood, with two numbers: in the warning tone what waits for them, and in the accent's pill the unread messages. A number that is 0 is not drawn.
2. **The projects** are at the left, "All projects" first, then each with something in it, those with something waiting or unread first and named in the stronger weight, the rest muted with the age of their last word. Each has the same two numbers.
3. **One project's list** (or all projects'), under a bar with its name, the kinds **All, Messages, Questions, Tasks** with their counts, and "Mark all read".
   - **Waiting for you** is on top: open questions, open tasks, and sessions stopped at something only they can settle in the session (a permission, a plan, a question no sheet holds). What holds a session up comes first, oldest first; then the rest, oldest first. A task they deferred is not among them until its time.
   - A question is answered there, with everything its card has on the sheet (choices, previews, own words, images, Send). A task has its title, its class when blocking, Open and Done; Open shows its whole card, as the board does. A session stopped at a permission is one line that opens the session at it.
   - **Messages** follow, unread first and whole, then those already read, one line each that opens in place, newest first within each. In "All projects" each item also names its project.
4. **Nothing the Tasks page could do is lost.** With Tasks chosen the list is the board as it is today: closed tasks, deferral, comments, attachments, links, the other Macs' tasks and what their copies say of themselves.
5. **One read state.** A message is read when its end has been on screen for a second with the window in front, by the rule and the marks of the Messages page (`2026-12-24-messages-page-design.md`). Reading in one place clears the other, and the sidebar's Needs attention. A message keeps its place when it becomes read, so nothing moves under the eyes. The web page stays as it is.
6. **It is a page like the others:** beside the sidebar, or as a tab beside a chat (`src/renderer/src/pages`). Narrow, the projects give way to the list with a way back, as the board's list does to its card.
7. Everything that led to a task still does: the notices, the side cards' "Tasks for you", a line of Needs you, a transcript's link. Each opens the Inbox at that task's card.

The words on it are plain and few. When nothing waits and nothing is unread it says so in one line.

## Contracts [binding]

- **The stored layout.** A layout an older build wrote, with the `taskBoard` page open, chosen or as a tab, opens as the Inbox at the same task. An older build that meets a newer layout must not fail on it: check how the layout's reader treats a kind it does not know before choosing between a new kind and the old one kept under a new name. Prefer keeping the stored kind when that is what is safe.
- **The messages reach the window over IPC** from the service that answers the web page (`src/services/messages/service.ts`), in this machine's spine, so there is one rule and one count. New commands are a wire minor above ours (105 now), with grades as the board's and the sheet's have. "All projects" is asked as one list with its own paging, not stitched together in the window from one read a project.
- **One view of a message.** The Messages page's view (`apps/sheet-page/src/messages/MessagesView.tsx`) and the app's draw a message with the same component, moved under `src/renderer/src` where the page already takes its Markdown from. The session `messages-page` (`@ebb30c31-6f6e-414d-9a40-c7be37616d06/33b04172`) is changing that view now (file links, videos) on master: agree the move with it, and take its work through a merge of master rather than copying it.
- **The sheet's and the board's own parts are used, not rewritten:** a question's card, drafts, attempts and Send are `src/renderer/src/sheet` over the window's sheet store, so a draft begun in the Inbox is on the session's sheet and the other way round. A Send there is a Send of that session's sheet, with its rules.
- **Which project something belongs to** has one answer for all three kinds, so that a session's question, task and message stand under one name. Messages and tasks carry sminos's project; find how the app already joins a session to it (`src/services/channel/register.ts`, the org-project join) and use that. What cannot be joined stands under "No project", never nowhere.

## Behaviour that is easy to get wrong

- The counts must equal what the lists show. The sidebar's row is drawn all the time, on a Mac where some two transcripts change every second: its numbers come from stores that change only when a count does, and it must not make the sidebar draw again otherwise. (A separate piece of work is bringing the window's idle cost down from 40% of a core.)
- The task board's switch may be off, and a Mac may hold no sheet and no journal. The Inbox is then the rest. It is offered always, as messages need no switch.
- Another Mac's tasks and questions are shown as its copy or its link allows, named by its Mac; its messages are not (each Mac keeps its own), and the page does not claim otherwise.
- A failed read says so and tries again. It never reads as "nothing waits".
- An item settled elsewhere while it is on screen leaves without moving what the person is typing in or reading.

## Not in it

No search, no change to the web page, no change to the Overview or to what Needs attention holds.

Since 2026-12-26 a message is answered here as on the Messages page (`2026-12-24-messages-page-design.md`, "Replying").

## Left to execution

How the stores are cut, the module's folder, the paging sizes, how a kind's choice is remembered, the motion of an item leaving, and the exact words, in the voice of the pages beside it.

## Acceptance

1. With seeded projects holding open questions, blocking and other tasks, a waiting permission and read and unread messages, the row, the projects and the list show the counts and the order above, in light and dark, as a page and as a tab, wide and at 380 px.
2. Answering a question there reaches the session as an answer from its sheet does; a draft begun in one is in the other. Done on a task closes it as on the board. The permission's line opens the session at its request.
3. A message read in the Inbox is read on the web page and leaves Needs attention by the same rule, and one read on the web page is read in the Inbox within five seconds.
4. A layout saved with the Tasks page chosen, as a page and as a tab, opens as the Inbox at its task.
5. With the board's switch off, and with no messages service answering, the page shows the rest and says what it could not read.
6. Everything the Tasks page's own scenes check still holds under Tasks.

Verification: one architectural read of this document, and `doperpowers:review-code` at high on the finished branch. Tests keep to the repository's rule: a case that alone catches a realistic defect; no snapshots, no wording checks.

## Progress

- [x] Design drawn and approved (2026-12-25).
- [x] Built (2026-12-25), on `ux-inbox`.
- [x] The web page's messages drawn by the shared component (2026-12-25), after #1274 landed.

## After the first days (2026-12-25, for Staging 14)

With the owner's real work in it, 16 of the 20 waiting things were tasks that hold nothing up, some two weeks old, and the first message lay some 15 cards down. The owner was told of the change in these terms.

- **All is ordered and folded.** Blocking tasks first, then questions and stopped sessions, each the longest wait first; then the tasks that hold nothing up, the newest first: three of them, and one line, "Show 13 more tasks", that opens the rest in place for as long as the list stands. One alone is never behind the line. One that comes while the list stands puts none behind it, and the counts count everything. One project's All does the same; Questions and the board do not change.
- **A question asked another way than on the sheet is answered in place**, with the local page's card (`2026-12-25-other-questions-design.md`): one a session asked with the older tool, and one of a session MAWS runs, whose answer takes the road of the form in its chat. It counts its questions. Its draft and its delivery are the attention store's, which that form uses too, so they are one draft (where one answer takes a choice, that form's Other stands in the choice's place, and it shows the words alone); the page's own store (`apps/sheet-page/src/asks.ts`) stays the page's, which has no such store. One that only its terminal can take stays the line that opens the session.
- **2026-12-26. What became of an answer** is kept in the attention store with the draft, by the request, when it was raised and its call. A Send that joins one already out gives no new words; a Retry in chat gives the words it kept. The card says what is known of those words alone: taken, not sent, or perhaps taken. A refusal cannot rule out an earlier answer, nor a settlement prove one. A question seen waiting again puts its answer in doubt. Other words stay readable as not sent, even where the terminal’s dialog takes the question’s place, never copied into it. Within the window the store keeps waiting questions and writes in flight, plus the last 128 other questions worked on, not a history.
- **2026-12-26. A question told in a message** is never answered in the message. Its choices are a plain list there, without the frames that made them look like buttons, on the web page too. Under All the line below them leads to its card above; with Messages alone chosen, to its card under Questions, which stays at the top of that list while the cards over it are read and grow.
- **Tasks with none chosen** says "Select a task to read it", in the card's place, on the local page too.

## Outcomes & Retrospective

Built as drawn: `src/renderer/src/inbox` (the row, the page, one store for what waits and one for the messages), `src/renderer/src/messages` (one message, and when it is read), and `messages.*` on the wire (106) over the service the Messages page uses. The stored kind stays `taskBoard`, which an older build reads; the project and the kind are how the page is left, kept in a tab.

What the drawing and this document left open, as it was settled:

- What waits is counted by question and by task, so a card with two questions counts two, and all of a sheet's questions stand in one card with the sheet's one Send. Sessions stopped at a permission, a plan or their terminal stand under Questions.
- A message is filed by sminos's project where a folder of the app is that project, else by its session's own folder. sminos has one project for all folders that are no repository, and filed by it a session's message and question stood apart. A task that names no known project goes by its session.
- Requests that only an offline Mac could take are said in one line and not counted.
- What is settled keeps its place, dimmed, until it is out of sight; what comes meanwhile never goes above what is being typed in.
- The board stands list and card side by side from 680 px of its own width, not 900, since the projects take 216 px beside it.
- The counts are read again every ten seconds, five with the list open. A told message has no event a window may hear.
- A file a message links opens beside the chat of the session that said it, as from the chat, a path within that session's folder too; the web page keeps its own reader. Both draw a message with `src/renderer/src/messages/Message.tsx`, so on the web page too the name over a message already read is dimmed.

What the work taught: the preload refuses a window any event that is main's alone and throws, so one such subscription kept the whole app from drawing, and no test with a permissive client saw it. The test client now refuses the same names. And a count and the list under it agree only if one function files both: two had grown here, for tasks, and the review found the case where they differed.
