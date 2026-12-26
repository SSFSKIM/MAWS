// The files of what each session's mods last had on screen (`@shared/engine/saved-drawings`), one a session under
// `<userData>/mod-drawings/`, so a drawing written every few seconds never rewrites `layout.json`. Readable by the person
// alone, as the journal is, which holds the same drawings. Writes of one session go in turn, the last text winning; a
// read waits for them. The oldest files go past `FILES_MAX`; a session's goes with it.
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, stat, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { atomicWriteFile } from '@shared/fs/atomic-write';
import { registerMainHandler } from '../ipc/router';

export const FILES_MAX = 100;

export class ModDrawings {
  private readonly turns = new Map<string, Promise<unknown>>();

  constructor(
    private readonly folder: string,
    private readonly max = FILES_MAX,
  ) {}

  read(session: string): Promise<string | null> {
    return this.inTurn(session, async () => {
      try {
        return await readFile(this.file(session), 'utf8');
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw error;
      }
    });
  }

  /** null: the session has none any more. */
  write(session: string, text: string | null): Promise<void> {
    return this.inTurn(session, async () => {
      if (text === null) return void (await unlink(this.file(session)).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'ENOENT') throw error; }));
      await mkdir(this.folder, { recursive: true, mode: 0o700 });
      const known = await stat(this.file(session)).then(() => true, () => false);
      await atomicWriteFile(this.file(session), text);
      if (!known) await this.prune();
    });
  }

  /** Every write asked for so far is over (the app's quit waits for it). */
  async settled(): Promise<void> {
    await Promise.allSettled(this.turns.values());
  }

  private file(session: string): string {
    return join(this.folder, `${createHash('sha256').update(session).digest('hex')}.json`);
  }

  private inTurn<T>(session: string, run: () => Promise<T>): Promise<T> {
    const turn = (this.turns.get(session) ?? Promise.resolve()).then(run, run);
    this.turns.set(session, turn);
    const over = () => { if (this.turns.get(session) === turn) this.turns.delete(session); };
    turn.then(over, over);
    return turn;
  }

  private async prune(): Promise<void> {
    const names = (await readdir(this.folder)).filter((name) => name.endsWith('.json'));
    if (names.length <= this.max) return;
    const aged = await Promise.all(names.map(async (name) => ({ name, at: await stat(join(this.folder, name)).then((stats) => stats.mtimeMs, () => 0) })));
    for (const { name } of aged.sort((a, b) => a.at - b.at).slice(0, names.length - this.max)) await unlink(join(this.folder, name)).catch(() => {});
  }
}

// `known`: a write already on its way when its session was removed brings no file back.
export function registerModDrawings(drawings: ModDrawings, known: (session: string) => boolean): void {
  registerMainHandler('layout.readDrawings', async ({ session }) => ({ text: await drawings.read(session) }));
  registerMainHandler('layout.keepDrawings', async ({ session, text }) => {
    if (text === null || known(session)) await drawings.write(session, text);
  });
}
