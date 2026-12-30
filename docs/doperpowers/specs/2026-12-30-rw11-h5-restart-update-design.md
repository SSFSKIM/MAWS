# Restart and update: one press, and what it stops (RW11 H5)

> **Parent:** [Adding, seeing and repairing a machine](2026-12-30-rw11-hosts-design.md), child H5, base `ef81bbe28e`. Uses X5 and X12. What the parent binds ("A press that changes a machine", its table of routes, point 4) isn't repeated; this settles how.
> Two pull requests: a restart over the link (M1), then update and what goes over SSH (M2).

## Purpose

A machine that worked doesn't any more, or runs an older MAWS. The person presses once on this Mac, having read what stops, and it works again; or they are told truly that nothing can be done from here, and what to do there.

## What was checked first

From the code of the base, by reading; each is proved by a test or a hosted run before it is relied on.

- Chats run in processes of their own. They go on while the engine host hands over, after it crashed, and while `mawsd` restarts, and the next one takes them up again.
- A handover waits for the MAWS tool calls under way, without an end. After ten seconds it answers `deferred` and goes on waiting by itself.
- A part that hit the crash limit isn't started again by itself. A part whose place is held is tried again by itself, at least once a minute, so a press that only tries again adds nothing. What `mawsd` has besides is a kill.
- `host.restart`'s code kills a holder that doesn't answer, and ends another build's engine host without a handover. **A remote press must not reach that code.**
- An engine host that can't write its ledger can hand over. If the disk is still full its successor can't write either, and a failing journal can end chats that ran well until then.
- Terminals have no handover. A terminal service that stops takes its shells with it. After an update the older one serves on until its last shell ends. **Its count of shells leaves out terminals opened before a chat,** so an update can replace one that still runs them.
- A restart of `mawsd` drops every connection of the machine for a moment, ends pages an agent has open in the machine's own browser, and cuts what goes through forwarded ports.
- An update over SSH exists: a lock on the machine, a comparison of builds there, the release copied whole, then one flip of a link, then the service's restart. Started again it finishes what was broken off. It checks the machine's ref, not its key, asks for no right and no confirmation, says nothing of what stops, and forgets itself when the app quits.
- MAWS on a Mac has no updater of its own.

## What each fault gets

