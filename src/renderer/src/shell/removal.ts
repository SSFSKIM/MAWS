// A session the person removes is asked about first, while it still exists and its files can still be written (session
// tabs, 2026-12-22, Binding 2): each kind of work in its space, in either place, shown or not, asks for its own tabs. A
// removal nobody here made asks nothing, and what is unsaved then goes to the home space (`registerUnsaved`).
import type { AppSessionId } from '@shared/graph/ids';
import type { TabRef } from '@shared/ipc/schema/layout';
import { useLayout } from '../stores/layout';
import { heldTabs } from '../stores/spaces';

/** What a tab's kind answers: `stay`, the person keeps it, so nothing is removed; `go`, nothing in it is unsaved; `drop`, unsaved, and the person lets it go. Null: not a tab of this kind. */
export type RemovalAnswer = 'stay' | 'go' | 'drop';
export type RemovalAsk = (tab: TabRef, session: AppSessionId) => Promise<RemovalAnswer> | null;

const asks = new Set<RemovalAsk>();
export function registerRemovalAsk(ask: RemovalAsk): () => void {
  asks.add(ask);
  return () => void asks.delete(ask);
}

const dropped = new Set<string>();
const keyOf = (session: AppSessionId, tabId: string) => `${session}|${tabId}`;
/** Whether the person let the tab's unsaved work go with its session, whose removal is under way: the home space takes nothing of it. */
export const letGo = (session: AppSessionId, tabId: string): boolean => dropped.has(keyOf(session, tabId));

/** The tabs that go with a session's space: not the tools shown in every session. */
export function goingWith(session: AppSessionId): TabRef[] {
  const state = useLayout.getState();
  const everywhere = new Set([...state.panelPinned, ...state.mainPins].map((ref) => ref.id));
  return heldTabs(state).flatMap(({ space, tab }) => (space === session && !everywhere.has(tab.id) ? [tab] : []));
}

export interface Removal {
  asked: ReadonlySet<string>; // the tabs some kind answered for
  end(): void; // the removal is over, whether or not it happened: what was let go counts as unsaved again if it is still there
}

/** Asks about what is unsaved in a session's space, one tab after another; null: the person keeps the session. */
export async function askBeforeRemoval(session: AppSessionId): Promise<Removal | null> {
  const asked = new Set<string>();
  const drops: string[] = [];
  for (const tab of goingWith(session)) {
    for (const ask of asks) {
      const question = ask(tab, session);
      if (question === null) continue;
      asked.add(tab.id);
      const answer = await question;
      if (answer === 'stay') return null;
      if (answer === 'drop') drops.push(keyOf(session, tab.id));
    }
  }
  for (const key of drops) dropped.add(key);
  return { asked, end: () => drops.forEach((key) => dropped.delete(key)) };
}
