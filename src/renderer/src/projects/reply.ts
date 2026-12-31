// The reply to a session from outside its tab, kept by session: the words are one draft wherever a field for them is, on the
// row's hover card or under the session's status over Fleet. It survives a look at another row and the field's closing,
// and is in the composer once the session is opened (`handOver`), before what was written there. A send that is still out
// keeps its answer. One whose end is not known within 300 ms leaves the field for its line (RW6, `IntentLines`), which
// says the rest.
import { create } from 'zustand';
import type { AppSessionId } from '@shared/graph/ids';
import type { HumanPromptResult } from '../composer/submit/send-human-prompt';
import { beforeTyped, lessSent } from '../intents/field';
import { useSaidOf } from '../intents/IntentLines';
import { intentOf } from '../stores/intents';
import { STATUS } from './copy';
import { sendReplyTo } from './reply-follow';

interface Told { text: string; as: 'said' | 'failed' }
export interface Reply { value: string; sending: boolean; told: Told | null; line: string | null } // `line`: the message whose line says the rest of what became of it
const EMPTY: Reply = { value: '', sending: false, told: null, line: null };

const useReplies = create<{ of: ReadonlyMap<AppSessionId, Reply> }>(() => ({ of: new Map() }));
export const useReply = (id: AppSessionId): Reply => useReplies((s) => s.of.get(id) ?? EMPTY);
/** What a field says of the reply that left it: its end, or that its session has it once its line is over. */
export function useReplyTold(id: AppSessionId): Told | null {
  const { told, line } = useReply(id);
  const end = useSaidOf(line);
  return told ?? (end === 'landed' ? { as: 'said', text: STATUS.sent } : null);
}
let writer = 0; // a terminal's press may still be waiting after its line took the words
const sends = new Map<AppSessionId, object>(); // those that are out
export const clearReplies = (): void => forgetReplies(() => true);
/** The replies to the sessions `which` names go, what was written and what became of it: another person is at this Mac. */
export function forgetReplies(which: (id: AppSessionId) => boolean): void {
  writer++;
  for (const id of sends.keys()) if (which(id)) sends.delete(id);
  useReplies.setState(({ of }) => ({ of: new Map([...of].filter(([id]) => !which(id))) }));
}

function change(id: AppSessionId, by: Partial<Reply>): void {
  useReplies.setState(({ of }) => {
    const next = { ...(of.get(id) ?? EMPTY), ...by };
    const out = new Map(of);
    if (next.value === '' && !next.sending && next.told === null && next.line === null) out.delete(id);
    else out.set(id, next);
    return { of: out };
  });
}
// Words that come into the field take away what is said of the one before, but not the news still to come that it is sent.
function written(id: AppSessionId, value: string): void {
  const line = useReplies.getState().of.get(id)?.line ?? null;
  const stands = line === null ? undefined : intentOf(line)?.stands;
  change(id, { value, told: null, ...((stands === undefined || stands === 'landed') && { line: null }) });
}
/** RW6: a reply taken back from its line, before what was typed since. */
export const putBackReply = (id: AppSessionId, text: string): void => {
  written(id, beforeTyped(text, useReplies.getState().of.get(id)?.value ?? ''));
};
export const writeReply = written;

// What a send's end says, and whether the words are out of the field's hands
function endOf({ disposition, reason, intent }: HumanPromptResult): { told: Told | null; gone: boolean } {
  switch (disposition) {
    case 'refused':
    case 'held':
      return { told: { as: 'failed', text: reason ?? STATUS.notSent }, gone: false };
    case 'unconfirmed':
      return { told: intent === undefined ? { as: 'said', text: STATUS.queued } : null, gone: true };
    case 'sent':
      return { told: { as: 'said', text: STATUS.sent }, gone: true };
    case 'steered':
    case 'queued':
      return { told: { as: 'said', text: STATUS.queued }, gone: true };
  }
}

/** The message whose line says the rest of what became of it; null where the field says it. */
export async function sendReply(id: AppSessionId): Promise<string | null> {
  const { value, sending } = useReplies.getState().of.get(id) ?? EMPTY;
  if (sending || value.trim() === '') return null;
  const send = {};
  const author = writer;
  sends.set(id, send);
  change(id, { sending: true, told: null, line: null });
  let end: ReturnType<typeof endOf>;
  let line: string | null = null;
  try {
    const result = await sendReplyTo(id, value, () => author === writer);
    end = endOf(result);
    if (result.disposition === 'unconfirmed') line = result.intent ?? null;
  } catch (error) {
    end = { told: { as: 'failed', text: error instanceof Error ? error.message : STATUS.notSent }, gone: false };
  }
  if (sends.get(id) !== send) return null; // forgotten since, and it is another's field now
  sends.delete(id);
  const now = useReplies.getState().of.get(id)?.value ?? '';
  change(id, { sending: false, told: end.told, line, ...(end.gone && { value: lessSent(now, value) }) });
  return line;
}

/** The words of a reply not sent, taken out of the fields: they go on in the session's own composer. Null with none, or one on its way. */
export function takeReply(id: AppSessionId): string | null {
  const { value, sending } = useReplies.getState().of.get(id) ?? EMPTY;
  if (sending || value.trim() === '') return null;
  change(id, { value: '', told: null, line: null });
  return value;
}
