// Questions (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M7b): the sheet's overview given every
// machine's part, and a session's sheet given a store's host, each the sheet's own component, mounted as apps/sheet-page
// mounts them. An address names a machine and an id (V2), which opens by S18's order (sheets.ts); every address the page
// writes names a storage session. A record too large to send is the sheet's stub view; one this build cannot read says
// so. A question's address (`?q=`, a notification's) brings that question's card into view. A sheet's memory is the
// session's (state.ts). A sheet with nothing open that closed something in the last 14 days opens too, on its previous
// questions, and is listed below the open ones, folded; on a wide window the outline stands beside a sheet, as on the
// local page, its button the shell's bar's.
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { formatClock, formatShortDate } from '@shared/app/date-format';
import { CLOSED_KIND } from '@shared/sheet/closed-store';
import type { SheetLine } from '@shared/sheet/model';
import type { CopiedSheet } from '@shared/sheet/store';
import { useNow } from '../../../../../src/renderer/src/app/use-now';
import { movedAway, SHEET_WORDS, SessionSheet, SheetOutline, SheetOverview, SheetStubView, useChosenLine, type PartCopy, type StoreMachine, type StorePress } from '../../../../../src/renderer/src/sheet';
import { addressOf, type Route } from '../../addresses';
import { useShell } from '../../shell/context';
import { SHELL } from '../../shell/copy';
import { PageLink } from '../../shell/link';
import { NoMacs } from '../NoMacs';
import { Note } from '../Note';
import { partCopyOf } from '@shared/store-client/parts';
import { Unsynced } from '../Unsynced';
import type { MachineCopy } from '@shared/store-client/copy';
import { closedAsks, closedRows, closedSheetAt, copiedSheets, emptySheet, otherSheets, previousIn, recordingsOf, sessionOf, sheetAt, sheetParts, type ClosedRow } from './sheets';

const ALL: Route = { at: 'questions', machine: null };
const OTHER = 'flex min-w-0 items-baseline gap-2 rounded-sm px-1.5 py-0.5 text-ui-sm text-fg-muted outline-accent hover:bg-bg-hover focus-visible:outline-2';

/** Whether the page is seen (C9's E11: a sheet mounted unseen unmounts its running previews). */
function usePageSeen(): boolean {
  const [seen, setSeen] = useState(() => document.visibilityState !== 'hidden');
  useEffect(() => {
    const changed = () => setSeen(document.visibilityState !== 'hidden');
    document.addEventListener('visibilitychange', changed);
    return () => document.removeEventListener('visibilitychange', changed);
  }, []);
  return seen;
}

function Overview({ machine }: { machine: string | null }) {
  const { copy, go } = useShell();
  const machines = useSyncExternalStore(copy.subscribe, copy.machines);
  const rostered = useSyncExternalStore(copy.subscribe, copy.rostered);
  if (!rostered) return null;
  const all = sheetParts(copy, machines);
  const parts = machine === null ? all : all.filter((part) => part.machine.ref === machine);
  if (machine !== null && parts.length === 0) return <Note text={SHELL.noneNamed} testId="no-mac" back={ALL} backText={SHELL.allQuestions} />;
  if (all.length === 0) return <NoMacs />;
  return (
    <div className="h-full overflow-y-auto">
      <div className="thread-column py-4">
        <SheetOverview
          sessions={[]}
          parts={parts}
          onOpen={(session, ref) => ref !== undefined && go({ at: 'sheet', machine: ref, id: session, question: null })}
          hrefOf={(session, ref) => addressOf({ at: 'sheet', machine: ref ?? '', id: session, question: null })}
        />
        <ClosedSheets machines={machine === null ? machines : machines.filter((each) => each.ref === machine)} many={all.length > 1} />
      </div>
      <Unsynced kind="question" />
    </div>
  );
}

const FOLD = 'flex w-full min-w-0 items-baseline gap-2 rounded-sm px-2.5 py-1.5 text-left text-fg outline-accent hover:bg-bg-hover focus-visible:outline-2';

/** The sheets with nothing open whose questions closed lately, folded: what each row says of itself is read once it is unfolded. */
function ClosedSheets({ machines, many }: { machines: readonly MachineCopy[]; many: boolean }) {
  const { copy } = useShell();
  const [open, setOpen] = useState(false);
  const rows = closedRows(copy, machines);
  if (rows.length === 0) return null;
  return (
    <section data-closed-sheets="" className="mt-4 flex min-w-0 flex-col gap-1">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className={`${FOLD} text-ui-sm font-semibold text-fg-muted`}>
        {SHELL.closedSheets(rows.length)}
      </button>
      {open && <ClosedList machines={machines} rows={rows} many={many} />}
    </section>
  );
}

