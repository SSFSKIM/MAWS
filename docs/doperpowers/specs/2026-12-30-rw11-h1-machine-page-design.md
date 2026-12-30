# What a machine says of itself, and its page (2026-12-30)

> **Parent:** [Adding, seeing and repairing a machine](2026-12-30-rw11-hosts-design.md), child H1 (`c5cd9af1ed`). Owns X12. What the parent binds (X12's cut and its two depths, the five kinds of fault, one thing in the way, the owner's rulings) isn't repeated here; this settles how.

## Purpose

A person can ask one question of each of their machines, "can I work there", and gets the same true answer on its page, in the sidebar, in New chat's menu and in the tab where something just failed. The answer costs the machine nothing while nobody looks.

## What the code does today

- `mawsd` knows the state of its two hosts without waking either (`hosts.snapshot`, `parked`, `refusal`). `daemon.status` wakes the engine host all the same, and carries counts of sessions, clients and pages to every member who may only list the machine. The shipped app never asks another machine for it.
- `mawsd` knows whether sminos is connected (the RL10 link), and drops the version sminos sends in its hello.
- Nothing knows Claude Code's sign-in on another machine. A chat that fails for it ends its turn with the engine's own words, "Not logged in · Please run /login".
- The app has about 120 places that word a machine's condition ([the list](#todays-surfaces)). One silent machine is told in one session at one moment as "doesn't answer", "is offline", "isn't reachable" and "unavailable while offline". New chat's menu leaves the machine out without a word. No place tells a stopped engine host from a stopped terminal service.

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

- `may`: what this reader may do there: `chat`, `terminal`, `folder`, `manage`. Always there.
- `platform`, `parts` and `needs`: only for a reader who holds one of the machine's own rights (`spawn`, `shell`, `machine-admin`) or owns it.
- `parts`: `maws`, `chats` (the engine host), `terminals` (the terminal service), `claude`, `sminos`. Each says `is` (`ok`, `restarting`, `down`, `missing`, `signed-out`, `unknown`), `at` (when that was found), and where known `version`, `built`, and `why`, one of a fixed set of words the app turns into a sentence. A resting engine host is `ok`: it wakes when it is needed.
- `needs`: for each activity (`chat`, `session` for the control of a session in a terminal, `terminal`, `folder`, `page`) the parts it needs. The host says it, since a later MAWS may have other parts; an app that meets a part or a word it doesn't know treats it as not known and never as well or broken.

No statement ever holds a count, a session's name or id, a path, an account, an address, a process id or an error's own text. So the reader who manages the machine and doesn't see a private session in it learns nothing of that session here, whatever its state; H5's "what stops" is a question of its own and not part of this.

**[binding]** *Two depths.*

- *With the link.* A feed of the endpoint, `machine`, offered under the capability `rl2.machine-says`: the statement once when it is subscribed, and again whole when it changes. It holds what `mawsd` knows already: its own version, its hosts' states, sminos's connection and version, and what the last check found. It changes only for something a person would act on: a host that rests or wakes, a restart shorter than ten seconds and a sminos that reconnects within thirty seconds are told to nobody. When the reader's rights change, the statement is cut again.
- *When a person looks or presses.* A call of the endpoint, `machine.check`: `mawsd` looks for Claude Code the way the engine host does, reads its version, asks its sign-in, looks whether sminos is installed and running, and answers with the whole statement in the same exchange. It never starts the engine host, the terminal service or an engine. One check runs at a time and later callers join it; within five seconds of one that ended its result is given again. Each step has a bound, and one that isn't answered in time is `unknown`. A reader who may only list the machine is answered from what may be told and starts nothing.

*Why a command's name of the endpoint and no wire command:* the statement is cut by who asks, which only the endpoint knows, and no other caller needs it. An older host answers `not-offered`, and the capability says so before it is asked.

*Sign-in between checks.* A turn that ends with the engine's demand for `/login` makes `claude` `signed-out` at that time, for every reader who sees parts. It is a fact about Claude Code and names no chat. A turn of the same session that then ends well, or a check, takes it back. An ordinary turn changes nothing and no time is told of it, so that chats somebody can't see aren't told by a moving clock. Where the machine's own setting sends its chats through the gateway, no sign-in is needed there: `why: 'gateway'`, and `is: ok`.

