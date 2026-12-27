// A stand-in for main's records of the messages a person sent (src/main/intents/), for renderer tests: `fakeClient`
// answers `intent.*` with it unless a test answers them itself. A message goes on as the command it names, asked of the
// same fake, so a test stages `session.send`'s answer as it stages any other; the record follows that answer.
import type { Intent } from '../../src/shared/ipc/schema/intent';
import { unknownWords, notSentWords } from '../../src/shared/intent/words';

type Answer = { ok: true; value: unknown } | { ok: false; error: { code: string; message: string; issues?: unknown } };
export type FakeIntents = { answer(name: string, input: unknown, opts?: unknown): Promise<Answer> | undefined; intents: Map<string, Intent>; set(id: string, change: Partial<Intent>): void; add(intent: Partial<Intent> & Pick<Intent, 'id' | 'to'>): void };

const done = (value?: unknown): Promise<Answer> => Promise.resolve({ ok: true, value });
const gone = (): Promise<Answer> => Promise.resolve({ ok: false, error: { code: 'internal', message: 'no such message' } });

export function fakeIntents(invoke: (name: string, input: unknown, opts?: unknown) => Promise<Answer>, emit: (name: string, payload: unknown) => void): FakeIntents {
  const intents = new Map<string, Intent>();
  const blank = { kind: 'message', machine: null, pressedAt: 0, stands: 'ready', asking: false, hold: null, why: null, code: null, doubt: false, text: '', doc: null, draft: null, messageUuid: null, queueId: null, seen: false, request: null } as const;
  const set = (id: string, change: Partial<Intent>) => {
    const held = intents.get(id);
    if (held === undefined) return;
    const next = { ...held, ...change };
    intents.set(id, next);
    const sameDoc = next.doc === held.doc; // as main leaves it out
    emit('intent.changed', { intent: sameDoc ? { ...next, doc: null } : next, sameDoc });
  };
  const drop = (id: string) => {
    if (intents.delete(id)) emit('intent.gone', { id });
  };
  const settle = (id: string) => {
    const held = intents.get(id);
    if (held?.stands === 'landed' && held.seen && held.draft === null) drop(id);
  };
  const heard = (id: string, answer: Answer) => {
    if (!answer.ok) {
      const issues = answer.error.issues as { unknown?: unknown } | undefined;
      const unsure = answer.error.code === 'timeout' || issues?.unknown !== undefined;
      return set(id, unsure ? { stands: 'unknown', why: unknownWords(null) } : { stands: 'not-sent', why: notSentWords(answer.error.message) });
    }
    const value = (answer.value ?? {}) as { state?: string; reason?: string; message?: string; uuid?: string; messageUuid?: string; queueId?: string };
    if (value.state === 'refused') return set(id, { stands: 'not-sent', why: notSentWords(value.reason ?? value.message ?? '') });
    if (value.state === 'unconfirmed') return set(id, { stands: 'taken' });
    if (value.state === 'unknown') return set(id, { stands: 'unknown', why: unknownWords(null) });
    set(id, { stands: 'landed', messageUuid: value.uuid ?? value.messageUuid ?? null, queueId: value.queueId ?? null });
  };
  return {
    intents,
    set,
    add: (intent) => {
      intents.set(intent.id, { ...blank, ...intent });
      emit('intent.changed', { intent: intents.get(intent.id), sameDoc: false });
    },
    answer(name, asked, opts) {
      const input = (asked ?? {}) as { id: string; to: string; pressedAt: number; draft?: string | null; stored?: boolean; text?: string; doc?: unknown; name: string; input: unknown; why: string | null; code?: string };
      const held = intents.get(input.id);
      switch (name) {
        case 'intent.begin': {
          const same = input.draft == null ? undefined : [...intents.values()].find((intent) => intent.to === input.to && intent.draft === input.draft);
          if (same !== undefined) return done({ id: same.id, joined: true });
          intents.set(input.id, { ...blank, id: input.id, to: input.to, pressedAt: input.pressedAt, text: input.text ?? null, doc: input.doc, draft: input.draft ?? null });
          emit('intent.changed', { intent: intents.get(input.id), sameDoc: false });
          return done({ id: input.id, joined: false });
        }
        case 'intent.start':
          if (held === undefined) return done({ started: false });
          set(input.id, { stands: 'out' });
          return done({ started: true });
        case 'intent.send':
          if (held === undefined) return gone();
          set(input.id, { stands: 'out' });
          return invoke(input.name, input.input, opts).then((answer) => {
            heard(input.id, answer);
            return { ok: true, value: answer } as Answer;
          });
        case 'intent.cancel':
        case 'intent.close': {
          const won = held !== undefined && (name === 'intent.cancel' ? held.stands === 'ready' : ['not-sent', 'unknown', 'taken'].includes(held.stands));
          // what is not known of an earlier attempt is not forgotten because a later one was taken back
          if (won && name === 'intent.cancel' && held.doubt) set(input.id, { stands: 'unknown', why: unknownWords(null), doubt: false });
          else if (won) drop(input.id);
          return done({ won });
        }
        case 'intent.end':
          if (input.why === null) drop(input.id);
          else set(input.id, { stands: 'not-sent', why: input.why, ...(input.text !== undefined && { text: input.text, doc: input.doc }) });
          return done();
        case 'intent.again': {
          const won = held !== undefined && (held.stands === 'not-sent' || held.stands === 'unknown');
          if (won) set(input.id, { stands: 'ready', why: null, pressedAt: input.pressedAt, doubt: held.stands === 'unknown' });
          return done({ won });
        }
        case 'intent.seen':
          set(input.id, { seen: true });
          settle(input.id);
          return done();
        case 'intent.words':
          set(input.id, { ...(input.draft !== undefined && { draft: input.draft }), ...(input.text !== undefined && { text: input.text, doc: input.doc }) });
          settle(input.id);
          return done();
        case 'intent.list':
          return done({ intents: [...intents.values()] });
        case 'intent.unkept':
          return done();
        default:
          return undefined;
      }
    },
  };
}
