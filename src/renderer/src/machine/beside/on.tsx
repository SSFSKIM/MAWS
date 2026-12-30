// "On: this Mac, studio, …" in the sheet that adds a thing here (RW10 G11, P6; drawing 08). A machine that is ticked is
// looked at, where nobody looked in the last minute, and what it would be asked for is main's own list, told under the boxes
// before the press. One that can't be ticked says why. Where the person has no other machine of their own there is no such
// field, and the sheet is as it always was.
import { useEffect, useState, type ReactNode } from 'react';
import type { Listed, OnTarget } from '@shared/customized/list';
import type { MachineState } from '@shared/ipc/schema/machines';
import type { MachineRef } from '@shared/machine/ref';
import { CATALOG_KEY } from '../../customize/discover/add';
import { useNow } from '../../app/use-now';
import { CHOICE } from '../../sessions/ui';
import { isListed, useMachines } from '../../stores/machines';
import { SPINNER } from '../../ui/spinner';
import { conditionNow } from '../condition';
import { LOOK_AGAIN_MS } from '../look-again';
import { listOf } from './ChangeSheet';
import { CHANGE, lineOf, whyNot } from './change-words';
import { freshLook, lookAt, seenOf, useLooks } from './looks';
import { addOf, ON, olderFor, whereOf, type What } from './on-words';
import { useOwnMachines } from './OnMachines';
import { send, stillThere, type Going } from './sending';
import { atWords, BESIDE, unreadHead } from './words';

/** `line`: what it would be asked for; null: no more than the sheet says itself. */
type Pick = { is: 'looking' } | { is: 'ready'; question: string | null; line: Listed | null } | { is: 'not'; words: string };
export interface On {
  /** null: the person has no other machine of their own. */
  field: ReactNode;
  here: boolean;
  /** Something is ticked, and what is can go. */
  ready: boolean;
  /** The button's words where another machine is ticked. */
  label: string | null;
  /** Begins on the others that are ticked. */
  begin(): void;
}

