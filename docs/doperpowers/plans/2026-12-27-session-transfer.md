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

**The hub** takes it when, at the event's place in its upload batch, the session is bound to the uploading machine, `to.ref` is another active machine of the org (enrolled, or standing by a live, uncontested certificate), and `home` is above every home recorded for the session. Taken, the session is bound to `to.ref`, its policy row untouched. Any other is withheld as a foreign snapshot is: `refused not-reachable`, a tombstone, the writer going on. One that names a session its audience is kept from, or that none of its audience sends, is withheld the same way, before anything moves.

The giver learns that it was taken from the hub's `have`: the position is in the vector and not among the `withheld`. A `have` answers a project's `hello` alone, after everything sent before it, so the giver sends that `hello` again after the event, and once more where the `have` stops short of it.

**The endpoint** follows it in its policy cache, live and when it reads the log back; the giver's own endpoint takes the session for another machine's once that `have` passes through it, so sminos withdraws the session's `member` row after it. The new machine's snapshots go on from the giver's `policyRev`: the highest revision wins at the hub and in every cache, whichever machine said it.

**Capability `moved`:**

- RL1 welcome, `moved`: the hub binds by the event. A hub without it would store one and bind nothing, so a sminos must not send one there, and an endpoint holds one until its hub takes it.
- RL10 hello from sminos, `moved`: its `snapshots` pages carry every `moved` of the project asked for, its own machine's included (as it wrote them, those the hub withheld left out), beside the newest snapshots.
- RL10 welcome, `moved`, in answer to that alone: this endpoint takes the event. Each `org` frame then carries `hub_takes_moved: boolean`: whether the hub connected now said `moved`; false with none connected.
- The other machine's endpoint is asked by its own sminos, which answers the mover over their control road. The hub tells nobody of another machine's `moved`.

A machine with an old endpoint goes on taking the session as its old machine's and heals after it updates (below). An old reader passes the kind over.

## Decisions

1. **The registry moves the binding before the project stores the event, and keeps the move with its position.** One synchronous step in the Registry orders a move against every other project's batch, which a second call after storing could not. The cost is a project reset in between: the machine sends the batch again, when the session is no longer its own. So `session_moves` keeps project, writer, seq and body hash of each move taken, and the session's snapshots its batch had taken ahead of it: the same event, and each of those snapshots, is taken again and does nothing. And since what the registry takes the project must store, the registry judges the whole event, whom it reaches included. Rejected: confirming the move after the store, which needs an owed-work queue and leaves a gap in which the new machine is refused.
2. **`home` only rises, at the hub.** The moves an honest hub's logs hold then read as one chain, which is what lets an endpoint order them without clocks. A withheld move records nothing, so its `home` is free for the next one.
3. **An endpoint settles from everything it was told, not from the order it was told in.** Writers arrive in no order among themselves (a backlog pages by writer, an event may be held for its signer, a rebuild pages as sminos stored it), so an old machine's last snapshot, the move and the new machine's first can come in any order, live too. The entry keeps each machine's newest snapshot and every move, and follows the moves from the machine it was first bound to. A snapshot from a machine the moves do not reach is kept and gives nothing. Rejected: taking a new machine's snapshot on the `home` it states, which is that machine's own word.
4. **A move states no policy.** Its machine's snapshots do. Only the giver's own endpoint reads the audience off it, since its cache holds none of its own sessions' snapshots. That endpoint keeps the move from its signing and counts it at the `have`: one the hub withheld must not leave the session's own machine taking it for another's.
5. **Projects are read back once more.** A cache filled by a build, or from a sminos, without moves holds a session that moved meanwhile at its old machine, or unbound. The cache keeps which projects were read with their moves, and reads the others again after the first hello that lists `moved`, holding nothing up. The file stays the shape an older build reads.
6. **An older object of the hub is asked nothing it would misread.** One deploy replaces the Relay, the Projects and the Registry at different moments. The Relay says `moved` whatever the others run, and hands a `moved` on only to a Project that answers `takesMoves`; to one that lacks it the connection ends, and the machine sends the event again on its next. A Project asks the Registry for a batch with a `moved` through `policiesMoved`, which an older one lacks: the batch is refused `state-unavailable` and sent again.

7. **An entry takes its policy from its first machine onward, never from one a move names before it.** A cache that met a session first at the machine it moved to, and hears of the move and the giver's snapshots after, keeps the later machine's word though the giver's revision were higher. Following the chain back would let a machine nobody bound the session to state its policy; the contract's rising `policyRev` leaves the case empty. A session a cache knows from a rebuild alone was met nowhere first: every machine on its chain counts, each having been let into the log by the hub's binding.

**Known limit.** A `moved` of a private session goes to its audience. A member given the session only afterwards, on its new machine, holds no proof of the move, and that member's endpoint keeps what it knew. `sminos move` refuses private and shared sessions, so nobody meets it (`docs/tech-debt-tracker.md`).

## The app (the second pull request)

- **Peers.** A spawner or child was looked for on the machine its origin names, else on its row's own. After a move that machine no longer shows it. An id shown on exactly one machine is now found there; one shown on several stays unplaced, as before.
- **The hosted inbox.** The messages a session sent its human are one stream of the machine that wrote them, sent while that machine's endpoint holds the session's record. After a move they stay, to the owners the session left with, less those its new machine has since stated otherwise (`PolicyCache.given`), and they stay answerable: a reply pressed on them is judged by those owners, handed to the giver's `words act` as for a member, and kept beside the message.
- **A question's old card.** The sheet has gone with the session, so an answer pressed on a card still open there is refused at once, `not-theirs` with the detail `@<machine>`, and the page says where the session went. Only a member who owned it there is told the name.

sminos sends nothing more for any of this: the endpoint knows a session it gave away from the `moved` it signed and the hub's `have`. What falls to it: `words act` at the giver takes a line for a session that has left and carries it to its home, and a reply it holds is asked about (`press?`) at the giver's endpoint, the only one that can judge a press made to that machine, before it is carried.

## Acceptance

- `apps/desk-hub/test/session-move.test.ts`: the binding there, on and back, across projects; the place in a batch; every `moved` that hands nothing over; the batch sent again after a store, after a reset before the store, whole and in parts; a Registry on older code.
- `test/endpoint/rl10/session-move.test.ts`: the cache's answer in every order of the log, live and read back; a forged move; a restart; an older build's file; a machine's own moves.
- `src/shared/peers/derive.test.ts`: a moved spawner and a moved child found; an id on two machines giving no edge.
- `test/endpoint/session-move-messages.local.test.ts`: a moved session's messages at both machines on the hosted store, a reply to the earlier one applied, kept and vouched for at the giver.
- `test/endpoint/press-check.test.ts`, `src/renderer/src/sheet/store-host.test.tsx`: the old card's refusal and its words.
- `test/endpoint/session-move.local.test.ts`: three enrolled endpoints on the hub in Miniflare, a private session moved, answered for, moved back and on, every cache lost and read back to the same.
- `test/endpoint/session-move-sminos.local.test.ts`, by hand before a release of either side (`MAWS_SMINOS_TREE=<doperpowers checkout>/sminos pnpm vitest run test/endpoint/session-move-sminos.local.test.ts`, about two minutes; no gate has a sminos, so there it is skipped): the same hub and three endpoints, each with a real sminos daemon taking its steps of the move. A session goes on, back and to a third machine with its messages read once, its owner answered and one machine showing it; the hub away at the commit; a `moved` the hub refuses, then takes.
