# Another machine's setup (2026-12-30)

> **Parent:** [RW10](2026-12-30-rw10-supervision-depth-peers-design.md), child G11. Starts from [RW11's page of a machine](2026-12-30-rw11-h1-machine-page-design.md); uses X4 to X7, X10 and X12, adds none. Takes over rows 43, 45 and 46 of [G10](2026-12-30-rw10-g10-controls-design.md). Read at `02f5a389c3`.
> "X" is the other machine, "here" the person's Mac. Parts are `direct`: their pull requests cite this path and the part's id. The pictures: `~/.local/share/rw-fixes/rw10/g11/` on the MacBook.

## Purpose

A second machine should work like the first after minutes, and stay so without anyone keeping a list. Claude Code itself carries only what the account holds from one machine to the next (the connectors, skills and plugins turned on at claude.ai). Everything else is a folder and two files on each machine, and people keep them alike with private repositories and sync scripts.

So the page doesn't begin with a second Customize. It answers the question a person with three machines has: **what is different on X, and make it the same.** One change at a time is there too, on the row of the thing. A copy of Customize for each machine would answer "what is on X" three times and leave the comparing to the person's memory.

## What the owner decided

- **[binding — 30 December]** Another of the person's machines can be set up from here: its skills, plugins, connectors and Claude Code settings.
- **[binding — standing, RW11 q15]** A sign-in is done in a terminal on that machine that the person sees, or by a consent in this Mac's browser that ends on X, as G10 has it.
- **[binding — 30 December, "Yes, all of these"]** MAWS on X may write skills, `CLAUDE.md`, rules, agents, slash commands, permission rules, hooks and variables into Claude's folder there, on a press. The question said, and so binds: only the thing that is ticked; only on the person's own machines; one Touch ID for the list; what is replaced goes to that machine's Trash, on Linux to a folder where it is kept for 30 days; a thing changed there since the look is left alone, and that is said; a value that looks like a key stays here unless it is ticked by itself.
  This is the one exception to the rule of October that `~/.claude` and `~/.claude.json` are read-only to MAWS. Everywhere else, on this Mac too, that rule stands. Where Claude Code has a command for a thing (plugins, connectors, 34 of the settings), the command is still what writes: it knows its own files.

## What the code and Claude Code do today

- Reading and changing a machine's plugins, marketplaces and connectors is built and runs on the machine itself, on Linux as well: the engine host runs `claude plugin …` and `claude mcp …` in a process of its own (`src/engine-host/plugins/runner.ts`) and reads skills, connectors and plugins from the disk (`customization/inventory.ts`). All of it is graded (`machine-admin` to change, `spawn` to read) and **none of it is offered over a link**. MAWS's own settings of a machine are a file apart, `machine-settings.json`, served by `mawsd`, also not offered.
- That code is made for the person at the machine. A change's report names every running chat it reloaded; a server's address is kept from the window but not from main; nothing compares what was shown with what is there, but for a connector's sign-in.
- Claude Code 2.1.358, tried in an empty home: `claude plugin install` answers in 0.5 s for a local source and takes a plugin's own values on standard input (`plugin configure --values-stdin`). `claude mcp get` prints a server's variables in clear. **`claude -p "/config theme=dark"` sets a setting without a sign-in or a model call**, `/config` alone lists the 34 it takes with their values, and a refusal ends with status 0, so only reading back tells what happened (with `--no-session-persistence` it leaves no conversation behind). No command sets permission rules, hooks, variables, the effort or a skill.
- By its documentation it takes on a changed skill or setting while a session runs (the model and the effort at the next start), and a plugin after a reload.

## Everything that can be set up

*Seen* and *compared* begin with P1. "With this Mac" says what "the same" is judged on.

| What | Seen from here | Changed from here | Compared with, copied from this Mac |
|---|---|---|---|
| Plugins for all projects | name, version, on or off, what is in it, its errors | install, update, on, off, remove: **P2** | by id, on or off, version. Copied as an install from the same marketplace: the newest there, which can be newer than here. One that is off here and absent there is no difference and isn't copied, since an install turns it on |
| Marketplaces | name, source | added with the plugin that needs it, updated; removed only once none of its plugins is installed there, since Claude Code would remove those too, in projects as well: **P2** | by source. One that is a folder of this Mac can't be copied and says so |
| A plugin's own values | which are set | the plain ones, and a secret typed for X: **P2** | plain ones copied. A secret one is never read, here neither |
| Skills of the person's | name, description, files | copied, removed; opened to edit as a folder on X: **P4** | by their files |
| Instructions: `CLAUDE.md`, rules, agents, commands, output styles | name, size, when changed | the same: **P4** | by their text. Replaced only after the person saw both |
| Connectors for all projects | name, kind, host name or program, names of headers and variables, whether the program is on X | add, remove, sign in: **P3** | by their entry. The values stay here unless chosen one by one |
| Connectors, skills and plugins from claude.ai | that they come with the account signed in there | left out: they are changed at claude.ai | – |
| Settings with a known, plain value (model, mode, theme, language, …) | value | **P5** | by value |
| Permission rules, further folders, sandbox lists | each entry | one by one: **P5** | by entry |
| Hooks, status line, helpers: settings that run a program | on what event, the program's name, whether it is on X | copied with its files under Claude's folder, removed: **P5** | by entry |
| Variables (`env`) and any setting MAWS doesn't know | name | copied by name, each chosen: **P5**. Else in the file, opened from here | same or different, no more |
| MAWS on X: the model for agents, when auto is refused, idle time, archiving, its tools, To-human | value | **P5** | by value |
| … connectors for its chats | as connectors | **P5**, but for an address that isn't plain: MAWS puts it on the command line of each chat | by their entry |
| … memory limit, which Claude Code, the route | value | **P5** | seen beside this Mac's, not counted as different: they fit the machine |
| … gateway sign-in, design systems | – | left out: the first is a sign-in of X's, the second names documents only this Mac has | – |
| A project's own setup (`.claude/`, `.mcp.json`, plugins for one project) | in the project's folder | left out: it goes with the repository, or is a choice for that folder | – |
| What an organization enforces | that it does, where Claude Code says so | left out: it isn't the person's | – |
| Sign-ins of any kind | whether one is needed, where known | done on X, never copied | – |
| Sending to Drive or Notion for the first time (row 43) | today's line | **P3**: Notion's consent in this Mac's browser; Drive's program in a terminal on X | – |
| Spaces (row 43) | as today | **P6** | – |
| The To-human mod on or off for one chat (row 46) | as today | **P6**, as an act on that chat with G10's rules (manage on it, the launch shown), not a part of the setup | – |

## Design

**One page, beside this Mac.** A row *Customize* on the machine's page opens "studio, beside this Mac". Its heading says in how many things they differ. By kind it lists only what does, and how many are the same, which unfolds to all of them. A row carries its acts: *Add to studio*, *Use this Mac's*, *Update*, *Turn off*, *Remove*, *Open on studio*. What only X has is listed as that and isn't a fault. A second Mac or a Linux host is the same page; a home folder's path counts as the same place on both (`~`), and what is copied is shown with X's path.

**Make it like this Mac.** One button gathers the differences into one list to look over, then one Touch ID and one run. **[binding — else "the same as here" loses work]** It only adds. What X lacks is ticked, and so is a plugin that is only behind or switched off there, since nothing of it is lost. What X has otherwise is not, says which one is newer, and is ticked by hand. What only X has isn't in the list. What runs code there is marked, with what it is ("hooks, a server"), and what lets Claude do more there without asking likewise.

**What was shown is what is changed.** **[binding]** On both ends.
- *There.* Each thing has a word for its state as it was read, made of what the look said of it under the look's key, of a plugin with the marketplace it is from. A change names it, and names Claude's folder on X as the look had it. (Not a key of that start of `mawsd`, as `machine.restart` has it: the state itself is compared, so a restart in between that left everything as it was is no reason to refuse.) All of MAWS's own changes on X wait for each other, and at the last point it controls, with everything prepared, X looks again at the right, the place and the state. What is different by then is not done and says so; the rest of the list goes on. Claude Code's own commands take no condition, and somebody may write in a terminal or an editor in that same moment. So X reads back what came of it, and where it writes itself it keeps the file it replaced. This remaining moment is accepted: it is the same at the machine.
- *Here.* What goes is what was looked over: the bytes, the paths and what was left out are fixed as the list is shown. A file that changed since is not sent.
- *The whole effect.* A plugin brings those it depends on. The list names them, the page says after the run what else came, and what is known to reach into a project's own setup isn't offered. A plugin's marketplace may ask to run a command of its own: that stops this one item, and its command is shown and asked by itself, as here. Installing names the marketplace's source, not only its name.

**One act.** `machine.customize` takes a list, also for a single press, as one operation (X5): written down before it leaves, asked about after a lost answer, never sent again. X does the items one after another and answers for each: done, already so, changed meanwhile, refused and why, not begun, not known. **[binding — today's ledger knows one end for one operation, so a crash would lose those already told]** Under the one claim each item is written down before it is begun, and its end before it is told; no second one is handed to Claude Code while one is at work. These lines are a file of the operation's own beside the ledger, `<the ledger's folder>/customize/<digest of the operation's id>.jsonl`: the id comes from another machine and never becomes a path. A line holds an index, a time and a word of a closed list, no name and no value. Where it can't be written, the item isn't begun. At the next start the owner of the ledger gives what the file says as the operation's end, by the path every late outcome takes, and files whose operation the ledger no longer holds are swept, then and when it lets one go. `op-ledger.ts` and its file stay as they are, so an older `mawsd` reads its ledger as before. *Weighed:* offering today's fifteen commands one by one needs fewer lines, but each would need its own pin, its own cut and its own Touch ID, and twelve plugins would be twelve presses. One change runs on a machine at a time; a second owner reads that one is under way.

**[binding — a change goes at once or not at all]** It is offered only while X answers, isn't kept when it can't leave, and isn't an item of any queue. X takes it only once it has all of it, files included, and checked; parts of a list that never became whole are thrown away. Once taken, it is carried through also when the link goes, since the person pressed it. If `mawsd` or the engine host there ends in the middle, the ends that were written down stand, the item at work is not known until the next look, and what hadn't begun is not done: nothing resumes it. *Stop* ends the item at work where Claude Code can be stopped and begins no further one.

**Whose right.** **[binding]** Seeing and changing are for the member owners of X alone, as its folders are: this is one account's private configuration, and changing it runs code as that account. Each press that changes takes one Touch ID over the whole list, as every act of `machine-admin` does; looking takes none. The ownership itself is read again before each item, before each answer goes and when the end is asked about; who lost it loses what is on screen. On a machine of the organization's, and for everyone else, the row isn't there. A machine set read-only, or with an old copy of the org's state, refuses a change with X12's words; it is looked at as its folders are, which are read there also where nothing may be changed.

**Nothing of other people's work.** **[binding — X8, X12]** A change to a machine's setup may reach every chat on it, whoever's it is. So the sheet always says the same sentence, that chats running there may take it on, other people's too. Which and how many is never told, and nothing tells it by the way: an item is done when the setup is, and neither the end of the list nor "under way" waits for a chat. The chats MAWS runs are reloaded once after a list, also after one that was stopped, on X's own time and in X's own log.

**Secrets.** **[binding]**
- *From X to here* nothing goes in clear but names and what is plainly none: a known setting's value, a host name, a program's name. X decides that, by a closed list; what isn't on it is told by its name. To compare the rest, this Mac sends a random key with each look and X answers with a keyed digest of each value; this Mac makes the same of its own. Key and digests are gone with the look, are in no log and never reach the window, which hears "the same" or "different". (A short value could be guessed from its digest, by an owner of X who can read it there in a terminal.)
- *From here to X* a header's, a variable's or an unknown setting's value goes only if its own box is ticked, one for each by name, never by the button for all. An address or an argument that isn't plain (a query, a name and password, a long random part) counts as such a value. In a skill's folder the files that look like keys (`.env`, `*.pem`, known token forms) are named and left out unless ticked; MAWS can't promise to find every one, so the files that go are listed.
- *Typed here or copied*, a value goes sealed over the link, onto the program's standard input or into the file, never into a command line on X, a log, the operation's record or an answer.
- *What Claude Code says* can quote its configuration, so its output stays on X. An answer holds a reason from a closed list (no such plugin, no access to the repository, not allowed by the organization, …), else "Claude Code on studio refused it", with a terminal there to see why. The one text that is passed on is the command a marketplace asks for, which comes from the marketplace and must be read to be agreed to.
- Today's `claude mcp add-json` puts the entry on its command line; from here it is given `-`, which reads it from standard input.

**Files.** X writes only a skill's folder or a file named in the table, under Claude's folder as that machine resolves it. A link there is followed only to a place in the home that X7 lets this owner open, and the place it led to is held until the write is done; one that leads elsewhere, or into a protected folder of macOS nobody opened, isn't touched, not even to look, and the row says so. A copied skill is put together beside the old one and swapped in one step. Files only X has in it, and those left out as keys, stay in it and are named. What is replaced or removed goes to X's Trash, or on Linux to MAWS's folder there for 30 days, and the result says where. A setting is written into the file as it stands at that moment, one entry at a time, with everything else in it kept; a file that isn't valid is refused, not mended. `/config` is used for what it takes, and the value is read back.

**Opening it.** The look runs Claude Code's own listing there and reads files, so it may start the part of MAWS that runs chats, as New chat's menu does. It happens when the page is opened, after a change, on *Check again*, and as the person comes back to it after a minute; never by a clock, and the machine's page itself doesn't ask. So that page has no number on its row. What was seen isn't kept over a restart of the app: it is private, and a change needs a fresh look in any case. A machine that falls silent keeps what is on screen, with its time and without its presses.

**Older on either side.** Each part has a capability, listed only where X does all of it, its engine host included. An older MAWS on X: "Seeing how studio is set up needs a newer MAWS there", with *Update MAWS…* where RW11 offers it. An X whose Claude Code lacks a command says so for that item. An older MAWS here is offered nothing new.

**Weighed.**
- *Keeping machines in step by itself* is what the sync scripts do, and what the owner excluded: a change would arrive later, unasked, and run code. The page makes catching up one press instead.
- *A shared profile that every machine follows* (kept by the hub, or a repository) gives one truth, and a place where everybody's hooks and keys would lie. Nothing here prevents it later.
- *Letting Claude Code fetch plugins by itself:* it installs what the user's settings name at its next start. Writing those lines would be less work and would say nothing of what came of it.
- *Editing `settings.json` from here as a file* works with RW9's folders, stays as the way for the rare rest, and is no answer to "the same as here".

## Parts

Each lands and is useful alone.

**P1 · What is different.** The look (`machine.customized`), the same one of this Mac, the comparison, the page and the row that leads to it. Everything in the table is seen; nothing changes but by *Open on studio*, which opens the skill's folder or Claude's folder through RW9. *Acceptance:* 1 to 3, 8. `high`: a new reading of a private place.

**P2 · The act, and plugins.** `machine.customize`, *Make it like this Mac…* for what there is so far, plugins and marketplaces with their values. First of the changing parts, since a plugin brings skills, hooks and servers with it. *Acceptance:* 4 to 7 for plugins. `high`.

**P3 · Connectors.** Add, remove, sign in, their values; the first sending to Drive or Notion. *Acceptance:* 5, 6; a consent cancelled, and one that ends after the link was cut. `high`.

**P4 · Skills and instructions.** Their files, in parts under X6. *Acceptance:* 4 to 6; a folder reached by a link, one with a program in it, one of 20 MB (more is refused with its size), a file that changed there or here while its copy was on its way, a link that leads out of the home, a cut in the middle of the parts. Settings' line "read-only to MAWS" at Claude's folder is put right with it. `high`.

**P5 · Settings.** Claude Code's by `/config`, then the rest of its file, and MAWS's of X. *Acceptance:* 4 to 6; a file that isn't valid; a setting that X's Claude Code doesn't know; Claude Code writing the same file at that moment, over and over: nothing of either is lost from both the file and what was kept. `high` for the file, `medium` else.

**P6 · From everywhere.** The last step of adding a machine offers *Make it like this Mac…*. Customize here says on a thing's own page which of the person's machines have it, and its install sheet has *On: this Mac, studio, …*; a machine that is away can't be ticked. *Add…* on X's page opens Discover for X. Spaces of X's library made and changed by its owners, a folder picked on X; the To-human switch for one chat there. `medium`, `high` for the last.

**Order.** P1, P2, then P3 and P4 beside each other, P5, P6.

## Acceptance of the whole

From a Mac against a Mac and against a Linux host, over the direct route and the relay:

1. A machine with a clean home beside a Mac with the usual things: the page names every difference and no false one. A plugin with another version, one that is off, a skill with one changed byte, a skill whose `node_modules` differ (the same), a home folder with another path. Each kind that can't be read is named as not known and nothing is claimed of it.
2. On X, a header, a variable, an unknown setting, a rule with a token in it and an address with a key: none of them is in any frame, log, record or window here, after a look, a change and a change that Claude Code refuses while quoting them. A scene plants marked values and searches all of them.
3. The page read by a member owner, another owner, an administrator, one with `machine-admin` by grant, one who may only chat: the first two see it, the others have no row and are refused by X. A right taken while the look or the list is out: nothing leaves or begins after it.
4. *Make it like this Mac…* with twelve things: one Touch ID, each told as it ends, and X's own Claude Code lists them. What only X had is untouched, files inside a skill too. A plugin that needs another one names it before and after. Done twice, the second does nothing. The minutes it takes, beside doing it at X by hand.
5. A thing changed on X between look and press, and between press and its turn: left as it is, and said. The same by a second Mac at once. A name that belongs to another marketplace on X: refused.
6. The link cut before the press leaves, after X took it, and at the answer; `mawsd`, the engine host and the app ended in the middle: no item twice, none by itself later, each with its true end or "not known".
7. A private chat of another owner's runs there: at rest, at work and slow to reload: no frame, count or time of the result, and not how long the machine is busy, differs from a machine without it. The sheet says its sentence either way.
8. An older MAWS on X, an older engine host, an older Claude Code, none at all: said, and everything else on the page works.
9. The size of the look and its time on both routes; at rest nothing.
10. Pictures beside the drawings, light and dark, wide and narrow.

## What a person can notice

A row *Customize* on the machine's page. The page may take a second, since Claude Code is asked there. After a list, chats on X reload once, which costs their next answer its cache. Plugins from a private repository need X's own access to it; without one, that item says so. A sign-in stays theirs to do on each machine.

## Verification

This document had its one architectural review on 30 December: nine findings, all taken in (the whole effect of a plugin, the moment no check covers, ends kept item by item, what leaves this Mac, what Claude Code's output may quote, addresses on a command line, a reload that told of a private chat, ownership at each answer, links). Code by part, as named. A scene that is the same on Linux is proven on the pool; the Mac's own here are the Trash, the Keychain where a plugin's secret goes, protected folders and Touch ID.

## Risks

- **A comparison that cries wolf.** Files a program makes (`node_modules`, `__pycache__`, `.git`, `.DS_Store`) and a plugin's install path never count.
- **A list of plain settings that ages.** A setting MAWS doesn't know is told by name, never by value. The list grows with releases, and staleness costs a word.
- **Claude Code changes `/config` or its listings.** Read tolerantly and read back after; what can't be read is "not known".
- **A copied hook whose program is missing** fails at every step of every chat. It isn't ticked where X says that the program isn't there.

## Not here

Keeping in step by itself. Copying from X to this Mac, but for a plugin through Discover. Comparing two other machines with each other. Machines of the organization. A project's setup. Mobile and web.

## Tracking

| Part | Base SHA | PR | Status |
|---|---|---|---|
| P1 | `97bffafe23` | #1469 | built; IPC 149, RL2 1.61 |
| P2 | `4610756aee` | #1484 | built, reviewed; IPC 150, RL2 1.62 |
| P3 | `45e076dbff` | — | built; IPC 151, RL2 1.63 |
| P4 | `c6332097cd` (P2) | — | built; IPC 152, RL2 1.64 |
| P5 | — | — | not begun |
| P6 | — | — | not begun |

## Outcomes & Retrospective

**P1, what building it settled.**
- *One reader for both ends.* The engine host answers `customization.look` with the whole statement, on X as here, and main asks its own in the same moment. A mark is an HMAC under the look's key, over the kind and the name as well, so two equal values under two names don't look alike. `machine.customized` (capability `rl2.machine-customized`) carries X's; the window gets the comparison alone, from `customization.beside`.
- *What is counted* is the lines a person sees that aren't the same: rules that allow, those that ask and those that deny are a line each, a marketplace that comes with a plugin of the list is none of its own, and what only X has is said beside the number.
- *A script* that a hook or a status line runs, if it lies under Claude's folder, is compared by its bytes too: the same entry over another script is a difference, and says "its file differs".
- *Whose it is* is asked on X before the look, in the step its answer is made and once more when that has waited for its turn on the channel (`owners: 'member'`, the stricter form of G4's row). Main asks the org's state it holds before it names this Mac's programs to X and before the window hears anything, since what a thing is bound to knows no owners. The page goes by a mark of its own in the roster (`mine`): `owner` counts the administrators of an organization's machine too.
- *An entry of a list is said only in a form that has no room for a key*: a path; a host; of a command its program, what that one is asked to do where the program is known to be asked by a name (`git push`, `docker run`), and `…` for the rest. `redis-cli AUTH …` has no option and no odd letter and gives its key away all the same, so a form that admits words doesn't do. Two rules that read alike are told apart by their marks. A script is named only where the command starts with it, or with its interpreter and then it. A sentence of a skill with an address that may not be said isn't said. A file's bytes count as holding a key only where a whole one stands in them; that decides what is copied (P4), and never that two files are the same. Only a file whose name says that it holds keys (`.env`) is left out of the count.
- *A link in a skill* is followed inside the home and compared by what it leads to; one that leads elsewhere leaves the skill "not known". A protected folder is as closed below a folder that a link led to. A link to a folder of rules, agents or commands is followed too, and each thing is called by the names that lead to it.
- *Not known* comes before everything else that would be said of a thing: also where the other machine has none of it, and of a plugin whose version or values one side couldn't say. The heading then says "as far as it could be read".
- *What a connector or a status line starts there* is told from there, with this Mac's beside it once the row is opened.
- *A machine that shut this Mac out* takes the page and its row at once, whatever the org's state here still says, and so does an administrator's machine that went over to the organization. What a tab keeps was shown to an owner and is drawn only for one.
- *A look whose time is over* begins no further read, and ends Claude Code's listing where that is still at work.
- *A home's path* is written `~` where a path stands, and not within an address or a header's value.
- *Cost.* On the pool, app to app, a look of both sides with 14 differences: 0.9 s and 3.7 kB both ways, over the relay and straight. A kind that isn't read within 7 s is "not known", and the others stand.

**P2, what building it settled.**
- *The list is main's.* Main makes it from the look the page shows, holds what each line would send, and gives the window its lines and a name for it. The window answers with that name and what is ticked, so nothing it says becomes a source, a version or a value on X. A look replaced by another window's is looked at once more; after that the page says so.
- *One line for a plugin.* Bringing it up, turning it on and setting its options are one item, since the first would make the others' "as it was shown" untrue. With an update only options go that aren't set there.
- *Each thing in the plugin runner's own queue on X.* It waits for what somebody at X has set off, and is looked at again right before Claude Code is started. What Claude Code prints is read for the reason alone and goes nowhere; what came of it is one word of a closed list, and the one text that comes back is a command a marketplace asks to run, which is read and then agreed to by its digest.
- *A repository can name its marketplace otherwise than it was shown here.* What came is taken away again and that is said. A marketplace that has plugins on X isn't removed from here: Claude Code would take them along, those of a project too.
- *A plugin's options* go by `claude plugin configure --values-stdin`, tried with 2.1.337 and 2.1.358 on Linux in an empty home. A value that is plain goes along and is shown. One that may be a key by its form or by what the option is called, that leads to an address with a query, or that names this Mac's home, goes only by its own box, and the box doesn't show it. A secret one is told by Claude Code to nobody, so it is typed for X, and left empty it stands under *Left to you*. An option with several values is set on X itself.
- *The confirmation of macOS* lists a change thing by thing. It names options and never shows a value, nor the look's key.
- *What came along* (a plugin another one needs) is named before by what this Mac's own says it depends on, and after by comparing with the look that follows.
- *What is told after* stands on the page for a day, also after a quit, and goes with the next list. An end that was told while the list was at work stays told, also where nobody can say any more what became of the rest.
- *A plugin is its marketplace's.* One of the same name from another marketplace on X is another plugin: nothing of this Mac's goes to it, and its line says so. What is asked of it alone (update, on, off, remove) is asked of the one that is there.
- *An item of several steps* (an update that is turned on and given options) looks again before each of them, in the runner's queue: still that plugin, still that marketplace, the option still as it was. Where a later step wasn't done, the end says that a part was. An update that found nothing newer says that and isn't done.
- *The right while an item waits.* It is read again every second while one is at work, since it can stand for minutes behind what somebody at X has set off; once it is gone, that item is ended and nothing further begins.
- *Review, round 1* at `high`: 16 findings. Fixed: 1, 2, 4, 5 and 8 to 15 (an unrelated marketplace could be removed again; a plugin of another marketplace updated or given options; a right that went while an item waited; later steps without a look; ends, refusals and a Stop that got lost or went to the next list; a finished change the page didn't look after). In part: 3, an option is also judged by its name; that this Mac's plain values are shown in this Mac's own window before they go is what "what was shown is what goes" asks for. 6, Claude's folder is named and compared, without a key of the start, for the reason above. 7, how far a list is waits for its turn on the channel only with the right.
- *Review, round 2*, the last: 10 findings, 8 fixed. Options of a plugin that is new on X are written only where Claude Code itself says, at that moment, that none of them is set, a secret's among them; a later step also holds to the version the one before it left; what was there right before a marketplace was added is never taken away; a right that was gone once stays gone for the rest of a list; this Mac's options are only taken while its own marketplace is the one that was shown; an option is judged by the words of its name (`accessPin`); how a thing ended and what was told on the way are one account of it. The other two are logged below. The rounds end here.
- *The automated reviewer's three*, all fixed: a plugin that is turned on takes along what it lacks of its options, in the same item; a path is this Mac's own by its real home, since Claude's folder can lie elsewhere; at most 256 things go at once, and the sheet says so.
- *Left as they are, and logged here:* the end of a list and the answer to a later question for it (`done`, `queried`) are decided before they wait for their turn on a slow link, so one can still leave in the moment after the right went: words of a closed list about the asker's own list. And an engine host that ends in the milliseconds between two items is followed by its next one for the rest of the list; each item is looked at anew there, and none is done twice.
- *Likewise:* where `~/.claude` on X is a link that is led to another profile between look and press, and the thing is in the same state in both, the change goes to the one it leads to now, as anything typed there would. And a plugin another one needs, from a marketplace that is another one on X under the same name, is Claude Code's to choose: the plugin's own marketplace is checked, and what came along is named after.

**P3, what building it settled.**
- *Claude Code changes no connector*, it only takes one whole and takes one away. So one that is there is replaced by both, each looked at right before in the runner's queue; where the new one isn't taken, or the item is stopped between the two, the old one is given back as it stood, whatever else was set in it. If not even that is taken, the page says that it is gone there. An engine host that dies in just that moment leaves it gone too; Claude Code's own copies of its file (`~/.claude/backups`) have it. A server that was signed in there has to be signed in anew after it, and the sheet says so before.
- *What of a connector goes.* Its name, and its address or its command where every word of them is plain. A header, a variable, an address with a query, a command with a word that may be a key: each is named beside its line and goes only by its own box, or as it is typed for X. What is set on X stays only where the entry that finally goes, with an address typed in the sheet too, leads to the same server (same host and port, and never into the clear), also what only X has; X compares that once more with its own entry. A program's line that differs is another program, whatever starts it, so nothing stays with it, and a value that is alike goes by its own tick as every other. A connector with something set that MAWS doesn't know (a sign-in of its own form, say) can't go, and says so.
- *A path below this Mac's home* becomes the same place below X's, in a command, its arguments and its variables, never in an address or a header. This Mac's home folder goes along for that.
- *A sign-in is an item of the same list*, outside the runner's queue since it waits for a person, with five minutes. Claude Code's own `mcp login --no-browser` (tried with 2.1.337 and 2.1.358) gives its address on a terminal alone and listens on X's own loopback. The address comes here with the answer to "how far is it"; this Mac listens on the same port meanwhile, opens the page once, and hands over what comes back, as often as it takes, so a link that is gone in that moment costs nothing. Only the answer to that very page is taken, by its path and its one `state`, with a code or a no in it, and both machines check it alike. A page without a `state` isn't waited for, since an old tab's answer would fit it as well. Where another program here has the port, the page says so and opens it on a press.
- *What Claude Code has nothing to say of:* whether a server wants a sign-in. One that was added without a header of its own is "Sign in to it if it asks for that", with its button.
- *Kinds of items* have a command of their own between `mawsd` and the engine host (`customization.applyConnector`), since a closed list of an existing one can't grow there; for the machine that asks they are one list.
- *What is given for a key.* A command's word after an option called `--key`, `--token` and the like is taken for one, however plain it looks, and so is the value of a variable called so. The command is then told by its program alone, in the list and in the confirmation of macOS.
- *The first sending to Notion or Drive* from a document of X is done from here: *Connect* in the Send to sheet asks for `machine-admin` and one Touch ID, the consent opens in this Mac's browser and is kept on X. Notion takes this Mac's port, as a connector's consent did. Google's program there (`gws`) picks its own port, so this Mac listens on the same one, as for a sign-in; where its address has no `state`, X adds one, and only what comes with it is handed on. Both hold to the channel they began on: a lost link ends them and the sheet says so. The sign-in never sends the document by itself. Where `gws` isn't installed or set up there, its command is typed into a terminal there, in the sheet, and the person presses Return; setting it up may need a browser at X (Google's own program asks for one). `rl2.delivery-connect` names it, so an older X says "Connect Drive on studio" as before.
- *What stands there decides.* A run of Claude Code that was stopped or failed can have done its work, so after each one X looks: a new entry that stands as it was asked is done, one that is somebody else's is left and said, and where the name is free the old one is given back.
- *Review, round 1* at `high`: 12 findings, all fixed. 1, an address in an argument, and the option before it, are judged whatever the argument itself looks like. 2 and 6, what stays on X, as above. 3 and 7, what stands there decides. 4, a line that can't go is ticked nowhere. 5, a press for what is another thing by now makes no list and asks to look again. 8, a variable's path of this Mac's home is moved where only values are set too, and what was typed for X is left as it was typed. 9, a header is one whatever its letters. 10, the `state`. 11, who began a sign-in for Drive or Notion ends it with no more of the document than its status is read by; a send is ended by `manage` as before. 12, the whole list says at a replaced connector that it has to be signed in again.
- *Review, round 2*, the last: 6 findings, 5 fixed. A word with a space in it can be a line of its own (`sh -c '…'`), so a command that has one goes only by its own tick, a path apart; a replacement that was stopped as it waited gives nothing back that somebody else took away; where another address can be typed, an equal header is offered too, since it doesn't stay for another server; what was left out is filled in also where the address there was typed for X, and then only as it is typed; a press for a marketplace is none for a connector of the same name. Not taken: that a header stays where `http://a` becomes `https://a`. It is the same host, the address was looked over, and what was sent in clear before is sent sealed. The rounds end here.

**P4, what building it settled.**
- *The bytes go before the list and before the touch.* `machine.customizePart` brings them in X10's parts, packed into bundles that the items name by digest and place; they wait on X in a private file, its sender's alone, for ten minutes at most, and go with the list. Nothing is taken from them before the list with its touch is taken. So the touch comes last: an act may be no older than a minute, and twenty megabytes over the relay can take longer. A cut that lasts beyond a few seconds ends it before anybody is asked: nothing was done, and it is pressed again.
- *Only what differs goes.* A skill's item has the files that X lacks or has otherwise; the word of its state covers all of them. A skill that only lacks files is brought up to this Mac's and is ticked, since nothing of it is lost.
- *A file that changed here since* is found as the list is pressed: every file is read once more and must have the mark it was shown under. That one thing isn't sent, the others are, and it is told among their ends.
- *Put in place.* A file by one rename. A folder by two, since Node has no exchange of two names: a process that ends between them leaves the old one beside, and the next change in that folder puts it back. A folder is a copy of the old one with the new files in it, so what only X has stays, `node_modules` and `.git` too.
- *Links.* One that leads to a skill's folder or to an instruction is kept, and what it leads to is written. One inside a skill is left: a file behind it belongs to something else as well, so an item that would change it isn't done and says so. Removing a linked thing removes the link.
- *See both* reads X's text at the press (`machine.customizedText`), against the mark it was shown under, and main lets the tick through only after it. A text that holds a key, or is longer than 512 KB, is said to be so, and then may be replaced: X keeps it. From an instruction's own row the two texts are in the sheet at once, so that row has no act of its own for it.
- *Where it is kept* on Linux is `~/.local/share/maws/replaced`, a folder for each, for 30 days.
- *That machine's own `.env`* is neither compared nor offered to be replaced. This Mac's `.env` is offered, unticked, where X has none.
- *An engine host has a capability of its own for it* (`engine.customizeFiles`) and a command beside the plugins' (`customization.applyFiles`), since what a command takes and answers may not grow under one name.
