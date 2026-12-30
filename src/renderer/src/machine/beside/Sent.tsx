// What came of one press for several machines (RW10 G11, P6), told of each by itself: this Mac's as its own operation says
// it, another one's by what main knows of the list that went there. What is left to do there is on that machine's page.
import { useEffect, useState } from 'react';
import { SECONDARY } from '../../sessions/ui';
import { Sheet } from '../../sessions/Sheet';
import { CheckIcon } from '../../ui/icons';
import { SPINNER } from '../../ui/spinner';
import { OperationLine, useManage } from '../../widgets/plugins/manage';
import { useCondition } from '../condition';
import { ROW_ACT } from '../Folders';
import { READY } from '../setup/copy';
import { useChanging } from './Changes';
import { CHANGE, endOf, whyNot } from './change-words';
import { lookAt, seenOf, useLooks } from './looks';
import { ON } from './on-words';
import { openSetup } from './OnMachines';
import { closeSending, sendAgain, useSending, type Going } from './sending';

/** Drawn where the page's own operations are, whose line this Mac's row is. */
export function SentSheet() {
  const now = useSending((s) => s.now);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set()); // whose end isn't known yet
  const stands = (key: string, over: boolean) => setOpen((keys) => (keys.has(key) === !over ? keys : new Set(over ? [...keys].filter((each) => each !== key) : [...keys, key])));
  useEffect(() => closeSending, []); // it goes with the page, and nothing that was begun does
  if (now === null) return null;
  return (
    <Sheet title={ON.adding(now.name)} width="w-[min(480px,90vw)]" onClose={closeSending} data-setup-sent="">
      <ul className="m-0 mb-3 list-none divide-y divide-border border-y border-border p-0">
        {now.here !== null && <Here opKey={now.here} stands={stands} />}
        {now.rows.map((row, at) => <Row key={`${row.entry.ref} ${row.entry.bound ?? ''} ${typeof row.state === 'object' && 'op' in row.state ? row.state.op : ''}`} row={row} stands={stands} onAgain={() => sendAgain(at)} />)}
      </ul>
      <div className="flex items-center gap-3">
        <p className="m-0 min-w-0 flex-1 text-ui-sm text-fg-muted">{open.size > 0 && ON.goesOn}</p>
        <button type="button" className={SECONDARY} onClick={closeSending}>{CHANGE.close}</button>
      </div>
    </Sheet>
  );
}

type Stands = (key: string, over: boolean) => void;
function useStands(key: string, over: boolean, stands: Stands): void {
  useEffect(() => stands(key, over)); // the parent keeps only what changed
  // eslint-disable-next-line react-hooks/exhaustive-deps -- a row that left waits for nothing
  useEffect(() => () => stands(key, true), [key]);
}

/** This Mac's, in the words the others have once it is simply added; whatever else its operation has to say, it says itself. */
function Here({ opKey, stands }: { opKey: string; stands: Stands }) {
  const state = useManage().ops.entries.get(opKey)?.state;
  const outcome = state?.phase === 'done' ? state.event.outcome : undefined;
  const added = outcome?.ok === true;
  useStands(opKey, state?.phase === 'unsent' || (outcome !== undefined && outcome !== null), stands);
  return (
    <li data-sent-to={ON.here} className="flex min-w-0 items-baseline gap-2.5 py-2">
      <span className="w-28 shrink-0 truncate">{ON.here}</span>
      <span className="flex min-w-0 items-baseline gap-1.5 text-ui-sm">
        {added && <CheckIcon className="size-3.5 shrink-0 self-center text-success" />}
        {added && state?.phase === 'done' && (state.event.reload?.sessions.length ?? 0) === 0 ? <span role="status" className="text-fg-muted">{ON.added}</span> : <OperationLine opKey={opKey} />}
      </span>
    </li>
  );
}

function Row({ row: { entry, thing, state }, stands, onAgain }: { row: Going; stands: Stands; onAgain(): void }) {
  const { ref: machine, name } = entry;
  const seen = useLooks((s) => seenOf(entry, s));
  const up = useCondition(machine)?.condition.phase === 'up';
  const sent = typeof state === 'object' && 'op' in state ? state : undefined;
  const refused = typeof state === 'object' && 'refused' in state ? state : null;
  const { changing, unknown } = useChanging(entry, sent !== undefined, seen?.read.at ?? null, () => void lookAt(machine, entry), sent);
  const mine = changing?.things.find((each) => each.id === thing.id && each.do === thing.do);
  const end = changing?.refused !== undefined ? { part: 'undone', words: whyNot(changing.refused, name) }
    : unknown || (changing !== null && mine === undefined) ? { part: 'unknown', words: ON.unknown }
    : mine === undefined || changing!.stands === 'going' ? null : endOf(mine, name, changing!.stands);
  const over = refused !== null || end !== null;
  useStands(`${machine} ${entry.bound ?? ''}`, over, stands);
  const words = state === 'waits' ? ON.waits : state === 'asks' ? ON.asks(name) : refused?.refused ?? end?.words ?? (changing === null ? ON.looking : up ? ON.going : `${name} ${ON.away}. ${ON.goesOn}`);
  return (
    <li data-sent-to={name} className="flex min-w-0 items-baseline gap-2.5 py-2">
      <span className="w-28 shrink-0 truncate" title={name}>{name}</span>
      <span role="status" className={`flex min-w-0 items-baseline gap-1.5 text-ui-sm ${over && end?.part !== 'done' ? 'text-fg' : 'text-fg-muted'}`}>
        {!over && state !== 'waits' && <span aria-hidden className={SPINNER} />}
        {end?.part === 'done' && <CheckIcon className="size-3.5 shrink-0 self-center text-success" />}
        {words}
      </span>
      {refused?.again === true && <button type="button" className={`${ROW_ACT} ml-auto shrink-0`} onClick={onAgain}>{READY.tryAgain}</button>}
      {end !== null && <button type="button" className={`${ROW_ACT} ml-auto shrink-0`} onClick={() => (closeSending(), openSetup(machine))}>{ON.see(name)}</button>}
    </li>
  );
}
