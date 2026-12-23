// The way to a sheet the main area draws (the hosted store's H8, docs/doperpowers/plans/2026-12-22-hosted-store-h8-app.md,
// section 6; ./owner.ts says when it does): an open of one of its questions goes there, as does a side sheet that gives way.
import { create } from 'zustand';
import type { AppSessionId } from '@shared/graph/ids';
import { questionOfItem } from '@shared/attention/sheet-item';
import { bareOf } from '@shared/machine/address';
import { conversationsDrawn } from '../../session/in-view';
import { cardSession, splitFloat } from '../../shell/floating';
import { selectPendingOf, useAttention } from '../../stores/attention';
import { useLayout } from '../../stores/layout';
import { markTranscriptCarry } from '../../transcript/view/scroll-carry';
import { isAway, sheetOwner, sheetsInMain } from './owner';
import { copiedOf } from './stored';

/** Where the keyboard was in a field that moves with its question. */
export interface Caret { start: number; end: number }
/** An open of a session's sheet in the main area, until the keyboard is there: on the question's card, in its field where
 * `caret` says so; `id` null, on what waits as a whole. */
export interface Ask { key: string | null; id: string | null; caret: Caret | null; request: number }
let requests = 0;
export const useSheetAsks = create<{ asks: ReadonlyMap<AppSessionId, Ask> }>(() => ({ asks: new Map() }));
export function dropAsk(appSessionId: AppSessionId): void {
  const { asks } = useSheetAsks.getState();
  if (!asks.has(appSessionId)) return;
  const left = new Map(asks);
  left.delete(appSessionId);
  useSheetAsks.setState({ asks: left });
}

/** Brings the session's tab on screen where it is not: a page, the Overview, the right sidebar and the floating chat all
 * give way to it, since only the tab draws the sheet. */
function reveal(appSessionId: AppSessionId): void {
  const layout = useLayout.getState();
  const carded = cardSession(layout) === appSessionId; // drawn by the floating chat, or closed to its bar
  if (!carded && conversationsDrawn(layout).some(({ session, covered }) => session === appSessionId && !covered)) return;
  if (carded) markTranscriptCarry(appSessionId);
  layout.goToChat(appSessionId);
  if (splitFloat(useLayout.getState().main)?.appSessionId === appSessionId) layout.dockSplit();
}

/** The question an open is for: the one named, or the first that waits; null where it has no card, as one only its Mac can take. */
function questionFor(appSessionId: AppSessionId, key: string, named: string | null): string | null {
  const away = isAway(appSessionId);
  const has = (id: string) => !away || copiedOf(key)?.sheet.model.open.some((question) => question.id === id) === true;
  if (named !== null) return has(named) ? named : null;
  const waiting = selectPendingOf(useAttention.getState(), appSessionId).flatMap((item) => {
    const question = questionOfItem(item.id);
    return question?.session === bareOf(key) ? [question.questionId] : [];
  });
  return waiting.find(has) ?? null;
}

/**
 * Shows a session's sheet, at `questionId` when one is named, in the main area where that owns it; false where the side
 * sheet does. `key`: the sheet the opener names; none, any of the session's. `keyboard`: false leaves it where it is.
 */
export function showInMain(appSessionId: AppSessionId, questionId: string | null, key: string | null, { keyboard = true, caret = null }: { keyboard?: boolean; caret?: Caret | null } = {}): boolean {
  if (sheetOwner(appSessionId) === 'beside') return false;
  const sheets = sheetsInMain(appSessionId);
  const sheet = key === null ? (sheets[0] ?? null) : (sheets.find((entry) => entry === key) ?? null);
  reveal(appSessionId);
  if (keyboard) {
    const id = sheet === null ? null : questionFor(appSessionId, sheet, questionId);
    useSheetAsks.setState(({ asks }) => ({ asks: new Map(asks).set(appSessionId, { key: sheet, id, caret, request: (requests += 1) }) }));
  }
  return true;
}
