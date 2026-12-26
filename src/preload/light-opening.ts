// RW5 (docs/doperpowers/specs/2026-12-24-rw5-current-view-design.md): no engine host lists that it opens a session light
// yet (`ENGINE_OPENING_CAPABILITY`), so every open is the whole launch's. An e2e launch (MAWS_E2E=1) that asks for it
// (MAWS_E2E_OPENING=1) tells its page to open the sessions of this Mac that way, as `window.__maws_lightOpening`;
// otherwise this exposes nothing.

export const LIGHT_OPENING_GLOBAL = '__maws_lightOpening';

/** Exposes `true` through `bridge` when `env` marks an e2e launch that opens light; otherwise nothing. */
export function exposeLightOpening(env: Record<string, string | undefined>, bridge: { exposeInMainWorld(key: string, api: unknown): void }): void {
  if (env.MAWS_E2E !== '1' || env.MAWS_E2E_OPENING !== '1') return;
  bridge.exposeInMainWorld(LIGHT_OPENING_GLOBAL, true);
}
