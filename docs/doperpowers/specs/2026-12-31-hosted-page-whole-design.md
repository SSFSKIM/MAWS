# The hosted page does what the local page does

The hosted site (Fleet Web) becomes the one page the owner opens for questions, tasks and messages. The lines a terminal session draws link to it, and nothing on the local page is missing there. The local page (`apps/sheet-page/`) stays as what a Mac shows without internet, a hub or a sign-in.

**The owner's words** (2026-12-31), beside a terminal's line `2 tasks for the human · http://sheet.localhost:47590/tasks`: "can we switch this link to [the hosted site]? can hosted fleet page replacing all of what local web is doing?"

**Builds on:** the hosted store (`2026-12-03-hosted-store-design.md`), the hosted Messages page (`2026-12-27-hosted-messages-design.md`), Fleet Web's V6 (`apps/fleet-web/CLAUDE.md`), and the registrations a terminal session finds a page by (sminos's X4: `src/mawsd/sheet-page/registration.ts`, `board-registration.ts`).

**Verification:** one architectural review of this document; each phase lands as its own PR with `doperpowers:review-code` at high, since every phase changes what the origin runs or what leaves a Mac.

## Progress

- [x] (2026-12-31) The two pages compared at master `cac6b41e58`; this document written.
- [x] (2026-12-31) Phase 1: links, and tasks whole. Built with what the architectural review of this document changed in sections 1 and 2; the pull request holds its checks. Acceptance 1 and 2 against a real hub and a deployed site wait for the deploy section 5 names.
- [x] (2026-12-31) Phase 2: questions whole. The closed questions' kind on the Mac, and on the site previous questions, recordings, the outline, the session's name, scaled pictures, drafts over a reload and the tab's count.
- [x] (2026-12-31) The architectural review and the owner's two answers folded in: closed questions are a kind of their own, kept 14 days; a message's file goes when it is opened.
- [x] (2026-12-31) Phase 3: a message's files. The records are a kind of their own, `message-file` (`src/shared/inbox-store/file.ts`), which a Mac that knows the act lists and an older one does not; the press stays `inbox`'s. The pull request holds its checks; a real Mac against a deployed site waits for the deploy section 5 names.
- [x] (2027-01-01) Tried on the live site with a real Mac, both at `191b1ff1c9`. Seen to work: the board's line in a terminal on each Mac and a sheet's line on one, naming the site; a picture on a comment and a video on a Done, both delivered; a task's linked Markdown file; Dismiss of a task and of a question; a choice taken back; a draft over a reload; an answer delivered, then shown among the previous questions with its picture and text; an open question's video, played and sought; a message's Markdown file and picture, about four seconds each. Not tried there, and resting on the tests: the ten minutes after a lost link, the 14 days, a draft gone at a sign-out, a Mac that is away, and the refusals of acceptance 7.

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

