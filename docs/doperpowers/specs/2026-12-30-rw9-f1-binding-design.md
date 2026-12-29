# The folder opens: what a binding is and who checks it (RW9 F1)

> **Parent:** [A folder before a chat](2026-12-30-rw9-folder-before-a-chat-design.md), child F1, baseline `5ac96d8b8c`. Owns X7.
> The wire as built, with worked examples, goes to `docs/protocol/folder-binding.md`. This document says why.

## Purpose

A person picks a folder on another of their machines in a New chat and sees its files. No session exists. F1 makes the host able to say "this folder, still this one, and still yours", and gives F2 to F6 one place to ask it.

## What the binding holds

A string the host makes when it opens the folder: `f1.` and base64url of JSON. The app keeps it, shows it back and reads nothing in it. The same folder, opened twice by the same person under the same enrollment, gives the same string.

| Part | Why |
|---|---|
| the machine's ref and the member's enrollment word (`Enrollments.word`) | a machine or member enrolled again is another statement |
| the canonical path | where the folder is looked for |
| device, inode, birth time in nanoseconds ("0" where there is none) | which folder it is |
| the mount the folder lies on | an unmounted disk isn't "gone" |
| in a repository: the top, the Git directory and the common directory, each with path, device, inode, birth | which checkout; a linked worktree's Git directory is elsewhere |

It isn't signed. A forged one names a folder its sender could have opened anyway, since every call judges the sender, the place and the folder afresh. It is evidence, not a permission.

Beside it the host gives an **id**, a hash of all but the repository. Events name the folder by it, so an event carries no binding.

## The one check

Two halves, each where its facts are. Nothing is asked of the second until the first has said yes.

**The endpoint: who.** A new kind of row in the offer table, `owners: 'member'`: the caller is one of the machine's *member* owners. An organization's machine has none, so its administrators, a grant's holder and a person with a shared session are all answered `owners-only`, before the input is read, the same whatever they name. It then hands the machine's services one internal command, `folder.asked {ask, by}`, with `by` the enrollment word and the protected folders this member opened. The answer goes back only while the decision still stands. The public `folder.*` names have no handler of their own on the machine that would skip this.

**The services: which folder, and is it still it** (`FolderBindings.check`, `src/services/folders/`). Every later tool goes through it. In order:

1. The enrollment word and the machine are the binding's, else `enrollment`. The word stands for the machine's whole entry in the organization, so another owner added changes it too. The person did nothing then, so the app says so ("Who can use studio changed") and one press opens the folder again; its tabs stay.
2. The place is allowed (next section). Judged from the path before the disk is touched, so a protected folder raises no prompt.
3. What stands there is compared:

| Finding | Answer | The app says |
|---|---|---|
| nothing at the path, its disk mounted | `gone` | the folder isn't there any more |
| nothing or an empty mount point, its disk not mounted; or not permitted, or a read error | `unreadable` | can't be read just now |
| macOS's protected folder, not opened by this person since the host started | `protected` | open it again |
| another inode, or the same with another birth time | `replaced` | another folder is there now; choose |
| device and inode agree, there is no birth time, and this run of the host didn't open the folder for someone | `unconfirmed` | the same place, but not proven; confirm |
| inode and birth time agree, the device's number doesn't, on another disk than the home's | `unconfirmed` | the same |
| the same on the home's own disk, whose number can change at a restart; no other disk can have come in its place | the checked folder | |
| all agree | the checked folder | |

Where a file system has no birth times, the host keeps the folder open from the moment it is bound: an inode in use isn't used again. It does so only on the disk the home is on, since a held folder keeps another disk from ejecting; on that other disk a folder without birth times is taken by its inode while the host runs. When the host stops, the proof ends. The person confirms once, with one press, by opening the path again. That gives a new statement and never happens by itself, and the same folder isn't asked about twice in one run.

