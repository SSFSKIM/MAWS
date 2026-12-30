// How a change of another machine's setup goes (RW10 G11, P2; drawings 05 and 06), by what main knows of the last list that
// went there (src/main/machines/setups.ts). It is asked while it goes and this page is on screen, and once as the page opens.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Changing, ChangingInput, Thing } from '@shared/customized/list';
import type { MachineState } from '@shared/ipc/schema/machines';
import { useShown } from '../../app/shown';
import { ipc } from '../../ipc/client';
import { SECONDARY } from '../../sessions/ui';
import { CheckIcon } from '../../ui/icons';
import { Mark } from '../../ui/Mark';
import { SPINNER } from '../../ui/spinner';
import { ROW_ACT } from '../Folders';
import { Part } from '../Part';
import { VISIT } from './connector-words';
import { BESIDE } from './words';
import { CHANGE, endOf, keptOf, nameOf, type EndPart, type Left } from './change-words';

const ASK_MS = 1_000;
/** Beside how far it is: end it, or open the page of its sign-in once more. By when it was sent, so that no other list is meant. */
type Asks = Pick<ChangingInput, 'stop' | 'open' | 'op'>;

/** `over`: one came to its end that the page's look doesn't know of yet, told once of each. `look`: when the page's look was made, since the one after a list tells what came with it. */
export function useChanging({ ref: machine, bound }: Pick<MachineState, 'ref' | 'bound'>, able: boolean, look: string | null, over: () => void, follow?: 'active' | { op: string }): { changing: Changing | null; unknown: boolean; ask(how?: Asks): Promise<void> } {
  // The machine page wants the latest. A result sheet wants one press. Ready adopts an active list on reopening.
  const active = follow === 'active';
  const pinned = typeof follow === 'object' ? follow.op : undefined;
  const [status, setStatus] = useState<{ changing: Changing | null; unknown: boolean }>({ changing: null, unknown: false });
  const shown = useShown();
  const last = useRef<{ stands: Changing['stands'] | null; told: string | null; look: string | null; over: () => void }>({ stands: null, told: null, look, over });
  useEffect(() => void Object.assign(last.current, { over, look }));
  const asks = useRef({ made: 0, heard: 0, out: 0, active: undefined as string | undefined });
  const ask = useCallback(async (how: Asks = {}) => {
    const at = asks.current;
    const mine = (at.made += 1);
    at.out += 1;
    if (active && how.op !== undefined) at.active = how.op;
    const op = pinned ?? at.active ?? how.op;
    const answer = await ipc.invoke('customization.changing', { machine, bound, ...how, op });
    at.out -= 1;
    if (mine < at.heard || (active && op !== at.active)) return; // a later one was answered first
    at.heard = mine;
    const record = answer.ok ? answer.value : null;
    if (active && op === undefined && record?.stands === 'going') at.active = record.op;
    const expected = pinned ?? at.active ?? how.op;
    const value = expected === undefined ? (active ? null : record) : record?.op === expected ? record : null;
    const { stands, told, look: seen } = last.current;
    const ended = value !== null && value.stands !== 'going' && value.op !== told && (stands === 'going' || (seen !== null && value.over !== null && Date.parse(seen) < Date.parse(value.over)));
    Object.assign(last.current, { stands: value?.stands ?? null, ...(ended && { told: value.op }) });
    setStatus({ changing: value, unknown: expected !== undefined && value === null });
    if (ended) last.current.over();
  }, [machine, bound, pinned, active]);
  const going = status.changing?.stands === 'going';
  useEffect(() => {
    if (!able || !shown) return;
    void ask();
    if (!going) return;
    const timer = setInterval(() => void (asks.current.out === 0 && ask()), ASK_MS);
    return () => clearInterval(timer);
  }, [able, shown, going, look, ask]);
  useEffect(() => {
    const at = asks.current;
    at.heard = 0;
    return () => void (at.heard = Infinity); // an answer that comes after the page is nobody's
  }, []);
  return { changing: able ? status.changing : null, unknown: able && status.unknown, ask };
}

const Warning = () => <Mark className="size-3.5 shrink-0 text-warning"><path d="M10 3.2 17.4 16H2.6ZM10 8.2v3.6M10 13.9h.01" /></Mark>;
const Tick = () => <CheckIcon className="size-3.5 shrink-0 text-success" />;
const Ring = () => <Mark className="size-3.5 shrink-0 text-fg-faint"><circle cx="10" cy="10" r="6.5" /></Mark>;

