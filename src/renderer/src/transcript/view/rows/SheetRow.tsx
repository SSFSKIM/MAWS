// A question sheet call's row (docs/doperpowers/plans/2026-11-23-question-sheet-c3-maws-app.md §I; the look's L1, L2 and
// M5): within board ticket 852's line model, no box. The head is a run's quiet line saying what the call did, its chevron
// folding the lines, which stand open at rest; a call with no lines (it only withdrew) is its head alone. The lines stand
// 19 px in, in one grid so ids, headers, sentences and Open stand in columns: a line is its id, its header and the
// sentence that asks, with Open; after the outcome it is the receipt in today's receipt tones (the label, the arrow, the
// answer). Over the row's own model the store's is laid (§I's table), for what the transcript does not hold yet: the
// row's own outcome wins. The store holds no IPC client of its own, so desk web bundles this row; its actions have no
// `openSheet`, and no line draws Open.
// The question sheet's C6.2 (docs/doperpowers/plans/2026-11-30-question-sheet-c6-2-app-remote.md §Q5, Z13, Z14): a row of
// another machine's session finds its sheet by Z13, with what the transcript's context says of the session, and watches
// it naming the ids of its lines that are in place and hold no outcome of their own, whose closings that machine answers
// by lookup. A line whose closing the lookup answered too large reads the composite's sentence in its word's place, as
// "Revised below" stands, and says no kind of closing: the lookup gave its id alone.
import { useEffect } from 'react';
import { bareOf, isAddress } from '@shared/machine/address';
import type { SheetModel } from '@shared/sheet/model';
import { drawnReceipt, outcomeReceiptCut, receiptCut, receiptOf } from '@shared/sheet/words';
import { SHEET_WORDS } from '../../../sheet/copy';
import { selectSheetModel, selectSheetSessions, useSheets, watchSheet, type SheetsState } from '../../../stores/sheet';
import { DisclosureBody } from '../../../ui/disclosure';
import { SHEET_ROW, sheetHead } from '../../model/copy';
import type { Row, SheetRowLine } from '../../model/rows';
import { NO_ACTIONS, rowElementId, useActions, useDisclosure, useRowSession, useTranscriptContext } from '../context';
import { Chevron } from './parts';

type SheetRowData = Extract<Row, { kind: 'sheet' }>;

/** L2: a call of more questions shows this many lines, the rest behind "N more". */
export const SHEET_ROW_SHOWN = 8;

/** What a line's third column reads: the sentence that asks, a receipt, or the line's word for having moved. */
type Said = { kind: 'sentence' } | { kind: 'receipt'; how: 'answered' | 'dismissed' | 'withdrawn'; text: string; queued: boolean } | { kind: 'revised_below' } | { kind: 'too_large' };
interface DrawnLine {
  line: SheetRowLine;
  said: Said;
  open: boolean; // the record lists the question open, so Open shows the side sheet at it
}

// A receipt is drawn with its cut's mark where the line knows the answer ran past it (the owner's look, 2026-12-01): the
// transcript's delivery, a queued answer's or a pending outcome's text; a closed entry holds the receipt alone, unmarked.
const outcomeSaid = (outcome: NonNullable<SheetRowLine['outcome']>, queued = false): Said =>
  outcome.how === 'answered' ? { kind: 'receipt', how: 'answered', text: drawnReceipt(outcome.receipt, outcome.receiptCut === true), queued } : { kind: 'receipt', how: outcome.how, text: outcome.how === 'dismissed' ? SHEET_ROW.dismissed : SHEET_ROW.withdrawn, queued };

/**
 * Whether a record's entry may stand for this row's line: it names no call, or it names this row's (the writer's fork
 * ruling, 2026-11-27: a fork's record whose floor could not be read restarts at q1, and a row copied from the parent
 * must not take the fork's q1). An open question always names the call that set its revision; a closed or pending
 * entry only where the model carries one.
 */
const namesCall = (entry: object, call: string): boolean => {
  const named = (entry as { callId?: unknown }).callId;
  return typeof named !== 'string' || named === call;
};

const NONE_LARGE: ReadonlySet<string> = new Set();

// Board 940 (docs/doperpowers/specs/2026-12-01-continued-session-design.md, §6): whether a record's entries name this
// call, which tells a continued session's two records apart (the old session's and its successor's).
const namedBy = (model: SheetModel | null | undefined, call: string): boolean => {
  if (model == null) return false;
  const names = (entry: object) => (entry as { callId?: unknown }).callId === call;
  return model.open.some(names) || model.hidden.some(names) || model.pending.some(names) || Object.values(model.closed).some(names);
};
// The sheet a call's row reads: of the session's sheet keys (`keys`, newline-joined, the session's own first), the one
// whose record names the call, else the session's own.
function sheetOfCall(state: Pick<SheetsState, 'models'>, keys: string, call: string): string | null {
  if (keys === '') return null;
  const all = keys.split('\n');
  return all.length === 1 ? all[0]! : (all.find((key) => namedBy(state.models.get(key), call)) ?? all[0]!);
}

