// RW9 F6: this window's mirror of the chats' starts on other machines, as main keeps them (src/main/intents/starts.ts), by
// the New chat tab each was pressed in. The presser puts its own in at the press; main's word of it is the one from then on.
// What a window does with them is ../sessions/start-chat.ts.
import { create } from 'zustand';
import type { MawsBridge } from '@shared/ipc/schema';
import type { ChatStart } from '@shared/ipc/schema/intent';

export const useStarts = create<{ starts: ReadonlyMap<string, ChatStart> }>()(() => ({ starts: new Map() }));

export const startOf = (tab: string): ChatStart | undefined => useStarts.getState().starts.get(tab);
export const useChatStart = (tab: string): ChatStart | null => useStarts((s) => s.starts.get(tab) ?? null);

export function applyStart(start: ChatStart): void {
  useStarts.setState((s) => ({ starts: new Map(s.starts).set(start.tab, start) }));
}
export function forgetStart(tab: string): void {
  useStarts.setState((s) => {
    if (!s.starts.has(tab)) return s;
    const starts = new Map(s.starts);
    starts.delete(tab);
    return { starts };
  });
}

/** The person lets go of what is said of the chat's start. */
export function letGo(tab: string, client: MawsBridge): void {
  forgetStart(tab);
  void client.invoke('intent.startOver', { tab });
}

/** A chat that is starting, and whose words are not the person's to change meanwhile. */
export const holdsWords = (start: ChatStart | null | undefined): boolean => start != null && (start.stands === 'started' || (start.stands === 'going' && !start.cut));

/** Main's starts followed from now on; the returned function ends it. */
export function followStarts(client: MawsBridge): () => void {
  const since = new Set<string>();
  let on = true;
  const offs = [
    client.on('intent.startChanged', ({ start }) => {
      since.add(start.tab);
      applyStart(start);
    }),
    client.on('intent.startGone', ({ tab }) => {
      since.add(tab);
      forgetStart(tab);
    }),
  ];
  void client.invoke('intent.starts', undefined).then((result) => {
    if (!on) return;
    if (!result.ok) return console.warn('[sessions] the chats that are starting could not be read', result.error.message);
    for (const start of result.value.starts) if (!since.has(start.tab)) applyStart(start);
  });
  return () => {
    on = false;
    offs.forEach((off) => off());
  };
}
