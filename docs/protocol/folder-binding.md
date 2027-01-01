# A folder on another machine, before a chat runs in it

Contract X7: `rl2.folders`, IPC 119, RL2 1.28; its Git, `rl2.folders.git`, IPC 122, RL2 1.31. For whoever builds a tool on a folder that has no session. Why it is so: [the design](../doperpowers/specs/2026-12-30-rw9-f1-binding-design.md). Schemas: [`schema/folder.ts`](../../src/shared/ipc/schema/folder.ts), [`folder-binding.ts`](../../src/shared/machine/folder-binding.ts).

## In one exchange

The app asks B, over the link it holds to B:

```jsonc
// folder.open
{ "path": "~/studio" }
// →
{ "status": "open",
  "binding": "f1.eyJtYWNoaW5lIjoibS03ZjNhIiwi…",          // kept and shown back, never read by the app
  "id": "KY0XkZR8Oa43CLp3AEFsxSS03exl0KmlDBYbK9OgPu8",    // what events call this folder
  "path": "/Users/alice/studio", "name": "studio",
  "repository": { "top": "/Users/alice/studio", "branch": "main",
    "head": "f71117d32a1f0fc7e0d2c8a9c2dcf1e5cf5926ec",   // null before the first commit
    "index": "137d3c3d5e5d527e…",                         // stands for the index file's bytes
    "linked": false },                                    // true: a linked worktree
  "tools": true }                                         // false: a chat can start here, its files aren't shown

// folder.list   (no path: the folder itself)
{ "binding": "f1.…" }
// →
{ "status": "listed", "root": "/Users/alice/studio", "path": "/Users/alice/studio",
  "entries": [ { "name": "a.txt", "path": "/Users/alice/studio/a.txt", "kind": "file", "size": 6, "mtimeMs": 1798569645859.2854, "target": null } ],
  "truncated": false }                                     // an entry Git ignores has "ignored": true. A host before `rl2.folders.git` says "ignoredUnknown": true and marks none

// folder.read
{ "binding": "f1.…", "path": "/Users/alice/studio/a.txt", "hash": true }
// →
{ "status": "read", "encoding": "utf8", "content": "hello\n", "bytes": 6, "offset": 0, "length": 6, "truncated": false,
  "mime": "text/plain", "hash": "5891b5b5…", "utf8": null,
  "version": "16777231:801000605:6:1798569645859285423:1798569645859285423" }  // the same on every page of an unchanged file

// folder.watch, a directory in it
{ "binding": "f1.…", "path": "/Users/alice/studio" }
// →
{ "status": "watching", "id": "KY0XkZR8…" }
// and on the feed `folder` (sub: { feed: "folder", folder: "f1.…" }), until folder.unwatch or the link ends:
{ "id": "KY0XkZR8…", "path": "/Users/alice/studio/b.txt", "kind": "created" }  // or changed, removed, invalidated (watch again)
```

Git there, on a host that lists `rl2.folders.git`. Reads only: nothing stages, commits or fetches.

```jsonc
// folder.git.watch
{ "binding": "f1.…" }
// →
{ "status": "watching", "id": "pVn3dQ1c…",               // what events call this checkout: not the folder's id
  "value": { "repoRoot": "/Users/alice/studio", "branch": "main", "files": [ … ], … } }  // git.status's answer
// and on the same feed, until folder.git.unwatch or the link ends, for anything that changes the status (a commit made in a terminal too):
{ "id": "pVn3dQ1c…", "status": { … }, "reason": "head" }
{ "id": "pVn3dQ1c…", "status": null, "reason": "worktree" }  // this watch has ended: ask again, and hear why

// folder.git.diff, folder.git.changesSince, folder.git.commitDiff, folder.git.branchCommits:
// the input of `git.diff` and the others, with `binding` in the place of `directory`
{ "binding": "f1.…", "scope": "all" }
// →
{ "status": "read", "value": { "patch": "diff --git …", "files": [ … ] } }
```

Git speaks for the whole repository, also when the folder is one inside it. A file outside the folder is in a diff, and `folder.read` refuses it.

With another repository put in the same folder, `folder.list` still lists it, marks nothing as ignored and says `"ignoredUnknown": true`.

The host's git must be 2.31 or later; an older one is refused in words ([`oldest.ts`](../../src/services/git/oldest.ts)).

The folder is moved away and another put at its path, with the same files and the same remote:

```jsonc
// folder.list
{ "binding": "f1.…" }
// →
{ "status": "refused", "reason": "replaced" }
```

