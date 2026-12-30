# Replaced, re-enrolled, removed: an enrollment that ends (RW11 H3)

> **Parent:** [Adding, seeing and repairing a machine](2026-12-30-rw11-hosts-design.md), child H3, baseline `fd0423dc11`. Uses X3, X4, X5 and X7. MAWS #945 is its first case.
> Two pull requests: the attempt (M1), then removal and what is kept (M2). H2 builds on M1.

## Purpose

A person adds a machine, replaces its key or removes it, and any of these can break off: a sheet closed, a Mac asleep, a hub that didn't answer. Today that can block the machine's name for good, leave a working machine dark because its replacement was cancelled, or bring everybody's old rights back when a removed machine is added again. After this child, whatever breaks off ends by itself or with one press, a machine works on until its new key is in force, and a removal is a removal: here, there, and on the Mac that was away.

## Terms

- **In force**: the enrollment by which a machine speaks now: its key, credential, name and grants.
- **Attempt**: one try to enroll, from the code's making to its end. Its id is the hub's enrollment id. It has a key and a credential of its own and never speaks for the machine.
- **Listed**: a state of the org's signed chain names the machine's ref with that key.
- **Marked**: made by an app that knows attempts, at a hub that does. The rules of "The attempt" hold for marked ones only; "Mixed versions" says what holds for the rest.

## What was checked first

- The hub's Registry and its chain are one Durable Object with one storage, and a state is accepted in one `transactionSync` with the tables made from it (`org-chain.ts`, `commit`). So "is this attempt open" and "list its key" can be one step. The design rests on this.
- A signed state that ends a key is also delivered to machines directly, before or without the hub (`src/main/org/deliveries.ts`). A replacement retires the old key, so today it can reach machines that way. If the hub then refuses it, every machine that took it stands on a branch the hub doesn't have. "The hub decides" is only true if such a state goes nowhere else first.
- A retired key's events count up to its `notAfter`, which a replacement sets to the moment of signing, since the host has destroyed the old key by then. Once the host works on with it, everything it signs between the signing and the change would be refused as too late, for good.
- An event is signed once, when it is written, also while the machine has no hub, and is judged by the time it was written. No fixed `notAfter` therefore covers a machine that is offline for longer.
- The hub judges a posted state against its head first. A state overtaken by another is answered `not-head`, whatever became of its attempt.
- A certified (delegated) machine is in no state's `machines`; it stands by its certificate.
- A removed machine doesn't learn of it today: the app deletes its row, its credential is refused, and direct delivery leaves it out. And a host that syncs over a removal *and* a new listing sees only the newest state.
- Every state an app signs carries one change. A signed state that lists an attempt's key carries nothing else.

## The attempt

```
            code used            key posted            a state lists the key
  open ───────────────▶ redeemed ───────────▶ posted ───────────────────────▶ listed
    │                      │                    │
    └──────────────────────┴────────────────────┴──▶ ended   (a member's end, the machine's own, or its time)
```

**[binding] Who moves it.** Only the hub, each move one transaction in the Registry. `listed` and `ended` are final.

- *Listed*: in the transaction that accepts the state. The attempt becomes the machine's row: its credential is now the one in force, the old one stops there and is fenced after (owed and retried). A first enrollment gets its row and its machine project only here.
- *Ended by a member*: who made it, or an administrator. The answer is one of `ended` (also when it was already) and `listed`. Nothing of the machine in force is touched. The hub keeps who did it, and the other side is told the name: an enrollment another administrator ended reads otherwise than one whose day was over.
- *Ended by the machine*: with the attempt's own credential, for that attempt alone: the person there unenrolls or enters another code.
- *Ended by time*: an unused code after its hour, a redeemed one without a key likewise, a posted one 24 hours after its key came. Never a machine's row, certified machines, or rows without a key.
- *Refused*: a state that newly lists the key of an ended attempt is answered `409 attempt-ended` and nothing of it is kept. A key posted once is never taken for another attempt.
- *Listed after all*: an attempt whose key the head lists is listed, checked before any end. (A hub rolled back for a while accepts such a state without knowing attempts.)
- From the use of its code on, an attempt holds its name and its machine (by its ref, from when the hub first hears it: with the code, or from an older host with the key): another one's code, an older app's too, and another machine's use of one, are refused `attempt-open`, with whose and since when, and the person may end the first. The hub keeps with the refused attempt which one is in its way, so the sheet and the SSH card can offer that press before a code is made or after. An unused code holds nothing.

