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
import { baseName, descriptionLabel, SHELL_CELL, waitingLabel } from '../../model/copy';
import { blockedLabel, shellToolOf } from '../../model/cells';
import { isBlockedCell, lineNamesWhole, readsApproved, withoutRefusalText, type BlockedState } from '../../model/blocked'; // UX wave U1c
import { blockedCallsOf } from '../../model/blocked-list'; // board ticket 703
import { shortCommand } from '../../model/short-command';
import type { Cell, TurnId } from '../../model/rows';
import { useDisclosure, useRowSession, useTranscriptContext } from '../context';
import { useFoldOnClick } from '../fold-on-click';
import { useSearched } from '../searched'; // UX wave U3b, landing 2 (decision 27)
import { Chevron, LineCounts } from '../rows/parts';
import { CellDetailView } from './CellDetail';
import { readable, useWhileShown } from '../../../app/shown'; // perf-under-load M7
const attentionStore = readable(useAttention); // perf-under-load M7: read while shown (`useWhileShown`)
const transcriptStore = readable(useTranscriptStore); // perf-under-load M7: read while shown (`useWhileShown`)

const EDIT_COUNTS = / \+(\d+) −(\d+)$/;

// The group supplies peers around both native cells and surface-wrapped cells. Stored paths and copy labels stay whole.
export const FilePathsContext = createContext<readonly string[]>([]);

export function shortestFileSuffix(path: string, peers: readonly string[]): string {
  const parts = path.split('/').filter(Boolean);
  const others = peers.filter((peer) => peer !== path && baseName(peer) === baseName(path)).map((peer) => peer.split('/').filter(Boolean));
  for (let depth = 1; depth <= parts.length; depth += 1) {
    const suffix = parts.slice(-depth).join('/');
    if (!others.some((other) => other.slice(-depth).join('/') === suffix)) return suffix;
  }
  return path;
}

// The model's label as it is: a refusal's diagnostic, and the one form of a stopped call (UX wave U2, decision 23, R2)
const asLabelled = (cell: Cell) => cell.classification.denial !== null || cell.status === 'stopped';

// UX wave U2 (O-49; the U2a document, decision 5, Interfaces §D): what a shell call's row reads, the one function its
// row and its run's line call. In order: the model's label for a refused call that stands alone and for a stopped call;
// the moved label of a call the engine moved to the background (UX wave U4a); the description, always, when the call
// gave one (the agent's own summary, inflected); else the verb and the short form of the command, in code marks; else
// the verb and `a command`. A shell tool with no command line of its own reads the verb and its name.
export function shellLabel(cell: Cell): string {
  if (cell.detail.kind !== 'shell' || asLabelled(cell)) return cell.label;
  if (cell.moved === true) return cell.label; // UX wave U4a (decision 33): the model's moved label first, before a description
  const description = cell.detail.description?.trim().split(/\r?\n/, 1)[0];
  if (description) return descriptionLabel(description, cell.status);
  const status = cell.status === 'running' ? 'running' : cell.status === 'error' ? 'error' : 'done';
  const shell = shellToolOf(cell.toolName);
  if (shell === null) return SHELL_CELL.tool(status, cell.toolName);
  const short = shortCommand(cell.detail.command, shell);
  return short === null ? SHELL_CELL.aCommand[status] : SHELL_CELL.command(status, short);
}

// UX wave U3b, landing 2 (decision 27 as corrected on 2026-12-02, Interfaces §J): a call's line is one computation, its
// words whole and their pieces as the label draws them, which the line renders and find searches. `peers` are the run's
// paths (what `FilePathsContext` gives the line); `drawn` what the line resolves beside the cell (`CellLine`, and find
// through the same selectors): whether it waits for approval, and the words its caller passes in place of its own (a run
// of one's). The cell carries a blocked call's label already (`drawnCell`).
export interface LinePiece { text: string; as: 'plain' | 'code' | 'verb' | 'target' | 'reason' }
export function cellLineWords(cell: Cell, peers: readonly string[], drawn: { waiting: boolean; label?: string }): { text: string; pieces: readonly LinePiece[] } {
  const label = drawn.waiting ? codePieces(waitingLabel(cell)) : drawn.label !== undefined ? codePieces(drawn.label) : labelPieces(cell, peers);
  const pieces: LinePiece[] = cell.error === undefined ? label : [...label, { text: ' ', as: 'plain' }, { text: cell.error, as: 'reason' }];
  return { text: pieces.map((piece) => piece.text).join(''), pieces };
}

// A label's code marks (`CodeText`'s reading): a span between two backticks is code, an unclosed one stays as written
function codePieces(text: string): LinePiece[] {
  const parts = text.split('`');
  if (parts.length < 3) return [{ text, as: 'plain' }];
  return parts.flatMap((part, i): LinePiece[] => (i % 2 === 0 ? (part === '' ? [] : [{ text: part, as: 'plain' }]) : i === parts.length - 1 ? [{ text: `\`${part}`, as: 'plain' }] : [{ text: part, as: 'code' }]));
}

