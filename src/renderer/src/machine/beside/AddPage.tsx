// Discover for another of the person's machines (RW10 G11, P6): what is chosen here goes to that machine and not to this
// Mac, which the page says in a line that never scrolls away, on every button and in the sheet that asks. The catalog and
// its cards are Customize's (../../customize/discover); whether the machine has an item is known from the last look at it,
// made as on its page beside this Mac's (./SetupPage.tsx). What goes there, and what came of it, is told in that line too.
import type { CatalogItem, CatalogTab } from '@shared/ipc/schema/catalog';
import type { MachineState } from '@shared/ipc/schema/machines';
import type { MachineRef } from '@shared/machine/ref';
import { useNow } from '../../app/use-now';
import { ShowChoice } from '../../customize/CustomizeHead';
import { whatOf } from '../../customize/on-machines';
import { DiscoverPane } from '../../customize/discover/DiscoverPane';
import { DiscoverToolbar } from '../../customize/discover/DiscoverToolbar';
import { WhoseDiscover, type Whose } from '../../customize/discover/whose';
import { usePagePlace } from '../../pages/place';
import { useMachines } from '../../stores/machines';
import { ChevronLeftIcon } from '../../ui/icons';
import { SPINNER } from '../../ui/spinner';
import { ManageProvider, type Manage } from '../../widgets/plugins/manage';
import { useCondition } from '../condition';
import { MACHINE } from '../copy';
import { MORE } from '../Folders';
import { LOOK_AGAIN_MS, useLookAgain } from '../look-again';
import { Heading } from '../MachinePage';
import { useChanging } from './Changes';
import { useChange } from './ChangeSheet';
import { cameWords, goingHead } from './change-words';
import { lookAt, seenOf, useLooks } from './looks';
import { addOf, ON, olderFor, whereOf } from './on-words';
import { setsUp } from './SetupRow';
import { unreadHead } from './words';

export function AddPage({ machine, show }: { machine: MachineRef; show: CatalogTab }) {
  const now = useNow();
  const found = useCondition(machine, now);
  const name = useMachines((s) => s.left.get(machine) ?? null);
  if (found === null) return <Nothing words={MACHINE.gone(name)} name={name} />;
  const { entry, condition } = found;
  return setsUp(entry) ? <Adding key={`${machine} ${entry.bound ?? ''}`} entry={entry} up={condition.phase === 'up'} now={now} show={show} /> : <Nothing words={unreadHead(entry.name, 'gone', null).words} name={entry.name} />;
}
const Nothing = ({ words, name }: { words: string; name: string | null }) => <div data-add-page="" className="mx-auto w-full max-w-3xl px-4 pt-[34px] text-ui text-fg"><Heading words={words} name={name} /></div>;

/** Nothing of this Mac's runs here: a card has no line of its own, and its press asks for the other machine. */
const NO_OPS: Manage['ops'] = { entries: new Map(), run: async () => null, cancel: () => {} };

function Adding({ entry, up, now, show }: { entry: MachineState; up: boolean; now: number; show: CatalogTab }) {
  const { ref: machine, name } = entry;
  const { go } = usePagePlace();
  const seen = useLooks((s) => seenOf(entry, s));
  const why = useLooks((s) => s.why.get(machine) ?? null);
  const out = useLooks((s) => s.out.has(machine));
  const look = async () => { const said = await lookAt(machine, entry); return said.is === 'read' ? said.at : null; };
  useLookAgain(up, () => seen === null || Date.now() - seen.at >= LOOK_AGAIN_MS, look);
  const { changing, ask, unknown } = useChanging(entry, true, seen?.read.at ?? null, () => void look());
  const change = useChange({ machine, name, linux: entry.said?.heard?.facts?.platform === 'linux', look: seen?.read.at ?? null, again: look, sent: (op) => void ask({ op }) });
  const setup = () => go({ kind: 'machine', ref: machine, view: 'customize' });

  const manage: Manage = {
    cwd: '', ops: NO_OPS, reloadMods: null,
    ask: (_, { catalog, connector, input }) => {
      const id = catalog?.id ?? connector?.id;
      if (id === undefined) return;
      const { plugin, name: called } = input as { plugin?: string; name?: string };
      void change.begin(addOf(plugin === undefined ? { kind: 'connector', id: called! } : { kind: 'plugin', id: plugin }), { catalog: id });
    },
  };
  const whose: Whose = {
    name,
    has: (item: CatalogItem) => { const what = whatOf(item); return seen !== null && what !== null && whereOf(seen.read.beside, what, name, 0).has === true; },
    show: (kind) => go({ kind: 'machine', ref: machine, view: 'customize', add: kind }),
  };

  const older = !up ? null : olderFor(entry, { kind: 'plugin', id: '' });
  const going = changing?.stands === 'going';
  const said = !up ? unreadHead(name, 'offline', null).words : older ?? change.told ?? (change.making ? ON.looking : unknown ? ON.unknown : going ? goingHead(name, changing, up, now).words : changing !== null && Date.parse(changing.sent) >= now - 10 * 60_000 ? cameWords(changing, name, now) : seen === null && why !== null && !out ? unreadHead(name, why, null).words : null);
  return (
    <WhoseDiscover.Provider value={whose}>
      <ManageProvider value={manage}>
        <div data-add-page={machine} className="@container/customize flex h-full min-h-0 flex-col bg-bg text-ui text-fg">
          <header className="flex shrink-0 flex-col gap-2 border-b border-border px-3 py-2">
            <div className="flex min-h-7 min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
              <button type="button" className={`${MORE} -ml-2 inline-flex items-center gap-1`} onClick={setup}><ChevronLeftIcon className="size-3.5" />{ON.back(name)}</button>
              <h2 className="m-0 min-w-0 text-ui font-normal text-fg-muted"><span className="font-semibold text-fg">{ON.goesTo(name)}</span> {ON.notHere}</h2>
              {said !== null && (
                <span role="status" className="ml-auto flex min-w-0 items-center gap-2 text-ui-sm text-fg">
                  {(going || change.making) && up && <span aria-hidden className={SPINNER} />}
                  <span className="min-w-0">{said}</span>
                  {changing !== null && up && older === null && change.told === null && <button type="button" className={`${MORE} shrink-0`} onClick={setup}>{ON.see(name)}</button>}
                </span>
              )}
            </div>
            <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
              <ShowChoice show={show} onShow={(next) => go({ kind: 'machine', ref: machine, view: 'customize', add: next })} />
              <span className="flex min-w-0 max-w-full grow items-center"><DiscoverToolbar tab={show} /></span>
            </div>
          </header>
          <div className="flex min-h-0 flex-1 flex-col px-1 pt-2"><DiscoverPane key={show} tab={show} cwd={null} onOpenInstalled={setup} /></div>
          {change.dialog}
        </div>
      </ManageProvider>
    </WhoseDiscover.Provider>
  );
}
