// "studio, beside this Mac" (RW10 G11, P1; docs/doperpowers/specs/2026-12-30-rw10-g11-machine-setup-design.md, and its
// drawings): what of the setup of the person's chats is another on that machine. It lists what differs and folds the rest
// away. It looks when it is opened, when the person asks, and as they come back to it after a while; what it found goes with
// the page. A machine that falls silent keeps what is on screen, with its time and without its presses. What is changed there
// from here is asked in ./ChangeSheet.tsx, and how it goes and what came of it is told in place of, and then over, the lines.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { MACHINE_CUSTOMIZE_CAPABILITY } from '@shared/customized/act';
import { MACHINE_CONNECTORS_CAPABILITY } from '@shared/customized/act-connectors';
import { MACHINE_CUSTOMIZE_FILES_CAPABILITY } from '@shared/customized/act-files';
import { MACHINE_SETTINGS_CAPABILITY } from '@shared/customized/act-settings';
import type { Thing } from '@shared/customized/list';
import type { MachineState } from '@shared/ipc/schema/machines';
import type { MachineRef } from '@shared/machine/ref';
import { useNow } from '../../app/use-now';
import { useKept, usePagePlace } from '../../pages/place';
import { openFolder } from '../../sessions/open-folder';
import { PRIMARY, SECONDARY } from '../../sessions/ui';
import { useMachines } from '../../stores/machines';
import { CountedFold } from '../../ui/counted-fold';
import { NamedGlyph } from '../../ui/glyph';
import { ChevronLeftIcon, GearIcon } from '../../ui/icons';
import { Mark } from '../../ui/Mark';
import { SPINNER } from '../../ui/spinner';
import { useCondition } from '../condition';
import { MACHINE } from '../copy';
import { MORE, ROW, ROW_ACT } from '../Folders';
import { LOOK_AGAIN_MS, useLookAgain } from '../look-again';
import { Heading } from '../MachinePage';
import { Part } from '../Part';
import { PRESSES } from '../presses';
import { CameOfIt, UnderWay, useChanging } from './Changes';
import { useChange } from './ChangeSheet';
import { actsOf, anyToList, cameWords, CHANGE, goingHead, leftOf, type Act } from './change-words';
import { lookAt, type Read } from './looks';
import { ON } from './on-words';
import { RowActs } from './RowActs';
import { setsUp } from './SetupRow';
import { atWords, BESIDE, headOf, lookedWords, sectionsOf, unreadHead, type Icon, type Row, type Section, type SectionName, type Why } from './words';

/** `under`: whose it is (MachineState's `bound`): a machine enrolled anew under the same ref, or another person's sign-in, is shown nothing of it. */
interface Held { read: Read | null; why: Why | null; at: number; under: string | undefined }

export function SetupPage({ machine }: { machine: MachineRef }) {
  const now = useNow();
  const found = useCondition(machine, now);
  const name = useMachines((s) => s.left.get(machine) ?? null);
  const { tab, go } = usePagePlace();
  return (
    <div className="@container/machine h-full min-h-0 min-w-0 overflow-y-auto bg-bg text-ui text-fg" data-setup-page={machine}>
      <div className="mx-auto w-full max-w-3xl px-4 pt-[34px] pb-6">
        {tab !== null && found !== null && (
          <button type="button" onClick={() => go({ kind: 'machine', ref: machine })} className={`${MORE} mb-1 -ml-2 inline-flex items-center gap-1`}><ChevronLeftIcon className="size-3.5" />{found.entry.name}</button>
        )}
        {found === null ? <Heading words={MACHINE.gone(name)} name={name} /> : <Setup key={`${machine} ${found.entry.bound ?? ''}`} entry={found.entry} up={found.condition.phase === 'up'} now={now} />}
      </div>
    </div>
  );
}

