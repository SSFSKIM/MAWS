# Restart and update: one press, and what it stops (RW11 H5)

> **Parent:** [Adding, seeing and repairing a machine](2026-12-30-rw11-hosts-design.md), child H5, base `ef81bbe28e`. Uses X5 and X12. What the parent binds ("A press that changes a machine", its table of routes, point 4) isn't repeated; this settles how.
> Two pull requests: a restart over the link (M1), then update and what goes over SSH (M2).

## Purpose

A machine that worked doesn't any more, or runs an older MAWS. The person presses once on this Mac, having read what stops, and it works again; or they are told truly that nothing can be done from here, and what to do there.

## What was checked first

From the code of the base, by reading; each is proved by a test or a hosted run before it is relied on.

- Chats run in processes of their own. They go on while the engine host hands over, after it crashed, and while `mawsd` restarts, and the next one takes them up again.
- A handover freezes every chat first and then waits for the MAWS tool calls under way, without an end. An update avoids that: the older host is served until none is under way, and asked then.
- A machine says again that its chats' part is well as soon as another one is connected, before that one said whether it can write.
- An install over SSH goes on on the machine after the connection is gone. It may wait two minutes for the lock. A second one of the same build restarts the service again.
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
| Chats' part can't write down what is asked | Restart chats | hands over at the next moment when none of MAWS's tools is at work, and serves until then | no chat; an unanswered side question and a connector's sign-in may end |
| Chats' part held by another build | none | – ; it goes on by itself once the other has nothing left to run | – |
| A part's place held without an answer | none | – ; it is tried again by itself, and restarting the machine mends it | – |
| Terminals' part stopped | Restart terminals | starts it | nothing: its shells ended with it |
| Terminals' part held by another build | Restart terminals… | asks it to exit | every terminal there; which ones isn't known |
| Terminals run on in the older service after an update | End older terminals… | asks it to exit | every terminal there, by name |
| Silent, and linked over SSH | Look over SSH… | below | below |
| Older MAWS | Update MAWS…, or what to do there | below | below |

No press ever kills a part.

