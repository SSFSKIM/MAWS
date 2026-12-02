// perf-under-load M0 (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, Interfaces §A): the renderer's counters
// are counted and read in the page's own world (src/renderer/src/perf/load-probe.ts). The app window's preload tells the
// page one thing, whether a test launch switched the probe on (MAWS_LOAD_PROBE_DIR in its environment), as
// `window.__maws_loadProbeOn`; otherwise it exposes nothing. A real profile's switch file does not reach the page.

export const LOAD_PROBE_ON_GLOBAL = '__maws_loadProbeOn';

/** Exposes `true` through `bridge` when `env` switches the probe on; otherwise nothing. */
export function exposeLoadProbeSwitch(env: Record<string, string | undefined>, bridge: { exposeInMainWorld(key: string, api: unknown): void }): void {
  if (!env.MAWS_LOAD_PROBE_DIR) return;
  bridge.exposeInMainWorld(LOAD_PROBE_ON_GLOBAL, true);
}
