// X2 `peers.*` names without their schemas (`../names.ts`). Exactly the keys of `../schema/peers.ts`. A window may send
// the four that take a session by its `appSessionId`; the machine's listing, its hold and its signals are main's alone
// (docs/doperpowers/specs/2026-12-04-peer-sessions-design.md, Constraints: nothing of the listing reaches a window
// unprojected).
export const commands = ['peers.list', 'peers.watch', 'peers.touch', 'peers.standing'] as const;

export const events = ['peers.changed'] as const;

export const mainOnlyCommands = ['peers.listing', 'peers.fresh', 'peers.history', 'peers.hold', 'peers.dirty'] as const;

export const mainOnlyEvents = ['peers.listingChanged'] as const;
