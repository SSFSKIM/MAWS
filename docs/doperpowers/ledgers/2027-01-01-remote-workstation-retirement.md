# Older paths the remote workstation still keeps

Checked on 1 January 2027 at `58c22de870`. For whoever removes one of them. It says what each path is for, who can still reach it, and when it can go. Nothing was removed with this record. What the newer paths promise: [the connection](../../protocol/machine-connection.md), [the view](../../protocol/session-view.md), [the operation](../../protocol/one-operation.md), [the folder](../../protocol/folder-binding.md).

## Who can still be older

| Peer | Where it stands |
|---|---|
| The two Macs | both on Staging 22 (`191b1ff1c9`). Its abilities are the same as at this commit |
| The same Macs after a rollback | Staging 21 (`700945310f`) is still supported ([how](../../staging-swap.md)); Staging 20 (`470ad9ad`) lists the same RL2 abilities as 21 |
| The hub | `191b1ff1`. A rollback leaves it in place |
| sminos | 1.166.10 is released with the bridge changes this work needed. A terminal session keeps the mod it started with until it reloads |
| Linux hosts | each runs the build it was installed with. **Not checked here**, and may be older than Staging 21 |
| Detached hosts | an engine host or terminal host from before an update goes on until it is quiet. A live shell can hold an old terminal host for days |

So there are two floors:

- **Floor A, below Staging 21.** Only an older Linux host or a detached old host still needs the path. It can go once every host in the organization runs Staging 21 or later. Nothing to do with the rollback.
- **Floor B, between 21 and 22.** A Mac rolled back to Staging 21 needs the path. It can go once that rollback is withdrawn from `docs/staging-swap.md` **and** every other host runs 22 or later.

What Staging 21 lists, and so what sets the floor:

| Listed by 21 (floor A) | Not listed by 21 (floor B) |
|---|---|
| `ready-mark`, `paced`, `stated`, `ledger-names`, `light-opening`, `turn-bound-stop`, `request-bound-answer`, `waited-sends`, `terminal-records`, `events-budget` | `first-answer`, `pressed-wakes`, `folders` and what follows from it, `save-parts`, `results`, `fates`, `summaries`, `whose-session`, `terminal-requests`, `-tools`, `-media`, `-wakes`, `-coverage`, `run-acts`, `composer-acts`, `pty-input`, `live-offers`, `attempt`, `removal` |

Check a build with `git show <commit>:src/endpoint/capabilities.ts` (some names are constants in `src/shared/`). Check a running host by what its handshake listed, not by the version somebody installed.

## Floor A: every host at Staging 21 or later

| Path | For whom | Stays when it goes |
|---|---|---|
| The `unverified` view: `judge` and `answering` in `src/main/machines/remote/owner.ts`, `#marked` in `subs.ts`, `readyMarkListed` in `src/endpoint/endpoint.ts` | a machine or a device without `rl2.ready-mark`. The phone's cards client is one | `unknown` and `last-known`, which a current machine needs too |
| Sending whole, in order: `SealedChannel` with no `scheduler` (`apps/org-protocol/src/sealed-channel.ts`), the old pump in `src/endpoint/stream-window.ts` | either end without `rl2.paced`. The phone's cards client is one: it has to list it first | the memory bounds and `overflow` |
| No opening at all: `#withoutOpening`, `#retryEmpty`, `#plain` in `src/main/lane-b/remote-session.ts`, `#opening` null in `src/shared/host/stream-catchup.ts` | a machine without `rl2.light-opening`, or whose engine host is older than its endpoint | reading the history as events when an opening fails |
| Reading without a byte budget: `DOWNGRADED` in `src/main/lane-b/remote-history.ts` | a machine without `rl2.events-budget` | the paging itself |
| Operations of a ledger with no name: the unnamed cases in `src/main/machines/remote/acts.ts` (`mayHaveRun(…, named)`) | a machine without `rl2.ledger-names` | the check of a name that changed |
| The endpoint's taking of a Stop that names no turn: `stopsUnboundOrOnATurn` in `src/endpoint/offers.ts` | an app from before bound Stops | the refusal of a Stop whose turn ended |
| A session's read marks and drafts kept only in the window: `src/renderer/src/lane-b/reader-rows.ts`, the fallback on `not-offered` and `olderStore` in `remote-drafts.ts`, `remote-reading.ts` | a machine that keeps no rows per member, or knows no claim of a draft | both versions of a draft in conflict; a draft that could not be saved stays in the window; the refusal to somebody who has no right |

Before the first two go, the app must refuse a host that is too old in words, and a test must hold that. Today it falls back.

## Floor B: also no rollback to Staging 21

