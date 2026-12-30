// The hosted store's H3 test support (docs/doperpowers/plans/2026-12-06-hosted-store-h3-tasks.md, "Test support"): a
// scripted `TaskSource` over memory, mawsd's board seam as the endpoint's board kind sees it. Tasks are printed objects
// a test writes (`printed` makes one as a reader of the set's version 7 prints it); the store's file, the date and the
// switches are values a test moves; files are bytes by id whose read a test can hold; the door records each text it was
// handed and answers what the test scripted; and each call is counted, those that would load the spine apart, and each
// can be made to fail. Every id, session and text here is invented. The Task Board's B9 (J11): linked copies are bytes by
// id too, read through `linked`, counted apart from `file`, their kind text.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import type { BoardFileRead, BoardLinkedRead } from '@shared/task-board/model';
import type { TaskHanded, TaskSource, TaskWhole } from '@shared/task-store/source';
import { gate } from './fleet-support';

export { gate };

/** The id a file is named by: the SHA-256 of its bytes. */
export const fileIdOf = (bytes: Uint8Array | string): string => createHash('sha256').update(bytes).digest('hex');

type Task = Record<string, unknown>;
/** A file as a task, a comment or an outcome names it. */
export type Named = { id: string; name: string; kind: string; bytes: number };
export type PrintedOptions = {
  state?: string;
  class?: string;
  title?: string;
  asker?: string;
  target?: string;
  files?: Named[];
  closedAt?: string;
  outcomes?: Task[];
  reopens?: Task[];
  comments?: Task[];
  deferred?: Record<string, unknown>;
};

/** Task `t<n>` as a reader of the set's version 7 prints it: asked by `asker`, its outcomes going to `target` (the asker's, unless given). */
export function printed(n: number, options: PrintedOptions = {}): Task {
  const asker = options.asker ?? 'asker-session';
  const state = options.state ?? 'open';
  return {
    acts: 0,
    agentSeq: n,
    askers: [{ agent: null, alias: null, session: asker, thread: null }],
    body: `The body of task ${n}.`,
    born: 1,
    class: options.class ?? 'blocking',
    closed: state === 'open' ? null : { at: options.closedAt ?? '2026-12-01T10:00:00.000Z', how: state, by: 'human' },
    comments: options.comments ?? [],
    createdAt: '2026-11-30T10:00:00.000Z',
    due: null,
    files: options.files ?? [],
    id: `t${n}`,
    outcomes: options.outcomes ?? [],
    project: 'project-one',
    project_name: 'work',
    reopens: options.reopens ?? [],
    revision: 1,
    seenSeq: 0,
    state,
    tags: [],
    target: { project: 'project-one', project_name: 'work', runner: 'terminal', session: options.target ?? asker, state: 'running', thread: null, via: 'self', wake: null, why: '' },
    title: options.title ?? `Task number ${n}`,
    updated: false,
    updatedAt: '2026-11-30T10:00:00.000Z',
    ...(options.deferred === undefined ? {} : { deferred: options.deferred }),
  };
}

/** A file named `name` of `bytes` as the task names it and as the source holds it. */
export function named(name: string, bytes: Uint8Array | string, kind = 'image/png'): { named: Named; data: Buffer } {
  const data = Buffer.from(bytes);
  return { named: { id: fileIdOf(data), name, kind, bytes: data.length }, data };
}

type Call = 'on' | 'wakes' | 'stamp' | 'whole' | 'doorSet' | 'hand' | 'file' | 'linked';
/** The calls that load the spine (mawsd's seam's `spine.ensure('event')`). */
const SPINE: ReadonlySet<Call> = new Set(['whole', 'doorSet', 'hand', 'file', 'linked']);

/** mawsd's `TaskSource`, scripted. */
export class FakeTaskSource implements TaskSource {
  /** The board's own switch and the wake switch. */
  boardOn = true;
  wakesOn = true;
  /** Where false, no sminos home was found: `stamp` and `statNow` answer null. */
  home = true;
  /** What `whole()` answers. */
  tasks: Task[] = [];
  seq = 1;
  set: number | null = 7;
  /** The store's file, as `boardStamp` words it; `replace()` moves it. */
  storeFile = 'file-1';
  /** The machine's local date. */
  today = '2026-12-05';
  /** Each file's bytes, by id. */
  readonly files = new Map<string, Buffer>();
  /** Each linked copy's bytes, by id (B9), which `linked` answers as text and `file` does not. */
  readonly linkedCopies = new Map<string, Buffer>();
  /** The door's version (`doorSet`), and what each run of the door answers. */
  door: number | null = 7;
  /** What each run of the door answers: a run, or one made from the text it was handed. */
  handAnswer: TaskHanded | ((text: string) => TaskHanded) = { ran: true, code: 0, printed: [] };
  /** Where set, `hand()` awaits it before it asks `stands` (the hand-over's own awaits: the spine, the command). */
  handGate: Promise<void> | null = null;
  /** Every text handed to the door, as handed: the runs that started. */
  readonly handed: string[] = [];
  /** Calls that fail: `whole` answers null, `file` answers `failed`, `doorSet` null, `stamp` null, `hand` a run that did not start. */
  readonly failing = new Set<Call>();
  /** Where set, `whole()` awaits it after taking its tasks (a read begun before a change, answered after it). */
  wholeGate: Promise<void> | null = null;
  /** Where set, `file()` awaits it before answering each page. */
  fileGate: Promise<void> | null = null;
  /** Called as `whole()` starts and as each `file()` page starts. */
  onWhole: (() => void) | null = null;
  onFile: ((id: string, offset: number) => void) | null = null;
  readonly calls: Record<Call, number> = { on: 0, wakes: 0, stamp: 0, whole: 0, doorSet: 0, hand: 0, file: 0, linked: 0 };
  readonly #watches = new Set<() => void>();
  #replaced = 1;

