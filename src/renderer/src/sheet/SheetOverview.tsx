// The sessions of a machine that have something on their sheet (the C3 plan's §G, "The overview", and S16): C4's `/`,
// not mounted in the app. The list holds what still needs the person (`needsPerson`): an open question, an answer not
// delivered, a record this build cannot read. The running and the stopped stand apart, each under its heading; a session
// nothing says that of (`live === null`) stands first, under none. A sheet with nothing left for the person but something
// its session has not picked up yet is under a fold at the foot, or wherever the surface says (`settled`).
// Each row is its title, its counts and its oldest open question's age, and, where the surface can send one, its Dismiss
// (./RowDismiss.tsx); with `hrefOf` it is a real anchor, a plain click still opening through `onOpen`, so the page routes
// and a link can be kept.
// The question sheet's C8 (N20): a row opens its record under its keeper's address, the session the conversation goes on in.
//
// The hosted store's H7 (docs/doperpowers/plans/2026-12-06-hosted-store-h7-components.md, Z7, "The look" KS13): given
// `parts`, the sheets of several machines' copies, in place of `sessions`. A row is keyed by its machine and its session,
// so two machines that list one session id are two rows, and opens by both: `onOpen` and `hrefOf` are handed the part's
// machine's ref beside the session, which is the record's storage session (S18: every address the system writes names
// one). With more than one part a row names its Mac (S10). A part whose copy is behind, off or dropped says so at the
// head, and a record too large to send is a row by its title.
import { useEffect, useState, type MouseEvent } from 'react';
import { keeperOf, type SheetSummary } from '@shared/sheet/model';
import { SHEET_WORDS } from './copy';
import type { SheetPart } from './host';
import { CopyAge } from './CopyAge';
import { behindLine } from './press-words';
import { RowDismiss, type RowDismissal } from './RowDismiss';
import { SHEET_ROW, SheetFold } from './SheetFold';

export interface SheetOverviewProps {
  sessions: readonly SheetSummary[];
  onOpen(session: string, machine?: string): void; // `machine`: the part's machine's ref, with `parts`
  hrefOf?: (session: string, machine?: string) => string; // given: each row is a real anchor with that href (C4's `/s/<session>`)
  parts?: readonly SheetPart[]; // H7: several machines' sheets, read in place of `sessions`
  dismissal?: (summary: SheetSummary, machine?: string) => RowDismissal | null; // null: nothing of this row can be dismissed from here. Absent: no row has a Dismiss
  settled?: 'elsewhere'; // the surface lists the sheets with nothing left for the person itself. Absent: under this list's fold
}

const WORDS = SHEET_WORDS.overview;
// C8 (N23): a record that fell back is listed for its life, so each record stays reachable, its withdrawn questions and
// its answers not delivered included; M4: another machine's names the successor only to a caller who views its sheet,
// and says `moved` to any other
const fellBack = (summary: SheetSummary): boolean => summary.movedTo !== undefined || summary.moved === true;
/** Whether a sheet has anything on it at all. */
export const listed = (summary: SheetSummary): boolean => summary.unreadable || summary.open + summary.queued + summary.pending + summary.hidden + (summary.notDelivered ?? 0) > 0 || fellBack(summary);

/** Whether a sheet still needs the person. What they answered or dismissed does not, though its session has not taken it. */
export const needsPerson = (summary: SheetSummary): boolean => summary.unreadable || summary.open + (summary.notDelivered ?? 0) > 0;

/** What is left of a sheet that needs the person no more, which its session has not picked up. */
export function settledOf(summary: SheetSummary): string {
  const answered = summary.queued + summary.pending;
  const parts = [answered > 0 && WORDS.answered(answered), summary.hidden > 0 && WORDS.hidden(summary.hidden), answered + summary.hidden > 0 && WORDS.waits, fellBack(summary) && WORDS.conversationMoved];
  return parts.filter((part) => part !== false).join(' · ');
}

