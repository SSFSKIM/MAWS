// perf-under-load M3 (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, "Constraints on every milestone"): a
// value the renderer's client hands several listeners is never mutated by one, and a test build holds them to it. An e2e
// launch (MAWS_E2E=1) of any build, the harness's included, tells its page to freeze those values, as
// `window.__maws_freezeEvents`; a sampled load scene's launch (MAWS_LOAD_SAMPLED=1, e2e/support/load-scene.ts) does not, so
// its tested arm pays no freeze its base arm does not. Otherwise it exposes nothing.

export const FREEZE_EVENTS_GLOBAL = '__maws_freezeEvents';

/** Exposes `true` through `bridge` when `env` marks an e2e launch that is not a sampled load scene's; otherwise nothing. */
export function exposeEventFreeze(env: Record<string, string | undefined>, bridge: { exposeInMainWorld(key: string, api: unknown): void }): void {
  if (env.MAWS_E2E !== '1' || env.MAWS_LOAD_SAMPLED === '1') return;
  bridge.exposeInMainWorld(FREEZE_EVENTS_GLOBAL, true);
}
