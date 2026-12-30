# RW9 F7: a folder on another machine, played as one

> **Child:** F7 of [the folder before a chat](../specs/2026-12-30-rw9-folder-before-a-chat-design.md). F1 to F6 each proved a part alone. Here one chat, before it starts, has all of them open at once in one folder of another machine: a file with unsaved text, Source control, Review, a terminal, the page of a server started in it, and words in the box. What goes wrong hits all of them together.

## Answer

1. **Nothing landed in the wrong folder, nothing was sent twice, and no text a person had typed was lost**, over cut links, another folder of the same bytes in the place of the first, either side started again, and the right to the machine taken away.
2. **Every tool says the same of the folder, and one press sets them all right.** The exception is a terminal that runs: it stands in the folder it was started in, goes on there, and says nothing of the new one. That is how F5 made it.
3. **No tool is slower than in a session by more than a person would notice**, quiet or beside a large transfer.
4. **What fell between the parts was little:** one promise that wasn't kept (below), and one piece of the browser's bar that named the wrong thing.

## What was found and mended

| What a person met | Cause | Mended |
|---|---|---|
| "This folder isn't on B any more. If it comes back, it opens again here." It came back and stayed gone | It was asked after when the window or the chat came to the front. Put back from the terminal beside it, or at that machine while this window stays on screen, nothing asked again | The chat in front looks every 5 s while its folder is gone or can't be read (`sessions/chosen-folder.ts`) |
| The profile's chip ("Default") beside a page of another machine, though none of that profile's cookies are in it | F5 gave such pages a storage of their own and left the chip | No chip while the tab shows such a page; back with any other (`chrome/NavRow.tsx`). The buttons of the profile's extensions stay: their pop-ups work by themselves |

## The Parent-Level Acceptance

*Linux–Linux* is an app and a host on one Linux machine of the pool; *Mac–Mac* two daemons on one hosted Mac; *Mac–Linux* a Mac's app and a Linux host in a virtual machine of its own, in one hosted job.

