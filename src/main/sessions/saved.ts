// The copy this Mac keeps on its disk of a recent conversation on another machine (RW5; docs/doperpowers/specs/
// 2026-12-29-rw5-saved-report.md): the second user of what is kept (../keep/), whose rule says of which session there may
// be one and what takes it away. A window hands over the conversation as it draws it, reduced to what a copy may hold; main
// holds it to that same table (`savedOf`, @shared/sessions/saved), and writes, bounds and gives back.
//
// - A copy is only ever a copy: no lane reads one here, and the window draws it apart from the session's own transcript.
// - What may be kept is what was read while it might: a window asks what a session's copy would be kept under (`stampOf`: a
//   word for whose the session is, who is signed in and its machine's keys) before it reads, names that as it hands
//   over, and is refused where it is not so any more. The store looks at the same once more as the file lands. So nothing is
//   ever held here for a permission that may come.
// - Written as soon as one is handed over, then at most once in WRITE_EVERY_MS for a session, with the latest; what is
//   still waiting is written at `stop`.
import { createHash } from 'node:crypto';
import { isAddress, bareOf, machineOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import type { CommandName, CommandOutput, EventPayload } from '@shared/ipc/schema';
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
  register<N extends Extract<CommandName, 'remote.saved' | 'remote.keeps' | 'remote.save'>>(name: N, handler: MainHandler<N>): void;
  emit<N extends 'remote.unsaved' | 'remote.kept'>(name: N, payload: EventPayload<N>): void;
  /** When the machine was last heard; null: not in this run. A window's clock runs on through a sleep. */
  heardAt(machine: MachineRef): number | null;
  /** Whether main's memory still has the session as it was let go (./kept.ts), which is all of it. */
  remembered(machine: MachineRef, session: string): boolean;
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

type Copy = NonNullable<CommandOutput<'remote.saved'>['copy']>;
/** A file. What is read of one is held to the table as it is then, but the file isn't: a table that names less takes the next `v`, and those before it are deleted as they are read. */
type Written = { v: 1; asOf: string; place: Copy['place']; events: unknown[] };
/** A session some window asked about. `stamp`: as the windows were told last. */
type One = { machine: MachineRef; session: string; lane: 'A' | 'B'; stamp: string | null; handed: { copy: Copy; under: KeptUnder } | null; wroteAt: number; timer: ReturnType<typeof setTimeout> | null; unfollow: (() => void) | null };

export function createSavedCopies(deps: SavedCopiesDeps): SavedCopies {
  const { kept, now, log } = deps;
  const { store } = kept;
  const most = deps.most ?? { copies: COPIES, bytes: COPIES_BYTES };
  const sessions = new Map<string, One>(); // by address
  const given = new Set<string>(); // those a window was given in this run, which it may still draw
  let era = 0; // what was read before all of it was cleared is of nobody who is here now
  let stopped = false;

  const elsewhere = (of: string) => (isAddress(of) && machineOf(of) !== deps.local ? { machine: machineOf(of), session: bareOf(of) } : null);
  const mine = (header: KeptHeader) => header.kind === KIND;
  const isOf = (header: KeptHeader, at: { machine: MachineRef; session: string }) => mine(header) && header.machine === at.machine && header.session === at.session;
  const addressIn = ({ machine, session }: { machine: MachineRef; session: string }) => `${machine}/${session}`;

  // ---- What a copy may be kept under -------------------------------------------------------------------------------------

  function underOf({ machine, session }: { machine: MachineRef; session: string }, lists = deps.lists()): KeptUnder | null {
    return gone({ machine, session }, lists) ? null : kept.under(machine, session);
  }
  const stampOf = (under: KeptUnder | null) => (under === null ? null : createHash('sha256').update(JSON.stringify([era, under.mark, under.binding])).digest('base64url'));

  function asked(of: string, lane: 'A' | 'B'): string | null {
    const at = elsewhere(of);
    if (at === null || stopped) return null;
    let one = sessions.get(of);
    if (one?.lane !== lane) {
      if (one !== undefined) {
        letGo(one);
        one.unfollow?.();
      }
      sessions.set(of, (one = { ...at, lane, stamp: one?.stamp ?? null, handed: null, wroteAt: one?.wroteAt ?? -Infinity, timer: null, unfollow: null }));
    }
    // its machine is asked whose it is until something is kept of it, which asks from then on (../keep/index.ts)
    one.unfollow ??= kept.follow({ ...at, lane });
    tell(); // the other windows too
    return one.stamp;
  }

  function tell(): void {
    if (sessions.size === 0) return;
    const lists = deps.lists();
    for (const [of, one] of sessions) {
      const stamp = stampOf(underOf(one, lists));
      if (stamp === one.stamp) continue;
      one.stamp = stamp;
      deps.emit('remote.kept', { of, under: stamp });
    }
  }

  /** What waits to be written of it goes. */
  function letGo(one: One): void {
    if (one.timer !== null) clearTimeout(one.timer);
    [one.timer, one.handed] = [null, null];
  }

  // ---- Written ----------------------------------------------------------------------------------------------------------

  function save(of: string, stamp: string, copy: Copy): void {
    const one = sessions.get(of);
    if (one === undefined || stopped) return;
    const under = underOf(one);
    if (under === null || stampOf(under) !== stamp) return;
    const heard = deps.heardAt(one.machine);
    one.handed = { copy: { ...copy, asOf: new Date(Math.min(Date.parse(copy.asOf), heard ?? Infinity)).toISOString() }, under };
    if (one.timer !== null) return;
    one.timer = setTimeout(() => void write(of, one), Math.max(0, one.wroteAt + WRITE_EVERY_MS - now()));
    one.timer.unref?.();
  }

  async function write(of: string, one: One): Promise<void> {
    const { handed } = one;
    letGo(one);
    if (handed === null) return;
    one.wroteAt = now();
    const value = valueOf(handed.copy);
    if (value === null) return log(`a copy of ${of} was not of its shape`);
    const { machine, session, lane } = one;
    if (!(await store.put({ kind: KIND, machine, session, lane, id: '' }, handed.under, value))) return;
    one.unfollow?.();
    one.unfollow = null;
    await bound(one);
  }

  /** What is written: each event held to the table again, and to the schema, which says the values a field can have. */
  function valueOf({ asOf, place, text }: Copy): Uint8Array | null {
    try {
      const events = eventsOf(JSON.parse(text) as unknown[]).filter((event) => SessionEventSchema.safeParse(event).success);
      const value = new TextEncoder().encode(JSON.stringify({ v: 1, asOf, place, events } satisfies Written));
      return value.byteLength > SAVED_BYTES + 1024 ? null : value;
    } catch {
      return null;
    }
  }

  async function bound(just: One): Promise<void> {
    const open = (header: KeptHeader) => Number(given.has(addressIn(header)));
    const copies = (await store.headers()).filter(mine).sort((a, b) => open(a) - open(b) || a.at - b.at);
    let bytes = copies.reduce((sum, header) => sum + header.bytes, 0);
    let count = copies.length;
    for (const oldest of copies) {
      if (count <= most.copies && bytes <= most.bytes) return;
      if (isOf(oldest, just)) continue;
      await store.drop((header) => isOf(header, oldest));
      if (given.has(addressIn(oldest))) wentAway(oldest); // without its file no later "no" would find it on a screen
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

  async function read(of: string): Promise<Copy | null> {
    const at = elsewhere(of);
    if (at === null || deps.remembered(at.machine, at.session)) return null;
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
    if (kept.mine(found.header.binding) !== true || kept.stands(found.header) === 'no') return null;
    given.add(of);
    return copy;
  }

  // ---- Taken away --------------------------------------------------------------------------------------------------------

  function gone({ machine, session }: { machine: MachineRef; session: string }, lists: ReturnType<SavedCopiesDeps['lists']>): boolean {
    return lists.movedFrom(machine, session) || lists.othersIs(machine, session);
  }
  async function refresh(): Promise<void> {
    tell();
    const lists = deps.lists();
    const lost = (await store.headers()).filter((header) => mine(header) && gone(header, lists));
    if (lost.length === 0) return;
    await store.drop((header) => lost.some((one) => isOf(header, one)));
    for (const header of lost) wentAway(header);
  }
  function wentAway(header: KeptHeader): void {
    const of = addressIn(header);
    const one = sessions.get(of);
    if (one !== undefined) letGo(one);
    given.delete(of);
    deps.emit('remote.unsaved', { of });
  }

  const offs = [
    kept.onLost((header) => void (mine(header) && wentAway(header))),
    kept.onCleared(() => {
      era += 1;
      for (const one of sessions.values()) letGo(one);
      given.clear();
      deps.emit('remote.unsaved', { of: null });
      tell();
    }),
    kept.onChange(tell),
  ];
  deps.register('remote.keeps', ({ of, lane }) => ({ under: asked(of, lane) }));
  deps.register('remote.save', ({ of, under, ...copy }) => save(of, under, copy));
  deps.register('remote.saved', async ({ of }) => ({ copy: await read(of) }));

  return {
    refresh: () => void refresh().catch((error: Error) => log(`the copies could not be looked through: ${error.message}`)),
    async stop() {
      stopped = true;
      await Promise.all([...sessions].map(([of, one]) => write(of, one)));
      for (const one of sessions.values()) one.unfollow?.();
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
function copyIn(value: Buffer): Copy | null {
  try {
    const copy = JSON.parse(value.toString('utf8')) as Partial<Written>;
    if (copy.v !== 1 || typeof copy.asOf !== 'string' || !Array.isArray(copy.events)) return null;
    const { anchor, within } = copy.place ?? {};
    const place = typeof anchor === 'string' && typeof within === 'number' ? { anchor, within } : null;
    return { asOf: copy.asOf, place, text: JSON.stringify(eventsOf(copy.events)) };
  } catch {
    return null;
  }
}