/** While it goes: each thing with where it is. */
export function UnderWay({ changing, name, up, onStop, onOpen }: { changing: Changing; name: string; up: boolean; onStop(): void; onOpen(): void }) {
  const { things, now, stopping } = changing;
  const visit = changing.visit === undefined || stopping ? null : VISIT[changing.visit];
  return (
    <>
      {up && <div className="mt-4"><button type="button" className={SECONDARY} disabled={stopping} onClick={onStop}>{stopping ? CHANGE.stopping : CHANGE.stop}</button></div>}
      <div className="mt-[26px] border-b border-border" data-setup-going="">
        <Part label={`${things.length} ${things.length === 1 ? 'thing' : 'things'}`} name="going">
          <ul role="status" className="m-0 list-none p-0">
            {things.map((thing, at) => {
              const { part, words } = endOf(thing, name, 'going');
              return (
                <li key={`${thing.do} ${thing.id}`} className="flex min-w-0 items-center gap-2.5 px-2 py-[5px]">
                  {at === now && up ? <span aria-hidden className={SPINNER} /> : thing.end === null ? <Ring /> : part === 'done' ? <Tick /> : <Warning />}
                  <span className={`max-w-[60%] shrink-0 truncate ${thing.end === null && at !== now ? 'text-fg-muted' : ''}`} title={thing.id}>{nameOf(thing)}</span>
                  <span className="min-w-0 text-ui-sm text-fg-muted">{at === now && visit !== null ? visit.words(name) : words}</span>
                  {at === now && visit !== null && visit.act !== null && <button type="button" className={`${ROW_ACT} ml-auto shrink-0`} onClick={onOpen}>{visit.act}</button>}
                </li>
              );
            })}
          </ul>
        </Part>
      </div>
    </>
  );
}

/** What came of the last one, over how the machine is now. `begin`: what is left is asked about, a command by its digest. `left`: what may still be done for a thing that is there. `open`: opens a skill's folder there. */
export function CameOfIt({ changing, name, begin, left, open }: { changing: Changing; name: string; begin: ((thing: Thing, digest?: string) => void) | null; left(thing: Changing['things'][number]): Left | null; open: ((id: string) => void) | null }) {
  const ends = changing.things.map((thing) => {
    const end = endOf(thing, name, changing.stands);
    const more = left(thing);
    return { thing, ...end, more, ...(end.part === 'done' && more?.words != null && { part: 'yours' as const, words: more.words }) };
  });
  const of = (part: EndPart) => ends.filter((each) => each.part === part);
  const next = ({ thing, more }: (typeof ends)[number]): { label: string; name: string; go(): void } | null => {
    const command = thing.end?.command;
    if (thing.without !== undefined && thing.do === 'skill-put' && open !== null) return { label: BESIDE.open(name), name: BESIDE.openOf(nameOf(thing), name), go: () => open(thing.id) };
    if (begin === null) return null;
    if (command !== undefined) return { label: CHANGE.read, name: CHANGE.readOf(nameOf(thing)), go: () => begin({ do: thing.do, id: thing.id }, command.sha256) };
    return more === null ? null : { label: more.label, name: more.name, go: () => begin(more.thing) };
  };
  const done = of('done').map(({ thing }) => nameOf(thing));
  const kept = keptOf(changing, name);
  const also = changing.also.map((id) => nameOf({ do: 'plugin-add', id }));
  return (
    <>
      {(['undone', 'yours', 'unknown'] as const).map((part) => of(part).length > 0 && (
        <Part key={part} label={CHANGE.parts[part]} name={part}>
          <ul className="m-0 list-none p-0">
            {of(part).map((each) => {
              const { thing, words } = each;
              const act = next(each);
              return <li key={`${thing.do} ${thing.id}`} className="flex min-w-0 items-start gap-2.5 px-2 py-[5px]">
                <span className="flex h-5 shrink-0 items-center">{part === 'undone' ? <Warning /> : <Ring />}</span>
                <span className="flex min-w-0 flex-col">
                  <span className="truncate" title={thing.id}>{nameOf(thing)}</span>
                  <span className="text-ui-sm text-fg-muted">{words}</span>
                </span>
                {act !== null && <button type="button" aria-label={act.name} className={`${ROW_ACT} ml-auto shrink-0`} onClick={act.go}>{act.label}</button>}
              </li>;
            })}
          </ul>
        </Part>
      ))}
      {(done.length + also.length > 0 || kept !== null) && <Part label={CHANGE.parts.done} name="done"><p className="m-0 px-2 py-[5px] text-ui-sm leading-5 text-fg-muted">{CHANGE.done(done, also, kept)}</p></Part>}
    </>
  );
}
