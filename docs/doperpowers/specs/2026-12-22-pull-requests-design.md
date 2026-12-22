# Pull requests in the app

Agents open pull requests; the owner decides on them. Today that means leaving for GitHub. After this change, a click on a pull request in a message opens it as a tab in that session, and a page lists the open ones of every project. Each answers one question first: **can this be merged, and if not, what is in the way?** From there the person merges it, comments, or hands the problem back to the session that opened it.

The approved drawing is [the clickable mockup](../../../mockups/pull-requests.html): it settles behavior, order and words. The app's own components, tokens and sizes settle the look. T3 Code (MIT; `~/t3code-src` at `origin/HEAD`) is the reference for how such acts behave; read its logic, and build on MAWS's own parts.

**Owner's rulings (2026-12-22).** Main use: "Pull requests my agents open"; "we don't read codes anymore … We no longer open full diff". The view may do "Everything T3 Code does". A comment asks each time whether it is for the session or for GitHub. A pull request opens "when I click the PRs that agents link on their transcript", as a tab in the session it belongs to, and a page in the left sidebar lists the open ones across projects. "Build it." This replaces, for pull requests only, the read-only ruling of 2026-11-13 (charter §8's source control entry: merges on GitHub) and takes up the inbox deferred on 2026-10-08. Staging, committing, pushing and opening a pull request by hand stay out. Record it in the charter's Decision Log.

**Not in this work**, as told to the owner: the AI-written code tour, "viewed" ticks, stacked pull requests, saved filters, hosts other than GitHub, issues.

## Progress

- [x] (2026-12-22) Mockup approved by the owner.
- [ ] Architectural review of this document.
- [ ] G1 — reading: one pull request, and the list.
- [ ] G2 — acting.
- [ ] G3 — in a session: tab, links, mark (needs `ux-session-tabs` M2).
- [ ] Review, checks on GitHub, pictures.

## Binding

1. **The verdict is GitHub's.** Whether a merge is possible, which checks are required, conflicts, and which merge methods a repository allows come from GitHub's own answer for the shown commit, never from a guess by MAWS. While GitHub is still working it out, the view says so and offers no merge. A failing check that is not required is shown as failing and does not block. MAWS never uses an administrator's bypass, and shows a refusal in GitHub's words.
2. **An act applies to what was shown.** A merge, an approval or a request for changes carries the commit on screen, and GitHub refuses it if the head has moved. New commits do not replace what is on screen by themselves: a bar says how many arrived, and until it is used nothing can be merged or approved.
3. **Only the person acts.** Every change to GitHub comes from their own press in this view. No agent, mod, link, plugin pane or text in a pull request can cause one, and the commands behind them are refused to every caller but the app's own window. A merge (one or several) and closing several ask once, naming what will happen. Everything else happens at once and can be undone where GitHub allows it. An answer that never came is “not known”, is read again, and is never sent twice by itself.
4. **Text on GitHub is written by strangers.** Titles, descriptions, comments, check names and logs are drawn as inert Markdown: no scripts, no live HTML, no remote loads by the page. Pictures are fetched for the page by the service, only from GitHub's own hosts, with limits on size and type. Anything of it that goes to an agent is put in that session's message box for the person to send, marked as quoted material and not as instructions, and never sent by itself.
5. **The sign-in is `gh`'s.** Reads and acts run through the `gh` on this Mac with its login. MAWS asks for no token, stores none, prints none, and its own network door stays as it is. Without `gh`, or signed out, or with an account that cannot see the repository, the view says which and what to do, as Source control does today.
6. **Bounded reading.** The list is read in one batched query, not one per pull request. Only what is on screen refreshes, about once a minute, sooner after an act or a push MAWS knows about. Reading stops on its own while little of the hourly allowance is left, and says so. What was last read stays on screen with its age when a read fails.
7. **Which session a pull request belongs to** is a kept fact: the session whose engine reported publishing it, else the one whose working branch is its head. A link an agent merely mentions makes no claim. More than one session can hold one; the latest to publish is its author here. The fact outlives the branch and the session's archive.

## What it shows

