// The work divider: one line that summarises a turn's work area and folds it (Copy: divider). A button with
// aria-expanded and, while open, aria-controls naming the work area's rows by their element ids (they are virtual, so
// only the mounted ones resolve; an id with no element is ignored); the denied and auto-denied counts are links to the first
// such cell (the store's jumpTo expands and scrolls); a trailing control opens the turn summary popover (§19: the
// auto-mode verdict appears there, never on a cell line). A working turn's duration ticks. W8: a click opens or folds
// the work area through the shared disclosure motion (motion.ts); a fold reads closed from the click on, while its rows
// close, and the store folds the turn when they have. R1: while the turn works, the most recent status line a plugin
// pinned (the engine's `ui_status`) reads under the divider, muted and on one line, the label itself untouched. R2: a
// plugin hooking the Spinner site replaces the working label's text (engine-surface/spinner.ts), nothing else.
import { Dialog, Popover } from 'radix-ui';
import { rowId } from '../../model/keys';
import { Fragment, useState, useSyncExternalStore } from 'react';
import { ticks, useTranscriptStore, workingDurationMs } from '../../../stores/transcript';
import { dividerHead, EARLIER /* RW5 */, failuresNamed, linesOf, moreFailed, plural, pullWords, testsPassed, turnSummaryCopy } from '../../model/copy';
import { isPersistentRow } from '../../model/derive';
import { latestPluginLine } from '../../model/plugins';
import type { AppSessionId } from '@shared/graph/ids';
import { useSpinnerText } from '../../../engine-surface/spinner'; // R2
import type { CellId, Row, RowId, TurnId } from '../../model/rows';
import { NO_ACTIONS, rowElementId, useRowSession, useTranscriptContext, useWorkMotion } from '../context';
import { Chevron, LineCounts } from './parts';
import { useWhole } from '../whole'; // RW5
import { shortestFileSuffix } from '../../model/told';
import { useSecondClock } from '../../../app/second-clock'; // perf-under-load M7
import { CLOSE_MOTION, OPEN_MOTION } from '../../../ui/disclosure';
import { Mark } from '../../../ui/Mark';
import { MoreIcon } from '../../../ui/icons';
import { Tip, UnavailableButton } from '../../../ui/tip'; // ticket 815
import { Backdrop } from '../../../sessions/scrim'; // board 523 (U11a): the one scrim
import { turnDurationMs } from '../../surface/adapters'; // UX wave U2b
import { readable, useWhileShown } from '../../../app/shown'; // perf-under-load M7
const transcriptStore = readable(useTranscriptStore); // perf-under-load M7: read while shown (`useWhileShown`)

type DividerRowData = Extract<Row, { kind: 'divider' }>;

// UX wave U2b: the one reading of a finished turn's duration, which its `TurnDuration` ask carries too (§E)
const completedMs = turnDurationMs;

// A working turn's duration, re-read from the store once a second while its process is live; without one (C5's
// liveness rule) it is the latest event's time, following the events as they arrive and never the wall clock.
function useDuration(row: DividerRowData | undefined, storeKey: string): number {
  const startedAt = row?.startedAt;
  const working = row?.state === 'working';
  const frozen = useWhileShown(transcriptStore, (state) => (working && startedAt !== undefined && !ticks(state, storeKey) ? workingDurationMs(state.entries[storeKey], startedAt, 0, false) : null));
  // perf-under-load M7 (board 951): the rows' one clock, aligned to whole seconds and stopped while the row is not shown; a
  // summary the report introduces into a mounted disclosure reads it as it opens
  const now = useSecondClock(working && frozen === null);
  return row === undefined ? 0 : working ? (frozen ?? workingDurationMs(useTranscriptStore.getState().entries[storeKey], row.startedAt, now)) : completedMs(row);
}

// The rows of an open work area: the turn's rows before its divider, which ends the turn (board ticket 789), without
// its receipt and those that stay in view when it folds (W1: a steer at its delivery position splits the work around
// it; derive.ts, isPersistentRow), time separators skipped.
function workAreaRowIds(rows: readonly Row[], divider: DividerRowData): string[] {
  const ids: string[] = [];
  for (let i = rows.findIndex((candidate) => candidate.id === divider.id) - 1; i >= 0; i -= 1) {
    const row = rows[i];
    if (row.kind === 'time' || row.kind === 'receipt') continue;
    if (row.turnId !== divider.turnId) break;
    if (!isPersistentRow(row)) ids.unshift(row.id);
  }
  return ids;
}

