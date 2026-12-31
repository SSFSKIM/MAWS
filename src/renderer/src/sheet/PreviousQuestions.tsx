// A session's previous questions, folded at the bottom of its sheet (the question sheet's C11; its §8, "Previous
// questions"; the owner's words of 2026-12-24: "Folded below open ones", "Each session's own"). One line with their count,
// folded each time the sheet is opened; unfolded, one line a question, the one closed last first: its sentence, its
// receipt or "Dismissed" or "Withdrawn", and when it closed; a line opens in place to the whole card as it stood
// (./ClosedCard.tsx). A narrow sheet, as in the app's side column, puts the answer under its sentence, so both can be
// read. The count is the model's; the list is read when it is unfolded and again when the record moves
// under it, and a question when its line is opened, through the host's `history`, which a surface of the record's
// own machine has. The hosted page has those the hub keeps, and says where the older ones are. A question that still
// has a card of its own above is left out.
import { useEffect, useState, type ReactNode } from 'react';
import { formatClock, formatShortDate } from '@shared/app/date-format';
import { drawnStart, type SheetClosedLine } from '@shared/sheet/closed';
import type { SheetModel } from '@shared/sheet/model';
import { questionSentence } from '@shared/sheet/words';
import { ClosedCard, type ClosedCardHost } from './ClosedCard';
import { SHEET_WORDS } from './copy';
import type { KeptClosed, SheetHistory } from './host';
import { Chevron } from './icons';
import { useMinute } from './minute';
import { movedAway } from './OutcomeCard';

const W = SHEET_WORDS.previous;
const MARK = 'mt-[calc((1lh_-_12px)/2)] self-start'; // the fold's mark, its 12 px centred on the first row
const LINE = 'flex w-full min-w-0 items-baseline gap-1.5 rounded-sm py-1 text-left text-fg-muted outline-accent hover:text-fg focus-visible:outline-2';

/** The closed questions the sheet draws no card of (`closed`: the ids, where not the model's own to say): all but one whose outcome waits to be delivered and one a move withdrew. */
export function previousOf(model: Pick<SheetModel, 'open' | 'hidden' | 'closed' | 'pending'>, closed: Iterable<string> = Object.keys(model.closed)): ReadonlySet<string> {
  const previous = new Set(closed);
  for (const { id } of [...model.open, ...model.hidden]) previous.delete(id); // on a copy whose sheet is behind the closing
  for (const outcome of model.pending) previous.delete(outcome.id);
  for (const [id] of movedAway(model.closed)) previous.delete(id);
  return previous;
}

type Surface = { model: SheetModel; host: ClosedCardHost; history: SheetHistory; inView: boolean };

export function PreviousQuestions({ previous, older = null, model, host, inView }: { previous: ReadonlySet<string>; older?: string | null /* the Mac that has more of them */; model: SheetModel; host: ClosedCardHost & { history?: SheetHistory }; inView: boolean }) {
  const [open, setOpen] = useState(false);
  const { history } = host;
  if (history === undefined || previous.size === 0) return null;
  return (
    <section data-sheet-previous="" className="flex min-w-0 shrink-0 flex-col gap-1 px-3 pb-3">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className={LINE}>
        <Chevron className={MARK} />
        <span className="tabular-nums">{W.line(previous.size)}</span>
      </button>
      {open && <Previous previous={previous} model={model} host={host} history={history} inView={inView} />}
      {open && older !== null && <Muted>{W.older(older)}</Muted>}
    </section>
  );
}

