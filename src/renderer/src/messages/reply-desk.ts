// The replies the person is writing, by message (docs/doperpowers/specs/2026-12-24-messages-page-design.md, "Replying"):
// kept beside the lists and not in them, since a list is drawn anew at each choice of project or filter. What a list sends
// by is handed in, so the Messages page and the app's Inbox hold their own.
//
// One press is one message, whatever is lost on the way: its key stays with the same words until an answer comes, and the
// service sends one key once. A reply no answer came for is also known by its key once a list shows it.
import { useCallback, useSyncExternalStore } from 'react';
import type { MessageReply, ReplyAnswer, ToldMessage, ToldReply } from '@shared/messages/model';

export interface Draft {
  readonly text: string;
  readonly sending: boolean;
  // of the last press: nothing was sent, or it is not known; `changed`: not known, and the words are others now
  readonly trouble: { why: string } | 'unsure' | 'changed' | null;
}
interface Kept extends Draft { readonly pressed: { key: string; text: string; lost: boolean } | null } // `lost`: one of its answers was

export interface ReplyDesk {
  subscribe(listener: () => void): () => void;
  draft(message: string): Draft | null;
  begin(message: string): void;
  write(message: string, text: string): void;
  cancel(message: string): void;
  send(message: string): void;
  arrived(messages: readonly ToldMessage[]): void; // as a list read them
  clear(): void;
}

/** The message with this reply under it, and read. */
export const withReply = <M extends ToldMessage>(message: M, reply: ToldReply): M => ({ ...message, unread: false, replies: [...(message.replies ?? []).filter(({ key }) => key !== reply.key), reply] });

const same = (a: string, b: string): boolean => a.trim() === b.trim(); // as they are sent

// A version 4 UUID in lower case. `crypto.randomUUID` is not there on a page served without TLS under a name of its own.
const newKey = (): string =>
  '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (c) => (Number(c) ^ (crypto.getRandomValues(new Uint8Array(1))[0]! & (15 >> (Number(c) / 4)))).toString(16));

export function createReplyDesk(post: (asked: MessageReply) => Promise<ReplyAnswer>, sent: (message: string, reply: ToldReply) => void): ReplyDesk {
  const listeners = new Set<() => void>();
  let drafts: ReadonlyMap<string, Kept> = new Map();
  let era = 0;
  const put = (message: string, draft: Kept | null) => {
    const next = new Map(drafts);
    if (draft === null) next.delete(message);
    else next.set(message, draft);
    drafts = next;
    for (const listener of listeners) listener();
  };
  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    draft: (message) => drafts.get(message) ?? null,
    begin: (message) => void (!drafts.has(message) && put(message, { text: '', sending: false, trouble: null, pressed: null })),
    write(message, text) {
      const draft = drafts.get(message);
      if (draft === undefined || draft.sending) return;
      const doubt = draft.pressed?.lost === true ? (same(text, draft.pressed.text) ? 'unsure' : 'changed') : draft.trouble;
      put(message, { ...draft, text, trouble: doubt });
    },
    cancel: (message) => void (drafts.get(message)?.sending === false && put(message, null)),
    send(message) {
      const draft = drafts.get(message);
      if (draft === undefined || draft.sending || draft.text.trim() === '') return;
      const pressed = draft.pressed !== null && same(draft.pressed.text, draft.text) ? draft.pressed : { key: newKey(), text: draft.text, lost: false };
      const at = era;
      put(message, { ...draft, sending: true, trouble: null, pressed });
      void post({ message, key: pressed.key, text: pressed.text }).catch((): 'unsure' => 'unsure').then((answer) => {
        if (at !== era) return;
        if (answer !== 'unsure' && answer.ok) sent(message, answer.reply);
        const now = drafts.get(message);
        if (now?.pressed?.key !== pressed.key) return; // a list showed it already
        if (answer === 'unsure') put(message, { ...now, sending: false, trouble: 'unsure', pressed: { ...pressed, lost: true } });
        else if (answer.ok) put(message, null);
        else if ('unreached' in answer) put(message, { ...now, sending: false, trouble: pressed.lost ? 'unsure' : { why: answer.why } });
        else put(message, { ...now, sending: false, trouble: { why: answer.why }, pressed: null });
      });
    },
    arrived(messages) {
      for (const { id, replies } of messages) {
        const draft = drafts.get(id);
        if (draft?.pressed == null || !replies?.some(({ key }) => key === draft.pressed!.key)) continue;
        put(id, same(draft.text, draft.pressed.text) ? null : { ...draft, trouble: null, pressed: null }); // words written since are another reply's
      }
    },
    clear() {
      era += 1;
      drafts = new Map();
      for (const listener of listeners) listener();
    },
  };
}

/** Sends words again as a reply of their own, through the box, which keeps them where they are not taken. Nothing where
 * another is being written there. */
export function sendAgain(desk: ReplyDesk, message: string, text: string): void {
  if (desk.draft(message) !== null) return;
  desk.begin(message);
  desk.write(message, text);
  desk.send(message);
}

export const useDraft = (desk: ReplyDesk, message: string): Draft | null => useSyncExternalStore(desk.subscribe, useCallback(() => desk.draft(message), [desk, message]));
