# What a view of another machine's session may claim

Contract X4: `rl2.ready-mark`, `rl2.stated`, and for a session's first screen `rl2.light-opening` and `rl2.first-answer`. For whoever draws a session of another machine, keeps it, or offers a control on it. Why it is so: [the opening](../doperpowers/specs/2026-12-24-rw5-current-view-design.md), [what a machine states](../doperpowers/specs/2026-12-27-rw6-operations-design.md), [the first answer](../doperpowers/specs/2026-12-30-rw10-g13-first-answer-design.md). Exact form: [`RemoteViewSchema`](../../src/shared/ipc/schema/remote.ts), [`messages.ts`](../../apps/org-protocol/src/messages.ts), [`stated.ts`](../../src/shared/sessions/stated.ts).

What is on the screen came from somewhere else, some time ago. So a view says how far the machine vouches for it, and only the machine can give that word. Nothing here follows from a working link, a fast answer or a guess on this side.

## How far it is vouched for

| State | What it means |
|---|---|
| `unknown` | nothing of it was ever delivered here |
| `last-known` | what was delivered; nothing vouches for it now |
| `catching-up` | its subscription was answered, and not everything owed has come |
| `current` | the machine's `ready` came for this stream |
| `unverified` | the machine doesn't list `rl2.ready-mark` |

`reason` says what is missing under the first two: the line (`route`), the machine's own service (`service`), no such session running (`not-running`), no right to see it (`access`), a right taken away (`removed`), or an end nobody explained (`ended`).

```jsonc
{ "t": "subbed", "sub": "s4", "mode": "replay", "epoch": "<launch>", "seq": 812 }   // catching-up
{ "t": "ev", "sub": "s4", "epoch": "<launch>", "seq": 813, "body": { … } }
{ "t": "ready", "sub": "s4", "epoch": "<launch>", "seq": 813, "unknown": ["pendingItems"] }   // current, except what waits for an answer
{ "t": "paused", "sub": "s4", "reason": "service" }   // last-known, at once
```

- **The machine** sends `ready` in the order of the stream, after everything it owes up to that point, requests that wait included. What it couldn't read it names in `unknown`. It takes the mark back (`paused`) as soon as it can't stand behind it.
- **The app** never says `current` for any other reason, and leaves it the moment the channel, the service or the subscription ends, also while the link still reports `up`.
- **What `unknown` names isn't "none".** Without `pendingItems` nobody knows whether a request waits, and the view says so.
- **Controls follow the view.** One whose service or stream stopped offers nothing. Once the machine can vouch, a waiting request is answered only from a current view: it may have been answered elsewhere since. One shown from a kept copy offers nothing until the machine has answered; only a message can be written while the machine is away. One place decides and words this: [`view-words.ts`](../../src/shared/machine/view-words.ts), used by [main](../../src/main/lane-b/remote-outcomes.ts) and the windows.
- **An older machine** sends no mark. Its view is `unverified`: drawn and usable as before, and never called current.

## Going on without a gap

A stream is named by what runs it. For a session MAWS runs that is the launch (`epoch`), with the event's place in it; for a terminal's, the machine's own subscription. A view that comes back names the last place it has:

- `replay`: everything since then follows;
- `snapshot`: the stream starts over from a whole state, and the old place no longer counts;
- `missing`: what was asked for is gone. The view says there is a gap ([`remote.gap`](../../src/shared/ipc/schema/remote.ts)) and reads it again. It never joins the two ends.

Compare places for equality only; don't count with them. After a relaunch or a `/clear` there is a new stream, even where the conversation reads on. Only the machine can say that two streams are one conversation.

**The first screen.** With `rl2.light-opening` the machine sends the state packed, with long contents cut and each cut marked. With `rl2.first-answer` it sends only the newest part and what is needed of the older, and the rest is asked for as the person scrolls (`session.earlier`). A place in that older part holds for one launch and one engine build. So:

- an opening may be **part** of a conversation, and its totals come from the machine, never from counting rows here;
- a cut is drawn as a cut, and an empty list of cuts from an older machine isn't a promise that nothing was cut;
- without either ability the history is read as events (`session.events`), which also serves an opening that failed and rows that were missed.

## What the machine states about a session

The app needs three answers it cannot work out itself: whose session this is, which conversation it is, and whether it moved on. With `rl2.stated` the machine says them on the session's `checkout` feed, and again when one changes. Main alone reads them ([`src/main/sessions/stated.ts`](../../src/main/sessions/stated.ts)).

```jsonc
// session.stated
{ "appSessionId": "…", "standing": { "yours": true, "mark": "…" }, "conversation": { "name": "…", "mark": "…" }, "waits": true }
```

| Says | May be relied on for | Is not |
|---|---|---|
| `standing.yours` | this person alone owns the session and the machine, and it is shared with nobody | `standing: null`, which is "can't tell now", not "no" |
| `standing.mark` | moves whenever owners, sharing, access or the enrollment changed, even if it was changed back | an order: a mark is the same or it isn't |
| `conversation.name` | the branch of the conversation. New after a rewind, a move and a `/clear` | the launch, or the app session's id |
| `conversation.mark` | the last row. Null while anything runs or waits | something to compare with another session's |
| `waits` | a message may wait on another Mac for this session | a promise that it will be taken |

What is stated may run ahead of what the person was shown. So a place counts for an act only where the view was given the row it names (`at`, `atLast`), and the machine compares it again when it acts ([one operation](one-operation.md)). A machine without `rl2.stated` is asked nothing in its place: what needs these answers isn't offered.

## Keeping it on disk

A copy may outlive the view only while the machine's last word is `yours` under the same mark, for the same person, Mac and machine, and only in the fields [`saved.ts`](../../src/shared/sessions/saved.ts) lists ([the rules](../../src/main/keep/index.ts)). A machine that is away changes nothing in this; one that can't tell lets nothing new be kept. A kept copy is something to read. It is `last-known`, it says from when it is, and it grants no act: not an answer to the request it shows, not a Stop of the turn it shows.

## Requests

A request is known by the event that raised it, not by its wording or its place on the screen: for a session MAWS runs that event's id, for a terminal's the launch and that one appearance of it. The same question asked twice is two requests. An answer names the one that was on the screen.

"Nothing waits for you" is a claim about every session, those without a tab included. So a machine has **reported** on its `attention` feed only when it has checked all it should:

- with `rl2.terminal-coverage`, the list comes first and `ready` only once terminal sessions are covered too. `paused` takes it back;
- an older machine's list counts as its report, and one with a terminal session of yours that can't tell its requests is named as too old to say ([`unreported.ts`](../../src/renderer/src/sidebar/unreported.ts));
- a machine that is away has not reported. "Nothing waits" is said only when all have.

## What isn't here any more

A session that vanishes from a listing was not deleted by that. A restart or a service that is down looks the same. Don't say it was deleted, and don't close its tab or drop what is kept of it on that alone.

Held by: [`owner.test.ts`](../../src/main/machines/remote/owner.test.ts), [`stream-catchup.test.ts`](../../src/shared/host/stream-catchup.test.ts), [`stated.test.ts`](../../src/main/sessions/stated.test.ts), [`attention-feed.test.ts`](../../test/endpoint/attention-feed.test.ts). Whose session it is: [whose-session](whose-session.md). The row in the sidebar: [session-summaries](session-summaries.md).
