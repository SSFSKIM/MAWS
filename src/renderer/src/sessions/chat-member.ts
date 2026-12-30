// A New chat keeps this Mac's id even when its draft, space and first Send are for another machine. The window's
// profile keeps one fact beside them, before the choice can leave this window: the account that made it. No path or
// words here. The mark stays through a change of place (a tab can still hold a file of the old place) until discard.
// Upgrade rule: the first signed-in account takes a pre-update remote chat once. Until then it stays out of view.
import { createFreshness } from '../stores/freshness';

const key = (tab: string) => 'maws.chat.writer:' + tab;
const life = createFreshness();
const listeners = new Set<() => void>();
let reader: string | null | undefined; // undefined outside the shell's reader connection, null while nobody is known

export function setChatReader(next: typeof reader): void {
  if (reader === next) return;
  life.advance();
  reader = next;
  listeners.forEach((look) => look());
}

export function onChatReader(look: () => void): () => void {
  listeners.add(look);
  return () => void listeners.delete(look);
}

export const sameChatReader = () => life.stamp();

export function chooseForReader(tab: string): boolean {
  if (reader === undefined) return localStorage.getItem(key(tab)) === null;
  if (reader === null) return false;
  const was = localStorage.getItem(key(tab));
  if (was !== null) return was === reader;
  localStorage.setItem(key(tab), reader);
  return true;
}

export function chatVisible(tab: string, remote = false): boolean {
  const writer = localStorage.getItem(key(tab));
  return writer === null ? !remote || chooseForReader(tab) : writer === reader;
}

// The daemon can discard the local intent before main lets go of the start. Neither the outstanding start
// nor its first message (shown as a line in the new session) becomes an unlabelled chat in that interval.
const starts = new Map<string, string>();
const discarded = new Set<string>();

export function hearStart(tab: string, message: string): boolean {
  starts.set(tab, message);
  return chatVisible(tab, true);
}

// A line can outlive its start. Label only a message that actually has a record, and keep it labelled until intent.gone.
export function lineVisible(id: string): boolean {
  for (const [tab, message] of starts) if (message === id) {
    const visible = chatVisible(tab, true);
    const writer = localStorage.getItem(key(tab));
    if (writer !== null && localStorage.getItem(key(id)) === null) localStorage.setItem(key(id), writer);
    return visible;
  }
  return chatVisible(id);
}

export function endStart(tab: string): void {
  starts.delete(tab);
  if (discarded.delete(tab)) localStorage.removeItem(key(tab));
}

export function forgetWriter(tab: string): void {
  if (starts.has(tab)) discarded.add(tab);
  else localStorage.removeItem(key(tab));
}
