// "What changes" on a pull request (docs/doperpowers/specs/2026-12-23-right-sidebar-design.md): written when the person
// presses, one model call each, and kept by the commit it tells of until a later press replaces it. Nothing here begins
// one by itself, and a press while one is being written joins it.
import { readFile } from 'node:fs/promises';
import * as z from 'zod';
import { atomicWriteFile } from '@shared/fs/atomic-write';
import { PullRefSchema, pullKey, type PullRef } from '@shared/graph/pull-request';
import { PullAccountSchema, type PullAccount, type PullAccountState } from '@shared/ipc/schema/pulls';
import { ask, type AskDeps, type EngineFound } from './account-engine';
import { clean, materialOf, SYSTEM, wordsOf } from './account-text';
import type { PullReads } from './service';

const KEPT = 300;
const FileSchema = z.strictObject({ version: z.literal(1), accounts: z.array(z.strictObject({ pull: PullRefSchema, account: PullAccountSchema })) }); // oldest first

export type Shown = PullRef & { head: string; base: string; baseOid: string | null };
type Failure = Omit<NonNullable<PullAccountState['failed']>, 'head'>;

interface Run { head: string; stop: AbortController }

export interface PullAccountsDeps extends AskDeps {
  file: string;
  reads: Pick<PullReads, 'view' | 'fileSet'>;
  engine(): Promise<EngineFound>;
  missing(): Promise<string | null>; // why there is no engine, without looking further
  changed(pull: PullRef): void;
  now?(): number;
}

export class PullAccounts {
  private readonly kept = new Map<string, { pull: PullRef; account: PullAccount }>();
  private readonly writing = new Map<string, Run>();
  private readonly failed = new Map<string, NonNullable<PullAccountState['failed']>>();
  private readonly ready: Promise<void>;
  private saving: Promise<void> = Promise.resolve();
  private closed = false;

  constructor(private readonly deps: PullAccountsDeps) {
    this.ready = this.load();
  }

  async read(pull: PullRef): Promise<PullAccountState> {
    const [missing] = await Promise.all([this.deps.missing().catch(() => null), this.ready]);
    return { ...this.state(pull), missing: missing === null ? null : clean(missing, 400) };
  }

  /** The person pressed: begun, or joined, and answered at once. */
  async write(shown: Shown): Promise<PullAccountState> {
    await this.ready;
    const key = pullKey(shown);
    if (!this.closed && !this.writing.has(key)) {
      const pull = { repository: shown.repository, number: shown.number };
      this.failed.delete(key);
      const run: Run = { head: shown.head, stop: new AbortController() };
      this.writing.set(key, run);
      void this.compose(shown, run.stop.signal)
        .catch((error: unknown): Failure => ({ why: 'engine', detail: error instanceof Error ? error.message : String(error) }))
        .then((end) => {
          if (this.writing.get(key) !== run) return; // stopped: what was there stands
          this.writing.delete(key);
          if ('why' in end) this.failed.set(key, { head: shown.head, why: end.why, detail: end.detail === null ? null : clean(end.detail, 400) || null });
          else this.keep(key, pull, end);
          this.deps.changed(pull);
        });
      this.deps.changed(pull); // another view of it shows that it is under way
    }
    return this.state(shown);
  }

  stop(pull: PullRef): PullAccountState {
    const key = pullKey(pull);
    if (this.writing.has(key)) {
      this.writing.get(key)!.stop.abort();
      this.writing.delete(key);
      this.deps.changed(pull);
    }
    return this.state(pull);
  }

  async close(): Promise<void> {
    this.closed = true;
    const running = [...this.writing.values()];
    this.writing.clear();
    for (const { stop } of running) stop.abort();
    await this.saving;
  }

  private state(pull: PullRef): PullAccountState {
    const key = pullKey(pull);
    const running = this.writing.get(key);
    return { account: this.kept.get(key)?.account ?? null, writing: running === undefined ? null : { head: running.head }, failed: this.failed.get(key) ?? null, missing: null };
  }

  private async compose(shown: Shown, stop: AbortSignal): Promise<PullAccount | Failure> {
    const { repository, number, head, base } = shown;
    const found = await this.deps.engine();
    if (!found.ok) return { why: found.why, detail: found.detail };
    const read = await this.deps.reads.view({ repository, number }, false);
    if (read.value === null) return { why: 'github', detail: read.trouble?.detail ?? null };
    if (read.value.head.oid !== head || read.value.base !== base) return { why: 'moved', detail: null };
    const files = await this.deps.reads.fileSet(shown);
    if ('trouble' in files) return { why: 'github', detail: files.trouble.detail };
    if (files.moved) return { why: 'moved', detail: null };
    const { text, unread } = materialOf({ title: read.value.title, body: read.value.body, ...files });
    const end = await ask(found.engine, { system: SYSTEM, text }, this.deps, stop);
    if (!end.ok) return { why: end.why === 'timeout' ? 'timeout' : 'engine', detail: end.detail };
    const words = wordsOf(end.answer);
    if (words === null) return { why: 'unreadable', detail: null };
    return { head, base, at: new Date(this.deps.now?.() ?? Date.now()).toISOString(), ...words, unread };
  }

  private keep(key: string, pull: PullRef, account: PullAccount): void {
    this.kept.delete(key);
    this.kept.set(key, { pull, account });
    for (const oldest of this.kept.keys()) { if (this.kept.size <= KEPT) break; this.kept.delete(oldest); }
    const text = JSON.stringify({ version: 1, accounts: [...this.kept.values()] } satisfies z.infer<typeof FileSchema>);
    this.saving = this.saving.then(() => atomicWriteFile(this.deps.file, text)).catch((error: unknown) => console.warn(`[pulls] an account was not kept: ${String(error)}`));
  }

  private async load(): Promise<void> {
    try {
      for (const { pull, account } of FileSchema.parse(JSON.parse(await readFile(this.deps.file, 'utf8'))).accounts) this.kept.set(pullKey(pull), { pull, account });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.warn(`[pulls] the accounts kept could not be read: ${String(error)}`);
    }
  }
}