Asking by `path` again gives the folder there now a binding of its own. An app does that only when the person says so.

A refusal is about the **folder**. What is wrong with one file (missing, too large) fails the call as `files.read` fails it.

## Later: is it still that folder?

`folder.open { "binding": "f1.…" }` answers `open` with the same binding, or `refused`. It opens nothing new and confirms nothing. It is the question to ask after a reload, a reconnect or a restart.

| `reason` | What it is | What helps |
|---|---|---|
| `gone` | nothing is at the path | choose, or look again |
| `replaced` | another folder is at the path | the person opens this one (`path`) |
| `unconfirmed` | the same place, but the disk has no birth times, or was mounted anew, and the host restarted | the person says yes once (`path`) |
| `unreadable` | its disk isn't mounted, or it can't be read now | later |
| `protected` | macOS guards it and this person hasn't opened it since the host started | the person opens it (`path`, `open: true`) |
| `enrollment` | the machine's entry in the organization changed, or the member's, or the binding is another person's or machine's | the person opens it again (`path`) |
| `repository-replaced` | still that folder, not that checkout; only from Git | the person opens it again (`path`) |
| `repository-new` | still that folder, a repository since it was opened; only from Git | the person opens it again (`path`) |
| `no-repository` | the folder is in no repository; only from Git | nothing |
| `outside-home`, `symlink-escape`, `no-folder` | no folder that can be opened there | choose another |
| `out-of-reach` | a home, or MAWS's own folder, or a repository whose top is one | nothing; a chat can still start there |

`reason` is a string: take one you don't know for `unreadable`.

Who isn't a member owner of the machine gets no such answer. The call fails `owners-only` before its input is read, whatever it names.

## On the host: one check, then act on what it gave

Everything arrives as `folder.asked { command, input, by }` from the endpoint, which has judged the caller. A new command goes the same way: a row with `owners: 'member'`, a name in `FOLDER_ASKS`, a handler in [`register.ts`](../../src/services/folders/register.ts). The handler asks:

```ts
const checked = await bindings.check(binding, by);                       // files
const checked = await bindings.check(binding, by, { repository: true }); // Git
if ('refused' in checked) return refused(checked.refused);
```

`checked.folder` is what to act on. It is of this moment: check at every act, and keep nothing for the next.

**Files** go through the files service (`listIn`, `readIn`, `watchIn`), which asks `folder.still()` between opening a file and using it. A write has to do the same.

**A read of Git** goes through the machine's one Git service, as a session's does, with the check before it and again after, so the answer is of the checkout that was bound ([`git.ts`](../../src/services/folders/git.ts)). In a folder the engine wasn't told to trust, reading runs nothing the repository names: no filter, no file-system monitor, no textconv, no hook. So a file a filter would clean may show as changed there, and a submodule only by the commit it is at ([`untrusted-reads.ts`](../../src/services/git/untrusted-reads.ts), for sessions too).

**A process** that must not start in another folder starts through [`enter`](../../src/services/folders/enter.ts):

```ts
const { file, args, cwd, env } = await enter(checked.folder, 'git', ['status']);
spawn(file, args, { cwd, env: { ...process.env, ...env } });   // or pty.spawn
```

It begins as a two-line shell that compares where it stands with the folder that was checked, and then becomes the program: the same process, so its terminal, signals and exit are the program's. If the folder was swapped, it exits `111` (`ENTER_MOVED`) and nothing ran. With a repository it runs at the checkout's top with `GIT_DIR`, `GIT_COMMON_DIR` and `GIT_WORK_TREE` set. Don't start one with `cwd: folder.path` directly.

**What the act was asked on.** A save names the file's `hash`, a Git act the `head`, `branch` and `index` it was shown. The folder being the same says nothing about its contents. A file’s opaque `checkout` also identifies the file’s ancestor directories, independent of where a reader entered the checkout. A save through the session after handover still compares that word, even when the bytes in a replacement are identical.

## Adding an ask

A new ask is one more entry in `commands` of `schema/folder.ts`, with an input and output of its own, and changes nothing that is there. It takes the next IPC minor and `pnpm wire:manifest`. `folder.asked` takes any name, input and answer on the wire for that reason: the handler reads the input by the ask's own schema, and the asking app reads the answer by it. TypeScript keeps what the handlers return to the asks listed in `AskAnswer`, so add yours there.

