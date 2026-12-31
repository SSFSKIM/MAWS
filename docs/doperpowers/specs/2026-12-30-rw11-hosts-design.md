# Adding, seeing and repairing a machine (2026-12-30)

> **Parent:** [One workstation across machines](2026-12-20-remote-workstation-design.md), child RW11. Uses X1, X3 to X5 and RW9's X7; owns X12 below.
> Children dispatch by grain. Their commit of this document goes into the Tracking Map (`Base SHA`) at dispatch, and their pull requests cite this path and their id.

## Purpose

A person's other machine is either somewhere they can work or a small mystery. Today nothing in the app says which. A row in Settings has a green dot that means the route is up. A machine that doesn't answer disappears from New chat. What is missing on it (an older MAWS, a Claude Code that isn't signed in, a bridge that isn't running) is told late, in the place where it hurts, often with a Retry that can't help, and the way out is a terminal and SSH. This child gives each machine one place that says what works, what is in the way and what one press does about it, and makes the way from "added" to "I can work there" one that ends.

## What the owner decided

On 30 December, with [drawings](#the-drawings).

- **[binding]** Each machine has a page of its own in the main area, like Fleet (q13).
- **[binding]** The person's other machines are always in the sidebar, under the projects (q14).
- **[binding]** One press lets MAWS repair, restart and update its own parts by itself. Everything else (sminos, Claude Code, a sign-in, what the system asks) is done in a terminal on that machine that the person sees, with the line already typed (q15).
- **[binding — standing]** Updates happen on request, never by themselves. A Mac isn't installed over SSH. Replacing an enrollment by code is an explicit act. Enrolled machines only; no new listener, no remote desktop, no provisioning product.

## Parent-Level Acceptance

From a fresh profile on a Mac, with a clean Mac account and a clean Linux account as the other machines, and once more with machines that have worked for weeks:

1. A machine is added once: over SSH from this Mac, or starting at the machine. The last step says whether it answers, what is still missing before a chat works there, and does each with one press. Over SSH nothing is typed on the other machine but what a sign-in asks. Starting at the machine, what is done there by hand is this and no more: on a Mac, MAWS is installed and opened and the code is entered in its window; on Linux, one install line is run and the code is entered at its prompt.
2. On its page and wherever it is named, a machine that works is said to work; each fault of the table in the survey is told as the kind it is (route, permission, MAWS's service there, the bridge there, this view), with the one press that can help, or that nothing can from here. What isn't known is said to be not known, with when it last was.
3. After a restart of the app, a changed network or a week away, nothing of the setup is asked again for a machine that works.
4. A repair or an update says beforehand, by name, what it stops, and afterwards what really runs. Interrupted at any point it leaves a machine that works or one whose page says what to do.
5. A machine that was replaced, re-enrolled or removed keeps and loses exactly what [the table](#design) says, on every Mac of the person, the one that was away among them. After a removal nobody has a right on it that they weren't given since it was added again. An enrollment broken off at any step is ended and tried again under the same name without a hand on the hub, and never strands a machine whose signature is on its way.
6. An older machine shows what it can tell, and the page says that the rest needs a newer MAWS there.

## Grounding Baseline

A survey of master `719452d339` by reading: [the ledger](../ledgers/2026-12-30-rw10-surveys.md), "Hosts". What carries the cut:

- The endpoint already offers a redacted status of the daemon, the engine and terminal hosts and sminos's connection (`src/endpoint/offers.ts`, `daemon.status`), but reading it starts the engine host and may take 5 s, so it can't be read in the background. It leaves out sminos's version, Claude Code's version and its sign-in.
- After adding by code, a signed machine may stay unreachable for up to ten minutes: it looks for its signature only that often, and the sheet's last step doesn't check that it answers.
- An update is offered only to a Linux machine this Mac added over SSH, while it is up. Restarting a part is graded on the host and offered to nobody.
- An enrollment that is broken off after the code was used can block the machine's name, with nothing to press that clears it (MAWS #945). A replacement closes the old credential at the hub before the new one is compared (`apps/desk-hub/src/objects/registry.ts`, `reenroll`), and the host itself writes the new key and credential over the old ones and drops its link as soon as its key is posted (`src/endpoint/enroll.ts`, `writeEnrollment`). So a replacement that is cancelled leaves the machine dark.
- What is kept here is bound to the enrollment in one place only, the sealed store of conversations and waiting words (`src/main/keep/binding.ts`). Layout and browser tabs, the SSH link and remembered questions go by the machine's ref alone, and the roster doesn't notice a changed key (`src/main/machines/remote/source.ts`).
- A machine that is removed only stops being served. It still counts as enrolled, so adding it again asks for `--replace`, which keeps the ledger: everybody's old rights on it come back.
- A name belongs to its ref for the life of the org; any state that gives it to another is refused (`name-retired`, `apps/org-protocol/src/org-state.ts`). The app asks the same only after the key was posted.

## Design

**X12, what a machine says of itself.** [binding — the page, the menus, the add sheet and RW10's words must not each find their own truth] One answer of the host about its parts: each part's state, version and, where it is down, why, as far as it knows; what each of the person's activities needs of them (a chat, a terminal session's control, a terminal, a folder, a page); and what the reader may do about it. It comes in two depths. What the host knows without starting anything travels with the link and changes as it changes. A check that starts or asks something happens when a person looks at the page or presses, never in the background. Each fact carries when it was found. A machine that is silent keeps its last answer here, marked with its time; nothing is derived from silence but silence. That last answer survives a restart of the app, for the parts' facts only, under the binding of the sealed store (person, ref, the machine's keys). Session titles, requests and folders on the page come from the stores that already have a rule of their own.

*Cut by the reader, at the host.* Who may use a machine isn't who may manage it, and who may manage it isn't who may see its sessions. A reader who may only list it is told whether they can work there, and nothing of parts, counts or folders. `daemon.status` as it is offered today carries counts at that right and is cut the same way. Where a press would stop work, the host names what this reader may see and always adds the same sentence, that other people's work there may be interrupted: it neither hides that something is ended nor confirms that something private exists.

**Five kinds of fault.** The route (it can't be reached; this Mac is offline; the hub is away), permission (not this person's to use, sign-in here ended, enrollment ended), MAWS's service there (a part down, older, being restarted), the bridge there (sminos missing, not connected, older; a session without one), and the view (this window's own reading failed or is stale). One place turns X12 and the link's state into these and their words; every surface uses it. A fault of one part doesn't grey what doesn't need it.

**One thing in the way.** The page's heading is the answer to "can I work there". It names the first thing that stops the person's work, by order of what it blocks, and its one filled button is the press that can help. Further faults stay in their place below. A page with nothing wrong has nothing highlighted.

**A press that changes a machine** goes by X5's rules: written down before it leaves, asked about after a lost answer, never repeated by itself. It is bound to the machine's ref and key and to what was asked for (which part, which release), so a copied profile at the same address isn't taken for it. Before it, the person sees what stops and what goes on, read from the host at that moment; where the host can't say, the page says "not known" and asks on that ground. After it, the host's own statement of what runs is the result, not the command's exit. The engine host is replaced by its handover, never by a kill. The terminal service is left running through an update; the page says that it is the older one, and ending its shells is a press of its own that names them. All of this needs the right to manage the machine and the confirmation that other such acts need.

What one press does depends on the machine, and "nothing from here" is an answer:

| Machine | Restart of MAWS's parts | Update |
|---|---|---|
| Linux, linked over SSH by this Mac | over the link | over SSH, as today |
| Linux, added at the machine | over the link | its own install line, in a terminal on it that the person sees |
| Mac | over the link | in MAWS there; the page says so |
| Its MAWS too old to answer X12 | not offered | as its row above |
| Its service down | over SSH where linked; else what to do there | the same |

No host fetches an update for itself on another machine's word: that would be a power to install, with questions of its own (whose build, downgrades, two Macs that disagree) that nothing here needs answered.

**Adding ends when it answers.** Signing isn't the end; an authenticated answer over the normal route is. A host that has posted its key looks for its signature soon and often for a short time, then rarely. The way over SSH and the way by code meet in the same last step.

**An attempt, and what is in force.** [binding — hub, host and app must agree on one winner]

- *One winner.* An attempt to enroll has an identity at the hub. Ending it and listing its key exclude each other, and the hub decides in one step. A listed key's attempt can't be ended. The key of an ended attempt can't be listed: the hub refuses that state by name, so that a signed state still waiting on an administrator's Mac is dropped and not sent again.
- *Who ends it.* Who began it, or an administrator; by itself only an attended attempt whose key was posted and is in no state. Machines with a certificate and rows without a key are never taken for one. The host learns that its attempt ended and is as it was before.
- *What is in force stays.* While a replacement is under way the host keeps its key, credential and ledger and holds the attempt beside them. It changes over once, when a head it has verified lists the new key, and a crash on either side of that is recovered. The new credential may until then post its key and read the org's state, no more. At the hub both hold for that time.
- *Mixed versions.* With an older host or an older hub a replacement still interrupts the machine, and an older hub ends nothing by itself. The app says so before the code is made.
- *Names.* A name stays its ref's for the life of the org, since the signed history hangs on it. A computer that was reinstalled, or another one, has a new ref: its wish for the old name is refused before a code is made, and a free name is offered. A copied profile, two computers with one ref, is told as that.

What stays and what goes, here and there:

| | Re-enrolled (same ref, new key) | Removed |
|---|---|---|
| Kept conversations, waiting messages | go, with a word where a message of the person's goes | go, likewise |
| Unsaved edits and drafts | stay as text, never saved or sent by themselves; a save is checked as after any reopening | stay as text until the person discards them, or as they end today |
| X12's last answer, remembered questions | go | go |
| Tabs, the folder's row | stay as places; a folder must be opened again (X7) | go |
| A page's storage | goes (F5) | goes |
| The SSH link | stays, checked against the new key at its next use | goes |
| Owners | stay, as the signer was told | go |
| Other people's rights on the machine | stay, and the review names them | end at the host once a verified head lists its ref no more; adding it later starts with none, however it is enrolled |

"Go" holds for every Mac of the person at its next look, also one that was away. What goes by the ref alone today is H3's to bind or to clear.

**What was weighed.** *A health monitor* that polls every machine would keep engines awake to answer a question nobody asked. *Repair by shell commands sent from here* would work for everything and give the app a power over machines that no act of it needs. *Leaving administration where it is* and only adding words to tabs was today's course; it is how the same fault came to be told in seven ways.

### The drawings

`~/.local/share/rw-fixes/rw11/` on the MacBook, `index.html`: the page healthy and in four kinds of trouble, an update asked and running, the ways in, adding, and the page in Settings. They are the owner's to judge and the children's measure for look and words. They show some things no host tells yet (Claude Code's version and sign-in, sminos's version, what an update stops); X12 is what makes them true, and until then the page says "not known".

## Children

### H1 · What a machine says of itself, and its page — spec

- **Purpose.** One truthful place for each machine.
- **Acceptance.** Points 2, 3 and 6. Each fault of the survey's table made on a hosted Mac or Linux host, and told right on the page, in New chat's menu, in a session, a folder and the sidebar. No engine started by a look from afar; bytes and wakes at rest measured. The page opens in one exchange, drawn at once from the last answer. Its folders open through F2's `openFolder`.
- **Delivers for the others.** X12, the one place of words, the page's place for actions.
- **Edges.** X12 lands first, alone. Blocks H2's last step and H5, and RW10's G11 for the page. **Contracts:** owns X12; X3, X4, X7. **Required.** Grain `spec`.

### H2 · From added to working — direct

- **Purpose.** Adding a machine ends in being able to work there.
- **Acceptance.** Point 1: both ways of adding, both systems, to a first chat and a first controlled terminal session; each interrupted at each step, and by a second person; the setup and sign-in of other software in a terminal there that the person sees. The way that starts at the machine has an entry of its own there, in the window on a Mac and by one documented line on Linux. Times from the first press to the first usable chat, and the number of prompts, beside today's.
- **Edges.** After H1's X12 and H3's attempt, which owns the states of an enrollment. **Contracts:** X5, X12. **Required.** Reviewed at `high`.

### H3 · Replaced, re-enrolled, removed — spec

- **Purpose.** An enrollment that ends, in whatever way, blocks nothing and leaves no right and no trace that the table doesn't keep.
- **Acceptance.** Point 5, and MAWS #945: broken off after the code was used, by either side, at each step; tried again; ended while a signed state waits on another Mac, in both orders; the same computer with a new key, cancelled before and after the comparing; another computer that asks for the old name; removed and added again, with rights given before; removed while a chat runs, a message waits, a folder and a terminal are open, on two of the person's Macs, one of them away. Older hub, host and app in between.
- **Delivers for the others.** The attempt, as its first pull request: hub, host, the app's sheet and the way over SSH. H2 builds on it.
- **Edges.** Doesn't wait for the owner's answers. X12's kept answer is in its table; whichever of H1 and H3 lands second joins the two. **Contracts:** X3, X4, X5, X7. **Required.** Grain `spec`: hub, host and app, and mistakes here are security faults. Reviewed at `high`.

### H5 · Restart and update — spec

- **Purpose.** The press that helps a machine that worked and doesn't any more.
- **Acceptance.** Point 4 for each row of the table of routes, each interrupted at each step and pressed by two people at once. Restart over the link may land first.
- **Edges.** After X12 and H3's rule on what identifies a machine. **Contracts:** X5, X12. **Required.** Grain `spec`: it runs code on another machine. Reviewed at `high`.

### H4 · One proof of it all — direct

- **Purpose.** Find what falls between the parts.
- **Acceptance.** Parent-Level Acceptance as one repeatable journey with a test org's real signer. What needs the owner's own machines or a real clean account is asked for first.
- **Edges.** Blocked by H1, H2, H3 and H5. **Required.**

## Ordering

H3 and H1 side by side, H3's attempt and H1's X12 first; H2 after both; H5 after X12 and H3's rule on identity; H4 last. RW10 has the first claim on hosted Macs. G11 of RW10 (another machine's skills, plugins and settings) starts from the page.

