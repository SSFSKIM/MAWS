# Pull requests in the app

Agents open pull requests; the owner decides on them. Today that means leaving for GitHub. After this change, a click on a pull request in a message opens it as a tab in that session, and a page lists the open ones of every project. Each answers one question first: **can this be merged, and if not, what is in the way?** From there the person merges it, comments, or hands the problem back to the session that opened it.

The approved drawing is [the clickable mockup](../../../mockups/pull-requests.html): it settles behavior, order and words. The app's own components, tokens and sizes settle the look. T3 Code (MIT; `~/t3code-src` at `origin/HEAD`) is the reference for how such acts behave; read its logic, and build on MAWS's own parts.

**Owner's rulings (2026-12-22).** Main use: "Pull requests my agents open"; "we don't read codes anymore … We no longer open full diff". The view may do "Everything T3 Code does". A comment asks each time whether it is for the session or for GitHub. A pull request opens "when I click the PRs that agents link on their transcript", as a tab in the session it belongs to, and a page in the left sidebar lists the open ones across projects. "Build it." This replaces, for pull requests only, the read-only ruling of 2026-11-13 (charter §8's source control entry: merges on GitHub) and takes up the inbox deferred on 2026-10-08. Staging, committing, pushing and opening a pull request by hand stay out. Record it in the charter's Decision Log.