| Path | For whom | Stays when it goes |
|---|---|---|
| **Resume, then send**: `resumed`, `cantCheck`, `wakingSend` answering null in `src/main/lane-b/remote.ts`; `WakeRefused` `older` in `src/services/sessions/waking.ts`. The one most worth removing: two operations where the contract has one | a machine without `rl2.pressed-wakes` | `resumed` for what isn't a Send; refusing when the conversation moved |
| The request read again to answer it: `digested` in `remote.ts` | the same | the digest check on the machine, while any caller sends one |
| The light opening without the first answer: the retry on `invalid_input` in `src/renderer/src/lane-b/open-launch.ts`, the whole light form in `stream-catchup.ts` | a machine or engine host without `rl2.first-answer` | the light form for a small session, if it is still the better one |
| History read beside the live stream: `readHistory` in `src/renderer/src/transcript/source/ipc.ts`, `readSince` in `launch-reads.ts`, `events` and `backTo` in `src/renderer/src/tools/agents/client.ts` | the branches for a live session on an older engine host | **most of it**: sessions that are on disk only, ended, parked, held by a terminal, or children; searches; older pages. Don't remove `session.events` or `session.appEvents` |
| Starting in a path instead of an opened folder: `remoteSetup` and `checksLegacyStart` in `src/renderer/src/composer/Composer.tsx`, `spawnOnMachine` in `src/renderer/src/sessions/remote-spawn.ts` | a machine without the folder starts | starts in the home, and for somebody who may only start chats. Settle starts that are still out first |
| A large save refused: `not-offered` without `rl2.save-parts` in `src/main/lane-b/remote-save.ts` | the same | saving a small file in one message |
| Keys dropped because the machine can't say what it has: `letGo` in `onOpened`, `src/main/lane-b/remote-pty.ts` | a machine without `rl2.pty-input` | the same answer from a current machine whose endpoint restarted |
| A list that counts as the report: `RemoteAttention` without `rl2.terminal-coverage`; `tooOld` in `src/renderer/src/sidebar/unreported.ts` | a machine without `rl2.terminal-coverage` or `rl2.terminal-requests` | "not reported" for a machine that is away |
| Abilities fixed for the channel's life: `caps` without `offers` in `src/main/machines/remote/link.ts` | a side without `rl2.live-offers` | |
| A row that knows only its listing's word, and a session judged without `rl2.whose-session` | a machine without `rl2.summaries` or `rl2.whose-session` | the listing, for a machine that is away |
| `rl2.removal` and `rl2.attempt` asked before use in `src/main/org/org-session.ts` | a machine that can't end its rights, or its own unfinished enrollment | the refusal to guess what an older machine did |

## Not decided by what a machine lists

| Path | Why it is still reachable | It can go when |
|---|---|---|
| A Stop, or a dismissal, that an old mod can't bind: `TURN_CONTROL`, `STOPS_ANY`, `relaysDismiss`, `DISMISS_GAP` in `src/main/lane-a/remote.ts` | a terminal session keeps its mod until it reloads | no session with a mod from before the change runs on any host, and every host's sminos is current. The refusal of an unbound Stop stays |
| One word for "refused" and "may have arrived": the cases around `UNCONFIRMED` in `src/services/lane-a/deliveries.ts` | sminos before 1.146.0, or a mod that old | the same. The difference between accepted, entered, answered and unknown stays |
| `legacy` receipts in doperpowers' `sminos/hooks/mods/bridge-holder.tsx` and `bridge-controls.tsx` | operations a bridge held before the update | the same, and their receipts have run out (a day) |
| A message sent without an operation because this Mac's own host knows none: the `unknown_command` and closed-ledger cases before `plainly` in `src/main/intents/ways.ts` | a detached host from before the update, on this same Mac | no such host runs. `plainly` itself stays: a chat that has no engine session yet is sent that way today |
| A second copy of a waiting message's record, for a build that doesn't read `waiting`: `PlainSchema` in `src/main/intents/store.ts` | nobody in support: Staging 20 and 21 both read `waiting` | now. A record that doesn't read must still never become a new act |
| Asking the hub whether it keeps enrollment attempts: `unmarked` in `src/main/org/enroll.ts`, `attemptsOf` in `src/main/ssh-add/run.ts`, `features` in `src/endpoint/attempt.ts`, the older-hub case in `src/endpoint/enroll.ts` | only a hub from before `attempts`. The deployed one has it, and a rollback leaves it | no enrollment begun before the update is still pending, and no other hub in use is older |
| A reply with its quote in front: `isReplyWords`, `ownWords` in `src/shared/messages/reply-words.ts` | old pages that are still open, and signed answers and transcripts already written | old pages are gone for sending. For **reading** what was written, it stays |

## Before removing one

1. List the builds that run: each host's service, its detached engine and terminal hosts, and the mods of running terminal sessions. A window that shows the new version proves none of these.
2. Say in `docs/staging-swap.md` which rollback is no longer supported, in the same change.
3. Let what is out settle, or read it one last time. Operations are answered for a day.
4. Keep the refusal. Where a machine doesn't list an ability, the app says so; it doesn't try.
5. Keep the test with an older peer, and turn it from "falls back" into "refuses, and says why".

Already gone: the 60 s for which what a person pressed could wait and then go by itself, the Retry beside it, and the old paired, baseline and peer test drivers.
