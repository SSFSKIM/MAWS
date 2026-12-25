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
  // the last try that reached the session, or may have: what it carried, and how the ask ends if it closes now
  tried?: { draft: AskDraft; ends: Extract<AskStanding, { is: 'sent' | 'dismissed' | 'closed-unsure' }> };
}

export interface AsksStore {
  state(): readonly ShownAsk[]; // oldest first
  subscribe(listener: () => void): () => void;
  heard(open: OpenAsk[]): void; // the server's whole list
  draft(id: string, draft: AskDraft): void;
  send(id: string): void;
  dismiss(id: string): void;
  left(ids: readonly string[]): void; // the person left the place these stood at: those that ended there were seen, and go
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
    if (each.tried !== undefined) return { ...each, draft: each.tried.draft, standing: each.tried.ends };
    return written(each) ? { ...each, standing: { is: 'gone' } } : null;
  }

  function give(id: string, given: AskGiven, done: { is: 'sent' | 'dismissed' }): void {
    const sent = shown(id);
    if (sent === undefined || sent.standing.is === 'sending') return;
    const under = pairing;
    change(id, { standing: { is: 'sending' } });
    void ask(given).then((answered) => {
      if (under !== pairing) return;
      const was = shown(id);
      if (was === undefined) return;
      const reached = answered.ok || answered.why === 'unsure';
      const each: ShownAsk = reached ? { ...was, tried: { draft: sent.draft, ends: answered.ok ? done : { is: 'closed-unsure' as const } } } : was;
      const standing: AskStanding = answered.ok ? done : answered.why === 'refused' ? { is: 'refused', why: answered.message } : { is: answered.why };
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
        // back in the list after it had left it: open as before, and where an answer was sent, not confirmed after all
        return { ...was, ask: each, standing: { is: was.tried === undefined ? 'open' : 'unsure' } };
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
    left(ids) {
      const seen = (each: ShownAsk) => !isOpen(each.standing) && ids.includes(each.ask.id);
      if (state.some(seen)) set(state.filter((each) => !seen(each)));
    },
    reset() {
      pairing += 1;
      listed = new Set();
      set([]);
    },
  };
}