function Setup({ entry, up, now }: { entry: MachineState; up: boolean; now: number }) {
  const { ref: machine, name } = entry;
  const theirs = setsUp(entry);
  const { go } = usePagePlace();
  const { bound } = entry;
  const [kept, setHeld] = useKept<Held | null>(`beside ${machine}`, null);
  const held = kept?.under === bound ? kept : null;
  const [unfolded, setUnfolded] = useKept<readonly SectionName[]>('the same', []); // here, since the sections go while a list is under way
  const [out, setOut] = useState(false);
  const asked = useRef(0);
  useEffect(() => () => void (asked.current += 1), []); // an answer that comes after the page is nobody's
  useEffect(() => { // what was read goes with the right to it
    if (theirs) return;
    asked.current += 1;
    setHeld(null);
  }, [theirs, setHeld]);
  const look = useCallback(async (): Promise<string | null> => {
    const mine = (asked.current += 1);
    setOut(true);
    const said = await lookAt(machine);
    if (asked.current !== mine) return null;
    setOut(false);
    const at = Date.now();
    setHeld((was) => (said.is === 'read' ? { read: said, why: null, at, under: bound } : { read: said.why === 'gone' || said.why === 'not-offered' || was === null || was.under !== bound ? null : was.read, why: said.why, at, under: bound }));
    return said.is === 'read' ? said.at : null;
  }, [machine, bound, setHeld]);
  // what wasn't answered is looked at again as soon as the machine is back
  useLookAgain(up && theirs, () => held === null || held.why === 'offline' || Date.now() - held.at >= LOOK_AGAIN_MS, look);

  const { changing, ask } = useChanging(entry, theirs, held?.read?.at ?? null, () => void look());
  const change = useChange({ machine, name, linux: entry.said?.heard?.facts?.platform === 'linux', look: held?.read?.at ?? null, again: look, sent: () => void ask() });
  if (!theirs) return <Head told={unreadHead(name, 'gone', null)} name={name} />;
  if (changing?.stands === 'going') return (
    <>
      <Head told={goingHead(name, changing, up, now)} name={name} />
      <UnderWay changing={changing} name={name} up={up} onStop={() => void ask({ stop: changing.sent })} onOpen={() => void ask({ open: changing.sent })} />
    </>
  );
  const read = held?.read ?? null;
  const why = !up ? 'offline' : (held?.why ?? null);
  if (read === null && why === null) return <p role="status" className="m-0 flex items-center gap-2 text-fg-muted"><span aria-hidden className={SPINNER} />{BESIDE.looking}</p>;
  const at = read === null ? null : Date.parse(read.at);
  const head = why !== null ? unreadHead(name, why, at === null ? null : atWords(at, now)) : headOf(name, read!.beside);
  const told = why === null && changing !== null ? { ...head, more: [cameWords(changing, name, now)] } : head;
  const able = entry.capabilities?.includes(MACHINE_CUSTOMIZE_CAPABILITY) === true;
  const can = up && why === null && able;
  const takes = { settings: entry.capabilities?.includes(MACHINE_SETTINGS_CAPABILITY) === true, connectors: entry.capabilities?.includes(MACHINE_CONNECTORS_CAPABILITY) === true, files: entry.capabilities?.includes(MACHINE_CUSTOMIZE_FILES_CAPABILITY) === true ? name : null };
  const acts = can ? actsOf(read!.beside, takes) : null;
  const any = read !== null && anyToList(read.beside, takes);
  const update = why === 'not-offered' && PRESSES['update-maws']!.offered?.(machine) === true ? PRESSES['update-maws']! : null;
  return (
    <>
      <Head told={told} name={name}>
        {up && (
          <span className="whitespace-nowrap">
            <span role="status">{out ? BESIDE.looking : why === null ? lookedWords(at!, now) : ''}</span>{' '}
            <NamedGlyph label={BESIDE.again} aria-disabled={out || undefined} onClick={() => !out && void look()} className="-my-1 inline-flex size-5 cursor-default items-center justify-center rounded-sm align-middle text-fg-muted outline-focus hover:bg-bg-hover hover:text-fg focus-visible:outline-2">
              <Mark className="size-3.5"><path d="M16.2 10a6.2 6.2 0 1 1-1.9-4.5M16.4 2.8v3.4H13" /></Mark>
            </NamedGlyph>
          </span>
        )}
      </Head>
      {update !== null && <div className="mt-4"><button type="button" className={PRIMARY} onClick={() => void update.run(machine, name)}>{update.label}</button></div>}
      {up && why === null && (
        <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1.5">
          {can && any && <button type="button" className={changing === null ? PRIMARY : SECONDARY} aria-busy={change.making || undefined} disabled={change.making} onClick={() => void change.begin(null)}>{CHANGE.all}</button>}
          {can && <button type="button" className={SECONDARY} onClick={() => go({ kind: 'machine', ref: machine, view: 'customize', add: 'all' })}>{ON.add}</button>}
          {(change.told !== null || !able || (changing === null && any)) && <span role={change.told === null ? undefined : 'alert'} className={`min-w-0 text-ui-sm ${change.told === null ? 'text-fg-muted' : 'text-fg'}`}>{change.told ?? (able ? CHANGE.first(name) : CHANGE.older(name))}</span>}
        </div>
      )}
      {change.dialog}
      {read !== null && (
        <div className="mt-[26px] border-b border-border">
          {why === null && changing !== null && <CameOfIt changing={changing} name={name} begin={can ? (thing, digest) => void change.begin(thing, digest === undefined ? {} : { agreed: digest }) : null} left={(thing) => leftOf(read.beside, thing)} open={up ? (id) => void openFolder({ machine, path: `${read.beside.folder}/skills/${id}`, label: id }) : null} />}
          {sectionsOf(read.beside, name, now).map((section) => <Kind key={section.name} section={section} more={unfolded.includes(section.name)} onMore={(open) => setUnfolded((names) => (open ? [...names, section.name] : names.filter((each) => each !== section.name)))} open={up && why === null ? (path, label) => void openFolder({ machine, path, label }) : null} machine={name} folder={read.beside.folder} acts={acts} begin={(thing) => void change.begin(thing)} />)}
        </div>
      )}
    </>
  );
}