/** A summary's counts as the overview's row reads them (C8: the side sheet's entries for the session's other records too). */
export function countsOf(summary: SheetSummary): string {
  if (summary.unreadable) return WORDS.unreadable;
  const notDelivered = summary.notDelivered ?? 0;
  const parts = [
    summary.open > 0 && WORDS.open(summary.open),
    summary.queued > 0 && WORDS.queued(summary.queued),
    summary.pending > 0 && WORDS.accepted(summary.pending),
    notDelivered > 0 && WORDS.notDelivered(notDelivered),
    summary.hidden > 0 && WORDS.hidden(summary.hidden),
    fellBack(summary) && WORDS.conversationMoved,
  ];
  return parts.filter((part) => part !== false).join(' · ');
}

// One row as the overview draws it: a sheet's summary or (H7) a record too large to send, of a machine where the rows are
// parts'. `address`: what the row opens; `machine`: the part's ref, handed beside it; `mac`: the label, where there is
// more than one part.
type OverviewRow =
  | { is: 'sheet'; summary: SheetSummary; address: string; machine?: string; mac: string | null }
  | { is: 'stub'; session: string; title: string; address: string; machine: string; mac: string | null };

const sessionOf = (row: OverviewRow): string => (row.is === 'sheet' ? row.summary.session : row.session);

type Opening = Pick<SheetOverviewProps, 'onOpen' | 'hrefOf'>;
type RowProps = Opening & { row: OverviewRow; now: number; folded?: boolean; dismissal?: SheetOverviewProps['dismissal'] };

function Row({ row, now, folded = false, dismissal, onOpen, hrefOf }: RowProps) {
  const { address, machine, mac } = row;
  const [refused, setRefused] = useState<string | null>(null); // why a Dismiss pressed here was not sent
  const age = row.is === 'stub' || folded || row.summary.oldestAskedAt === null ? null : WORDS.age(now - Date.parse(row.summary.oldestAskedAt));
  const title = row.is === 'stub' ? row.title : (row.summary.title ?? WORDS.untitled(row.summary.session));
  const dismisses = row.is === 'stub' ? null : (dismissal?.(row.summary, machine) ?? null);
  const inner = (
    <>
      <span className="min-w-0 flex-1 basis-full truncate font-medium @min-[520px]:basis-0">{title}</span>
      {mac !== null && (
        <span className="shrink-0 text-ui-sm text-fg-muted" data-sheet-mac="">
          {mac}
        </span>
      )}
      <span className="shrink-0 text-ui-sm text-fg-muted">{row.is === 'stub' ? SHEET_WORDS.store.tooLargeRow : folded ? settledOf(row.summary) : countsOf(row.summary)}</span>
      {age !== null && <span className="shrink-0 text-right text-ui-sm text-fg-muted tabular-nums @min-[520px]:w-8">{age}</span>}
    </>
  );
  // A row of a part hands its machine's ref beside the session; a machine's own overview, the session alone, as before
  const opened = () => (machine === undefined ? onOpen(address) : onOpen(address, machine));
  const href = hrefOf === undefined ? undefined : machine === undefined ? hrefOf(address) : hrefOf(address, machine);
  const open = (event: MouseEvent) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return; // the browser's own
    event.preventDefault();
    opened();
  };
  return (
    <li data-sheet-session={sessionOf(row)} {...(machine !== undefined && { 'data-sheet-machine': machine })} {...(row.is === 'stub' && { 'data-sheet-stub': '' })} className="group min-w-0">
      <div className="flex min-w-0 gap-1">
        {href !== undefined ? (
          <a href={href} onClick={open} className={SHEET_ROW}>
            {inner}
          </a>
        ) : (
          <button type="button" onClick={opened} className={SHEET_ROW}>
            {inner}
          </button>
        )}
        {dismisses !== null && <RowDismiss sheet={`${machine ?? ''}/${sessionOf(row)}`} dismissal={dismisses} title={title} onRefused={setRefused} />}
      </div>
      {refused !== null && (
        <p role="status" data-sheet-row-refused="" className="m-0 px-2.5 pb-1.5 text-ui-sm text-warning [overflow-wrap:anywhere]">
          {refused}
        </p>
      )}
    </li>
  );
}

const Rows = ({ name, rows, ...each }: Omit<RowProps, 'row'> & { name: string; rows: readonly OverviewRow[] }) => (
  <ul aria-label={name} className="m-0 flex list-none flex-col p-0">
    {rows.map((row) => (
      <Row key={row.machine === undefined ? sessionOf(row) : `${row.machine}/${sessionOf(row)}`} row={row} {...each} />
    ))}
  </ul>
);

