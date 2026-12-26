# A session handed to another machine: the hub, the endpoints, the app (2026-12-27)

> **Parent:** the doperpowers repository, `docs/doperpowers/specs/2026-12-26-session-move-design.md` ("Moving a working session to another machine"), milestone M1 and contract X1; its D1 and D7 say why the move is an event of the machine that gives the session away. **Amends** `2026-11-05-p5-o18-message-reach.md` D5 and D7, where "the binding never moves" was a rule without an exception.
>
> **Base:** master `6d1e54c443`. **Two pull requests:** the authority change (hub and endpoint, one capability), then the app's two readings (§The app).

## Purpose

`sminos move` takes a working Claude Code session from one of a person's machines to another under the same session id. The hub binds a session id to the first machine that shows it, so that no machine can speak for another's session: it cannot make a private one listed by forging a newer snapshot. Until now nothing moved that binding, so every `joined` and `state` the session's new machine published was withheld, and the rest of the org went on seeing it where it no longer was. Now the machine a session is bound to can give it away, and no other machine can.

## The contract (X1; sminos is built against it)

**The event**, written by the machine that gives the session away, under the session's own writer or the audience stream its `state` events go to:

    {ts, writer: '<A>/<S>[~<digest>]', seq, kind: 'moved', session: '<S>', thread, home: 1.., to: {machine: '<name>', ref: '<machine ref>'}, op}

- MAWS reads `session` (the writer's own), `to.ref` and `home`, and needs `to.machine` to be there (`movedOf`, `apps/org-protocol/src/audience.ts`). `home` counts the machines the session lived on: the first is 0, each move adds one. The rest is sminos's, signed and carried.
- `audience` and `policyRev` are the endpoint's to add at signing, as on every event; `moved` gains `policyRev` as `joined` and `state` do.

**The hub** takes it when, at the event's place in its upload batch, the session is bound to the uploading machine, `to.ref` is another active machine of the org (enrolled, or standing by a live, uncontested certificate), and `home` is above every home recorded for the session. Taken, the session is bound to `to.ref`, its policy row untouched. Any other is withheld as a foreign snapshot is: `refused not-reachable`, a tombstone, the writer going on. The giver learns that it was taken from the hub's `have`: the position is in the vector and not among the `withheld`.

**The endpoint** follows it in its policy cache, live and when it reads the log back; the giver's own endpoint forgets the session as a local one when it signs the event.

**Capability `moved`:**

- RL1 welcome, `moved`: the hub binds by the event. A hub without it would store one and bind nothing, so a sminos must not send one there.
- RL10 hello from sminos, `moved`: its `snapshots` pages carry every `moved` of the project asked for, its own machine's included (as it wrote them, those the hub withheld left out), beside the newest snapshots.
- RL10 welcome, `moved`, in answer to that alone: this endpoint takes the event. Each `org` frame then carries `hub_takes_moved: boolean`: whether the hub connected now said `moved`; false with none connected.
- The other machine's endpoint is asked by its own sminos, which answers the mover over their control road. The hub tells nobody of another machine's `moved`.

A machine with an old endpoint goes on taking the session as its old machine's and heals after it updates (below). An old reader passes the kind over.

## Decisions

1. **The registry moves the binding before the project stores the event, and keeps the move with its position.** One synchronous step in the Registry orders a move against every other project's batch, which a second call after storing could not. The cost is a project reset in between: the machine sends the batch again, when the session is no longer its own. So `session_moves` keeps project, writer, seq and body hash of each move taken: the same event there is taken again and does nothing, and so is a snapshot its writer holds before it. Rejected: confirming the move after the store, which needs an owed-work queue and leaves a gap in which the new machine is refused.
2. **`home` only rises, at the hub.** The moves an honest hub's logs hold then read as one chain, which is what lets an endpoint order them without clocks. A withheld move records nothing, so its `home` is free for the next one.
3. **An endpoint settles from everything it was told, not from the order it was told in.** Writers arrive in no order among themselves (a backlog pages by writer, an event may be held for its signer, a rebuild pages as sminos stored it), so an old machine's last snapshot, the move and the new machine's first can come in any order, live too. The entry keeps each machine's newest snapshot and every move, and follows the moves from the machine it was first bound to. A snapshot from a machine the moves do not reach is kept and gives nothing. Rejected: taking a new machine's snapshot on the `home` it states, which is that machine's own word.
4. **A move states no policy.** Its machine's snapshots do. Only the giver's own endpoint reads the audience off it, since its cache holds none of its own sessions' snapshots.
5. **Projects are read back once more.** A cache filled by a build, or from a sminos, without moves holds a session that moved meanwhile at its old machine, or unbound. The cache keeps which projects were read with their moves, and reads the others again after the first hello that lists `moved`, holding nothing up. The file stays the shape an older build reads.
6. **No Registry probe for the capability.** The Relay says `moved` whatever the Registry runs: a Project whose Registry is older refuses the event `state-unavailable`, and the machine sends it again. An old Project beside a new Relay, for the moment of a deploy, would store a `moved` and bind nothing; the giver, still bound, writes it again.

**Known limit.** A `moved` of a private session goes to its audience. A member given the session only afterwards, on its new machine, holds no proof of the move, and that member's endpoint keeps what it knew. `sminos move` refuses private and shared sessions, so nobody meets it (`docs/tech-debt-tracker.md`).

## The app (the second pull request)

- **Peers.** A spawner or child is looked for on the machine its origin names, else on its row's own. After a move that machine no longer shows it. An id shown on exactly one machine is found there; one shown on several stays unplaced, as today.
- **The hosted inbox.** The messages a session sent its human are one stream of the machine that wrote them, sent while that machine's endpoint holds the session's record. After a move they stay, under the owners they had.

## Acceptance

- `apps/desk-hub/test/session-move.test.ts`: the binding there, on and back, across projects; the place in a batch; every `moved` that hands nothing over; the batch sent again after a store, after a reset before the store, whole and in parts; a Registry on older code.
- `test/endpoint/rl10/session-move.test.ts`: the cache's answer in every order of the log, live and read back; a forged move; a restart; an older build's file; a machine's own moves.
- `test/endpoint/session-move.local.test.ts`: three enrolled endpoints on the hub in Miniflare, a private session moved, answered for, moved back and on, every cache lost and read back to the same.
