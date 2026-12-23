// A run of tool calls (UX wave U2, O-29 and O-27; the U2a document, M4 "The row", Interfaces §C and §E): one line,
// folded while the turn runs and after it. The line reads the call that waits for the person's permission, with the
// attention glyph in the warning tone; else the foreground call running now; else the run's caption with the lines its
// finished edits changed. A click opens it onto its blocks of calls, each call's row as before, with a thought of ten
// seconds or more at its place between them or under the last; another click closes it. While folded, a thought
// streaming now has its line under the run's, once the closing body that drew it has gone. The body mounts only while open, so a folded run mounts no call and asks
// no ToolUse site.
import { Fragment, useRef, type ReactNode } from 'react';
import { headingOf } from '@shared/attention/headings';
import type { AttentionItem } from '@shared/graph/attention';
import type { ToolUseId } from '@shared/graph/ids';
import { selectWaitingByCall, useAttention } from '../../../stores/attention';
import { useTranscriptStore } from '../../../stores/transcript';
import { DisclosureBody } from '../../../ui/disclosure';
import { waitingLabel } from '../../model/copy';
import { wordsOfCall } from '../../model/told';
import { filmOf, heldByPermission, runLine, runSegments, type RunLine, type RunSegment } from '../../model/groups';
import type { Cell, Row } from '../../model/rows';
import { callsOfTurn } from '../../surface/adapters';
import { CellLine, FilePathsContext } from '../cells/CellLine';
import { rowElementId, useRowSession, useTranscriptContext } from '../context';
import { useFoldOnClick } from '../fold-on-click';
import { BrowserActivityRow } from './BrowserActivity';
import { Chevron, CodeText, LineCounts } from './parts';
import { Shimmer } from './ThinkingLabel';
import { Facts, GutterMark, Pieces, RunningFor, useSteady } from './Told';
import { ThoughtLine } from './Thinking';
import { readable, useWhileShown } from '../../../app/shown'; // perf-under-load M7
const attentionStore = readable(useAttention); // perf-under-load M7: read while shown (`useWhileShown`)
const transcriptStore = readable(useTranscriptStore); // perf-under-load M7: read while shown (`useWhileShown`)

type GroupRowData = Extract<Row, { kind: 'group' }>;
type DrawCell = (cell: Cell) => ReactNode;

const NO_CALLS: ReadonlyMap<ToolUseId, AttentionItem> = new Map();

// `followCell`: what draws a call's browser activity in the opened run, given the call (a surface's: drawn exactly while
// the call's own drawing shows anything, as a follower under a call of its own is)
type FollowCell = (cell: Cell, children: ReactNode) => ReactNode;
export function GroupRow({ row, renderCell, followCell }: { row: GroupRowData; renderCell?: (cell: Cell) => ReactNode; followCell?: FollowCell }) {
  const { storeKey, variant, idPrefix } = useTranscriptContext();
  // decision 16: the waiting calls of the row's own session (a subagent's transcript reads its parent's list, which
  // keys the subagent's requests by its calls); a transcript with no session reads none
  const session = useRowSession();
  const waiting = useWhileShown(attentionStore, (state) => (session === null ? NO_CALLS : selectWaitingByCall(state, session)));
  // decision 21: only an open turn of a session's own transcript is held by a permission that names none of its calls.
  // Read as one boolean, so a batch of the open turn re-renders no run, and the turn's calls are read only while
  // something waits.
  const held = useWhileShown(transcriptStore, (state) => {
    if (variant !== 'session' || row.turnId === null || waiting.size === 0) return false;
    const turn = state.entries[storeKey]?.state.turns.get(row.turnId);
    return turn?.state === 'open' && heldByPermission(waiting, callsOfTurn(turn));
  });
  const now = runLine(row.cells, waiting, held);
  const line = useSteady(now, now.kind === 'caption' ? 'caption' : `${now.kind}:${now.cell.id}`, row.state === 'active' && now.kind !== 'waiting');
  const active = row.state === 'active';
  const last = row.cells.at(-1);
  const streaming = active && last?.toolName === 'thinking' && last.status === 'running';
  const draw: DrawCell = (cell) => (renderCell ? renderCell(cell) : <CellLine cell={cell} turnId={row.turnId} />);
  const bodyId = rowElementId(idPrefix, `${row.id}-body`);
  const live = streaming && !row.expanded ? runSegments(row.cells, true).at(-1) : undefined;
  const heading = line.kind === 'waiting' ? headingOf(line.item) : null;
  const toggle = () => useTranscriptStore.getState().toggleGroup(storeKey, row.id);
  const head = useRef<HTMLButtonElement>(null);
  const film = filmOf(row.cells);
  const foldOnClick = useFoldOnClick(row.expanded, toggle, head); // the owner's ruling (obs4): an open run folds at a click on its blank space, a call's own first
  return (
    <FilePathsContext value={row.cells.flatMap((cell) => cell.paths)}>
      <div {...foldOnClick} className="transcript-group" data-state={row.state} data-cell-count={row.cells.length}>
        <button
          ref={head} type="button" className="transcript-run-line" data-line={line.kind} data-tone={heading?.tone} aria-expanded={row.expanded} aria-controls={bodyId}
          onClick={(event) => {
            // its red words go to the call they are about, in the run opened; the rest of the line opens the run
            if (row.failure !== undefined && row.turnId !== null && (event.target as Element).closest('[data-jump]')) useTranscriptStore.getState().jumpTo(storeKey, row.failure, { turnId: row.turnId });
            else toggle();
          }}
        >
          {heading && <span className="transcript-run-glyph" aria-hidden="true">{heading.char}</span>}
          {film !== null && heading === null && <GutterMark name="pictures" />}
          <LineLabel line={line} row={row} />
          <Chevron />
        </button>
        {film !== null && <Film pictures={row.expanded ? film : film.slice(0, FILM)} large={row.expanded} />}
        {/* board ticket 852: a run's blocks of calls hang 19 px in from its line's text, as everything opened under a line does */}
        <DisclosureBody open={row.expanded} id={bodyId} className="transcript-run-body" closed={live?.kind === 'thought' && <Thought segment={live} row={row} />}>
          <RunBody row={row} draw={draw} follow={followCell} />
        </DisclosureBody>
      </div>
    </FilePathsContext>
  );
}

