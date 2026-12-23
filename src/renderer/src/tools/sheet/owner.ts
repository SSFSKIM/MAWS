// Which one place draws a session's question sheet (the hosted store's H8, docs/doperpowers/plans/2026-12-22-hosted-store-
// h8-app.md, section 6, "A session whose Mac is offline"). One rule, `ownerOf`, read by all that draw a sheet or open one:
// the main area (../../session/offline), the side sheet (./SheetTool.tsx) and `openSheet` (./in-main.ts).
//
// - `page`: the main area, in the chat's place. While its Mac is offline and there is no chat to show, from when the
//   session is on screen there; and from then until its question is answered or the session is left, so it never changes
//   under a field being typed in.
// - `beside`: the side sheet, wherever it is in view; and of an awake Mac, where it has always been. One that stood there
//   as its Mac went keeps the sheet until the person next brings the session on screen in the main area; where it was on
//   screen already, for as long as the side sheet has the keyboard or an answer begun. Nothing of the app's own moves a
//   field that is typed in, or what the main area shows.
// - `strip`: the main area, over a chat, with no side sheet in view.
//
// A Mac is away once the roster shows it offline and main's word of it says so too (`remote.attention`): the two come in
// no fixed order, and between them what was drawn stays.
import { useCallback, useLayoutEffect, useSyncExternalStore } from 'react';
import { create } from 'zustand';
import type { AppSessionId } from '@shared/graph/ids';
import { questionOfItem } from '@shared/attention/sheet-item';
import { isAddress, machineOf } from '@shared/machine/address';
import { linkPhaseNow, usePhaseClock } from '../../app/machine-mark';
import { ipc } from '../../ipc/client';
import { conversationsDrawn } from '../../session/in-view';
import { cardSession } from '../../shell/floating';
import { selectPendingOf, useAttention } from '../../stores/attention';
import { useLayout, type LayoutState } from '../../stores/layout';
import { useMachines } from '../../stores/machines';
import { selectSheetMemory, useSheets, type SheetsState } from '../../stores/sheet';
import { sideInView } from '../../stores/spaces';
import { useTranscriptStore } from '../../stores/transcript';
import { otherMacs } from '../../task-board-app/other-macs';
import { storedOn, underWay, waitingOn } from './stored';

export type SheetOwner = 'page' | 'beside' | 'strip';

/** How the main area stands to a session whose Mac is away: not on screen; there as the Mac went; there since. */
export type OnScreen = 'no' | 'stood' | 'came';
/** The rule. `held`: how the main area draws it now; `away`: its Mac is offline; `beside`: a side sheet is in view, and
 * whether the person is at it. */
export function ownerOf({ held, away, chat, main, beside }: { held: 'page' | 'strip' | null; away: boolean; chat: boolean; main: OnScreen; beside: 'idle' | 'used' | null }): SheetOwner {
  if (held === 'page') return 'page';
  if (away && !chat) return beside !== null && (main === 'no' || (main === 'stood' && beside === 'used')) ? 'beside' : 'page';
  return beside !== null || (held === null && !away) ? 'beside' : 'strip';
}

/** Whether the person sees the session's tab: a page, the Overview, the right sidebar and the floating chat can each be in
 * its place. */
export function onScreen(layout: LayoutState, row: AppSessionId): boolean {
  return cardSession(layout) !== row && conversationsDrawn(layout).some(({ session, covered }) => session === row && !covered);
}

/** What the main area says of a session it shows: whether there is a chat, the sheets it draws, whether as the page's,
 * and whether it was on screen as its Mac went. */
export interface InMain { chat: boolean; sheets: string; page: boolean; stood: boolean }
const useInMain = create<{ rows: ReadonlyMap<AppSessionId, InMain> }>(() => ({ rows: new Map() }));
/** The sessions with a side sheet in view: the sheet it draws, by key, and whether the person is at it. */
interface Beside { key: string | null; used: boolean }
const useBeside = create<{ rows: ReadonlyMap<AppSessionId, Beside> }>(() => ({ rows: new Map() }));

const withRow = <T>(rows: ReadonlyMap<AppSessionId, T>, row: AppSessionId, value: T): Map<AppSessionId, T> => new Map(rows).set(row, value);
const withoutRow = <T>(rows: ReadonlyMap<AppSessionId, T>, row: AppSessionId): Map<AppSessionId, T> => new Map([...rows].filter(([id]) => id !== row));