**[binding — a successor that can't write may end chats that ran]** The handover needs room: the ledger opens for writing, a file beside it takes a write and a sync (the ledger itself is written nothing), and the disk has what taking the chats up again needs, with a margin. This is looked at when the press comes, at the quiet moment, and again in the step before the handover. A chats' part that stopped is started only where there is room too, since that one takes up the same chats. Where it fails the press is refused, or the handover doesn't happen, and the part serves on: "MAWS can't write on M now. Its disk may be full." Only where the free space itself was found too small does it say that it is.

## What stops, asked of the host

**[binding — rights and leaks]** `machine.stops {of}`, a call of the endpoint beside `machine.check`, `of` being `chats`, `terminals` or `update`. Capability `rl2.machine-restart`.

- It is answered only to a reader who may manage the machine at that moment; anyone else is refused with the reason every other act gives and learns nothing.
- It starts and wakes nothing. It reads what `mawsd` and its endpoint hold already and, where the terminal service runs, that service's list.
- It gives `stops` and `goesOn`: chats and sessions this reader may see in the machine's listing, terminals of sessions this reader may view, and pages open in the machine's own browser for such sessions. Each has a kind, an address and, for a terminal, its folder. Titles are the window's to add, from what it has already.
- A terminal is told only to one who also has the right to terminals there. The asker may name the chats not started yet that it holds terminals for, and those are told too. A manager without that right is always told that which terminals run isn't known.
- What runs under a chat is told by the record of the engine session it runs as now. An older record of the same chat, from before a `/clear`, says nothing of it, and where two can't be told apart it is left out.
- What the reader may not see is left out of the lists, and the answer is byte for byte the one of a host without it. What may end of other people's is the window's to say, by the press, whatever the answer: where terminals end "Terminals other people opened there may be among them.", under Stops, and of an update "Other people's work there may be interrupted." A restart of chats ends nobody's, so it says none.
- What it can't find out is `known: false`, never an empty list.
- It gives `start`, a random word for what was shown: the part as it stands and, where terminals would end, exactly the ones in the list. Another process, another fault or another terminal that this reader may see makes another word; a hidden one doesn't. It gives one only where there is something to press: a part with a fault of the table, or an older terminal service with a terminal in it that this reader is told of. Otherwise it says `nothing`, the same for a resting part, a well one, and an older terminal service that holds only what this reader may not see. So the word tells nobody that a part rested or woke, and nobody ends terminals none of which they were shown.

- `quiet` says that the press waits for a quiet moment. What the question says of what happens, and whether there is one, go by this answer and never by what the page had of the part before: a part told as stopped may run by then. A press with `quiet` is never sent without the question.

Terminals that run on in an older service are learned of from this call alone, and X12's statement stays free of anything that comes from a session. Main asks it for `terminals` with the page's look where the reader may manage the machine and use its terminals, and names the chats not started yet that this window holds terminals for, so that a shell opened before a chat is found too. While the statement says that the terminals' part is well, `can: yes` with terminals listed means that some run on there. An answer that doesn't know, a refusal or none says neither that some do nor that none does. "Ended" takes an answer that knows and lists none; where none comes after the press, the page says that M can't say whether it ended them. The offer goes with either right, and an answer that comes under other rights than it was asked under is dropped.

## The restart

**[binding]** `machine.restart {part, start}`, an act of the endpoint, `machine-admin`, with the step-up every such act takes, under the endpoint's own ledger.

- *What was shown.* `start` is what `machine.stops` gave. Another one there, a part that is well again, or one for which this reader would now be told `nothing`: refused `changed`, nothing done, and the page reads the machine again. For terminals it is compared once before anything stands still for it, so a word that nobody was given holds up nobody. Then the comparing and the exit are one step, with no start let in between; one that would come is held for the new service.
- *Bound.* The act names the machine's ref and travels on a channel opened under its key. Main keeps the binding (person, ref, keys) the question was asked under and sends nothing under another.
- *One at a time.* A second press while one is out on that part is refused `busy`: "It is being restarted already." This Mac refuses it too, while the question of one is being confirmed and for five minutes while nobody has said what became of one, and it never writes over the record of one that isn't settled. A confirmation that is cancelled leaves the question as it was.
- *Its end.* `done` says that it was taken, the same whether it acts at once or waits for a quiet moment, since the difference would tell that somebody's tool runs. For chats the page says beforehand that it happens at the next quiet moment, and until then that it was asked, and when. While it waits `machine.stops` says `asked` beside the fault, so a page learns there that it was given up: the fault stands and nothing is out.
- *The result* is the machine's statement: the part is well, told after the press. For that, "can't write" ends only when the ledger of the new part, another process, has answered. A part that is well doesn't say that each chat was taken up; a chat that wasn't says so itself, where it is seen.
- *A `mawsd` that starts anew* forgets a handover that waited. Another start of the statement's mark is no proof of one, since a clock that goes back makes one too. So main asks `machine.stops` then: with `asked` the press goes on waiting, and without it the page says that the restart didn't happen since MAWS there was itself restarted first, and offers the press again.
- *A handover that is given up while it waits*, for want of room say, moves no statement. `machine.stops` says `asked` as long as a press on the part is out. While a restart of chats waits, main asks it when the machine's page is open and at a new channel, once a minute at most. An answer with a fault and without `asked` ends the wait: the page says that it didn't happen, why where the answer says it, and that chats run on. It offers the press again where the machine could do it, and is asked further until then. That reason ends with the fault it was given for. `nothing` ends nothing, since the machine's next statement does, and an answer that doesn't come changes nothing.
- *A lost answer.* Main writes the press down before a copy leaves: the operation, the binding, the part and the time, no names. An unsettled one is asked about at the next channel and after a quit, for as long as the ledger answers, and never sent again. `mawsd` ending in the middle leaves it `expired`. Then the page says that M can't say whether that press did it, and what M says of itself now, also beside a part that is well, until the next press or the app's quit. One that nobody has answered for waits for no quiet moment, since nobody said that it was taken: it is told as under way for five minutes at most, then as "M can't say yet whether…" beside what M says of itself, with the press offered again where M allows it. It is asked about all the same.
- *An endpoint that can't write* refuses it, as every act. The page says so and gives the line to run there, `mawsd restart`, since a new one opens its record again. No other refusal has a line: without room a restart by hand is the one that can end chats, and a chats' part too old to hand over refuses that one too, so only restarting the machine mends it.

**[binding]** The host gets one operation of its supervisor for this, `renew(part)`: start a part that has stopped, hand over one that runs (chats), or ask one to exit (terminals). It can't kill anything that ran before the press; a successor it starts itself that never answers is stopped, as at any start. A terminal service that refuses this build is asked to exit only while it is the process the reader was shown. One that was asked and doesn't go is let go of after a while: the press is over, the place is held without an answer, and nothing is started in it.

## Update

**[binding]** The question comes first, with from what to what and by which way. Then the run, and the page tells it.

- *The build asked for* is this app's own. It is fixed when the question is asked, and so are the machine's binding and what it ran. Main holds the question, and takes it back when the person, their right or the machine's key is another: what it showed is shown no longer, and it is asked anew for who is here then. The machine's silence takes nothing back.
- *The right.* Offered to who may manage the machine as it says now. Where it can't say, being silent or older, to its owners by the org's state. The right the channel itself came with counts besides: without `machine-admin` there it is refused, though the machine hasn't said so yet. A machine that said it removed this device is asked nothing, whatever this Mac's copy of the org's state holds. Where none gives it, no button.
- *The confirmation* is the device's step-up over an action that names the machine, its key and the build. It is checked here and not sent: an older or a stopped MAWS there couldn't take it.
- *The machine.* Over SSH its ref and its key are read before anything changes and compared with the org's state, also while MAWS doesn't run there, from what lies on its disk. Another key is another machine: refused, nothing changed.
- *The last look is made on the machine.* The release that arrives brings its own installer, which is told what was confirmed: ref, key, profile, unit and the build that ran. Holding the lock it compares them again, directly before the flip, and refuses `changed` with nothing touched. An update that ended between the flip and the restart is completed through the same look: what is there, what runs, the time and the room. What this Mac alone knows, the right and that the same person is signed in, it reads again before it lets go of the last piece of the copy; without that piece nothing there begins.
- *It ends or it never will.* The installer flips nothing once ten minutes have passed since the machine began to wait for the last piece, its unpacking included, by the machine's own running and not its clock. So an old build after twelve minutes from the last piece is an answer.
- *The restart* is waited for as long as the service manager may take to stop one that hangs and start the next. While its job is under way, or the manager doesn't say that it isn't, nothing is put back; where the wait ends before it, it isn't known. One that failed may have stopped the old process: the old release is current again, is started, and counts once it has lived for three seconds. Where nothing runs then, that is what is said.
- *Room* is judged once what ended attempts left is cleared: copies while the installs' lock is held, and upload folders that no process there names.
- *What stops* is `machine.stops {of: 'update'}`. A machine that can't answer it: "What this stops isn't known". Terminals and chats go on; the drawings' stopped terminal is not what happens.
- *Written down* before SSH opens: the binding, both builds, the time, and the last step reached. After a quit the page says when it was asked and that MAWS closed before it ended. Before the last piece of the copy went, that is an end too: nothing began there and nothing will, so it is told as closed and not as unknown. An end without an answer after it, the installer killed, say, leaves the record open: the run says that it was broken off, and the machine's word or its time settles it. A press after one that is open keeps the first one's record until its own last piece goes. The new build at the next channel settles it. The old one settles nothing before those ten minutes are over: it isn't known, and it may still be going on. It is never begun again by itself.
- *Whose it is.* A run is shown, answered and stopped only under the binding it was begun with. Where another is there, one that can still be stopped is; one that can't goes on unseen, and its record waits for its own.
- *The result* is the machine, up, naming that build, version and commit by one handshake. A machine that answers and names no build is told as that. The command's end alone is "The update … is installed, and M hasn't answered since". Another build than the one asked for is told by its number.
- *Two people:* the installer decides under the lock. The build asked for runs already: nothing is restarted, and the second is told that it is up to date. It lies there and doesn't run yet: this one completes it. Another build than the one that was confirmed runs: refused `changed`, and the question is asked anew.
- *What was read a moment ago* is what the question shows, "as of" then. An agent's page opened since is not asked about again: it is an agent's, and opens again.
- *Afterwards* chats take the new build at a quiet moment by themselves, and terminals stay on the older one until they end. The sheet says both beforehand, always, whether or not any run.
- The terminal service counts every shell, those opened before a chat too, so none is taken for empty.

**Where there is no link over SSH.** Linux: the machine's own install line, typed and not run, in a terminal there that the person sees; H2 owns the terminal and the line. Without the right to a terminal, or on a machine whose MAWS has none to give, or whose terminals are known to be down, or where one couldn't be opened, the line with a copy of it. A machine that never said what it is gets the Mac's sentence and the line both, in the same question. A Mac: "MAWS on M is updated at M: install the newer MAWS there and open it." No button.

The question is read first, and its press opens the terminal; main is asked again before each time the line is typed. Another task that runs in the machine's setup terminal is named and left to itself, and the update waits for its end. The line is the install script's with `update` as its third word, so it asks for no code and ends once the new build runs. A second one leaves alone a service that runs that very release. What came of it is the build the machine names afterwards, never the terminal's text. Main holds no record of such a run: the sheet alone says that the machine is silent because MAWS restarts there, and the page behind it says what it says of any machine whose link dropped.

## A silent machine that is linked over SSH

**[binding — nothing is claimed before it was looked at]** Silence doesn't say whether the service is down. So the press is "Look over SSH…", beside Try now. It changes nothing by itself. It finds one of these and offers one press for it:

| Found | Said | Press |
|---|---|---|
| SSH doesn't answer either | M doesn't answer over SSH either. Nothing can be done from here | – |
| Another machine or another key there | what is at that address isn't M | – |
| Its service is there and isn't running, by the system's own word | MAWS isn't running on M | Start it |
| Its service runs and doesn't answer in time, asked without waking anything | MAWS on M doesn't answer | Restart it; says that the machine's connections drop and agents' browser pages end |
| It runs and answers | MAWS runs on M. What is in the way is between this Mac and M | – |
| It is older (Linux), whichever of these three it is | the same, and that the version there is older; of one that runs and answers, that an update doesn't change what is in the way | Update, in place of Start or Restart; also where it answers, since the ordinary offer needs the link |
| There is no such service, or it couldn't be told | what couldn't be told, and what to do there | – |

- **[binding]** *Start only starts.* It does nothing to one that runs by then, so two people who start it start it once. *Restart* names the process that was seen not to answer; another one there is left alone, and the look is made again.
- Both are fixed lines of the system's own service manager for the unit whose profile was checked in the same step (`systemctl --user`; on a Mac `launchctl kickstart`, with `-k` for the restart, which is launchd's own way to end what it starts again). Chats and terminals there stay.
- What the line goes by is read while a lock there is held, on Linux the installs' own, on a Mac one beside the profile: the unit's profile, the process, and last the ref and the key.
- Only the daemon's own word says that it answers or doesn't. A command that didn't run, or a process the system can't name, is a service that couldn't be told.
- The right, the confirmation, the comparing of the machine and the record are an update's. The result is the machine, up, with another start of its `mawsd` than the last one known; its build proves nothing here.