/** §I's table: a line as the record reads it, where the transcript holds no outcome for it yet; `large`, the ids whose closing a lookup answered too large (C6.2). */
function overlaid(line: SheetRowLine, model: SheetModel | null, call: string, large: ReadonlySet<string> = NONE_LARGE): DrawnLine {
  const stored: DrawnLine = { line, said: { kind: 'sentence' }, open: false };
  if (line.place === 'revised_below') return { line, said: { kind: 'revised_below' }, open: false };
  if (line.outcome !== null) return { line, said: outcomeSaid(line.outcome), open: false };
  const id = line.id;
  if (id === null || line.place !== 'here' || model === null) return stored;
  const listed = model.open.find((question) => question.id === id);
  if (listed !== undefined) {
    if (!namesCall(listed, call)) return stored;
    const queued = listed.queued;
    return { line, said: queued === undefined ? { kind: 'sentence' } : outcomeSaid({ how: 'answered', receipt: receiptOf(queued.picks, queued.text), ...(receiptCut(queued.picks, queued.text) ? { receiptCut: true as const } : {}) }, true), open: true };
  }
  if (model.hidden.some((hidden) => hidden.id === id && namesCall(hidden, call))) return { line, said: outcomeSaid({ how: 'dismissed' }, true), open: false };
  const pending = model.pending.find((outcome) => outcome.id === id);
  if (pending !== undefined) {
    if (!namesCall(pending, call)) return stored;
    // C8 (N23): an answer the fallback marked not delivered reads so, as its card does, and stays on its record for good,
    // which Open reaches (the session's own sheet is the successor's once it has one)
    if (pending.notDelivered !== undefined) {
      const text = pending.notDelivered.sent === true ? SHEET_WORDS.moved.notDeliveredSent : SHEET_WORDS.moved.notDelivered;
      return { line, said: { kind: 'receipt', how: 'withdrawn', text, queued: false }, open: true };
    }
    return { line, said: outcomeSaid(pending.kind === 'answer' ? { how: 'answered', receipt: receiptOf(pending.picks, pending.text), ...(outcomeReceiptCut(pending) ? { receiptCut: true as const } : {}) } : { how: 'dismissed' }), open: false };
  }
  const closed = model.closed[id];
  // C8 (N23): a question the record's fallback withdrew reads why, with Open to the record that keeps it
  if (closed !== undefined && namesCall(closed, call) && closed.how === 'withdrawn' && closed.reason === 'moved') return { line, said: { kind: 'receipt', how: 'withdrawn', text: SHEET_WORDS.moved.withdrawn, queued: false }, open: true };
  if (closed !== undefined && namesCall(closed, call)) return { line, said: outcomeSaid(closed.how === 'answered' ? { how: 'answered', receipt: closed.receipt } : { how: closed.how }), open: false };
  if (closed === undefined && large.has(id)) return { line, said: { kind: 'too_large' }, open: false };
  return stored;
}

function SheetLine({ drawn, onOpen }: { drawn: DrawnLine; onOpen: ((id: string) => void) | null }) {
  const { line, said } = drawn;
  const refused = line.place === 'refused';
  const away = said.kind === 'revised_below';
  // a refused entry's number stands where its id would (the look: the bare number, in the id's place and tone)
  const mark = line.id ?? (refused ? String(line.entry) : '');
  const id = line.id;
  return (
    <li className="transcript-sheet-line" data-sheet-line="" data-away={away ? '' : undefined}>
      <span className="transcript-sheet-id">{mark}</span>
      {line.header === null && said.kind === 'sentence' ? (
        <span className="transcript-sheet-sentence" data-span="" title={line.sentence}>
          {line.sentence}
        </span>
      ) : (
        <>
          {/* the cut cells carry their whole words as their title (the line is `display: contents`, no box to hover) */}
          <span className="transcript-sheet-header transcript-question-label" title={line.header ?? line.sentence}>
            {line.header ?? line.sentence}
          </span>
          {said.kind === 'sentence' && (
            <span className="transcript-sheet-sentence" title={line.sentence}>
              {line.sentence}
            </span>
          )}
          {said.kind === 'revised_below' && <span className="transcript-sheet-word">{SHEET_ROW.revisedBelow}</span>}
          {said.kind === 'too_large' && <span className="transcript-sheet-word">{SHEET_WORDS.tooLarge}</span>}
          {said.kind === 'receipt' && (
            <span className="transcript-sheet-receipt">
              <span className="transcript-question-arrow" aria-hidden="true">
                {SHEET_ROW.arrow}
              </span>{' '}
              <span className="transcript-question-answer" data-how={said.how} title={said.text}>
                {said.text}
              </span>
              {said.queued && (
                <>
                  {' '}
                  <span className="transcript-sheet-word">{SHEET_ROW.queued}</span>
                </>
              )}
            </span>
          )}
        </>
      )}
      <span className="transcript-sheet-end">
        {refused && <span className="transcript-sheet-word">{SHEET_ROW.notAsked}</span>}
        {drawn.open && onOpen !== null && id !== null && (
          <button type="button" className="transcript-quiet-button" aria-label={SHEET_ROW.openName(id)} onClick={() => onOpen(id)}>
            {SHEET_ROW.open}
          </button>
        )}
      </span>
    </li>
  );
}

