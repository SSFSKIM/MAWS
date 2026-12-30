// What the other machines said of themselves (X12), as this app holds it: docs/doperpowers/specs/2026-12-30-rw11-h1-
// machine-page-design.md, "What is kept here". One record per machine, handed to the windows with its state (MachineState's
// `said`), so that every surface reads the same thing.
//
// - The feed `machine` stands open while a machine that lists it is reached, and each of its events is a whole statement.
//   A statement is live while the feed it is of stands on the channel there is now: a link that shows "up" through a short
//   loss makes none live.
// - A statement is taken only under the person and the machine's keys its channel was opened with (../keep/binding.ts), if
//   they are still those when it arrives, and if it isn't older than the one held from the same start of its mawsd.
// - What it says of the parts is kept over a restart, in `machine-said.json`; what this person may do there never is. What
//   is bound to anyone or any keys but those of now is not shown, and goes; while that can't be told yet it waits, unshown.
// - A loss of the right to know takes what was known before anything else is told: a statement without facts, a machine that
//   says this Mac was removed, one that left the org. One removed or enrolled again while this app was away is told by
//   ./departures.ts (RW11 H3): only what is of the machine as it stands now is left.
// - Whether terminals run on there in an older build's service (RW11 H5) is no statement's: `machine.stops` tells it with a
//   look, to who may manage the machine and has terminals there. It is held for this run alone, and goes with either right.
// - Whether Claude Code's sign-in there works is told between two looks by the chats this person has open there, by the
//   engine's own mark on a refused request and never by words: for this run, and to nobody else.
import * as fs from 'node:fs';
import { atomicWriteFileSync } from '@shared/fs/atomic-write';
import type { EventName, EventPayload } from '@shared/ipc/schema';
import type { MachineSaid } from '@shared/ipc/schema/machines';
import { MachineRefSchema, type MachineRef } from '@shared/machine/ref';
import { olderIn } from '@shared/machine/press';
import { MACHINE_RESTART_CAPABILITY, MACHINE_STOPS_CALL, StopsSchema, type StopsInput } from '@shared/machine/restart';
import { MACHINE_CHECK_CALL, MACHINE_SAYS_CAPABILITY, readFacts, readSays, type MachineFacts, type MachineMay, type MachineSays } from '@shared/machine/says';
import type { Bound } from '../keep/binding';
import { readMark, type DepartureStore, type Mark } from './departures';
import type { RemoteLink, Subscription } from './remote/link';
import { ownerOf, type Retry } from './remote/owner';

export const MACHINE_SAID_FILE = 'machine-said.json';
/** Longer than a look may take there: its steps are bounded, and one that runs is waited for. */
export const CHECK_MS = 40_000;
/** A press on a machine that couldn't be reached is looked at when it answers within this. */
export const WANTED_MS = 60_000;
/** How long a try of the link is waited for before it is said to have come to nothing. */
export const TRY_MS = 15_000;

export interface MachineSaidDeps {
  file: string;
  remote(machine: MachineRef): RemoteLink | null;
  onRemote(listener: (machines: readonly MachineRef[]) => void): () => void;
  /** Who is here and which machine it is, as it stands, and at the call (../keep/index.ts). */
  bound(machine: MachineRef): Bound;
  boundAt(machine: MachineRef): string | null | Promise<string | null>;
  onBound(listener: () => void): () => void;
  /** What `of` answers is another. */
  changed(): void;
  now(): number;
  log(line: string): void;
  feedRetryMs?: readonly [number, number];
}
export const STOPS_MS = 15_000;
/** `older`: whether an older service still runs terminals, by the last answer that said it, and when that was asked for; null: none did. */
export interface MachineWord { mark: MachineSays['mark']; live: boolean; parts: MachineFacts['parts']; older: { is: boolean; asked: number } | null }
export interface MachinesSaid {
  /** What the machine said, as this person may see it now. */
  of(machine: MachineRef): MachineSaid | undefined;
  /** The same as the machine gave it, for what this app asked of its parts (./presses.ts); null: nothing this person may be shown. */
  word(machine: MachineRef): MachineWord | null;
  /** A person asks: one look, or a try of the link and the look once it answers. Whether the machine answered. */
  check(machine: MachineRef, chats?: readonly string[]): Promise<boolean>;
  /** Asks whether terminals run on there in an older service. `chats`: those not started yet that hold some for this app. */
  older(machine: MachineRef, chats?: readonly string[]): Promise<void>;
  /** The start its mawsd named last under this person and these keys, and whether that is its word on the channel there is now. */
  start(machine: MachineRef): { start: string; live: boolean } | null;
  /** Every event that a session of another machine says to this app's windows. */
  heard(machine: MachineRef, name: EventName, payload: EventPayload<EventName>): void;
  readonly departures: DepartureStore;
  stop(): void;
}