What does break the wire, and takes a major: another member in an ask's output union, another value in an enum (`folder.changed`'s `kind`), another required field in `by`. Give a new answer to a new ask, and a new reason to `refused`, whose `reason` is a string.

What changes something there is an **act**: a name in `FOLDER_ACTS` (and its output in `ActAnswer`), a grade that isn't `list` or `view`, and main sends it as an act (`machineAct` in `src/main/lane-b/remote.ts`), not a call. It reaches the same handlers as `folder.acted { command, input, by }`, under the services' ledger: a copy of it runs nothing, and an answer that was lost is asked about by the operation's name. An act whose input is somebody's text goes in `KEPT_WITHOUT_ACTION` (`src/endpoint/actions.ts`), or the ledger keeps it.

An older host doesn't know the ask. Give it a capability of its own (`src/endpoint/capabilities.ts`, with the next RL2 minor) and ask only a machine that lists it.

## Terminals

Capability `rl2.folder-terminals`, under the machine's `shell` right. A machine without it starts no terminal before a chat, and the app says so.

| command | what it does |
| --- | --- |
| `pty.spawnIn` `{ binding, label, chat, … }` | Starts a shell in the folder the host checks at that moment (`enter`), or answers `refused` with a reason of this protocol. `older-terminals`: the machine still runs the terminal program from before its update |
| `pty.listBefore` `{ chat }` | The chat's terminals, running or ended, with what runs in front; one still starting is waited for |
| `pty.handOver` `{ chat, appSessionId }` | They are the session's from now on, as they run, one still starting too. It can be asked again |
| `pty.endBefore` `{ chat, keep }` | The chat was discarded: its terminals end, one still starting too, but for the tabs of `keep` (by label) |

`chat` is the app's word for its unstarted chat, which the host only compares. The checked folder decides where a terminal starts and nothing after that: a running terminal is held under the `shell` right alone, as a session's is, and its stream ends when that right does. How a shell ended can be read for 10 minutes after the last one there did, though no app runs on the machine. A chat's terminals are in no session's list (`pty.list`, `pty.listFor`) and reach no roster; `pty.all`, main's alone, has them for a quit and the output credit.

**Keys while the machine doesn't answer**, for a session's terminal and a chat's alike ([`main/lane-b/remote-pty.ts`](../../src/main/lane-b/remote-pty.ts)). Keys typed meanwhile are sent if the machine is back within 5 s of the drop, once and in order. Keys that had been sent and not confirmed go again only if the machine says it knows what it was given (`rl2.pty-input`, `inputKnown`); if it can't say, as an older one or one whose endpoint restarted can't, every uncertain key is let go, also inside the 5 s. After the 5 s every key it hasn't confirmed is let go, and none is taken until it is back: a command must not run by itself in a shell the person has long stopped looking at. Main says so with `pty.keys { ptyId, taken, letGo }`, to its own windows, and the terminal's foot shows it. A paste is keys. A size isn't: the newest one goes out on return. What had left this Mac before the drop may still arrive, so `letGo` says "may not have arrived", never "wasn't sent".

In the app one module speaks for the chat, [`terminal/before-chat.ts`](../../src/renderer/src/terminal/before-chat.ts):

- `runningIn(chat)`: what its discard would end, and the machines that can't be asked now.
- `hasTerminalsThere(chat)`: whether it has a terminal on another machine at all. A chat that does is not empty. With `tabsThere` and `runningIn` this is what Discard and the rules for an empty chat ask (`registerPlaceWork`, `sessions/place-work.ts`).
- `endAll(chat)`: ends them. The discard calls it. A machine that can't be told ends them when it is back ([`owed-ends.ts`](../../src/renderer/src/terminal/owed-ends.ts)); so it is with a tab closed while its machine is away, which is first asked about. The end is of the shell that ran then: a tab opened again waits for it.
- `handOver(chat, session)`: gives them to the session. The start calls it.

**On this Mac** none of these commands is used. A chat has its session's id from the start, so its terminals are that id's (`pty.spawn`), start in the folder its intent names ([`unstarted-folder.ts`](../../src/renderer/src/panel/unstarted-folder.ts)), and are the session's by themselves once it starts here. They follow a session's rules for the rest: they end with their tabs, and outlive the app. A chat in no project has none until its first message makes its folder. Where the chat is set to another machine and starts there, a terminal opened here before runs on here as that session's.

A tab keeps the machine and the word it was started under, not the chat's present choice. A pinned tab is no chat's own: it outlives the chat, with what runs in it, and `runningIn` and `endAll` leave it out; it keeps its chat's session once there is one, whatever it is shown beside.

