# A terminal session on another machine has a record here

A session that a terminal runs on another machine opens in this window with its conversation, and with an empty right sidebar: Files, Review, Source control, Artifacts, Tasks and the Environment card all start from the session's record, and this window has none for it. Most sessions a person watches on another machine are of this kind. After this change the sidebar shows for such a session what it shows for it on its own machine, and says plainly what it cannot show and why.

## What is reversed

UX wave U9 and U8c settled that a terminal session on another machine "has no record by design". It was true of the code and not a goal: the pane needed only the conversation, which arrives through sminos's bridge, and nobody had given the code surfaces a way to name the session to its machine. The missing piece is small. The other machine's index already keeps a record of every terminal session it discovers, under an id of its own, and its services already answer files, git, source control, tasks and artifacts by that record. What is missing is a way for a device to learn that id, and an endpoint that ranks the caller on the terminal session when it is used.

What U9 built on the decision stands: a pane that has been drawn stays mounted through an outage, and a terminal session's conversation, state and sends go on through sminos's bridge under its engine session id.

## Words

`E`, the engine session id a terminal session is listed and addressed by. `P`, the app session id its machine's index keeps its record under. The device's tab, its address and everything in the window say `E`; the machine's services, the checkout feed and the links of stored artifacts say `P`.

## Binding

1. **The machine answers which record is a terminal session's.** `session.terminalRecord {session: E}` answers the record its index keeps whose engine session is `E` *now*, or null. A record that has moved to another engine session is not `E`'s. Read as the asking member reads it (pinned, unread and last seen are theirs).
2. **One predicate decides that a request about `P` is about a terminal session**, and only for the rows listed in `TERMINAL_ROWS` (`src/endpoint/offers.ts`) and the `checkout` feed: `P`'s record names `E`, sminos holds a terminal session's record of `E`, and the caller holds `view` on that. Then the request is placed on `E`'s record and every later step (the grade the command takes, the checkout's bounds, the task list's owner, the policy, step-up) runs as for a session MAWS runs. Otherwise nothing changes: the request goes the way it went before this work, to the same refusal by the same reads, so a caller below `view` learns nothing, not even that the session exists.
3. **A row not in the list is refused as before.** In particular everything that would start, steer, answer, rename, archive or drive a terminal session through MAWS's own host, and every read of a live engine process MAWS does not run.
4. **An artifact is ranked on a linked terminal session by that session's own record**, as on a linked session MAWS runs, and an answer that names a linked terminal session names it only to those who view it.
5. **The feed follows the session it was granted on.** A `checkout` feed opened on a terminal session is checked again at every change of that session's record or of who holds it, and ends rather than telling a record that has moved to another engine session. It also carries the changes of that session's own task list, which a session MAWS runs hears on its stream. A feed open while a terminal takes the session over from MAWS, or MAWS from a terminal, goes on from the record it is granted on then, so what is taken back there ends it.
6. **A capability, not a number, decides what an older machine is asked:** `rl2.terminal-records`. Without it the device asks nothing and says that machine's MAWS is too old. The wire's minor is 102 (100 and 101 are taken by other work).
7. **The window's store of records keeps its meaning.** Many places read "listed as a terminal session, and no record" as "a terminal session on another machine" and choose its sends, its controls and its agents by it. The record that arrives here is kept beside that store, read only by the sidebar and the surfaces it opens.
8. **A typed reason, never a guess.** For every remote terminal session with a tab, the window knows one of: being read; held; not offered by that machine's version; no access; not known there (yet); machine away, with the last record kept. The surfaces draw from that.
9. **Nothing for a session nobody looks at.** The record, the feed and its watches exist while a tab of the session is open, and end after the same linger as a MAWS-run one's.

## Who may ask what

The rank is the caller's on the terminal session's record in sminos (owners, access, shares), read by the rule every session's is read by.

| Asked | Needs | Refused with |
| --- | --- | --- |
| the record; session facts and tools; files listed, read and watched; git and source control reads; the task list; the artifacts listed for the session; the feed | `view` | `grade` |
| files written; stage, unstage, discard, commit, push, open a pull request, cancel a push | `manage` | `grade` |
| a path outside the session's folders and their repositories, or under a home folder; another session's task list | nobody | `no-target`, or the files service's own refusal |
| a terminal in its folder; a file outside its folders | the right `shell` on the machine, unchanged | `grade` |
| any other command naming `P` | as before this work | `grade` |

**This widens no right.** Whoever holds a rank on a terminal session gets with it what the same rank on a session MAWS runs in the same folder already gives; the grades, the bounds and the machine's policy are the existing ones. The question "what does a rank on a session give" had two answers by who ran the process, and now has one.

