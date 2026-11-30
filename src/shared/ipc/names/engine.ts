// X2 engine names without schemas. The preload bridges `commands`; main-only commands stay host-internal.
// Together they cover schema/engine.ts, pinned by schema.ts and schema.test.ts.
export const commands = [
  'engine.ping', 'engine.hostState', 'engine.binaryInfo', 'engine.relayHealth', 'engine.sessions', 'engine.shutdown',
  'engine.models',
  // C12 start
  'engine.budget',
  // C12 end
] as const;

export const events = [
  'engine.hostState',
  // C12 start
  'engine.budget',
  // C12 end
] as const;

// Ticket 851, M2 (R4-6): `engine.prestart`, a prestart's word, names an uncommitted app and engine session; it is mawsd's
// endpoint's, which no window hears by any path (the prestart panel, scalpel-4#1)
export const mainOnlyEvents = ['engine.prestart'] as const;

// Only main's settings coordinator may update host configuration or policy.
// P2-A (2026-10-09): main alone reads the observed facts from the host, relaying them as `session.observedFacts`.
// P5 O10: `engine.pendingItems` is the endpoint's (lane B's pending counts for `notify`), sent from `mawsd`, never a window.
// Ticket 851, M2: `engine.prestarts`, the hidden set, the endpoint's from `mawsd` (M4); the xhigh panel: `engine.relayHealth.cached`,
// the prestart's cache-only read of the relay, the spine's
// The question sheet's C5 (M4): `engine.sheetOwed`, the table of what each session's sheet shows owed, the spine's teller's
export const mainOnlyCommands = ['engine.configure', 'engine.policy.set', 'engine.observedFacts' /* P2-A */, 'engine.pendingItems', 'engine.prestarts', 'engine.relayHealth.cached', 'engine.sheetOwed'] as const;
