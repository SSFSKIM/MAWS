// Questions (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M7b): the sheet's overview given every
// machine's part, and a session's sheet given a store's host, each the sheet's own component, mounted as apps/sheet-page
// mounts them. An address names a machine and an id (V2), which opens by S18's order (sheets.ts); every address the page
// writes names a storage session. A record too large to send is the sheet's stub view; one this build cannot read says
// so. A question's address (`?q=`, a notification's) brings that question's card into view. A sheet's memory is the
// session's (state.ts).
import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { SheetLine } from '@shared/sheet/model';
import type { CopiedSheet } from '@shared/sheet/store';
import { movedAway, SHEET_WORDS, SessionSheet, SheetOverview, SheetStubView, type PartCopy, type StoreMachine, type StorePress } from '../../../../../src/renderer/src/sheet';
import { addressOf, type Route } from '../../addresses';
import { useShell } from '../../shell/context';
import { SHELL } from '../../shell/copy';
import { PageLink } from '../../shell/link';
import { NoMacs } from '../NoMacs';
import { Note } from '../Note';
import { partCopyOf } from '@shared/store-client/parts';
import { CutLine, Unsynced, useChannelCut } from '../cut';
import { copiedSheets, otherSheets, sheetAt, sheetParts } from './sheets';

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

function Overview({ machine, channel }: { machine: string | null; channel: string | null }) {
  const { copy, go } = useShell();
  const machines = useSyncExternalStore(copy.subscribe, copy.machines);
  const rostered = useSyncExternalStore(copy.subscribe, copy.rostered);
  const cut = useChannelCut(channel);
  if (!rostered) return null;
  const all = sheetParts(copy, machines);
  const named = machine === null ? all : all.filter((part) => part.machine.ref === machine);
  // Cut to a channel's present member sessions (FV4's G2): a sheet a member stores or keeps
  const parts =
    cut === null
      ? named
      : named.map((part) => {
          const members = cut.sessions.get(part.machine.ref) ?? new Set<string>();
          return { ...part, sessions: part.sessions.filter((s) => members.has(s.session) || (s.keeper !== undefined && members.has(s.keeper))), stubs: part.stubs.filter((stub) => members.has(stub.session)) };
        });
  if (machine !== null && parts.length === 0) return <Note text={SHELL.noneNamed} testId="no-mac" back={ALL} backText={SHELL.allQuestions} />;
  if (all.length === 0) return <NoMacs />;
  return (
    <div className="h-full overflow-y-auto">
      {cut !== null && <CutLine what="Questions" name={cut.name} all={ALL} />}
      <div className="thread-column py-4">
        <SheetOverview
          sessions={[]}
          parts={parts}
          onOpen={(session, ref) => ref !== undefined && go({ at: 'sheet', machine: ref, id: session, question: null })}
          hrefOf={(session, ref) => addressOf({ at: 'sheet', machine: ref ?? '', id: session, question: null })}
        />
      </div>
      <Unsynced kind="question" />
    </div>
  );
}

function Sheet({ route }: { route: Extract<Route, { at: 'sheet' }> }) {
  const { copy } = useShell();
  const machines = useSyncExternalStore(copy.subscribe, copy.machines);
  const rostered = useSyncExternalStore(copy.subscribe, copy.rostered);
  const held = machines.find((m) => m.ref === route.machine);
  // A Mac the roster does not name, or one that does not serve the store, has no sheet to wait for
  if (held === undefined || !held.store) return rostered ? <Note text={SHELL.noneNamed} testId="no-mac" back={ALL} backText={SHELL.allQuestions} /> : null;
  const { sheets, presses } = copiedSheets(copy, route.machine);
  const at = sheetAt(sheets, held, new Set(copy.records(route.machine, 'question').map((read) => read.envelope.id)), route.id);
  if (at.is === 'reading') return null;
  // A sheet that left with its session: the last answer this Mac refused says where it went
  if (at.is === 'none') return <Note text={presses.map((press) => (press.record === route.id ? movedAway(press.standing) : null)).findLast((text) => text !== null) ?? SHELL.noSheet} testId="no-sheet" back={ALL} backText={SHELL.allQuestions} />;
  const machine = { ref: held.ref, name: held.name };
  const { sheet } = at;
  const others = <OtherSheets machine={machine.ref} others={otherSheets(sheets, route.id, sheet.session)} />;
  if (sheet.is === 'too-large') return <WithOthers others={others}><SheetStubView title={sheet.title} machine={machine} /></WithOthers>;
  if (sheet.is === 'unreadable') return <WithOthers others={others}><Note text={SHEET_WORDS.unreadable} testId="sheet-unreadable" back={ALL} backText={SHELL.allQuestions} /></WithOthers>;
  return (
    <OpenSheet
      key={`${machine.ref}\n${sheet.session}`}
      route={route}
      sheet={sheet}
      others={others}
      machine={machine}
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

type OpenSheetProps = { route: Extract<Route, { at: 'sheet' }>; sheet: Extract<CopiedSheet, { is: 'sheet' }>; others: ReactNode; machine: StoreMachine; copy: PartCopy; presses: readonly StorePress<SheetLine>[] };

function OpenSheet({ route, sheet, others, machine, copy, presses }: OpenSheetProps) {
  const { places } = useShell();
  const session = sheet.session;
  const memory = useSyncExternalStore(places.subscribe, () => places.sheetMemory(machine.ref, session));
  const seen = usePageSeen();
  // Each move to a question's address asks for its card again, the same address tapped twice included: the router
  // makes a new route for every move
  const [asked, setAsked] = useState({ route, request: 1 });
  if (asked.route !== route) setAsked({ route, request: asked.request + 1 });
  const sheetHref = (id: string) => addressOf({ at: 'sheet', machine: machine.ref, id, question: null });
  return (
    <div data-sheet-page="" className="relative flex h-full min-h-0">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {others}
        <SessionSheet
          model={sheet.model}
          memory={memory}
          onMemory={(update) => places.rememberSheet(machine.ref, session, update)}
          host={places.sheetHost(machine.ref)}
          focus={route.question === null ? null : { id: route.question, request: asked.request }}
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
  return <Overview machine={route.at === 'questions' ? route.machine : null} channel={route.at === 'questions' ? (route.channel ?? null) : null} />;
}