A repository is compared only for acts that need it. A plain folder that becomes a repository, or one cloned again in place, is still that folder for its files; a Git act on it is refused `repository-replaced` and shown again.

## Which folders

What the folder browser offers: under the account's home, no link leading out, protected ones once opened. And the location of a project registered on that machine, by its own path. Anything else is `outside-home`, without looking whether it exists.

Out of reach for tools, though a chat or terminal can start there: the home and what holds it, `~/MAWS`, a chat's own folder, MAWS's own folders (its profile, its app) and anything in them, and any folder whose repository's top is one of these. Opening one succeeds and says `tools: false`; a file call on it is `out-of-reach`. This is asked at every call, so a `.git` that appears in the home later counts. A folder that *contains* MAWS's profile opens; writes into the profile stay refused per file, as for a session.

## How an effect acts on what was checked

The check gives a `CheckedFolder`, not a path.

- **A file.** The existing boundary (`src/services/files/service.ts`) opens a descriptor with no link on its way and proves it by a fresh lookup. A folder adds one comparison between the open and that lookup: what stands at the folder's path is the bound folder. Then bytes are read from, or later written to, the descriptor. To slip through, the folder must be swapped three times in a few hundred microseconds, each time between two particular system calls. A watch is the same. A listing opens and compares the folder before and after, and reads the names between by path, as a session's does. Neither macOS nor Linux gives Node an open relative to a held folder; this is the residue, and it is measured.
- **A process** (`enter`). It is started *in* the folder by a two-line shell that compares where it stands (device, inode, birth second) and then `exec`s Git, a shell or the engine. A working directory follows the folder and not its name, so nothing lies between. On a mismatch it ends 111 without starting anything. It costs about 5 ms.
- **A Git act** also compares the Git directories, and the chosen folder where that is inside the checkout, after entering, and names the first to Git by environment, so Git searches no folder above. Git then opens them by path. What could land wrongly in that gap of a few milliseconds: a commit's objects and ref in another repository put at the same path that has a worktree entry of the same name. For a plain checkout, only a `.git` swapped in that gap inside the same folder.

## Versions

- A **file**'s read says `version` (device, inode, size, both times), on every page, and `hash`, its content, when asked. F3's save names the hash.
- A **repository**'s answer says `head` (the commit, null before the first), `branch` and `index` (a hash of the index file). F4's acts name them. F1 reads them from Git's own files, without running Git.

## The wire

IPC 119, RL2 1.28, capability `rl2.folders`. No field of an existing command changes.

| Name | In | Out |
|---|---|---|
| `folder.open` | a `path`, or a `binding` to ask about; `open` for a protected one | the binding, id, path, name, repository, whether tools work; or `refused` with a reason |
| `folder.list`, `folder.read` | binding, path, as `files.*` | as `files.*`, or `refused`; a listing says `ignoredUnknown`, since Git isn't asked before the folder is trusted, and the app says so under the tree |
| `folder.watch`, `folder.unwatch` | binding, path | the id its changes are told by, or `refused` |
| `folder.changed` | | id, path, kind, as `files.changed` |

A refusal about the folder is part of the answer (`{status: 'refused', reason}`), so each side tells it from a missing file. Changes come on a new machine feed, `folder`, that names its binding. It opens only for a member owner on a binding of theirs, and ends when they stop being one. It doesn't look at the folder: a watch asks the whole check again before each batch it forwards, and ends for a folder that no longer passes. Watches stay shared by real folder; a holder is a session or a folder's id, and hears only its own.

An older host doesn't list the capability: the app asks it nothing, and says what is missing in the words older hosts get today. An older app never asks. Reads are calls: no operation is kept in a ledger, and no path, binding or id is written to a log.

## How the app says "this folder on that machine"

One type, in shared code, that can be stored:

```ts
type Elsewhere = { machine: MachineRef; name: string; checkout: string | null; …today's SpawnTarget; folder?: { path: string; binding: string } };
```

