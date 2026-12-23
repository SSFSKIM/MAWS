// One cell: its collapsed line (the X3 label, code spans as code, edit counts in the diff colours) as a disclosure
// whose state lives in the store, and its detail when open. The status shows as a mark drawn by CSS from
// `data-status`, so the line's text is the label alone. A standalone denied cell is itself focusable (tabindex -1,
// scroll-margin) so the divider's count can land on it.
import { createContext, useContext, useRef, type ReactNode } from 'react';
import { selectWaitingByCall, useAttention, type AttentionState } from '../../../stores/attention'; // UX wave U1b
import { useTranscriptStore, type TranscriptEntry } from '../../../stores/transcript';
import type { AppSessionId } from '@shared/graph/ids';
import { DisclosureBody } from '../../../ui/disclosure';
import { Tip } from '../../../ui/tip'; // ticket 815
import { MESSAGE, waitingLabel } from '../../model/copy';
import { blockedLabel } from '../../model/cells';
import { codePieces, factsOf, failedCall, LONG_LINE_MS, textOf, wordsOfCall, type LinePiece } from '../../model/told';
import { isBlockedCell, lineNamesWhole, readsApproved, withoutRefusalText, type BlockedState } from '../../model/blocked'; // UX wave U1c
import { blockedCallsOf } from '../../model/blocked-list'; // board ticket 703
import type { Cell, TurnId } from '../../model/rows';
import { useDisclosure, useRowSession, useTranscriptContext } from '../context';
import { useFoldOnClick } from '../fold-on-click';
import { useSearched } from '../searched'; // UX wave U3b, landing 2 (decision 27)
import { Chevron, LineCounts } from '../rows/parts';
import { Shimmer } from '../rows/ThinkingLabel';
import { Facts, GutterMark, Pieces, RunningFor, type GutterName } from '../rows/Told';
import { CellDetailView } from './CellDetail';
import { LandedStanding, useOpenLanded } from '../rows/Landed';
import { readable, useWhileShown } from '../../../app/shown'; // perf-under-load M7
const attentionStore = readable(useAttention); // perf-under-load M7: read while shown (`useWhileShown`)
const transcriptStore = readable(useTranscriptStore); // perf-under-load M7: read while shown (`useWhileShown`)

// The group supplies peers around both native cells and surface-wrapped cells. Stored paths and copy labels stay whole.
export const FilePathsContext = createContext<readonly string[]>([]);

const asLabelled = (cell: Cell) => cell.classification.denial !== null || cell.status === 'stopped';

// UX wave U3b, landing 2 (decision 27 as corrected on 2026-12-02, Interfaces §J): a call's line is one computation, its
// words whole and their pieces as the label draws them (told.ts), which the line renders and find searches. `peers` are
// the run's paths (what `FilePathsContext` gives the line); `drawn` what the line resolves beside the cell (`CellLine`,
// and find through the same selectors): whether it waits for approval, and whether it is held, so not running though its
// status reads so. The cell carries a blocked call's label already (`drawnCell`). Its facts are no words of it.
export function cellLineWords(cell: Cell, peers: readonly string[], drawn: { waiting: boolean; held?: boolean }): { text: string; pieces: readonly LinePiece[] } {
  const words = drawn.waiting ? codePieces(waitingLabel(cell)) : wordsOfCall(cell, peers, drawn.held === true);
  const pieces: LinePiece[] = cell.error === undefined || drawn.waiting ? words : [...words, { text: ' ', as: 'plain' }, { text: cell.error, as: 'reason' }];
  return { text: textOf(pieces), pieces };
}

// The mark a lone line has in its gutter, by what its call did; a plain step of the work has none
function gutterOf(cell: Cell): GutterName | null {
  const landed = cell.outcome?.landed?.kind;
  if (landed === 'pr' || landed === 'merge' || landed === 'auto_merge') return 'pull';
  if (landed === 'task') return 'task';
  if (cell.detail.kind === 'image') return 'pictures';
  if (cell.detail.kind === 'web') return 'web';
  if (cell.toolName === 'AgentRegistry' || cell.toolName === 'SearchThreads') return 'list';
  if (cell.toolName === 'ListEnv') return 'machine';
  return /^(?:Cron|ScheduleWakeup|Monitor$)/.test(cell.toolName) ? 'clock' : null;
}