// Report uses the same summary inside its own stable disclosure, never a replacement button.
export function useDividerSummary(row: DividerRowData | undefined, open: boolean) {
  const { storeKey, idPrefix, variant } = useTranscriptContext();
  const durationMs = useDuration(row, storeKey);
  // A string, so the divider re-renders only when the work area's rows change, not with every batch.
  const controls = useWhileShown(transcriptStore, (state) => {
    const rows = open ? state.entries[storeKey]?.rows : undefined;
    return rows && row ? workAreaRowIds(rows, row).map((id) => rowElementId(idPrefix, id)).join(' ') : '';
  });
  // R2: a plugin hooking the Spinner gives the working label its text (a session's own transcript, never a child's)
  const spinner = useSpinnerText(variant === 'session' ? (storeKey as AppSessionId) : null, row?.state === 'working');
  // The verb, then what came of the turn (spec 2026-12-23, binding 10): its files with their lines in the diff's colours and
  // its tests. What can be pressed (its pull requests, what still fails, the denied counts) stands after it, in DividerDetails
  const words = row === undefined || spinner !== null ? null : dividerHead({ state: row.state, cause: row.cause, origin: row.origin, opener: row.opener, durationMs });
  const head = row === undefined ? null : spinner === null ? words : <span data-plugin-spinner="">{spinner}</span>;
  const files = row?.files ?? [];
  const tests = row === undefined || row.state === 'working' ? undefined : row.outcome.tests;
  const lines = linesOf(files);
  const label = files.length === 0 && tests === undefined ? head : (
    <>
      {head}
      {files.length > 0 && <>{' · '}{plural(files.length, 'file')} <LineCounts added={lines.added} removed={lines.removed} /></>}
      {tests !== undefined && <>{' · '}<span className="transcript-fact" data-tone="good">{testsPassed(tests)}</span></>}
    </>
  );
  return { durationMs, controls, label };
}

export function DividerRow({ row }: { row: DividerRowData }) {
  const { storeKey } = useTranscriptContext();
  // UX wave U2b (decision 8): while the to-human view is in force MAWS folds no turn, so its line folds nothing
  const unfolding = useWhileShown(transcriptStore, (state) => state.entries[storeKey]?.state.ui.noTurnFold === true);
  return unfolding ? <TurnLine row={row} /> : <FoldingDividerRow row={row} />;
}

// A turn's line where no turn folds: its words, its counts and its summary, with no chevron. Ruling 3 of 2026-11-15,
// item vii: the line keeps the indent its chevron gave, the chevron's slot left empty.
function TurnLine({ row }: { row: DividerRowData }) {
  const { storeKey } = useTranscriptContext();
  const { durationMs, label } = useDividerSummary(row, false);
  return (
    <>
      <div className="transcript-divider" data-state={row.state}>
        <span className="transcript-turn-line">
          <span className="transcript-chevron" aria-hidden="true" />
          <span className="transcript-turn-caption">{label}</span>
        </span>
        <DividerDetails row={row} durationMs={durationMs} />
      </div>
      {row.state === 'working' && <PluginStatusLine storeKey={storeKey} />}
    </>
  );
}

function FoldingDividerRow({ row }: { row: DividerRowData }) {
  const { storeKey, keepInPlace: keepRow } = useTranscriptContext();
  const motion = useWorkMotion();
  const turn = row.turnId!;
  const open = !useSyncExternalStore(motion.subscribe, () => motion.isFolding(turn)) && row.expanded;
  const { durationMs, controls, label } = useDividerSummary(row, open);
  const store = useTranscriptStore.getState();
  return (
    <>
      <div className="transcript-divider" data-state={row.state}>
        <button
          type="button"
          className="transcript-disclosure"
          aria-expanded={open}
          aria-controls={controls || undefined}
          onClick={() => {
            const target = !row.expanded;
            // board ticket 789: the line ends its turn, so the work opens and folds above it; the line stays under the pointer
            // (the list's anchor, which also places the line while the work that opened pushes it out of its window)
            keepRow?.(row.id, (row.expanded ? CLOSE_MOTION.ms : OPEN_MOTION.ms) + 200);
            motion.toggle(turn, row.expanded, () => {
              const current = useTranscriptStore.getState().entries[storeKey]?.rows.find((candidate) => candidate.id === row.id);
              if (current?.kind === 'divider' && current.expanded !== target) store.toggleTurn(storeKey, turn);
            });
          }}
        >
          <Chevron />
          <span className="transcript-turn-caption">{label}</span>
        </button>
        <DividerDetails row={row} durationMs={durationMs} />
      </div>
      {row.state === 'working' && <PluginStatusLine storeKey={storeKey} />}
    </>
  );
}