function ClosedList({ machines, rows, many }: { machines: readonly MachineCopy[]; rows: readonly ClosedRow[]; many: boolean }) {
  const { copy } = useShell();
  const now = useNow();
  useEffect(() => {
    for (const [ref, ids] of closedAsks(machines)) copy.ask(ref, CLOSED_KIND, ids);
  }, [copy, machines]);
  return (
    <ul className="m-0 flex list-none flex-col p-0">
      {rows.map(({ machine, session, title, count, at }) => (
        <li key={`${machine.ref}/${session}`} data-closed-sheet={session} className="min-w-0">
          <PageLink to={{ at: 'sheet', machine: machine.ref, id: session, question: null }} className={`${FOLD} no-underline`}>
            <span className="min-w-0 flex-1 truncate font-medium">{title}</span>
            {many && <span className="shrink-0 text-ui-sm text-fg-muted">{machine.name}</span>}
            <span className="shrink-0 text-ui-sm text-fg-muted">{SHELL.closedCount(count)}</span>
            {at !== null && <time dateTime={at} className="shrink-0 text-right text-ui-sm text-fg-muted tabular-nums">{whenClosed(Date.parse(at), now)}</time>}
          </PageLink>
        </li>
      ))}
    </ul>
  );
}
const whenClosed = (at: number, now: number): string => (new Date(at).toDateString() === new Date(now).toDateString() ? formatClock(at) : formatShortDate(at, now));

/** Asks for the records an address waits on, and draws nothing meanwhile. */
function Asking({ machine, ids }: { machine: string; ids: readonly string[] }) {
  const { copy } = useShell();
  useEffect(() => copy.ask(machine, CLOSED_KIND, ids), [copy, machine, ids]);
  return null;
}

function Sheet({ route }: { route: Extract<Route, { at: 'sheet' }> }) {
  const { copy } = useShell();
  const address = `${route.machine} ${route.id}`;
  const [had, setHad] = useState<string | null>(null); // the address whose sheet this page showed last
  const machines = useSyncExternalStore(copy.subscribe, copy.machines);
  const rostered = useSyncExternalStore(copy.subscribe, copy.rostered);
  const held = machines.find((m) => m.ref === route.machine);
  // A Mac the roster does not name, or one that does not serve the store, has no sheet to wait for
  if (held === undefined || !held.store) return rostered ? <Note text={SHELL.noneNamed} testId="no-mac" back={ALL} backText={SHELL.allQuestions} /> : null;
  const { sheets, presses } = copiedSheets(copy, route.machine);
  const at = sheetAt(sheets, held, new Set(copy.records(route.machine, 'question').map((read) => read.envelope.id)), route.id);
  if (at.is === 'reading') return null;
  const closed = at.is === 'none' ? closedSheetAt(copy, held, route.id) : null;
  if (closed?.is === 'reading') return <Asking machine={held.ref} ids={closed.ask} />;
  // A sheet that left with its session: the last answer this Mac refused says where it went
  const moved = at.is === 'none' ? (presses.map((press) => (press.record === route.id ? movedAway(press.standing) : null)).findLast((text) => text !== null) ?? null) : null;
  if (closed?.is === 'none') return <Note text={moved ?? (had === address ? SHELL.sheetLeft : SHELL.noSheet)(held.name)} testId="no-sheet" back={ALL} backText={SHELL.allQuestions} />;
  if (had !== address) setHad(address);
  const machine = { ref: held.ref, name: held.name };
  const sheet = at.is === 'sheet' ? at.sheet : emptySheet(closed!.session, presses.filter((press) => press.record === closed!.session));
  const others = (
    <>
      {moved !== null && <p role="status" className="m-0 border-b border-border px-3 py-2 text-fg-muted">{moved}</p>}
      <OtherSheets machine={machine.ref} others={otherSheets(sheets, route.id, sheet.session)} />
    </>
  );
  if (sheet.is === 'too-large') return <WithOthers others={others}><SheetStubView title={sheet.title} machine={machine} /></WithOthers>;
  if (sheet.is === 'unreadable') return <WithOthers others={others}><Note text={SHEET_WORDS.unreadable} testId="sheet-unreadable" back={ALL} backText={SHELL.allQuestions} /></WithOthers>;
  return (
    <OpenSheet
      key={`${machine.ref}\n${sheet.session}`}
      route={route}
      sheet={sheet}
      others={others}
      machine={machine}
      live={sessionOf(copy, held.ref, sheet.session, sheet.keeper).live}
      previous={previousIn(held, sheet.session, sheet.model)}
      recordings={recordingsOf(copy, held.ref, sheet.session)}
      copy={partCopyOf(held, 'question')}
      presses={presses.filter((press) => press.record === sheet.session)}
    />
  );
}

