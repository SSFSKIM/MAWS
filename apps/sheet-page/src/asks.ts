// The page's questions asked with the tool before the sheet (docs/doperpowers/specs/2026-12-25-other-questions-design.md):
// the open ones as the server last listed them, what the person has chosen and typed for each, and what became of an
// answer. A draft lives in this tab alone. One that left the list stays where it was drawn, as it ended, while there is
// something to say of it: an answer sent from here, or a draft of the person's that can no longer be sent.
import { answersOf, emptyDraft, type AskAnswered, type AskDraft, type AskGiven, type OpenAsk } from '@shared/sheet/asks';
import type { AskStanding } from '../../../src/renderer/src/sheet';

export interface ShownAsk {
  ask: OpenAsk;
  draft: AskDraft;
  standing: AskStanding;
}

export interface AsksStore {
  state(): readonly ShownAsk[]; // oldest first
  subscribe(listener: () => void): () => void;
  heard(open: OpenAsk[]): void; // the server's whole list
  draft(id: string, draft: AskDraft): void;
  send(id: string): void;
  dismiss(id: string): void;
  moved(): void; // the person went to another place: those that ended leave
  reset(): void; // the pairing ended or changed
}

const ENDED: ReadonlySet<AskStanding['is']> = new Set(['sent', 'dismissed', 'gone', 'closed-unsure']);
/** Whether an ask still counts as a question to answer. */
export const isOpen = (standing: AskStanding): boolean => !ENDED.has(standing.is);

export function createAsksStore({ send: ask }: { send(given: AskGiven): Promise<AskAnswered> }): AsksStore {
  let state: readonly ShownAsk[] = [];
  let listed = new Set<string>(); // the ids of the server's last list
  let pairing = 0; // moved on by each reset: an answer asked for under an earlier pairing lands nowhere
  const listeners = new Set<() => void>();

  const set = (next: readonly ShownAsk[]) => {
    state = next;
    for (const listener of listeners) listener();
  };
  const change = (id: string, to: Partial<ShownAsk>) => set(state.map((each) => (each.ask.id === id ? { ...each, ...to } : each)));
  const shown = (id: string) => state.find((each) => each.ask.id === id);
  const written = (each: ShownAsk) => answersOf(each.ask, each.draft).some((answer) => answer !== null);

  // One the server no longer lists: null where nothing is left to say of it
  function gone(each: ShownAsk): ShownAsk | null {
    const { is } = each.standing;
    if (is === 'sending' || (ENDED.has(is) && is !== 'gone')) return each; // its answer says what became of it
    if (is === 'unsure') return { ...each, standing: { is: 'closed-unsure' } };
    return written(each) ? { ...each, standing: { is: 'gone' } } : null;
  }

  function give(id: string, given: AskGiven, done: AskStanding): void {
    if (shown(id)?.standing.is === 'sending') return;
    const under = pairing;
    change(id, { standing: { is: 'sending' } });
    void ask(given).then((answered) => {
      if (under !== pairing) return;
      const standing: AskStanding = answered.ok ? done : answered.why === 'refused' ? { is: 'refused', why: answered.message } : answered.why === 'gone' ? { is: 'gone' } : listed.has(id) ? { is: 'unsure' } : { is: 'closed-unsure' };
      const each = shown(id);
      if (each === undefined) return;
      const next = !listed.has(id) || standing.is === 'gone' ? gone({ ...each, standing }) : { ...each, standing };
      set(state.flatMap((entry) => (entry.ask.id !== id ? [entry] : next === null ? [] : [next])));
    });
  }

  return {
    state: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    heard(open) {
      const before = listed;
      listed = new Set(open.map(({ id }) => id));
      const next = open.map((each): ShownAsk => {
        const was = shown(each.id);
        if (was === undefined) return { ask: each, draft: emptyDraft(each), standing: { is: 'open' } };
        const { is } = was.standing;
        if (before.has(each.id) || !ENDED.has(is)) return { ...was, ask: each };
        // back in the list after it had left it: open as before, and where an answer was sent the session did not take it
        return { ...was, ask: each, standing: { is: is === 'gone' ? 'open' : 'back' } };
      });
      const left = state.flatMap((each) => (listed.has(each.ask.id) ? [] : (gone(each) ?? [])));
      set([...next, ...left].sort((a, b) => a.ask.askedAt.localeCompare(b.ask.askedAt)));
    },
    draft: (id, draft) => change(id, { draft }),
    send(id) {
      const each = shown(id);
      if (each !== undefined && written(each)) give(id, { id, answers: answersOf(each.ask, each.draft) }, { is: 'sent' });
    },
    dismiss: (id) => give(id, { id, dismiss: true }, { is: 'dismissed' }),
    moved() {
      if (state.some(({ standing }) => !isOpen(standing))) set(state.filter(({ standing }) => isOpen(standing)));
    },
    reset() {
      pairing += 1;
      listed = new Set();
      set([]);
    },
  };
}