**[binding] What the attempt's credential may do** until then: post its key, read the org's state, ask how the attempt stands, give it up. Everywhere else it is no machine. The in-force credential may also ask how an attempt of its machine stands. An ended attempt's credential may still ask, for seven days or until the machine says, in so many words, that it has the end on its disk; its token goes then. Giving an attempt up isn't that word: its answer may be lost.

**[binding] The state that lists it.**

- The app sends it to the hub alone. Direct delivery waits until the hub has taken it.
- On `attempt-ended`, and when another state took its place first (`not-head`, or a fork here), the app reads the hub's chain; unless that holds the state, the signed state is dropped without asking, with the record Discard writes, and the person is told which enrollment it was (in its sheet, or by one notification where none is open). Where the attempt still stands and its sheet is open, the person can approve again; else the app ends the attempt. If the state should ever carry more than that one enrollment, it isn't dropped: it stays, as any refused change does, with the hub's reason and Discard.
- Once the signed state is kept, closing the sheet ends nothing. Only an explicit end does.

**[binding] The replaced key.** Its `notAfter` is the signing plus 25 hours: an attempt lives 24 hours from its key's coming and the signing is later than that, so all the hub took from the old key was written in that time.

- What the machine wrote with it later than that (it was away from its hub and didn't know) is signed again with the new key at the change: the same words, attestation and audience, under the time they were written. The hub can't hold those: it takes nothing under the old credential once the state is accepted. So no length of absence loses work.
- In its time the old key speaks for its own machine's writings and for nothing else: no channel, no record of the machine's, no grant made for it, no new enrollment, no return. The host destroys it at the change.
- Replacing offers no "it may be compromised". Such a key is removed with that choice, which revokes it: it then counts for nothing from the signing on, as today, and the machine is added again.

**The host.** One new file, `attempt.json`, holds everything of an attempt: key, credential, id, name, hub, pins, when, and, where the code is of an org this machine has no state of, that org's chain as verified so far. Nothing else reads it. So "which key am I" keeps its one answer, the key in force, at every moment.

- It is written before the key is posted. A crash in between posts the same key again.
- It looks for its listing every 3 s for ten minutes, every minute for an hour, then every ten minutes, and at each `state` notice, link stop, start and network return. It reads with the attempt's credential, then with the one in force: after a win the old one is refused, after an end the new one.
- **[binding] The change** happens when a state it verified lists the ref with the attempt's key. One durable write marks `attempt.json` as taken. From there it only goes forward: key, grants, enrollment and org files are written from it, in memory all of it changes in one step, and the file goes last. A start that finds the mark finishes the writes before anything is served. A write that fails under a running host ends every channel and link there: nothing is served until a later try has finished them, and what the newest state asks of the machine's grants is then done again.
- Grants stay where the org, hub and recovery key are the same, and only then.
- **[binding] The end** is taken from the hub's word for this attempt, or, once the attempt's 24 hours are over, from a refused credential. Never from silence. Then the file and its key are destroyed and the machine is as it was. A first enrollment leaves the machine unenrolled.
- Entering a code while an attempt is held first asks how that one stands. If it was listed, the machine changes over and the code isn't used. If it is open, it is given up at the hub first. If its hub says nothing, the new code is refused until it does, unless the code is another hub's: then the attempt is dropped here. While a change is half written no code is taken at all. Unenrolling destroys everything here at once and tells the hub if it can.
- `--replace` is asked only while an enrollment is in force: the head lists it, or none was read yet.

**Every crash and lost answer.**

| Where it stops | What then |
|---|---|
| the app, before the code was shown | nobody has the code; it lapses in an hour and holds no name |
| the app, after the code was shown (closed, quit, crashed) | its id was written down before the code was shown; at its next sign-in the app ends every such attempt whose key isn't in its signed, waiting change |
| the id, or the key that came, can't be written down on the Mac | no code is shown and nothing is offered to approve |
| the redemption's answer lost | the same code again gives a new credential, as today |
| the host, before or after its key arrived | the same post again; the hub answers the same |
| the end's answer lost | asked again until answered; repeated ends change nothing |
| end and state at the same moment | the hub takes them in order. Ended first: the state is refused and dropped. Listed first: the end answers `listed`, and the sheet says that it was enrolled |
| the state accepted, its answer lost | the app reads the chain, as today |
| another state accepted while this one waits | dropped, as above |
| the attempt ended while its signed state waits | it stays written down on the Mac until that state is settled: by it the state is known for its own, and dropped |
| the Mac asleep past the code's hour | the hub is asked before the sheet calls it over: a key that came in time has its day |
| the state accepted, the host off | it changes over at its next look, with either credential |
| the host, in the middle of the change | finished at start |
| the attempt ended, the host off for a month | the one in force works and tells it; a first enrollment sees its credential refused after its time |

**The app.**

- Before the code: which name, checked against the head. A name whose ref is no longer listed belongs to that computer for good. By SSH the app knows the ref and refuses or allows. By code the ref isn't known yet, so it asks: the same computer as before, or another; for another it offers a free name (`studio-2`). A host of this build also says its ref when it redeems, and the hub refuses a name that isn't that ref's (`name-retired`) before any credential is made. An older host is refused when it posts its key.
- Before the code of a replacement: "keeps working until the new key is approved", or, where the hub or the host is older or the host can't be asked, what stops. The hub says so in `/api/me`, the host by a capability on its link. What counts is the mint's own answer, read before the code is shown: without the mark there, the sheet says what stops.
- The compare step names who else has rights on the machine, since they stay.
- Cancel, close, expiry and a failed SSH run end the attempt, unless its key is in a signed state that waits. Once the key is posted the sheet's time is the attempt's, not the code's.
- A second computer with the same ref (a copied MAWS folder) can't post its key under another name: the hub keeps that refusal with the attempt, and both ends say whose identity it is.
- An SSH run that stops says "nothing is left" once the hub ended the attempt, and what is unsure where it couldn't ask. A machine left behind by an older attempt (`left-enrolled`), and a name another enrollment holds, is ended and tried again on a press, never by itself: the enrollment may be another person's. The press ends the one it was shown for and no other.

**Rows stuck today** (#945): an active row with a posted key whose name and ref the head doesn't list. Its maker or an administrator may end it by the same route. Never by itself: an older app may still hold its signed state.

## Removal

**[binding] The hub.** A state that lists a machine's ref no more is its removal. The same transaction writes down that its row leaves; the row, credential and project go right after, retried until done, whatever app signed it. The app's own delete stays for older hubs and finds nothing to do. The leaving machine's credential may read the chain up to the state that dropped it and nothing else, for 30 days or until the machine says, with it, that it has taken the removal. It says so once that is on its disk.

**[binding] The host.** The ground is a step on the verified line: a state that lists its ref, then one that doesn't, counted from the head it holds, wherever in what it adopts that step stands. Nothing else: not a refused credential, a hub that is away, an older head, its ref with another key, or states from before it was ever listed. A certified machine has no such step; it ends as today, with its certificate.

- All grants end. What is needed to refuse an old grant's return is kept.
- It counts as not enrolled: adding it needs no `--replace` and begins with no rights but the owners'.
- Its key isn't destroyed. If the owner's recovery key later says those states were forged, the machine speaks again, still without the others' rights.
- The intent is on disk before the adopted states are, so a crash between them can't lose it.

*Removed while off for weeks.* At its next start it reads the chain up to its removal and ends the rights. After 30 days off its credential is gone and it learns nothing. It then serves nobody through the hub. Whoever reaches it directly with nothing newer than it holds finds it as it was, but it refuses every act, its state being older than 30 days (as today). When it is added again, its first read passes the removal and the rights end before it serves anyone.

**The Mac.** One place, `src/main/machines/departures.ts`, hears of every other machine that was removed or re-enrolled and tells each store. It walks the verified chain, so a Mac that was away learns the same as one that wasn't, and a removal followed by a new listing counts as a removal.

- **[binding]** This Mac's own machine is never told of: its ref names local work.
- **[binding]** Each store has its own mark (the last state it was told of, by version and hash) and moves it in the same write as the clearing it belongs to. So a store that couldn't answer is told again and no other is, and nothing made since is cleared twice. After a recovery that rewound the chain, the walk begins at the last state both lines share.
- A missing mark (the first run of this build, a lost file) begins at the head held then and tells nothing.
- A certified machine isn't in the chain's `machines`, so the mark also carries those as last seen, with their delegations. One leaves when no certificate and no delegation the head lists stands for it any more, and then counts as removed.
- A mark moves only when there is something to clear, or other certified machines to remember: walking the same quiet states again tells nothing. Where an older build reads the store's file strictly, the mark is kept in a place it passes over, so a version put back reads the file as ever. Half of the stores lose their mark at that version's next write; a removal while it ran is then not told to them after the update (a missing mark). That is accepted.
- What a window holds (the layout, the terminal ends) asks the same walk through main (`machines.departures`), each with its own mark.
- Signed out, or a certificate that lapsed, is not a removal, and nothing is told.

I chose clearing over binding: eight stores hold a ref, most in shapes of their own, and one walk is smaller and can be tested whole. The sealed store stays bound as it is. X12's kept answer (`src/main/machines/said.ts`) joins this list though it is bound to the machine's keys too: what a machine said under other keys goes from the disk, also for a Mac that was away.

Rows that came out of the building otherwise than first approved, and were approved so on 30 December: the SSH link, New chat's place, the sidebar removals owed, the sent-words records, and that a chat whose unsent words are only here stays to show them.

| Store | Re-enrolled | Removed |
|---|---|---|
| kept conversations, waiting words | go (the sealed store, as today), with a word where a waiting message of the person's goes | the same |
| unsaved edits, drafts held here | stay as text here | stay as text here; so do, for this run, the words of a chat's box that was open in it, though the machine had saved them |
| remembered questions; what the machine said of itself (X12) | go | go |
| layout and browser tabs, folder rows | stay | go, said once. A chat with unsent words of the person's here stays and shows them: where it was shown, else as a tab of the space shown |
| page storage | goes (as F5 built it) | goes |
| SSH link | stays; its next use compares the key there with the listed one | goes, judged by the head at each reading, with no mark: one that outlived a removal nobody saw is checked at its next use like a re-enrolled machine's |
| New chat's place | stays, must be opened again (X7) | stays, named as no longer one of the person's machines, with Discard; added again, it must be opened again. Cleared, the chat would be one of this Mac without a word |
| terminal ends owed, sidebar removals owed | go; the person is told which folder was not removed | go |
| sent-words records | stay: the machine's ledger still says what became of a message, and a waiting one's line says why it wasn't sent | go; how many waiting messages were not sent is said. One that didn't go, or that nobody can say arrived, stays with its words in its chat for this run |
| grants this Mac gave, and the one this member has there | stay | go: never offered again |

Words a person typed are theirs, not the old enrollment's. Unsaved edits and drafts are never sent or saved by themselves; a save or a send to the machine's new enrollment is checked as after any reopening (X7), and they end as they do today.

The review of a removal ("Drop…" in the machine's row, and "drop" wherever the app names that press) says what happens to people first, before what is signed: what goes on every Mac, what stays there as text, and what becomes of the others' rights. A machine of this build says that it ends them (`rl2.removal`); of one that can't be reached the review says so, and what an older one does.

## Mixed versions

| | What holds |
|---|---|
| older hub | takes no mark. Everything as today; the app says before the code that a replacement interrupts, ends nothing, and still names what was left |
| older app | its attempts carry no mark: the hub and the host treat them as today. It can end nothing. Its state for a row ended by someone else stays "refused by the hub" with Discard |
| older host | throws its old key away when it posts, as today. The hub still keeps both, so a cancelled one can be enrolled again under its name. It asks for `--replace` after a removal and keeps its grants, also if it is updated after the removal, since it then holds the state that dropped it: the app says so when it signs the removal, if the machine is known to be older, and that updating it first ends them |

**Order of a deploy: the hub first.** Then hosts and apps in any order. The hub may be rolled back: attempts then stand still, and rows already made are ordinary rows. A signed state that waits then is still accepted by the older hub, which doesn't know the attempt's credential: that machine is dark until the hub is rolled forward (which completes it) or is enrolled again.

## Acceptance

Against a real hub (the repository's local one), a real signer and real host processes, a Mac and a Linux host, over the hub and directly.

1. Broken off after the code was used, by the app and by the host, at each row of the crash table: the name enrolls again, with no hand on the hub.
2. A signed state waits on one Mac while another administrator ends the attempt, and the other way round. One wins; the Mac says which; no machine stands on a state the hub lacks.
3. The same computer with a new key, a chat running and a terminal open: nothing stops until the change, and then only the link, once. Cancelled before and after the comparing: nothing stops at all. Its events from the whole time are taken by the other machines, also when it was away from its hub for days meanwhile.
4. Killed at every write of the change: it starts with one identity.
5. Another computer asks for the old name: refused before a code is made (SSH) or before a credential is (code), a free name offered.
6. Removed with other people's rights on it, added again, at once and after both were missed: only the owners have rights.
7. Removed while a chat runs, a message waits, a file is unsaved (it stays), a folder, a page and a terminal are open, on two Macs, one away: each row of the table on both. Then the same re-enrolled.
8. Older hub, host and app, each alone in between.

## Milestones

- **M1, the attempt**: hub, host, sheet, SSH. Points 1 to 5 and 8.
- **M2, removal**: hub, host, the departures and the words. Points 6 to 8.

## Verification

This document gets one architectural review. Tests first for the hub's moves, the host's change and the rights. Each pull request is reviewed at `high`. Pictures, light and dark, of what a person sees anew; its words go to the dispatching session before they are final.

## Risks

- **A hub that lies.** It can end, refuse and delay, as it always could. It can't list a key nobody signed, and the machine in force goes on without its word.
- **Two credentials for one machine.** The attempt's is refused by default: the hub's one resolver doesn't know it, and only the four routes ask for it by name.
- **A longer `notAfter`.** It would let a stolen old key sign the machine's events for a day. Replacing isn't the answer to a stolen key; removing with "it may be compromised" is, and revokes it.

## Out of scope

A fresh identity for a copied profile; a shown label beside a bound name; replacing a machine's key over SSH; attempts of the `deployment admin` command line, which stay unmarked.

## Progress

- [x] M1, on branch `rw11-h3`
- [x] M2, on branch `rw11-h3-removal`

## Outcomes & Retrospective

Both parts stand as designed. An enrollment that breaks off can be entered again under its name without a hand on the hub, a machine keeps its old identity until the org lists the new one, and a removal ends the machine's rights on the machine, at the hub and on every Mac.

What building it taught:

- **The end of an enrollment is not a state only one side reads.** Each of the host, the Mac and the hub can be the one that was away, so each asks the hub or the chain and none counts on being told. The reviews' findings were nearly all of one kind: two of these steps read at once, or in the other order.
- **A store that keeps something of a machine keeps its own mark too**, in the same write. One mark for all would have lost what a store hadn't written yet when the app was killed.
- **What a person wrote is in more places than a draft**: the box, a save on its way, a message that didn't go, one nobody can speak for, and words typed before a stored draft was read. The design named two of these; the rest came out of the building and its reviews.
- **What isn't covered:** a machine whose MAWS is older than this keeps other people's rights through a removal, and says nothing of it itself. The review of the removal tells the person to update it first.
