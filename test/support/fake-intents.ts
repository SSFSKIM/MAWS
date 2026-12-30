// A stand-in for main's records of the messages a person sent (src/main/intents/), for renderer tests: `fakeClient`
// answers `intent.*` with it unless a test answers them itself. A message goes on as the command it names, asked of the
// same fake, so a test stages `session.send`'s answer as it stages any other; the record follows that answer.
import type { Intent } from '../../src/shared/ipc/schema/intent';
import { UNKNOWN_MEDIA, wordsAfterFiles, NO_LONGER_WORDS, notSentWords, unknownWords } from '../../src/shared/intent/words';

type Answer = { ok: true; value: unknown } | { ok: false; error: { code: string; message: string; issues?: unknown } };
export type FakeIntents = { answer(name: string, input: unknown, opts?: unknown): Promise<Answer> | undefined; intents: Map<string, Intent>; boxing: ReadonlyMap<string, Intent> /* those edited whose words main keeps until a box has them */; set(id: string, change: Partial<Intent>): void; add(intent: Partial<Intent> & Pick<Intent, 'id' | 'to'>): void };

const done = (value?: unknown): Promise<Answer> => Promise.resolve({ ok: true, value });
const gone = (): Promise<Answer> => Promise.resolve({ ok: false, error: { code: 'internal', message: 'no such message' } });