- **Previous questions [binding].** The hub keeps a closed question for 14 days from when it closed (the owner's answer of 2026-12-31: "yes, for 14 days"; it changes F2 of the hosted store design for closed questions alone). What goes: the question as it was asked, how it closed, the answer in the owner's words, and the pictures of both. The first sync sends those closed in the last 14 days. Who may read one is the open sheet's rule, judged by the same evidence.
- **Each closed question is a record of its own, of a kind of its own [binding: a wire format between builds].** The `question` record's body gains no member and holds open work only; its envelope names an open question's videos beside its other files, as the hosted store's section 10a binds, which a reader of any build takes. *Why:* the hub erases a whole record at its lapse, so one record cannot keep an open question and let a closed one go; a record waits for all its files, so a lost old picture would hold back an open question; and an installed page refuses a `question` record with a member it does not know, open questions with it. A record of its own lapses on the hub at its own time with the Mac asleep, and its kind has its own bound of 2,500, past which the oldest are left out and the page says older ones are on the Mac.
- A closed question raises no notice, enters no count and never makes a sheet look as if it waits. A sheet with only closed questions opens at its address, and is listed below the open ones, folded. A picture that cannot be had leaves its question readable, without it. The known exception of a notice that pairs a waiting question with a newer closed one (hosted store design, about line 301) stands as it is.
- **Videos** of an open question play there in the same tile and player (MAWS #1143), read in ranges, for as long as the question is open, at the store's 64 MiB a file. One the hub does not hold says to watch it on ‹Mac›. A closed question's video is nowhere: sminos lets its bytes go when its question closes, so the site says what the local page says, that a recording is kept only while its question is open.
- **Sheets of ended sessions stay on their Mac.** Once the endpoint holds no record of a session, nothing says for certain who may read its sheet, and a missing record is no authority to widen that. The site says so where such a sheet's address is opened. Nobody is left to read an answer there.
- **The rest of the sheet:** the session's title in the bar, whether it runs, the outline of a sheet's open questions on a wide window, a pasted picture scaled down before it is sent. Whether a session runs is said only where its Mac syncs the `session` kind (Fleet View's), which is off by default (`FLEET_STORE_DEFAULT_ON`): the site says nothing of it elsewhere, and this design does not switch that kind on.
- **Drafts** of an answer, a reply and a comment survive a reload, kept by the browser for this site and identity, and are dropped at sign-out or when the identity changes. The copy of what the Macs sent stays in memory only.
- **The tab's title** counts what waits, as the local page's does.
- **The list holds what still needs the person** (the owner's words of 2027-01-02: "some questions are answered or dismissed but aren't going away"). A question leaves it, the tab's count and the bar's from the moment the hub has the press, and comes back where that press is refused, goes stale or is given up; one whose press may not have arrived stays. What the page reads is in one place (`summaryUnder`), by the same rule the cards are drawn by. A sheet with nothing left for the person stands in the folded list. What its session has not picked up yet says so and stays there for as long as it has not, since the record gives a waiting dismissal no time; the 14 days count from when it closes.
- **Dismiss on a row** sends the card's own dismissal for each open question of it, in one press bounded by what was drawn; several take a second press to confirm. It tells the session nothing. The local page has the same rule and button, and folds what is settled under its own list.
- No heading says a session runs where nothing says it does. Its row stands first, under none.
- **A change is read as soon as it is told.** The copy reads a machine's index again once the last one's records are in. It used to wait for the answers of every press the index named, a week of them at each start, and read one kind after another, so a question's change could stand behind them (found 2027-01-02, when two answered questions stood on the list for 30 to 60 seconds; that this alone held those two is not proven).

Questions asked through the older tool are not on the site. A session asks through it where no page suits it: one over SSH, or one started while MAWS was not running. MAWS and the terminal answer those. Counted here as a known gap, to look at again if the owner meets it.

## 4. A message's files [binding: the owner's answer of 2026-12-31, "Fetch it when I open it"]

A message links files anywhere on its Mac, code and private notes among them, so nothing goes up until the owner opens one. *Weighed and lost:* sending every linked picture and video with its message, which would keep them at the hub for 30 days unasked.

- Opening a link sends a press of the `inbox` kind that names the message by its stable name and the link as the message holds it. It never carries a path the browser made up.
- The Mac answers only where, at that moment: the signer owns the machine; the message is one it still shows; the message holds exactly that link; and the press is at most two minutes old. An older one is refused and never waits for a sleeping Mac: a file that changed long after the tap must not go up. While the Mac is away the page says so within 15 seconds and leaves no press behind.
- One press sends one file, the bytes as they are then, checked by the local page's rules for what a file is. A press handed again after a crash sends no second version.
- The file is a record of its own that lapses one hour after it was sent, so the hub is rid of the bytes within about a day of the last reading, and at the message's own lapse at the latest. At most 64 MiB; a larger file says to open it on ‹Mac›.
- It is drawn as section 2 draws a task's file, under V6.

## 5. Phases

1. Sections 1 and 2.
2. Section 3. The closed questions' kind comes first: the `question` record's body does not change, so an older page and a newer Mac, and the reverse, read each other as before.
3. Section 4, after phases 1 and 2.

A build of the site from master waits for a hub deploy that goes first (the RW10 and RW11 work); another session holds that deploy. Landing does not wait for it.

## Acceptance

1. On a Mac whose store link names a site, a session with an open task and an open question draws both lines with the site's addresses, and each opens the right place there. An idle link and one lost for less than ten minutes change neither. With the link gone for ten minutes both name the local page again; with one kind switched off, that kind's line does at once and the other's stays.
2. On the site: a task is commented with a picture and closed with a video, both arriving in the session's delivery; a linked Markdown file opens; Dismiss closes a task and no session is told.
3. A question answered yesterday shows on the site with its answer and pictures, for a sheet with nothing open; no notice is raised for it and no count includes it. One closed 14 days ago is gone from the hub with its Mac asleep, while an open question of the same sheet stays. A closed question whose picture is missing still shows, and holds nothing else back.
4. An open question's video plays on the site and seeks.
5. A draft survives a reload and is gone after a sign-out.
6. A Mac on the build before a phase and a page after it, and the reverse, both work as they did.
7. A picture and a Markdown file linked in a message open from the site. Refused: a link the message does not hold, a press older than two minutes, a signer who does not own the machine.

## Outcomes & Retrospective

**Phase 2** (2026-12-31). Section 3 stands as built, with no change to the hub or its protocol: a kind is its records' name. Three things were learnt.

- *An open question's video needed no new wire.* It is one more entry of the `question` record's envelope. The page of the build before this phase, run against a record made by this one, takes it, draws the question and signs an answer to it; the projection's number is in the Mac's stamp alone and never sent.
- *A closed question's video is on no machine*, since sminos lets its bytes go at the closing, so the first draft's "it is on ‹Mac›" was untrue and is gone.
- *What says older questions are on the Mac* is the numbers themselves: sminos skips none, so one missing below the newest is one the hub no longer keeps. The wire says nothing of it, and a Mac of an earlier build, which sends no closed questions, reads the same way.

A page older than this phase reads every closed question at its start, since it knows no kind to read later. It draws none of them, and the site and the Macs move on their own times, so this lasts until the site is deployed.

**On the live site** (2027-01-01). Two things outside this document stood in the way of its purpose.

- *A browser the links open in must be signed in to the site.* The owner's phone was; the Mac's default browser was not, so a terminal's link opened the pairing screen there until the owner signed it in with a passkey.
- *A question's video depends on the engine's build.* sminos takes one only on a build its probe was run on, and the engine had moved on to one it was not, so no session could ask with a video until sminos 1.166.11.