// H7: the rows of several machines' parts, each part's sheets in their order and then its stubs, and the lines its copy
// says of itself at the head: a copy behind (KS3), off or dropped (KS10)
function partsOf(parts: readonly SheetPart[], now: number): { rows: OverviewRow[]; head: { key: string; text: string; exact?: string }[] } {
  const many = parts.length > 1;
  const rows: OverviewRow[] = [];
  const head: { key: string; text: string; exact?: string }[] = [];
  for (const { machine, sessions, stubs, copy } of parts) {
    const mac = many ? machine.name : null;
    for (const summary of sessions) rows.push({ is: 'sheet', summary, address: summary.session, machine: machine.ref, mac });
    for (const stub of stubs) rows.push({ is: 'stub', session: stub.session, title: stub.title, address: stub.session, machine: machine.ref, mac });
    if (copy === null) continue;
    if (copy.gone) head.push({ key: `${machine.ref}:gone`, text: SHEET_WORDS.store.takesNone.gone(machine.name) });
    else {
      const behind = behindLine(copy, machine.name, now);
      if (behind !== null) head.push({ key: `${machine.ref}:behind`, ...behind });
      if (!copy.on) head.push({ key: `${machine.ref}:off`, text: SHEET_WORDS.store.takesNone.off(machine.name) });
    }
  }
  return { rows, head };
}

const NOTE = 'm-0 px-2.5 text-ui-sm text-fg-muted';

export function SheetOverview({ sessions, onOpen, hrefOf, parts, dismissal, settled }: SheetOverviewProps) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  const { rows, head } = parts === undefined ? { rows: sessions.map((summary): OverviewRow => ({ is: 'sheet', summary, address: keeperOf(summary), mac: null })), head: [] } : partsOf(parts, now);
  const needs = rows.filter((row) => row.is === 'stub' || needsPerson(row.summary));
  const liveOf = (row: OverviewRow) => (row.is === 'stub' ? null : row.summary.live);
  const groups = [
    { name: WORDS.questions, heading: false, rows: needs.filter((row) => liveOf(row) === null) },
    { name: WORDS.running, heading: true, rows: needs.filter((row) => liveOf(row) === true) },
    { name: WORDS.stopped, heading: true, rows: needs.filter((row) => liveOf(row) === false) },
  ].filter((group) => group.rows.length > 0);
  const folded = settled === 'elsewhere' ? [] : rows.filter((row) => row.is === 'sheet' && listed(row.summary) && !needsPerson(row.summary));
  const notes = (lines: { key: string; text: string; exact?: string }[]) =>
    lines.map((line) =>
      line.exact !== undefined ? (
        <div key={line.key} data-sheet-overview-line="head">
          <CopyAge text={line.text} exact={line.exact} className="px-2.5" />
        </div>
      ) : (
        <p key={line.key} data-sheet-overview-line="head" className={NOTE}>
          {line.text}
        </p>
      ),
    );
  const empty = <p className="m-0 p-6 text-center text-fg-muted">{WORDS.empty}</p>;
  if (groups.length + head.length + folded.length === 0) return empty;
  const each = { now, onOpen, hrefOf };
  return (
    <div className="@container flex min-w-0 flex-col gap-4 text-ui text-fg" data-sheet-overview="">
      {head.length > 0 && <div className="flex min-w-0 flex-col gap-1">{notes(head)}</div>}
      {groups.length === 0 && empty}
      {groups.map(({ name, heading, rows: own }) => (
        <section key={name} className="flex min-w-0 flex-col gap-1">
          {heading && <h2 className="m-0 px-2.5 text-ui-sm font-semibold tracking-[0.08em] text-fg-muted uppercase">{name}</h2>}
          <Rows name={name} rows={own} dismissal={dismissal} {...each} />
        </section>
      ))}
      {folded.length > 0 && (
        <SheetFold words={WORDS.settled(folded.length)}>
          <Rows name={WORDS.settled(folded.length)} rows={folded} folded {...each} />
        </SheetFold>
      )}
    </div>
  );
}
