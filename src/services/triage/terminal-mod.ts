// The terminal mod's setting (docs/doperpowers/specs/2026-12-22-attention-sidebar-design.md, "Commands"): /complete and
// /snooze in the person's own terminal sessions, off until they turn it on. On is a copy of the app's `mods/maws-triage`
// at `<engine config home>/skills/maws-triage`, which Claude Code loads from their next session on
// (code.claude.com/docs/en/plugins/loading.md); off is that folder deleted. Nothing else of theirs is written, and the
// folder itself is the setting's whole state, so one they delete by hand is off. It is a copy because the engine loads the
// folder in place and the app's own is replaced at each update. A folder there that is not the mod is never touched.
import { randomUUID } from 'node:crypto';
import { cp, lstat, mkdir, readFile, rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { TerminalMod as Status } from '@shared/ipc/schema/triage';

const MOD = 'maws-triage';

/** The mod beside the app's code: `Contents/Resources/mods/` when packaged (electron-builder's extraResources), else a checkout's `mods/`. */
export const terminalModSource = (appPath: string): string => join(appPath.endsWith('.asar') ? dirname(appPath) : appPath, 'mods', MOD);

const manifestVersion = async (folder: string): Promise<string | null> => {
  try {
    const { name, version } = JSON.parse(await readFile(join(folder, '.claude-plugin', 'plugin.json'), 'utf8')) as { name?: unknown; version?: unknown };
    return name === MOD ? (typeof version === 'string' ? version : '0') : null;
  } catch {
    return null;
  }
};
const numbers = (version: string) => version.split('.').map((part) => Number.parseInt(part, 10) || 0);
function isNewer(version: string, than: string): boolean {
  const [a, b] = [numbers(version), numbers(than)];
  for (let i = 0; i < Math.max(a.length, b.length); i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  return false;
}

export class TerminalMod {
  private last: Promise<unknown> = Promise.resolve();

  constructor(private readonly deps: { source: string; configHome: Promise<string> }) {}

  status = (): Promise<Status> => this.alone(() => this.read());

  set = (on: boolean): Promise<Status> =>
    this.alone(async () => {
      const { state, folder } = await this.read();
      if (state === 'taken') throw new Error(`${folder} holds something else, so MAWS leaves it alone.`);
      if (on && state === 'missing') throw new Error('This build of MAWS does not include the commands.');
      if (on && state === 'off') await this.put(folder);
      if (!on && state === 'on') await this.away(folder);
      return this.read();
    });

  /** At each start: a copy from an older MAWS gives way to this one's. */
  refresh = (): Promise<void> =>
    this.alone(async () => {
      const { state, folder } = await this.read();
      const [ours, theirs] = [await manifestVersion(this.deps.source), await manifestVersion(folder)];
      if (state === 'on' && ours !== null && theirs !== null && isNewer(ours, theirs)) await this.put(folder);
    });

  private async read(): Promise<Status> {
    const folder = join(await this.deps.configHome, 'skills', MOD);
    const there = await lstat(folder).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null;
      throw error;
    });
    if (there !== null) return { state: there.isDirectory() && (await manifestVersion(folder)) !== null ? 'on' : 'taken', folder };
    return { state: (await manifestVersion(this.deps.source)) === null ? 'missing' : 'off', folder };
  }

  // Beside the hand-over folder, on the same disk and out of `skills/`, which running sessions watch: they see the whole
  // mod or none of it.
  private async aside(): Promise<string> {
    const parent = join(await this.deps.configHome, 'maws');
    await mkdir(parent, { recursive: true });
    return join(parent, `${MOD}-${randomUUID()}`);
  }

  private async put(folder: string): Promise<void> {
    const copy = await this.aside();
    try {
      await cp(this.deps.source, copy, { recursive: true });
      await mkdir(dirname(folder), { recursive: true });
      await this.away(folder);
      await rename(copy, folder);
    } finally {
      await rm(copy, { recursive: true, force: true });
    }
  }

  private async away(folder: string): Promise<void> {
    const old = await this.aside();
    try {
      await rename(folder, old);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw error;
    }
    await rm(old, { recursive: true, force: true });
  }

  private alone<T>(work: () => Promise<T>): Promise<T> {
    const run = this.last.then(work, work);
    this.last = run.catch(() => {});
    return run;
  }
}
