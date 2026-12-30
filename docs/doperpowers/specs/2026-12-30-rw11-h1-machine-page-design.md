# What a machine says of itself, and its page (2026-12-30)

> **Parent:** [Adding, seeing and repairing a machine](2026-12-30-rw11-hosts-design.md), child H1 (`c5cd9af1ed`). Owns X12. What the parent binds (X12's cut and its two depths, the five kinds of fault, one thing in the way, the owner's rulings) isn't repeated here; this settles how.

## Purpose

A person can ask one question of each of their machines, "can I work there", and gets the same true answer on its page, in the sidebar, in New chat's menu and in the tab where something just failed. The answer costs the machine nothing while nobody looks.

## What the code does today

- `mawsd` knows the state of its two hosts without waking either (`hosts.snapshot`, `parked`, `refusal`). `daemon.status` wakes the engine host all the same, and carries process ids, counts of sessions, clients and pages to every member who may only list the machine. No shipped app asks another machine for it: main asks its own `mawsd` alone (`src/main/hosts/daemon.ts`), an update over SSH reads the version over SSH, and a machine's build comes with the link's own hello. Its callers over a link are tests and one deploy script.
- `mawsd` knows whether sminos is connected (the RL10 link) and what it can do, and drops the version sminos sends in its hello.
- Nothing knows Claude Code's sign-in on another machine. A chat that fails for it carries the engine's own mark (`error: "authentication_failed"` on the event), which only who sees that chat may learn from.
- The app has about 120 places that word a machine's condition ([the list](#todays-surfaces)). One silent machine is told in one session at one moment as "doesn't answer", "is offline", "isn't reachable" and "unavailable while offline". New chat's menu leaves the machine out without a word. No place tells a stopped engine host from a stopped terminal service. What an org too old to act on, or a machine set read-only, refuses is told as "busy; try again".

What finding out costs, measured with Claude Code 2.1.358 on this Mac and the current one on a pool machine (Linux), with an empty home:

| | Mac | Linux | Starts |
|---|---|---|---|
| Its version from the file `~/.local/bin/claude` leads to | a file look | a file look | nothing |
| `claude --version` | 10 ms, 26 MB | 15 ms | a process that ends |
| `claude auth status` | 50 to 70 ms, 96 MB | 67 to 84 ms | a process that ends; it opens a connection to Anthropic, asks nothing over it, and may write its own settings file |
| sminos installed; its version | two file looks | two file looks | nothing |
| sminos's service running | `launchctl print`, 10 ms | `systemctl --user is-active`, 10 ms | a process that ends |

`claude auth status` says whether a login is stored, not whether Anthropic accepts it. The page's words don't claim more.

## Design

### X12's shape

**[binding — the page, H2's last step, H5 and RW10's words read it]** One statement, `MachineSays`, in a shared module that the host writes and the app reads:

