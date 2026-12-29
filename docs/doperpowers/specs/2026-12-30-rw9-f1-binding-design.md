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

1. The enrollment word and the machine are the binding's, else `enrollment`.
2. The place is allowed (next section). Judged from the path before the disk is touched, so a protected folder raises no prompt.
3. What stands there is compared:

| Finding | Answer | The app says |
|---|---|---|
| nothing at the path, its disk mounted | `gone` | the folder isn't there any more |
| nothing or an empty mount point, its disk not mounted; or not permitted, or a read error | `unreadable` | can't be read just now |
| macOS's protected folder, not opened by this person since the host started | `protected` | open it again |
| another inode, or the same with another birth time | `replaced` | another folder is there now; choose |
| device and inode agree, a birth time is missing on a side, and this run of the host hasn't held the folder open all along | `unconfirmed` | the same place, but not proven; confirm |
| inode and birth time agree, the device's number doesn't (a disk mounted again gets a new one) | `unconfirmed` | the same |
| all agree | the checked folder | |

Where a file system has no birth times, the host keeps the folder open from the moment it is bound: an inode in use isn't used again. When the host stops, that proof ends, and the person confirms once by opening the path again. That gives a new statement and never happens by itself.

A repository is compared only for acts that need it. A plain folder that becomes a repository, or one cloned again in place, is still that folder for its files; a Git act on it is refused `repository-replaced` and shown again.

## Which folders

What the folder browser offers: under the account's home, no link leading out, protected ones once opened. And the location of a project registered on that machine, by its own path. Anything else is `outside-home`, without looking whether it exists.

Out of reach for tools, though a chat or terminal can start there: the home and what holds it, `~/MAWS`, a chat's own folder, MAWS's own folders (its profile, its app) and anything in them, and any folder whose repository's top is one of these. Opening one succeeds and says `tools: 'none'` with the reason; a file call on it is `out-of-reach`. This is asked at every call, so a `.git` that appears in the home later counts. A folder that *contains* MAWS's profile opens; writes into the profile stay refused per file, as for a session.

## How an effect acts on what was checked

The check gives a `CheckedFolder`, not a path.

- **A file.** The existing boundary (`src/services/files/service.ts`) opens a descriptor with no link on its way and proves it by a fresh lookup. A folder adds one comparison between the open and that lookup: what stands at the folder's path is the bound folder. Then bytes are read from, or later written to, the descriptor. To slip through, the folder must be swapped three times in a few hundred microseconds, each time between two particular system calls. The same for a listing and a watch. Neither macOS nor Linux gives Node an open relative to a held folder; this is the residue, and it is measured.
- **A process** (`enter`). It is started *in* the folder by a two-line shell that compares where it stands (device, inode, birth second) and then `exec`s Git, a shell or the engine. A working directory follows the folder and not its name, so nothing lies between. On a mismatch it ends 111 without starting anything. It costs about 5 ms.
- **A linked worktree's Git act** also compares the two Git directories, after entering, and names them to Git by environment. Git then opens them by path. What could land wrongly in that gap of a few milliseconds: a commit's objects and ref in another repository put at the same path that has a worktree entry of the same name. The gap is measured. For a plain checkout there is none, since `.git` is named relative to the folder.

## Versions

- A **file**'s read says `version` (device, inode, size, both times), on every page, and `hash`, its content, when asked. F3's save names the hash.
- A **repository**'s answer says `head` (the commit, null before the first), `branch` and `index` (a hash of the index file). F4's acts name them. F1 reads them from Git's own files, without running Git.

## The wire

IPC 119, RL2 1.28, capability `rl2.folders`. No field of an existing command changes.

| Name | In | Out |
|---|---|---|
| `folder.open` | a `path`, or a `binding` to ask about; `open` for a protected one | the binding, id, path, name, repository, whether tools work; or `refused` with a reason |
| `folder.list`, `folder.read` | binding, path, as `files.*` | as `files.*`, or `refused` |
| `folder.watch`, `folder.unwatch` | binding, path | nothing, or `refused` |
| `folder.changed` | | id, path, kind, as `files.changed` |

A refusal about the folder is part of the answer (`{status: 'refused', reason}`), so each side tells it from a missing file. Changes come on a new machine feed, `folder`, that names its binding. It opens only for a member owner and a folder that passes the check, and ends when either stops. Watches stay shared by real folder; a holder is a session or a folder's id, and hears only its own.

An older host doesn't list the capability: the app asks it nothing, and says what is missing in the words older hosts get today. An older app never asks. Reads are calls: no operation is kept in a ledger, and no path, binding or id is written to a log.

## How the app says "this folder on that machine"

One type, in shared code, that can be stored:

```ts
type Elsewhere = { machine: MachineRef; name: string; checkout: string | null; …today's SpawnTarget; folder?: { path: string; binding: string } };
```

It lives on the chat's setup intent (`intent.elsewhere`), not only in the window: the daemon keeps it, every window hears it, and a reload keeps it. F2 gets it across a restart for nothing. An intent with `elsewhere` has no folder on this Mac: the local files service answers nothing for it, so a mistake above it can't show this Mac's files.

The window resolves a chat's **place** in one module (`src/renderer/src/ipc/place.ts`):

```ts
type Place = { machine: MachineRef } & ({ at: 'session' } | { at: 'folder'; folder } | { at: 'none'; why });
```

`machine` is always there. `machineFor` asks it. The Files store and the viewer ask it for their calls (`place.files.list`, `.read`, `.watch`) and know nothing of sessions or folders below that. A place is taken once, when a tool starts something, and what it started ends on the same one: an unwatch never goes to the machine chosen since.

## What the person sees in F1

New chat, another machine: its place menu gets **Open folder…**, the same browser as New project, that registers nothing. The Files tool lists the folder. A project already there opens the same way when chosen. Saving, Git and Reveal say "not here yet". Send on a folder that isn't registered does today's steps first (trust, then registering it with Touch ID), until F6 starts the chat from the binding.

## What the others get

- **F2:** `intent.elsewhere`; `folder.open {binding}` as the question on return, its reasons, and the copy for them.
- **F3:** `CheckedFolder` as a root of the files boundary, `version` and `hash`, the holder of a watch.
- **F4:** `check(binding, {repository: true})`, `enter` with the repository, head, branch and index.
- **F5:** `enter` for a terminal, tried here with a real one in the pty host.
- **F6:** `enter` for the engine, `intent.elsewhere.folder`, and Send's one line to replace.

## Acceptance

F1's in the parent, and the brief's list. Identity, refusals and reach: unit suites on both systems with real folders. Restart: a second `FolderBindings` on the same folders, and a real daemon restarted. The gaps: a suite that swaps at each named point, and one that swaps in a loop and counts.

## Outcomes & Retrospective

Pending.