**[binding]** *`daemon.status` over a link* is offered only to who may manage the machine, and what leaves the machine carries no count at all: sessions, clients, session hosts, renders, requests, browsers. An older app asks it of nobody; the tests are its only remote callers.

### The four readers

| Reader | Gets |
|---|---|
| May only list the machine | `may`, all false. Nothing of parts, versions, platform or that they were withheld |
| May start chats or terminals there | `may` as it is; all parts |
| May manage it, doesn't see a private session in it | the same. A test holds two hosts beside each other, one with such a session in every state, and compares the bytes |
| Owner | the same, all true |

### What is kept here

Main holds the last statement of each machine, when it was heard, whether the link it came over still stands, and whether the last check was answered. It hands them to the window with the machine's state (`MachineState`), so that every surface reads one thing.

**[binding]** Only `platform`, `parts` and `needs` are kept over a restart, never `may`: what a person may do is the machine's to say each time. The file, `machine-said.json` (0600), holds them under the binding of the sealed store (`src/main/keep/binding.ts`: person, ref, the machine's keys). A statement bound to other keys or another person is never shown and is deleted; while the binding can't be read yet, it is neither shown nor deleted. When a machine is dropped or its key changes the statement goes; H3's list of what a departure clears gets this store from whichever of us lands second.

A statement that is held and not live is always worded with its time. Nothing in it is changed by silence.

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
| The two can't read each other | service | MAWS on M and on this Mac are too far apart in version | needs an update | Update MAWS…, where offered today |
| `mawsd` takes no acts until it restarts | service | M answers, but takes nothing from here until MAWS there is restarted | needs a restart | – ; what to do |
| Chats' part stopped, or held by another build | service | The part of MAWS that runs chats on M has stopped | chats have stopped | Check again; what to do |
| Terminals' part stopped | service | The part of MAWS that runs terminals on M has stopped | terminals have stopped | the same |
| A part restarting past ten seconds | service | … is restarting | restarting | – |
| Claude Code not found | service | Claude Code isn’t installed on M | no Claude Code | Check again; the line to run |
| Claude Code signed out | service | Claude Code on M isn’t signed in | needs a sign-in | the same |
| sminos missing | bridge | sminos isn’t installed on M | no sminos | the same |
| sminos stopped | bridge | sminos isn’t running on M | sminos isn’t running | the same |
| sminos runs, no connection | bridge | sminos on M isn’t connected to MAWS there | sminos isn’t connected | the same |
| sminos too old for what is asked | bridge | sminos on M is too old for … | older sminos | the same |
| An act its MAWS doesn't know | service | … needs a newer MAWS than the one on M | older MAWS | Update MAWS…, where offered today |
| Up, and the last check wasn't answered | view | What is below is from T; M answers, but not the last check | – | Check again |

"Claude Code signed out" doesn't close New chat there: a stored login is all that is known, and the start itself says the truth. What closes a machine in New chat's menu is a route, a permission, a stopped part that chats need, or a missing Claude Code. Its reason and "See why" stay.

*Reconnecting* stays as RW4 made it: quiet for its grace, then "Reconnecting to M…", and a fault only when it counts as silent.

*Presses.* A press is a name the module gives, and one table in the window says what it does. H2 and H5 add theirs there (sign in, start sminos, restart, update); a name with nothing behind it draws no button. Until then the page says in words what to do on the machine, with the line to run and a copy of it. The lines are those the programs print themselves: `claude auth login`, `mawsd restart`, sminos's own load line for each system.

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
| Sidebar: session, listed session, project, location, chip, hover (`machine-mark.ts`, `locations.ts`, `HoverCard.tsx`) | "offline", also for removed | the short form; removed is told as that |
| Sidebar: machines | – | new |
| Attention (`UnreportedWords`, G1) | the name as text | the name opens the page |
| Settings › Org (`org/MachineRow.tsx`), Add a machine's picker | green dot "Up", "Offline", "Not connected" | takes; the dot goes, since it said "route" and was read as "works"; the name opens the page |
| Fleet, Tasks, Questions (`inbox/copy.ts`, `task-board/copy.ts`, `sheet/copy.ts`) | "M is offline · as of A" | take the term; their own fact, the age of the hub's copy, stays theirs |
| Browser and shared pages (`tools/browser/copy.ts`, `artifacts/remote-surfaces.ts`) | "isn’t reachable from this Mac", "M is offline" for every host fault | take the term; a fault that isn't silence stops being called one |

