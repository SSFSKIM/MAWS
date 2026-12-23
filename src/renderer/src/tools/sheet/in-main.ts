// A sheet drawn in the main area, where its session's chat is (the hosted store's H8, docs/doperpowers/plans/2026-12-22-
// hosted-store-h8-app.md, section 6): while its Mac is offline, and after it for as long as the person is at it
// (../../session/offline). An open of one of its questions goes there, and adds no second drawing beside it. Nor does the main
// area draw one over a chat while the side column has it in view: it is drawn where the person has it, once.
import { useEffect, useLayoutEffect } from 'react';
import { create } from 'zustand';
import type { AppSessionId } from '@shared/graph/ids';
import { questionOfItem } from '@shared/attention/sheet-item';
import { addressOf, machineOf } from '@shared/machine/address';
import { linkPhaseNow } from '../../app/machine-mark';
import { selectPendingOf, useAttention, type AttentionState } from '../../stores/attention';
import { pageOpen, useLayout } from '../../stores/layout';
import { selectSheetMemory, useSheets, type SheetsState } from '../../stores/sheet';
import { conversationsInView, sideInView } from '../../stores/spaces';
import { useTranscriptStore } from '../../stores/transcript';
import { storedOn, underWay, waitingOn } from './stored';

/** The question last asked for on a session's sheet in the main area, until its card has taken the keyboard. */
interface Ask { key: string; id: string; request: number }
let requests = 0;
export const useSheetAsks = create<{ asks: ReadonlyMap<AppSessionId, Ask> }>(() => ({ asks: new Map() }));
export function dropAsk(appSessionId: AppSessionId): void {
  const { asks } = useSheetAsks.getState();
  if (!asks.has(appSessionId)) return;
  const left = new Map(asks);
  left.delete(appSessionId);
  useSheetAsks.setState({ asks: left });
}

/** An act of this window's on the sheet says something the person has not put away: a Send that was not applied. */
export const noted = (state: Pick<SheetsState, 'memories'>, key: string): boolean => selectSheetMemory(state, key).acts.some((act) => act.note !== null);
/** Whether a sheet has something for the person while its Mac is offline: a question that waits, an answer under way, a note. */
const stands = (attention: Pick<AttentionState, 'bySession'>, row: AppSessionId, key: string): boolean =>
  waitingOn(attention, row, key) > 0 || underWay(key, true) || noted(useSheets.getState(), key);

const drawn = new Map<AppSessionId, readonly string[]>();
/** Says which sheets of the session the main area draws, while it does. */
export function useDrawnInMain(appSessionId: AppSessionId, keys: string): void {
  useEffect(() => {
    if (keys === '') return;
    const held = keys.split('\n');
    drawn.set(appSessionId, held);
    return () => void (drawn.get(appSessionId) === held && drawn.delete(appSessionId));
  }, [appSessionId, keys]);
}

/** The sheets the side column has in view, by key. */
export const useSheetsBeside = create<{ keys: ReadonlySet<string> }>(() => ({ keys: new Set() }));
/** Says that the side column draws the sheet, while it is in view there. */
export function useDrawnBeside(key: string | null): void {
  useLayoutEffect(() => {
    if (key === null) return;
    useSheetsBeside.setState(({ keys }) => ({ keys: new Set(keys).add(key) }));
    return () => useSheetsBeside.setState(({ keys }) => ({ keys: new Set([...keys].filter((entry) => entry !== key)) }));
  }, [key]);
}
/** The session's chat, as this window has read it. */
export const chatRead = (appSessionId: AppSessionId) => (state: ReturnType<typeof useTranscriptStore.getState>): boolean => (state.entries[appSessionId]?.rows.length ?? 0) > 0;
/** The sheet is beside the session's chat, or will be once the session is shown. */
function besideChat(appSessionId: AppSessionId, sheet: string): boolean {
  const here = drawn.get(appSessionId);
  if (here?.includes(sheet) === true) return false;
  if (useSheetsBeside.getState().keys.has(sheet)) return true;
  return here === undefined && chatRead(appSessionId)(useTranscriptStore.getState()) && sideInView(useLayout.getState(), appSessionId).some((tab) => tab.kind === 'tool' && tab.toolId === 'sheet');
}

/**
 * Shows a session's sheet, at `questionId` when one is named, where the main area draws it or will once the session is
 * shown; false where it does not. `key`: the sheet the opener names; none, any of the session's.
 */
export function showInMain(appSessionId: AppSessionId, questionId: string | null, key: string | null): boolean {
  const machine = machineOf(appSessionId);
  const attention = useAttention.getState();
  const offline = linkPhaseNow(machine) === 'offline';
  const stood = offline ? storedOn(attention, appSessionId).filter((sheet) => stands(attention, appSessionId, sheet)) : [];
  const sheets = drawn.get(appSessionId) ?? stood;
  const sheet = key === null ? sheets[0] : sheets.find((entry) => entry === key);
  // A question only its Mac can take has its line there, and no card to put the keyboard on
  const lined = offline && selectPendingOf(attention, appSessionId).some((item) => {
    const question = questionOfItem(item.id);
    return question !== null && (questionId === null || question.questionId === questionId) && (key === null || addressOf(machine, question.session) === key);
  });
  if (sheet === undefined && !lined) return false;
  if (offline && stood.some((entry) => (key === null || entry === key) && besideChat(appSessionId, entry))) return false;
  const layout = useLayout.getState();
  if (pageOpen(layout) || layout.overviewOpen || !conversationsInView(layout).includes(appSessionId)) layout.goToChat(appSessionId);
  if (sheet !== undefined && questionId !== null) useSheetAsks.setState(({ asks }) => ({ asks: new Map(asks).set(appSessionId, { key: sheet, id: questionId, request: (requests += 1) }) }));
  return true;
}