## Pages

`localhost` in a browser tab means one machine, `BrowserTab.machine`: the session's, or the one the unstarted chat is set to when the tab is opened. The tab shows whose it is, keeps it when the chat is set elsewhere, and the person can change it (Browser options, "localhost opens on").

A page of another machine has its real address, `http://localhost:5173/`, so what is written for that machine works: an API on another port that lets `http://localhost:5173` alone read it, a socket, a sign-in that comes back to `localhost`. Three things hold it:

- **Storage.** The page lives in a storage of its machine's ([`machine-storage.ts`](../../src/main/browser/machine-storage.ts)): cookies and data of B's `localhost:5173` never mix with those of this Mac's, or of C's. It is cleared when the machine leaves, is enrolled anew (another key, though its name and owners stay) or the member here changes. What was visited there is kept under it too: suggested only in tabs that mean that machine, and gone with it. The person's own cookies, and their extensions, are not in it.
- **Way.** That storage reaches loopback addresses through its machine's proxy alone ([`machine-proxy.ts`](../../src/main/browser/machine-proxy.ts)), which carries each connection to B's port. It never falls back to this Mac's own port under the same number. The proxy asks for a secret made anew at each start, and lets through only the ports a tab has open.
- **Rule.** [`forwarded.ts`](../../src/main/browser/forwarded.ts) decides every request of the tab, whoever began it (a typed address, a link, a redirect, Reload, Back, a restored tab).

Who may open a port is `remote.forward.open`'s, as before. The person opens one by going there; a page of B's own opens up to 16 more for its tab. A page from elsewhere opens none by itself, and the person is asked; it comes back by itself only to a port its own tab had open, or the page it is a pop-up of. What such a page asks besides (a request, a frame, an icon) reaches no loopback address at all, B's or this Mac's.

A tab that goes from B's page to a site and back changes storage each time and keeps its history. What was typed in a page goes back into it only on the machine it was typed for. A form that crosses keeps its method, body and type, and the history before it is lost; one with a part that can't be sent again, or whose tab means another machine by the time the port is open, is not sent, and the tab says so. One that was refused is sent by the person's Open, until the tab goes elsewhere. A web page in a pop-up stays in the storage of the page that opened it, so the two can speak; a pop-up that goes over the border can't, and the tab says so.

A program outside the browser can't use the storage's way: "Open in external browser" gives it a port of this Mac's (`127.0.0.1`), which every program here can then reach.

`browser.tabs.handOver { chat, appSessionId }` gives a chat's tabs to its session as they are; `sessions/remote-spawn.ts` calls it.

## A chat's start

Capability `rl2.folders.start`. A machine without it keeps the earlier start by path. An unanswered handshake is not evidence of an older peer: check the tab’s outstanding start before either route and wait for the machine to state its capabilities before taking one.

The act is the one that starts any chat there, `session.spawn`, stepped up as before. Two fields make it one in the folder that is open, and nothing else about it changes:

| command | what it does |
| --- | --- |
| `folder.entry` `{ binding }` | Checks the folder and answers `stands` with a `word` for it, or `refused` |
| `session.spawn` `{ checkout, folder, until, … }` | `folder` is that word, `until: 'ready'` holds the answer until the engine is ready or the start is rolled back. A refusal whose `reason` is one of this protocol's has `folder: true` |

- **The word names the folder and who asked, never a path**, and is worth nothing by itself: the host finds the folder by it again as the start begins, for the member its endpoint judged. It is short because the act is signed whole.
- **Only a member owner starts in a folder this way**, whatever right to start chats a grant gives anyone. In return the folder needs to be no known checkout: a linked worktree and a folder that is no project start where they were opened, and nothing is registered.
- **A project still opening** keeps the Send for up to five seconds for that open’s answer. Asking again by path could name a replacement. The only path-only exception for a project on a current host is an `owners-only` answer without a binding: the tools stay closed, but the machine can still check the known checkout and the caller’s spawn grant. A folder *with* a binding never falls back to that route on a refusal.
- **In that folder or not at all.** The engine, and the trust bootstrap before it, are started through `enter`: the process moves into the directory that was compared and becomes the engine there. Two starts have a gap in which a folder replaced and put back would not be seen: a new worktree asked for at the start (Git makes it by path, so the folder is compared before and after), and an engine host from before `engine.enter` (compared before the launch and once it is ready).
- **Trust and the confirmation come first**, as for every chat. `untrusted` starts nothing. With `rl2.folders.trust`, Review trust asks `folder.trust { binding }` for the card (`{ status: 'read', trust }` or `refused`). The member owner's binding admits the exact registered location even outside home. The machine checks it again before answering and guards Git, the store and each settings file as for setup. This reads trust, never grants it. An older peer or a start with no binding still gets the home-only `session.trust.check { directory }`; a refused binding never falls back to a path.
- **A start cut off by the end of the machine's MAWS** is `refused` when no chat came of it, and `ok` when one did. The operation can be asked about for as long as any act.

