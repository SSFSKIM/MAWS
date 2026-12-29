// Which one place draws a question sheet of a session (the hosted store's H8, docs/doperpowers/plans/2026-12-22-hosted-
// store-h8-app.md, section 6, "A session whose Mac is offline"). One rule, `ownerOf`, asked of one record at a time, since a
// session can hold several, and read by all that draw a sheet or open one: the main area (../../session/offline), the side
// sheet (./SheetTool.tsx) and `openSheet` (./in-main.ts).
//
// - `page`: the main area, in the chat's place, while its Mac is offline and there is no chat to show; and from then until
//   its question is answered or the session is left, so it never changes under a field being typed in.
// - `beside`: the side sheet that draws it; and of an awake Mac, where it has always been. Against the page it keeps the
//   record while the main area is covered, or while the person is at it in a session shown since before its Mac went. So
//   nothing of the app's own moves a field that is typed in, or what the main area shows.
// - `strip`: the main area, over a chat, with no side sheet that draws it.
//
// What covers a place for a while (a page, the sidebar over a narrow window) neither ends its tab nor moves
// what it owns: a side sheet counts while it is in its place, seen or not, and a session is shown anew when its tab is.
//
// A Mac is away once the roster shows it offline and main's word of it says so too (`remote.attention`): the two come in
// no fixed order, and between them what was drawn stays.
import { useCallback, useLayoutEffect, useSyncExternalStore } from 'react';
import { create } from 'zustand';
import type { AppSessionId } from '@shared/graph/ids';
import { questionOfItem } from '@shared/attention/sheet-item';
import { addressOf, isAddress, machineOf } from '@shared/machine/address';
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
import { hasConversation } from '../../transcript/model/rows'; // RW5
import { otherMacs } from '../../task-board-app/other-macs';
import { storedOn, underWay, waitingOn } from './stored';

export type SheetOwner = 'page' | 'beside' | 'strip';

/** The rule for one record. `draws`: how the main area draws it now; `covered`: the session's tab is not on screen there;
 * `stood`: it has been in front since before its Mac went. `beside`: a side sheet draws it, and whether the person is at it. */
export function ownerOf({ draws, away, chat, covered, stood, beside }: { draws: 'page' | 'strip' | null; away: boolean; chat: boolean; covered: boolean; stood: boolean; beside: 'idle' | 'used' | null }): SheetOwner {
  if (draws === 'page') return 'page';
  if (away && !chat) return beside !== null && (covered || (stood && beside === 'used')) ? 'beside' : 'page';
  return beside !== null || (draws === null && !away) ? 'beside' : 'strip';
}
/** How the main area draws a record of those it draws, joined; `key` null, any of them. */
export const drawsOf = (sheets: string, page: boolean, key: string | null): 'page' | 'strip' | null =>
  sheets === '' || (key !== null && !sheets.split('\n').includes(key)) ? null : page ? 'page' : 'strip';
export interface Beside { key: string | null; used: boolean }
/** Whether a side sheet draws a record; `key` null, any. */
export const besideOf = (side: Beside | null | undefined, key: string | null): 'idle' | 'used' | null =>
  side == null || side.key === null || (key !== null && side.key !== key) ? null : side.used ? 'used' : 'idle';

/** Whether the person sees the session's tab: a page, the right sidebar and the floating chat can each be in its place. */
export function onScreen(layout: LayoutState, row: AppSessionId): boolean {
  return cardSession(layout) !== row && conversationsDrawn(layout).some(({ session }) => session === row);
}

/** What the main area says of a session it shows: whether there is a chat, the sheets it draws, whether as the page's,
 * and whether its tab has been in front since before its Mac went. */