- `may`: what this reader may do there now: `chat`, `terminal`, `folder`, `manage`. Always there. It is what an act would find, not what was granted: a folder is for the member owners alone, so an administrator of a machine that belongs to the org has none. `closed` says why nothing may be done at the moment by one who otherwise could: `read-only` (the machine is set so) or `org-old` (its copy of the org's state is past the age it acts on).
- `facts`: only for a reader who holds one of the machine's own rights (`spawn`, `shell`, `machine-admin`) or owns it. `platform`, `parts` and `needs`.
- `parts`: `maws`, `chats` (the engine host), `terminals` (the terminal service), `claude`, `sminos`. Each says `is` (`ok`, `restarting`, `down`, `missing`, `signed-out`, `unknown`), and where known `version`, `built`, and `why`, one of a fixed set of words the app turns into a sentence. A resting engine host is `ok`: it wakes when it is needed. `looked`, where the fact is one only a look finds, is when that look was; a fact without it is live, as true as the link it came over. sminos has both: its connection and what it `can` are live, `installed` and `running` are a look's.
- `needs`: for each activity (`chat`, `session` for the control of a session in a terminal, `terminal`, `folder`, `page`) the parts it needs. The host says it, since a later MAWS may have other parts; an app that meets a part or a word it doesn't know treats it as not known and never as well or broken.
- `mark`: when it was cut, on one clock of that start of `mawsd`, the same for the feed and the check, so that the newer of two is known. It counts nothing.

No statement ever holds a count of anything, a session's name or id, a path, an account, an address, a process id or an error's own text. **Nothing in it comes from a session, whoever's it is**: no reader learns from it that something ran, by a state, by a time or by when it came. So the reader who manages the machine and doesn't see a private session in it learns nothing of that session here, whatever its state; H5's "what stops" is a question of its own and not part of this.

**[binding]** *Two depths.*

- *With the link.* A feed of the endpoint, `machine`, offered under the capability `rl2.machine-says`: the statement once when it is subscribed, and again whole when it changes. It holds what `mawsd` knows already: its own version, its hosts' states, sminos's connection, version and abilities, and what the last look found. A host that rests or wakes, however slowly, a restart shorter than ten seconds and an sminos that comes back within thirty as it was are told to nobody; one that comes back able to do less is told at once.
- *When a person looks or presses.* A call of the endpoint, `machine.check`: `mawsd` looks for Claude Code the way the engine host does, reads its version, asks its sign-in, looks whether sminos is installed and running, and answers with the whole statement in the same exchange. It never starts the engine host, the terminal service or an engine. Each step has a bound, and one that isn't answered in time is `unknown`. One look runs at a time; who asks while one runs is answered by the next, which starts after they asked, so that a press after a repair never gets what was true before it, and which starts only if one of them may still have it started then.

**[binding — the check runs the machine's own `claude`, which may write its settings file and reach Anthropic]** A look starts only for a reader who may start a chat there at that moment (`may.chat`): that is the right the engine host asks for the same probe today. Everyone else who calls is answered at once with their own cut and starts nothing. The check goes on one channel and is never sent again by itself on the next.

**[binding]** *The cut is made as an answer goes, not as it was asked.* What a look found is shared; each reader's statement is made from it after their rights were read again, and nothing made under older rights leaves: when rights, owners, the policy or the org's state move, a feed is held, what is queued is dropped, and the new cut goes in its place, also when the parts didn't change. Where only parts moved that this reader isn't told, nothing goes.

*Why an endpoint's name and no wire command:* the statement is cut by who asks, which only the endpoint knows, and no other caller needs it. An older host answers `not-offered`, and the capability says so before it is asked.

*Claude Code's settings folder.* A machine may hold more than one sign-in, by folder. The look uses the one MAWS there uses and says whether that is the standard one or another the machine names, never its path; the page says it when nobody is signed in. It runs as the machine's user with the login shell's environment, as a chat does, on Linux without a display. Where the machine sends its chats through the gateway, by MAWS's setting or its own, no sign-in is asked: `ok`, `why: 'gateway'`.

*Sign-in between looks* is told in the app alone, from a chat this person sees: the engine's own mark on a refused request in a session of theirs that goes to Anthropic directly makes this app say "Claude Code on M isn't signed in" until a look or a later answer in such a chat says otherwise. Words in a reply are never read for it. It is held for the run of the app and tells nobody else.

**[binding]** *`daemon.status` leaves the link.* The endpoint offers it no more; X12 is what a machine says from afar. Cutting its counts would leave process ids, "parked" against "ready" and load times, each of which tells that somebody works there. An app of today that asked would hear `not-offered`, as from a machine that never had it; none does.

### The four readers

| Reader | Gets |
|---|---|
| May only list the machine | `may`, all false. Nothing of parts, versions, platform or that they were withheld. No look |
| May start chats or terminals there | `may` as it is; all facts. A look only with the right to chats |
| May manage it, doesn't see a private session in it | the same. A test holds two hosts beside each other, one with such a session in every state, and compares every frame of the feed |
| Owner | the same, all true, but for folders on a machine of the org's |

### What is kept here

Main holds the last statement of each machine, when it was heard, whether the feed it came on still stands, and whether the last check was answered. It hands them to the window with the machine's state (`MachineState`), so that every surface reads one thing.

*Live* means a feed that opened with a snapshot on the channel that is current now. A link that shows "up" through a short loss doesn't make an old statement live. A statement is taken only if its `mark` is newer than the one held from the same start of `mawsd`, or comes from the current channel after a new start; and only under the enrollment its channel was opened with: one that arrives after the machine's key changed is dropped, not kept under the new key.

**[binding]** Only `facts` are kept over a restart, never `may`: what a person may do is the machine's to say each time. The file, `machine-said.json` (0600), holds them under the binding of the sealed store (`src/main/keep/binding.ts`: person, ref, the machine's keys). A statement bound to other keys or another person is never shown and is deleted; while the binding can't be read yet, it is neither shown nor deleted.

**[binding]** A loss of the right to know takes what was known: an answer without `facts`, the channel's own word that no right of the machine's is left, a machine that says this Mac was removed, and a machine that left the org each clear the facts from memory, window and disk before anything else is drawn. H3's list of what a departure clears gets this store from whichever of us lands second.

A statement that is held and not live is always worded with its time. Nothing in it is changed by silence. The time a machine was last heard from is one function, G1's (`lastWord`, moved beside the phase), so that the attention list and the machine's row can't name two; the phase is `phaseOf` for both.

### One place for the words

**[binding]** `src/shared/machine/` gets one pure module that takes the machine's name, its state, the way to the hub, the capabilities and the statement, and gives:

- which activities work, which don't, and which aren't known;
- the faults, each with its kind (`route`, `permission`, `service`, `bridge`, `view`), what it blocks, its sentence, its short form, and at most one press by name;
- the heading, which is the first fault by what it blocks: everything, then chats, sessions in a terminal, terminals, folders, pages, and last the view alone.

No surface makes a sentence about a machine's condition beside it. The words for one condition are the same wherever the sentence stands; short forms exist for rows.

| Condition | Kind | Sentence | On the machine's row | Press now |
|---|---|---|---|---|
| Silent past the grace | route | M doesn’t answer | doesn’t answer | Try now |
| … and the hub's sign-in here ended | route | M doesn’t answer directly, and this Mac’s hub sign-in has expired | doesn’t answer | Sign in again |
| … and the hub doesn't admit or answer | route | today's two sentences | doesn’t answer | Try now |
| This Mac is offline | route | This Mac is offline | once, under the heading of the machines | – |
| This device was removed there | permission | This Mac is no longer allowed on M | not allowed | Open Org settings |
| No right to anything there | permission | You can’t start work on M | – (it is so by design, not a fault) | – ; names who can give it |
| Set read-only | permission | M is set read-only, so nothing can be started or changed there from here | read-only | – ; where it is set |
| Its copy of the org's state is too old | permission | M hasn’t had the org’s state for a month, so it takes nothing from here | org state too old | Open Org settings |
| Its answer can't be read | service | today's sentence: an answer this MAWS can’t read; one of the two may need an update | can’t be read | – |
| Chats' part stopped | service | The part of MAWS that runs chats on M has stopped | chats have stopped | Check again; what to do |
| Chats' place is held by another build | service | Another version of MAWS on M still runs chats, and this one waits for it | waits for another MAWS | the same |
| Chats' part can't be reached | service | The part of MAWS that runs chats on M doesn’t answer it | chats don’t answer | the same |
| Chats' part can't write down what is asked | service | … takes nothing from here until it is restarted | chats need a restart | the same |
| The same four for terminals, where they apply | service | … that runs terminals … | terminals … | the same |
| A part restarting past ten seconds | service | … is restarting | restarting | – |
| Claude Code not found | service | Claude Code isn’t installed on M | no Claude Code | Check again; the line to run |
| Claude Code signed out | service | Claude Code on M isn’t signed in | needs a sign-in | the same |
| sminos missing | bridge | sminos isn’t installed on M | no sminos | the same |
| sminos stopped | bridge | sminos isn’t running on M | sminos isn’t running | the same |
| sminos has no connection | bridge | sminos on M isn’t connected to MAWS there | sminos isn’t connected | the same |
| sminos can't do what was asked | bridge | … needs a newer sminos than the one on M | – (told where it is asked) | what to do |
| An act its MAWS doesn't know | service | … needs a newer MAWS than the one on M | older MAWS, only while folders, chats or terminals can't be had for it | Update MAWS…, where offered today |
| Up, and the last check wasn't answered | view | What is below is from T; M answers, but not the last check | – | Check again |

Each sentence rests on what its own part said. "Update MAWS" is said only where the machine's own list of abilities lacks one that MAWS gives; where sminos gives it, sminos is named. A closed list of the endpoint's own acts (rights, the org's state, ports) blocks none of the five activities and is told where such an act is refused, not here.

*A look grows old.* A fact with `looked` is said as of then once a minute has passed, and never closes anything: a missing Claude Code or a sign-in may have been mended by hand a moment later. A good one doesn't certify either: the page has its age in the line under the heading, asks again as it is opened, and once that check failed says no more than that the machine answers. A row of the sidebar has no room for a time: it keeps what the last look found of a machine that is reached, and says nothing of the parts of one that isn't. Opening New chat's menu while a machine in it has a bad one asks that machine again.

What closes a machine in New chat's menu is live: the route, a permission, a stopped part that chats need. Claude Code missing or signed out is told in its row, with "See why", and the machine can still be chosen; the start itself says the truth.

*Reconnecting* stays as RW4 made it: quiet for its grace, then "Reconnecting to M…", and a fault only when it counts as silent.

*Presses.* A press is a name the module gives, and one table in the window says what it does. H2 and H5 add theirs there (sign in, start sminos, restart, update); a name with nothing behind it draws no button. Until then the page says in words what to do on the machine, with the line to run and a copy of it. The lines are those the programs know, and only where they mend it: `claude auth login`; `mawsd restart` for a part that has stopped (a new `mawsd` tries again what the last gave up on, and what runs stays); `mawsd restart --engine-host` for one that runs and can't write (it hands over, and does nothing for one that doesn't run); sminos's own load line for each system. For a part whose place something holds without answering no line is known, and the page says that restarting the machine mends it.

*What stays local:* the words of one session (its bridge, its own access, "Catching up"), of one act's end ("Not sent: …"), of a folder or file, and of what no machine can do yet. Where such a sentence gives a machine's condition as its reason, it takes the same term.

*With RW10's G1.* "studio hasn't reported since Monday" is about the attention list and stays G1's sentence, with its own rule for when. This gives the name in it a press that opens the page, and writes no second sentence.

### Today's surfaces

From the survey of `c5cd9af1ed`. "Takes" means: the surface calls the one place and loses its own words.

| Surface | Today | Becomes |
|---|---|---|
| New chat's machine menu (`composer/frame/MachineMenu.tsx`, `library/MachineMenu.tsx`, `sessions/remote-setup.ts`) | only reachable machines; the rest left out | takes: every machine of the person; what closes one, in a line, with See why |
| A tab's line (`lane-b/link-status.tsx`), a terminal's keys, a saved conversation | `phaseWords`, `view-words` | takes, with "See M"; the service's sentence comes from X12 where it is told, else as today |
| A chat not started (`sessions/place-state.ts`, `PlaceLine`), its draft row | `phaseWords`, removed and signed-out words | takes, with "See M" |
| A folder (`folder-words.ts`, `open-folder.ts`) | "Can’t reach M", "Connecting to M" also while reconnecting | takes the machine's part; the folder's own words stay |
| Right sidebar and tools (`ui/standing.tsx`, `session-standing.ts`, Now, Files, Review, Source control, Questions, Peers) | "M is offline" | takes: "M doesn’t answer", or the reason the tab's line gives |
| Controls' reasons (`shared/ipc/remote-unavailable.ts`, `main/lane-a/remote-outcomes.ts`, `main/lane-b/remote-outcomes.ts`) | "unavailable while M is offline", "M isn’t reachable", "M refused this device" | take the term |
| Sidebar: a session's row, listed or not (`MachineChip`, `SessionRow`, `HoverCard.tsx`) | "offline" in the machine's place, also for removed | the row stays grey and keeps "@studio"; why stands once, on the machine's own row. The row's accessible name and its hover card say it whole, with when the machine was last heard from. The ring of what ran stands still and is named "Running when last heard" |
| Sidebar: project, location (`machine-mark.ts`, `locations.ts`) | "offline", also for removed | the short form on a location's line and in the card; removed is told as that. A project's row stays grey and names its machines alone, since a sentence is cut to nothing there: why stands on the machine's own row, and in the project's accessible name |
| Sidebar: machines | – | new |
| Attention (`UnreportedWords`, G1) | the name as text | the name opens the page |
| Settings › Org (`org/MachineRow.tsx`), Add a machine's picker | green dot "Up", "Offline", "Not connected" | takes; the dot goes, since it said "route" and was read as "works"; the name opens the page |
| Fleet, Tasks, Questions (`inbox/copy.ts`, `task-board/copy.ts`, `sheet/copy.ts`) | "M is offline · as of A" | take the term; their own fact, the age of the hub's copy, stays theirs |
| Browser and shared pages (`tools/browser/copy.ts`, `artifacts/remote-surfaces.ts`) | "isn’t reachable from this Mac", "M is offline" for every host fault | take the term; a fault that isn't silence stops being called one |

"Update MAWS on M to …" exists in some thirty sentences, one for each thing. They already say the same and name their act; they stay, but for those that name no machine.

### The page

As drawn (01 to 06, 09). Its address is a destination, `{kind: 'machine', ref}`, so it has a way back and is there after a restart; an older build reads it as no page. From top to bottom: the heading, one or two lines (the reason, the kind of machine, how old this is, with Check again), the presses, Folders, Running now, What works, Versions, Administration.

- **[binding]** It draws at once from what is held here and says how old that is, then asks once: `machine.check` is the page's only exchange of its own. With no link standing the same press asks the link to try now. It asks again when the person presses, comes back to the page after a minute away, or has it open as a MAWS answers that began anew and looked at nothing yet; never by a clock, and never while another page or tab covers it. A try of a silent machine's link says what it came to when it is over.
- Folders, sessions, terminals and the versions are drawn for nobody whom the machine told that they know nothing of it, whose last right went, or whom it removed, whatever is still held here and whoever the org names as owner; folders only for one who is known to have a right. Folders, sessions and terminals come from the stores that have them, and that there are none is said only once they were read: `session.projects.list` answers any member with every folder's name, which is the host's fault to mend and not the page's to show. "Open" is F2's `openFolder`, New chat today's own way with the machine chosen. A silent machine's sessions stand under "Running at T", grey, with the word that it isn't known whether they still run.
- What works names all five activities: those that work, those that don't, those not known. Versions name each part; what no host told is "not known", and with an older MAWS once: "The rest needs a newer MAWS there".
- Administration opens in place and holds what Settings' row has (owners, who may use it, key, re-enroll, drop). It is read only once opened.
- Nothing is highlighted when nothing is wrong. One filled button at most.
- This Mac has no page. A machine that is no longer one of the person's shows that, and nothing else.

### The sidebar

**[binding — q14]** In Projects, under the projects: "2 machines" with +, then a row for each: the sign, the name, and at the right a word only when a fault of the table has one. Never a time, a dot, a count or "OK"; no colour but the text's; reconnecting isn't told. With no other machine the part isn't there; while the org's machines aren't read yet it isn't there either, and nothing says that there are none. A fault of this Mac is said once, under that heading, and not on each row: that it is offline; and that its hub sign-in has expired, with the press that renews it, while a machine stays silent for want of the hub. A press opens the page. Its menu is as drawn (13).

## Acceptance

Beside the parent's points 2, 3 and 6 and H1's own section.

1. *Rights.* On a real endpoint, with a real `mawsd` behind it: the feed and the check read by each of the four readers, and by one with chats alone, with terminals alone, by an administrator of an org's machine, under read-only and under an org state past its age; who among them starts a look, also while an owner's runs. A right taken while a frame is queued and while a check is out: nothing with facts leaves after it, and the app with the network cut and restarted shows none. A private session in each state, its failures and recoveries among them: the manager's frames byte for byte those of a host without it, also after subscribing again. `daemon.status` answers `not-offered`.
2. *Nothing starts.* On a host whose engine host rests: the feed subscribed for ten minutes, twenty checks, the page opened and closed; no engine host and no terminal service started in the log. The channel's own admission of a cold host wakes the engine host today for its ledger's name; that is measured by itself, on the build before and this one, and isn't X12's. The processes one look starts are counted, with Claude Code from its installer, on the PATH alone, and hanging: at most the login shell once, `--version`, `auth status` and the service manager's; none left after.
3. *At rest.* Bytes and frames of the feed over ten minutes with nothing changing: none after the first statement. `mawsd`'s wakes and processor time beside the build before it.
4. *Each fault made on a hosted Mac or Linux host* (a killed engine host past its three tries, a killed terminal service likewise, Claude Code moved away, signed out, sminos absent, installed and stopped, disconnected, an older; an older MAWS; a cut link; a removed device), and read on the page, in New chat's menu, in a session, in a folder and in the sidebar: the words of the table, all five the same.
5. *Each fact taken away* from a statement, one at a time: the page says "not known" for it and claims nothing else.
6. *Held.* A restart of the app with the machine silent: the page draws the last answer with its time. With another key for the machine, another person, or the file damaged: nothing of it. A loss inside the grace, a feed that ends alone, a restarted `mawsd`, a binding that is read late, a key that changes while an answer is out: no older statement stands as live, and none is kept under the wrong key. Claude Code installed or signed out by hand after a look: nothing is closed for it, and the next look tells it.
7. *The page.* One exchange to open, counted; the first drawing without waiting for it. Times on both routes.
8. *Pictures* beside the drawings, light and dark, a wide and a narrow window.

*Verification.* One architectural review of this document. The code: X12 with the host's half, what main keeps, and the words at `high`; the page, sidebar and surfaces at `medium`. Rights, the binding and the words are written test first.

## Two pull requests

1. **X12 and the words.** The statement, the feed and the check, the end of `daemon.status` over a link, what main holds and keeps, and the one place of words with its tests. Nothing a person sees changes. H2 and H5 build on it.
2. **The page, the sidebar and the surfaces** of the table above.

## Not here

Presses that install, update, restart or sign in (H5, H2). Adding (H2). What a departure clears beyond this store (H3). What stops at a restart, by name (H5). Anything about this Mac itself: its repair window stays.

## Risks

- **Claude Code changes its status output.** It is read tolerantly, and what can't be read is "not known", never "signed out".
- **A binding that waits.** At the app's start the org isn't read for a moment; the page then says that it isn't known yet, and never that there is nothing.
- **A hundred sentences change.** Tests assert many of them. The table is the list; a surface that isn't in it keeps its words.

## Progress

- [x] X12 and the words (#1404, `ef81bbe28e`), and a channel that wakes no resting host (#1409)
- [x] The page, the sidebar and the surfaces

## Outcomes & Retrospective

**What there is.** A machine's page answers "can I work there" from what the machine said of itself, and every other surface takes the same words. Opening it costs one exchange of about 3 KB; it is drawn in 27 to 45 ms from what is held. With the page open for a minute no more crossed the link than with it closed. The engine host of a machine that rests stays at rest, with X12 and since #1409 with the channel's own admission too.

**What the played scene found** that no unit test had, with the real app and a real `mawsd` on both routes:
- A `mawsd` that began anew has looked at nothing, so an open page fell back to "not known yet" and stayed there. The page asks such a one once.
- The endpoint's handshake named an id of its files where the app reads `<version>+<commit>`: another Mac could tell neither the version of an older MAWS nor whether it ran the same one, and Update MAWS was never offered. It names both now. Of one built before this, the page says "An older MAWS than this Mac's".
- "None of its folders are projects" was a claim about the machine where this Mac only had not been told. The page now says what is known here, and only once the lists were read.

**What the reviews found.** The first of the page: sessions, terminals and versions could be drawn from older lists for a person the machine tells nothing; one rule (`mayKnowOf`) decides for all of them now. Most of the rest were claims stronger than their evidence: an old look as if it were of now, a permission rebuilt from facts alone. The rule that came out of it, for whoever adds a sentence: ask when it was said and by whom before asking what it says.

**What stays as it is.** Of a machine gone silent the page says what worked when it was last heard, and doesn't say that its last look at Claude Code was older than that. New chat's own list of projects still wakes a resting host, by design. A file of ledger names stays after leaving an org.