// UX wave U1b (Interfaces §D "A call that waits"; the architect's ruling A3): a call the session's list names with a
// permission prompt, whose delivery is not closed as answered elsewhere (decision 8a), reads "Waiting for your approval: …"
// as its run's line does, its glyph and label in the warning tone (transcript.css, `data-waiting`), with no line counts.
// The session is the row's (a subagent's transcript reads its parent's list); a transcript with no session reads none.
// UX wave U3b, landing 2 (decision 27): the reading itself, which find asks with the stores' state of the moment.
export function waitsForApproval(state: Pick<AttentionState, 'bySession' | 'deliveries'>, session: AppSessionId | null, cell: Cell): boolean {
  if (session === null || cell.toolUseId === null) return false;
  const item = selectWaitingByCall(state, session).get(cell.toolUseId);
  return item?.kind === 'permission' && state.deliveries.get(item.id)?.phase !== 'closed';
}
function useWaitsForApproval(cell: Cell): boolean {
  const session = useRowSession();
  return useWhileShown(attentionStore, (state) => waitsForApproval(state, session, cell));
}

// UX wave U1c (Design 3; Interfaces §D): what the rule says of a blocked call's row, read from the store's rows (before
// any projection, so a fold changes nothing it answers); undefined at once for every other cell. Board ticket 703: read
// through the one list the card column's blocked calls are read from, so the row and the card never disagree.
// UX wave U3b, landing 2 (decision 27): the reading itself, which find asks with the store's entry of the moment, and the
// cell the line draws from it ("again", "· approved").
export function blockedStateOf(entry: TranscriptEntry | undefined, cell: Cell): BlockedState | undefined {
  return isBlockedCell(cell) ? blockedCallsOf(entry).states.get(cell.id) : undefined;
}
export const drawnCell = (model: Cell, blocked: BlockedState | undefined): Cell => (blocked === undefined ? model : { ...model, label: blockedLabel(model, blocked) });
function useBlockedState(storeKey: string, cell: Cell): BlockedState | undefined {
  return useWhileShown(transcriptStore, (state) => blockedStateOf(state.entries[storeKey], cell));
}

// Board ticket 852: what a standalone call's line shows under it at rest, indented, while the line is closed: an image
// result's first image, as a thumbnail the line names (the opened detail draws the images whole)
function RestThumbnail({ cell }: { cell: Cell }) {
  const image = cell.detail.kind === 'image' ? cell.detail.images[0] : undefined;
  return image === undefined ? null : <img className="transcript-cell-thumb" src={image.dataUrl} alt="" />;
}