export interface InMain { chat: boolean; sheets: string; page: boolean; stood: boolean }
const useInMain = create<{ rows: ReadonlyMap<AppSessionId, InMain> }>(() => ({ rows: new Map() }));
/** The sessions with a side sheet in its place, seen or covered: the sheet it draws, by key, and whether the person is at it. */
const useSides = create<{ rows: ReadonlyMap<AppSessionId, Beside> }>(() => ({ rows: new Map() }));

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
/** Says that the session's side sheet is in its place, which sheet it draws, and whether the person is at it. */
export function useDrawnBeside(row: AppSessionId, inPlace: boolean, key: string | null, used: boolean): void {
  useLayoutEffect(() => {
    if (!inPlace) return;
    useSides.setState(({ rows }) => ({ rows: withRow(rows, row, { key, used }) }));
    return () => useSides.setState(({ rows }) => ({ rows: withoutRow(rows, row) }));
  }, [row, inPlace, key, used]);
}
/** The sheet a side sheet of the session draws, for the main area that shows it; null for none. */
export function useBeside(row: AppSessionId): Beside | null {
  const key = useSides((s) => s.rows.get(row)?.key ?? null);
  const used = useSides((s) => s.rows.get(row)?.used === true);
  return key === null ? null : { key, used };
}

/** The session's chat, as this window has read it. */
export const chatRead = (row: AppSessionId) => (state: ReturnType<typeof useTranscriptStore.getState>): boolean => hasConversation(state.entries[row]?.rows ?? []);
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

/**
 * The place that draws a record of the session, by its sheet key; null, whichever of them. `from`: `beside`, a side sheet in
 * its place, which may not have drawn anything yet; `open`, an open of it, answered as things stand once the session is
 * shown, so with nothing over it.
 */
export function sheetOwner(row: AppSessionId, key: string | null, from: 'beside' | 'open'): SheetOwner {
  if (!isAddress(row) || machineOf(row) === ipc.localMachine) return 'beside';
  const main = useInMain.getState().rows.get(row);
  const side = useSides.getState().rows.get(row);
  const of = key ?? (from === 'beside' ? (side?.key ?? null) : null);
  const draws = main === undefined ? null : drawsOf(main.sheets, main.page, of);
  const away = isAway(row);
  // with nothing of a sheet to show, the main area is as it always was, and so is the side sheet
  if (draws === null && !(away && stands(row, of))) return 'beside';
  const chat = main?.chat ?? chatRead(row)(useTranscriptStore.getState());
  // over a chat, one that will be in view once the session is shown has it already
  const soon = main === undefined && chat && sideInView(useLayout.getState(), row).some((tab) => tab.kind === 'tool' && tab.toolId === 'sheet');
  const covered = main === undefined || (from === 'beside' && !onScreen(useLayout.getState(), row));
  return ownerOf({ draws, away, chat, covered, stood: main?.stood === true, beside: besideOf(side, of) ?? (from === 'beside' || soon ? 'idle' : null) });
}
/** Whether a record of a session whose Mac is away has something for the person, or a question only that Mac can take. */
const stands = (row: AppSessionId, key: string | null): boolean =>
  sheetsInMain(row).some((sheet) => key === null || sheet === key) ||
  selectPendingOf(useAttention.getState(), row).some((item) => {
    const question = questionOfItem(item.id);
    return question !== null && (key === null || addressOf(machineOf(row), question.session) === key);
  });

const STORES = [useAttention, useInMain, useSides, useLayout, useMachines, useSheets, useTranscriptStore];
/** `sheetOwner` for a side sheet in its place, followed in a render. */
export function useSheetOwner(row: AppSessionId, key: string | null): SheetOwner {
  usePhaseClock(); // a phase turns with time alone too
  const subscribe = useCallback((listener: () => void) => {
    if (!isAddress(row) || machineOf(row) === ipc.localMachine) return () => {};
    const offs = [...STORES.map((store) => store.subscribe(listener)), otherMacs.subscribe(listener)];
    return () => offs.forEach((off) => off());
  }, [row]);
  return useSyncExternalStore(subscribe, () => sheetOwner(row, key, 'beside'));
}
