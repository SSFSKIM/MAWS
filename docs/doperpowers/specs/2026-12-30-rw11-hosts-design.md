# Adding, seeing and repairing a machine (2026-12-30)

> **Parent:** [One workstation across machines](2026-12-20-remote-workstation-design.md), child RW11. Uses X1, X3 to X5 and RW9's X7; owns X12 below.
> Children dispatch by grain. Their commit of this document goes into the Tracking Map (`Base SHA`) at dispatch, and their pull requests cite this path and their id.

## Purpose

A person's other machine is either somewhere they can work or a small mystery. Today nothing in the app says which. A row in Settings has a green dot that means the route is up. A machine that doesn't answer disappears from New chat. What is missing on it (an older MAWS, a Claude Code that isn't signed in, a bridge that isn't running) is told late, in the place where it hurts, often with a Retry that can't help, and the way out is a terminal and SSH. This child gives each machine one place that says what works, what is in the way and what one press does about it, and makes the way from "added" to "I can work there" one that ends.

## What the owner decides

Asked on 30 December, with [drawings](#the-drawings); the text below is written for the recommended answers and changes with them.

- **q13** A page of its own for each machine, in the main area like Fleet (or in Settings).
- **q14** The person's machines in the sidebar, always, only when something is wrong, or never.
- **q15** What one press may do: MAWS's own parts by itself, everything else in a terminal the person sees (or all of it unseen, or none).
- **[binding — standing]** Updates happen on request, never by themselves. A Mac isn't installed over SSH. Replacing an enrollment by code is an explicit act. Enrolled machines only; no new listener, no remote desktop, no provisioning product.

## Parent-Level Acceptance

From a fresh profile on a Mac, with a clean Mac account and a clean Linux account as the other machines, and once more with machines that have worked for weeks:

1. A machine is added once, by either way. The last step says whether it answers, what is still missing before a chat works there, and does each with one press. The first chat runs there without a terminal or SSH opened by hand, but for what must be typed to sign in.
2. On its page and wherever it is named, a machine that works is said to work; each fault of the table in the survey is told as the kind it is (route, permission, MAWS's service there, the bridge there, this view), with the one press that can help, or that nothing can from here. What isn't known is said to be not known, with when it last was.
3. After a restart of the app, a changed network or a week away, nothing of the setup is asked again for a machine that works.
4. A repair or an update says beforehand, by name, what it stops, and afterwards what really runs. Interrupted at any point it leaves a machine that works or one whose page says what to do.
5. A machine replaced, re-enrolled or removed leaves nothing that still reaches it or that a new machine of the same name would inherit: no cached conversation, waiting message, tab or folder.
6. An older machine shows what it can tell, and the page says that the rest needs a newer MAWS there.

## Grounding Baseline

A survey of master `719452d339` by reading: [the ledger](../ledgers/2026-12-30-rw10-surveys.md), "Hosts". What carries the cut:

- The endpoint already offers a redacted status of the daemon, the engine and terminal hosts and sminos's connection (`src/endpoint/offers.ts`, `daemon.status`), but reading it starts the engine host and may take 5 s, so it can't be read in the background. It leaves out sminos's version, Claude Code's version and its sign-in.
- After adding by code, a signed machine may stay unreachable for up to ten minutes: it looks for its signature only that often, and the sheet's last step doesn't check that it answers.
- An update is offered only to a Linux machine this Mac added over SSH, while it is up. Restarting a part is graded on the host and offered to nobody.
- An enrollment that is broken off after the code was used can block the machine's name, with nothing to press that clears it (MAWS #945). A replacement closes the old credential before the new one is compared.

## Design

**X12, what a machine says of itself.** [binding — the page, the menus, the add sheet and RW10's words must not each find their own truth] One answer of the host about its parts: each part's state, version and, where it is down, why, as far as it knows; what each of the person's activities needs of them (a chat, a terminal session's control, a terminal, a folder, a page); and what the reader may do about it. It comes in two depths. What the host knows without starting anything travels with the link and changes as it changes. A check that starts or asks something happens when a person looks at the page or presses, never in the background. Each fact carries when it was found. A machine that is silent keeps its last answer here, marked with its time; nothing is derived from silence but silence.

**Five kinds of fault.** The route (it can't be reached; this Mac is offline; the hub is away), permission (not this person's to use, sign-in here ended, enrollment ended), MAWS's service there (a part down, older, being restarted), the bridge there (sminos missing, not connected, older; a session without one), and the view (this window's own reading failed or is stale). One place turns X12 and the link's state into these and their words; every surface uses it. A fault of one part doesn't grey what doesn't need it.

**One thing in the way.** The page's heading is the answer to "can I work there". It names the first thing that stops the person's work, by order of what it blocks, and its one filled button is the press that can help. Further faults stay in their place below. A page with nothing wrong has nothing highlighted.

**A press that changes a machine** is an operation under X5: written down before it leaves, asked about after a lost answer, never repeated by itself. Before it, the person sees by name what stops and what goes on, read from the host at that moment. After it, the host's own statement of what runs is the result, not the command's exit. Parts are replaced by their owner's handover, never by a kill from outside. It needs the member's right to manage the machine and the confirmation that other such acts need.

**Adding ends when it answers.** Signing isn't the end; an authenticated answer over the normal route is. A host that has posted its key looks for its signature soon and often for a short time, then rarely. The way over SSH and the way by code meet in the same last step.

**Identity before replacement.** An attempt to enroll has an identity of its own at the hub. It can be ended by who began it or by an administrator, and ends by itself. The old credential holds until the new one has been compared and signed. What was kept for the old enrollment goes with it: X3 and X4 already bind caches, waiting messages and folders to the enrollment, and this child proves it for every place that keeps something.

**What was weighed.** *A health monitor* that polls every machine would keep engines awake to answer a question nobody asked. *Repair by shell commands sent from here* would work for everything and give the app a power over machines that no act of it needs. *Leaving administration where it is* and only adding words to tabs was today's course; it is how the same fault came to be told in seven ways.

### The drawings

`~/.local/share/rw-fixes/rw11/` on the MacBook, `index.html`: the page healthy and in four kinds of trouble, an update asked and running, the ways in, adding, and the page in Settings. They are the owner's to judge and the children's measure for look and words. They show some things no host tells yet (Claude Code's version and sign-in, sminos's version, what an update stops); X12 is what makes them true, and until then the page says "not known".

## Children

### H1 · What a machine says of itself, and its page — spec

- **Purpose.** One truthful place for each machine.
- **Acceptance.** Points 2, 3 and 6. Each fault of the survey's table made on a hosted Mac or Linux host, and told right on the page, in New chat's menu, in a session, a folder and the sidebar. No engine started by a look from afar; bytes and wakes at rest measured. The page opens in one exchange, drawn at once from the last answer. Its folders open through F2's `openFolder`.
- **Delivers for the others.** X12, the one place of words, the page's place for actions.
- **Edges.** Blocked by q13 and q14 for the page; X12 isn't. Blocks H2's last step. **Contracts:** owns X12; X3, X4, X7. **Required.** Grain `spec`.

### H2 · From added to working, and back to working — direct

- **Purpose.** The press that helps.
- **Acceptance.** Points 1 and 4: both ways of adding, both systems, to a first chat and a first controlled terminal session; restart and update of MAWS's parts for every machine that can take it, those added by code among them; setup and sign-in of other software as q15 is answered; each interrupted at each step, and by a second person. Times from the first press to the first usable chat, and the number of prompts, beside today's.
- **Edges.** After H1's X12; q15. **Contracts:** X5, X12. **Required.** Reviewed at `high`.

### H3 · Replaced, re-enrolled, removed — spec

- **Purpose.** A machine's name never outlives or blocks its identity.
- **Acceptance.** Point 5, and MAWS #945: broken off after the code was used, by either side, at each step; tried again; the same computer under the same name with a new key; another computer under the old name; removed while a chat runs, a message waits, a folder and a terminal are open, on two of the person's Macs, one of them away. Older hub, host and app in between.
- **Edges.** Independent of H1 and H2 and of the owner's answers. **Contracts:** X3, X4, X5, X7. **Required.** Grain `spec`: hub, host and app, and mistakes here are security faults. Reviewed at `high`.

### H4 · One proof of it all — direct

- **Purpose.** Find what falls between the parts.
- **Acceptance.** Parent-Level Acceptance as one repeatable journey with a test org's real signer. What needs the owner's own machines or a real clean account is asked for first.
- **Edges.** Blocked by H1 to H3. **Required.**

## Ordering

H3 and H1's X12 may start now; the page after q13 and q14; H2 after X12 and q15; H4 last. RW10 has the first claim on hosted Macs. G11 of RW10 (another machine's skills, plugins and settings) uses the page if the owner wants it.