export function DividerDetails({ row, durationMs }: { row: DividerRowData; durationMs: number }) {
  const { storeKey } = useTranscriptContext();
  const firstOf = (disposition: 'denied' | 'auto_denied') => row.summary.denials.find((denial) => denial.disposition === disposition)?.cellId ?? null;
  return (
    <>
      {row.state !== 'working' && <WhatCameOfIt row={row} storeKey={storeKey} />}
      {row.denied > 0 && <CountLink count={row.denied} noun="denied" cell={firstOf('denied')} turnId={row.turnId!} storeKey={storeKey} />}
      {row.autoDenied > 0 && <CountLink count={row.autoDenied} noun="auto-denied" cell={firstOf('auto_denied')} turnId={row.turnId!} storeKey={storeKey} />}
      <TurnSummary row={row} durationMs={durationMs} />
    </>
  );
}

// The pull requests a turn opened or merged, and each failure that stands, in red, a press that goes to its call.
function WhatCameOfIt({ row, storeKey }: { row: DividerRowData; storeKey: string }) {
  const { actions } = useTranscriptContext();
  const session = useRowSession();
  const { pulls, failed } = row.outcome;
  const { named, more } = failuresNamed(failed);
  const goTo = (cell: CellId | RowId) => useTranscriptStore.getState().jumpTo(storeKey, cell, { turnId: row.turnId! });
  return (
    <>
      {pulls.map((pull) => (
        <Fragment key={pull.name}>
          <span aria-hidden="true">·</span>
          {pull.url === undefined ? <span>{pullWords(pull)}</span> : (
            <button type="button" className="transcript-divider-pull" onClick={(event) => actions.openExternal(pull.url!, session, { external: event.metaKey })}>{pullWords(pull)}</button>
          )}
        </Fragment>
      ))}
      {named.map(({ cell, words, reason }) => (
        <Fragment key={words}>
          <span aria-hidden="true">·</span>
          <Tip content={reason} description={reason}>
            <button type="button" className="transcript-divider-failure" onClick={() => goTo(cell)}>{words}</button>
          </Tip>
        </Fragment>
      ))}
      {more > 0 && <><span aria-hidden="true">·</span><button type="button" className="transcript-divider-failure" onClick={() => goTo(failed[named.length]!.cell)}>{moreFailed(more)}</button></>}
    </>
  );
}

// R1: a string, so the divider re-renders only when the line itself changes.
export function PluginStatusLine({ storeKey }: { storeKey: string }) {
  const line = useWhileShown(transcriptStore, (state) => latestPluginLine(state.entries[storeKey]?.state.pluginStatus));
  if (line === null) return null;
  return (
    <p className="transcript-plugin-status" title={line}>
      {line}
    </p>
  );
}

// The jump names the owning turn, so locating the cell in a collapsed turn derives that turn alone.
function CountLink({ count, noun, cell, turnId, storeKey }: { count: number; noun: string; cell: CellId | RowId | null; turnId: TurnId; storeKey: string }) {
  return (
    <>
      <span aria-hidden="true">·</span>
      <a
        href={cell ? `#${cell}` : undefined}
        className="transcript-divider-count"
        onClick={(event) => {
          event.preventDefault();
          if (cell) useTranscriptStore.getState().jumpTo(storeKey, cell, { turnId });
        }}
      >
        {count} {noun}
      </a>
    </>
  );
}