// What a call's own label reads: a shell call's words (`shellLabel`); a file call's verb and the shortest suffix of its
// path among `peers`, its line counts left to the line; else the model's label with its code marks
function labelPieces(cell: Cell, peers: readonly string[]): LinePiece[] {
  if (cell.detail.kind === 'shell') return codePieces(shellLabel(cell));
  const counts = cell.detail.kind === 'edit' && !asLabelled(cell) ? EDIT_COUNTS.exec(cell.label) : null;
  const label = counts ? cell.label.slice(0, counts.index) : cell.label;
  if (!asLabelled(cell)) {
    if (cell.detail.kind === 'edit') return filePieces(label, cell.detail.filePath, cell.detail.filePath, peers);
    if (cell.detail.kind === 'read' && cell.detail.files.length === 1) return filePieces(label, cell.detail.files[0].path, baseName(cell.detail.files[0].path), peers);
  }
  return codePieces(label);
}
const filePieces = (label: string, path: string, target: string, peers: readonly string[]): LinePiece[] => [
  { text: label.slice(0, label.length - target.length).trimEnd(), as: 'verb' },
  { text: ' ', as: 'plain' },
  { text: shortestFileSuffix(path, peers), as: 'target' },
];

const PIECE_CLASS = { verb: 'transcript-file-verb', target: 'transcript-file-target', reason: 'transcript-cell-reason' } as const;
function Pieces({ pieces }: { pieces: readonly LinePiece[] }) {
  return <>{pieces.map((piece, i) => (piece.as === 'plain' ? piece.text : piece.as === 'code' ? <code key={i}>{piece.text}</code> : <span key={i} className={PIECE_CLASS[piece.as]}>{piece.text}</span>))}</>;
}

// What a call's row reads, as its line draws it; a run's line reads a call by this same component (UX wave U2,
// decision 5), inside the run's FilePathsContext.
export function CellLabel({ cell }: { cell: Cell }) {
  return <Pieces pieces={labelPieces(cell, useContext(FilePathsContext))} />;
}

// UX wave U1b (Interfaces §D "A call that waits"; the architect's ruling A3): a call the session's list names with a
// permission prompt, whose delivery is not closed as answered elsewhere (decision 8a), reads "Waiting for approval: …"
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
// `runOfOne`, it is read as its run (`data-run-of-one`), in `label`'s words in place of its own; `held`, it is not running
// though its status reads so (decision 21: `data-held`, no running ring)
export function CellLine({ cell: model, turnId, focusable = false, standalone = false, runOfOne = false, held = false, label, renderDetail, onToggle }: { cell: Cell; turnId: TurnId | null; focusable?: boolean; standalone?: boolean; runOfOne?: boolean; held?: boolean; label?: string; renderDetail?: (cell: Cell) => ReactNode; onToggle?: () => void }) {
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
  const counts = !waiting && cell.detail.kind === 'edit' && !asLabelled(cell) && (!standalone || cell.status === 'done') ? EDIT_COUNTS.exec(cell.label) : null;
  const toggle = onToggle ?? (() => useTranscriptStore.getState().toggleCell(storeKey, cell.id));
  const head = useRef<HTMLButtonElement>(null);
  // UX wave U3b, landing 2 (decision 27): the line's words, the one computation find searches; (decision 28) drawn whole
  // while find holds the current match in it, through a disclosure of the view's own that only find opens
  const line = cellLineWords(cell, useContext(FilePathsContext), { waiting, label });
  const [whole] = useDisclosure(`label:${cell.id}`);
  const searched = useSearched();
  const foldOnClick = useFoldOnClick(cell.expanded, toggle, head); // the owner's ruling (obs4): an open call folds at a click on its blank space
  return (
    <div
      {...foldOnClick}
      className="transcript-cell"
      data-cell-id={cell.id}
      data-status={cell.status}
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
        <button ref={head} type="button" className="transcript-cell-line" aria-expanded={cell.expanded} onClick={toggle}>
          <span className="transcript-cell-label" data-find-part={searched ? `line:${cell.id}` : undefined} data-find-clip={`label:${cell.id}`} data-whole={whole ? '' : undefined}>
            <Pieces pieces={line.pieces} />
          </span>
          {counts && <LineCounts added={Number(counts[1])} removed={Number(counts[2])} />}
          <Chevron />
        </button>
      </Tip>
      {standalone && !cell.expanded && <RestThumbnail cell={cell} />}
      {offered !== null && actions.renderBlockedCall!({ cell: model.id, call: offered.call, again: offered.again, grant: offered.grant as 'none' | 'waiting', onLine })}
      <DisclosureBody open={cell.expanded}>
        {renderDetail ? renderDetail(opened) : <CellDetailView cell={opened} turnId={turnId} />}
      </DisclosureBody>
    </div>
  );
}
