// Questions (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M7b): the sheet's overview given every
// machine's part, and a session's sheet given a store's host, each the sheet's own component, mounted as apps/sheet-page
// mounts them. An address names a machine and an id (V2), which opens by S18's order (sheets.ts); every address the page
// writes names a storage session. A record too large to send is the sheet's stub view; one this build cannot read says
// so. A question's address (`?q=`, a notification's) brings that question's card into view. A sheet's memory is the
// session's (state.ts).
import { useEffect, useState, useSyncExternalStore } from 'react';
import type { SheetLine } from '@shared/sheet/model';
import type { CopiedSheet } from '@shared/sheet/store';
import { SHEET_WORDS, SessionSheet, SheetOverview, SheetStubView, type PartCopy, type StoreMachine, type StorePress } from '../../../../../src/renderer/src/sheet';
import { addressOf, type Route } from '../../addresses';
import { useShell } from '../../shell/context';
import { SHELL } from '../../shell/copy';
import { PageLink } from '../../shell/link';
import { NoMacs } from '../NoMacs';
import { partCopyOf } from '../parts';
import { copiedSheets, sheetAt, sheetParts } from './sheets';

const QUIET_LINK = 'rounded-sm text-accent underline underline-offset-2 outline-accent pointer-coarse:min-h-11 focus-visible:outline-2';
const ALL: Route = { at: 'questions', machine: null };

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

function Note({ text, testId }: { text: string; testId: string }) {
  return (
    <div data-testid={testId} className="flex flex-col items-start gap-2 px-4 py-6 text-fg-muted">
      <p className="m-0">{text}</p>
      <PageLink to={ALL} className={QUIET_LINK}>
        {SHELL.allQuestions}
      </PageLink>
    </div>
  );
}

function Overview({ machine }: { machine: string | null }) {
  const { copy, go } = useShell();
  const machines = useSyncExternalStore(copy.subscribe, copy.machines);
  const all = sheetParts(copy, machines);
  if (all.length === 0) return <NoMacs />;
  const parts = machine === null ? all : all.filter((part) => part.machine.ref === machine);
  if (parts.length === 0) return <Note text={SHELL.noneNamed} testId="no-mac" />;
  return (
    <div className="h-full overflow-y-auto">
      <div className="thread-column py-4">
        <SheetOverview
          sessions={[]}
          parts={parts}
          onOpen={(session, ref) => ref !== undefined && go({ at: 'sheet', machine: ref, id: session, question: null })}
          hrefOf={(session, ref) => addressOf({ at: 'sheet', machine: ref ?? '', id: session, question: null })}
        />
      </div>
    </div>
  );
}

function Sheet({ route }: { route: Extract<Route, { at: 'sheet' }> }) {
  const { copy } = useShell();
  const machines = useSyncExternalStore(copy.subscribe, copy.machines);
  const held = machines.find((m) => m.ref === route.machine);
  const { sheets, presses } = copiedSheets(copy, route.machine);
  const at = sheetAt(sheets, held, copy.records(route.machine, 'question').length, route.id);
  if (at.is === 'reading') return null;
  if (at.is === 'none' || held === undefined) return <Note text={SHELL.noSheet} testId="no-sheet" />;
  const machine = { ref: held.ref, name: held.name };
  const { sheet } = at;
  if (sheet.is === 'too-large') return <SheetStubView title={sheet.title} machine={machine} />;
  if (sheet.is === 'unreadable') return <Note text={SHEET_WORDS.unreadable} testId="sheet-unreadable" />;
  return (
    <OpenSheet
      key={`${machine.ref}\n${sheet.session}`}
      sheet={sheet}
      machine={machine}
      copy={partCopyOf(held, 'question')}
      presses={presses.filter((press) => press.record === sheet.session)}
      question={route.question}
    />
  );
}

function OpenSheet({ sheet, machine, copy, presses, question }: { sheet: Extract<CopiedSheet, { is: 'sheet' }>; machine: StoreMachine; copy: PartCopy; presses: readonly StorePress<SheetLine>[]; question: string | null }) {
  const { places } = useShell();
  const session = sheet.session;
  const memory = useSyncExternalStore(places.subscribe, () => places.sheetMemory(machine.ref, session));
  const seen = usePageSeen();
  return (
    <div data-sheet-page="" className="relative flex h-full min-h-0">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <SessionSheet
          model={sheet.model}
          memory={memory}
          onMemory={(update) => places.rememberSheet(machine.ref, session, update)}
          host={places.sheetHost(machine.ref)}
          focus={question === null ? null : { id: question, request: 1 }}
          tooLarge={sheet.tooLarge}
          machine={machine}
          presses={presses}
          copy={copy}
          shown={sheet.shown}
          settling={sheet.settling}
          sheetHref={(id) => addressOf({ at: 'sheet', machine: machine.ref, id, question: null })}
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