/** Says what the main area draws of the session, while it is mounted. */
export function useDrawnInMain(row: AppSessionId, { chat, sheets, page, stood }: InMain): void {
  useLayoutEffect(() => {
    const own: InMain = { chat, sheets, page, stood };
    useInMain.setState(({ rows }) => ({ rows: withRow(rows, row, own) }));
    return () => useInMain.setState(({ rows }) => (rows.get(row) === own ? { rows: withoutRow(rows, row) } : {}));
  }, [row, chat, sheets, page, stood]);
}
/** Says that the session's side sheet is in view, which sheet it draws, and whether the person is at it. */
export function useDrawnBeside(row: AppSessionId, inView: boolean, key: string | null, used: boolean): void {
  useLayoutEffect(() => {
    if (!inView) return;
    useBeside.setState(({ rows }) => ({ rows: withRow(rows, row, { key, used }) }));
    return () => useBeside.setState(({ rows }) => ({ rows: withoutRow(rows, row) }));
  }, [row, inView, key, used]);
}
/** The sheet a side sheet of the session draws, for the main area that shows it; null for none. */
export function useBesideOf(row: AppSessionId): { key: string; used: boolean } | null {
  const key = useBeside((s) => s.rows.get(row)?.key ?? null);
  const used = useBeside((s) => s.rows.get(row)?.used === true);
  return key === null ? null : { key, used };
}

/** The session's chat, as this window has read it. */
export const chatRead = (row: AppSessionId) => (state: ReturnType<typeof useTranscriptStore.getState>): boolean => (state.entries[row]?.rows.length ?? 0) > 0;
/** An act of this window's on the sheet says something the person has not put away: a Send that was not applied. */
export const noted = (state: Pick<SheetsState, 'memories'>, key: string): boolean => selectSheetMemory(state, key).acts.some((act) => act.note !== null);

export const isAway = (row: AppSessionId): boolean => linkPhaseNow(machineOf(row)) === 'offline' && useAttention.getState().offline.has(machineOf(row));

/** The sheets of a session the main area draws, or would: those it draws now, and while its Mac is away those with a
 * question that waits, an answer under way or a note. */
export function sheetsInMain(row: AppSessionId): string[] {
  const attention = useAttention.getState();
  const now = useInMain.getState().rows.get(row)?.sheets ?? '';
  const stand = isAway(row) ? storedOn(attention, row).filter((key) => waitingOn(attention, row, key) > 0 || underWay(key, true) || noted(useSheets.getState(), key)) : [];
  return [...new Set([...(now === '' ? [] : now.split('\n')), ...stand])];
}

/** The place that draws the session's sheet, or will once the session is shown. `asks`: for a side sheet in view, which
 * may not have drawn anything yet. */
export function sheetOwner(row: AppSessionId, asks = false): SheetOwner {
  if (!isAddress(row) || machineOf(row) === ipc.localMachine) return 'beside';
  const main = useInMain.getState().rows.get(row);
  const held = main === undefined || main.sheets === '' ? null : main.page ? 'page' : 'strip';
  const away = isAway(row);
  // with nothing of a sheet to show, the main area is as it always was, and so is the side sheet
  if (held === null && !(away && (sheetsInMain(row).length > 0 || selectPendingOf(useAttention.getState(), row).some((item) => questionOfItem(item.id) !== null)))) return 'beside';
  const chat = main?.chat ?? chatRead(row)(useTranscriptStore.getState());
  const drawn = useBeside.getState().rows.get(row);
  // over a chat, one that will be in view once the session is shown has it already
  const soon = main === undefined && chat && sideInView(useLayout.getState(), row).some((tab) => tab.kind === 'tool' && tab.toolId === 'sheet');
  const beside = drawn?.key != null ? (drawn.used ? 'used' : 'idle') : asks || soon ? 'idle' : null;
  return ownerOf({ held, away, chat, main: main === undefined || !onScreen(useLayout.getState(), row) ? 'no' : main.stood ? 'stood' : 'came', beside });
}

const STORES = [useAttention, useInMain, useBeside, useLayout, useMachines, useSheets, useTranscriptStore];
/** `sheetOwner`, followed in a render. */
export function useSheetOwner(row: AppSessionId, asks = false): SheetOwner {
  usePhaseClock(); // a phase turns with time alone too
  const subscribe = useCallback((listener: () => void) => {
    if (!isAddress(row) || machineOf(row) === ipc.localMachine) return () => {};
    const offs = [...STORES.map((store) => store.subscribe(listener)), otherMacs.subscribe(listener)];
    return () => offs.forEach((off) => off());
  }, [row]);
  return useSyncExternalStore(subscribe, () => sheetOwner(row, asks));
}