function Head({ told, name, children }: { told: { words: string; more: string[] }; name: string; children?: ReactNode }) {
  return (
    <>
      <Heading words={told.words} name={name} />
      <div className="mt-2 max-w-[620px] text-fg-muted">{told.more.length > 0 && <>{told.more.join(' ')} </>}{children}</div>
    </>
  );
}

const lastOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1);
type Open = ((path: string, label: string) => void) | null;
interface Acting { acts: ReadonlyMap<string, Act[]> | null; begin(thing: Thing): void }
function Kind({ section, more, onMore, open, machine, folder, acts, begin }: { section: Section; more: boolean; onMore(open: boolean): void; open: Open; machine: string; folder: string } & Acting) {
  const { name, label, rows, same, notes } = section;
  return (
    <Part label={label} name={name}>
      {rows.length > 0 && <ul className="m-0 list-none p-0">{rows.map((row) => <Line key={row.key} row={row} open={open} machine={machine} acts={acts} begin={begin} />)}</ul>}
      {same.length > 0 && (
        <CountedFold summary={BESIDE.same(same.length)} open={more} onOpenChange={onMore} className="px-2 py-[3px] text-ui-sm">
          <ul className="-mx-2 my-0 list-none p-0 pt-0.5 text-ui">{same.map((row) => <Line key={row.key} row={row} open={open} machine={machine} acts={acts} begin={begin} />)}</ul>
        </CountedFold>
      )}
      {notes.map((note) => <p key={note} className="m-0 px-2 pt-[3px] pb-[5px] text-ui-sm text-fg-muted">{note}</p>)}
      {name === 'settings' && open !== null && <button type="button" className={MORE} onClick={() => open(folder, lastOf(folder))}>{BESIDE.openFolder(machine)}</button>}
    </Part>
  );
}