// `standalone`: the call stands outside any run (board ticket 852: one quiet line like a run's, no box; `data-standalone`);
// `runOfOne`, it is the one call of its run (`data-run-of-one`); `held`, it is not running though its status reads so
// (decision 21: `data-held`, no running ring)
export function CellLine({ cell: model, turnId, focusable = false, standalone = false, runOfOne = false, held = false, renderDetail, onToggle }: { cell: Cell; turnId: TurnId | null; focusable?: boolean; standalone?: boolean; runOfOne?: boolean; held?: boolean; renderDetail?: (cell: Cell) => ReactNode; onToggle?: () => void }) {
  const { storeKey, variant, actions } = useTranscriptContext();
  const blocked = useBlockedState(storeKey, model);
  const cell = drawnCell(model, blocked); // UX wave U1c: "again", "· approved"
  const waiting = useWaitsForApproval(cell);
  // UX wave U1c (Design 6; Interfaces §D): "Approve and retry" under a blocked row that does not read approved, in a
  // session's own transcript only (a subagent's grant never reaches the subagent: ruling J), where the mount supplies it;
  // the line wraps to hold the subject whole where it names it, else the control draws the subject itself
  const offered = blocked !== undefined && !readsApproved(blocked) && variant === 'session' && actions.renderBlockedCall !== undefined ? blocked : null;
  const onLine = offered !== null && lineNamesWhole(model, offered.call);
  const opened = withoutRefusalText(model); // UX wave U1c (M2 fix 1): an opened blocked row draws no refusal text as output
  // a lone line counts only a finished edit, as a run's line counts its finished edits (U2a §B; board ticket 852)
  const paths = cell.paths.length > 0 ? cell.paths.join('\n') : null;
  const counts = !waiting && cell.detail.kind === 'edit' && cell.status === 'done' && !asLabelled(cell) ? cell.detail : null;
  const running = cell.status === 'running' && !waiting && !held && !cell.background;
  const gutter = standalone && !waiting && !running && !asLabelled(cell) ? gutterOf(cell) : null;
  const landed = standalone && !asLabelled(cell) ? cell.outcome?.landed : undefined;
  const openLanded = useOpenLanded(landed);
  const toggle = onToggle ?? (() => useTranscriptStore.getState().toggleCell(storeKey, cell.id));
  const head = useRef<HTMLButtonElement>(null);
  // UX wave U3b, landing 2 (decision 27): the line's words, the one computation find searches; (decision 28) drawn whole
  // while find holds the current match in it, through a disclosure of the view's own that only find opens
  const line = cellLineWords(cell, useContext(FilePathsContext), { waiting, held });
  const [whole] = useDisclosure(`label:${cell.id}`);
  const searched = useSearched();
  const foldOnClick = useFoldOnClick(cell.expanded, toggle, head); // the owner's ruling (obs4): an open call folds at a click on its blank space
  return (
    <div
      {...foldOnClick}
      className="transcript-cell"
      data-cell-id={cell.id}
      data-status={cell.status}
      data-failed={failedCall(cell) ? '' : undefined}
      data-repaired={cell.repaired ? '' : undefined}
      data-waiting={waiting ? '' : undefined}
      data-expanded={cell.expanded ? '' : undefined}
      data-names-whole={onLine ? '' : undefined}
      data-standalone={standalone ? '' : undefined}
      data-run-of-one={runOfOne ? '' : undefined}
      data-held={held ? '' : undefined}
      tabIndex={focusable ? -1 : undefined}
    >
      {/* ticket 815: the paths the line acts on are its tip, which the keyboard reaches, one to a line */}
      <Tip content={paths && <span className="whitespace-pre-line">{paths}</span>} description={paths}>
        <button ref={head} type="button" className="transcript-cell-line" aria-expanded={cell.expanded} onClick={(event) => (openLanded !== null && (event.target as Element).closest('[data-opens]') !== null ? openLanded() : toggle())}>
          {gutter !== null && <GutterMark name={gutter} />}
          <span className="transcript-cell-label" data-find-part={searched ? `line:${cell.id}` : undefined} data-find-clip={`label:${cell.id}`} data-whole={whole ? '' : undefined}>
            {running ? <Shimmer><Pieces pieces={line.pieces} /></Shimmer> : <Pieces pieces={line.pieces} opens={openLanded !== null} />}
          </span>
          {counts && <LineCounts added={counts.added} removed={counts.removed} />}
          {running ? <RunningFor since={cell.startedAt} /> : !waiting && !held && <Facts facts={factsOf(cell, standalone ? LONG_LINE_MS : undefined)} />}
          {landed !== undefined && <LandedStanding cell={cell} landed={landed} />}
          <Chevron />
        </button>
      </Tip>
      {/* the press on its name, for whoever has no pointer */}
      {openLanded !== null && <button type="button" className="transcript-quiet-button transcript-landed-open" onClick={openLanded} data-find-skip="">{MESSAGE.openNamed(landed!.name)}</button>}
      {standalone && !cell.expanded && <RestThumbnail cell={cell} />}
      {offered !== null && actions.renderBlockedCall!({ cell: model.id, call: offered.call, again: offered.again, grant: offered.grant as 'none' | 'waiting', onLine })}
      <DisclosureBody open={cell.expanded}>
        {renderDetail ? renderDetail(opened) : <CellDetailView cell={opened} turnId={turnId} />}
      </DisclosureBody>
    </div>
  );
}