type Held = { under: string; at: number; facts?: MachineFacts; may?: MachineMay; mark?: MachineSays['mark']; ahead: number; live: boolean; older?: { is: boolean; asked: number }; /** Another one with each change of the rights that `older` needs. */ rights?: object };
type Following = {
  link: RemoteLink; sub: Subscription | null; again: Retry; refusedOn: readonly string[] | null;
  channel: number; under: string | null | Promise<string | null>;
  checks: number; failed: boolean; wanted: number; chats: readonly string[]; barred: boolean; tries: Set<(answered: boolean | Promise<boolean>) => void>;
  off(): void;
};
/** `looked`: the last look that said how the sign-in is, which settles what was met before it; by this Mac's clock, the others by the machine's. */
type Met = { under: string; refused: number; answered: number; looked: number };

const REOPENS: ReadonlySet<string> = new Set(['behind', 'unavailable']);
const iso = (at: number): string => new Date(at).toISOString();
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
/** `then` at once where the value is here, so that what comes in order is taken in order. */
const once = <T, R>(value: T | Promise<T>, then: (value: T) => R | Promise<R>): R | Promise<R> => (value instanceof Promise ? value.then(then) : then(value));

/** Who is told of terminals in an older service. */
const looksAt = (may: MachineMay | undefined): boolean => may?.manage === true && may.terminal;
const NO_RIGHT: MachineMay = { chat: false, terminal: false, folder: false, manage: false };
/** The channel's own word that this device's person has no right of the machine's there; an owner has all of them. */
const noRight = (link: Pick<RemoteLink, 'caps' | 'peerCapabilities'>): boolean => link.peerCapabilities() !== null && link.caps()?.machine.grades.length === 0;

/** The times of a look, which its machine's clock gave, by this Mac's. */
function byThisClock(facts: MachineFacts, ahead: number): MachineFacts {
  const parts = Object.fromEntries(Object.entries(facts.parts).map(([name, part]) => [name, part.looked === undefined ? part : { ...part, looked: iso(Date.parse(part.looked) - ahead) }]));
  return { ...facts, parts };
}

function readKept(file: string, log: (line: string) => void): { held: Map<MachineRef, Held>; mark: Mark | null } {
  const held = new Map<MachineRef, Held>();
  let mark: Mark | null = null;
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') log(`${file} could not be read (${(error as Error).message}); what the machines said before is not known`);
    return { held, mark };
  }
  try {
    const data: unknown = JSON.parse(text);
    if (!isRecord(data) || data.version !== 1 || !Array.isArray(data.machines)) throw new Error('not a version 1 list');
    mark = readMark(data.departures);
    for (const one of data.machines as unknown[]) {
      if (!isRecord(one) || !MachineRefSchema.safeParse(one.ref).success || typeof one.under !== 'string' || typeof one.at !== 'string' || !Number.isFinite(Date.parse(one.at))) continue;
      const facts = readFacts(one.facts);
      if (facts !== null) held.set(one.ref as MachineRef, { under: one.under, at: Date.parse(one.at), facts, ahead: 0, live: false });
    }
  } catch (error) {
    log(`${file} could not be read (${(error as Error).message}); what the machines said before is not known`);
  }
  return { held, mark };
}

