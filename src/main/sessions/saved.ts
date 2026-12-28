// The copy this Mac keeps on its disk of a recent conversation on another machine (RW5; docs/doperpowers/specs/
// 2026-12-29-rw5-saved-report.md): the second user of what is kept (../keep/), whose rule says of which session there may
// be one and what takes it away. A window hands over the conversation as it draws it, reduced to what a copy may hold; main
// holds it to that same table (@shared/sessions/saved), and writes, bounds and gives back.
//
// - A copy is only ever a copy: no lane reads one here, and the window draws it apart from the session's own transcript.
// - What may be kept is what was read while it might: a window asks what a session's copy would be kept under (`stampOf`: a
//   word for whose the session is, who is signed in and its machine's keys) before it reads, names that as it hands
//   over, and is refused where it is not so any more. The store looks at the same once more as the file lands. So nothing is
//   ever held here for a permission that may come.
// - Written as soon as one is handed over, then at most once in WRITE_EVERY_MS for a session, one at a time and with the
//   latest; what is still waiting is written at `stop`.
// - What takes one away is heard here for what a window was given too (`given`), whether or not its file is still there, and
//   told to the windows before the disk is seen to.
import { createHash } from 'node:crypto';
import { isAddress, bareOf, machineOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import type { CommandName, CommandOutput, EventPayload } from '@shared/ipc/schema';
import { SessionEventSchema } from '@shared/graph/events';
import { SAVED_BYTES, savedAll } from '@shared/sessions/saved';
import type { MainHandler } from '../ipc/router';
import type { Kept, KeptHeader, KeptUnder } from '../keep';

const KIND = 'copy';
/** The most of them, by how many and by their bytes together; the one written longest ago goes first. */
export const COPIES = 30;
export const COPIES_BYTES = 4 * 1024 * 1024;
export const WRITE_EVERY_MS = 60_000;
/** The most sessions held for what windows ask of them; one asked about longest ago is let go. */
const SESSIONS = 100;

export interface SavedCopiesDeps {
  kept: Kept;
  local: MachineRef;
  /** The machines' lists as they are now. */
  lists(): SavedLists;
  /** Once what the lists were, as this Mac kept them, is read for whoever is signed in. */
  listed(): Promise<void>;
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
export interface SavedLists {
  /** Whether they have the session on another machine, and not on this one. */
  movedFrom(machine: MachineRef, session: string): boolean;
  /** Whether they give it to somebody else, or to others too. */
  notAlone(machine: MachineRef, session: string): boolean;
}

export interface SavedCopies {
  /** The machines' lists changed. */
  refresh(): void;
  /** Writes what waits to be. */
  stop(): Promise<void>;
}

type At = { machine: MachineRef; session: string };
type Copy = NonNullable<CommandOutput<'remote.saved'>['copy']>;
/** A file. What is read of one is held to the table as it is then, but the file isn't: a table that names less takes the next `v`, and those before it are deleted as they are read. */
type Written = { v: 1; asOf: string; place: Copy['place']; events: unknown[] };
type Handed = { copy: Copy; stamp: string; under: KeptUnder };
/** A session some window asked about. `stamp`: as the windows were told last. */
type One = At & { lane: 'A' | 'B'; stamp: string | null; handed: Handed | null; wroteAt: number; timer: ReturnType<typeof setTimeout> | null; writing: Promise<void> | null; unfollow: (() => void) | null };

export function createSavedCopies(deps: SavedCopiesDeps): SavedCopies {
  const { kept, now, log } = deps;
  const { store } = kept;
  const most = deps.most ?? { copies: COPIES, bytes: COPIES_BYTES };
  const sessions = new Map<string, One>(); // by address, the one asked about longest ago first
  const given = new Map<string, { header: KeptHeader; unfollow(): void }>(); // what windows were given in this run, which they may still draw
  /** How often all of it was cleared, and by address, how often a copy was taken away: what was read before is under none of what stands after. */
  let era = 0;
  const taken = new Map<string, number>();
  /** What windows asked about in this run: as which lane, and whether the lists bar it, as far as that was acted on. */
  const heard = new Map<string, { lane: 'A' | 'B'; barred: boolean }>();
  let bounding: Promise<void> = Promise.resolve();
  let stopped = false;

  const elsewhere = (of: string): At | null => (isAddress(of) && machineOf(of) !== deps.local ? { machine: machineOf(of), session: bareOf(of) } : null);
  const mine = (header: KeptHeader) => header.kind === KIND;
  const isOf = (header: KeptHeader, at: At) => mine(header) && header.machine === at.machine && header.session === at.session;
  const addressIn = ({ machine, session }: At) => `${machine}/${session}`;
  const barred = ({ machine, session }: At, lists: SavedLists) => lists.movedFrom(machine, session) || lists.notAlone(machine, session);

  // ---- What a copy may be kept under -------------------------------------------------------------------------------------

  const underOf = (at: At, lists = deps.lists()): KeptUnder | null => (barred(at, lists) ? null : kept.under(at.machine, at.session));
  const stampOf = (at: At, under: KeptUnder | null) => (under === null ? null : createHash('sha256').update(JSON.stringify([era, taken.get(addressIn(at)) ?? 0, under.mark, under.binding])).digest('base64url'));

  function asked(of: string, lane: 'A' | 'B'): string | null {
    const at = elsewhere(of);
    if (at === null || stopped) return null;
    const one: One = sessions.get(of) ?? { ...at, lane, stamp: null, handed: null, wroteAt: -Infinity, timer: null, writing: null, unfollow: null };
    if (one.lane !== lane) {
      one.unfollow?.();
      Object.assign(one, { lane, unfollow: null });
    }
    sessions.delete(of);
    sessions.set(of, one);
    heard.set(of, { lane, barred: heard.get(of)?.barred ?? false });
    // its machine is asked whose it is until something is kept of it, which asks from then on (../keep/index.ts)
    one.unfollow ??= kept.follow({ ...at, lane });
    for (const [oldest, other] of sessions) {
      if (sessions.size <= SESSIONS) break;
      if (other.handed !== null || other.writing !== null) continue;
      other.unfollow?.();
      sessions.delete(oldest);
    }
    tell(); // the other windows too
    return one.stamp;
  }

  function tell(): void {
    if (sessions.size === 0) return;
    const lists = deps.lists();
    for (const [of, one] of sessions) {
      const stamp = stampOf(one, underOf(one, lists));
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
    const lane = heard.get(of)?.lane;
    if (lane === undefined) return;
    if (!sessions.has(of)) asked(of, lane); // let go for others while a window had it open
    const one = sessions.get(of);
    if (one === undefined || stopped) return;
    const under = underOf(one);
    if (under === null || stampOf(one, under) !== stamp) return;
    one.handed = { copy: { ...copy, asOf: new Date(Math.min(Date.parse(copy.asOf), deps.heardAt(one.machine) ?? Infinity)).toISOString() }, stamp, under };
    due(of, one);
  }

  function due(of: string, one: One): void {
    if (one.handed === null || one.timer !== null || one.writing !== null || stopped) return;
    one.timer = setTimeout(() => {
      one.timer = null;
      one.writing = write(of, one).finally(() => {
        one.writing = null;
        due(of, one);
      });
    }, Math.max(0, one.wroteAt + WRITE_EVERY_MS - now()));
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
    const still = () => stampOf(one, underOf(one)) === handed.stamp;
    if (value === 'none') {
      if (still()) await store.drop((header) => isOf(header, one)); // it has no conversation any more
      return;
    }
    if (!(await store.put({ kind: KIND, machine, session, lane, id: '' }, handed.under, value, still))) return;
    one.unfollow?.();
    one.unfollow = null;
    await (bounding = bounding.then(bound));
  }

  /** What is written: each event held to the table again, and to the schema, which says the values a field can have. */
  function valueOf({ asOf, place, text }: Copy): Uint8Array | 'none' | null {
    try {
      const given = JSON.parse(text) as unknown[];
      if (given.length === 0) return 'none';
      const events = savedAll(given).filter((event) => SessionEventSchema.safeParse(event).success);
      const value = new TextEncoder().encode(JSON.stringify({ v: 1, asOf, place, events } satisfies Written));
      return events.length === 0 || value.byteLength > SAVED_BYTES + 1024 ? null : value;
    } catch {
      return null;
    }
  }

  /** The oldest go. One on a screen stays there: what takes it away is heard for it without its file. */
  async function bound(): Promise<void> {
    const copies = (await store.headers()).filter(mine).sort((a, b) => a.at - b.at);
    let bytes = copies.reduce((sum, header) => sum + header.bytes, 0);
    let count = copies.length;
    for (const oldest of copies) {
      if (count <= most.copies && bytes <= most.bytes) return;
      await store.drop((header) => isOf(header, oldest) && header.at === oldest.at);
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
    if (header === undefined || !(await known(header.binding))) return null;
    const from = `${era} ${taken.get(of) ?? 0}`;
    if (!heard.has(of)) heard.set(of, { lane: header.lane, barred: false });
    await deps.listed();
    // asked again once it is open, as the Keychain may have waited for the person: a "no" meanwhile is a no
    const may = (one: KeptHeader) => `${era} ${taken.get(of) ?? 0}` === from && kept.mine(one.binding) === true && kept.stands(one) !== 'no' && !barred(at, deps.lists());
    if (!may(header)) return null;
    const found = await store.read(header);
    if (found.is !== 'held') return null;
    const copy = copyIn(found.value);
    if (copy === null) {
      await store.drop((one) => isOf(one, at));
      return null;
    }
    if (!may(found.header)) return null;
    given.get(of)?.unfollow();
    given.set(of, { header: found.header, unfollow: kept.follow({ ...at, lane: found.header.lane }) });
    return copy;
  }

  // ---- Taken away --------------------------------------------------------------------------------------------------------

  function takeAway(of: string): void {
    taken.set(of, (taken.get(of) ?? 0) + 1);
    const one = sessions.get(of);
    if (one !== undefined) letGo(one);
    given.get(of)?.unfollow();
    given.delete(of);
    deps.emit('remote.unsaved', { of });
  }

  async function refresh(): Promise<void> {
    const [lists, at] = [deps.lists(), now()];
    for (const [of, one] of heard) {
      const was = one.barred;
      one.barred = barred(elsewhere(of)!, lists);
      if (one.barred && !was) takeAway(of);
    }
    tell();
    // by these lists, whatever they are once the store gets to it: what was there under them goes
    await store.drop((header) => mine(header) && header.at <= at && barred(header, lists));
  }

  const offs = [
    kept.onLost((header) => void (mine(header) && takeAway(addressIn(header)))),
    kept.onCleared(() => {
      era += 1;
      for (const [of, one] of sessions) {
        letGo(one);
        one.unfollow?.();
        if (one.stamp !== null) deps.emit('remote.kept', { of, under: null });
      }
      for (const { unfollow } of given.values()) unfollow();
      for (const of of [sessions, given, taken, heard]) of.clear();
      deps.emit('remote.unsaved', { of: null });
    }),
    kept.onChange(() => {
      for (const [of, { header }] of given) if (kept.stands(header) === 'no') takeAway(of);
      tell();
    }),
  ];
  deps.register('remote.keeps', ({ of, lane }) => ({ under: asked(of, lane) }));
  deps.register('remote.save', ({ of, under, ...copy }) => save(of, under, copy));
  deps.register('remote.saved', async ({ of }) => ({ copy: await read(of) }));

  return {
    refresh: () => void refresh().catch((error: Error) => log(`the copies could not be looked through: ${error.message}`)),
    async stop() {
      stopped = true;
      await Promise.all(
        [...sessions].map(async ([of, one]) => {
          if (one.timer !== null) clearTimeout(one.timer);
          one.timer = null;
          await one.writing;
          await write(of, one);
        }),
      );
      for (const { unfollow } of [...sessions.values(), ...given.values()]) unfollow?.();
      offs.forEach((off) => off());
    },
  };
}

/** What a file holds, by the table of the build that reads it; null for what this build can't read. */
function copyIn(value: Buffer): Copy | null {
  try {
    const copy = JSON.parse(value.toString('utf8')) as Partial<Written>;
    if (copy.v !== 1 || typeof copy.asOf !== 'string' || !Array.isArray(copy.events)) return null;
    const { anchor, within } = copy.place ?? {};
    const place = typeof anchor === 'string' && typeof within === 'number' ? { anchor, within } : null;
    return { asOf: copy.asOf, place, text: JSON.stringify(savedAll(copy.events)) };
  } catch {
    return null;
  }
}
