// RW11 H3 (docs/doperpowers/specs/2026-12-30-rw11-h3-enrollment-design.md, "Removal"): the one place that hears of every
// other machine the org removed or enrolled again, and tells each store that keeps something of one.
//
// It walks the verified chain, so this Mac learns the same after a month away as at once, and a removal is one even when
// a later state lists the machine again. Every store has a mark of its own, the last state it was told up to, which it
// moves in the same write as what it clears: one that couldn't is told again, no other is, and nothing made since is
// cleared for a removal it was told of already. The mark moves only with something to tell (or to remember of the
// certified machines): walking the same quiet states again tells nothing.
//
// A machine a delegation certified is in no state's list. The mark carries those as last seen, and one is removed once
// the head lists its delegation no more; a certificate that lapsed, or was retired, is not a removal.
//
// A new store of what this Mac keeps of other machines joins with `departures.add`, or in a window with
// src/renderer/src/lib/departures.ts.
import { certificateViews, stateHash, type OrgState } from '../../../apps/org-protocol/src/index.ts';
import { hasNews, readMark, type Departure, type DepartureMark, type Departures } from '@shared/machine/departures';
import type { MachineRef } from '@shared/machine/ref';
import type { OrgSession, SignedIn } from '../org/session';

export { readMark };
export type { Departures };
export type Mark = DepartureMark;

/** What the walk reads: the chain from genesis, the states recoveries rewound away, and the certified machines that stand at its head. */
export type Line = { chain: readonly OrgState[]; superseded: readonly OrgState[]; standing: Mark['certified'] };

export interface DepartureStore {
  /** Said in the log. */
  readonly name: string;
  /** null: none, or one that doesn't read. */
  mark(): Mark | null | Promise<Mark | null>;
  /** Clears what it keeps of `told` and writes `mark`, in one write. It throws when that isn't written. */
  tell(told: Departures, mark: Mark): Promise<void> | void;
}

/** What became of every other machine since `mark`, and the mark that says it was told. */
export async function walk(mark: Mark | null, line: Line, local: string): Promise<{ told: Departures; mark: Mark }> {
  const head = line.chain.at(-1)!;
  const certified = { ...line.standing };
  delete certified[local];
  const next = { version: head.version, hash: await stateHash(head), certified };
  const told = new Map<string, Departure>();
  const from = mark === null ? null : await lastShared(mark, line);
  if (mark === null || from === null) return { told, mark: next };
  for (let at = from; at + 1 < line.chain.length; at += 1) {
    const after = new Map(line.chain[at + 1].machines.map((m) => [m.ref, m]));
    for (const { ref, name, pub } of line.chain[at].machines) {
      if (ref === local) continue;
      const now = after.get(ref);
      if (now === undefined) told.set(ref, { is: 'removed', name });
      else if (now.pub !== pub && told.get(ref)?.is !== 'removed') told.set(ref, { is: 'enrolled', name: now.name });
    }
  }
  for (const [ref, was] of Object.entries(mark.certified)) {
    if (ref === local || certified[ref] !== undefined || head.machines.some((m) => m.ref === ref)) continue;
    if (head.delegations.some((d) => d.id === was.delegation)) certified[ref] = was;
    else told.set(ref, { is: 'removed', name: was.name });
  }
  return { told, mark: next };
}

/** Where on the chain the walk begins: the marked state, or the last one its line has in common with the chain. null: it is nowhere. */
async function lastShared(mark: Mark, { chain, superseded }: Line): Promise<number | null> {
  let { version, hash } = mark;
  for (;;) {
    const at = chain.findIndex((s) => s.version === version);
    if (at !== -1 && (await stateHash(chain[at])) === hash) return at;
    let before: OrgState | null = null;
    for (const s of superseded) if (s.version === version && (await stateHash(s)) === hash) before = s;
    if (before === null || before.prev === null) return null;
    version -= 1;
    hash = before.prev;
  }
}

async function lineOf({ view }: SignedIn, now: Date): Promise<Line> {
  const chain = view.since(0).states.map((s) => s.state);
  const superseded = (view.superseded?.() ?? []).map((s) => s.state);
  const standing: Mark['certified'] = {};
  for (const { ref, name, delegation, state } of await certificateViews(chain.at(-1)!, view.certificates(), now)) if (state === 'live') standing[ref] = { delegation, name };
  return { chain, superseded, standing };
}

export interface MachineDepartures {
  /** Told now of what it missed, and at every change from here on. */
  add(store: DepartureStore): void;
  /** For a store a window holds: what it is to be told since `mark`; null while nobody is signed in. */
  since(mark: unknown): Promise<{ told: Record<string, Departure>; mark: Mark } | null>;
  /** The org's state changed: a window's stores have to ask. */
  onMoved(listener: () => void): () => void;
  /** Everything asked for so far is told (tests). */
  settled(): Promise<void>;
  close(): void;
}

export function createDepartures(deps: { session: OrgSession; local: MachineRef; log(line: string): void; now?(): number }): MachineDepartures {
  const stores: DepartureStore[] = [];
  const listeners = new Set<() => void>();
  let closed = false;
  let queue: Promise<void> = Promise.resolve();

  const read = async () => {
    const signedIn = deps.session.current();
    return signedIn === null ? null : lineOf(signedIn, new Date((deps.now ?? Date.now)()));
  };
  const ask = (told: () => readonly DepartureStore[]) => {
    queue = queue.then(async () => {
      if (closed) return;
      try {
        const line = await read();
        if (line === null) return;
        for (const store of told()) await one(store, line);
      } catch (error) {
        deps.log(`the org's machines could not be read: ${(error as Error).message}`);
      }
    });
  };
  async function one(store: DepartureStore, line: Line): Promise<void> {
    try {
      const mark = await store.mark();
      const next = await walk(mark, line, deps.local);
      if (closed || !hasNews(mark, next.told, next.mark)) return;
      await store.tell(next.told, next.mark);
      for (const [ref, { is }] of next.told) deps.log(`${store.name}: ${ref} was ${is === 'removed' ? 'removed' : 'enrolled again'}`);
    } catch (error) {
      deps.log(`${store.name} could not be told what became of the org's machines, and is told again: ${(error as Error).message}`);
    }
  }
  const off = deps.session.onChanged(() => {
    ask(() => stores);
    for (const listener of [...listeners]) listener();
  });

  return {
    add(store) {
      stores.push(store);
      ask(() => [store]);
    },
    async since(mark) {
      const line = await read();
      if (line === null) return null;
      const next = await walk(readMark(mark), line, deps.local);
      return { told: Object.fromEntries(next.told), mark: next.mark };
    },
    onMoved(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    settled: () => queue,
    close() {
      closed = true;
      off();
    },
  };
}