**[binding — the page offers nothing that can't help]**

| The machine says | Press | What it does there | What stops |
|---|---|---|---|
| Chats' part stopped | Restart chats | starts it with a fresh count of crashes | nothing |
| Chats' part can't write down what is asked | Restart chats | first writes and removes a small file where the ledger is; then the handover | no chat; an unanswered side question and a connector's sign-in may end |
| Chats' part held by another build | none | – ; it goes on by itself once the other has nothing left to run | – |
| A part's place held without an answer | none | – ; it is tried again by itself, and restarting the machine mends it | – |
| Terminals' part stopped | Restart terminals | starts it | nothing: its shells ended with it |
| Terminals' part held by another build | Restart terminals… | asks it to exit | every terminal there; which ones isn't known |
| Terminals run on in the older service after an update | End older terminals… | asks it to exit | every terminal there, by name |
| Silent, and linked over SSH | Look over SSH… | below | below |
| Older MAWS | Update MAWS…, or what to do there | below | below |

Where the small file can't be written the act is refused before anything is touched: "M's disk is full. Free some space there, then try again." No press ever kills a part.

## What stops, asked of the host

**[binding — rights and leaks]** `machine.stops {of}`, a call of the endpoint beside `machine.check`, `of` being `restart-chats`, `restart-terminals` or `update`. Capability `rl2.machine-restart`.

- It is answered only to a reader who may manage the machine at that moment; anyone else is refused with the reason every other act gives and learns nothing.
- It starts and wakes nothing. It reads what `mawsd` and its endpoint hold already and, where the terminal service runs, that service's list.
- It gives `stops` and `goesOn`: chats and sessions this reader may see in the machine's listing, terminals of sessions this reader may view, and pages open in the machine's own browser for such sessions. Each has a kind, an address and, for a terminal, its folder. Titles are the window's to add, from what it has already.
- What the reader may not see is left out of the lists, and the answer is byte for byte the one of a host without it. The sentence that other people's work there may be interrupted is the window's and always stands.
- What it can't find out is `known: false`, never an empty list.
- It gives `start`, a random word for the part as it stands now, new whenever the part's process or its fault is another. It gives one only where there is something to press: a part with a fault of the table, or an older terminal service with a terminal in it that this reader may view. Otherwise it says `nothing`, the same for a resting part, a well one, and an older terminal service that holds only what this reader may not see. So the word tells nobody that a part rested or woke, and nobody ends terminals none of which they were shown.

An older terminal service is told in the same way: `machine.check` answers, beside the statement and not in it, `older: true` where the reader may manage and may view a session with a terminal in it. X12's statement stays free of anything that comes from a session.

## The restart

**[binding]** `machine.restart {part, start}`, an act of the endpoint, `machine-admin`, with the step-up every such act takes, under the endpoint's own ledger.

- *What was shown.* `start` is what `machine.stops` gave. Another one there, a part that is well again, or one for which this reader would now be told `nothing`: refused `changed`, nothing done, and the page reads the machine again.
- *Bound.* The act names the machine's ref and travels on a channel opened under its key. Main keeps the binding (person, ref, keys) the question was asked under and sends nothing under another.
- *One at a time.* A second press while one is out on that part is refused `busy`: "It is being restarted already."
- *Its end.* `done` says `started`, or `waits` where the handover is put off. It says no count and no reason, since either would tell that somebody's tool runs. The page then says that it restarts once what is being done there is at a point where it can.
- *The result* is the machine's next statement. The page asks for it at the act's end and says what that says, also where it is the same fault again.
- *A lost answer.* Main writes the press down before a copy leaves: the operation, the binding, the part and the time, no names. An unsettled one is asked about at the next channel and after a quit, for as long as the ledger answers, and never sent again. `mawsd` ending in the middle leaves it `expired`. Then the page says that M can't say whether that press did it, and what M says of itself now.
- *An endpoint that can't write* refuses it, as every act. The page says so and gives the line to run there.

**[binding]** The host gets one operation of its supervisor for this, `renew(part)`: start a part that has stopped, hand over one that runs (chats), or ask one to exit (terminals). It has no way to a kill.

## Update

**[binding]** The question comes first, with from what to what and by which way. Then the run, and the page tells it.

- *The build asked for* is this app's own. It is fixed when the question is asked, and so are the machine's binding and what it ran.
- *The right.* Offered to who may manage the machine as it says now. Where it can't say, being silent or older, to its owners by the org's state. Where neither gives it, no button.
- *The confirmation* is the device's step-up over an action that names the machine, its key and the build. It is checked here and not sent: an older or a stopped MAWS there couldn't take it.
- *The machine.* Over SSH its ref and its key are read before anything changes and compared with the org's state, also while MAWS doesn't run there, from what lies on its disk. Another key is another machine: refused, nothing changed.
- *What stops* is `machine.stops {of: 'update'}`. A machine that can't answer it: "What this stops isn't known". Terminals and chats go on; the drawings' stopped terminal is not what happens.
- *Written down* before SSH opens: the binding, both builds, the time, and the last step reached. After a quit the page says when it was asked and that MAWS closed before it ended. It is settled by the build the machine names at its next channel and is never begun again by itself.
- *The result* is the machine, up, naming that build. The command's end alone is "It is in, and M hasn't answered since". Another build than the one asked for is told by its number.
- *Two people:* the machine's lock and its comparison decide. Who comes second is told that it is up to date, or newer.
- *Afterwards* chats take the new build at a quiet moment by themselves, and terminals stay on the older one until they end. The sheet says both beforehand, always, whether or not any run.
- The terminal service counts every shell, those opened before a chat too, so none is taken for empty.

**Where there is no link over SSH.** Linux: the machine's own install line, typed and not run, in a terminal there that the person sees; H2 owns the terminal and the line. Without the right to a terminal, or on a machine whose MAWS has none to give, the line with a copy of it. A Mac: "MAWS on M is updated at M: install the newer MAWS there and open it." No button.

## A silent machine that is linked over SSH

**[binding — nothing is claimed before it was looked at]** Silence doesn't say whether the service is down. So the press is "Look over SSH…", beside Try now. It changes nothing by itself. It finds one of these and offers one press for it:

| Found | Said | Press |
|---|---|---|
| SSH doesn't answer either | M doesn't answer over SSH either. Nothing can be done from here | – |
| Another machine or another key there | what is at that address isn't M | – |
| MAWS isn't running | MAWS isn't running on M | Start it |
| It runs and doesn't answer its own command line | MAWS on M doesn't answer | Restart it; says that the machine's connections drop and agents' browser pages end |
| It runs and answers | MAWS runs on M. What is in the way is between the two | – |
| It is older (Linux) | the same, and which it is | Update |

Start and restart are `mawsd restart`, a fixed line; the chats and terminals there stay. The right, the confirmation, the record and the result are those of an update.

## One place for the words

`condition.ts` takes what is under way for a machine, handed over with its state, so that every surface says "being updated" or "restarting" for it, and none says "doesn't answer" for a silence the press made. That lasts until the result, and no longer than five minutes; then the machine is told as it is. The presses `restart-chats`, `restart-terminals` and `update-maws` stay on the faults they mend and leave those of the table's "none"; two names are new, `end-older-terminals` and `look-over-ssh`.

## Older on either side

| | |
|---|---|
| older host, this app | no capability: no restart is offered, the words are today's; an update as above, "not known" |
| this host, older app | it never asks; nothing of what it does today is another |
| an older engine host under this `mawsd` that can't hand over | `machine.stops` says that it can't be restarted from here, and the page says what to do there |
| an older terminal service | as the table says; one from before every shell was counted keeps its own count |

## Acceptance

On hosted machines with fresh homes and test orgs, a Mac and a Linux host, over the hub and directly, a chat and a terminal session running.

1. *Each row of "What each fault gets"* made on a real host and pressed: it works again, or the page says what to do. Every process of every chat that ran before is the same one after a restart of chats. None is killed.
2. *Rights.* The four readers of X12, and one whose right goes between the question and the press: who may not manage learns nothing and starts nothing. `machine.stops` of two hosts beside each other, one with a private session, a terminal and a browser page in it: byte for byte the same to a manager who can't see them.
3. *Broken off:* the link cut before the act leaves, before its claim, before its answer; the app quit; `mawsd` and the engine host killed; the machine rebooted in the middle. At most one restart each, and the page true each time.
4. *Two at once:* the same press from two Macs; a restart during an update and an update during a handover that waits; two updates to different builds.
5. *A full disk:* a restart is refused and the chats run on; an update is refused before the copy, and one that fills up in the middle leaves the old build running.
6. *An update killed at each step* on Linux: the old build or the new one runs, and the next press completes it. A shell opened before a chat, and one in a session, live through it.
7. *Another machine at the address,* the same ref with another key, running and stopped: nothing changed there.
8. *Older on either side,* each row of its table, against the last released build.
9. *The words.* During a restart and an update every surface says the same of the machine; the result is the machine's own. Pictures beside 07 and 08, light and dark, and of each question.

*Verification.* One architectural review of this document. Tests first for the rights, the cut, `start`, `renew` and the record. Each pull request is reviewed at `high`.

## Plan of Work

### M1 — Restart over the link
`renew`, `machine.stops`, `machine.restart`, the record, the page's question and result, the terminal service's true count. Points 1 to 5, 8 and 9 for it. It adds to the page and is landed after it (`rw11-h1-page`).

### M2 — Update, and over SSH
The update's question, binding, record and result; Look over SSH; the ways without a link. Points 4 to 9. The terminal with a typed line comes from H2.

## Risks

- **A restart that waits for long.** A tool call may hold a handover for hours. The page says that it waits; ending that chat is the way to hasten it.
- **A step told by its time.** A manager sees that a restart took long, and may guess that something ran. No answer says it.
- **A fault that comes back.** A part that crashes for a reason of its own stops again. The page says so with the time, and offers the press again.

## Out of scope

A kill of a part that doesn't answer; an update a host fetches for itself; an updater for the Mac app; moving running shells to a new terminal service; restarts of sminos (H2).

## Progress

- [ ] M1
- [ ] M2

## Outcomes & Retrospective

Pending.
