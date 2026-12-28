// The copy this Mac keeps on its disk of a recent conversation on another machine (RW5; docs/doperpowers/specs/
// 2026-12-29-rw5-saved-report.md): the second user of what is kept (../keep/), whose rule says of which session there may
// be one and what takes it away. A window hands over the conversation as it draws it, reduced to what a copy may hold; main
// holds it to that same table (`savedOf`, @shared/sessions/saved), and writes, bounds and gives back.
//
// - A copy is only ever a copy: no lane reads one here, and the window draws it apart from the session's own transcript.
// - Written as soon as one is handed over, then at most once in WRITE_EVERY_MS for a session, with the latest; what is
//   still waiting is written at `stop`. Never for a session nothing may be kept of: it waits in memory for the word that
//   it may, and is let go with it.
// - Whatever may be kept is what it was handed over under: a mark that moved since makes the write come to nothing.
import { isAddress, bareOf, machineOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import type { EventPayload, CommandName } from '@shared/ipc/schema';
import { SessionEventSchema, type SessionEvent } from '@shared/graph/events';
import { SAVED_BYTES, savedOf } from '@shared/sessions/saved';
import type { MainHandler } from '../ipc/router';
import type { Kept, KeptHeader, KeptUnder } from '../keep';
import type { KeptLists } from './kept';

const KIND = 'copy';
/** The most of them, by how many and by their bytes together; the one written longest ago goes first. */
export const COPIES = 30;
export const COPIES_BYTES = 4 * 1024 * 1024;
export const WRITE_EVERY_MS = 60_000;

export interface SavedCopiesDeps {
  kept: Kept;
  local: MachineRef;
  /** The machines' lists as they are now. */
  lists(): KeptLists & { /** Whether they give the session to somebody else. */ othersIs(machine: MachineRef, session: string): boolean };
  register<N extends Extract<CommandName, 'remote.saved' | 'remote.save'>>(name: N, handler: MainHandler<N>): void;
  emit(name: 'remote.unsaved', payload: EventPayload<'remote.unsaved'>): void;
  now(): number;
  log(line: string): void;
  most?: { copies: number; bytes: number };
}

export interface SavedCopies {
  /** The machines' lists changed. */
  refresh(): void;
  /** Writes what waits to be. */
  stop(): Promise<void>;
}

type Handed = { asOf: string; text: string };
type One = { machine: MachineRef; session: string; lane: 'A' | 'B'; handed: Handed | null; under: KeptUnder | null; wroteAt: number; timer: ReturnType<typeof setTimeout> | null; unfollow: (() => void) | null };
type Copy = { v: 1; asOf: string; events: unknown[] };

export function createSavedCopies(deps: SavedCopiesDeps): SavedCopies {
  const { kept, now, log } = deps;
  const { store } = kept;
  const most = deps.most ?? { copies: COPIES, bytes: COPIES_BYTES };
  const sessions = new Map<string, One>(); // those a window handed a copy of in this run, by address
  let stopped = false;

  const elsewhere = (of: string) => (isAddress(of) && machineOf(of) !== deps.local ? { machine: machineOf(of), session: bareOf(of) } : null);
  const mine = (header: KeptHeader) => header.kind === KIND;
  const isOf = (header: KeptHeader, at: { machine: MachineRef; session: string }) => mine(header) && header.machine === at.machine && header.session === at.session;
  const addressIn = ({ machine, session }: { machine: MachineRef; session: string }) => `${machine}/${session}`;

  function forget(of: string): void {
    const one = sessions.get(of);
    if (one === undefined) return;
    if (one.timer !== null) clearTimeout(one.timer);
    one.unfollow?.();
    sessions.delete(of);
  }

  // ---- Written ----------------------------------------------------------------------------------------------------------

  function save(of: string, lane: 'A' | 'B', handed: Handed): void {
    const at = elsewhere(of);
    if (at === null || stopped) return;
    let one = sessions.get(of);
    if (one === undefined || one.lane !== lane) {
      forget(of);
      one = { ...at, lane, handed: null, under: null, wroteAt: -Infinity, timer: null, unfollow: null };
      sessions.set(of, one);
    }
    one.handed = handed;
    one.under = kept.under(at.machine, at.session);
    // its machine is asked whose it is until something is kept of it, which asks from then on (../keep/index.ts)
    if (one.under === null) one.unfollow ??= kept.follow({ ...at, lane });
    due(of, one);
  }

  function due(of: string, one: One): void {
    if (one.timer !== null || one.handed === null || one.under === null) return;
    one.timer = setTimeout(() => void write(of, one), Math.max(0, one.wroteAt + WRITE_EVERY_MS - now()));
    one.timer.unref?.();
  }

  async function write(of: string, one: One): Promise<void> {
    const { handed, under } = one;
    if (one.timer !== null) clearTimeout(one.timer);
    one.timer = null;
    if (handed === null || under === null) return;
    one.handed = null;
    one.wroteAt = now();
    const value = valueOf(handed);
    if (value === null) return log(`a copy of ${of} was not of its shape`);
    const { machine, session, lane } = one;
    if (!(await store.put({ kind: KIND, machine, session, lane, id: '' }, under, value))) return;
    one.unfollow?.();
    one.unfollow = null;
    await bound(one);
  }

  /** What is written: each event held to the table again, and to the schema, which says the values a field can have. */
  function valueOf({ asOf, text }: Handed): Uint8Array | null {
    try {
      const events = eventsOf(JSON.parse(text) as unknown[]).filter((event) => SessionEventSchema.safeParse(event).success);
      const value = new TextEncoder().encode(JSON.stringify({ v: 1, asOf: new Date(asOf).toISOString(), events } satisfies Copy));
      return value.byteLength > SAVED_BYTES + 1024 ? null : value;
    } catch {
      return null;
    }
  }

  async function bound(just: One): Promise<void> {
    const copies = (await store.headers()).filter(mine).sort((a, b) => a.at - b.at);
    let bytes = copies.reduce((sum, header) => sum + header.bytes, 0);
    let count = copies.length;
    for (const oldest of copies) {
      if (count <= most.copies && bytes <= most.bytes) return;
      if (isOf(oldest, just)) continue;
      await store.drop((header) => isOf(header, oldest));
      bytes -= oldest.bytes;
      count -= 1;
    }
  }

  // ---- Read -------------------------------------------------------------------------------------------------------------

  /** Whose copy it is, known: nothing is shown to anyone else, whom this Mac's own files say without a network. */
  const known = (binding: string): Promise<boolean> =>
    new Promise((resolve) => {
      const is = kept.mine(binding);
      if (is !== null) return resolve(is);
      const off = kept.onChange(() => {
        const is = kept.mine(binding);
        if (is === null) return;
        off();
        resolve(is);
      });
    });

  async function read(of: string): Promise<Handed | null> {
    const at = elsewhere(of);
    if (at === null) return null;
    const header = (await store.headers()).find((one) => isOf(one, at)); // the Keychain is asked only where there is one
    if (header === undefined || !(await known(header.binding)) || kept.stands(header) === 'no' || gone(header, deps.lists())) return null;
    const found = await store.read(header);
    if (found.is !== 'held') return null;
    const copy = copyIn(found.value);
    if (copy === null) {
      await store.drop((one) => isOf(one, at));
      return null;
    }
    // read again as the Keychain may have waited for the person: a "no" meanwhile is a no
    return kept.mine(found.header.binding) === true && kept.stands(found.header) !== 'no' ? copy : null;
  }

  // ---- Taken away --------------------------------------------------------------------------------------------------------

  const gone = ({ machine, session }: KeptHeader, lists: ReturnType<SavedCopiesDeps['lists']>) => lists.movedFrom(machine, session) || lists.othersIs(machine, session);
  async function refresh(): Promise<void> {
    const lists = deps.lists();
    const lost = (await store.headers()).filter((header) => mine(header) && gone(header, lists));
    if (lost.length === 0) return;
    await store.drop((header) => lost.some((one) => isOf(header, one)));
    for (const header of lost) wentAway(header);
  }
  function wentAway(header: KeptHeader): void {
    const of = addressIn(header);
    forget(of);
    deps.emit('remote.unsaved', { of });
  }

  const offs = [
    kept.onLost((header) => void (mine(header) && wentAway(header))),
    kept.onCleared(() => {
      for (const of of [...sessions.keys()]) forget(of);
      deps.emit('remote.unsaved', { of: null });
    }),
    // what waited for its machine's word that it may be kept: only of a session none was handed over for under another word
    kept.onChange(() => {
      for (const [of, one] of sessions) {
        if (one.handed === null || one.under !== null) continue;
        one.under = kept.under(one.machine, one.session);
        due(of, one);
      }
    }),
  ];
  deps.register('remote.save', ({ of, lane, asOf, text }) => save(of, lane, { asOf, text }));
  deps.register('remote.saved', async ({ of }) => ({ copy: await read(of) }));

  return {
    refresh: () => void refresh().catch((error: Error) => log(`the copies could not be looked through: ${error.message}`)),
    async stop() {
      stopped = true;
      await Promise.all([...sessions].map(([of, one]) => write(of, one)));
      for (const of of [...sessions.keys()]) forget(of);
      offs.forEach((off) => off());
    },
  };
}

const eventsOf = (values: readonly unknown[]): SessionEvent[] =>
  values.flatMap((value) => {
    try {
      return savedOf(value as SessionEvent) ?? [];
    } catch {
      return []; // of no event's shape
    }
  });

/** What a file holds, by the table of the build that reads it; null for what this build can't read. */
function copyIn(value: Buffer): Handed | null {
  try {
    const copy = JSON.parse(value.toString('utf8')) as Partial<Copy>;
    if (copy.v !== 1 || typeof copy.asOf !== 'string' || !Array.isArray(copy.events)) return null;
    return { asOf: copy.asOf, text: JSON.stringify(eventsOf(copy.events)) };
  } catch {
    return null;
  }
}
