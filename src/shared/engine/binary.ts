// Which Claude Code a machine runs, asked of the disk at each use, in one place for the engine host, which launches it
// (src/engine-host/binary-info.ts, whose head tells the order), and for `mawsd`, which says what the machine has
// (src/mawsd/machine-parts.ts).
import { constants } from 'node:fs';
import { access, stat } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';

export const INSTALLED_LINK = '.local/bin/claude'; // under the home directory: the native installer's link

const executable = async (path: string): Promise<boolean> => {
  try {
    await access(path, constants.X_OK);
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
};

/** The candidate before `realpath`, or why there is none; `settled` false: only the shell's answer will tell. */
export async function engineCandidate(deps: {
  binaryPath: string | null; // the one the owner chose in Settings
  home: string;
  env: Record<string, string | undefined>;
  shellEnv: () => Promise<Record<string, string> | undefined>;
  shellAnswered: () => boolean;
}): Promise<{ path: string } | { path: string; error: string; settled: boolean }> {
  if (deps.binaryPath !== null) return { path: deps.binaryPath };
  if (deps.env.MAWS_E2E === '1') {
    const pinned = deps.env.MAWS_E2E_ENGINE_BIN;
    return pinned && isAbsolute(pinned) ? { path: pinned } : { path: '', error: 'MAWS_E2E runs name their engine in MAWS_E2E_ENGINE_BIN (an absolute path); the installed Claude Code is never used', settled: true };
  }
  const installed = join(deps.home, INSTALLED_LINK);
  if (await executable(installed)) return { path: installed };
  for (const dir of ((await deps.shellEnv())?.PATH ?? '').split(':')) {
    if (!isAbsolute(dir)) continue;
    const onPath = join(dir, 'claude');
    if (await executable(onPath)) return { path: onPath };
  }
  if (!deps.shellAnswered()) return { path: installed, error: 'MAWS is still reading your shell’s settings, which say where Claude Code is. Try again in a moment.', settled: false };
  return { path: installed, error: `Claude Code is not installed: nothing at ${installed} and no claude on your login shell's PATH. Install it, or choose a binary in Settings › Engine.`, settled: true };
}