**Not in this work**, as told to the owner: the AI-written code tour (in its place, since 2026-12-23, a short account in plain words on a press: “What changes” in [the right sidebar's design](2026-12-23-right-sidebar-design.md)), "viewed" ticks, stacked pull requests, saved filters, hosts other than GitHub, issues.

## Progress

- [x] (2026-12-22) Mockup approved by the owner.
- [x] (2026-12-22) Architectural review of this document: page and phases sound; nine findings on what GitHub really promises, on whose pull request it is, and on who may read. Folded in, two of them differently than proposed (merge when checks pass, and waking an idle session).
- [x] (2026-12-22) G1 — reading: one pull request, and the list.
- [x] (2026-12-22) G2 — acting: the pinned acts, the menu, several at once, “Tell the session about changes”; tried in the app over an invented GitHub, and reviewed (xhigh, one round of fixes).
- [x] (2026-12-23) G3 — in a session: the tab, links in messages, the row's mark, the side card's line; on top of `ux-session-tabs`.
- [x] (2026-12-23) Review, checks on GitHub, pictures, for all three ([the report](2026-12-22-pull-requests-report.md)). Left: a read-only try against real pull requests in the staging app.

## Binding

1. **The verdict is GitHub's.** Whether a merge is possible, which checks are required, conflicts, and which merge methods a repository allows come from GitHub's own answer for the shown commit, never from a guess by MAWS. While GitHub is still working it out, the view says so and offers no merge. A failing check that is not required is shown as failing and does not block. An answer that is partial (a page not read, a repository refused, the allowance spent) is shown as partial and never as ready, and every act reads the verdict afresh first. MAWS never uses an administrator's bypass, and shows a refusal in GitHub's words.
2. **An act applies to what was shown.** A merge, an approval or a request for changes carries the commit on screen, and GitHub refuses it if the head has moved. New commits do not replace what is on screen by themselves: a bar says how many arrived, and until it is used nothing can be merged or approved.

   GitHub enforces this for a merge, by the expected head. It does not for a review: that is checked first, submitted against the shown commit, read back, and reported as it turned out, including “it landed on the previous commit”. GitHub refuses approving or requesting changes on one's own pull request, which is the usual case here since agents use the owner's login, so those are offered only where they can work. “Merge when checks pass” is the one exception, on purpose: it is GitHub's own standing request, it covers commits pushed later (the session's fix for a failing check is what the person is waiting for), and its question says so in those words. The view then tells armed, queued and merged apart, says how many commits came since, and offers to call it off.
3. **Only the person acts.** Every change to GitHub comes from their own press in this view. No agent, mod, link, plugin pane or text in a pull request can cause one, and the commands behind them are refused to every caller but the app's own registered page. The same holds for reading, from G1 on, since the login can read every private repository: neither is offered to another machine, a web client, a plugin pane, a mod or an agent's tool. The commands are typed operations on a repository and number; the page cannot pass a query, a path or a flag, and text reaches `gh` as data on its input, never as an argument it would interpret (`-F` reads files). A merge (one or several) and closing several ask once, naming what will happen. A question about several freezes its list (repository and number, commit, base, method) and is good for one use: each is checked again in turn, one that changed is skipped, none joins late, and every one ends as done, refused, skipped, not known or not tried. Everything else happens at once and can be undone where GitHub allows it. An answer that never came is “not known”, is read again, and is never sent twice by itself.
4. **Text on GitHub is written by strangers.** Titles, descriptions, comments, check names and logs are drawn as inert Markdown: no scripts, no live HTML, no remote loads by the page. Pictures are fetched for the page by the service under a rule of their own in the network door (`src/shared/net/egress.ts`): named GitHub picture routes, no credentials, no redirects off them, limits on size and type. Any other, a private one included, is a labelled place with a link to GitHub. Anything of it that goes to an agent is put in that session's message box for the person to send, marked as quoted material and not as instructions, and never sent by itself.
5. **The sign-in is `gh`'s.** Reads and acts run through the `gh` on this Mac with its login. MAWS asks for no token, stores none, prints none, and its own network door stays as it is. Without `gh`, or signed out, or with an account that cannot see the repository, the view says which and what to do, as Source control does today.
6. **Bounded reading.** The list is read in batches (one for a usual list, continued a bounded number of times when it is longer), never one request per pull request; what the list cannot carry, such as which checks are required, is read for the rows that turn on it. Only what is on screen refreshes, about once a minute, sooner after an act or a push MAWS knows about. The marks on session rows are on screen with the session list: while one of its sessions opened a pull request that is not merged, the state of all of those is asked for in one small request every five minutes (2026-12-23). Reading stops on its own while little of the hourly allowance is left, and says so. What was last read stays on screen with its age when a read fails.
7. **Which session a pull request belongs to** is a kept fact: the session whose engine reported *creating* it, kept by the host that saw the report, each creation on its own, by repository, number, machine and session. The engine's word also covers checkouts, pushes, edits and merges, and its status keeps only the latest, so neither the last report nor that field is enough. Without a creation, an exact and only match of the head repository and branch with one session's is offered as a suggestion; where there is none or several, “Send to session” asks which. A link an agent merely mentions makes no claim. The fact outlives the branch and the session's archive.

## What it shows

**One pull request**, top to bottom: state, repository and number; title; author's session (a link to it), commit, age. Then the gate: checks, conflicts, what a review still asks, unsettled comments, each with its way forward ("Send to session", "Read"), and the merge control with the methods the repository allows and "Merge when checks pass". Then Overview (the description, with pictures), Conversation (comments, review verdicts and line comments in order; settled ones folded), Checks (each with its log's end and a link), Files (a plain list with sizes; one opens in place, through Review's own file view; nothing opens a whole diff by itself). At the foot, one box with two equal buttons: "Send to session" and "Post on GitHub". A reply under a comment has the same two.

**Its menu:** edit title and description, labels, reviewers, base branch, approve or request changes, draft or ready, open in a new worktree (a new session there; only where the repository is already on this Mac, at the shown commit, and for work from a fork only after the trust question has been answered for that work, since a worktree would otherwise inherit its repository's trust and run the contributor's hooks and settings), tell the session about changes, close or reopen, copy link, open on GitHub.

**Tell the session about changes** is off until switched on for that pull request. While on, the session gets one short message when its checks finish, a conflict appears or a comment arrives, saying what happened in MAWS's own words with a link, at most one in five minutes, and none for the person's own acts. Those are the acts made in MAWS, known by the ids GitHub answered with and kept across a restart. The login says nothing of who wrote: agents here post under the owner's. So a comment from that login is told like any other, as posted from the account and never as anyone's words, except one that came while the told session had a turn running, which is taken as its own so that it does not wake itself (dispatching session, 2026-12-22; a comment the owner types on github.com is told too). It is agreed to for one named session and stays with it. It reads in the background for these pull requests only, within rule 6's allowance, while MAWS runs. It tells a change once. It may wake a session of MAWS's own that is idle, which is its purpose; it never takes over one held in a terminal, resumes a paused queue, reopens one that was stopped, completed or archived, or repeats a message whose delivery is not known. After ten messages without the person looking at the session or the pull request, it stops and says so.

**The page**, beside Projects in the left sidebar: open pull requests of every project's GitHub repository, grouped as Ready to merge, Something to settle, Checks running or draft, with finished ones apart. A row says title, repository, number, session, age and the one thing in the way. It offers merge when ready, "Go to session", selection of several to merge or close, and search. A row opens beside the list. Merging several reports each result, and one refusal stops none of the others.

**In a session:** a link to a pull request opens it as a tab in the right sidebar of the session it was pressed in (2026-12-23, after `ux-session-tabs` rule 6), or brings the open one forward. ⌘-click opens the browser. A repository without a MAWS project works the same if `gh` can read it. Issue and commit links keep going where they go today. A session's row carries a small mark, coloured by state, while it has an open pull request, and its card's present pull request line opens the tab.

## Direction, not binding

`src/services/scm/` has the `gh` runner, the plan-then-recheck shape for acts (`plans.ts`) and the signed-out and missing states. Its commands take a session and read on that session's machine; these reads need no checkout, so a command family of its own that runs here is likely cleaner than stretching `scm.*`. `gh api graphql` serves both the batched list and the pinned acts. `src/renderer/src/tools/code/review/` has the file body and comment placement; `prLineAnchor` exists unused. T3's `GitHubRequestPolicy.ts`, `GitHubQuota.ts` and `lib/openPullRequestLink.ts` show the request limits and link cases worth having. The Projects page (`src/renderer/src/projects/`) is the nearest neighbour of the new page.

## Acceptance

Against a stand-in `gh` with recorded, invented answers; no test touches GitHub.

1. A ready, a failing, a conflicted, a draft, a still-computing and a merged pull request each read rightly at a glance, and only the first offers Merge. So do one with a failing check that is not required, which offers Merge and says what fails, and one read in part, which does not.
2. With the head moved between showing and pressing, a merge does nothing on GitHub and the bar appears. A review overtaken by a push between check and submit is reported as what it became. On the person's own pull request no approval is offered. “Merge when checks pass” names later commits in its question, and a push afterwards shows as such.
3. A merge asks once and names method, base and commit. A refusal by branch rules shows GitHub's sentence. An unanswered merge is read again and not repeated. A question about several, holding two pull requests with the same number in different repositories, one that changed meanwhile and one whose answer is lost, ends with each told rightly.
4. Every command, reading included, is refused to an agent's tool, a mod, a plugin pane, a second window of the same origin and a remote or web client, before any `gh` runs. A comment starting with `@` or a dash is posted as written.
5. A description with a script, a form, a tracking picture and a line posing as an instruction draws inertly, with no request leaving for a disallowed or redirected picture, and "Send to session" puts it in the message box as quoted material, unsent.
6. Forty pull requests across ten repositories cost one list request, and nothing is read while neither page nor tab is on screen, but for the rows' marks (rule 6).
7. No `gh`, signed out, no access, offline, allowance nearly spent: each says what is wrong, with the last answer kept and dated.
8. A session that published a pull request is its author after a restart, after its branch is deleted and after it is archived. One that only mentions a link, or checks the branch out later, is not; two created in one turn are both kept.
9. "Send to session" from the page opens that session with the text in its box, after what was already typed there.
10. “Tell the session about changes”: with nothing on screen, a check that finishes is told once; a session fixing and failing in a loop is cut off at the cap; a stopped, completed or terminal-held session is left alone.
11. A pull request from a fork opens no worktree before its trust question is answered.
12. A click on a link in a message opens the tab beside the chat, a second click brings it forward, ⌘-click leaves the app.
13. Both themes at about 1440 and 390 wide (the tab in a narrow sidebar): as the mockup, nothing clipped; everything by keyboard, with names for a screen reader.

**Review.** One architectural read of this document, then `doperpowers:review-code` at xhigh and one round of fixes.

## Plan of Work

**G1 — reading.** The service, the kept session facts, one pull request's view and the page, with states and refresh; items 1, 4, 6 to 8, 5's drawing. The caller rule comes with the first command. **G2 — acting.** The pinned acts, comments, the menu, several at once, "Tell the session"; items 2 to 5, 9 to 11. **G3 — in a session.** The tab kind, link routing, the row's mark and the card line, on top of `ux-session-tabs`; items 12, 13.

## Concrete Steps

Work in `.claude/worktrees/ux-github`, on `ux-github`, which starts from `ux-attention`; merge that branch as it moves, and `ux-session-tabs` for G3. One heavy local process at a time under `/tmp/maws-ux-heavy.lock`; single test files with `--maxWorkers=1`; everything wide on GitHub through `scripts/ci-gate.sh "$PWD" --gates … --lane hosted`. App runs use a throwaway profile and home, hidden, with the stand-in `gh` first on the path.

## Outcomes & Retrospective

**G3 (2026-12-23).** A registered tool was the whole of the tab, as the session tabs' account said. What it taught:

- **What a view shows belongs to the place it is in.** The part looked at was kept by pull request, which was right while one page showed it. With tabs, a link pressed for another session would have turned the one on screen.
- **A mark on a row is a surface of its own.** It is on screen when no page or tab is, so rule 6 had to name what it may read.
- **A tab behind another has no body**, so what a reader was at has to be kept for them, the commit above all: coming back must not swap in commits nobody looked at.

What works against each item, and what was not checked, is in [the report](2026-12-22-pull-requests-report.md#g3-in-a-session).

**G1 and G2 (2026-12-22).** The page and one pull request's view answer the first question as the drawing has it, and every act but a merge's two known gaps holds what this document binds. What the build taught:

- **GitHub holds a merge to its commit and to nothing else.** Rules, approvals and the base branch are read moments before, and an administrator's merge would pass one that changed in between. The API offers no condition for it; recorded as debt.
- **A pull request's files belong to two ends.** They are kept by head and base, since a changed base alone gives another comparison.
- **The login names no writer**, as agents post under it. “Tell the session” was settled with the design session from the ids of MAWS's own posts and the told session's turns (above).
- **The told message goes in as a message to the session**, so the engine takes it for the person's. MAWS recognises it by its form: it grants nothing and counts as nobody's prompt in the attention facts.
- **`gh` prints a log with colours only when told to** (2.97), and says so in its refusal; it is asked again then.
- **The review's findings were mostly about the moment between a look and an act**: consent that ended while a session woke, a queue that came or went, trust answered for another commit. Each now carries what it was asked about and is looked at again last.
