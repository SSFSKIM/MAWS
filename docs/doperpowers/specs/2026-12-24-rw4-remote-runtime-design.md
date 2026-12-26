# One remote runtime

> **Parent:** RW4 of [One workstation across machines](2026-12-20-remote-workstation-design.md), contract X3. **Status:** approved by the owner on 2026-12-26 ("Build all of it") as of `0207a4817d`, with one architectural review folded in before. **Evidence:** ["Connecting" in the open study](../ledgers/2026-12-24-rw4-open-study.md#connecting) and [RW3's baseline](../ledgers/2026-12-26-rw3-small-baseline.md).

## Purpose

A machine you already paired should be usable as soon as any route to it works, and every tab on it should say truthfully whether what it shows is current. Most of the connection layer already does its part: one link per machine, fenced callbacks, a route race on wake. What is missing is that race everywhere else, a retry pace that follows the route and not a clock, and one owner for what happens above the link.

## Design

### Every connection races its routes

Launch and any loss start the cached, verified addresses and the relay together, as a wake does; the first authenticated channel wins, and the hub's fresh address record joins when it arrives. The serial path stays only as the fallback behind them. Fences, attempt limits and trust checks do not change. This goes first: recovering from a 2 s drop is the longest wait in the baseline, 1.3–1.9 s.

**The wake's race is not enough as it stands.** It listens for a route every 100 ms, but once a route has answered and the attempt failed, it waits 0.1, 0.25, 0.5, 1 and then 2 s. Where connections are accepted and dropped, as when a service restarts or in the baseline's own cut, a drop of 2 s could still cost 1.85 s more. So the pace depends on how far an attempt got: one that never reached the machine or the hub cost them nothing and is tried again at a short, steady interval; only one that was answered and refused backs off.

**Neither route waits for the other.** The listener allows three handshakes in a burst, and the direct lane starts only while two are left. So a launch, a quick wake and a loss can leave the direct lane idle while a hub that never answers holds the relay lane for 10 s. A lane that can do no more must let the fallback start at once.

### The winner stays

Today a relay that wins is replaced the moment the direct route answers. That ends byte streams, forwarded connections and calls bound to the channel. With a race at every connection, that would happen just as work starts.

**[binding]** A working channel is replaced by choice only when nothing on it would be lost: views resume from their cursors, so they may move; a file transfer, terminal bytes, a forwarded connection or an act without its receipt may not. A quiet terminal, with no bytes either way and no input untaken, may move: after any loss it opens again from its own offsets, so nothing printed or typed is lost. Until then the relay stays, which costs speed and nothing else.

*Weighed:* opening the direct channel beside the relay and letting old work drain. It gets bulk onto the fast route sooner, but two live channels need a rule for every kind of traffic about which one owns it. RW7 may add that with resumable transfers.

### One owner above the link

**[binding: contract X3]** For each machine, main holds one record that every consumer reads: the enrollment, the connection's generation, what the peer can do, and the reason when it is not usable. For each open view it holds one state: unknown, last known, catching up or current, with its reason.

- A view is *current* only when its own stream, in the present generation, has delivered everything up to a point the host names, waiting requests included. The answer that opens a subscription is not that point: both kinds of session send it before the replay. A working link never makes a view current. A host too old to say so leaves the view unverified.
- A host that ends a subscription moves that view to *last known* straight away. If it ended because access was removed, nothing is kept: the content goes, with its pending reads and retries, in background tabs too and while the link stays up.
- This owner retries reads and subscriptions, at once when a link comes up, the visible view and waiting requests first. A slow background tab holds up nobody. It never retries an act: those keep the one owner they have, with their identity and order, and go before the views as now.

*Weighed:* fixing the pause, the timers and the history wait one by one. Each is small, and the pause already has its own fix. But all three come from each consumer keeping its own idea of the connection, and the next consumer would add a fourth.

### Reasons a person can act on

At least these read differently: this Mac is offline; the hub refused this Mac (sign in); the machine does not answer; the machine answers but its service is down; its version is incompatible (update); this Mac's access was removed; and one session cannot be opened.

A definite reason needs evidence from the side that knows. What arrives before the machine has authenticated itself can be forged or a plain close, and a refusal by the hub says nothing about the direct route. In those cases say what was tried. A route's failure is not shown while the other route works. Never say a machine is asleep.

### What this leaves to others

Priority between bulk and urgent traffic is RW7's. This gives it one place to plug in: everything that sends on a machine's channel goes through the owner. What a view contains is RW5's; what happens to an unsettled act is RW6's.

## Acceptance

1. After a drop of 2 s, a person can act again within 1 s of the route's return, at the 95th percentile, for both kinds of session, whether the lost route refused connections or accepted and dropped them. After a wake, within 2 s. The present build is measured beside it, by the frame in the page.
2. Launch, wake and an unplanned loss, with the direct route working, unreachable, and accepting but silent, and the same for the hub: a usable route is never delayed by the other, with the listener's allowance spent too.
3. The direct route answering late, with a file transfer, terminal output, a forwarded connection and an unanswered act under way: none is cut, and the link moves once they end.
4. A subscription ended by the host while the link is up shows as last known at once, for both kinds of session, and its actions stop claiming to work. Ended because access was removed, its content is gone, and an answer still on its way does not bring it back.
5. With the replay and the waiting requests held back after the opening answer, no view reads current; with nothing to replay, it still becomes current.
6. After a link returns, the visible view asks first and no view waits on an old timer. A send whose reply was lost is not sent twice.
7. Two hosts, one hanging at each step in turn: the other and the window are unaffected.
8. A removed device, a refused sign-in, an old peer and a stopped service each show their own reason where it was proven, and an unexplained close shows none.
9. Delayed callbacks from a replaced connection change nothing, in a background tab too.

*Before 1 can be measured:* the harness counts a relay dial that lost the race as a switch of routes and fails the run (`afterCut`, `test/support/rw/route.ts`). It must count the channel that was adopted.

## Delivery

1. **The reconnect:** the race on every connection, its retry pace, and the winner that stays, together. The race alone would cut work that has just started. Useful without the rest.
2. **The owner above the link:** view states, retries and reasons, for both kinds of session.

Each lands on its own, after `doperpowers:review-code` at `high` and the hosted gates its change needs. The first also needs a before and after of the short drop on hosted Macs, stamped by the frame in the page (acceptance 1).

## Progress

- 2026-12-26: approved.
- 2026-12-27: delivery 1, the reconnect, is on master (#1296, [report](2026-12-24-rw4-reconnect-report.md)). Acceptance 1 is measured, and 2, 3 and 9 are held by the link's tests.
- 2026-12-27: the first half of delivery 2 is built (`rw4-owner`, [report](2026-12-24-rw4-owner-report.md)): the ready mark, the record of each machine, a state for each view, and the retries. Access taken away and the reasons follow in a second pull request.
- 2026-12-27: the second half is built (`rw4-reasons`, the same report): access taken away, and the reasons. Acceptance 4 to 9 are held by the tests of the owner, the two adapters and the endpoint, and by e2e:remote. RW4 is complete once both are on master.

## Outcomes and retrospective: delivery 1

After a 2 s drop a person can act again within 1 s at the 95th percentile in all eight cells measured, where it was 1.6–2.3 s. The timer was the cause, as the open study had read from the code. Two things were not foreseen. The lanes needed a window of their own, or each loss would have put the hub's feed behind a probe. And a resent act and a terminal's opening output are also work that a move could cut; both reviews were about such cases, not about the race.

## Outcomes and retrospective: delivery 2

A tab of a session on another machine now says whether what it shows is that machine's present state, and the machine itself says so. One owner in main holds each machine's record and each view's state, and asks again in one order. The app session's wait after a short drop fell by up to a third where it was longest (990 to 637 ms at the 95th percentile).

Two things cost more than the design foresaw. Access taken away has no single place: main could refuse reads at one point, but what a window had already read lives in many stores, and main's own machine-wide feeds go on naming a session after its access is gone. Both reviews of the second half were about that. And a refusal is ambiguous: a machine that is still placing a session, or has just restarted, refuses it in the same words as one that has closed it to the person, so a single `grade` is not believed without a grant before it or several in a row.

## Open questions

- What do the long reconnects in real use consist of? The link's log should name the step it waits on before anyone tunes it.