const tokensOf = (usage: DividerRowData['summary']['usage']) =>
  usage === null ? null : usage.inputTokens + usage.outputTokens + usage.cacheReadInputTokens + usage.cacheCreationInputTokens;

const INLINE_FILES = 3;

type ReviewFilesProps = { paths: string[]; review: (path: string) => void };

// Only the preview lives on the virtual row. Compare its names against *all* paths, including those behind More.
function ReviewFiles({ paths, review }: ReviewFilesProps) {
  const more = paths.length - INLINE_FILES;
  return (
    <div className="transcript-review-files" data-find-skip="">
      {paths.slice(0, INLINE_FILES).map((path) => {
        const name = shortestFileSuffix(path, paths);
        return (
          <Tip key={path} content={path} description={path}>
            <button type="button" data-turn-review-path={path} aria-label={`Review ${name}`} onClick={() => review(path)}>
              {name}
            </button>
          </Tip>
        );
      })}
      {more > 0 && (
        <Popover.Root>
          <Popover.Trigger aria-label={`${more} more ${more === 1 ? 'file' : 'files'}`}>{more} more</Popover.Trigger>
          <Popover.Portal>
            <Popover.Content className="transcript-popover transcript-review-more" aria-label="More changed files" align="end" sideOffset={6}>
              <MoreFiles paths={paths} review={review} />
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      )}
    </div>
  );
}

function MoreFiles({ paths, review }: ReviewFilesProps) {
  return paths.slice(INLINE_FILES).map((path) => (
    <Popover.Close key={path} data-turn-review-path={path} aria-label={`Review ${path}`} onClick={() => review(path)}>
      {path}
    </Popover.Close>
  ));
}

