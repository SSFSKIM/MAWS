// What is known since of the messages a transcript sent (RW10 G7), joined to the calls that sent them: the listing of
// the session's own machine (@shared/sessions/fates), by the refs a MessageAgent's result printed and the recipients its
// call named. Pure.
import type { Fate } from '@shared/sessions/fate';
import { readFate } from '@shared/sessions/fate';
import type { FateMessage, FateRecipient } from '@shared/sessions/fates';
import { sameValue } from '../../stores/same';
import type { Address, RecordedRef } from './sminos';

/** The listing's messages by where each stands (`refKey`); one key may name several, one for each audience. Replaced, never mutated. */
export type FateLookup = ReadonlyMap<string, readonly FateMessage[]>;
export const refKey = ({ project, ref }: RecordedRef): string => `${project}\n${ref}`;

/** The lookup of a listing; what `before` held the same is kept as it was, and an empty one is none. */
export function fateLookupOf(messages: readonly FateMessage[], before?: FateLookup): FateLookup | undefined {
  const lookup = new Map<string, readonly FateMessage[]>();
  for (const message of messages) lookup.set(refKey(message), [...(lookup.get(refKey(message)) ?? []), message]);
  if (lookup.size === 0) return undefined;
  let moved = before?.size !== lookup.size;
  for (const [key, found] of lookup) {
    const held = before?.get(key);
    if (held !== undefined && sameValue(held, found)) lookup.set(key, held);
    else moved = true;
  }
  return moved ? lookup : before;
}

export interface KnownFate { fate: Fate; machine: string | null }
interface Entry { message: FateMessage; to: FateRecipient }

const lower = (text: string | null): string | null => text?.toLowerCase() ?? null;

/** Whether the address can mean the recipient, as far as its spelling says. */
function mayBe({ kind, id, name, agent }: Address, { to }: Entry): boolean {
  if (kind === 'broadcast' || agent !== (to.agent ?? null)) return false; // no machine reports what a broadcast came to
  if (id === null) return kind === 'session' && name !== null && lower(name) === lower(to.alias);
  return to.session.toLowerCase().startsWith(id.toLowerCase()) && (name === null || lower(name) === lower(to.alias));
}

const agree = (entries: readonly Entry[]): boolean => entries.every(({ to: { step, why, machine } }) => step === entries[0]!.to.step && why === entries[0]!.to.why && machine === entries[0]!.to.machine);

/**
 * For each address a call sent to, what became of its message there; null where nothing is known, or not which of two it
 * is. `refs` are all the call's, one for each message it made: those that went to no other machine are in no listing.
 */
export function fatesFor(to: readonly Address[], refs: readonly RecordedRef[], lookup: FateLookup | undefined): (KnownFate | null)[] {
  const messages = lookup === undefined ? [] : [...new Set(refs.map(refKey))].flatMap((key) => lookup.get(key) ?? []);
  const entries: Entry[] = messages.flatMap((message) => message.to.map((one) => ({ message, to: one })));
  if (entries.length === 0) return to.map(() => null);
  const found: ({ entry: Entry; session: string | null } | null)[] = to.map(() => null);
  const taken = new Set<Entry>();
  // `among`: those it is one of, where they say the same; which session it is isn't known where they are several
  const take = (i: number, of: readonly Entry[], among = of) => {
    if (of.length > 0) found[i] = { entry: of[0]!, session: among.every(({ to: { session } }) => session === among[0]!.to.session) ? of[0]!.to.session : null };
    for (const entry of of) taken.add(entry);
  };
  const logs = new Set(refs.map(({ project }) => project.toLowerCase()));
  const logOf = ({ project }: Address): string | null => (logs.has(lower(project) ?? '') ? lower(project) : null); // null: it names none, or in words the refs don't use
  const inLog = (log: string | null, of: readonly Entry[]) => (log === null ? of : of.filter(({ message }) => lower(message.project) === log));

  to.forEach((address, i) => {
    if (address.id === null) return;
    const mine = inLog(logOf(address), entries.filter((entry) => mayBe(address, entry)));
    if (mine.length > 0 && agree(mine)) take(i, mine);
    else for (const entry of mine) taken.add(entry); // whichever is its own, none is another's
  });

  // Sessions of one name: told apart by the log the address names, then by their places
  const names = new Map<string, number[]>();
  to.forEach((address, i) => {
    const key = address.id === null && address.kind === 'session' ? lower(address.name) : null;
    if (key !== null) names.set(key, [...(names.get(key) ?? []), i]);
  });
  const places = to.flatMap((address, i) => (address.written.startsWith('@') ? [i] : [])); // the session's own agents are no recipients of sminos's
  for (const of of names.values()) {
    const all = entries.filter((entry) => !taken.has(entry) && mayBe(to[of[0]!]!, entry));
    const left: number[] = [];
    for (const i of of) {
      const log = logs.size > 1 ? logOf(to[i]!) : null;
      if (log === null) {
        left.push(i);
        continue;
      }
      const mine = inLog(log, all);
      if (mine.length > 0 && agree(mine)) take(i, mine);
      else for (const entry of mine) taken.add(entry);
    }
    const rest = all.filter((entry) => !taken.has(entry));
    if (rest.length === 0 || left.length === 0) continue;
    if (rest.length >= left.length && agree(rest)) left.forEach((i, at) => take(i, [rest[at]!], rest));
    // a place is one in a message's own list, which is the call's where the call made that message alone
    else if (left.length > 1 && refs.length === 1 && messages.length === 1) for (const i of left) take(i, rest.filter((entry) => entry.to.n === places.indexOf(i)));
    else if (left.length > 1 && rest.length === left.length && rest.every((entry) => entry.message === rest[0]!.message)) {
      const inOrder = rest.toSorted((a, b) => a.to.n - b.to.n);
      left.forEach((i, at) => take(i, [inOrder[at]!]));
    }
  }

  return found.map((one, i) => {
    if (one === null) return null;
    const { message, to: { agent, step, why, at, machine } } = one.entry;
    const fate = readFate({ id: message.id, to: one.session === null ? to[i]!.written : `@${one.session}${agent === undefined ? '' : `.${agent}`}`, step, why, at });
    return fate === null ? null : { fate, machine: machine ?? null };
  });
}