**One pull request**, top to bottom: state, repository and number; title; author's session (a link to it), commit, age. Then the gate: checks, conflicts, what a review still asks, unsettled comments, each with its way forward ("Send to session", "Read"), and the merge control with the methods the repository allows and "Merge when checks pass". Then Overview (the description, with pictures), Conversation (comments, review verdicts and line comments in order; settled ones folded), Checks (each with its log's end and a link), Files (a plain list with sizes; one opens in place, through Review's own file view; nothing opens a whole diff by itself). At the foot, one box with two equal buttons: "Send to session" and "Post on GitHub". A reply under a comment has the same two.

**Its menu:** edit title and description, labels, reviewers, base branch, approve or request changes, draft or ready, open in a new worktree (a new session there), tell the session about changes, close or reopen, copy link, open on GitHub.

**Tell the session about changes** is off until switched on for that pull request. While on, the session gets one short message when its checks finish, a conflict appears or a comment arrives, saying what happened in MAWS's own words with a link, at most one in five minutes, and none for the person's own acts.

**The page**, beside Projects in the left sidebar: open pull requests of every project's GitHub repository, grouped as Ready to merge, Something to settle, Checks running or draft, with finished ones apart. A row says title, repository, number, session, age and the one thing in the way. It offers merge when ready, "Go to session", selection of several to merge or close, and search. A row opens beside the list. Merging several reports each result, and one refusal stops none of the others.

**In a session:** a link to a pull request opens it as a tab in the right sidebar of the shown session, or brings the open one forward. ⌘-click opens the browser. A repository without a MAWS project works the same if `gh` can read it. Issue and commit links keep going where they go today. A session's row carries a small mark, coloured by state, while it has an open pull request, and its card's present pull request line opens the tab.

## Direction, not binding

`src/services/scm/` has the `gh` runner, the plan-then-recheck shape for acts (`plans.ts`) and the signed-out and missing states. Its commands take a session and read on that session's machine; these reads need no checkout, so a command family of its own that runs here is likely cleaner than stretching `scm.*`. `gh api graphql` serves both the batched list and the pinned acts. `src/renderer/src/tools/code/review/` has the file body and comment placement; `prLineAnchor` exists unused. T3's `GitHubRequestPolicy.ts`, `GitHubQuota.ts` and `lib/openPullRequestLink.ts` show the request limits and link cases worth having. The Projects page (`src/renderer/src/projects/`) is the nearest neighbour of the new page.

## Acceptance

Against a stand-in `gh` with recorded, invented answers; no test touches GitHub.

1. A ready, a failing, a conflicted, a draft, a still-computing and a merged pull request each read rightly at a glance, and only the first offers Merge.
2. With the head moved between showing and pressing, a merge and an approval do nothing on GitHub and the bar appears.
3. A merge asks once and names method, base and commit. A refusal by branch rules shows GitHub's sentence. An unanswered merge is read again and not repeated.
4. The act commands are refused to an agent's tool, a mod, a plugin pane and a remote or web client.
5. A description with a script, a form, a tracking picture and a line posing as an instruction draws inertly, and "Send to session" puts it in the message box as quoted material, unsent.
6. Forty pull requests across ten repositories cost one list request, and nothing is read while neither page nor tab is on screen.
7. No `gh`, signed out, no access, offline, allowance nearly spent: each says what is wrong, with the last answer kept and dated.
8. A session that published a pull request is its author after a restart, after its branch is deleted and after it is archived. One that only mentions a link is not.
9. "Send to session" from the page opens that session with the text in its box, after what was already typed there.
10. A click on a link in a message opens the tab beside the chat, a second click brings it forward, ⌘-click leaves the app.
11. Both themes at about 1440 and 390 wide (the tab in a narrow sidebar): as the mockup, nothing clipped; everything by keyboard, with names for a screen reader.

**Review.** One architectural read of this document, then `doperpowers:review-code` at xhigh and one round of fixes.

## Plan of Work

**G1 — reading.** The service, the kept session facts, one pull request's view and the page, with states and refresh; items 1, 6 to 8, 5's drawing. **G2 — acting.** The pinned acts, comments, the menu, several at once, "Tell the session"; items 2 to 5, 9. **G3 — in a session.** The tab kind, link routing, the row's mark and the card line, on top of `ux-session-tabs`; items 10, 11.

## Concrete Steps

Work in `.claude/worktrees/ux-github`, on `ux-github`, which starts from `ux-attention`; merge that branch as it moves, and `ux-session-tabs` for G3. One heavy local process at a time under `/tmp/maws-ux-heavy.lock`; single test files with `--maxWorkers=1`; everything wide on GitHub through `scripts/ci-gate.sh "$PWD" --gates … --lane hosted`. App runs use a throwaway profile and home, hidden, with the stand-in `gh` first on the path.

## Outcomes & Retrospective

To be written at the finish.