| | Where it is played | Seen on |
|---|---|---|
| 1. The files, an edit and a save, the diff, a commit made in the terminal in the log, a server's page; no session there | the kept journey, its first two steps | Mac–Mac, Linux–Linux, Mac–Linux, both routes |
| 2. MAWS quit and started again, the machine away and back; what can't come back is said | the journey (link cut, B started again, the app started again); the unsaved text at a quit and the ended shell in F3's and F5's scenes | Mac–Mac, Linux–Linux, Mac–Linux, both routes |
| 3. Send: the chat runs in exactly that folder, and what was open stays | the journey's last step, in a linked worktree; a folder that is no project in F6's scene | Mac–Mac, Linux–Linux, Mac–Linux, both routes |
| 4. Another checkout of the same path and bytes: no save, key or first message lands there | the journey's third step: every byte and commit of the planted folder compared before and after each act | Mac–Mac, Linux–Linux, Mac–Linux, both routes |
| 5. Who isn't an owner can't open a folder there | by hand: the right taken away with everything open, and a new chat after it | Linux–Linux, both routes |
| 6. No slower than in a session, and a large transfer changes that no more | by hand, [below](#times) | Mac–Mac and Linux–Linux, both routes |

## The ten points

| | What was played | On what, and what came of it |
|---|---|---|
| 1. A real Linux host | The kept journey, F4's scenes (another repository, another folder in its place) and all of F6's | Linux–Linux: all green, both routes. Mac–Linux: the journey, another folder in its place among it, green on both routes |
| 2. The real engine | The journey's Send with engine 2.1.309 started through `enter`, nobody signed in, no model asked: it says it is ready, and its own process stands in the folder | Linux–Linux, Mac–Mac and Mac–Linux: green, by relay |
| 3. A packaged app | The whole journey with the app `pnpm build:app` makes, unsigned, as A's app; B's daemon is the checkout's. One thing was taken out of that build for the run: its refusal of a test org, without which it would want a real one | Mac–Mac: green, both routes |
| 4. Older with newer | An app of today with hosts from before RW9, with F1 alone, from before F6 and from before the pages; today's host with apps of the same four ages, by their own scenes | Linux–Linux. Each tool names what can't be shown and what to update; a chat starts as it did, its message once; a page works with every one. An app from before the pages goes through its old way |
| 5. Another folder in its place while all is open | The journey's third step; by hand also while the app is away, and while B's MAWS is down | Green on both routes |
| 6. Away and back, restarts | The journey; by hand a link that is silent for 40 s, as a sleep leaves it, and the folder gone and put back | Green; the last one found the first mend |
| 7. No right, and a right taken away | By hand, both routes | Files, Source control, Review and the chat's line say "Only B's owners can open a folder there", the terminal and the page end, Save says why it didn't, the text stays. B can't be chosen any more. Given back: "Who can use B changed", one press, and the save works. The folder's name is in no list, hub file or log; on B itself in the terminal host's own journal and the engine's trust file, both B's user's alone |
| 8. Beside a large transfer | By hand, both routes | [Below](#times) |
| 9. Two of the person's Macs, one folder | By hand, direct: one saves while the other has unsaved text, one sends while the other has the folder open | Linux. Each sees the other's save and keeps its own text; one chat, and the second Mac goes on in the folder. The app has one window, so two windows aren't possible |
| 10. Odd folders | By hand: a path of 250 characters; `it's "q" $HOME & #1 é`; no repository; 30,000 files in one folder. The linked worktree with spaces, `é` and Korean is the journey's own | Linux–Linux: every tool works in each; without a repository the Git tools say so |

Pages at their own address (`http://localhost:<port>`), in the journey: an API and a socket on a second port of B, a sign-in that outlives a reload and a restart of the app, both of B's ports held by other servers on this Mac which are never asked. By hand: a right withdrawn while the page is open (it says that this Mac isn't allowed to); what the pages stored deleted when B becomes another's and made new when it is this person's again; the same when B leaves the org and is enrolled again with a new key.

**What stays behind.** [`e2e/remote-folder.spec.ts`](../../../e2e/remote-folder.spec.ts) runs with `e2e:remote`, once a route, 2.2 and 2.1 min on a hosted Mac. [`e2e/remote-folder-more.spec.ts`](../../../e2e/remote-folder-more.spec.ts) is run by hand: the right taken away, the storage, the times. The rest was played once. `MAWS_FAR` gives the journey a host on another computer, `MAWS_E2E_REAL_ENGINE` the real engine.

## Times

Each act in the folder and in a session in it, in turns, on the same machine, route and run. Milliseconds, median / 95th percentile. Quiet 40 times each, beside a transfer that never stops 25 times.

**Linux–Linux.** Folder, then session.

| | List | Read 10 KB | Save | Diff | Log |
|---|---|---|---|---|---|
| relay, quiet | 240 / 252, 230 / 259 | 255 / 295, 254 / 293 | 257 / 273, 254 / 270 | 252 / 287, 264 / 313 | 241 / 262, 247 / 261 |
| relay, beside a transfer | 312 / 374, 315 / 382 | 299 / 356, 285 / 422 | 308 / 358, 296 / 342 | 316 / 414, 334 / 419 | 321 / 395, 337 / 411 |
| direct, quiet | 78 / 106, 67 / 90 | 66 / 91, 55 / 92 | 125 / 130, 103 / 131 | 65 / 97, 69 / 107 | 77 / 129, 77 / 106 |
| direct, beside a transfer | 132 / 167, 131 / 170 | 120 / 149, 110 / 138 | 116 / 165, 106 / 155 | 127 / 177, 125 / 184 | 123 / 203, 132 / 172 |

**Mac–Mac.** Folder, then session.

| | List | Read 10 KB | Save | Diff | Log |
|---|---|---|---|---|---|
| relay, quiet | 314 / 359, 301 / 327 | 243 / 256, 233 / 244 | 243 / 257, 239 / 247 | 269 / 303, 286 / 353 | 303 / 349, 325 / 369 |
| relay, beside a transfer | 350 / 376, 337 / 407 | 258 / 288, 253 / 277 | 268 / 324, 258 / 283 | 308 / 372, 340 / 386 | 351 / 411, 377 / 445 |
| direct, quiet | 144 / 193, 132 / 171 | 58 / 68, 56 / 62 | 67 / 74, 61 / 69 | 104 / 119, 123 / 158 | 150 / 185, 172 / 219 |
| direct, beside a transfer | 227 / 282, 211 / 319 | 95 / 116, 78 / 131 | 104 / 134, 95 / 138 | 164 / 221, 186 / 265 | 236 / 331, 257 / 335 |

In neither table is a median in the folder more than 22 ms over the session’s (a save, direct and quiet, on Linux), which nobody notices; the diff and the log are mostly the faster ones in a folder.

## Checked

- `static`, `unit` and `e2e:remote` on a hosted Mac: green at 8273e925f7, [run 52680881765](https://github.com/SSFSKIM/MAWS/actions/runs/52680881765), 25 scenes, and at 57a94ab045 before it. The merge with master after it was checked on the pool, as the pull request says.
- The packaged app, the real engine on a Mac and the Mac's times: [run 52670823498](https://github.com/SSFSKIM/MAWS/actions/runs/52670823498), a throwaway branch of the same code. Its two red cases are the hand-run right and storage ones, whose own faults (a button looked for in the wrong half of the window, a machine enrolled again as a new one) were mended after; both pass on Linux since.
- The Mac app with a Linux host: [run 52680704613](https://github.com/SSFSKIM/MAWS/actions/runs/52680704613), both routes with the recorded engine and by relay with the real one.
- One review of the branch at medium: seven findings, all in the tests or how repeatable they were, all mended; none in the product.
- Pictures, light and dark: everything open, away, another folder in its place, the chat, and the page's tab without the chip, in the gate's `e2e-remote` artifact under `rw9-f7/`. The page itself is a view of its own that a picture of the window leaves blank; what it shows is read from it.

## Left

- **A folder put back after another one stood in its place** still reads "Another folder is in its place now" until the person presses "Open this one"; that opens the first one again. Asked by itself it would have to tell the two apart at every look. Rare.
- **A right given back while the chat stays in front** keeps reading "Only B's owners…" until the person goes to another chat and comes back. Rare, and asking every few seconds for a right nobody said is coming would be noise.
- **An older MAWS on Linux with Git before 2.36** (Ubuntu 22.04) shows no Source control and no Review for sessions either: "refused no-target". F4 mended it in the host (`git/oldest.ts`), so it ends as that machine updates.
- **A PDF export from a Linux host saves nothing.** Older than RW9; in the tech-debt tracker with how it was seen.

## Not checked

- **A signed app from a disk image, and an installed MAWS on either side.** The packaged build was unsigned, with its refusal of a test org taken out.
- **A sleep of a real machine.** Played as a link that is silent for 40 s and then goes on.
- **F4's and F6's own scenes with a Mac's app against a Linux host.** They passed with both on Linux; between a Mac and Linux the journey stands for them.
- **A turn by a real model.** The real engine is started until it says it is ready, with nobody signed in, as asked.
- **Two real Macs, or two people's.** Two apps on one Linux machine stood in for them.
- **The two hand-run cases on a Mac** since their own faults were mended; they pass on Linux, and nothing in them is of one system.