/** C8's "Other sheets of this conversation": the address's other records, each a link to its storage session's address;
 * drawn above whichever record the address opens, a stub's or one this build cannot read included. */
function OtherSheets({ machine, others }: { machine: string; others: readonly CopiedSheet[] }) {
  if (others.length === 0) return null;
  return (
    <nav aria-label={SHEET_WORDS.moved.others} data-sheet-others="" className="flex min-w-0 shrink-0 flex-col gap-0.5 border-b border-border px-3 py-2">
      {others.map((other) => (
        <PageLink key={other.session} to={{ at: 'sheet', machine, id: other.session, question: null }} className={OTHER}>
          {other.is === 'too-large' ? other.title : SHEET_WORDS.overview.untitled(other.session)}
        </PageLink>
      ))}
    </nav>
  );
}

function WithOthers({ others, children }: { others: ReactNode; children: ReactNode }) {
  return (
    <div className="flex h-full min-h-0 flex-col">
      {others}
      <div className="min-h-0 flex-1">{children}</div>
    </div>
  );
}

type OpenSheetProps = { route: Extract<Route, { at: 'sheet' }>; sheet: Extract<CopiedSheet, { is: 'sheet' }>; others: ReactNode; machine: StoreMachine; live: boolean | null; previous: { ids: ReadonlySet<string>; older: boolean }; recordings: ReadonlySet<string>; copy: PartCopy; presses: readonly StorePress<SheetLine>[] };

function OpenSheet({ route, sheet, others, machine, live, previous, recordings, copy, presses }: OpenSheetProps) {
  const { places, outline } = useShell();
  const session = sheet.session;
  const memory = useSyncExternalStore(places.subscribe, () => places.sheetMemory(machine.ref, session));
  const seen = usePageSeen();
  // Each move to a question's address asks for its card again, the same address tapped twice included: the router
  // makes a new route for every move
  const [asked, setAsked] = useState<{ route: Route; request: number; line: string | null }>({ route, request: 1, line: null }); // `line`: chosen in the outline since
  if (asked.route !== route) setAsked({ route, request: asked.request + 1, line: null });
  const holder = useRef<HTMLDivElement>(null);
  const [chosen, setChosen] = useChosenLine(holder);
  const choose = (id: string) => {
    setChosen(id);
    setAsked({ route, request: asked.request + 1, line: id });
  };
  const wanted = asked.line ?? route.question;
  const sheetHref = (id: string) => addressOf({ at: 'sheet', machine: machine.ref, id, question: null });
  return (
    <div data-sheet-page="" className="relative flex h-full min-h-0">
      {outline.wide && outline.open && sheet.model.open.length > 0 && <SheetOutline model={sheet.model} memory={memory} sheet={holder} chosen={chosen} onChoose={choose} />}
      <div ref={holder} className="flex min-h-0 min-w-0 flex-1 flex-col">
        {others}
        <SessionSheet
          model={sheet.model}
          memory={memory}
          onMemory={(update) => places.rememberSheet(machine.ref, session, update)}
          host={places.sheetHost(machine.ref)}
          focus={wanted === null ? null : { id: wanted, request: asked.request }}
          live={live}
          previous={previous}
          recordings={recordings}
          tooLarge={sheet.tooLarge}
          machine={machine}
          presses={presses}
          copy={copy}
          shown={sheet.shown}
          settling={sheet.settling}
          sheetHref={sheetHref}
          inView={seen}
        />
      </div>
    </div>
  );
}

export function QuestionsPlace({ route }: { route: Route }) {
  if (route.at === 'sheet') return <Sheet route={route} />;
  return <Overview machine={route.at === 'questions' ? route.machine : null} />;
}