// The pictures a row's calls gave back, side by side: the first four, small, while it is closed, and every one, larger, open
const FILM = 4;
function Film({ pictures, large }: { pictures: readonly { dataUrl: string; alt: string | null }[]; large: boolean }) {
  return <div className="transcript-film" data-large={large ? '' : undefined} tabIndex={large ? 0 : undefined}>{pictures.map((picture, i) => <img key={i} src={picture.dataUrl} alt={large ? (picture.alt ?? '') : ''} />)}</div>;
}

// The words, then what they lead to: a standing failure's reason keeps its place when the column narrows, the words before
// it cut first
function LineLabel({ line, row }: { line: RunLine; row: GroupRowData }) {
  if (line.kind === 'waiting') return <span className="transcript-run-label"><CodeText text={waitingLabel(line.cell)} /></span>;
  if (line.kind === 'running') return <>
    <span className="transcript-run-label"><Shimmer><Pieces pieces={wordsOfCall(line.cell, row.cells.flatMap((cell) => cell.paths))} /></Shimmer></span>
    <RunningFor since={line.cell.startedAt} />
  </>;
  const reason = row.pieces.at(-1)?.as === 'reason' ? row.pieces.at(-1)! : null;
  return <>
    <span className="transcript-run-label"><Pieces pieces={reason === null ? row.pieces : row.pieces.slice(0, -2)} /></span>
    {reason !== null && <span className="transcript-run-label transcript-reason" data-jump="">{reason.text}</span>}
    <LineCounts added={row.counts.added} removed={row.counts.removed} />
    <Facts facts={row.facts} />
  </>;
}

// The opened run, computed only while its body is mounted. obs23: a computer-use call's browser activity is drawn under
// it, as under a call of its own (the view places it on the row: `withBrowserActivityRows`).
function RunBody({ row, draw, follow }: { row: GroupRowData; draw: DrawCell; follow?: FollowCell }) {
  const activityOf = (cell: Cell) => {
    const rows = cell.toolUseId === null ? undefined : row.activity?.get(cell.toolUseId);
    if (rows === undefined || rows.length === 0) return null;
    const drawn = rows.map((activity) => <BrowserActivityRow key={activity.id} row={activity} />);
    return follow ? follow(cell, drawn) : drawn;
  };
  return <>{runSegments(row.cells, row.state === 'active').map((segment) => segment.kind === 'calls'
    ? <div key={`calls:${segment.cells[0].id}`} className="transcript-tool-block" data-group-cells="">{segment.cells.map((cell) => <Fragment key={cell.id}>{draw(cell)}{activityOf(cell)}</Fragment>)}</div>
    : <Thought key={segment.id} segment={segment} row={row} />)}</>;
}

// A run's thought line: the component a thought outside a run is drawn by, keyed by its first member's cell, reading the
// recorded time; while its last member streams, that member's buffer follows the settled text.
function Thought({ segment, row }: { segment: Extract<RunSegment, { kind: 'thought' }>; row: GroupRowData }) {
  const streaming = segment.live === null ? undefined : row.cells.findLast((cell) => cell.toolName === 'thinking' && cell.status === 'running');
  const fallback = streaming?.detail.kind === 'thinking' ? streaming.detail.text : '';
  return <ThoughtLine id={segment.id} turnId={row.turnId} live={segment.live} text={segment.text} fallback={fallback} ms={segment.recordedMs} />;
}
