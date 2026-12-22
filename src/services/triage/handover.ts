// The acts a terminal session hands over (docs/doperpowers/specs/2026-12-22-attention-sidebar-design.md, "Commands"):
// one file each in `<engine config home>/maws/triage/`, written by the mod's `/complete` and `/snooze` whether or not
// MAWS runs. Anything running as the person can write there, as it can their transcripts, so a file is taken only as a
// small regular file of exactly this shape, and all it can do is move one session between two lists.
import { lstat, readdir, readFile, unlink } from 'node:fs/promises';
import { watch, type FSWatcher } from 'node:fs';
import { join } from 'node:path';
import * as z from 'zod';
import { SessionIdSchema, type SessionId } from '@shared/graph/ids';

export const HANDOVER_MAX_BYTES = 4 * 1024;
export const HANDOVER_KEPT_MS = 7 * 86_400_000; // how long a file waits for a session nobody knows yet
const POLL_MS = 2_000;
const NAME = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.json$/;

const time = z.iso.datetime({ offset: true });
const HandoverSchema = z.discriminatedUnion('act', [
  z.strictObject({ v: z.literal(1), sessionId: SessionIdSchema, act: z.literal('complete'), until: z.null(), at: time }),
  z.strictObject({ v: z.literal(1), sessionId: SessionIdSchema, act: z.literal('snooze'), until: time.nullable(), at: time }),
]);

export interface Handover { id: string; path: string; sessionId: SessionId; act: 'complete' | 'snooze'; until: string | null; at: number }

export interface HandoverDeps {
  directory: Promise<string>;
  ready(): number | null; // the discovery generation whose facts and holders are ready; null while they are not
  onPass(generation: number): void;
  known(sessionId: SessionId): boolean;
  handed(id: string): boolean;
  apply(handover: Handover): void; // commits the act with the file's id
  drop(id: string): void; // commits the id of a file that says nothing
  now?: () => number;
  log?: (line: string) => void;
}

export class Handovers {
  private readonly now: () => number;
  private readonly log: (line: string) => void;
  private readonly told = new Set<string>(); // what was logged once
  private watcher: FSWatcher | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private reading: Promise<void> | null = null;
  private again = false;
  private stopped = false;

  constructor(private readonly deps: HandoverDeps) {
    this.now = deps.now ?? Date.now;
    this.log = deps.log ?? ((line) => console.warn(`[triage] ${line}`));
  }

  start(): void {
    this.timer = setInterval(() => void this.read(), POLL_MS);
    this.timer.unref();
    void this.read();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer !== null) clearInterval(this.timer);
    this.watcher?.close();
    this.watcher = null;
    await this.reading;
  }

  /** Reads the folder and applies what it can, oldest first; one asked for meanwhile runs once more after it. */
  read(): Promise<void> {
    if (this.reading !== null) {
      this.again = true;
      return this.reading;
    }
    this.reading = (async () => {
      do {
        this.again = false;
        await this.pass().catch((error: unknown) => this.once('pass', `the hand-over folder could not be read: ${error instanceof Error ? error.message : String(error)}`));
      } while (this.again && !this.stopped);
      this.reading = null;
    })();
    return this.reading;
  }

  private async pass(): Promise<void> {
    const generation = this.deps.ready();
    if (this.stopped || generation === null) return;
    const current = () => !this.stopped && this.deps.ready() === generation;
    await this.readFolder(current);
    if (current()) this.deps.onPass(generation);
  }

  private async readFolder(current: () => boolean): Promise<void> {
    const directory = await this.deps.directory;
    let names: string[];
    try {
      names = await readdir(directory);
    } catch (error) {
      if (['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) return; // the mod makes it at its first act
      throw error;
    }
    this.follow(directory);
    const found: Handover[] = [];
    for (const name of names) {
      const id = NAME.exec(name)?.[1];
      if (id === undefined) continue; // one being written, or nobody's
      const path = join(directory, name);
      const handover = await this.open(id, path);
      if (!current()) return;
      if (handover === 'gone') continue;
      if (handover === null) {
        this.log(`${name} is not a hand-over this build reads, and is dropped`);
        this.deps.drop(id);
        await this.remove(path);
      } else found.push(handover);
    }
    found.sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
    for (const handover of found) {
      if (!current()) return;
      if (!this.deps.handed(handover.id)) {
        if (this.deps.known(handover.sessionId)) this.deps.apply(handover);
        else if (this.now() - handover.at < HANDOVER_KEPT_MS) continue; // its transcript may be on its way
        else {
          this.log(`${handover.id}: no session ${handover.sessionId} was found in 7 days, and its ${handover.act} is dropped`);
          this.deps.drop(handover.id);
        }
      }
      await this.remove(handover.path);
    }
  }

  private async open(id: string, path: string): Promise<Handover | 'gone' | null> {
    try {
      const file = await lstat(path);
      if (!file.isFile() || file.size > HANDOVER_MAX_BYTES) return null;
      const read = HandoverSchema.safeParse(JSON.parse(await readFile(path, 'utf8')));
      if (!read.success) return null;
      const { sessionId, act, until, at } = read.data;
      return { id, path, sessionId, act, until: until === null ? null : new Date(until).toISOString(), at: Math.min(Date.parse(at), file.mtimeMs, this.now()) };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 'gone';
      if (error instanceof SyntaxError) return null;
      throw error; // retry before saying the folder was read
    }
  }

  private async remove(path: string): Promise<void> {
    try {
      await unlink(path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') this.once(path, `${path} was read and could not be removed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  // An act typed while MAWS runs is applied as it is written; the poll carries a folder that cannot be watched.
  private follow(directory: string): void {
    if (this.watcher !== null || this.stopped) return;
    try {
      this.watcher = watch(directory, { persistent: false }, () => void this.read());
      this.watcher.on('error', () => {
        this.watcher?.close();
        this.watcher = null;
      });
    } catch {
      this.watcher = null;
    }
  }

  private once(key: string, line: string): void {
    if (this.told.has(key)) return;
    this.told.add(key);
    this.log(line);
  }
}