function TurnSummary({ row, durationMs }: { row: DividerRowData; durationMs: number }) {
  const { storeKey, rewind, actions } = useTranscriptContext();
  const session = useRowSession();
  const [files, setFiles] = useState<string[] | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  // The full path is Review's identity; an empty path there would mean the aggregate action.
  const paths = row.files?.map(({ path }) => path).filter((path) => path.trim() !== '') ?? [];
  const count = paths.length;
  const { turnId } = row;
  const review = count > 0 && turnId && session && actions.reviewChanges !== NO_ACTIONS.reviewChanges
    ? (path?: string) => { actions.reviewChanges(turnId, path, session); setMenuOpen(false); }
    : null;
  const receipt = rowId.receipt(row.turnId!);
  const restoreState = useWhileShown(transcriptStore, (state) => state.entries[storeKey]?.state.ui.receipts.get(receipt)?.state ?? 'applied');
  const working = useWhileShown(transcriptStore, (state) => [...(state.entries[storeKey]?.state.turns.values() ?? [])].some((turn) => turn.state === 'open'));
  const busy = checking || restoreState === 'undoing';
  const preview = async () => {
    if (!rewind || rewind.unavailable || busy || working) return;
    setChecking(true); setError(null);
    try {
      const answer = await rewind.canUndo(row.turnId!);
      if (!answer.ok) setError(answer.reason ?? 'Files cannot be restored.');
      else if (!answer.files?.length) setError(answer.files ? 'No files need restoring.' : 'The engine did not provide a file list.');
      else { setFiles(answer.files); setMenuOpen(false); }
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setChecking(false); }
  };
  const restore = async () => {
    if (!rewind || !files || busy || working) return;
    const update = useTranscriptStore.getState().setReceipt;
    update(storeKey, receipt, { state: 'undoing' }); setError(null);
    try {
      const answer = await rewind.canUndo(row.turnId!);
      if (!answer.ok || !answer.files) throw new Error(answer.reason ?? 'The engine did not provide a file list.');
      if (answer.files.length !== files.length || answer.files.some((file) => !files.includes(file))) {
        update(storeKey, receipt, { state: 'applied' });
        setFiles(answer.files); setError('The files to restore changed. Review the list and confirm again.'); return;
      }
      await rewind.undo(row.turnId!);
      update(storeKey, receipt, { state: 'undone' }); setFiles(null);
    } catch (cause) {
      update(storeKey, receipt, { state: 'applied' });
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  };
  return (
    <>
    <Popover.Root open={menuOpen} onOpenChange={setMenuOpen}>
      <Popover.Trigger className="transcript-divider-summary" aria-label="Turn summary">
        <MoreIcon className="size-4" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content className="transcript-popover" side="bottom" align="start" sideOffset={6}>
          <SummaryText row={row} durationMs={durationMs} />
          {row.partial && <PartOfTurn storeKey={storeKey} turnId={row.turnId!} />}
          {review && <button type="button" className="transcript-button" onClick={() => review()}>Review changes</button>}
          {/* ticket 815: greyed for a reason, it keeps the keyboard, its reason its tip and description */}
          {rewind && (row.files?.length ?? 0) > 0 && <UnavailableButton reason={restoreState === 'undone' ? null : (rewind.unavailable ?? null)}>
            <button type="button" className="transcript-button" disabled={working || busy || restoreState === 'undone'} onClick={() => void preview()}>
              {restoreState === 'undone' ? 'Files restored' : checking ? 'Checking files…' : 'Restore files to before this turn'}
            </button>
          </UnavailableButton>}
          {error && <p role="alert">{error}</p>}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
    {review && (
      <div className="transcript-review-actions">
        <button type="button" className="transcript-review" data-find-skip="" onClick={() => review()}>
          <span>Review<span className="transcript-review-word"> changes</span></span>
          <span className="sr-only"> in {count} {count === 1 ? 'file' : 'files'}</span>
          <Mark className="size-4">
            <path d="M4.25 15.75 15.75 4.25M6 4.25h9.75V14" strokeWidth="2" />
          </Mark>
        </button>
        {row.state !== 'working' && <ReviewFiles paths={paths} review={review} />}
      </div>
    )}
    <Dialog.Root open={files !== null} onOpenChange={(open) => { if (!open && !busy) { setFiles(null); setError(null); } }}>
      <Dialog.Portal>
        <Dialog.Overlay asChild>
          <Backdrop className="fixed inset-0 z-50" />
        </Dialog.Overlay>
        <Dialog.Content className="transcript-restore-dialog" onOpenAutoFocus={(event) => { event.preventDefault(); document.getElementById(`${storeKey}-${receipt}-cancel`)?.focus(); }}>
          <Dialog.Title>Restore files to before this turn?</Dialog.Title>
          <Dialog.Description>This restores the following files, including changes made in later turns. Conversation history stays unchanged. There is no reapply.</Dialog.Description>
          <ul>{files?.map((file) => <li key={file}>{file}</li>)}</ul>
          {error && <p role="alert">{error}</p>}
          {working && <p role="status">Wait for the active turn to finish before restoring.</p>}
          <div className="transcript-restore-actions">
            <Dialog.Close id={`${storeKey}-${receipt}-cancel`} className="transcript-button" disabled={busy}>Cancel</Dialog.Close>
            <button type="button" className="transcript-button" disabled={busy || working} onClick={() => void restore()}>{busy ? 'Restoring…' : 'Restore files'}</button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
    </>
  );
}

// UX wave U2 (decision 9): every part of what the turn did is on the row, made in the turn's derivation; the popover
// derives nothing.
// RW5: the summary of a turn that is not held whole says no total: the turn is read once somebody asks
function PartOfTurn({ storeKey, turnId }: { storeKey: string; turnId: TurnId }) {
  const { state, retry } = useWhole(storeKey, turnId);
  if (state === 'too_large') return null;
  return (
    <p role="status" className="transcript-turn-part">
      {state === 'failed' ? <>{EARLIER.failed} <button type="button" className="transcript-quiet-button" onClick={retry}>{EARLIER.retry}</button></> : EARLIER.loading}
    </p>
  );
}

function SummaryText({ row, durationMs }: { row: DividerRowData; durationMs: number }) {
  const { summary } = row;
  return (
    <p>
      {turnSummaryCopy({
        state: row.state, cause: row.cause, origin: row.origin, opener: row.opener, durationMs, model: summary.model, parts: row.parts,
        denied: row.partial ? [] : summary.denials.filter((denial) => denial.disposition !== 'stopped'), safeguard: row.partial ? { reviewed: 0, flagged: 0, notEvaluated: 0 } : summary.safeguard, costUsd: summary.costUsd,
        tokens: tokensOf(summary.usage),
      })}
    </p>
  );
}