What others see of the chat is what they would see of one started in the folder by hand: with its first message its transcript names the folder, and the index files it under a project it discovers there. Before that message it is a session with no transcript; if its engine has to be started anew it runs again under the id it has, in the same folder or not at all: the word is in the signed act its record keeps.

Until the host sees messages in its transcript, a remote chat’s uploads belong to the start too. The sender still names just the session. For each part and when a send reads a document back, the host checks the word in the signed start. Where the sender named no folder, or the start made a new worktree, the host keeps a word for the actual launch directory in its own index (`sessions.start_folder`, never on the wire). An old start with neither word can’t take an attachment until it has a conversation. Thereafter the session’s working folder decides, as before.

In the app the first message is not part of the start. It is an ordinary message to the chat, under an id chosen at the press, so each of the two has its own answer:

- [`main/intents/starts.ts`](../../src/main/intents/starts.ts) writes the start down before it leaves, with that id and no word of the message, and asks after it until the machine says. One start of a chat at a time, whichever window presses. The record stays until the window says that the words are the chat's for good.
- [`sessions/start-chat.ts`](../../src/renderer/src/sessions/start-chat.ts) is the press, and every window's part once the chat is there: all that was opened beside it becomes the session's (what Files and Git had read of the folder is drawn until the session's own answers), then the message goes, or comes back into the box. The New chat's own draft keeps the words, files too, until the session has the message or its store has them, as the message's draft or the box's; then the New chat goes.
- A run that finds the start with a record of its message sends nothing: it gives the message its words and files back, and asks after it as after any. The session draft’s revision alone cannot prove it kept every file: the draft fitted to the link has the same revision. Count the attachment IDs the store took, or returned (including those it says it withheld from a read), not the names a sender said it left out.
- The message goes by itself only while the app runs and the machine was never out of reach for longer than any message waits for it (`GRACE_MS`). After that, or a quit, the chat opens with the words and files in its box, and one line says they weren't sent.

## In the app: ask the place

[`ipc/place.ts`](../../src/renderer/src/ipc/place.ts) says where a chat's tools work. A chat's id names this Mac until the chat starts, so never read the machine from the id.

```ts
placeOf(tab)   // { at: 'session', machine }
               // { at: 'folder', machine, name, folder: { path, id, binding } }
               // { at: 'none', machine, name, why }
filesAt(tab)   // list, read, watch, unwatch, bound to the place it was taken at
gitAt(…)       // the Git stores' reads: `folderCheckout(folder)` is a folder's `directory` in them
```

Take the place once, when the tool starts something, and end that on the same one. `followPlaces` says when a chat's place changed. A refusal that arrives by `filesAt` is said for the whole chat (`useFolderStanding`, words in `sessions/folder-words.ts`). A command of your own does the same with `hearFolder`. A refusal of the repository alone is the Git tools' (`useRepositoryRefusal`): the folder and its files are still there. `panel/folder-checkout.ts` and `FolderStanding.tsx` have the words and the press for a tool that shows them in its place; the line under the chat’s heading then keeps its words and leaves the press to the tool.

The choice is on the chat's setup intent, `intent.elsewhere`, which the daemon keeps: `{ machine, name, checkout, key, label?, registry?, folder?: { path, id, binding } }`. While it stands the chat has no folder on this Mac.

A remote New chat still has a local ID. Its writer is marked in the app profile by organization, member and device, so its draft, space and outstanding start stay out of another member’s view, including on relaunch. Sign-out keeps this Mac’s chats for its last confirmed writer, including across a restart; Send waits for sign-in. When the rows and registration disagree, they stay hidden. On upgrade the first signed-in member takes an unmarked remote chat once; until then it stays out of view. These marks are for display and recovery here, never authorization there.

A host without `rl2.folders` is asked nothing (`opensFolders(machine) === false`).

Nothing of a folder is logged: no path, no binding, no id.
