// What a session said to the person since they last looked, whole, for the status beside a project's list
// (docs/doperpowers/specs/2026-12-22-attention-sidebar-design.md, "Words"): its messages through the message tool, its
// marked questions and messages, and the end of a turn the person started. A session no tab shows has none of this in the
// stores, whose digest keeps one line. So its newest history is asked of the engine host as a tab asks it
// (`session.events`), only for a session that has something unread and once the selection rests on it: the host then
// follows that transcript for two minutes. Asking shows the session nowhere and marks nothing read.
import { useEffect, useState } from 'react';
import type { SessionEvent } from '@shared/graph/events';
import type { AppSessionId } from '@shared/graph/ids';
import type { MawsBridge } from '@shared/ipc/schema';
import { machineOf } from '@shared/machine/address';
import { finishedTextOf, messageOfCall } from '@shared/owner/to-human-items';
import { parse } from '@shared/owner/to-human-parser';
import { readable, useWhileShown } from '../app/shown';
import { ipc } from '../ipc/client';
import { useSessions } from '../stores/sessions';
import { inputOf } from '../triage/places';

export interface Said { id: string; at: string; text: string }

const MAX = 20; // the newest; a session left for a week is read by opening it

// The marked parts of a text as Markdown, a question with its choices; null for a text with none
function markedParts(text: string): string[] | null {
  const parts = parse(text).filter((part) => part.kind === 'to-human' || part.kind === 'need-input' || part.kind === 'essential');
  if (parts.length === 0) return null;
  return parts.map((part) => [part.text.trim(), ('choices' in part ? (part.choices ?? []) : []).map((choice) => `- ${choice.text}`).join('\n')].filter(Boolean).join('\n\n'));
}

/** Oldest first. `running`: the last turn goes on, so its last words are not its answer yet. */
export function messagesSince(events: readonly SessionEvent[], since: number, running: boolean): Said[] {
  const said: Said[] = [];
  const calls = new Map<string, string>();
  let persons = false; // the open turn is the person's
  let answer: Said | null = null; // its words since its last tool call
  const settle = () => {
    if (persons && answer !== null) said.push(answer);
    answer = null;
  };
  for (const event of events) {
    if (event.agentId !== null) continue;
    switch (event.kind) {
      case 'turn.started':
        settle();
        persons = event.origin === null || event.origin === 'human';
        break;
      case 'user.message':
        if (event.origin === 'interrupt-marker') [persons, answer] = [false, null];
        else if (event.origin === 'human' && !event.isSynthetic) persons = true; // a steer, whose answer is the turn's end
        break;
      case 'tool.use': {
        if (event.parentToolUseId !== null) break;
        answer = null;
        const message = messageOfCall(event, null);
        if (message !== null) calls.set(event.toolUseId, message.text);
        break;
      }
      case 'tool.result': {
        const text = calls.get(event.toolUseId);
        calls.delete(event.toolUseId);
        if (text !== undefined && !event.isError) said.push({ id: event.toolUseId, at: event.at, text });
        break;
      }
      case 'assistant.block.complete': {
        const block = finishedTextOf(event);
        if (block === null || block.text.trim() === '') break;
        const marked = markedParts(block.text);
        if (marked !== null) said.push(...marked.map((text, i) => ({ id: `${event.id}:${i}`, at: event.at, text })));
        else answer = { id: event.id, at: event.at, text: answer === null ? block.text : `${answer.text}\n\n${block.text}` };
        break;
      }
      case 'turn.ended':
        if (event.isError) answer = null;
        settle();
        persons = false;
        break;
    }
  }
  if (!running) settle();
  return said.filter(({ at }) => Date.parse(at) > since).slice(-MAX);
}

// ---- the read ---------------------------------------------------------------------------------------------------------

const ms = (at: string | null | undefined): number => (at == null ? Number.NEGATIVE_INFINITY : Date.parse(at));
/** Since when what the session says is unread, and its last word to the person; null with nothing unread. */
export function unreadSince(id: AppSessionId): { since: number; saidAt: number } | null {
  const input = inputOf(id);
  if (input === null) return null;
  const since = Math.max(ms(input.shown === undefined ? input.lookAt : input.shown.lookAt), ms(input.promptAt));
  const saidAt = ms(input.addressedAt);
  return saidAt > since ? { since, saidAt } : null;
}

export type Unread = { status: 'none' } | { status: 'reading' } | { status: 'read'; said: Said[] } | { status: 'failed' };
const NONE: Unread = { status: 'none' };
const READING: Unread = { status: 'reading' };

export const SETTLE_MS = 200; // arrowing down a list reads nothing of the rows passed over
const AGAIN_MS = 700;
const TRIES = 20; // a transcript the host is still reading through answers nothing yet

const kept = new Map<string, Said[]>(); // by session and last word, so going back to a row reads nothing again
const KEPT_MAX = 30;
export const clearUnread = (): void => kept.clear();

async function read(client: MawsBridge, id: AppSessionId, live: () => boolean): Promise<SessionEvent[] | null> {
  for (let tries = 0; tries < TRIES && live(); tries++) {
    const answer = await client.invoke('session.events', { appSessionId: id, afterSeq: null, limit: null, ...(machineOf(id) === client.localMachine && { provisional: true as const }) });
    if (!answer.ok) return null;
    if (answer.value.complete || answer.value.events.length > 0 || answer.value.historyUnavailable === true) return answer.value.events;
    await new Promise((resolve) => setTimeout(resolve, AGAIN_MS));
  }
  return null;
}

const sessionsStore = readable(useSessions);

export function useUnread(id: AppSessionId, running: boolean, client: MawsBridge = ipc): Unread {
  // as one string, so a session's stream draws nothing here until it says something new to the person
  const key = useWhileShown(sessionsStore, () => {
    const unread = unreadSince(id);
    return unread === null ? null : `${id} ${unread.since} ${unread.saidAt}`;
  });
  const [answer, setAnswer] = useState<{ key: string; state: Unread } | null>(null);
  useEffect(() => {
    if (key === null || kept.has(key)) return;
    let live = true;
    const timer = setTimeout(() => {
      void read(client, id, () => live).then((events) => {
        if (events !== null) {
          kept.set(key, messagesSince(events, unreadSince(id)?.since ?? Number.POSITIVE_INFINITY, running));
          if (kept.size > KEPT_MAX) kept.delete(kept.keys().next().value!);
        }
        if (live) setAnswer({ key, state: events === null ? { status: 'failed' } : { status: 'read', said: kept.get(key)! } });
      });
    }, SETTLE_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [key, id, running, client]);
  if (key === null) return NONE;
  const had = kept.get(key);
  return had !== undefined ? { status: 'read', said: had } : answer?.key === key ? answer.state : READING;
}