export function createMachinesSaid(deps: MachineSaidDeps): MachinesSaid {
  const { log } = deps;
  const started = deps.now();
  const { held, mark: read } = readKept(deps.file, log);
  let mark = read; // RW11 H3: how far of the org's machines this was told, in the same file
  const followed = new Map<MachineRef, Following>();
  const met = new Map<MachineRef, Met>();
  const direct = new Map<string, boolean>(); // by machine and session: whether its requests go to Anthropic by its login
  let stopped = false;
  let shown = '';

  // ---- The file ----

  function keep(): boolean {
    const machines = [...held].flatMap(([ref, { under, at, facts }]) => (facts === undefined ? [] : [{ ref, under, at: iso(at), facts }]));
    try {
      atomicWriteFileSync(deps.file, `${JSON.stringify({ version: 1, machines, ...(mark !== null && { departures: mark }) })}\n`);
      return true;
    } catch (error) {
      log(`${deps.file} could not be written: ${(error as Error).message}`);
      // what may no longer be here must not stay for want of a write
      try {
        fs.rmSync(deps.file, { force: true });
      } catch (removal) {
        log(`${deps.file} could not be removed either: ${(removal as Error).message}`);
      }
      return false;
    }
  }
  function forget(machine: MachineRef): void {
    met.delete(machine);
    const had = held.get(machine);
    if (had === undefined) return;
    held.delete(machine);
    if (had.facts !== undefined) keep();
  }

  // ---- What is shown ----

  function signIn(machine: MachineRef, binding: string): MachineSaid['signIn'] {
    const one = met.get(machine);
    if (one === undefined || one.under !== binding) return undefined;
    const { ahead = 0 } = held.get(machine) ?? {};
    const at = Math.max(one.refused, one.answered);
    return at === 0 ? undefined : { is: one.refused > one.answered ? 'refused' : 'answered', at: iso(at - ahead) };
  }
  function of(machine: MachineRef): MachineSaid | undefined {
    const follows = followed.get(machine);
    const check = follows === undefined ? undefined : follows.checks > 0 ? ('asking' as const) : follows.failed ? ('failed' as const) : undefined;
    const bound = deps.bound(machine);
    const one = held.get(machine);
    // the manager may tell of a removal, or of rights that went, before this has put away what goes with them
    const none = follows !== undefined && noRight(follows.link);
    const [may, facts] = none ? [one?.may && NO_RIGHT, undefined] : [one?.may, one?.facts];
    const heard = follows?.link.ended() === 'removed' || bound.is !== 'bound' || one === undefined || one.under !== bound.binding || (may === undefined && facts === undefined) ? undefined : { at: iso(one.at), live: one.live && follows !== undefined && follows.link.peerCapabilities() !== null, ...(may !== undefined && { may }), ...(facts !== undefined && { facts }) };
    if (heard?.live === true && one?.older?.is === true) Object.assign(heard, { older: true });
    const sign = bound.is === 'bound' ? signIn(machine, bound.binding) : undefined;
    if (heard === undefined && check === undefined && sign === undefined) return undefined;
    return { ...(heard !== undefined && { heard }), ...(check !== undefined && { check }), ...(sign !== undefined && { signIn: sign }) } as MachineSaid;
  }
  function word(machine: MachineRef): MachineWord | null {
    const heard = of(machine)?.heard;
    const { mark, older = null } = held.get(machine) ?? {};
    return heard?.facts === undefined || mark === undefined ? null : { mark, live: heard.live, parts: heard.facts.parts, older };
  }
  function tell(): void {
    if (stopped) return;
    const now = JSON.stringify([...new Set([...held.keys(), ...followed.keys(), ...met.keys()])].map((machine) => [machine, of(machine)]));
    if (now === shown) return;
    shown = now;
    deps.changed();
  }
  /** What is bound to another person or other keys goes; what can't be told yet stays, unshown. */
  function look(): void {
    if (stopped) return;
    for (const [machine, { under }] of [...held, ...met]) {
      const bound = deps.bound(machine);
      if (bound.is === 'none' || (bound.is === 'bound' && bound.binding !== under)) forget(machine);
    }
    tell();
  }

  // ---- A statement ----

  /** A look says how the sign-in is now, so what a chat met before it is over, and stays so. */
  function settle(machine: MachineRef, { under, facts, ahead }: Held): void {
    const claude = facts?.parts.claude;
    const looked = Date.parse(claude?.looked ?? '');
    if (!Number.isFinite(looked) || claude?.is === 'unknown') return; // it didn't learn it
    const one = met.get(machine);
    const was = one?.under === under ? one : undefined;
    if (was !== undefined && was.looked >= looked) return;
    const since = (at: number | undefined) => (at !== undefined && at - ahead > looked ? at : 0);
    met.set(machine, { under, refused: since(was?.refused), answered: since(was?.answered), looked });
  }

  /** Whether it was taken as this machine's word of now, whatever became of what it says. */
  function take(machine: MachineRef, follows: Following, value: unknown, feed: Subscription | null): boolean | Promise<boolean> {
    const { channel } = follows;
    const says = readSays(value);
    if (says === null) {
      log(`${follows.link.name}: what it says of itself doesn’t read; left out`);
      return false;
    }
    return once(follows.under, (under) => once(deps.boundAt(machine), (now) => {
      if (stopped || followed.get(machine) !== follows || follows.channel !== channel || (feed !== null && follows.sub !== feed)) return false; // what it came on is over
      if (says.facts !== undefined && noRight(follows.link)) return false; // made before its rights went
      if (under === null || now !== under) return false; // of a machine or a person that is another by now
      const was = held.get(machine);
      const later = was?.mark?.start !== says.mark.start || says.mark.at > was.mark.at || was.under !== under;
      if (later) {
        const at = deps.now();
        const ahead = Math.round((says.mark.at - at) / 5_000) * 5_000; // its clock's error, not the way here
        const stands = was?.under === under && looksAt(was.may) && looksAt(says.may);
        const next: Held = { under, at, ahead, may: says.may, mark: says.mark, live: feed !== null || was?.live === true, ...(says.facts !== undefined && { facts: byThisClock(says.facts, ahead) }), rights: stands ? (was.rights ?? {}) : {}, ...(stands && was.older !== undefined && { older: was.older }) };
        held.set(machine, next);
        settle(machine, next);
        if (JSON.stringify(next.facts) !== JSON.stringify(was?.facts)) keep(); // before the window hears of it: what it may no longer know is gone
      } else if (feed !== null) was!.live = true;
      tell();
      return true;
    }));
  }

  // ---- The feed ----

  /** No right there: what is known of its parts goes, and that it was said stays for the time the link is down. */
  function withdrawn(machine: MachineRef, follows: Following): void {
    const one = held.get(machine);
    if (one === undefined) {
      const { channel } = follows;
      void once(follows.under, (under) => {
        if (stopped || under === null || followed.get(machine) !== follows || follows.channel !== channel || held.has(machine)) return;
        held.set(machine, { under, at: deps.now(), ahead: 0, live: false, may: NO_RIGHT });
        tell();
      });
      return;
    }
    const { facts } = one;
    delete one.facts;
    delete one.older;
    one.rights = {};
    one.may = NO_RIGHT;
    if (facts !== undefined) keep();
  }
  /** A right there again, of a machine that says nothing more of itself. */
  function granted(machine: MachineRef): void {
    const one = held.get(machine);
    if (one?.may === NO_RIGHT && one.facts === undefined) held.delete(machine);
  }
  /** Whether what is kept has another time for it. */
  function unlive(machine: MachineRef, link: RemoteLink): boolean {
    const one = held.get(machine);
    if (one?.live !== true) return false;
    one.live = false;
    one.at = Math.max(one.at, link.heardAt?.() ?? one.at);
    return one.facts !== undefined;
  }
  function follow(machine: MachineRef, follows: Following): void {
    if (stopped || followed.get(machine) !== follows || follows.sub !== null || follows.again.waiting) return;
    const { link } = follows;
    const peers = link.peerCapabilities();
    if (peers === null || peers === follows.refusedOn || !peers.includes(MACHINE_SAYS_CAPABILITY)) return;
    const mine = () => !stopped && followed.get(machine) === follows && follows.sub === sub;
    const sub: Subscription = link.subscribe({ feed: 'machine' }, {
      subbed: () => mine() && follows.again.reset(),
      snapshot: () => {},
      event: (_at, body) => void (mine() && take(machine, follows, body, sub)),
      paused: () => {},
      resumed: () => {},
      ended: (reason) => {
        if (!mine()) return;
        follows.sub = null;
        if (unlive(machine, link)) keep();
        if (REOPENS.has(reason)) {
          const again = () => follow(machine, follows);
          if (reason === 'behind') follows.again.after(0, again);
          else follows.again.later(again);
        } else follows.refusedOn = link.peerCapabilities();
        tell();
      },
    });
    follows.sub = sub;
  }

  function reopen(machine: MachineRef, follows: Following): void {
    const { sub } = follows;
    if (sub === null) return;
    follows.sub = null;
    unlive(machine, follows.link); // what it said isn't of now until the next one says it
    sub.close();
    follow(machine, follows);
  }

  function attach(machine: MachineRef, link: RemoteLink): void {
    const follows: Following = { link, sub: null, again: ownerOf(link).retry({ backoffMs: deps.feedRetryMs ?? [1000, 30_000] }), refusedOn: null, channel: 0, under: null, checks: 0, failed: false, wanted: 0, chats: [], barred: noRight(link), tries: new Set(), off: () => offs.forEach((off) => off()) };
    const current = () => {
      follows.channel += 1;
      follows.under = deps.boundAt(machine);
      if (noRight(link)) withdrawn(machine, follows);
      else granted(machine);
      follow(machine, follows);
      const looks = follows.wanted > deps.now() && link.peerCapabilities()?.includes(MACHINE_SAYS_CAPABILITY) === true;
      follows.wanted = 0;
      const answered = looks ? ask(machine, follows, follows.chats) : true;
      for (const tried of [...follows.tries]) tried(answered);
    };
    const offs = [
      link.onChannel((event) => {
        if (stopped || followed.get(machine) !== follows) return;
        if (event === 'current') return current();
        follows.channel += 1;
        follows.refusedOn = null;
        const was = unlive(machine, link);
        // a removal ends the channel first and says so next, and then there is nothing left to tell or to keep
        queueMicrotask(() => {
          if (stopped || followed.get(machine) !== follows) return;
          if (was && held.has(machine)) keep();
          tell();
        });
      }),
      // the channel's own word on this person's rights comes before the feed's
      link.onCaps(() => {
        if (stopped || followed.get(machine) !== follows) return;
        const none = noRight(link);
        if (none) withdrawn(machine, follows);
        else {
          granted(machine);
          if (follows.barred) reopen(machine, follows); // what was said without rights is said again with them
        }
        follows.barred = none;
        tell();
      }),
      link.onState(() => {
        if (stopped || followed.get(machine) !== follows || link.ended() !== 'removed') return;
        forget(machine);
        tell();
      }),
    ];
    followed.set(machine, follows);
    if (link.peerCapabilities() !== null) current();
  }
  function detach(machine: MachineRef, follows: Following): void {
    followed.delete(machine);
    follows.off();
    follows.again.stop();
    follows.sub?.close();
    for (const tried of [...follows.tries]) tried(false);
    if (unlive(machine, follows.link)) keep();
  }

  // ---- A person asks ----

  /** Whether it was asked: not before the machine has said on this channel what this person may do there. */
  function askOlder(machine: MachineRef, follows: Following, chats: readonly string[]): Promise<void> | null {
    const { link, channel, under } = follows;
    const one = held.get(machine);
    if (one?.rights === undefined || !looksAt(one.may) || link.peerCapabilities()?.includes(MACHINE_RESTART_CAPABILITY) !== true) return null;
    const { rights } = one;
    const asked = deps.now();
    const input: StopsInput = { of: 'terminals', ...(chats.length > 0 && { chats: [...chats] }) };
    return link.call(MACHINE_STOPS_CALL, input, { oneChannel: true, timeoutMs: STOPS_MS }).catch(() => null).then((answer) => {
      const stops = answer?.ok === true ? StopsSchema.safeParse(answer.output) : null;
      const is = stops?.success === true ? olderIn(stops.data) : null;
      return once(under, (was) => once(deps.boundAt(machine), (now) => {
        const here = held.get(machine);
        if (is === null || stopped || followed.get(machine) !== follows || follows.channel !== channel || now === null || now !== was || here?.rights !== rights) return;
        here.older = { is, asked };
        tell();
      }));
    });
  }

  async function ask(machine: MachineRef, follows: Following, chats: readonly string[]): Promise<boolean> {
    const { channel } = follows;
    const older = held.get(machine)?.live === true && askOlder(machine, follows, chats) !== null;
    follows.checks += 1;
    tell();
    const answer = await follows.link.call(MACHINE_CHECK_CALL, null, { oneChannel: true, timeoutMs: CHECK_MS }).catch(() => null);
    const taken = answer?.ok === true && isRecord(answer.output) && channel === follows.channel && (await take(machine, follows, answer.output.says, null));
    if (taken && !older) void askOlder(machine, follows, chats);
    follows.checks -= 1;
    follows.failed = !taken;
    tell();
    return taken;
  }

  const offs = [
    deps.onRemote((machines) => {
      if (stopped) return;
      for (const [machine, follows] of [...followed]) if (!machines.includes(machine) || deps.remote(machine) !== follows.link) detach(machine, follows);
      for (const machine of machines) {
        const link = deps.remote(machine);
        if (link !== null && !followed.has(machine)) attach(machine, link);
      }
      look();
    }),
    deps.onBound(look),
  ];

  const departures: DepartureStore = {
    name: 'what the machines said',
    mark: () => mark,
    tell(told, next) {
      for (const ref of told.keys() as Iterable<MachineRef>) {
        const bound = deps.bound(ref);
        for (const kept of [held, met]) if (bound.is !== 'bound' || kept.get(ref)?.under !== bound.binding) kept.delete(ref); // what it said since is of the machine it is now
      }
      const before = mark;
      mark = next;
      if (!keep()) {
        mark = before;
        tell();
        throw new Error(`${deps.file} could not be written`);
      }
      tell();
    },
  };

  return {
    of,
    word,
    departures,
    async older(machine, chats = []) {
      const follows = followed.get(machine);
      if (follows !== undefined && !stopped) await askOlder(machine, follows, chats);
    },
    async check(machine, chats = []) {
      const follows = followed.get(machine);
      if (follows === undefined || stopped) return false;
      const peers = follows.link.peerCapabilities();
      if (peers?.includes(MACHINE_SAYS_CAPABILITY) === true) return ask(machine, follows, chats);
      if (peers !== null) {
        follows.link.probe('person'); // it says nothing of itself: whether it is there is all there is to ask
        return true;
      }
      follows.wanted = deps.now() + WANTED_MS;
      follows.chats = chats;
      return new Promise<boolean>((resolve) => {
        const tried = (answered: boolean | Promise<boolean>) => {
          clearTimeout(timer);
          follows.tries.delete(tried);
          resolve(answered);
        };
        const timer = setTimeout(() => tried(false), TRY_MS);
        follows.tries.add(tried);
        follows.link.probe('person');
      });
    },
    start(machine) {
      const one = held.get(machine);
      const bound = deps.bound(machine);
      return one?.mark === undefined || bound.is !== 'bound' || bound.binding !== one.under ? null : { start: one.mark.start, live: one.live };
    },
    heard(machine, name, payload) {
      if (name === 'session.changed') {
        const { record } = payload as EventPayload<'session.changed'>;
        const { observed, routed, baseUrl } = record.gateway;
        return void direct.set(`${machine} ${record.appId}`, observed === undefined ? routed === false && baseUrl === null : observed.kind === 'login');
      }
      if (name !== 'session.eventBatch') return;
      const { appSessionId, events } = payload as EventPayload<'session.eventBatch'>;
      const bound = deps.bound(machine);
      if (direct.get(`${machine} ${appSessionId}`) !== true || bound.is !== 'bound') return;
      let moved = false;
      for (const event of events) {
        if (event.kind !== 'assistant.block.complete' || event.parentToolUseId !== null || event.aborted === true) continue;
        const refused = event.isApiErrorMessage === true;
        if (refused && event.error !== 'authentication_failed') continue; // another fault says nothing of the sign-in
        const at = Date.parse(event.at);
        if (!Number.isFinite(at) || at - (held.get(machine)?.ahead ?? 0) < started) continue; // of before this run: old news, drawn again
        const was = met.get(machine);
        const one = was?.under === bound.binding ? was : { under: bound.binding, refused: 0, answered: 0, looked: 0 };
        if (at - (held.get(machine)?.ahead ?? 0) <= one.looked) continue; // a look since then said how it is
        met.set(machine, refused ? { ...one, refused: Math.max(one.refused, at) } : { ...one, answered: Math.max(one.answered, at) });
        moved = true;
      }
      if (moved) tell();
    },
    stop() {
      if (stopped) return;
      for (const [machine, follows] of [...followed]) detach(machine, follows);
      stopped = true;
      offs.forEach((off) => off());
    },
  };
}