## One place for the words

`condition.ts` takes what is under way for a machine, handed over with its state, so that every surface says "being updated" or "restarting" for it. Only an update restarts `mawsd` and with it the link, so only for an update does no surface say "doesn't answer" of the silence it made. A machine that is silent after a restart of a part is told as any silent one, with when the restart was asked for beneath. It is said while the run goes on, and from when it could begin there until the result, for no longer than five minutes; then the machine is told as it is. Once the run was broken off, or MAWS here closed in the middle, a machine that answers is told as it is, and only its silence as an update's. It is said of a machine that was silent before too, since what a look offers begins on one that is, and "starting" beside the two for a start. The bodies that speak for the hub's copy of a machine (the board's list and the question sheet, which Fleet Web draws too) know the hub's word alone and go on saying that it doesn't answer. The presses `restart-chats`, `restart-terminals` and `update-maws` stay on the faults they mend and leave those of the table's "none"; two names are new, `end-older-terminals` and `look-over-ssh`.

## Older on either side

| | |
|---|---|
| older host, this app | no capability: no restart is offered, the words are today's; an update as above, "not known" |
| this host, older app | it never asks; nothing of what it does today is another |
| an older engine host under this `mawsd` that can't hand over | `machine.stops` says that it can't be restarted from here, and the page says what to do there |
| an older terminal service | as the table says. The word of one that can't count every shell is never taken for "empty": it is asked for the list, and one that can't be asked is left alone |

## Acceptance

On hosted machines with fresh homes and test orgs, a Mac and a Linux host, over the hub and directly, a chat and a terminal session running.

1. *Each row of "What each fault gets"* made on a real host and pressed: it works again, or the page says what to do. Every process of every chat that ran before is the same one after a restart of chats, none is killed, and a chat seen before takes an exchange after. With a private long tool call beside it, that chat is served until the handover. One whose taking up fails says so, and the page claims nothing for it.
2. *Rights.* The four readers of X12, and one whose right goes between the question and the press: who may not manage learns nothing and starts nothing. `machine.stops` of two hosts beside each other, one with a private session, a terminal and a browser page in it: byte for byte the same to a manager who can't see them, the act's answer too. A manager without the right to terminals gets no folder of one. Between question and press a seen terminal is closed and another opened: refused; a hidden one: not.
3. *Broken off:* the link cut before the act leaves, before its claim, before its answer; the app quit; `mawsd` and the engine host killed; the machine rebooted in the middle. At most one restart each, and the page true each time.
4. *Two at once:* the same press from two Macs; a restart during an update and an update during a handover that waits; two updates to one build, which restart the service once, and to different builds; two looks and two starts; a key, a right and a build that change while the copy runs and while the lock is waited for.
5. *A full disk,* also one that has room for a small file and no more, and one that fills while the handover waits: no restart, and the chats run on; an update is refused before the copy, and one that fills up in the middle leaves the old build running.
6. *An update killed at each step* on Linux: the old build or the new one runs, and the next press completes it. The app quit while the machine waits for its lock: not known until it is. A shell opened before a chat, alone in an older service, lives through it, and so does one in a session.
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

- **A restart that waits for long.** A tool call may hold a handover for hours. Chats are served as they were meanwhile, and the page says when it was asked.
- **The seconds after the last look.** A key that changes between the installer's last look and the service's restart is the same machine's; it gets the build that was asked for.
- **A step told by its time.** A manager sees that a restart took long, and may guess that something ran. No answer says it.
- **A fault that comes back.** A part that crashes for a reason of its own stops again. The page says so with the time, and offers the press again.

## Out of scope

A kill of a part that doesn't answer; an update a host fetches for itself; an updater for the Mac app; moving running shells to a new terminal service; chats that end when their journal can't be written, which is the engine host's own; restarts of sminos (H2).

## Progress

- [x] M1: the restart, played in the real app against a real `mawsd` on Linux
- [x] M2: the update, the look, the start and the restart over SSH, played in the real app against a real Linux system; a Mac's part is written as `e2e/daemon-service.spec.ts` and waits for a hosted Mac

## Outcomes & Retrospective

**M1, the restart.** Each row of "What each fault gets" that has a press works from the page: parts that stopped or can't write, over the relay and directly, and terminals of an older service, by name. The chats' processes are the same ones afterwards and take an exchange. `e2e/machine-restart.spec.ts` plays it, with the breaks, two Macs, a disk that is really full and an older build on either side.

What building it changed here:

- A press that waits can end without a statement of the machine: the room goes while it waits, or `mawsd` itself starts anew. `machine.stops` got `asked` for it, and `quiet`, because the page's own word of the part may be older than the press.
- A clock that goes back makes a new `start` too, so another start alone proves nothing, and main asks.
- An update ended shells opened before a chat. That was older than this work and landed ahead of it.
- What was asked of a machine goes when the machine leaves the org or is enrolled again (H3).
- The scene found three wrong words that the unit tests had not: what to do for a fault was still shown under "Reconnecting to M…"; a terminal its owner had just ended was called out of reach; and a part that was started and then couldn't write was told as "that didn't last", though it is another fault.

Not played: a machine that reboots in the middle, an engine host killed during a handover, a cut between an act's arrival and its claim, a chat that can't be taken up again, a Mac as the host. The last starts its parts by the same code; launchd knows `mawsd` alone, which a restart never touches.

**M2, the update, and what goes over SSH.** An older machine is updated from its page, over SSH or in a terminal there, and says itself what it runs then; a silent one is looked at, and started, restarted or updated where that helps. `e2e/machine-update.spec.ts` plays it in the app against a Linux system of its own, with a user manager, an sshd and two builds of MAWS. The old "Update mawsd" of the machine list went with it.

What building it changed here:

- The question is main's and not the window's: each has a name, and is taken back when the person, their right or the machine's key changes.
- The installer says what runs after a restart that failed. Before, it put the release back and said that the old one runs on, whether or not anything ran.
- A second install of the build that runs leaves the service alone. An install line that is run to cure a hanging service of that very build no longer restarts it; it names the command that does.
- Whoever has no link gets the same question before the line, a machine that never said what it is too.
- A machine that answers isn't called "being updated" once the update was broken off.

Left as it is:

- An update in a terminal there has no record in main: the page behind its sheet says what it says of any machine whose link dropped.
- Sentences made in main, for a file or a terminal of the machine, still say that it doesn't answer while it is updated.
- An update whose question said that the build there isn't known takes any older build that runs.

Not played: a Mac as the host (look, start and restart name launchd's one label of the account, so only a Mac that never had MAWS can show it), a machine that reboots in the middle of an update, and a home without `/proc/uptime`.
