# One connection to a machine, and how it is shared

Contracts X3 (the connection, whether a resource is ready, what the machine can do) and X6 (what goes when). For whoever reads from or acts on another machine, in this app or in a new client. Why it is so: [the runtime design](../doperpowers/specs/2026-12-24-rw4-remote-runtime-design.md), [pacing, as built](../doperpowers/specs/2026-12-27-rw7-report.md). The messages: [`messages.ts`](../../apps/org-protocol/src/messages.ts). The device's side: [`src/main/machines/remote/`](../../src/main/machines/remote/), where [`link.ts`](../../src/main/machines/remote/link.ts) and [`owner.ts`](../../src/main/machines/remote/owner.ts) open with the full rules. The machine's side: [`src/endpoint/`](../../src/endpoint/).

What a view over this connection may be told is [a session's view](session-view.md). What an act may rely on is [one operation](one-operation.md).

## One connection

A device holds one encrypted channel to each machine, and everything shares it: views, calls, acts, terminals, forwarded ports. In this app only `src/main/machines/remote/` may open one ([a test](../../src/main/machines/remote/boundary.test.ts) holds that). A tool that opened its own would have to work out again who the person is, what was taken away from them and when the machine is back, and would compete with the first for the same slow line.

- **Who is at each end is proven in the handshake**, by both, against the organization's signed records. A change of the organization, of a key or of an enrollment ends the channel and proves everything again. What was begun under the old proof is discarded.
- **Only the machine's sealed word is final.** `close { reason: 'removed' }` came through the encrypted channel, so it stands. A refused handshake or an unreachable hub proves nothing about the machine: it gives the person words to read, and the link goes on trying.
- **Silence is said as silence.** A machine that doesn't answer isn't "asleep" or "off"; nobody knows. The one place for those words is [`condition.ts`](../../src/shared/machine/condition.ts).
- **A short drop is not an outage.** The link still reports `up` for 2 s after it lost its channel. Views and acts don't wait for that: for them the channel ended when it ended.
- **The route may change under you** (the relay, then direct). By choice it changes only when nothing under way would be lost.

Ask again through the owner's `retry`, not with a timer of your own: it runs when a channel is there, and polls nothing while none is. A retry is for reads and subscriptions. It never repeats an act.

## What the machine can do

Each side lists its abilities by name in the handshake ([the machine's](../../src/endpoint/capabilities.ts), [the device's](../../src/main/machines/remote/capabilities.ts)).

- **Ask for the ability, never for a version.** The minor of RL2 moves with each addition and decides nothing.
- **Ask at each send.** A new message, field or value goes only to a side that listed its ability. An older side ignores a *kind* of message it doesn't know, may pass over a field it doesn't know without a word, and closes the channel (`malformed`) for a value it doesn't know in a kind it does. After a reconnect the machine may be an older build than the one you opened the screen on.
- **Not listed means "not now".** Say so, or do what was done before the ability existed where that is safe. Never do the act in a weaker form: a Stop that can't name its turn isn't sent as one that stops anything.
- **Names are only added.** `FIRST_CAPABILITIES` is closed, because older readers take no more than 64 there. A new name goes at the end of `LATER_CAPABILITIES`, with the next minor.

The engine host behind the machine's endpoint can be replaced while the channel stands, and with it what sessions can do. To a device that lists `rl2.live-offers` the machine then says the names that depend on it again:

```jsonc
// the machine's first message on each channel, and again at each change
{ "t": "caps", "member": "…", "device": "…", "clientClass": "native-mac", "machine": { "grades": ["spawn", "shell"] }, "stateVersion": 41,
  "offers": ["rl2.places", "rl2.first-answer"] }   // of ENGINE_OFFERS alone; the other names stand as the handshake gave them
```

Without `rl2.live-offers` all names stand for as long as the channel does.

## A resource is ready when its own word says so

A working channel says nothing about a session, a folder or a list. Each subscription has its own answer (`subbed`), its own `ready`, its own `paused { reason }` and its own end. Show a resource's own state and reason, never "connected". [A session's view](session-view.md) has the states.