## Verification

This document gets one architectural review. H1 and H3 get specs of their own. All on hosted machines with test orgs and profiles; clean accounts are made on the hosted machines themselves.

## Risks & Mitigations

- **A page that claims too much.** Each sentence is bound to a fact of X12 and its time; the tests take each fact away and read the page.
- **A repair that breaks what still worked.** Named beforehand, handed over by the owner, checked after; the page offers nothing it hasn't been told is possible.
- **Status as a leak.** Who may use a machine isn't who may manage it. Versions, folders and running sessions are shown by the reader's own rights.

## Deferred / Out of Scope

- **Deferred:** a member asking an administrator for a machine (MAWS #965); a second device for another member; making an organization from the app.
- **Out of scope:** cost and compute (MAWS #1293); provisioning; installing a Mac over SSH; mobile and web.

## Tracking Map

| Child | Grain | Base SHA | Artifact / PR | Status | Notes |
|---|---|---|---|---|---|
| H1 | spec | — | — | not-dispatched | The page waits for q13 and q14 |
| H2 | direct | — | — | not-dispatched | H1's X12; q15 |
| H3 | spec | — | — | not-dispatched | |
| H4 | direct | — | — | not-dispatched | H1–H3 |

## Outcomes & Retrospective

Pending: written after Recomposition verifies Parent-Level Acceptance.
