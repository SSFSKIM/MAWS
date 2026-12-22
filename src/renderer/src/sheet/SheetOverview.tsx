// The sessions of a machine that have something on their sheet (the C3 plan's §G, "The overview", and S16): C4's `/`,
// not mounted in the app. A session with an open or queued question, an accepted outcome or a hidden question is listed,
// as is one whose record this build cannot read; the stopped ones (`live === false`) apart, a session the index does not
// hold (`live === null`) with the running. Each row is its title, its counts and its oldest open question's age; with
// `hrefOf` it is a real anchor, a plain click still opening through `onOpen`, so the page routes and a link can be kept.
// The question sheet's C8 (N20): a row opens its record under its keeper's address, the session the conversation goes on in.
//
// The hosted store's H7 (docs/doperpowers/plans/2026-12-06-hosted-store-h7-components.md, Z7, "The look" KS13): given
// `parts`, the sheets of several machines' copies, in place of `sessions`. A row is keyed by its machine and its session,
// so two machines that list one session id are two rows, and opens by both: `onOpen` and `hrefOf` are handed the part's
// machine's ref beside the session, which is the record's storage session (S18: every address the system writes names
// one). With more than one part a row names its Mac (S10). A part whose copy is behind, off or dropped says so at the
// head, its private count at the foot, and a record too large to send is a row by its title.
import { useEffect, useState, type MouseEvent } from 'react';
import { keeperOf, type SheetSummary } from '@shared/sheet/model';
import { SHEET_WORDS } from './copy';
import type { SheetPart } from './host';
import { CopyAge } from './CopyAge';
import { behindLine } from './press-words';

export interface SheetOverviewProps {
  sessions: readonly SheetSummary[];
  onOpen(session: string, machine?: string): void; // `machine`: the part's machine's ref, with `parts`
  hrefOf?: (session: string, machine?: string) => string; // given: each row is a real anchor with that href (C4's `/s/<session>`)
  parts?: readonly SheetPart[]; // H7: several machines' sheets, read in place of `sessions`
}

const WORDS = SHEET_WORDS.overview;
const ROW = 'flex w-full min-w-0 items-baseline gap-2 rounded-sm px-2.5 py-1.5 text-left text-fg no-underline outline-accent hover:bg-bg-hover focus-visible:outline-2';
// C8 (N23): a record that fell back is listed for its life, so each record stays reachable, its withdrawn questions and
// its answers not delivered included; M4: another machine's names the successor only to a caller who views its sheet,
// and says `moved` to any other
const fellBack = (summary: SheetSummary): boolean => summary.movedTo !== undefined || summary.moved === true;
export const listed = (summary: SheetSummary): boolean => summary.unreadable || summary.open + summary.queued + summary.pending + summary.hidden + (summary.notDelivered ?? 0) > 0 || fellBack(summary);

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

function Row({ row, now, onOpen, hrefOf }: { row: OverviewRow; now: number; onOpen(session: string, machine?: string): void; hrefOf?: (session: string, machine?: string) => string }) {
  const { address, machine, mac } = row;
  const age = row.is === 'stub' || row.summary.oldestAskedAt === null ? null : WORDS.age(now - Date.parse(row.summary.oldestAskedAt));
  const inner = (
    <>
      <span className="min-w-0 flex-1 truncate font-medium">{row.is === 'stub' ? row.title : (row.summary.title ?? WORDS.untitled(row.summary.session))}</span>
      {mac !== null && (
        <span className="shrink-0 text-ui-sm text-fg-muted" data-sheet-mac="">
          {mac}
        </span>
      )}
      <span className="shrink-0 text-ui-sm text-fg-muted">{row.is === 'stub' ? SHEET_WORDS.store.tooLargeRow : countsOf(row.summary)}</span>
      {age !== null && <span className="w-8 shrink-0 text-right text-ui-sm text-fg-muted tabular-nums">{age}</span>}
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
    <li data-sheet-session={sessionOf(row)} {...(machine !== undefined && { 'data-sheet-machine': machine })} {...(row.is === 'stub' && { 'data-sheet-stub': '' })} className="min-w-0">
      {href !== undefined ? (
        <a href={href} onClick={open} className={ROW}>
          {inner}
        </a>
      ) : (
        <button type="button" onClick={opened} className={ROW}>
          {inner}
        </button>
      )}
    </li>
  );
}

// H7: the rows of several machines' parts, each part's sheets in their order and then its stubs, and the lines its copy
// says of itself: at the head, a copy behind (KS3), off or dropped (KS10); at the foot, its private count (KS9)
function partsOf(parts: readonly SheetPart[], now: number): { rows: OverviewRow[]; head: { key: string; text: string; exact?: string }[]; foot: { key: string; text: string }[] } {
  const many = parts.length > 1;
  const rows: OverviewRow[] = [];
  const head: { key: string; text: string; exact?: string }[] = [];
  const foot: { key: string; text: string }[] = [];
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
    if (copy.private > 0) foot.push({ key: `${machine.ref}:private`, text: SHEET_WORDS.store.privateMore(copy.private, machine.name) });
  }
  return { rows, head, foot };
}

const NOTE = 'm-0 px-2.5 text-ui-sm text-fg-muted';

export function SheetOverview({ sessions, onOpen, hrefOf, parts }: SheetOverviewProps) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  const { rows, head, foot } = parts === undefined ? { rows: sessions.map((summary): OverviewRow => ({ is: 'sheet', summary, address: keeperOf(summary), mac: null })), head: [], foot: [] } : partsOf(parts, now);
  const shown = rows.filter((row) => row.is === 'stub' || listed(row.summary));
  const groups = [
    { name: WORDS.running, rows: shown.filter((row) => row.is === 'stub' || row.summary.live !== false) },
    { name: WORDS.stopped, rows: shown.filter((row) => row.is === 'sheet' && row.summary.live === false) },
  ].filter((group) => group.rows.length > 0);
  const notes = (lines: { key: string; text: string; exact?: string }[], at: 'head' | 'foot') =>
    lines.map((line) =>
      line.exact !== undefined ? (
        <div key={line.key} data-sheet-overview-line={at}>
          <CopyAge text={line.text} exact={line.exact} className="px-2.5" />
        </div>
      ) : (
        <p key={line.key} data-sheet-overview-line={at} className={NOTE}>
          {line.text}
        </p>
      ),
    );
  if (groups.length === 0 && head.length === 0 && foot.length === 0) return <p className="m-0 p-6 text-center text-fg-muted">{WORDS.empty}</p>;
  return (
    <div className="flex min-w-0 flex-col gap-4 text-ui text-fg" data-sheet-overview="">
      {head.length > 0 && <div className="flex min-w-0 flex-col gap-1">{notes(head, 'head')}</div>}
      {groups.length === 0 && <p className="m-0 p-6 text-center text-fg-muted">{WORDS.empty}</p>}
      {groups.map((group) => (
        <section key={group.name} className="flex min-w-0 flex-col gap-1">
          <h2 className="m-0 px-2.5 text-ui-sm font-semibold tracking-[0.08em] text-fg-muted uppercase">{group.name}</h2>
          <ul aria-label={group.name} className="m-0 flex list-none flex-col p-0">
            {group.rows.map((row) => (
              <Row key={row.machine === undefined ? sessionOf(row) : `${row.machine}/${sessionOf(row)}`} row={row} now={now} onOpen={onOpen} hrefOf={hrefOf} />
            ))}
          </ul>
        </section>
      ))}
      {foot.length > 0 && <div className="flex min-w-0 flex-col gap-1">{notes(foot, 'foot')}</div>}
    </div>
  );
}
