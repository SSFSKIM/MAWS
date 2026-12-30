// X9. One synchronous decision uses one answer from this link, not the last
// policy in the audience cache. Only callers already waiting share a read.
import { randomUUID } from 'node:crypto';
import * as z from 'zod';
import type { Frame } from './server';

const names = z.array(z.string().min(1));
const base = z.strictObject({
  standing: z.enum(['ended', 'never', 'running', 'member', 'elsewhere', 'unknown']),
  reason: z.string().optional(), named: names, machines: names, bound: z.boolean().optional(),
});
const statement = z.union([
  base.extend({ record: z.enum(['final', 'provisional']), owners: names.min(1).refine(list => !list.slice(1).includes('@machine')), lane: z.enum(['A', 'B']) }),
  base.extend({ record: z.enum(['none', 'unread']) }),
]);
export type Ownership = z.infer<typeof statement>;
export type OwnershipRead = { statement: Ownership; current(): boolean };
export type OwnershipGroup = { held: ReadonlyMap<string, OwnershipRead>; otherStores: boolean };
type PendingGroup = {
  sessions: ReadonlySet<string>; id: string; timer: NodeJS.Timeout;
  resolve(answer: OwnershipGroup | null): void;
};
type Pending = {
  session: string; id: string; timer: NodeJS.Timeout;
  promise: Promise<OwnershipRead | null>; resolve(answer: OwnershipRead | null): void;
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export class OwnershipReads {
  readonly #waiting = new Map<string, Pending>();
  #sent?: Pending;
  #group?: PendingGroup;
  #epoch = 0;

  constructor(private readonly current: (session: string) => boolean, private readonly send: (frame: object) => void) {}

  ask(session: string, afterPacking = false): Promise<OwnershipRead | null> {
    if (!UUID.test(session) || !this.current(session)) return Promise.resolve(null);
    // A queued request has not reached disk yet. One already sent can
    // predate this caller's pack, so it cannot be the check at the send.
    const found = [...this.#waiting.values()].find(p => p.session === session && (!afterPacking || p !== this.#sent));
    if (found) return found.promise;
    let resolve!: Pending['resolve'];
    const promise = new Promise<OwnershipRead | null>(done => { resolve = done; });
    const id = randomUUID();
    const timer = setTimeout(() => this.#finish(id, null), 240).unref(); // includes time behind another ask
    this.#waiting.set(id, { session, id, timer, promise, resolve });
    this.#pump();
    return promise;
  }

  // Search prefilter only: no queue and no sharing with the checks before reading or sending.
  askMany(sessions: readonly string[]): Promise<OwnershipGroup | null> {
    if (this.#group || !Array.isArray(sessions) || sessions.length < 1 || sessions.length > 1000) return Promise.resolve(null);
    const asked = new Set<string>(sessions);
    if (asked.size !== sessions.length) return Promise.resolve(null);
    for (const session of asked) {
      if (typeof session !== 'string' || !UUID.test(session) || !this.current(session)) return Promise.resolve(null);
    }
    return new Promise(resolve => {
      const id = randomUUID();
      const timer = setTimeout(() => this.#finishGroup(null), 5000).unref();
      this.#group = { sessions: asked, id, timer, resolve };
      this.send({ t: 'ownerships?', sessions, id });
    });
  }

  answer({ t, id, ...answer }: Frame): void {
    if (t === 'ownerships') {
      if (this.#group && id === this.#group.id) this.#finishGroup(this.#readGroup(this.#group.sessions, answer));
      return;
    }
    const pending = this.#sent;
    if (!pending || t !== 'ownership' || id !== pending.id) return;
    const { session, ...body } = answer;
    this.#finish(pending.id, session === pending.session ? this.#read(pending.session, body) : null);
  }

  reset(): void {
    this.#epoch++;
    this.#finishGroup(null);
    for (const pending of this.#waiting.values()) {
      clearTimeout(pending.timer);
      pending.resolve(null);
    }
    this.#waiting.clear();
    this.#sent = undefined;
  }

  #read(session: string, body: unknown): OwnershipRead | null {
    const parsed = statement.safeParse(body);
    const epoch = this.#epoch;
    const current = () => this.#epoch === epoch && this.current(session);
    return parsed.success && current() ? { statement: parsed.data, current } : null;
  }

  #readGroup(sessions: ReadonlySet<string>, answer: Record<string, unknown>): OwnershipGroup | null {
    const { held, otherStores } = answer;
    if (Object.keys(answer).length !== 2 || typeof otherStores !== 'boolean' || !held || typeof held !== 'object' || Array.isArray(held)) return null;
    const entries = Object.entries(held);
    if (entries.length !== sessions.size) return null;
    const reads = new Map<string, OwnershipRead>();
    for (const [session, body] of entries) {
      if (!sessions.has(session)) return null;
      const read = this.#read(session, body);
      if (!read) return null;
      reads.set(session, read);
    }
    return { held: reads, otherStores };
  }

  #finishGroup(answer: OwnershipGroup | null): void {
    const group = this.#group;
    if (!group) return;
    this.#group = undefined;
    clearTimeout(group.timer);
    group.resolve(answer);
  }

  #finish(id: string, answer: OwnershipRead | null): void {
    const pending = this.#waiting.get(id);
    if (!pending) return;
    this.#waiting.delete(id);
    if (this.#sent === pending) this.#sent = undefined;
    clearTimeout(pending.timer);
    pending.resolve(answer);
    this.#pump();
  }

  #pump(): void {
    if (this.#sent) return;
    const pending = this.#waiting.values().next().value;
    if (!pending) return;
    const { session, id } = pending;
    if (!this.current(session)) return this.#finish(id, null);
    this.#sent = pending;
    this.send({ t: 'ownership?', session, id });
  }
}