// Mounted while the line is unfolded, so its clock starts when the list is drawn
function Previous({ previous, ...surface }: Surface & { previous: ReadonlySet<string> }) {
  const { history, model } = surface;
  const { session, seq } = model;
  const now = useMinute(true);
  const [lines, setLines] = useState<readonly SheetClosedLine[] | null>(null);
  const [unread, setUnread] = useState(false);
  const [asked, setAsked] = useState(0); // how many times the person asked again
  const ids = [...previous].join(); // one that closes moves the list, on a surface whose model does not list it
  useEffect(() => {
    let live = true;
    const land = (read: readonly SheetClosedLine[] | null) => {
      if (!live) return;
      setUnread(read === null);
      if (read !== null) setLines(read); // a read that failed leaves the lines of the one before
    };
    history.list(session).then(land, () => land(null));
    return () => {
      live = false;
    };
  }, [history, session, seq, ids, asked]);
  return (
    <>
      {unread && <Unread words={W.unread} onAgain={() => setAsked((n) => n + 1)} />}
      {lines === null ? (
        !unread && <Muted>{SHEET_WORDS.loading}</Muted>
      ) : (
        <ul className="@container m-0 flex min-w-0 list-none flex-col p-0">
          {lines.map((line) => previous.has(line.id) && <PreviousLine key={line.id} line={line} now={now} {...surface} />)}
        </ul>
      )}
    </>
  );
}

function PreviousLine({ line, now, ...surface }: Surface & { line: SheetClosedLine; now: number }) {
  const [open, setOpen] = useState(false);
  const outcome = line.how === 'answered' ? line.receipt || W.images : line.how === 'dismissed' ? SHEET_WORDS.dismissed : W.withdrawn;
  const at = Date.parse(line.at);
  return (
    <li data-sheet-previous-line={line.id} className="min-w-0">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className={LINE}>
        <Chevron className={MARK} />
        <span className="min-w-6 shrink-0 text-ui-sm text-fg-faint tabular-nums">{line.id}</span>
        {/* on one row the answer takes the room it needs and the sentence is cut first, down to its first words */}
        <span className="grid min-w-0 flex-1 grid-cols-[max-content_minmax(0,1fr)] items-baseline gap-x-1.5 @min-[560px]:flex">
          <span className="col-span-2 min-w-0 truncate">{questionSentence(drawnStart(line.question))}</span>
          <span aria-hidden="true" className="transcript-question-arrow shrink-0">
            →
          </span>
          <span className={`truncate @min-[560px]:max-w-[calc(100%_-_9rem)] @min-[560px]:shrink-0 ${line.how === 'answered' ? 'text-fg' : ''}`}>{outcome}</span>
        </span>
        <time dateTime={line.at} className="shrink-0 text-ui-sm tabular-nums">
          {new Date(at).toDateString() === new Date(now).toDateString() ? formatClock(at) : formatShortDate(at, now)}
        </time>
      </button>
      {open && (
        <div className="min-w-0 pt-1 pb-2">
          <Opened id={line.id} {...surface} />
        </div>
      )}
    </li>
  );
}

// The question behind an opened line, read once it is open
function Opened({ id, model, host, history, inView }: Surface & { id: string }) {
  const { session } = model;
  const [closed, setClosed] = useState<KeptClosed | null>(null);
  const [unread, setUnread] = useState(false);
  const [asked, setAsked] = useState(0);
  useEffect(() => {
    let live = true;
    const land = (read: KeptClosed | null) => {
      if (!live) return;
      setUnread(read === null);
      if (read !== null) setClosed(read);
    };
    history.question(session, id).then(land, () => land(null));
    return () => {
      live = false;
    };
  }, [history, session, id, asked]);
  if (closed !== null) return <ClosedCard session={session} closed={closed} host={host} history={history} model={model} inView={inView} />;
  return unread ? <Unread words={W.unreadOne} onAgain={() => setAsked((n) => n + 1)} /> : <Muted>{SHEET_WORDS.loading}</Muted>;
}

const Muted = ({ children }: { children: ReactNode }) => <p className="m-0 py-1 pl-[18px] text-ui-sm text-fg-muted">{children}</p>;

function Unread({ words, onAgain }: { words: string; onAgain(): void }) {
  return (
    <p role="status" className="m-0 flex flex-wrap items-baseline gap-x-2 py-1 pl-[18px] text-ui-sm text-fg-muted">
      {words}
      <button type="button" onClick={onAgain} className="rounded-sm text-fg underline underline-offset-2 outline-accent focus-visible:outline-2">
        {W.again}
      </button>
    </p>
  );
}