function Line({ row, open, machine, acts, begin }: { row: Row; open: Open; machine: string } & Acting) {
  const { icon, name, mono, what, end, is, details, open: path } = row;
  const [shown, setShown] = useState(false);
  const own = acts?.get(row.key) ?? [];
  const can = (open !== null && path !== null) || own.length > 0;
  const whole = what === '' ? 'min-w-0' : 'max-w-[60%] shrink-0'; // what stands beside it gives way first
  const title = <span className={`${details.length > 0 ? 'min-w-0' : whole} truncate ${mono ? 'font-mono text-ui-sm' : ''} ${is === 'more' ? 'text-fg-muted' : ''}`} title={name}>{name}</span>;
  return (
    <li>
      <div className={`${ROW} hover:bg-bg-hover`}>
        <Glyph icon={icon} />
        {details.length > 0 ? <button type="button" aria-expanded={shown} onClick={() => setShown(!shown)} className={`flex ${whole} cursor-default rounded-sm text-left outline-focus focus-visible:outline-2`}>{title}</button> : title}
        {what !== '' && <span className="min-w-0 truncate text-ui-sm text-fg-faint" title={what}>{what}</span>}
        <span className="ml-auto grid min-w-0 shrink-0 items-center justify-items-end pl-2">
          <span className={`col-start-1 row-start-1 max-w-[260px] truncate text-ui-sm text-fg-muted ${can ? 'group-focus-within/row:invisible group-hover/row:invisible group-has-[[data-state=open]]/row:invisible' : ''}`} title={end}>{end}</span>
          {can && (
            <span className="col-start-1 row-start-1 flex items-center gap-1 opacity-0 group-focus-within/row:opacity-100 group-hover/row:opacity-100 has-[[data-state=open]]:opacity-100">
              {open !== null && path !== null && <button type="button" aria-label={BESIDE.openOf(name, machine)} className={ROW_ACT} onClick={() => open(path, lastOf(path))}>{BESIDE.open(machine)}</button>}
              <RowActs acts={own} name={name} begin={begin} />
            </span>
          )}
        </span>
      </div>
      {shown && (
        <ul className="m-0 mb-2 ml-[33px] list-none border-l border-border py-0.5 pl-3 text-ui-sm leading-5">
          {details.map((detail, at) => (
            <li key={`${at} ${detail.name}`} className="flex min-w-0 gap-2.5">
              <span className={`min-w-0 [overflow-wrap:anywhere] ${detail.mono ? 'font-mono' : 'text-fg-muted'}`}>{detail.name}</span>
              {detail.key && <RowActs acts={acts?.get(detail.key) ?? []} name={detail.name} begin={begin} />}
              {detail.says !== '' && <span className="ml-auto shrink-0 pr-2 text-fg-muted">{detail.says}</span>}
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

const DRAWN: Record<Exclude<Icon, 'setting'>, ReactNode> = {
  plugin: <path d="M7.2 5.2V3.9a1.9 1.9 0 0 1 3.8 0v1.3h3a1.8 1.8 0 0 1 1.8 1.8v2.8h-1.2a1.9 1.9 0 0 0 0 3.8h1.2v1.6a1.8 1.8 0 0 1-1.8 1.8H5.2a1.8 1.8 0 0 1-1.8-1.8V7a1.8 1.8 0 0 1 1.8-1.8Z" fill="currentColor" fillOpacity=".12" />,
  marketplace: <><path d="M4.6 8.4v8h10.8v-8M3.6 8.2 4.8 3.6h10.4l1.2 4.6" fill="currentColor" fillOpacity=".12" /><path d="M3.6 8.2a2.1 2.1 0 0 0 4.2 0 2.1 2.1 0 0 0 4.4 0 2.1 2.1 0 0 0 4.2 0" /></>,
  skill: <><path d="M4.2 3.2h8.3a3 3 0 0 1 3 3v10.6H7a2.8 2.8 0 0 1-2.8-2.8Z" fill="currentColor" fillOpacity=".12" /><path d="M7.4 7h4.8M7.4 10h4.8" /></>,
  instruction: <><path d="M5 2.8h6.6L15.4 6.6V17.2H5Z" fill="currentColor" fillOpacity=".12" /><path d="M7.7 10h5M7.7 13h5" /></>,
  connector: <><circle cx="5.4" cy="10" r="2.6" fill="currentColor" fillOpacity=".12" /><circle cx="14.6" cy="10" r="2.6" fill="currentColor" fillOpacity=".12" /><path d="M8 10h4" /></>,
  maws: <path d="M3.4 5.2h13.2v8.6H9.8l-3.4 2.8v-2.8h-3Z" fill="currentColor" fillOpacity=".12" />,
};
const Glyph = ({ icon }: { icon: Icon }) => (icon === 'setting' ? <GearIcon className="size-4 text-fg-muted" /> : <Mark className="size-4 text-fg-muted">{DRAWN[icon]}</Mark>);
