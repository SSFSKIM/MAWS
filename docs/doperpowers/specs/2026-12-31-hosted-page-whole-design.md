# The hosted page does what the local page does

The hosted site (Fleet Web) becomes the one page the owner opens for questions, tasks and messages. The lines a terminal session draws link to it, and nothing on the local page is missing there. The local page (`apps/sheet-page/`) stays as what a Mac shows without internet, a hub or a sign-in.

**The owner's words** (2026-12-31), beside a terminal's line `2 tasks for the human · http://sheet.localhost:47590/tasks`: "can we switch this link to [the hosted site]? can hosted fleet page replacing all of what local web is doing?"

**Builds on:** the hosted store (`2026-12-03-hosted-store-design.md`), the hosted Messages page (`2026-12-27-hosted-messages-design.md`), Fleet Web's V6 (`apps/fleet-web/CLAUDE.md`), and the registrations a terminal session finds a page by (sminos's X4: `src/mawsd/sheet-page/registration.ts`, `board-registration.ts`).

**Verification:** one architectural review of this document; each phase lands as its own PR with `doperpowers:review-code` at high, since every phase changes what the origin runs or what leaves a Mac.

## Progress

- [x] (2026-12-31) The two pages compared at master `cac6b41e58`; this document written.
- [x] (2026-12-31) Phase 1: links, and tasks whole. Built with what the architectural review of this document changed in sections 1 and 2; the pull request holds its checks. Acceptance 1 and 2 against a real hub and a deployed site wait for the deploy section 5 names.
- [ ] Phase 2: questions whole.
- [x] (2026-12-31) Phase 3: a message's files. The records are a kind of their own, `message-file` (`src/shared/inbox-store/file.ts`), which a Mac that knows the act lists and an older one does not; the press stays `inbox`'s. The pull request holds its checks; a real Mac against a deployed site waits for the deploy section 5 names.

## 1. The links [binding]

- `mawsd` names the hosted page in the registrations it already writes, and sminos is not changed: the board's is `https://<site>/tasks`, the sheet's `https://<site>/machines/<ref>`, to which sminos adds `/s/<session>`. Both are addresses the site routes today.
- The site is the one the hub names on the store link (`StoreAskFrame.sites`, held by `StoreEngine`); the first, where there are several. MAWS writes no host in the repository or in a setting, and on disk in the two registrations alone; sminos copies the address it chose into its sessions' status files. *Why the hub's:* it is the only source that is right on every machine and moves with a deploy. *Weighed and lost:* an address set by hand on each Mac in sminos, which would outlive the site and say nothing of whether this Mac syncs.
- A registration names the site only while this Mac syncs that kind (`task` for the board, `question` for the sheet), judged apart. Otherwise it names the local page as today. So a link never leads to a page that has nothing of this Mac. One session's sheet can still be missing there (section 3's ended sessions, until phase 2): its page says that the questions may be on that Mac alone.
- A link that drops for a moment does not change the line. A kind's site stands for ten minutes from the moment the link it synced on is lost, through the next link's first list, then the local page returns. The hub names its sites once a link and not again while nothing happens, so an idle link is no loss, however long. The ten minutes belong to one kind and one enrollment: a kind switched off, a site the hub no longer names, another enrollment and a Mac its org no longer lists bring the local address back at once. They are kept in memory, so a `mawsd` that starts again names the local page until its link is up.
- `reach` says `remote` where the address is the site's. sminos gives the board's line to a session over SSH then; it gives no session over SSH a sheet by this registration, whatever its `reach` (a version-1 one never suits there), so those sessions' sheet lines stay as they are.
- The local page's own server, pairing and addresses do not change, and MAWS's own windows open what they open now.

## 2. Tasks whole

