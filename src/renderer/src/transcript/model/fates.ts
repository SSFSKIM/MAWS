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

/** For each address a call sent to, what became of its message there; null where nothing is known, or not which of two it is. */
export function fatesFor(to: readonly Address[], refs: readonly RecordedRef[], lookup: FateLookup | undefined): (KnownFate | null)[] {
  const messages = lookup === undefined ? [] : refs.flatMap((ref) => lookup.get(refKey(ref)) ?? []);
  const entries: Entry[] = messages.flatMap((message) => message.to.map((one) => ({ message, to: one })));
  if (entries.length === 0) return to.map(() => null);
  const found: (Entry | null)[] = to.map(() => null);
  const taken = new Set<Entry>();
  const take = (i: number, entry: Entry | undefined) => {
    if (entry === undefined) return;
    found[i] = entry;
    taken.add(entry);
  };
  to.forEach((address, i) => address.id !== null && take(i, entries.find((entry) => mayBe(address, entry))));

  // Two sessions of one name: told apart by the log the address names, then by their places in the message's own list
  const names = new Map<string, number[]>();
  to.forEach((address, i) => {
    const key = address.id === null && address.kind === 'session' ? lower(address.name) : null;
    if (key !== null) names.set(key, [...(names.get(key) ?? []), i]);
  });
  const places = to.flatMap((address, i) => (address.written.startsWith('@') ? [i] : [])); // the session's own agents are no recipients of sminos's
  for (const of of names.values()) {
    const all = entries.filter((entry) => mayBe(to[of[0]!]!, entry));
    if (of.length === 1 && all.length === 1) {
      take(of[0]!, all[0]);
      continue;
    }
    const open = () => all.filter((entry) => !taken.has(entry));
    for (const i of of) {
      const project = lower(to[i]!.project);
      const there = project === null ? [] : open().filter((entry) => lower(entry.message.project) === project);
      if (there.length === 1 && new Set(all.map((entry) => entry.message.project)).size > 1) take(i, there[0]);
    }
    if (messages.length === 1) for (const i of of) if (found[i] === null) take(i, open().find((entry) => entry.to.n === places.indexOf(i)));
    const left = of.filter((i) => found[i] === null);
    const rest = open();
    if (rest.length === 0 || rest.length < left.length) continue;
    if (rest.length === left.length && rest.every((entry) => entry.message === rest[0]!.message)) {
      const inOrder = rest.toSorted((a, b) => a.to.n - b.to.n);
      left.forEach((i, at) => take(i, inOrder[at]));
    } else if (rest.every(({ to: { step, why, machine } }) => step === rest[0]!.to.step && why === rest[0]!.to.why && machine === rest[0]!.to.machine)) {
      left.forEach((i, at) => take(i, rest[at]));
    }
  }

  return found.map((entry) => {
    if (entry === null) return null;
    const { message, to: { session, step, why, at, machine } } = entry;
    const fate = readFate({ id: message.id, to: `@${session}`, step, why, at });
    return fate === null ? null : { fate, machine: machine ?? null };
  });
}
