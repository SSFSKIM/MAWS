// What a build of main really defines (board ticket 934, docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md,
// M1 "The stamp stays out of strict IPC"): electron.vite.config.ts evaluated as `electron-vite build` evaluates it, and
// main's defines read back as values, so a test builds its status payloads from the stamps a build carries, not from a
// copy of their shape.
import config from '../../electron.vite.config';
import type { BuildIdentity } from '../../scripts/build-identity.mjs';

export interface MainDefines {
  __MAWS_VERSION__: string;
  __MAWS_BUILD__: { commit: string; builtAt: string };
  __MAWS_SOURCE__: BuildIdentity | null;
}

type ConfigFn = (env: { command: 'build' | 'serve'; mode: string }) => Promise<{ main?: { define?: Record<string, string> } }> | { main?: { define?: Record<string, string> } };

export async function mainDefines(): Promise<MainDefines> {
  const resolved = await (config as unknown as ConfigFn)({ command: 'build', mode: 'production' });
  const define = resolved.main?.define ?? {};
  const value = (name: keyof MainDefines) => {
    if (!(name in define)) throw new Error(`electron.vite.config.ts defines no ${name} for main`);
    return JSON.parse(define[name]!) as unknown;
  };
  return { __MAWS_VERSION__: value('__MAWS_VERSION__') as string, __MAWS_BUILD__: value('__MAWS_BUILD__') as MainDefines['__MAWS_BUILD__'], __MAWS_SOURCE__: value('__MAWS_SOURCE__') as BuildIdentity | null };
}