export function fakeIntents(invoke: (name: string, input: unknown, opts?: unknown) => Promise<Answer>, emit: (name: string, payload: unknown) => void): FakeIntents {
  const intents = new Map<string, Intent>();
  const boxing = new Map<string, Intent>();
  const onDisk = new Set<string>(); // those that wait, or did: main keeps their words
  const blank = { kind: 'message', machine: null, pressedAt: 0, stands: 'ready', asking: false, hold: null, why: null, code: null, press: 1, hidden: false, after: false, less: false, doubt: false, text: '', doc: null, draft: null, messageUuid: null, queueId: null, waitable: false, until: null, back: false, seen: false, request: null, appearance: null, lane: null } as const;
  const set = (id: string, change: Partial<Intent>) => {
    const held = intents.get(id);
    if (held === undefined) return;
    const next = { ...held, ...change };
    if (next.stands === 'waits' || next.stands === 'asks') onDisk.add(id);
    intents.set(id, next);
    const sameDoc = next.doc === held.doc; // as main leaves it out
    emit('intent.changed', { intent: sameDoc ? { ...next, doc: null } : next, sameDoc });
  };
  const drop = (id: string) => {
    if (intents.delete(id)) emit('intent.gone', { id });
  };
  const settle = (id: string) => {
    const held = intents.get(id);
    if (held?.draft === null && (held.hidden ? held.stands !== 'taken' : held.stands === 'landed' && held.seen)) drop(id);
  };
  const heard = (id: string, answer: Answer) => {
    if (!answer.ok) {
      const issues = answer.error.issues as { unknown?: unknown } | undefined;
      const unsure = answer.error.code === 'timeout' || issues?.unknown !== undefined;
      return set(id, unsure ? { stands: 'unknown', why: unknownWords(null) } : { stands: 'not-sent', why: notSentWords(answer.error.message), code: ((answer.error.issues as { refusal?: string } | null | undefined)?.refusal ?? null) });
    }
    const value = (answer.value ?? {}) as { state?: string; reason?: string; message?: string; uuid?: string; messageUuid?: string; queueId?: string };
    if (value.state === 'refused') return set(id, { stands: 'not-sent', why: notSentWords(value.reason ?? value.message ?? '') });
    if (value.state === 'unconfirmed') return set(id, { stands: 'taken' });
    if (value.state === 'unknown') return set(id, { stands: 'unknown', why: unknownWords(null) });
    set(id, { stands: 'landed', messageUuid: value.uuid ?? value.messageUuid ?? null, queueId: value.queueId ?? null });
  };
  return {
    intents,
    boxing,
    set,
    add: (intent) => {
      intents.set(intent.id, { ...blank, ...intent });
      if (intent.stands === 'waits' || intent.stands === 'asks') onDisk.add(intent.id);
      emit('intent.changed', { intent: intents.get(intent.id), sameDoc: false });
    },
    answer(name, asked, opts) {
      const input = (asked ?? {}) as { id: string; to: string; pressedAt: number; after?: boolean; draft?: string | null; text?: string; doc?: unknown; name: string; input: unknown; remaining?: { text: string; doc: unknown } | null; press: number; is?: string; as?: string; of?: string; why?: string; less?: true };
      const held = intents.get(input.id);
      switch (name) {
        case 'intent.begin': {
          const same = input.draft == null ? undefined : [...intents.values()].find((intent) => intent.to === input.to && intent.draft === input.draft && !intent.hidden);
          if (same !== undefined) return done({ id: same.id, joined: true, press: same.press });
          intents.set(input.id, { ...blank, id: input.id, to: input.to, pressedAt: input.pressedAt, text: input.text ?? null, doc: input.doc, draft: input.draft ?? null, after: input.after ?? false });
          emit('intent.changed', { intent: intents.get(input.id), sameDoc: false });
          return done({ id: input.id, joined: false, press: 1 });
        }
        case 'intent.start':
          if (held?.press !== input.press || held.stands !== 'ready') return done({ started: false });
          set(input.id, { stands: 'out' });
          return done({ started: true });
        case 'intent.send':
          if (held?.press !== input.press || !['ready', 'out'].includes(held.stands)) return gone();
          set(input.id, { stands: 'out' });
          return invoke(input.name, input.input, opts).then((answer) => {
            const media = input.name === 'laneA.media' && answer.ok ? answer.value as { state: string; result?: { interrupted?: boolean } } : null;
            if (media?.state === 'done' && input.remaining) {
              const held = media.result?.interrupted ? { stands: 'not-sent' as const, why: notSentWords(wordsAfterFiles('the connection was interrupted')) } : {};
              set(input.id, { ...input.remaining, less: true, ...held });
            } else if (media?.state === 'unknown') set(input.id, { stands: 'unknown', why: UNKNOWN_MEDIA });
            else heard(input.id, answer);
            return { ok: true, value: answer } as Answer;
          });
        case 'intent.cancel':
        case 'intent.close': {
          const won = held !== undefined && held.press === input.press && (name === 'intent.cancel' ? ['ready', 'waits'] : ['not-sent', 'unknown', 'waits', 'asks', ...(input.as === 'dismiss' ? ['taken'] : [])]).includes(held.stands);
          // what is not known of an earlier attempt is not forgotten because a later one was taken back
          if (won && name === 'intent.cancel' && held.stands === 'waits') set(input.id, { stands: 'not-sent', why: NO_LONGER_WORDS(held.machine ?? ''), until: null });
          else if (won && name === 'intent.cancel' && held.doubt) set(input.id, { stands: 'unknown', why: unknownWords(null), doubt: false });
          else if (won && input.as === 'dismiss') {
            set(input.id, { hidden: true });
            settle(input.id);
          } else if (won) {
            if (name === 'intent.close' && onDisk.has(input.id)) boxing.set(input.id, held);
            drop(input.id);
          }
          return done({ won });
        }
        case 'intent.wait': {
          const won = held !== undefined && held.press === input.press && held.waitable;
          if (won) set(input.id, { stands: 'waits', why: null, code: null, waitable: false, until: Date.now() + 86_400_000 });
          return done({ won });
        }
        case 'intent.boxed':
          boxing.delete(input.id);
          return done();
        case 'intent.end':
          if (held?.press !== input.press) return done();
          if (input.is === 'back') drop(input.id);
          else set(input.id, { stands: input.is as Intent['stands'], why: input.why ?? null });
          return done();
        case 'intent.again': {
          const won = held !== undefined && held.press === input.press && ['not-sent', 'unknown', 'asks'].includes(held.stands);
          if (won) set(input.id, { stands: 'ready', why: null, pressedAt: input.pressedAt, press: held.press + 1, doubt: held.stands === 'unknown', waitable: false, back: false });
          return done({ won, press: held === undefined ? 0 : held.press + (won ? 1 : 0) });
        }
        case 'intent.seen':
          set(input.id, { seen: true });
          settle(input.id);
          return done();
        case 'intent.words':
          if (input.of !== undefined && held?.draft !== input.of) return done();
          set(input.id, { ...(input.draft !== undefined && { draft: input.draft }), ...(input.text !== undefined && { text: input.text, doc: input.doc }), ...(input.less && { less: true }) });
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