- A picture or a video goes with Done, Decline and Comment, as on the local page and under its limits. The shared adapter does this already where a host says it takes files.
- A file a task links (text, Markdown, any other) opens there from the bytes the hub already holds, by the same viewer. V6 holds: it is drawn as text or by the page's own Markdown, never as HTML.
- **Dismiss** (close without telling the session) is there, silent as the owner ruled. It is a new act of the task press. A Mac on an older MAWS refuses it although its sminos could apply it, so the board's version says nothing of it. The Mac says so itself, in each task's record (`takesDismiss`, as `takesFiles` is said), and absent means no. A dismissal carries no file.
- A dismissed task leaves the count while its press waits and, once applied, until the copy shows the task past it; a refusal as stale, or a later reopen, counts it again. A dismissal makes no outcome and leaves the task's revision, which a reopen raises, so an open task past the receipt's revision was reopened.

## 3. Questions whole

- **Previous questions.** A sheet's closed questions of the last 30 days go to the hub with it: what was asked, how it closed, the answer in the owner's words, and the pictures of both. A sheet with nothing open but such a question is no longer left out. 30 days is what the owner approved for messages (2026-12-27), and it is counted from when each question closed. Whose they are and private sessions follow the open questions' rule.
- A closed question must not raise a notice, a count or a place in the list of open sheets. The list draws sheets with only closed questions folded below, as the local page's sheet draws its own.
- **Bounds.** The store takes 2,500 records a kind and 512 KiB a record. Open questions are never left out or cut for closed ones: closed ones give way first, oldest first, and the page says older ones are on the Mac.
- **Videos** play there in the same tile and player (MAWS #1143), read in ranges, with the store's 64 MiB bound a file; one past it says it is on the Mac.
- **Sheets of ended sessions.** The local page lists every sheet that has something on it. The hosted one leaves out a session whose record the endpoint lacks. It is sent, readable by the machine's owners alone, and cannot be answered where no session is left to read it.
- **The rest of the sheet:** the session's title in the bar, whether it is running, the outline of a sheet's open questions on a wide window, a sent answer's own pictures, a pasted picture scaled down before it is sent.
- **Drafts** of an answer, a reply and a comment survive a reload, kept by the browser for this site and dropped at sign-out or when the identity changes. The copy of what the Macs sent stays in memory only.
- **The tab's title** counts what waits, as the local page's does.

Questions asked through the older tool are left out on purpose: only sessions that started before 2026-12-24 still ask them, and MAWS and the terminal both answer them.

## 4. A message's files [binding]

A message links files anywhere on its Mac, code and private notes among them, and a Mac's sessions link hundreds a day. A file is fetched **when it is opened** (the owner, 2026-12-31: "Fetch it when I open it"): the page asks the Mac for that one file by a press that names the message and the link, never a path the browser makes up. The Mac checks that the message holds that link, sends the bytes for that machine's owners, and the hub drops them after a day. It needs the Mac awake. *Weighed and lost:* pictures and videos sent with the message and the rest when opened, which shows them while the Mac sleeps at the price of every linked picture lying at the hub for 30 days.

## 5. Phases

1. Sections 1 and 2.
2. Section 3. The record's change comes first, so an older page reads a newer Mac's record and the reverse.
3. Section 4.

A build of the site from master waits for a hub deploy that goes first (the RW10 and RW11 work); another session holds that deploy. Landing does not wait for it.

## Acceptance

1. On a Mac whose store link names a site, a session with an open task and an open question draws both lines with the site's addresses, and each opens the right place there. An idle link and one lost for less than ten minutes change neither. With the link gone for ten minutes both name the local page again; with one kind switched off, that kind's line does at once and the other's stays.
2. On the site: a task is commented with a picture and closed with a video, both arriving in the session's delivery; a linked Markdown file opens; Dismiss closes a task and no session is told.
3. A question answered yesterday shows on the site with its answer and pictures, for a sheet with nothing open; no notice is raised for it, and no count includes it.
4. A question's video plays on the site and seeks.
5. A draft survives a reload and is gone after a sign-out.
6. A Mac on the build before a phase and a page after it, and the reverse, both work as they did.
7. A picture linked in a message opens from the site, and a press that names a link the message does not hold is refused.