It lives on the chat's setup intent (`intent.elsewhere`), not only in the window: the daemon keeps it, every window hears it, and a reload keeps it. F2 gets it across a restart for nothing. On the disk it is in a file of its own beside the intents, so a build that doesn't know the field still reads the chat. Where that file is there and can't be read, the chat is in no place, and never in a folder of this Mac. An intent with `elsewhere` has no folder on this Mac: the local files service answers nothing for it, so a mistake above it can't show this Mac's files.

The window resolves a chat's **place** in one module (`src/renderer/src/ipc/place.ts`):

```ts
type Place = { machine: MachineRef } & ({ at: 'session' } | { at: 'folder'; folder } | { at: 'none'; why });
```

`machine` is always there. `machineFor` asks it. The Files store and the viewer ask it for their calls (`filesAt(tab)`: `list`, `read`, `watch`, `unwatch`) and know nothing of sessions or folders below that. `followPlaces` tells them when a chat's place changed. A file opened in a side tab keeps its machine with it, so a tab opened on one machine is never read on the next. A place is taken once, when a tool starts something, and what it started ends on the same one: an unwatch never goes to the machine chosen since.

## What the person sees in F1

New chat, another machine: its place menu gets **Open folder…**, the same browser as New project, that registers nothing. The Files tool lists the folder. A project already there opens the same way when chosen. Saving, Git and Reveal say "not here yet". Send on a folder that isn't registered first says that this adds it as a project there, whose name and place others in the organization can see; then come trust and Touch ID. That stands until F6 starts the chat from the binding.

## What the others get

- **F2:** `intent.elsewhere`; `folder.open {binding}` as the question on return, its reasons, and the copy for them.
- **F3:** `CheckedFolder` as a root of the files boundary, `version` and `hash`, the holder of a watch.
- **F4:** `check(binding, {repository: true})`, `enter` with the repository, head, branch and index.
- **F5:** `enter` for a terminal, tried here with a real one in the pty host.
- **F6:** `enter` for the engine, `intent.elsewhere.folder`, and Send's one line to replace.

## Acceptance

F1's in the parent, and the brief's list. Identity, refusals and reach: unit suites on both systems with real folders. Restart: a second `FolderBindings` on the same folders, and a real daemon restarted. The gaps: a suite that swaps at each named point, and one that swaps in a loop and counts.

## Outcomes & Retrospective

Built 2026-12-30. What it is now is above; this is what the work taught.

- **It holds.** Opened, replaced by a folder of the same bytes and remote, the machine restarted under it, replaced while the machine was down, and sent: end to end between two machines' daemons on a hosted Mac (`e2e/remote.spec.ts`, "a folder first"). The folder swapped there and back about 10,000 times in 8 seconds beside each kind of act: no file, listing or process reached the other one. Git got through that too seldom to say more than that it refused.
- **It is about as quick as a session.** The first tree came 0.2 s after Open, a session's own in 0.2 and 0.5 s. A read takes 4 to 5 ms longer (about 16 against 12), since the folder is looked at twice more; a listing takes 16 ms against 100 and more, since a session's asks Git what is ignored.
- **The app's half was the harder one.** A chat's id names this Mac until it starts, and every place that read the machine from the id was one more way to show or save this Mac's file of the same path. The review found most of its serious ones there: a file still loading when the chat moved, a chat's hand-over to its session, content left when the machine goes. Later tools should take the machine from the place or from the file, never from the chat's id.
- **Send still names a path.** Until F6 starts a chat from the binding, Send asks the machine about the folder just before it starts. Between the two it can still be swapped, as every start by a path can today. A linked worktree that isn't a project there can't be started in yet, since registering it files it under its main checkout.
- **Not proven:** a disk other than the home's with no birth times. A folder removed and made again there while the host runs may get its number, and is taken for the same one. Holding it open would keep the disk from ejecting.
