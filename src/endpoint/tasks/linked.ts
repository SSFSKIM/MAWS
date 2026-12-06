// The board kind's own word for **linked** (docs/doperpowers/plans/2026-12-06-hosted-store-h3-tasks.md, T4; M3's
// Decisions): whether the endpoint's records of sessions are sminos's present word on them. Built from `rl10.members`'
// `onSeen` tellings alone: false from a link's end (`ended`) or a restatement's opening (`opened`), true from that
// restatement's `done`. Until then the records are what the link left behind (Members keeps them when the link ends),
// so a privacy judged from them may be stale, and an empty set reads every task as private. Never from
// `sminosView().restating`, which drops before the restatement's last withdrawal.
//
// Fleet View's reader holds the same rule inside itself (src/endpoint/fleet/reader.ts) and is not edited; folding the
// two is a ticket of its own.
import type { SeenWhat } from '../rl10/members';

type Timer = ReturnType<typeof setTimeout>;

export class TaskLink {
  #link: 'none' | 'restating' | 'linked' = 'none';
  /** Rises whenever linked turns, either way: a judgment made under one generation stands only in it. */
  #generation = 0;
  readonly #waiters = new Set<() => void>();
  readonly #turned = new Set<() => void>();
  #unseen: (() => void) | null = null;
  #stopped = false;

  constructor(private readonly onSeen: (listener: (what: SeenWhat) => void) => () => void) {}

  /** Listens to the endpoint's records: before sminos can connect, so the first restatement is heard. */
  start(): void {
    if (this.#unseen !== null || this.#stopped) return;
    this.#unseen = this.onSeen((what) => this.#told(what));
  }

  stop(): void {
    this.#stopped = true;
    this.#unseen?.();
    this.#unseen = null;
    this.#wake();
  }

  get linked(): boolean {
    return this.#link === 'linked';
  }

  get generation(): number {
    return this.#generation;
  }

  /** Told each time linked turns. */
  onTurn(listener: () => void): () => void {
    this.#turned.add(listener);
    return () => void this.#turned.delete(listener);
  }

  /** Linked now; while a restatement is open, after waiting for its end up to `ms`. */
  async settled(ms: number): Promise<boolean> {
    if (this.#link !== 'restating') return this.linked;
    await new Promise<void>((resolve) => {
      let timer: Timer | null = null;
      const done = () => {
        if (timer !== null) clearTimeout(timer);
        this.#waiters.delete(done);
        resolve();
      };
      timer = setTimeout(done, ms);
      timer.unref?.();
      this.#waiters.add(done);
    });
    return this.linked;
  }

  #told(what: SeenWhat): void {
    if (this.#stopped) return;
    const was = this.#link;
    if (what === 'ended') this.#link = 'none';
    else if (what === 'opened') this.#link = 'restating';
    else if (what === 'done') this.#link = 'linked';
    if (was === this.#link) return;
    this.#wake();
    if ((was === 'linked') === (this.#link === 'linked')) return;
    this.#generation += 1;
    for (const listener of [...this.#turned]) listener();
  }

  #wake(): void {
    for (const done of [...this.#waiters]) done();
  }
}