"Update MAWS on M to …" exists in some thirty sentences, one for each thing. They already say the same and name their act; they stay, but for those that name no machine.

### The page

As drawn (01 to 06, 09). Its address is a destination, `{kind: 'machine', ref}`, so it has a way back and is there after a restart; an older build reads it as no page. From top to bottom: the heading, one or two lines (the reason, the kind of machine, how old this is, with Check again), the presses, Folders, Running now, What works, Versions, Administration.

- **[binding]** It draws at once from what is held here and says how old that is, then asks once: `machine.check` is the page's only exchange of its own. With no link standing the same press asks the link to try now. It asks again when the person presses, or comes back to the page after a minute away, and never by a clock.
- Folders, sessions and terminals come from the stores that have them. "Open" is F2's `openFolder`, New chat today's own way with the machine chosen. A silent machine's sessions stand under "Running at T", grey, with the word that it isn't known whether they still run.
- What works names all five activities: those that work, those that don't, those not known. Versions name each part; what no host told is "not known", and with an older MAWS once: "The rest needs a newer MAWS there".
- Administration opens in place and holds what Settings' row has (owners, who may use it, key, re-enroll, drop). It is read only once opened.
- Nothing is highlighted when nothing is wrong. One filled button at most.
- This Mac has no page. A machine that is no longer one of the person's shows that, and nothing else.

### The sidebar

**[binding — q14]** In Projects, under the projects: "2 machines" with +, then a row for each: the sign, the name, and at the right a word only when a fault of the table has one. Never a time, a dot, a count or "OK"; no colour but the text's; reconnecting isn't told. With no other machine the part isn't there. A fault of this Mac (offline, its sign-in) is said once, under that heading, and not on each row. A press opens the page. Its menu is as drawn (13).

## Acceptance

Beside the parent's points 2, 3 and 6 and H1's own section.

1. *Rights.* On a real endpoint, with a real `mawsd` behind it: the feed and the check read by each of the four readers; a right given and taken while the feed stands; a private session in each state with the manager's bytes unchanged. `daemon.status` refused to a lister and without counts for a manager.
2. *Nothing starts.* The engine host, parked, has the same pid (none) and no start in the log after: the feed subscribed for ten minutes, twenty checks, the page opened and closed. The same for the terminal service. Processes that a check starts are counted: at most three, all ended.
3. *At rest.* Bytes and frames of the feed over ten minutes with nothing changing: none after the first statement. `mawsd`'s wakes and processor time beside the build before it.
4. *Each fault made on a hosted Mac or Linux host* (a killed engine host past its three tries, a killed terminal service likewise, Claude Code moved away, signed out, sminos absent, installed and stopped, disconnected, an older; an older MAWS; a cut link; a removed device), and read on the page, in New chat's menu, in a session, in a folder and in the sidebar: the words of the table, all five the same.
5. *Each fact taken away* from a statement, one at a time: the page says "not known" for it and claims nothing else.
6. *Held.* A restart of the app with the machine silent: the page draws the last answer with its time. With another key for the machine, another person, or the file damaged: nothing of it.
7. *The page.* One exchange to open, counted; the first drawing without waiting for it. Times on both routes.
8. *Pictures* beside the drawings, light and dark, a wide and a narrow window.

*Verification.* One architectural review of this document. The code: X12 with the host's half, what main keeps, and the words at `high`; the page, sidebar and surfaces at `medium`. Rights, the binding and the words are written test first.

## Two pull requests

1. **X12 and the words.** The statement, the feed and the check, `daemon.status`'s cut, what main holds and keeps, and the one place of words with its tests. Nothing a person sees changes. H2 and H5 build on it.
2. **The page, the sidebar and the surfaces** of the table above.

## Not here

Presses that install, update, restart or sign in (H5, H2). Adding (H2). What a departure clears beyond this store (H3). What stops at a restart, by name (H5). Anything about this Mac itself: its repair window stays.

## Risks

- **Claude Code changes its words or its status output.** The words are matched in one place against the engine's own fixture; the output is read tolerantly, and what can't be read is "not known", never "signed out".
- **A binding that waits.** At the app's start the org isn't read for a moment; the page then has no held answer and says so until it has.
- **A hundred sentences change.** Tests assert many of them. The table is the list; a surface that isn't in it keeps its words.

## Progress

- [ ] X12 and the words
- [ ] The page, the sidebar and the surfaces

## Outcomes & Retrospective

Pending.