- A subscription keeps its name across channels and goes on from the last event it was given. Repeats are dropped. A snapshot counts only once all of it has come.
- A device may hold 64 subscriptions on a channel. `attention`, `summaries` and the machine's own feed each keep a place.
- On a new channel what is on screen and what may wait for the person comes back first, the rest after it or after 1 s.

## When access is taken away

The machine holds a stream back from the moment a right changes until it has checked again. Then the stream goes on, ends `removed`, or ends `unavailable` if the right can't be checked at all.

The device forgets what it showed of that session, in hidden tabs too, and hands out no answer that was still on its way. Whoever keeps anything of a session must ask the owner (`barred`, `closedSince`) before giving it out. A cache of your own that doesn't is a leak.

## What goes when

`rl2.paced`, listed by both sides; otherwise messages go whole, in the order they were sent. One large answer used to hold every key behind it. Now ([`send-scheduler.ts`](../../apps/org-protocol/src/send-scheduler.ts)):

- **4 KiB or less goes at once**: a key, an act, a Stop, a receipt. Except a stream's bytes, and a message whose flow is already waiting.
- **Everything else waits in a flow** and goes in parts of 8 to 128 KiB. Flows of one class take turns. `live` goes before `bulk`, and `bulk` gets a part after every four of `live`, so neither stops.
- **What is on the way stays small.** The reader says how many bytes it took and when, and the sender adds no more than about 15 ms to what the line takes anyway.

**What you may rely on**

- Inside one flow, messages arrive in the order they were sent. **Between two flows there is no order.** What must keep its order shares a flow: the acts of one session do, and so does the question after an act.
- Nothing is left out in silence. A channel that can't send a part ends, and each view goes on from where it was. What still waited was never sent, and its sender is told.
- Memory has a bound: 256 KiB of each stream or subscription waits here, a message is 4 MiB at most, and a machine holding more than 32 MiB that its device hasn't taken ends the channel (`overflow`).
- A view or stream that is let go takes its waiting bytes with it. A call doesn't: an answer already asked for still comes.

**What you have to say**: a flow, and a class.

| What | Flow | Class |
|---|---|---|
| An act of a session, and the question after it | `act:<session>` | live |
| One part of a file or an attachment | `act:<operation>` | bulk |
| A terminal, a document | `stream:<id>` | live |
| A forwarded port, a page's answer, a screencast | `stream:<id>` | bulk |
| A call's answer | `call:<id>` | what the call's `as` says; else bulk when over 64 KiB |
| A subscription | `sub:<id>` | live; with `as: 'bulk'`, bulk until its first `ready`, and any later snapshot |

Say `live` only for what the person is looking at or waiting for. History older than the newest window is bulk even on screen.

**Time limits count silence, not size.** A stream's 30 s run only while the device takes nothing at all. A call's time starts again with each part of its answer. An act's time for its receipt runs from when it left.

## Limits

- An act's own time limit is judged when it is handed to the channel, not when its last byte leaves. On a very slow line a 2 MiB part can arrive after the 60 s in which the machine takes it, and is refused.
- The machine uploads its logs over the same socket to the hub without pacing.

## Adding to it

A new ability: a name at the end of `LATER_CAPABILITIES`, the next RL2 minor, the check at each send, and a test with a machine that doesn't list it. A name that needs the engine host's part goes in `ENGINE_OFFERS` too. A new transfer names its flow and class; don't open a second connection for it, which would share the slowest line with the first and need the same turns.

Held by: [`link.test.ts`](../../src/main/machines/remote/link.test.ts), [`owner.test.ts`](../../src/main/machines/remote/owner.test.ts), [`subs.test.ts`](../../src/main/machines/remote/subs.test.ts), [`send-scheduler.test.ts`](../../apps/org-protocol/test/send-scheduler.test.ts), [`channel.test.ts`](../../apps/org-protocol/test/channel.test.ts).