### What crosses in the record

`session.terminalRecord` is answered by the index's own `session.get` for the asking member, so the two are equal field for field, and `view` is what `session.get` asks for a session MAWS runs. A viewer of a MAWS-run session on that machine is told each of these today:

- Which it is: `appId`, `engineSessionId`, `continuedFrom`, `projectId`, `title`, `lineage`, `createdAt`, `updatedAt`, `archived`.
- Where it works, as paths on that machine: `directory`, `additionalDirectories`, `worktree`, `branch`, `launchFolder`, `agentFolder`.
- How it runs: `engineVersion`, `model`, `effort`, `permissionMode`, `mawsTools`, `gateway` (whether and through which base address its inference goes, and the login's name where the engine reported one). For a session MAWS did not launch the index has no reading of `gateway`, `model` and `effort` but what its transcript says.
- Who holds it: `holder` (a terminal's or a background job's process id), `held` (busy, waiting or idle, since when, and for what), `launchedBy` (the member and device that started it from elsewhere; a session MAWS runs only).
- What it did: `person` (times of the last prompt, answer and error), `pullRequests` (repository and number).
- The reader's own, never the owners': `pinned`, `lastSeen`, `unread`.

`holder` and `held` say more of a terminal's session than of one MAWS's process runs, and are not new to a viewer either: a MAWS session that a terminal has taken over carries them in the same answer. No environment variable, credential, launch argument or remote address of the repository is in the record. The repository's remote address is in `git.status`, which asks `view` for both kinds of session.

## Not offered for a terminal session

The machine has nothing to answer these from, on its own window either: the agent's browser tabs, side questions, the engine's dialogs (hooks, memory, skills, sandbox), its queue and drafts. Pull requests are read by this Mac's own `gh` and need only the session's name and folder.

## Acceptance

1. A member who views a terminal session on another machine lists and reads its files, its diff, its source control state, its tasks, its artifacts and its facts, and hears a change of each while its tab is open.
2. A member who does not view it is refused each with `grade`, with the same answer and the same reads at the machine as for an id that names nothing; a viewer below `manage` is refused each act.
3. A viewer of one terminal session reads no path outside its folders and their repositories, and no other session's task list.
4. When the session's share is taken back its feed ends and the next read is refused. When its record moves to another engine session the feed ends and tells nothing of the new one.
5. A row outside the list, naming a terminal session's `P`, is refused as today, for its owner too.
6. A machine without the capability is sent neither the record's read nor any read that depends on it, and the window has `too-old`.
7. With no tab open on a terminal session, no request, feed or watch for it exists; closing its tab ends them.
8. An artifact's page opens on the device by the id it is linked under at its machine.
9. The surfaces that tell a remote terminal session by its missing record (sends, controls, agents, side actions) behave as before.

## Progress

- [x] The machine's side: record, placement, feed, artifacts, refusals.
- [x] The device's side: following tabs, the two ids, the typed reason.
- [x] The window's side: the sidebar's surfaces read the record.
- [x] Review and Outcomes. The gates as they stand are below.

## Outcomes & Retrospective

2026-12-23. Built as designed; no right was widened. What changed on the way:

- **The review found one gap in the rights.** A `checkout` feed opened on a session MAWS runs could be granted again on the terminal that took the session over and stay filed under the old holder, so a share taken back afterwards would not have ended it. A re-check now moves the feed to the record it was granted on, and a change in either lane checks it. The second finding, a record that moves to another engine session between the decision and the read, is closed for the feed and for `session.get`. The other listed reads keep that window, a few asynchronous reads wide: an answer placed on `E` can come from the folder `P` moved to in that instant.
- **Two tabs can hold one feed**: a tab from before a terminal took the session over, and the terminal's own. It closes with the last.
- **Session info draws the record's full body** while a record is held, without Refresh, which would start the session. The Browser tool says that a terminal runs the session instead of asking for a feed it would be refused.

As on its own machine: the task list tells its changes while that machine's engine host runs, and is read again when the feed opens.

What was checked, on GitHub: lint, probes and the whole unit suite. The rights table is `test/endpoint/terminal-records.test.ts`, against real git and the real index for the record; the device's side is `src/main/lane-b/remote-terminal.test.ts`. Two scenes written for `e2e:remote`, one against an endpoint without the capability, had not run when this was written, nor had `e2e:machines` and `e2e:cross-build`: they waited for a hosted Mac. No one has yet looked at it between two real machines, which needs this build on both.
