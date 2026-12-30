// RW9 F6: this window's mirror of the chats' starts on other machines, as main keeps them (src/main/intents/starts.ts), by
// the New chat tab each was pressed in. The presser puts its own in at the press; main's word of it is the one from then on.
// What a window does with them is ../sessions/start-chat.ts.
import { create } from 'zustand';
import type { MawsBridge } from '@shared/ipc/schema';
import type { ChatStart } from '@shared/ipc/schema/intent';
import { endStart, hearStart, onChatReader } from '../sessions/chat-member';
import { beforeLines, checkLine } from './intents';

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
  const all = new Map<string, ChatStart>();
  const hear = (start: ChatStart) => {
    all.set(start.tab, start);
    const visible = hearStart(start.tab, start.message);
    checkLine(start.message);
    if (visible) applyStart(start);
  };
  let on = true;
  const offs = [
    onChatReader(() => {
      useStarts.setState({ starts: new Map([...all].filter(([tab, start]) => hearStart(tab, start.message))) });
    }),
    client.on('intent.startChanged', ({ start }) => {
      since.add(start.tab);
      hear(start);
    }),
    client.on('intent.startGone', ({ tab }) => {
      since.add(tab);
      all.delete(tab);
      endStart(tab);
      forgetStart(tab);
    }),
  ];
  const listed = client.invoke('intent.starts', undefined).then((result) => {
    if (!on) return;
    if (!result.ok) return console.warn('[sessions] the chats that are starting could not be read', result.error.message);
    for (const start of result.value.starts) if (!since.has(start.tab)) hear(start);
  });
  offs.push(beforeLines(listed));
  return () => {
    on = false;
    offs.forEach((off) => off());
  };
}