/** `name`: what the thing is called. `project`: this Mac adds it for one project alone. `connector`: the route shown in the sheet. */
export function useOn({ what, catalog, name, project, connector }: { what: What | null; catalog: string; name: string; project: boolean; connector?: OnTarget['connector'] }): On {
  const own = useOwnMachines();
  const machines = useMachines((s) => s.machines);
  const looks = useLooks();
  const now = useNow();
  const [here, setHere] = useState(true);
  const [picks, setPicks] = useState<ReadonlyMap<MachineRef, { entry: MachineState; pick: Pick }>>(new Map());
  // Even if a machine leaves and returns between two draws, it needs a new tick.
  useEffect(() => useMachines.subscribe(({ machines }) => setPicks((all) => {
    const left = [...all].filter(([, { entry }]) => stillThere(entry, machines));
    return left.length === all.size ? all : new Map(left);
  })), []);

  if (what === null || (own.length === 0 && here)) return { field: null, here, ready: here, label: null, begin: () => {} };

  const look = async (entry: MachineState): Promise<Pick> => {
    const { ref: machine, name } = entry;
    const read = await freshLook(entry);
    if (typeof read === 'string') return { is: 'not', words: read === 'not-offered' ? BESIDE.older : unreadHead(name, read, null).words };
    if (what.kind === 'connector') return { is: 'ready', question: null, line: null }; // its name is typed here, so its list is made once it is final
    const list = await listOf(machine, read.at, addOf(what), async () => { const said = await lookAt(machine, entry); return said.is === 'read' ? said.at : null; }, { catalog, on: { bound: entry.bound!, channel: entry.setupChannel! } });
    if (list?.is !== 'list') return { is: 'not', words: whyNot(list?.why ?? 'failed', name) };
    const line = list.things[0]!;
    return line.no !== null ? { is: 'not', words: lineOf(line, name).words } : { is: 'ready', question: list.question, line };
  };
  const tick = async (entry: MachineState) => {
    const { ref: machine } = entry;
    const was = picks.get(machine)?.pick;
    if (was !== undefined && was.is !== 'not') return setPicks((all) => { const left = new Map(all); left.delete(machine); return left; });
    const request = { entry, pick: { is: 'looking' } as const };
    setPicks((all) => new Map(all).set(machine, request));
    const pick = await look(entry);
    setPicks((all) => all.get(machine) === request ? new Map(all).set(machine, { entry, pick }) : all);
  };

  const rows = own.map((entry) => {
    const seen = seenOf(entry, looks);
    const has = seen === null ? null : whereOf(seen.read.beside, what, entry.name, now).has;
    const fresh = seen !== null && now - seen.at < LOOK_AGAIN_MS;
    const already = has !== true ? null : what.kind === 'connector' ? ON.named : ON.already;
    const held = picks.get(entry.ref);
    const pick = held !== undefined && stillThere(held.entry, machines) ? held.pick : undefined;
    const cant = !stillThere(entry, machines) || conditionNow(entry.ref)?.phase !== 'up' ? ON.awayLater : (olderFor(entry, what) ?? (fresh ? already : null)); // an older look is made anew as it is ticked
    const words = cant ?? (pick?.is === 'not' ? pick.words : pick === undefined && already !== null ? ON.as(already, atWords(seen!.at, now)) : null);
    return { entry, cant, words, pick: cant !== null || pick?.is === 'not' ? undefined : pick };
  });
  const ticked = rows.filter(({ pick }) => pick !== undefined);
  const names = ticked.map(({ entry }) => entry.name);
  const lines = new Map<string, { names: string[]; line: Listed }>(); // the same of several machines is said once
  for (const { entry, pick } of ticked) if (pick?.is === 'ready' && pick.line !== null) {
    const said = JSON.stringify(lineOf(pick.line, ''));
    lines.set(said, { names: [...(lines.get(said)?.names ?? []), entry.name], line: pick.line });
  }
  const others = [...machines.values()].filter((entry) => isListed(entry) && !own.includes(entry)).map((entry) => entry.name);
  return {
    here,
    ready: (here || ticked.length > 0) && ticked.every(({ pick }) => pick!.is === 'ready'),
    label: ticked.length === 0 ? null : ON.addTo(here ? [ON.here, ...names] : names),
    begin: () => {
      if (ticked.length === 0) return;
      send({ name, here: here ? `${CATALOG_KEY}${catalog}` : null, rows: ticked.map(({ entry, pick }): Going => ({ entry, thing: addOf(what), catalog, question: pick?.is === 'ready' ? pick.question : null, on: { bound: entry.bound!, channel: entry.setupChannel!, connector }, state: 'waits' })) });
    },
    field: (
      <fieldset data-on-field="" className="m-0 flex flex-col border-0 border-y border-solid border-border p-0 py-2">
        <legend className="sr-only">{ON.on}</legend>
        <span aria-hidden className="mb-1 text-ui-sm text-fg-muted">{ON.on}</span>
        <Box label={ON.here} checked={here} disabled={false} onTick={() => setHere(!here)} words={null} />
        {rows.map(({ entry, cant, pick, words }) => <Box key={`${entry.ref} ${entry.bound ?? ''}`} label={entry.name} checked={pick !== undefined} disabled={cant !== null} onTick={() => void tick(entry)} words={pick?.is === 'looking' ? ON.looking : words} waits={pick?.is === 'looking'} />)}
        {others.length > 0 && <p className="m-0 pt-1 text-ui-sm text-fg-muted">{ON.ownersOnly(others)}</p>}
        {[...lines].map(([said, { names, line }]) => {
          const { words, runs, label = CHANGE.runs } = lineOf(line, names[0]!);
          return <p key={said} data-on-line="" className="m-0 pt-1.5 text-ui-sm text-fg-muted"><span className="text-fg">{names.join(', ')}:</span> {words}{runs !== null && <> <span className="text-fg">{label}</span> {runs}</>}</p>;
        })}
        {ticked.length > 0 && project && here && <p className="m-0 pt-1.5 text-ui-sm text-fg-muted">{ON.forAll(names)}</p>}
        {ticked.length > 0 && <p className="m-0 pt-1.5 text-ui-sm text-fg-muted">{ON.chats(names)}</p>}
      </fieldset>
    ),
  };
}

function Box({ label, checked, disabled, onTick, words, waits = false }: { label: string; checked: boolean; disabled: boolean; onTick(): void; words: string | null; waits?: boolean }) {
  return (
    <label data-on={label} className={`grid grid-cols-[14px_minmax(0,auto)_minmax(0,1fr)] items-baseline gap-x-2.5 py-1 ${disabled ? 'text-fg-muted' : 'text-fg'}`}>
      <input type="checkbox" className={`${CHOICE} relative top-[2px] m-0 size-3.5`} checked={checked} disabled={disabled} onChange={onTick} />
      <span className="truncate" title={label}>{label}</span>
      <span role="status" className="flex min-w-0 items-center justify-end gap-1.5 text-right text-ui-sm text-fg-muted">{waits && <span aria-hidden className={SPINNER} />}{words}</span>
    </label>
  );
}
