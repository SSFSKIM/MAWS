// Which document a chat shows of a file (RW9 F3, contract X7). A tab holds a path on a machine (its key, ./tabs.ts). The
// document is the file that stood there when its text was read, and another folder can stand at the same path since. So
// two chats that hold one key show one document only while it is proven the same file in the same checkout; until then,
// and when it isn't, the second has a document of its own (../viewer/viewer-store.ts proves it, by the host's word for the
// checkout). A chat keeps the document it showed, and with it the unsaved text, whoever showed the path since.
//
// What a tab, the keyboard and the layout name is the key. What the viewer, a save and the close question name is the
// document. The home space keeps the unsaved text of sessions that are gone, and has one tab of a path: a second text of it
// waits behind the first and is shown once that one is saved or let go (`waiting`).
//
// A document's id is the key, or for a second one the key behind `@<chat>|`.
import { create } from 'zustand';
import type { AppSessionId } from '@shared/graph/ids';

type Chat = AppSessionId | null; // null: the home space

const at = (chat: Chat, key: string) => `${chat ?? ''}\n${key}`;
export const useDocuments = create<{ shown: ReadonlyMap<string, string> }>()(() => ({ shown: new Map() }));

/** The key of the file a document is of. */
export const keyOfDocument = (id: string): string => (id.startsWith('@') ? id.slice(id.indexOf('|') + 1) : id);
/** The `n`th id for a chat's own document of a file. */
export const ownDocument = (chat: Chat, key: string, n: number): string => `@${chat ?? ''}${n === 0 ? '' : `#${n}`}|${key}`;

let choose: (chat: Chat, key: string) => string = (_chat, key) => key;
/** The viewer's: which document a chat that showed none of the file yet would show. */
export const chooseDocuments = (next: typeof choose): void => void (choose = next);

/** The document this chat shows of the file, or would show if its tab were drawn now. */
export const documentOf = (chat: Chat, key: string): string => useDocuments.getState().shown.get(at(chat, key)) ?? choose(chat, key);

const write = (change: (next: Map<string, string>) => void) =>
  useDocuments.setState(({ shown }) => {
    const next = new Map(shown);
    change(next);
    return { shown: next };
  });

export function showDocument(chat: Chat, id: string): void {
  const place = at(chat, keyOfDocument(id));
  if (useDocuments.getState().shown.get(place) !== id) write((next) => next.set(place, id));
}
/** What the home space's tab of the file shows, if it showed one. */
export const shownAtHome = (key: string): string | undefined => useDocuments.getState().shown.get(at(null, key));
/** Two documents were one file: whoever showed `from` shows `to`. */
export const joinDocuments = (from: string, to: string): void => write((next) => [...next].forEach(([place, id]) => id === from && next.set(place, to)));
let handedOver: (from: AppSessionId, to: AppSessionId) => void = () => {};
/** The viewer's: what it holds for the one chat is the other's. */
export const onHandOver = (next: typeof handedOver): void => void (handedOver = next);
/** A chat goes on under another id: it keeps its documents. */
export function handOverDocuments(from: AppSessionId, to: AppSessionId): void {
  write((next) => {
    for (const [place, id] of [...next]) {
      if (!place.startsWith(at(from, ''))) continue;
      next.delete(place);
      const now = at(to, place.slice(at(from, '').length));
      if (!next.has(now)) next.set(now, id);
    }
  });
  handedOver(from, to);
}
/** Forgets the documents no tab of their chat holds any more. Returns the holders removed by withholding a chat:
 * the viewer can restore those with unsaved edits, without leaving their keys bound for the next reader. */
export function keepDocuments(held: Iterable<{ chat: Chat; key: string }>, drawn: (id: string) => boolean, withheld: ReadonlyMap<AppSessionId, unknown>): Map<string, AppSessionId[]> {
  const { shown } = useDocuments.getState();
  const hidden = new Map<string, AppSessionId[]>();
  if (shown.size === 0) return hidden;
  const open = new Set([...held].map(({ chat, key }) => at(chat, key)));
  const gone: string[] = [];
  for (const [place, id] of shown) {
    if (open.has(place)) continue;
    const chat = place.slice(0, place.indexOf('\n')) as AppSessionId;
    if (withheld.has(chat)) hidden.set(id, [...(hidden.get(id) ?? []), chat]);
    else if (drawn(id)) continue;
    gone.push(place);
  }
  if (gone.length > 0) write((next) => gone.forEach((place) => next.delete(place)));
  return hidden;
}

const behind = new Map<string, string[]>(); // by key: the home space's documents its one tab doesn't show yet
/** A document whose session is gone goes to the home space: `front`, the unsaved one its tab shows, keeps the tab. */
export function bringHome(id: string, front: boolean): void {
  const key = keyOfDocument(id);
  if (front) behind.set(key, [...(behind.get(key) ?? []), id]);
  else showDocument(null, id);
}
/** The home space's tab of the file shows the next text that waits; false when none does. */
export function showWaiting(key: string): boolean {
  const [next, ...rest] = behind.get(key) ?? [];
  if (next === undefined) return false;
  if (rest.length > 0) behind.set(key, rest);
  else behind.delete(key);
  showDocument(null, next);
  return true;
}
export const waiting = (): string[] => [...behind.values()].flat();
export function forgetDocuments(): void {
  behind.clear();
  useDocuments.setState({ shown: new Map() });
}
