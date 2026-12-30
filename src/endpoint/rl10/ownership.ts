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
  base.extend({ record: z.enum(['final', 'provisional']), owners: names, lane: z.enum(['A','B']) }),
  base.extend({ record: z.enum(['none', 'unread']) }),
]);
export type Ownership = z.infer<typeof statement>;
export type OwnershipRead = { statement: Ownership; current(): boolean };
type Pending = {
  session: string; id: string; timer: NodeJS.Timeout;
  promise: Promise<OwnershipRead | null>; resolve(answer: OwnershipRead | null): void;
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export class OwnershipReads {
  readonly #waiting = new Map<string, Pending>();
  #sent?: Pending;
  #epoch = 0;

  constructor(private readonly current: (session: string) => boolean, private readonly send: (frame: object) => void) {}

  ask(session: string): Promise<OwnershipRead | null> {
    if (!UUID.test(session) || !this.current(session)) return Promise.resolve(null);
    const found = this.#waiting.get(session);
    if (found) return found.promise;
    let resolve!: Pending['resolve'];
    const promise = new Promise<OwnershipRead | null>(done => { resolve = done; });
    const timer = setTimeout(() => this.#finish(session, null), 240).unref(); // includes time behind another ask
    this.#waiting.set(session, { session, id: randomUUID(), timer, promise, resolve });
    this.#pump();
    return promise;
  }

  answer({ t, id, session, ...body }: Frame): void {
    const pending = this.#sent;
    if (!pending || t !== 'ownership' || id !== pending.id) return;
    const parsed = statement.safeParse(body);
    const epoch = this.#epoch;
    const current = () => this.#epoch === epoch && this.current(pending.session);
    this.#finish(pending.session, session === pending.session && parsed.success && current() ? { statement: parsed.data, current } : null);
  }

  reset(): void {
    this.#epoch++;
    for (const pending of this.#waiting.values()) {
      clearTimeout(pending.timer);
      pending.resolve(null);
    }
    this.#waiting.clear();
    this.#sent = undefined;
  }

  #finish(session: string, answer: OwnershipRead | null): void {
    const pending = this.#waiting.get(session);
    if (!pending) return;
    this.#waiting.delete(session);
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
    if (!this.current(session)) return this.#finish(session, null);
    this.#sent = pending;
    this.send({ t: 'ownership?', session, id });
  }
}
