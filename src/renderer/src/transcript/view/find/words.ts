// UX wave U3b, landing 2 (docs/doperpowers/plans/2026-11-15-ux-wave-U3b-transcript-rows-find.md, decision 27 and
// Interfaces §J): find's one reading of what a row draws, where no pure function gives it. A part drawn through a library
// (markdown: a bubble's text, an answer, a message to the person, a command's output) is read from the row's own drawing:
// the mounted row's when the transcript has it, else the row's body drawn once outside the window's document, as MAWS
// draws it (`presentation: 'local'`, no store key, so no mod's site is asked and nothing is attached), with the folds
// that hold searched words open. And a call's line, worded by the line's own computation with what the line resolves
// beside the cell, read from the stores' state the caller gives.
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import type { AttentionItem } from '@shared/graph/attention';
import type { AppSessionId, ToolUseId } from '@shared/graph/ids';
import { selectWaitingByCall, type AttentionState } from '../../../stores/attention';
import type { TranscriptEntry } from '../../../stores/transcript';
import { findPartsOf, type CallLineOf } from '../../model/find';
import type { Row } from '../../model/rows';
import { asksAsRun } from '../../surface/adapters';
import { heldAlone, runOfOneWords } from '../../surface/Tools';
import { blockedStateOf, cellLineWords, drawnCell, waitsForApproval } from '../cells/CellLine';
import { Disclosures, NO_ACTIONS, TranscriptProvider, type TranscriptContextValue } from '../context';
import { body } from '../rows/Row';
import { FIND_PART, wordsOfScope } from './scope';

// The folds whose words find searches and opens to show (§J's `opens`, §K's clips): open in the detached drawing, so it
// draws what the opened row draws. Any other disclosure (a reply's composer) stays closed.
const SEARCHED_FOLDS = ['line:', 'bubble:', 'pasted:', 'label:'];
class SearchedFoldsOpen extends Disclosures {
  override isOpen = (id: string) => SEARCHED_FOLDS.some((fold) => id.startsWith(fold));
}
const detachedContext = (): TranscriptContextValue => ({
  storeKey: '', variant: 'session', actions: NO_ACTIONS, rewind: null, renderRequest: null, disclosures: new SearchedFoldsOpen(), idPrefix: 'find', presentation: 'local',
});

const NO_LINE: CallLineOf = () => '';
const wordsByScope = (root: Element): Map<string, string> => new Map([...root.querySelectorAll(`[${FIND_PART}]`)].map((scope) => [scope.getAttribute(FIND_PART)!, wordsOfScope(scope)]));

/** The words of the parts of a row that are read from its drawing, by scope: from the mounted row when one is given,
 *  else from the row's own body drawn once outside the document. */
export function drawnWordsOf(row: Row, mounted: Element | null): Map<string, string> {
  if (mounted !== null) return wordsByScope(mounted);
  if (!findPartsOf(row, NO_LINE).some((part) => part.words === null)) return new Map();
  // A document of its own, with no window: nothing drawn in it is laid out, and no image in it is fetched
  const inert = document.implementation.createHTMLDocument('');
  const host = inert.createElement('div');
  inert.body.append(host);
  const root = createRoot(host);
  try {
    flushSync(() => root.render(createElement(TranscriptProvider, { value: detachedContext() }, body(row))));
    return wordsByScope(host);
  } finally {
    root.unmount();
  }
}

/** What a call's line resolves beside the cell, from the stores' state of the moment: the store's entry of the
 *  transcript (a blocked call's state, a held call's turn), the attention list, the row's session and the mount's variant. */
export interface CallLineContext {
  entry: TranscriptEntry | undefined;
  attention: Pick<AttentionState, 'bySession' | 'deliveries'>;
  session: AppSessionId | null;
  variant: 'session' | 'child';
}
/** A call's drawn line as `CellLine` draws it, through the selectors it reads: its blocked state, whether it waits, and,
 *  for a call alone that is read as its run, its run of one's words (held or not). */
export function callLineOf({ entry, attention, session, variant }: CallLineContext): CallLineOf {
  const waitingCalls: ReadonlyMap<ToolUseId, AttentionItem> = session === null ? new Map() : selectWaitingByCall(attention, session);
  return (model, peers, standalone) => {
    const cell = drawnCell(model, blockedStateOf(entry, model));
    const alone = standalone && asksAsRun(model) ? (model as Extract<Row, { kind: 'cell' }>) : null;
    const held = alone !== null && alone.turnId !== null && heldAlone(alone, variant, waitingCalls, entry?.state.turns.get(alone.turnId));
    return cellLineWords(cell, peers, { waiting: waitsForApproval(attention, session, cell), label: alone === null ? undefined : runOfOneWords(alone, held) }).text;
  };
}
