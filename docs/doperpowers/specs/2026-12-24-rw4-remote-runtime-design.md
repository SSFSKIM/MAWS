# One remote runtime

> **Parent:** RW4 of [One workstation across machines](2026-12-20-remote-workstation-design.md), contract X3. **Status:** DRAFT, not chosen and not approved; it waits for RW3's baseline. **Evidence:** ["Connecting" in the open study](../ledgers/2026-12-24-rw4-open-study.md#connecting).

## Purpose

A machine you already paired should be usable as soon as any route to it works, and every tab on it should say truthfully whether what it shows is current. Most of the connection layer already does its part: one link per machine, fenced callbacks, a route race on wake. What is missing is that race everywhere else, and one owner for what happens above the link.

## Design

### Every connection uses the race

Launch and any loss use the lanes the wake uses: the cached, verified addresses and the relay start together, the first authenticated channel wins, and the hub's fresh address record joins when it arrives. This goes first: after a 2 s drop the [baseline](../ledgers/2026-12-26-rw3-small-baseline.md) shows 1.3–1.9 s to recover, mostly spent on a retry timer while the route already works. The serial path stays only as the fallback behind them. Fences, attempt limits and trust checks do not change.

*Trap:* the direct lane starts only while the listener's limit leaves two handshakes. A launch followed by a quick wake can spend them, so the relay lane must never wait for the direct one.

### One owner above the link

**[proposed as binding: contract X3]** For each machine, main holds one record that every consumer reads: the enrollment, the connection's generation, what the peer can do, and the reason when it is not usable. For each open view it holds one state: unknown, last known, catching up or current, with its reason. A view is current only through its own stream's answer in the present generation. A working link never makes it so.

Retries belong to this owner. A link coming up retries everything that was waiting, at once, with the visible view first. A host that ends one subscription moves that view to last known straight away. A slow background tab holds up nobody.

*Weighed:* fixing the pause, the timers and the history wait one by one. Each is small, and the pause already has its own fix. But all three come from each consumer keeping its own idea of the connection, and the next consumer would add a fourth.

### Reasons a person can act on

At least these read differently: this Mac is offline; the hub refused this Mac (sign in); the machine does not answer; the machine answers but its service is down; its version is incompatible (update); this Mac's access was removed; and one session cannot be opened. Where the cause is not known, say what was tried. Never say a machine is asleep.

### Switching routes

A replacement channel is authenticated before it takes over, as now. The old one then stays open until its calls and byte streams finish, or for a short bound, and new work goes to the new one.

### What this leaves to others

Priority between bulk and urgent traffic is RW7's. This gives it one place to plug in: everything that sends on a machine's channel goes through the owner. What a view contains is RW5's.

## Acceptance

1. Launch, wake and an unplanned loss, with the direct route working, unreachable, and accepting but silent: a usable relay is never delayed by the direct route. Time from launch to the first request is measured against the parent's target.
2. A subscription ended by the host while the link is up shows as last known at once, for both kinds of session, and its actions stop claiming to work.
3. After a link returns, the visible view asks first and no view waits on an old timer.
4. Two hosts, one hanging at each step in turn: the other and the window are unaffected.
5. A revoked device, a refused sign-in, an old peer and a stopped service each show their own reason.
6. Delayed callbacks from a replaced connection change nothing, in a background tab too.
7. A route switch during a file transfer and terminal output loses and repeats nothing.

## Open questions

- What do the long reconnects in real use consist of? The link's log should name the step it waits on before anyone tunes it.
- Is keeping the old channel open worth it, against RW7's resumable transfers?
