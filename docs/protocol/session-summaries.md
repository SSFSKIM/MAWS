# What a session's row knows

Contract of RW10's G3: `rl2.summaries`, RL2 1.40, IPC 130. For whoever draws, counts or announces the sessions of another machine without opening them. Why it is so: [RW10's design](../doperpowers/specs/2026-12-30-rw10-supervision-depth-peers-design.md), "G3". The code: [the summary](../../src/shared/sessions/summary.ts), [the machine's feed](../../src/endpoint/summary-feed.ts), [what main holds](../../src/main/lane-b/remote-summaries.ts), [what a list reads](../../src/renderer/src/sessions/told.ts).

The roster says that a session exists, its title and one word for its state, and everyone in the project reads it. What it last said, what it waits for and whether you have read it isn't everyone's, and changes too often for a signed listing. So each machine tells each person, over their own link, a **summary** of every session they may view.

## A summary

Each part is told alone when it changes. **Null is "not known" and is never drawn as none, zero or idle.** A part that doesn't read (a newer machine's) is null too, and the rest of the row stands.

| Part | Says | Goes |
|---|---|---|
| `turn` | where its turn is, when that began and when the last ended. `foreign`: a terminal has it and tells MAWS nothing of its turns; its listing's word is its state then | at once |
| `agents` | how many of its own agents run (null: a terminal's bridge gives no number), and what goes on in the background | at once |
| `person` | what stands between it and the person (`PersonFacts`), without `words`; what the reader read on the Messages page is out of it already | at once |
| `held` | how the process that has it stands, as the engine's own files say: a dialog open in a terminal is known by this alone | at once |
| `reading` | the reader's own unread mark, and when they last looked | at once |
| `branch`, `holder` | the working folder's branch; who runs it | at once |
| `says` | what it is doing and the last thing it said, 160 characters each | now and then |
| `context`, `updatedAt` | the share of its context in use; when its record was last written | now and then |

It is made on the machine from the record and the digest its own rows are drawn from, so a list reads both by one set of rules ([a test](../../src/renderer/src/sessions/told.test.ts) holds each case to its local twin).

## The feed

Ask only a machine that lists `rl2.summaries`.

```jsonc
{ "t": "sub", "sub": "s1", "feed": "summaries" }
// "subbed" is always a snapshot
{ "at": "<the machine's clock>", "sessions": [ { "session": "<address>", "lane": "A", /* every part */ } ] }
// then, in each "ev", the parts that changed and the sessions gone from your view, with no more said of why
{ "at": "…", "sessions": [ { "session": "<address>", "turn": { "phase": "idle", "startedAt": "…", "endedAt": "…" } } ], "gone": ["<address>"] }
```

- **Whose.** Each row is judged by [whose-session](whose-session.md) at `view`, at the session its record names and at every one its words are of (the record's `describes` and the digest's `from`: a record moves on to the next engine session before what is said of it does), as it is made and, by what it was made of, again as it goes. A frame that no longer stands is dropped whole and made again. Somebody who may only list a session is told nothing of it, nor that there is something. An archived session isn't told.
- **It keeps nothing alive.** It is made from `session.changed`, `session.digest` and `session.removed`, which the machine's services tell anyway, and one read of the index (`session.summaries`) where they don't. No engine and no engine host is asked or started. At rest: no timer, no read, no frame.
- **Pace.** What asks something of a person goes at once and then no closer than 250 ms. What moves with each step of a turn goes for all sessions together, once in 5 s.
- **Bound.** The 500 sessions that last did something.

### What it costs

Measured in [the feed's suite](../../test/endpoint/summary-feed.test.ts), 50 sessions a person views and two of a terminal's:

| | |
|---|---|
| Opening | 40 KB, 772 bytes a session |
| At rest | nothing: 0 frames, 0 reads, no timer |
| All 50 streaming | one frame in 5 s, 11 KB: 2.2 KB a second |

## On the person's Mac

- Main asks once per link, holds the summaries and says them to the windows as `remote.summaries`. When the link goes they stand as of when the machine was last heard (`current: false`, `at`). What a list then draws of a turn is the newer of that and the org's listing, still and muted once the machine shows as offline, with the age of what it last did. A device that is refused, a machine taken off the roster and a session closed to the person take them away.
- **A turn that ends** is announced as one here is (`src/main/attention/notifier.ts`), and only of a session whose owner the person is. The summaries an opening brings announce nothing.
- **A reply** to a session no tab holds: an act on another machine's session is made on what that session is now, so main follows that one session, as a tab would, from when the field has the keyboard until the message has gone, and ten seconds more (`remote.replying`): two at most over all windows, those ten seconds included. A terminal's is followed by the window's own watch, two at most of either kind in one window. A reply whose session isn't heard of within 5 s of the press is refused, its words kept: it never goes by itself once the machine is back. No row is followed for being on screen, and following starts no engine: only the Send does.
- A machine that doesn't list `rl2.summaries` tells what its listing does: its state's word, and when that last changed. Its agents, its last words and whether it was read are not known.