  /** How many calls loaded the spine. */
  get spineCalls(): number {
    return [...SPINE].reduce((sum, call) => sum + this.calls[call], 0);
  }
  /** How many watches are started now. */
  get watching(): number {
    return this.#watches.size;
  }

  /** Puts a file the tasks name in the store. */
  hold(file: { named: Named; data: Buffer }): Named {
    this.files.set(file.named.id, file.data);
    return file.named;
  }
  /** The store's file replaced (a write of the board), and the watch told. */
  replace(): void {
    this.#replaced += 1;
    this.storeFile = `file-${this.#replaced}`;
    this.changed();
  }
  /** Tells every watch of the store's directory. */
  changed(): void {
    for (const watch of [...this.#watches]) watch();
  }

  async on(): Promise<boolean> {
    this.calls.on += 1;
    return this.boardOn;
  }
  async wakes(): Promise<boolean> {
    this.calls.wakes += 1;
    return this.wakesOn;
  }
  async stamp(): Promise<string | null> {
    this.calls.stamp += 1;
    if (!this.home || this.failing.has('stamp')) return null;
    return `${this.storeFile}|${this.today}|${this.wakesOn ? 'wakes' : 'no-wake'}`;
  }
  statNow(): string | null {
    return this.home ? this.storeFile : null;
  }
  watch(changed: () => void): () => void {
    const watch = () => changed();
    this.#watches.add(watch);
    return () => void this.#watches.delete(watch);
  }
  /**
   * Where true, a `whole()` called while one is in flight is handed that one's answer: a source weaker than the board's
   * service, which hands such a call a command begun after it. The kind's own guard (one `whole()` at a time) is what
   * keeps a read from taking an older command's answer from a source like this.
   */
  shares = false;
  #running: Promise<TaskWhole | null> | null = null;
  #queued: Promise<TaskWhole | null> | null = null;

  /**
   * As the board's service answers (`coalesced`, in src/services/task-board/service.ts): a call that arrives while a
   * command runs is handed one begun after it, once the running one ends, and never the running one's answer; calls
   * that wait share the one that starts.
   */
  whole(): Promise<TaskWhole | null> {
    this.calls.whole += 1;
    if (this.shares && this.#running !== null) return this.#running;
    if (this.#queued !== null) return this.#queued;
    if (this.#running === null) return this.#start();
    const next = this.#running
      .then(
        () => undefined,
        () => undefined,
      )
      .then(() => {
        this.#queued = null;
        return this.#start();
      });
    this.#queued = next;
    return next;
  }
  #start(): Promise<TaskWhole | null> {
    const current = this.#whole().finally(() => {
      if (this.#running === current) this.#running = null;
    });
    this.#running = current;
    return current;
  }
  async #whole(): Promise<TaskWhole | null> {
    this.onWhole?.();
    const read = { seq: this.seq, set: this.set, tasks: structuredClone(this.tasks) };
    const failing = this.failing.has('whole');
    if (this.wholeGate !== null) await this.wholeGate;
    return failing ? null : read;
  }
  async doorSet(): Promise<number | null> {
    this.calls.doorSet += 1;
    return this.failing.has('doorSet') ? null : this.door;
  }
  readonly staged: Buffer[] = [];
  readonly lookups: string[] = [];
  keptAnswer: TaskHanded | null = null;
  async stage(path: string, holds: () => boolean): Promise<{ ok: true; id: string } | { ok: false; why: string }> {
    if (!holds()) return { ok: false as const, why: 'failed' as const };
    const bytes = readFileSync(path);
    this.staged.push(bytes);
    return { ok: true as const, id: fileIdOf(bytes) };
  }
  async kept(text: string): Promise<TaskHanded> {
    this.lookups.push(text);
    const { key, act } = JSON.parse(text) as { key: string; act: string };
    return this.keptAnswer ?? { ran: true, code: 0, printed: [{ v: 1, act, key, verdict: 'not-kept' }] };
  }
  async hand(text: string, stands: () => boolean): Promise<TaskHanded> {
    this.calls.hand += 1;
    if (this.failing.has('hand')) return { ran: false, why: 'failed' };
    if (this.handGate !== null) await this.handGate;
    if (!stands()) return { ran: false, why: 'moved' };
    this.handed.push(text);
    return structuredClone(typeof this.handAnswer === 'function' ? this.handAnswer(text) : this.handAnswer);
  }
  async file(id: string, offset: number, length: number): Promise<BoardFileRead> {
    this.calls.file += 1;
    this.onFile?.(id, offset);
    if (this.fileGate !== null) await this.fileGate;
    if (this.failing.has('file')) return { ok: false, why: 'failed' };
    const data = this.files.get(id);
    if (data === undefined) return { ok: false, why: 'gone' };
    return { ok: true, kind: 'image/png', bytes: data.length, content: data.subarray(offset, offset + length).toString('base64') };
  }
  async linked(id: string, offset: number, length: number): Promise<BoardLinkedRead> {
    this.calls.linked += 1;
    if (this.failing.has('linked')) return { ok: false, why: 'failed' };
    const data = this.linkedCopies.get(id);
    if (data === undefined) return { ok: false, why: 'gone' };
    return { ok: true, kind: 'text/plain', bytes: data.length, content: data.subarray(offset, offset + length).toString('base64') };
  }
}
