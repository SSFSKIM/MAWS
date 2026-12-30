// Each tab's far window (RW10 P3), and what the way to a place is saying there. A tab has one window at most: another
// place replaces it, and leaving lets it go, with everything read into it. Over a conversation's window stands, at most,
// one of an agent it started, opened from it and as much history as it is. A tab is named by its session, or by itself
// where it was opened to read a conversation in (./open.ts) and has no present under its window.
import { create } from 'zustand';
import type { MessageUuid } from '@shared/graph/ids';
import { VOLATILE } from '../../lane-a/view/keep-place';
import { useTranscriptStore } from '../../stores/transcript';
import type { CellId, RowId, TurnId } from '../model/rows';
import { forgetTranscriptScroll } from '../view/scroll-carry';
import type { NoPlace } from './copy';
import type { FarWindow } from './window';

/** Where in a window to land, and the words to mark there. */
export interface Landing {
  message: MessageUuid;
  block?: number;
  cell?: CellId;
  turnId?: TurnId;
  words?: string;
  view?: 'report';
  /** Find went to it, and its own marks and bar are about to say so: the row it is in, which takes no keyboard. */
  found?: { target: RowId | CellId; turnId: TurnId | null };
}

export interface FarOpen {
  window: FarWindow;
  landing: Landing | null; // null: at its end, as an agent's transcript opens
  title: string | null; // an agent's
}

export type Going = { is: 'finding'; share: number | null } | { is: 'waiting'; machine: string };

export interface FarTab {
  open: FarOpen | null;
  agent: FarOpen | null; // over it
  mark: string | null; // the present's last row as the person left it: another says there are new messages
  going: Going | null;
  said: { why: NoPlace; machine: string; open: (() => void) | null } | null;
}

export const NO_FAR: FarTab = { open: null, agent: null, mark: null, going: null, said: null };

export const useFar = create<{ tabs: Readonly<Record<string, FarTab>> }>(() => ({ tabs: {} }));

export const farOf = (tab: string): FarTab => useFar.getState().tabs[tab] ?? NO_FAR;

export function setFar(tab: string, patch: Partial<FarTab>): void {
  useFar.setState(({ tabs }) => {
    const next = { ...(tabs[tab] ?? NO_FAR), ...patch };
    if (next.open === null && next.going === null && next.said === null) {
      if (tabs[tab] === undefined) return {};
      const rest = { ...tabs };
      delete rest[tab];
      return { tabs: rest };
    }
    return { tabs: { ...tabs, [tab]: next } };
  });
}

export function discard(window: FarWindow): void {
  window.close();
  // once nothing draws it: what left the tree in this commit still reads its rows
  setTimeout(() => {
    useTranscriptStore.getState().drop(window.key);
    forgetTranscriptScroll(window.key);
  });
}
const letGo = (open: FarOpen | null) => open !== null && discard(open.window);

/** The last thing the present shows, by which something new is told. */
export const lastOf = (tab: string): string | null => useTranscriptStore.getState().entries[tab]?.rows.findLast((row) => !VOLATILE.test(row.id))?.id ?? null;

export function openFar(tab: string, window: FarWindow, landing: Landing | null): void {
  const before = farOf(tab);
  setFar(tab, { open: { window, landing, title: null }, agent: null, mark: before.open === null ? lastOf(tab) : before.mark, going: null, said: null });
  letGo(before.agent);
  letGo(before.open);
}

export function openFarAgent(tab: string, window: FarWindow, title: string | null, landing: Landing | null = null): void {
  const { open, agent } = farOf(tab);
  if (open === null) return window.close();
  setFar(tab, { agent: { window, landing, title }, said: null });
  letGo(agent);
}

export function closeFarAgent(tab: string): void {
  const { agent } = farOf(tab);
  setFar(tab, { agent: null });
  letGo(agent);
}

/** All of it, of a tab that is no more. */
export function endFar(tab: string): void {
  leaveFar(tab);
  setFar(tab, { going: null, said: null });
}

/** Back to the present, which has been there all along. */
export function leaveFar(tab: string): void {
  const { open, agent } = farOf(tab);
  if (open === null) return;
  setFar(tab, { open: null, agent: null, mark: null });
  letGo(agent);
  letGo(open);
}
