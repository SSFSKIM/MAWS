// What came of one press for several machines (RW10 G11, P6), told of each by itself: this Mac's as its own operation says
// it, another one's by what main knows of the list that went there. What is left to do there is on that machine's page.
import { useEffect } from 'react';
import { SECONDARY } from '../../sessions/ui';
import { Sheet } from '../../sessions/Sheet';
import { CheckIcon } from '../../ui/icons';
import { SPINNER } from '../../ui/spinner';
import { OperationLine } from '../../widgets/plugins/manage';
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
  useEffect(() => closeSending, []); // it goes with the page, and nothing that was begun does
  if (now === null) return null;
  return (
    <Sheet title={ON.adding(now.name)} width="w-[min(480px,90vw)]" onClose={closeSending} data-setup-sent="">
      <ul className="m-0 mb-3 list-none divide-y divide-border border-y border-border p-0">
        {now.here !== null && (
          <li data-sent-to={ON.here} className="flex min-w-0 items-baseline gap-2.5 py-2">
            <span className="w-28 shrink-0 truncate">{ON.here}</span>
            <span className="min-w-0 text-ui-sm"><OperationLine opKey={now.here} /></span>
          </li>
        )}
        {now.rows.map((row, at) => <Row key={`${row.entry.ref} ${row.entry.bound ?? ''} ${typeof row.state === 'object' && 'op' in row.state ? row.state.op : ''}`} row={row} onAgain={() => sendAgain(at)} />)}
      </ul>
      <div className="flex items-center gap-3">
        <p className="m-0 min-w-0 flex-1 text-ui-sm text-fg-muted">{ON.goesOn}</p>
        <button type="button" className={SECONDARY} onClick={closeSending}>{CHANGE.close}</button>
      </div>
    </Sheet>
  );
}

function Row({ row: { entry, thing, state }, onAgain }: { row: Going; onAgain(): void }) {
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
