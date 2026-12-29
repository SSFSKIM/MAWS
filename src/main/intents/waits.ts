// RW6: a message that waits for its machine (docs/doperpowers/specs/2026-12-28-rw6-wait-report.md), as far as it is not the
// record's own: where its words are kept (../keep/), whether one may wait for a session, and what the machine's answer to
// one says. The book (./book.ts) decides.
import { unknownWords } from '@shared/intent/words';
import { addressOf, bareOf, isAddress, machineOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import { WAITED_SENDS_CAPABILITY, WaitedOutcomeSchema, type WaitedWhy } from '@shared/sessions/waited';
import type { Kept, KeptHeader } from '../keep';
import type { Stands } from '../keep/sealed-store';
import type { ActOutcome } from '../machines/remote/acts';
import type { RemoteLink } from '../machines/remote/link';
import type { StatedSessions } from '../sessions/stated';
import type { Fate } from './fates';

export const WAITED_SEND = 'session.send.waited';
const KIND = 'message';
/** A Keychain that couldn't be used is asked again no sooner. */
const ASK_KEYCHAIN_MS = 60_000;

/** A message's words, whole: as its line shows them, as a box takes them, and the text that goes. */
export type WaitingWords = { text: string; doc: unknown; goes: string };
/** What a message waits under: the standing's mark, and whom and what it is bound to. */
export type WaitsUnder = { lane: 'A' | 'B'; mark: string; binding: string };
export type Point = { name: string; mark: string };
export type WordsRead = { is: 'held'; words: WaitingWords } | { is: 'locked' } | { is: 'gone' };

/** What a machine can do now with a message that waited for one of its sessions. */
export type Takes = 'sends' | 'asks' /* it can't show what a send by itself needs */ | 'not-yet' /* it isn't there, or hasn't said on this channel whose the session is */;

export interface Waits {
  /** What a message for the session would wait under, where one may; null else. After a start that is what the copy here was kept under, until its machine says something. */
  under(to: string): WaitsUnder | null;
  /** Whether the Keychain can be used, as far as it was asked; `prepare` asks. */
  readonly usable: boolean;
  prepare(): void;
  /** Where the conversation stood in the view that was given `rows`, by what its machine said last. */
  point(to: string, rows: readonly string[] | null): Point | null;
  keep(to: string, id: string, under: WaitsUnder, words: WaitingWords): Promise<boolean>;
  read(to: string, id: string, lane: 'A' | 'B'): Promise<WordsRead>;
  /** Off the disk; false where it may still be there. */
  forget(id: string): Promise<boolean>;
  /** Forgets those no record names. */
  sweep(ids: ReadonlySet<string>): Promise<void>;
  stands(to: string, under: WaitsUnder): Stands;
  /** Whether what waits under `binding` is of who is signed in here; null while that isn't known. */
  mine(binding: string): boolean | null;
  /** The words that are on the disk, by whose session they are for: what a lost file of the records can be told from. */
  held(): Promise<{ id: string; to: string; lane: 'A' | 'B'; mark: string; binding: string; at: number }[]>;
  /** Asks its machine about the session on each channel from now on. */
  follow(to: string, lane: 'A' | 'B'): () => void;
  takes(to: string, lane: 'A' | 'B'): Takes;
  onChange(listener: () => void): () => void;
  onLost(listener: (id: string) => void): () => void;
  onCleared(listener: () => void): () => void;
}

export interface WaitsDeps {
  kept: Kept;
  stated: Pick<StatedSessions, 'last' | 'atLast'>;
  remote(machine: MachineRef): RemoteLink | null;
  local: MachineRef;
  now(): number;
}

export function messagesKept({ kept, stated, remote, local, now }: WaitsDeps): Waits {
  const elsewhere = (to: string) => (isAddress(to) && machineOf(to) !== local ? { machine: machineOf(to), session: bareOf(to) } : null);
  const listeners = new Set<() => void>();
  const tell = () => [...listeners].forEach((listener) => listener());
  let usable = false;
  let askAt = 0;
  kept.onChange(tell);
  const keptAt = (to: string, id: string, lane: 'A' | 'B') => ({ kind: KIND, ...elsewhere(to)!, lane, id });
  const mine = (header: KeptHeader) => header.kind === KIND;
  return {
    under(to) {
      const at = elsewhere(to);
      if (at === null) return null;
      const said = stated.last(at.machine, at.session);
      const under = kept.under(at.machine, at.session);
      if (said === null) return kept.left(at.machine, at.session);
      return said.waits && under !== null ? { lane: said.lane, ...under } : null;
    },
    get usable() {
      return usable;
    },
    prepare() {
      if (now() < askAt) return;
      askAt = Infinity;
      void kept.store.usable().then((is) => {
        usable = is;
        askAt = is ? Infinity : now() + ASK_KEYCHAIN_MS;
        if (is) tell();
      });
    },
    point(to, rows) {
      const at = elsewhere(to);
      if (at === null || rows === null) return null;
      return stated.atLast(at.machine, at.session, (row) => (row === null ? rows.length === 0 : rows.includes(row)));
    },
    keep: (to, id, { lane, mark, binding }, words) => kept.store.put(keptAt(to, id, lane), { mark, binding }, new TextEncoder().encode(JSON.stringify(words))),
    async read(to, id, lane) {
      const read = await kept.store.read(keptAt(to, id, lane));
      if (read.is !== 'held') return read;
      try {
        return { is: 'held', words: JSON.parse(read.value.toString('utf8')) as WaitingWords };
      } catch {
        return { is: 'gone' };
      }
    },
    forget: (id) => kept.store.drop((header) => mine(header) && header.id === id),
    sweep: async (ids) => void (await kept.store.drop((header) => mine(header) && !ids.has(header.id))),
    stands(to, { mark, binding }) {
      const at = elsewhere(to);
      return at === null ? 'no' : kept.stands({ ...at, mark, binding });
    },
    mine: kept.mine,
    held: async () => (await kept.store.headers()).filter(mine).map(({ id, machine, session, lane, mark, binding, at }) => ({ id, to: addressOf(machine, session), lane, mark, binding, at })),
    follow(to, lane) {
      const at = elsewhere(to);
      return at === null ? () => {} : kept.follow({ ...at, lane });
    },
    takes(to, lane) {
      const at = elsewhere(to);
      const link = at === null ? null : remote(at.machine);
      const lists = link?.peerCapabilities() ?? null;
      if (at === null || link === null || lists === null) return 'not-yet';
      if (!lists.includes(WAITED_SENDS_CAPABILITY)) return 'asks';
      if (!kept.heard({ ...at, lane })) return 'not-yet';
      if (lane === 'A') return 'asks';
      if (stated.last(at.machine, at.session)?.waits !== true) return 'asks';
      // without its ledger's name, a lost answer could never be told from a message that never came
      return (link.ledger?.('engine-host') ?? null) === null ? 'not-yet' : 'sends';
    },
    onChange: (listener) => (listeners.add(listener), () => void listeners.delete(listener)),
    onLost: (listener) => kept.onLost((header) => void (mine(header) && listener(header.id))),
    onCleared: kept.onCleared,
  };
}

/** The refusals of an operation that nothing ran of and that another try may pass: the moment's, not the session's. */
const PASSING: ReadonlySet<string> = new Set(['offline', 'withdrawn', 'unrecorded', 'stale', 'unavailable', 'expired', 'closed', 'busy', 'restart', 'behind', 'no-ledger']);
/** Those that say the sender may not send there. */
const NOT_ALLOWED: ReadonlySet<string> = new Set(['grade', 'class', 'removed']);

/** What the outcome of a waited send says became of it. */
export function fateOfWaited(outcome: ActOutcome, machine: string): Fate {
  const waited = (why: WaitedWhy | 'back'): Fate => ({ is: 'waited', why });
  const unknown: Fate = { is: 'unknown', why: unknownWords(machine) };
  switch (outcome.state) {
    case 'done': {
      const read = WaitedOutcomeSchema.safeParse(outcome.result);
      if (!read.success) return unknown;
      return read.data.outcome === 'sent' ? { is: 'landed', messageUuid: read.data.messageUuid, queueId: null } : waited(read.data.why);
    }
    case 'not-sent':
      return waited('again');
    case 'refused':
      return waited(PASSING.has(outcome.reason) ? 'again' : NOT_ALLOWED.has(outcome.reason) ? 'standing' : 'back');
    case 'failed': {
      // it may have reached the engine, unless its engine host refused to read it
      const { code } = (outcome.error ?? {}) as { code?: unknown };
      return code === 'invalid_input' || code === 'unknown_command' ? waited('back') : unknown;
    }
    case 'unknown':
      return outcome.reason === 'closed' ? { is: 'later' } : unknown;
  }
}
