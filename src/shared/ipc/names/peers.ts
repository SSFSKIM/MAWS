// X2 `peers.*` names without their schemas (`../names.ts`). Exactly the keys of `../schema/peers.ts`. A window may send
// the six that take a session by its `appSessionId`; the machine's listing, its hold and its signals are main's alone
// (docs/doperpowers/specs/2026-12-04-peer-sessions-design.md, Constraints: nothing of the listing reaches a window
// unprojected), and the wake's send and receipt (M4), which name a session to sminos.
export const commands = ['peers.list', 'peers.watch', 'peers.touch', 'peers.standing', 'peers.wake', 'peers.receipt'] as const;

export const events = ['peers.changed'] as const;

export const mainOnlyCommands = ['peers.listing', 'peers.fresh', 'peers.history', 'peers.hold', 'peers.dirty', 'peers.send', 'peers.seen'] as const;

export const mainOnlyEvents = ['peers.listingChanged'] as const;