export function SheetRow({ row }: { row: SheetRowData }) {
  const { idPrefix, sheetSession } = useTranscriptContext();
  const actions = useActions();
  const appSessionId = useRowSession();
  // board 940: every sheet of the session is read, a continued session's two, and the row reads the one naming its call
  const keys = useSheets((state) => (appSessionId === null ? '' : selectSheetSessions(state, appSessionId, sheetSession).join('\n')));
  const session = useSheets((state) => sheetOfCall(state, keys, row.toolUseId));
  const model = useSheets((state) => selectSheetModel(state, session));
  const large = useSheets((state) => (session === null ? NONE_LARGE : (state.views.get(session)?.closedTooLarge ?? NONE_LARGE)));
  useEffect(() => {
    if (keys === '') return undefined;
    const offs = keys.split('\n').map((key) => watchSheet(key));
    return () => offs.forEach((off) => off());
  }, [keys]);
  // C6.2 (Z14): the ids whose closing the row reads, named by a second watch of the same sheet, so that a change of them
  // asks their lookup alone and never lets the sheet go (only another machine's watchers ask; this Mac's model holds every closing)
  const asked = row.state === 'done' ? row.lines.flatMap((line) => (line.place === 'here' && line.outcome === null && line.id !== null ? [line.id] : [])).join('\n') : '';
  useEffect(() => (session === null || asked === '' ? undefined : watchSheet(session, asked.split('\n'))), [session, asked]);
  // the per-transcript flags start false: the lines stand open at rest, so the flag kept is the fold
  const [folded, fold] = useDisclosure(`sheet-fold:${row.id}`);
  const [more, showMore] = useDisclosure(`sheet-more:${row.id}`);
  const head = sheetHead(row);
  const tone = row.state === 'running' ? 'running' : row.state === 'error' ? 'error' : undefined;
  if (row.lines.length === 0 && row.notDone === null && row.error === null) {
    return (
      <div className="transcript-sheet" data-sheet-call="" data-state={row.state}>
        <div className="transcript-run-line" data-line={tone}>
          <span className="transcript-run-label">{head}</span>
        </div>
      </div>
    );
  }
  const onOpen = appSessionId !== null && actions.openSheet !== NO_ACTIONS.openSheet ? (id: string) => actions.openSheet(appSessionId, id, session === null ? undefined : isAddress(session) ? bareOf(session) : session) : null;
  // the ids are the call's own while its outcome is known: a call that is not known to have asked draws no Open
  const drawn = row.lines.map((line) => overlaid(line, row.state === 'done' ? model : null, row.toolUseId, large));
  const shown = more ? drawn : drawn.slice(0, SHEET_ROW_SHOWN);
  const bodyId = rowElementId(idPrefix, `${row.id}-lines`);
  return (
    <div className="transcript-sheet" data-sheet-call="" data-state={row.state}>
      <button type="button" className="transcript-run-line" data-line={tone} aria-expanded={!folded} aria-controls={bodyId} onClick={fold}>
        <span className="transcript-run-label">{head}</span>
        <Chevron />
      </button>
      <DisclosureBody open={!folded} id={bodyId} className="transcript-run-body">
        {shown.length > 0 && (
          <ul className="transcript-sheet-lines">
            {shown.map((line) => (
              <SheetLine key={line.line.id ?? `entry-${line.line.entry}`} drawn={line} onOpen={onOpen} />
            ))}
          </ul>
        )}
        {drawn.length > shown.length && (
          <button type="button" className="transcript-quiet-button transcript-sheet-more" onClick={showMore}>
            {SHEET_ROW.more(drawn.length - shown.length)}
          </button>
        )}
        {row.notDone !== null && <p className="transcript-sheet-note">{row.notDone}</p>}
        {row.error !== null && (
          <p className="transcript-sheet-note" data-tone="danger">
            {row.error}
          </p>
        )}
      </DisclosureBody>
    </div>
  );
}