## Verification

This document had its one architectural review on 30 December: ten findings, all taken in. H1, H3 and H5 get specs of their own. All on hosted machines with test orgs and profiles; clean accounts are made on the hosted machines themselves. Since 30 December, with hosted Macs queueing for hours: a scene of a feature that is green in the real app on the Linux pool lands; a hosted Mac is a condition only for what is the Mac's own (signing, launchd, install and removal, the menu bar, quit and launch, Gatekeeper, file watching). Before anything is installed, every e2e group runs once on Macs on the integrated master.

## Risks & Mitigations

- **A page that claims too much.** Each sentence is bound to a fact of X12 and its time; the tests take each fact away and read the page.
- **A repair that breaks what still worked.** Named beforehand, handed over by the owner, checked after; the page offers nothing it hasn't been told is possible.
- **Status as a leak.** X12 is cut by the reader, at the host. The tests read each answer as a member who may only list the machine, as one who may manage it but not see a private session in it, and as its owner.

## Deferred / Out of Scope

- **Deferred:** a member asking an administrator for a machine (MAWS #965); a second device for another member; making an organization from the app; a shown label beside a machine's bound name, for a computer that was reinstalled; an update a host fetches for itself.
- **Out of scope:** cost and compute (MAWS #1293); provisioning; installing a Mac over SSH; mobile and web.

## Tracking Map

| Child | Grain | Base SHA | Artifact / PR | Status | Notes |
|---|---|---|---|---|---|
| H1 | spec | `c5cd9af1ed` | [X12 #1404](https://github.com/SSFSKIM/MAWS/pull/1404), #1409, #1439 | landed | X12 and the cold wake (`ef81bbe28e`, `3380e88181`), then the page, its row in the sidebar and one set of words everywhere (`f1723fb7f0`). Drawn 25 to 45 ms after the press; adds nothing at rest |
| H2 | direct | `ef81bbe28e` | #1425, #1438; doperpowers #1107, #1109 | landed | `sminos setup` (1.163.0; with only Apple's Bash since 1.165.1), adding a machine from its own side (`8ed47444c8`), and the last step to a first chat there (`004c76797d`). Left for H4: a real sign-in, a Mac set up through the app, sminos's row to its end |
| H3 | spec | `fd0423dc11` | #1413, #1437 | landed | The attempt (`64b1384b14`) and the removal (`84c49da759`): one walk of the chain tells every store that keeps something of a machine; what a person wrote stays as text. Both are deployed since 1 January. A machine on an older MAWS keeps other people's rights through a removal |
| H5 | spec | `ef81bbe28e` | #1418, #1463, #1474 | landed | An update no longer ends terminals opened before a chat (`3b55b2cd8c`). The restart (`c1d1432736`): chats and terminals of a machine are restarted from its page, what stops is read first, and a press is never repeated by itself. The update (`7b9534ac6b`): over SSH by one press, else a line typed in a terminal there; a silent machine is looked at over SSH, then started, restarted or updated. Its half for a Mac, launchd, ran on a hosted Mac on 31 December |
| H4 | direct | `55968ee6c3` | #1485; mends #1479, #1480, #1482, #1483; doperpowers #1115 | landed | `pnpm e2e:rw-machines` (`5f59c20a06`): sixteen scenes on one private Linux system with a real user manager, sshd, `mawsd`, sminos and a test org's signer, from adding to a first answer (9.6 s over SSH, 13.6 s by code, no wait of a person counted), then two owners, three weeks of a signed state's age, and a machine at `719452d339` updated under its chats. It found that a posted key was seen late, that an expired org was told as a route, that a sminos without its link offered no restart, and that one not installed was told as not known. doperpowers #1115 (the first session after sminos's setup had no controls for up to a minute) is released with sminos 1.166.3. Its leg for a clean hosted Mac ran on 31 December. Open: a person's own first sign-in |
| H6 | direct | `24a9df3d05` | #1491, #1492 | landed | The five mends of the review across the seams, each seen red first (`c42b11d7ed`, `71630f53b5`): a machine listed and removed while it was away stops waiting; a pending key outlives a hub that was put back, and ends only by the word of a hub that knows attempts; what a restart stops is judged again as it is sent; a setup press waits for working terminals and offers their restart; a removed machine's page and Customize tabs close |

## Outcomes & Retrospective

**What stands.** Each of a person's machines has a page that answers "can I work there" from what the machine said of itself, with the one press that can help, and every other place in the app uses the same words. A machine is added once, over SSH or by a code entered there, and the way ends at a first answer. It is restarted and updated from its page, after naming what stops. One that is enrolled again or removed keeps and loses what the table says, on every Mac.

**Parent-Level Acceptance, point by point** (January 2027, release `191b1ff1c9`):

| Point | Where it was played | Verdict |
|---|---|---|
| 1. Added once, to a first chat | Linux over SSH and by code with a real signer (#1485); a Mac as the new machine: the code and its comparison, and from no Claude Code to a first chat on both routes ([hosted](https://github.com/SSFSKIM/MAWS/actions/runs/52900727921)) | Met, with a recorded engine and a scripted sign-in. A person's own first sign-in to Claude Code on a new machine hasn't been played |
| 2. Each fault told as its kind | `machine-page`, `machine-faults` and `machine-org`, the first on Macs too | Met |
| 3. Nothing asked again | Relaunch, a cut, and signed states 7, 21 and 31 days old (#1485) | Met. Weeks were dated, not lived |
| 4. Repair and update, interrupted anywhere | Linux: every row of the table. A Mac: Look, Start and Restart through launchd over SSH ([hosted](https://github.com/SSFSKIM/MAWS/actions/runs/52903337554)), and restart from the page | Met. A Mac is updated in its own window, as designed |
| 5. Replaced, enrolled again, removed | Two owners and a member, one Mac away, both orders of a waiting signature (#1437, #1485, #1491, #1492) | Met between machines on this version. An older machine keeps other people's rights through a removal; the review says to update it first |
| 6. An older machine | `719452d339` as the host, then updated under its chats | Met |

**Lineage.** No binding part changed after a child was dispatched, but for the rule of which runner proves what (`22d549f40f`) and, for H3, that a person's unsaved words stay as text (`7c21678846`), which it built.

**Review across the parts** (at `24a9df3d05`) found six things. Five became H6. The sixth, a comparison kept in Customize after the machine was enrolled again, was mended with RW10's G11 (`5eda8618a9`). The [final integration review](../ledgers/2026-12-31-rw12-integration-review.md) read removal, re-adding and replacement once more and found them sound.

**What it taught.** Nearly every fault lay where two of three parties (the host, the Mac, the hub) read a step at once or in the other order. What ended it: each asks the chain or the hub, and none counts on being told. For the page the like holds of sentences: ask when a thing was said and by whom before asking what it says.

**Left, and known:**

- A narrow sidebar can cut a machine's state short, and "from now" can stand beside "Checked just now". The notice of day 21 is hidden while the sidebar is collapsed; the earlier one and the Org page remain.
- During an update made in a terminal on the machine, only the sheet says why it is away.
- Not played: a machine that reboots in the middle of an update, Touch ID, and Gatekeeper on a Mac that never had MAWS.
